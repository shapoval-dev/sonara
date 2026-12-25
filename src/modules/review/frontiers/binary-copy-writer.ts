import { ObjectBatchReader, ObjectRequest, objectKey } from '../git/object-batch-reader';
import { fileStamp } from '../git/git-repository-state';
import { mapLimit } from '../model/map-limit';
import { ReviewBlobStore } from '../store/review-blob-store';
import { BinaryCopy } from './file-stack';

const COPY_CONCURRENCY = 16;

export class BinaryCopyWriter {
    constructor(
        private readonly blobs: ReviewBlobStore,
        private readonly objects: ObjectBatchReader,
        private readonly absolutePath: (repoPath: string) => string,
    ) {}

    async write(copies: readonly BinaryCopy[]): Promise<Set<string>> {
        const unique = new Map(copies.map(copy => [copy.hash, copy]));
        const changed = new Set<string>();
        const fromGit: { hash: string; request: ObjectRequest }[] = [];
        await mapLimit(Array.from(unique.values()), COPY_CONCURRENCY, async ({ hash, size, origin }) => {
            if (await this.blobs.hasSized(hash, size)) {
                return;
            }
            if (origin.kind === 'object') {
                fromGit.push({ hash, request: origin.request });
                return;
            }
            const source = this.absolutePath(origin.repoPath);
            if (!(await this.blobs.copyFrom(source, hash, async () => await fileStamp(source) === origin.stamp))) {
                changed.add(hash);
            }
        });
        for (const { request } of fromGit) {
            await this.blobs.write((await this.objects.readMany([request])).get(objectKey(request)) as Buffer);
        }
        return changed;
    }
}
