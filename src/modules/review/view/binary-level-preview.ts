import * as path from 'path';
import * as vscode from 'vscode';
import { isPlayer, mediaKind } from '../../../shared/media/media-kind';
import { PreviewAudioTranscoder, PreviewMedia } from '../../../shared/media/preview-audio-transcoder';
import { MAX_BINARY_COPY_BYTES } from '../frontiers/file-stack';
import { LEVEL_LABELS, LevelDocument, LevelDocumentSideName, ReviewLevel } from '../types';
import { BinarySide, BinarySideContent, buildBinaryDiffHtml } from './binary-diff-html';

const VIEW_TYPE = 'sonara.review.binaryDiff';
const IMAGE_CHANGES_SHOWN_KEY = 'sonara.review.imageChangesShown';
const PLAYABLE_COPY_SUFFIX = '.preview.mp4';
const NOT_KEPT = `not kept: accepted before Sonara kept copies of binary files, or larger than ${MAX_BINARY_COPY_BYTES / 1024 / 1024} MB`;

interface ImageChangesShownMessage {
    type: 'imageChangesShown';
    isShown: boolean;
}

function isImageChangesShownMessage(message: unknown): message is ImageChangesShownMessage {
    return typeof message === 'object' && message !== null
        && 'type' in message && message.type === 'imageChangesShown'
        && 'isShown' in message && typeof message.isShown === 'boolean';
}

function folderName(repoPath: string): string {
    return repoPath.replace(/[^\w.-]+/g, '-');
}

export class BinaryLevelPreview implements vscode.Disposable {
    private panel: vscode.WebviewPanel | undefined;
    private shownFile: vscode.Uri | null = null;
    private revision = 0;

    constructor(
        private readonly root: vscode.Uri,
        private readonly transcoder: PreviewAudioTranscoder,
        private readonly memory: vscode.Memento,
    ) {}

    async clear(): Promise<void> {
        await vscode.workspace.fs.delete(this.root, { recursive: true, useTrash: false }).then(undefined, () => undefined);
    }

    async open(file: vscode.Uri, repoPath: string, level: ReviewLevel, document: LevelDocument): Promise<void> {
        const name = path.posix.basename(repoPath);
        const panel = this.revealPanel(`${name} (${LEVEL_LABELS[level]})`);
        this.shownFile = file;
        this.revision++;
        const isAdded = document.isBeforeMissing && !document.isAfterMissing;
        const after: BinarySide = {
            label: isAdded ? `Added on ${LEVEL_LABELS[level]}` : `After, with ${LEVEL_LABELS[level]}`,
            content: await this.sideContent(panel.webview, repoPath, level, 'after', name, document),
        };
        const sides: BinarySide[] = isAdded
            ? [after]
            : [{ label: 'Before', content: await this.sideContent(panel.webview, repoPath, level, 'before', name, document) }, after];
        panel.webview.html = buildBinaryDiffHtml(
            panel.title,
            name,
            sides,
            panel.webview.cspSource,
            this.memory.get<boolean>(IMAGE_CHANGES_SHOWN_KEY, true),
        );
    }

    fileIn(tab: vscode.TabInputWebview): vscode.Uri | null {
        return tab.viewType.endsWith(VIEW_TYPE) ? this.shownFile : null;
    }

    dispose(): void {
        this.panel?.dispose();
    }

    private revealPanel(title: string): vscode.WebviewPanel {
        if (this.panel) {
            this.panel.title = title;
            this.panel.reveal(undefined, true);
            return this.panel;
        }
        const panel = vscode.window.createWebviewPanel(
            VIEW_TYPE,
            title,
            { viewColumn: vscode.ViewColumn.Active, preserveFocus: true },
            { localResourceRoots: [this.root], enableScripts: true },
        );
        panel.webview.onDidReceiveMessage((message: unknown) => {
            if (isImageChangesShownMessage(message)) {
                void this.memory.update(IMAGE_CHANGES_SHOWN_KEY, message.isShown);
            }
        });
        panel.onDidDispose(() => {
            if (this.panel === panel) {
                this.panel = undefined;
            }
        });
        this.panel = panel;
        return panel;
    }

    private async sideContent(
        webview: vscode.Webview,
        repoPath: string,
        level: ReviewLevel,
        side: LevelDocumentSideName,
        name: string,
        document: LevelDocument,
    ): Promise<BinarySideContent> {
        const isMissing = side === 'before' ? document.isBeforeMissing : document.isAfterMissing;
        if (isMissing) {
            return { kind: 'note', text: side === 'before' ? `The file is added on the ${LEVEL_LABELS[level]} level.` : `The file is deleted on the ${LEVEL_LABELS[level]} level.` };
        }
        const content = side === 'before' ? document.binaryBefore : document.binaryAfter;
        if (content === undefined) {
            return { kind: 'note', text: `This version was ${NOT_KEPT}.` };
        }
        const target = await this.write(repoPath, level, side, name, content);
        const media = await this.playable(target, name);
        const source = webview.asWebviewUri(media.file).with({ query: `revision=${this.revision}` });
        return { kind: 'file', source: source.toString(), bytes: content.length, notice: media.notice };
    }

    private async playable(target: vscode.Uri, name: string): Promise<PreviewMedia> {
        if (!isPlayer(mediaKind(name))) {
            return { file: target };
        }
        return this.transcoder.playable(target, target.with({ path: `${target.path}${PLAYABLE_COPY_SUFFIX}` }));
    }

    private async write(
        repoPath: string,
        level: ReviewLevel,
        side: LevelDocumentSideName,
        name: string,
        content: Buffer,
    ): Promise<vscode.Uri> {
        const directory = vscode.Uri.joinPath(this.root, folderName(repoPath), level, side);
        await vscode.workspace.fs.createDirectory(directory);
        const target = vscode.Uri.joinPath(directory, name);
        await vscode.workspace.fs.writeFile(target, content);
        return target;
    }
}
