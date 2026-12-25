import * as vscode from 'vscode';
import { BacklogBlock, LevelMoveReport, LevelSelection, emptyReport } from '../review-level-mover';
import { ReviewService, inactiveMessage } from '../review-service';
import { ReviewServices } from '../review-services';
import { LEVEL_LABELS, ReviewLevel, SHOWN_LEVELS, SHOWN_LEVELS_TOP_DOWN } from '../types';
import { LevelContentNode, ReviewNode } from '../view/review-node';
import { ReviewTreeProvider } from '../view/review-tree-provider';
import { pickOne } from '../../../shared/quick-input';

export type MoveDirection = 'up' | 'down' | 'pick' | ReviewLevel;

interface LevelPickItem<L extends ReviewLevel> extends vscode.QuickPickItem {
    level: L;
}

const MOVE_WITH_BACKLOG = 'Move with Backlog';

export function shiftedLevel(level: ReviewLevel, direction: 'up' | 'down'): ReviewLevel | null {
    const rank = SHOWN_LEVELS.indexOf(level) + (direction === 'up' ? 1 : -1);
    return rank >= 0 && rank < SHOWN_LEVELS.length ? SHOWN_LEVELS[rank] : null;
}

function targetLevel(direction: MoveDirection, current: ReviewLevel, picked: ReviewLevel | null): ReviewLevel | null {
    if (direction === 'pick') {
        return picked;
    }
    return direction === 'up' || direction === 'down' ? shiftedLevel(current, direction) : direction;
}

async function pickFrom<L extends ReviewLevel>(levels: readonly L[], current: L): Promise<L | null> {
    const items: LevelPickItem<L>[] = levels.map(level => ({
        level,
        label: LEVEL_LABELS[level],
        description: level === current ? 'current' : undefined,
    }));
    const picked = await pickOne(items, { title: 'Move to Level', placeHolder: 'Pick a review level' });
    return picked ? picked.level : null;
}

export function pickLevel(current: ReviewLevel): Promise<ReviewLevel | null> {
    return pickFrom(SHOWN_LEVELS_TOP_DOWN, current);
}

interface BlockedMove {
    service: ReviewService;
    target: ReviewLevel;
    blocks: readonly BacklogBlock[];
}

interface MoveBatch {
    service: ReviewService;
    source: ReviewLevel;
    target: ReviewLevel;
    selections: LevelSelection[];
}

async function moveSelections(batch: MoveBatch): Promise<LevelMoveReport> {
    return await batch.service.moveToLevel(batch.selections, batch.target);
}

function skipReason(direction: MoveDirection, current: ReviewLevel, target: ReviewLevel | null): string | null {
    if (!target) {
        return `there is no level ${direction === 'up' ? 'above' : 'below'} ${LEVEL_LABELS[current]}`;
    }
    if (target === current) {
        return `the changes are already on ${LEVEL_LABELS[target]}`;
    }
    return null;
}

export async function executeMoveLevel(
    services: ReviewServices,
    provider: ReviewTreeProvider,
    direction: MoveDirection,
    node: ReviewNode | undefined,
    selection: readonly ReviewNode[] | undefined,
): Promise<void> {
    if (!node || node.type === 'repository') {
        await vscode.window.showInformationMessage('Sonara Review: select a level, folder or file in the Review panel first.');
        return;
    }
    const nodes = (selection && selection.includes(node) ? selection : [node])
        .filter((current): current is LevelContentNode => current.type !== 'repository');
    const inactive = nodes.find(current => !services.get(current.project)?.isActive());
    if (inactive) {
        await vscode.window.showInformationMessage(inactiveMessage(services.get(inactive.project)));
        return;
    }
    const frozen = nodes.map(current => ({ current, selections: provider.selectionsOf(current) }));
    const picked = direction === 'pick' ? await pickFrom(SHOWN_LEVELS_TOP_DOWN, node.level) : null;
    if (direction === 'pick' && !picked) {
        return;
    }
    const batches = new Map<string, MoveBatch>();
    const skipped: string[] = [];
    for (const { current, selections } of frozen) {
        const target = targetLevel(direction, current.level, picked);
        const reason = skipReason(direction, current.level, target);
        if (!target || reason) {
            skipped.push(reason ?? '');
            continue;
        }
        const service = services.get(current.project);
        if (selections.length === 0 || !service) {
            skipped.push(`nothing is on the ${LEVEL_LABELS[current.level]} level there`);
            continue;
        }
        const key = `${current.project}\0${current.level}\0${target}`;
        const batch = batches.get(key) ?? { service, source: current.level, target, selections: [] };
        batch.selections.push(...selections);
        batches.set(key, batch);
    }
    if (batches.size === 0) {
        await vscode.window.showInformationMessage(`Sonara Review: nothing was moved, ${Array.from(new Set(skipped)).join('; ')}.`);
        return;
    }
    const total = emptyReport();
    const blocked: BlockedMove[] = [];
    for (const batch of batches.values()) {
        const report = await moveSelections(batch);
        mergeReport(total, report);
        if (report.backlogBlocks.length > 0) {
            blocked.push({ service: batch.service, target: batch.target, blocks: report.backlogBlocks });
        }
    }
    await showReport(total, blocked);
}

function mergeReport(total: LevelMoveReport, report: LevelMoveReport): void {
    total.failures.push(...report.failures);
    total.refusals.push(...report.refusals);
    total.stalePaths.push(...report.stalePaths);
}

async function moveBlocked(blocked: readonly BlockedMove[]): Promise<void> {
    const total = emptyReport();
    for (const { service, target, blocks } of blocked) {
        mergeReport(total, await service.moveWithBacklog(blocks, target));
    }
    await showReport(total, []);
}

async function showReport(report: LevelMoveReport, blocked: readonly BlockedMove[]): Promise<void> {
    const failures = report.failures.map(failure => `${failure.path}: ${failure.message}`);
    const refusals = report.refusals;
    const stalePaths = new Set(report.stalePaths);
    if (failures.length > 0) {
        await vscode.window.showErrorMessage(`Sonara Review could not update the git stage for ${failures.join('; ')}`);
    }
    if (refusals.length > 0) {
        const actions = blocked.length > 0 ? [MOVE_WITH_BACKLOG] : [];
        const chosen = await vscode.window.showWarningMessage(`Sonara Review did not move some changes. ${refusals.join(' ')}`, ...actions);
        if (chosen === MOVE_WITH_BACKLOG) {
            await moveBlocked(blocked);
        }
    }
    if (stalePaths.size > 0) {
        await vscode.window.showInformationMessage(
            `Sonara Review: ${Array.from(stalePaths).join(', ')} changed after the list was built. Levels were not changed, the list is being refreshed.`,
        );
    }
}
