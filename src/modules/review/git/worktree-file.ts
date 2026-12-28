import { createHash } from 'crypto';
import { Stats } from 'fs';
import * as fs from 'fs/promises';
import { MISSING_MODE, fileStateId, worktreeModeOf } from '../model/file-state';
import { isErrorCode } from '../store/directory-lock';
import { ContentDigest, ContentDigests, digestOf } from './content-digests';

const STABLE_READ_ATTEMPTS = 5;
const BINARY_PROBE_BYTES = 8000;
const HASH_CHUNK_BYTES = 1024 * 1024;

export interface WorktreeState extends ContentDigest {
    mode: string;
    content: Buffer | null;
    isBinary: boolean;
    state: string;
    stamp: string;
}

interface WorktreeContent extends ContentDigest {
    content: Buffer | null;
    isBinary: boolean;
}

export function isBinaryContent(content: Buffer): boolean {
    return content.subarray(0, BINARY_PROBE_BYTES).includes(0);
}

export function statStamp(stat: Stats | null): string {
    return stat ? `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}` : 'missing';
}

async function lstatOrNull(absolutePath: string): Promise<Stats | null> {
    try {
        return await fs.lstat(absolutePath);
    } catch (error) {
        if (isErrorCode(error, 'ENOENT') || isErrorCode(error, 'ENOTDIR')) {
            return null;
        }
        throw error;
    }
}

function sameStat(a: Stats | null, b: Stats | null): boolean {
    if (a === null || b === null) {
        return a === b;
    }
    return a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && a.mode === b.mode;
}

async function binaryDigest(absolutePath: string): Promise<ContentDigest | null> {
    const handle = await fs.open(absolutePath);
    try {
        const probe = Buffer.alloc(BINARY_PROBE_BYTES);
        const { bytesRead } = await handle.read(probe, 0, BINARY_PROBE_BYTES, 0);
        if (!isBinaryContent(probe.subarray(0, bytesRead))) {
            return null;
        }
        const hash = createHash('sha256');
        let size = 0;
        for await (const chunk of handle.createReadStream({ start: 0, autoClose: false, highWaterMark: HASH_CHUNK_BYTES })) {
            hash.update(chunk as Buffer);
            size += (chunk as Buffer).length;
        }
        return { hash: hash.digest('hex'), size };
    } finally {
        await handle.close();
    }
}

async function readContent(absolutePath: string, stat: Stats | null, digests: ContentDigests | null): Promise<WorktreeContent | null> {
    try {
        if (stat?.isSymbolicLink()) {
            const target = Buffer.from(await fs.readlink(absolutePath), 'utf8');
            return { content: target, isBinary: false, ...digestOf(target) };
        }
        if (!stat?.isFile()) {
            return null;
        }
        if (digests) {
            const digest = digests.ofFile(absolutePath, statStamp(stat)) ?? await binaryDigest(absolutePath);
            if (digest) {
                return { content: null, isBinary: true, ...digest };
            }
        }
        const content = await fs.readFile(absolutePath);
        return { content, isBinary: isBinaryContent(content), ...digestOf(content) };
    } catch (error) {
        if (isErrorCode(error, 'ENOENT') || isErrorCode(error, 'EINVAL')) {
            return null;
        }
        throw error;
    }
}

export async function readWorktreeState(absolutePath: string, indexMode: string | null, trustExecutableBit: boolean, digests: ContentDigests | null): Promise<WorktreeState> {
    for (let attempt = 0; attempt < STABLE_READ_ATTEMPTS; attempt++) {
        const before = await lstatOrNull(absolutePath);
        const read = await readContent(absolutePath, before, digests);
        const after = await lstatOrNull(absolutePath);
        if (!sameStat(before, after)) {
            continue;
        }
        const stamp = statStamp(before);
        const mode = read === null ? MISSING_MODE : worktreeModeOf(before, indexMode, trustExecutableBit);
        if (read === null || before === null || mode === MISSING_MODE) {
            return { mode: MISSING_MODE, content: null, isBinary: false, ...digestOf(null), state: MISSING_MODE, stamp };
        }
        if (digests && read.isBinary && read.content === null) {
            digests.rememberFile(absolutePath, stamp, before.ctimeMs, { hash: read.hash, size: read.size });
        }
        return { ...read, mode, state: fileStateId(mode, read.hash), stamp };
    }
    throw new Error(`Sonara Review: ${absolutePath} kept changing while it was read`);
}
