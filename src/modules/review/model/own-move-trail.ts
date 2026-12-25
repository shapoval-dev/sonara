import { FileGeneration } from '../types';

interface Trail {
    latest: FileGeneration;
    earlier: Set<string>;
}

function keyOf(generation: FileGeneration): string {
    return [generation.head, generation.worktree, generation.index, generation.record].join('\0');
}

export class OwnMoveTrail {
    private readonly trails = new Map<string, Trail>();

    note(repoPath: string, from: FileGeneration, to: FileGeneration): void {
        const known = this.trails.get(repoPath);
        const earlier = known && keyOf(known.latest) === keyOf(from) ? known.earlier : new Set<string>();
        earlier.add(keyOf(from));
        earlier.delete(keyOf(to));
        this.trails.set(repoPath, { latest: to, earlier });
    }

    latestAfter(repoPath: string, generation: FileGeneration): FileGeneration | null {
        const trail = this.trails.get(repoPath);
        return trail?.earlier.has(keyOf(generation)) ? trail.latest : null;
    }
}
