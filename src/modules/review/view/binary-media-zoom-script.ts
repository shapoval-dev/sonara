export const MEDIA_ZOOM_STYLES = `
.sides.zoomable { height: calc(100vh - 33px); min-height: 0; }
.sides.zoomable .side { min-height: 0; }
.sides.zoomable .side-body { overflow: auto; align-items: flex-start; justify-content: flex-start; min-height: 0; }
.sides.zoomable .side-body.pannable { cursor: grab; }
.sides.zoomable .side-body.panning { cursor: grabbing; user-select: none; }
.sides.zoomable .side-body img, .sides.zoomable .side-body video { margin: auto; max-width: none; max-height: none; flex: none; }
.sides.zoomable .side-body .note { margin: 0 auto; }
.sides.zoomable .side-body .note:only-child { margin: auto; }
.zoom-bar { display: flex; align-items: center; gap: 4px; height: 32px; padding: 0 12px; border-bottom: 1px solid var(--vscode-editorGroup-border); background: var(--vscode-editor-background); }
.zoom-bar button { background: none; border: 1px solid transparent; border-radius: 3px; color: var(--vscode-foreground); cursor: pointer; padding: 2px 8px; font: inherit; }
.zoom-bar button:hover { background: var(--vscode-toolbar-hoverBackground); }
.zoom-bar button.active { border-color: var(--vscode-focusBorder); }
.zoom-level { min-width: 48px; text-align: center; color: var(--vscode-descriptionForeground); }
`;

export function renderZoomBar(extraControls: string): string {
    return `<div class="zoom-bar">
<button type="button" data-zoom="out" title="Zoom Out">-</button>
<span class="zoom-level"></span>
<button type="button" data-zoom="in" title="Zoom In">+</button>
<button type="button" data-zoom="fit" title="Fit to Window">Fit</button>
<button type="button" data-zoom="actual" title="Actual Size">100%</button>
${extraControls}
</div>`;
}

export const MEDIA_ZOOM_SCRIPT = `
(() => {
    const STEP = 1.25;
    const WHEEL_SPEED = 0.0022;
    const MIN_SCALE = 0.05;
    const MAX_SCALE = 32;
    const BODY_PADDING = 24;
    const NOTE_GAP = 8;
    const PAN_THRESHOLD = 4;
    const PLAYER_CONTROLS_HEIGHT = 80;
    const bodies = Array.from(document.querySelectorAll('.side-body'));
    const mediaOf = new Map(bodies.map(body => [body, body.querySelector('img, video')]));
    const level = document.querySelector('.zoom-level');
    const fitButton = document.querySelector('[data-zoom="fit"]');
    let scale = 1;
    let isFit = true;
    let isSyncing = false;

    const widthOf = media => media.naturalWidth || media.videoWidth || 0;
    const heightOf = media => media.naturalHeight || media.videoHeight || 0;
    const loadedBodies = () => bodies.filter(body => mediaOf.get(body) && widthOf(mediaOf.get(body)) > 0);

    const fitScale = () => {
        const scales = loadedBodies().map(body => {
            const media = mediaOf.get(body);
            const note = body.querySelector('.note');
            const width = body.clientWidth - BODY_PADDING;
            const height = body.clientHeight - BODY_PADDING - (note ? note.offsetHeight + NOTE_GAP : 0);
            return Math.min(width / widthOf(media), height / heightOf(media), 1);
        });
        return scales.length > 0 ? Math.max(Math.min(...scales), MIN_SCALE) : 1;
    };

    const canPan = body => body.scrollWidth > body.clientWidth || body.scrollHeight > body.clientHeight;

    const apply = () => {
        for (const body of loadedBodies()) {
            const media = mediaOf.get(body);
            media.style.width = widthOf(media) * scale + 'px';
            media.style.height = heightOf(media) * scale + 'px';
        }
        for (const body of bodies) {
            body.classList.toggle('pannable', canPan(body));
        }
        level.textContent = Math.round(scale * 100) + '%';
        fitButton.classList.toggle('active', isFit);
    };

    const zoomAt = (next, body, x, y) => {
        const media = mediaOf.get(body);
        const before = media.getBoundingClientRect();
        const ratioX = (x - before.left) / before.width;
        const ratioY = (y - before.top) / before.height;
        scale = Math.min(Math.max(next, MIN_SCALE), MAX_SCALE);
        isFit = false;
        apply();
        const after = media.getBoundingClientRect();
        body.scrollLeft += after.left + ratioX * after.width - x;
        body.scrollTop += after.top + ratioY * after.height - y;
    };

    const zoomCentered = next => {
        const [body] = loadedBodies();
        if (body) {
            const box = body.getBoundingClientRect();
            zoomAt(next, body, box.left + box.width / 2, box.top + box.height / 2);
        }
    };

    const fit = () => {
        isFit = true;
        scale = fitScale();
        apply();
    };

    const isOnPlayerControls = (media, y) =>
        media.tagName === 'VIDEO' && y > media.getBoundingClientRect().bottom - PLAYER_CONTROLS_HEIGHT;

    const enablePan = (body, media) => {
        let start = null;
        body.addEventListener('dragstart', event => event.preventDefault());
        body.addEventListener('pointerdown', event => {
            const isOnMedia = event.target === media;
            if (event.button === 0 && isOnMedia && canPan(body) && !isOnPlayerControls(media, event.clientY)) {
                start = { x: event.clientX, y: event.clientY, left: body.scrollLeft, top: body.scrollTop };
            }
        });
        body.addEventListener('pointermove', event => {
            if (!start) {
                return;
            }
            const shiftX = event.clientX - start.x;
            const shiftY = event.clientY - start.y;
            if (!body.classList.contains('panning')) {
                if (event.buttons === 0) {
                    start = null;
                    return;
                }
                if (Math.hypot(shiftX, shiftY) < PAN_THRESHOLD) {
                    return;
                }
                body.setPointerCapture(event.pointerId);
                body.classList.add('panning');
            }
            body.scrollLeft = start.left - shiftX;
            body.scrollTop = start.top - shiftY;
        });
        const stop = () => {
            start = null;
            body.classList.remove('panning');
        };
        body.addEventListener('pointerup', stop);
        body.addEventListener('pointercancel', stop);
    };

    document.querySelector('.zoom-bar').addEventListener('click', event => {
        const action = event.target.closest('button')?.dataset.zoom;
        if (action === 'in') {
            zoomCentered(scale * STEP);
        } else if (action === 'out') {
            zoomCentered(scale / STEP);
        } else if (action === 'fit') {
            fit();
        } else if (action === 'actual') {
            zoomCentered(1);
        }
    });

    for (const body of bodies) {
        const media = mediaOf.get(body);
        if (media) {
            body.addEventListener('wheel', event => {
                if (event.deltaY === 0 || event.shiftKey || widthOf(media) === 0) {
                    return;
                }
                event.preventDefault();
                zoomAt(scale * Math.exp(-event.deltaY * WHEEL_SPEED), body, event.clientX, event.clientY);
            }, { passive: false });
            enablePan(body, media);
            for (const loaded of ['load', 'loadedmetadata']) {
                media.addEventListener(loaded, () => (isFit ? fit() : apply()));
            }
        }
        body.addEventListener('scroll', () => {
            if (isSyncing) {
                return;
            }
            isSyncing = true;
            for (const other of bodies) {
                if (other !== body) {
                    other.scrollLeft = body.scrollLeft;
                    other.scrollTop = body.scrollTop;
                }
            }
            requestAnimationFrame(() => { isSyncing = false; });
        });
    }

    window.addEventListener('resize', () => (isFit ? fit() : apply()));
    fit();
})();
`;
