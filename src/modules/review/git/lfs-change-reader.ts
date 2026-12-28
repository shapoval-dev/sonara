import { diffSegments, toHunk } from '../model/line-diff';
import { toSegments } from '../model/segment-codec';
import { FileChange, Hunk } from '../types';
import { ContentLoader } from './content-loader';
import { WorktreeState, isBinaryContent } from './worktree-file';

const POINTER_OBJECT_LINE = /^oid sha256:[0-9a-f]{64}$/;

export type LfsChange =
    | { kind: 'opaque' }
    | { kind: 'text'; stagedHunks: Hunk[]; newHunks: Hunk[] };

export function isLfsPointerChange(change: FileChange | undefined): boolean {
    return change?.hunks.some(hunk => [...hunk.removedLines, ...hunk.addedLines].some(line => POINTER_OBJECT_LINE.test(line))) ?? false;
}

function contentHunks(before: Buffer | null, after: Buffer | null): Hunk[] {
    const from = toSegments(before);
    const to = toSegments(after);
    return diffSegments(from, to).map(range => toHunk(from, to, range));
}

export class LfsChangeReader {
    constructor(private readonly loader: ContentLoader) {}

    async read(repoPath: string, head: string, worktree: WorktreeState): Promise<LfsChange> {
        if (worktree.isBinary) {
            return { kind: 'opaque' };
        }
        const snapshot = await this.loader.snapshot(repoPath, head).catch(() => null);
        if (!snapshot) {
            return { kind: 'opaque' };
        }
        const contents = [snapshot.head.content, snapshot.index.content, snapshot.worktree.content];
        if (contents.some(content => content !== null && isBinaryContent(content))) {
            return { kind: 'opaque' };
        }
        const [headContent, indexContent, worktreeContent] = contents;
        return { kind: 'text', stagedHunks: contentHunks(headContent, indexContent), newHunks: contentHunks(indexContent, worktreeContent) };
    }
}
