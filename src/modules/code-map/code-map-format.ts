import { formatSize } from '../../shared/format-size';
import { FileStats } from './code-map-scanner';
import { CodeMapTotals } from './code-map-tree';

function describeChanges(added: number, removed: number): string[] {
    return added > 0 || removed > 0 ? [`+${added} -${removed}`] : [];
}

export function describeTotals(totals: CodeMapTotals): string {
    return [`files: ${totals.files}`, `lines: ${totals.lines}`, formatSize(totals.bytes), ...describeChanges(totals.added, totals.removed)].join(' · ');
}

export function describeFile(stats: FileStats): string {
    if (stats.isDeleted) {
        return ['deleted', `+${stats.added} -${stats.removed}`].join(' · ');
    }
    const lines = stats.lines === null ? [] : [`lines: ${stats.lines}`];
    return [...lines, formatSize(stats.bytes), ...describeChanges(stats.added, stats.removed)].join(' · ');
}
