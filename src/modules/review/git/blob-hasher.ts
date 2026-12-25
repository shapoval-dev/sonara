import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { OBJECT_ID_PATTERN, SYMLINK_MODE, sha256 } from '../model/file-state';
import { mapLimit } from '../model/map-limit';
import { ConversionProbe } from './conversion-probe';
import { fileStamp } from './git-repository-state';
import { IndexGit } from './index-git';

const WRITE_CONCURRENCY = 32;
const FILTERED_CONCURRENCY = 8;
const MAX_FILE_PROCESSES = 6;
const NOT_LISTABLE_PATH = /[\n\r]|^"/;

export type BlobSource =
    | { kind: 'bytes'; content: Buffer }
    | { kind: 'file'; stamp: string; size: number };

export interface BlobHashRequest {
    repoPath: string;
    mode: string;
    source: BlobSource;
}

interface BytesRequest {
    position: number;
    repoPath: string;
    mode: string;
    content: Buffer;
}

interface FileRequest {
    position: number;
    repoPath: string;
    stamp: string;
    size: number;
}

function checkedObjectId(value: string, repoPath: string): string {
    const objectId = value.trim();
    if (!OBJECT_ID_PATTERN.test(objectId)) {
        throw new Error(`Sonara Review: git hash-object returned an unexpected object id for ${repoPath}`);
    }
    return objectId;
}

function balancedGroups(files: readonly FileRequest[]): FileRequest[][] {
    const count = Math.max(1, Math.min(MAX_FILE_PROCESSES, os.cpus().length - 1, files.length));
    const groups = Array.from({ length: count }, () => ({ size: 0, files: [] as FileRequest[] }));
    for (const file of [...files].sort((a, b) => b.size - a.size)) {
        const smallest = groups.reduce((best, group) => group.size < best.size ? group : best);
        smallest.files.push(file);
        smallest.size += file.size + 1;
    }
    return groups.map(group => group.files);
}

export class BlobHasher {
    constructor(
        private readonly git: IndexGit,
        private readonly probe: ConversionProbe,
        private readonly absolutePath: (repoPath: string) => string,
    ) {}

    async hashMany(requests: readonly BlobHashRequest[]): Promise<(string | null)[]> {
        const objectIds = new Array<string | null>(requests.length).fill(null);
        if (requests.length === 0) {
            return objectIds;
        }
        const unconverted = await this.probe.unconvertedPaths(requests.filter(request => request.mode !== SYMLINK_MODE).map(request => request.repoPath), 'commit');
        const bytes: BytesRequest[] = [];
        const files: FileRequest[] = [];
        for (const [position, { repoPath, mode, source }] of requests.entries()) {
            if (source.kind === 'bytes') {
                bytes.push({ position, repoPath, mode, content: source.content });
            } else if (NOT_LISTABLE_PATH.test(repoPath)) {
                const content = await fs.readFile(this.absolutePath(repoPath));
                if (await this.isUnchanged(repoPath, source.stamp)) {
                    bytes.push({ position, repoPath, mode, content });
                }
            } else {
                files.push({ position, repoPath, stamp: source.stamp, size: source.size });
            }
        }
        const isRaw = (request: BytesRequest): boolean => request.mode === SYMLINK_MODE || unconverted.has(request.repoPath);
        await this.hashRaw(bytes.filter(isRaw), objectIds);
        await mapLimit(bytes.filter(request => !isRaw(request)), FILTERED_CONCURRENCY, async request => {
            const output = await this.git.run(['hash-object', '-w', '--stdin', `--path=${request.repoPath}`], {}, request.content);
            objectIds[request.position] = checkedObjectId(output.toString('utf8'), request.repoPath);
        });
        await this.hashFiles(files.filter(file => unconverted.has(file.repoPath)), ['hash-object', '-w', '--no-filters', '--stdin-paths'], objectIds);
        await this.hashFiles(files.filter(file => !unconverted.has(file.repoPath)), ['hash-object', '-w', '--stdin-paths'], objectIds);
        return objectIds;
    }

    private async isUnchanged(repoPath: string, stamp: string): Promise<boolean> {
        return await fileStamp(this.absolutePath(repoPath)) === stamp;
    }

    private async hashFiles(files: readonly FileRequest[], args: readonly string[], objectIds: (string | null)[]): Promise<void> {
        if (files.length === 0) {
            return;
        }
        await Promise.all(balancedGroups(files).map(async group => {
            const hashed = await this.hashPaths(group.map(file => file.repoPath), args);
            await mapLimit(group.map((file, index) => ({ file, objectId: hashed[index] })), WRITE_CONCURRENCY, async ({ file, objectId }) => {
                if (await this.isUnchanged(file.repoPath, file.stamp)) {
                    objectIds[file.position] = objectId;
                }
            });
        }));
    }

    private async hashPaths(paths: readonly string[], args: readonly string[]): Promise<string[]> {
        const output = await this.git.run(args, {}, Buffer.from(paths.map(file => `${file}\n`).join(''), 'utf8'));
        const lines = output.toString('utf8').split('\n').filter(line => line.length > 0);
        if (lines.length !== paths.length) {
            throw new Error(`Sonara Review: git hash-object returned ${lines.length} object ids for ${paths.length} files`);
        }
        return lines.map((line, index) => checkedObjectId(line, paths[index]));
    }

    private async hashRaw(requests: readonly BytesRequest[], objectIds: (string | null)[]): Promise<void> {
        if (requests.length === 0) {
            return;
        }
        const byHash = new Map<string, BytesRequest[]>();
        for (const request of requests) {
            const hash = sha256(request.content);
            byHash.set(hash, [...(byHash.get(hash) ?? []), request]);
        }
        const groups = Array.from(byHash.values());
        const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sonara-review-'));
        try {
            const files = groups.map((_group, index) => path.join(directory, String(index)));
            await mapLimit(groups.map((group, index) => ({ group, file: files[index] })), WRITE_CONCURRENCY, item => fs.writeFile(item.file, item.group[0].content));
            const hashed = await this.hashPaths(files, ['hash-object', '-w', '--no-filters', '--stdin-paths']);
            groups.forEach((group, index) => group.forEach(request => {
                objectIds[request.position] = hashed[index];
            }));
        } finally {
            await fs.rm(directory, { recursive: true, force: true });
        }
    }
}
