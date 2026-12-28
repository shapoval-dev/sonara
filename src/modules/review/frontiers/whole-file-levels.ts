import { STAGED_RANK } from '../model/level-ladder';
import { FrontierKind, FrontierRecord, ScannedFileKind } from '../types';
import { EncodedStack, FileStack, encodeStack, layerHash } from './file-stack';

export function isKindCompatible(recordKind: FrontierKind, fileKind: ScannedFileKind): boolean {
    return recordKind === fileKind || needsWholeFileLevels(recordKind, fileKind);
}

export function needsWholeFileLevels(recordKind: FrontierKind, fileKind: ScannedFileKind): boolean {
    return recordKind === 'text' && fileKind === 'opaque';
}

export function asOpaqueRecord(record: FrontierRecord): FrontierRecord {
    return { ...record, kind: 'opaque' };
}

export function encodeWholeFileLevels(repoPath: string, head: string, stack: FileStack): EncodedStack {
    const { worktree, index, head: headSide } = stack.snapshot;
    const wholeVersions = new Set([worktree.hash, index.hash, headSide.hash]);
    const content = [...stack.content];
    const modes = [...stack.modes];
    for (let rank = STAGED_RANK - 1; rank > 0; rank--) {
        if (!wholeVersions.has(layerHash(content[rank]))) {
            content[rank] = content[rank + 1];
            modes[rank] = modes[rank + 1];
        }
    }
    return encodeStack(repoPath, head, stack, { content: content.map(layer => [...layer]), modes });
}
