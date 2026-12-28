import * as vscode from 'vscode';
import { countLines } from '../../../shared/file-measure';
import { CONTENT_ENCODING } from '../model/segment-codec';
import { LevelChangeReference } from '../review-service';
import { LevelChange, LevelDocument, ReviewLevel, SHOWN_LEVELS } from '../types';
import { LevelDocumentProvider, LevelDocumentSide } from './level-document-provider';

export const MOVE_CHANGE_COMMAND = 'sonara.review.moveChange';

export type ChangeMoveDirection = 'up' | 'down' | 'pick';

export interface ProjectChangeReference extends LevelChangeReference {
    project: string;
}

function describeLines(shown: LevelDocument): string | null {
    const before = countLines(Buffer.from(shown.before, CONTENT_ENCODING));
    const after = countLines(Buffer.from(shown.after, CONTENT_ENCODING));
    if (before === null || after === null) {
        return null;
    }
    if (shown.isBeforeMissing) {
        return `Lines: ${after}, new file`;
    }
    return shown.isAfterMissing ? `Lines: ${before}, deleted file` : `Lines: ${before} before, ${after} after`;
}

function lineCountLenses(shown: LevelDocument, side: LevelDocumentSide): vscode.CodeLens[] {
    const sideWithCount: LevelDocumentSide = shown.isAfterMissing ? 'before' : 'after';
    const title = side === sideWithCount ? describeLines(shown) : null;
    return title === null ? [] : [new vscode.CodeLens(new vscode.Range(0, 0, 0, 0), { title, command: '' })];
}

export class LevelChangeLensProvider implements vscode.CodeLensProvider, vscode.Disposable {
    private readonly emitter = new vscode.EventEmitter<void>();
    readonly onDidChangeCodeLenses = this.emitter.event;
    private readonly subscription: vscode.Disposable;

    constructor(private readonly documents: LevelDocumentProvider) {
        this.subscription = vscode.Disposable.from(
            documents.onDidChange(() => this.emitter.fire()),
            documents.onDidBuild(() => this.emitter.fire()),
        );
    }

    provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
        const address = this.documents.addressOf(document.uri);
        const shown = this.documents.shownDocument(document.uri);
        if (!shown) {
            return [];
        }
        const lenses = lineCountLenses(shown, address?.side ?? 'after');
        if (!address || address.side !== 'after') {
            return lenses;
        }
        const hasContentChange = shown.changes.some(change => !change.isExistence && change.label === null);
        for (const change of shown.changes) {
            const reference: ProjectChangeReference = {
                project: address.project,
                repoPath: address.repoPath,
                level: address.level,
                changeId: change.id,
                generation: shown.generation,
            };
            const range = this.rangeFor(document, change);
            if (change.isExistence && hasContentChange) {
                lenses.push(new vscode.CodeLens(range, { title: change.label ?? '', command: '' }));
                continue;
            }
            lenses.push(...this.lensesFor(range, reference, address.level, change.label, change.isMode));
        }
        return lenses;
    }

    private lensesFor(
        range: vscode.Range,
        reference: ProjectChangeReference,
        level: ReviewLevel,
        label: string | null,
        isMode: boolean,
    ): vscode.CodeLens[] {
        const rank = SHOWN_LEVELS.indexOf(level);
        const what = isMode ? 'Permissions ' : '';
        const lenses: vscode.CodeLens[] = [];
        if (label) {
            lenses.push(new vscode.CodeLens(range, { title: label, command: '' }));
        }
        if (rank < SHOWN_LEVELS.length - 1) {
            lenses.push(new vscode.CodeLens(range, {
                title: `Move ${what}Up`,
                command: MOVE_CHANGE_COMMAND,
                arguments: [reference, 'up'],
            }));
        }
        if (rank > 0) {
            lenses.push(new vscode.CodeLens(range, {
                title: `Move ${what}Down`,
                command: MOVE_CHANGE_COMMAND,
                arguments: [reference, 'down'],
            }));
        }
        lenses.push(new vscode.CodeLens(range, {
            title: `Move ${what}to Level...`,
            command: MOVE_CHANGE_COMMAND,
            arguments: [reference, 'pick'],
        }));
        return lenses;
    }

    private rangeFor(document: vscode.TextDocument, change: LevelChange): vscode.Range {
        const line = Math.max(0, Math.min(change.line, document.lineCount - 1));
        return new vscode.Range(line, 0, line, 0);
    }

    dispose(): void {
        this.subscription.dispose();
        this.emitter.dispose();
    }
}
