import type { ContentDigest } from '../git/content-digests';
import type { FileSnapshot } from '../git/content-loader';
import type { ObjectRequest } from '../git/object-batch-reader';
import { recordId } from '../model/file-generation';
import { EMPTY_CONTENT_HASH } from '../model/file-state';
import { HASH_VALUES, SEGMENT_VALUES, Segments } from '../model/ladder-values';
import { buildStack, frontiersFromLayers } from '../model/level-ladder';
import { toSegments } from '../model/segment-codec';
import { EmptyLayer, StateLayers, normalizeDisplayModes } from '../model/state-move-planner';
import { binaryCopyReferences } from '../store/record-codec';
import { FileGeneration, FrontierKind, FrontierRecord, ScannedFileKind } from '../types';
import { BlobContents, EncodedRecord, encodeOpaque, encodeText, opaqueFrontiers, textFrontiersFromBlobs } from './frontier-encoding';

export const MAX_BINARY_COPY_BYTES = 50 * 1024 * 1024;

export interface FileStack {
    kind: FrontierKind;
    snapshot: FileSnapshot;
    content: (readonly string[])[];
    modes: string[];
    generation: FileGeneration;
    isEmpty: EmptyLayer;
}

export function hashLayer(hash: string): string[] {
    return [`${hash}\n`];
}

export function layerHash(layer: readonly string[]): string {
    return (layer[0] ?? '\n').slice(0, -1);
}

const isEmptyText: EmptyLayer = layer => layer.length === 0;
const isEmptyOpaque: EmptyLayer = layer => layerHash(layer) === EMPTY_CONTENT_HASH;

export function buildFileStack(fileKind: ScannedFileKind, head: string, record: FrontierRecord | null, snapshot: FileSnapshot, blobs: BlobContents): FileStack {
    const kind: FrontierKind = fileKind === 'opaque' ? 'opaque' : 'text';
    const generation: FileGeneration = {
        head,
        worktree: snapshot.worktree.state,
        index: snapshot.index.state,
        record: recordId(record),
    };
    const isFullyStaged = snapshot.index.mode === snapshot.worktree.mode
        && snapshot.index.hash === snapshot.worktree.hash;
    if (kind === 'opaque') {
        const frontiers = opaqueFrontiers(record);
        const hashes = buildStack(
            snapshot.head.hash,
            snapshot.index.hash,
            snapshot.worktree.hash,
            frontiers.content,
            isFullyStaged,
            HASH_VALUES,
        );
        const content = hashes.map(hashLayer);
        const modes = buildStack(snapshot.head.mode, snapshot.index.mode, snapshot.worktree.mode, frontiers.modes, isFullyStaged, HASH_VALUES);
        return { kind, snapshot, content, modes: normalizeDisplayModes(content, modes, snapshot.head.mode, isEmptyOpaque), generation, isEmpty: isEmptyOpaque };
    }
    const frontiers = textFrontiersFromBlobs(record, blobs);
    const content = buildStack(
        toSegments(snapshot.head.content),
        toSegments(snapshot.index.content),
        toSegments(snapshot.worktree.content),
        frontiers.content,
        isFullyStaged,
        SEGMENT_VALUES,
    );
    const modes = buildStack(snapshot.head.mode, snapshot.index.mode, snapshot.worktree.mode, frontiers.modes, isFullyStaged, HASH_VALUES);
    return { kind, snapshot, content, modes: normalizeDisplayModes(content, modes, snapshot.head.mode, isEmptyText), generation, isEmpty: isEmptyText };
}

export function sideBytes(snapshot: FileSnapshot, hash: string): Buffer | undefined {
    for (const side of [snapshot.worktree, snapshot.index, snapshot.head]) {
        if (side.content && side.hash === hash) {
            return side.content;
        }
    }
    return undefined;
}

export interface BinaryCopy extends ContentDigest {
    origin: { kind: 'file'; repoPath: string; stamp: string } | { kind: 'object'; request: ObjectRequest };
}

export interface EncodedStack extends EncodedRecord {
    copies: BinaryCopy[];
}

function isKept(size: number): boolean {
    return size > 0 && size <= MAX_BINARY_COPY_BYTES;
}

function binaryCopy(repoPath: string, snapshot: FileSnapshot, hash: string): BinaryCopy | null {
    const { worktree, index, head } = snapshot;
    if (worktree.hash === hash && isKept(worktree.size)) {
        return { hash, size: worktree.size, origin: { kind: 'file', repoPath, stamp: worktree.stamp } };
    }
    for (const { hash: sideHash, size, mode, objectId } of [index, head]) {
        if (sideHash === hash && objectId && isKept(size)) {
            return { hash, size, origin: { kind: 'object', request: { repoPath, mode, objectId } } };
        }
    }
    return null;
}

function binaryVersions(repoPath: string, snapshot: FileSnapshot, record: FrontierRecord): Pick<EncodedStack, 'blobs' | 'copies'> {
    const blobs: Buffer[] = [];
    const copies: BinaryCopy[] = [];
    for (const hash of new Set(binaryCopyReferences(record))) {
        const content = sideBytes(snapshot, hash);
        const copy = content ? null : binaryCopy(repoPath, snapshot, hash);
        if (content && isKept(content.length)) {
            blobs.push(content);
        } else if (copy) {
            copies.push(copy);
        }
    }
    return { blobs, copies };
}

export function encodeStack(repoPath: string, head: string, stack: FileStack, layers: StateLayers): EncodedStack {
    const modes = frontiersFromLayers(stack.snapshot.head.mode, layers.modes, HASH_VALUES);
    if (stack.kind === 'opaque') {
        const content = frontiersFromLayers(stack.snapshot.head.hash, layers.content.map(layerHash), HASH_VALUES);
        const { record } = encodeOpaque(repoPath, head, { content, modes });
        return { record, ...(record ? binaryVersions(repoPath, stack.snapshot, record) : { blobs: [], copies: [] }) };
    }
    const content = frontiersFromLayers<Segments>(toSegments(stack.snapshot.head.content), layers.content, SEGMENT_VALUES);
    return { ...encodeText(repoPath, head, { content, modes }), copies: [] };
}
