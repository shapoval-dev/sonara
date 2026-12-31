import { formatSize } from '../../../shared/format-size';
import { mediaKind, isPlayer, MediaKind } from '../../../shared/media/media-kind';
import { escapeHtml, renderMedia, renderNote } from '../../../shared/media/media-player-html';
import { buildWebviewHtml } from '../../../shared/webview/html-template';
import { MEDIA_DIMENSIONS_SCRIPT } from './binary-media-dimensions-script';
import { MEDIA_ZOOM_SCRIPT, MEDIA_ZOOM_STYLES, renderZoomBar } from './binary-media-zoom-script';
import { PLAYER_SYNC_SCRIPT } from './binary-player-sync-script';
import { IMAGE_CHANGES_SCRIPT, IMAGE_CHANGES_STYLES, renderImageChangesToggle } from './image-changes-script';

export type BinarySideContent =
    | { kind: 'file'; source: string; bytes: number; notice?: string }
    | { kind: 'note'; text: string };

export interface BinarySide {
    label: string;
    content: BinarySideContent;
}

const STYLES = `
body { padding: 0; margin: 0; }
.sides { display: grid; grid-template-columns: 1fr 1fr; gap: 1px; min-height: 100vh; background: var(--vscode-editorGroup-border); }
.sides.single { grid-template-columns: 1fr; }
.side { display: flex; flex-direction: column; background: var(--vscode-editor-background); min-width: 0; }
.side-header { display: flex; justify-content: space-between; gap: 8px; padding: 6px 12px; color: var(--vscode-descriptionForeground); border-bottom: 1px solid var(--vscode-editorGroup-border); }
.side-facts { flex: none; white-space: nowrap; }
.side-body { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 12px; }
.side-body img, .side-body video { max-width: 100%; max-height: calc(100vh - 64px); object-fit: contain; }
.side-body audio { width: 100%; }
.note { color: var(--vscode-descriptionForeground); text-align: center; }
`;

function renderContent(content: BinarySideContent, kind: MediaKind): string {
    return content.kind === 'note' ? renderNote(content.text) : renderMedia(content.source, kind, content.notice);
}

function renderFacts(bytes: number): string {
    return `<span class="side-facts" title="${bytes.toLocaleString('en-US')} bytes">${formatSize(bytes)}</span>`;
}

function renderSide(side: BinarySide, kind: MediaKind): string {
    const facts = side.content.kind === 'file' ? renderFacts(side.content.bytes) : '';
    return `<section class="side">
<div class="side-header"><span>${escapeHtml(side.label)}</span>${facts}</div>
<div class="side-body">${renderContent(side.content, kind)}</div>
</section>`;
}

export function buildBinaryDiffHtml(
    title: string,
    fileName: string,
    sides: readonly BinarySide[],
    mediaSource: string,
    areImageChangesShown: boolean,
): string {
    const kind = mediaKind(fileName);
    const isZoomable = kind === 'image' || kind === 'video';
    const isImagePair = kind === 'image' && sides.length === 2 && sides.every(side => side.content.kind === 'file');
    const classes = ['sides', ...(sides.length === 1 ? ['single'] : []), ...(isZoomable ? ['zoomable'] : [])].join(' ');
    const main = `<main class="${classes}">${sides.map(side => renderSide(side, kind)).join('')}</main>`;
    return buildWebviewHtml({
        title: escapeHtml(title),
        body: isZoomable ? `${renderZoomBar(isImagePair ? renderImageChangesToggle(areImageChangesShown) : '')}${main}` : main,
        extraStyles: `${STYLES}${isZoomable ? MEDIA_ZOOM_STYLES : ''}${isImagePair ? IMAGE_CHANGES_STYLES : ''}`,
        script: `${isZoomable ? `${MEDIA_DIMENSIONS_SCRIPT}${MEDIA_ZOOM_SCRIPT}` : ''}${isPlayer(kind) ? PLAYER_SYNC_SCRIPT : ''}${isImagePair ? IMAGE_CHANGES_SCRIPT : ''}`,
        mediaSource,
    });
}
