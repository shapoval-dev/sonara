export const IMAGE_CHANGES_STYLES = `
.sides.zoomable .side-body .image-frame { position: relative; flex: none; margin: auto; }
.sides.zoomable .side-body .image-frame img { display: block; margin: 0; }
.image-changes { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.sides:not(.changes-shown) .image-changes { display: none; }
.image-changes path { vector-effect: non-scaling-stroke; stroke-linecap: square; fill: none; }
.image-changes .halo { stroke: var(--vscode-editor-background); stroke-width: 3; stroke-opacity: 0.6; }
.image-changes .outline { stroke: var(--change-color); stroke-width: 1; }
.image-changes.hatching { background: repeating-linear-gradient(-45deg, var(--change-color) 0 1px, transparent 1px 10px); opacity: 0.5; }
.side:first-child .image-changes { --change-color: var(--vscode-charts-red); }
.side:last-child .image-changes { --change-color: var(--vscode-charts-green); }
.changes-status { color: var(--vscode-descriptionForeground); }
`;

export function renderImageChangesToggle(isShown: boolean): string {
    return `<button type="button" class="changes-toggle" aria-pressed="${isShown}" title="Outline what differs between the two images">Changes</button>
<span class="changes-status" role="status"></span>`;
}

export const IMAGE_CHANGES_SCRIPT = `
(() => {
    const SQUARE_SIDE = 64;
    const MIN_SQUARES_PER_IMAGE = 8;
    const CELLS_PER_SQUARE = 9;
    const MAX_COMPARED_SIDE = 2048;
    const TOLERANCE = 32;
    const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
    const host = acquireVsCodeApi();
    const sides = document.querySelector('.sides');
    const toggle = document.querySelector('.changes-toggle');
    const status = document.querySelector('.changes-status');
    const images = Array.from(document.querySelectorAll('.side-body img'));
    let isShown = toggle.getAttribute('aria-pressed') === 'true';
    let comparison = null;

    const loadReadable = async image => {
        const readable = new Image();
        readable.crossOrigin = 'anonymous';
        readable.src = image.src;
        await readable.decode();
        return readable;
    };

    const frameOf = (before, after) => {
        const skew = Math.abs(before.naturalWidth * after.naturalHeight - after.naturalWidth * before.naturalHeight);
        const isSameShape = skew <= Math.max(after.naturalWidth, after.naturalHeight);
        const width = isSameShape ? after.naturalWidth : Math.max(before.naturalWidth, after.naturalWidth);
        const height = isSameShape ? after.naturalHeight : Math.max(before.naturalHeight, after.naturalHeight);
        const ratio = Math.min(1, MAX_COMPARED_SIDE / Math.max(width, height));
        return { isSameShape, width, height, ratio };
    };

    const readPixels = (image, frame) => {
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(frame.width * frame.ratio);
        canvas.height = Math.ceil(frame.height * frame.ratio);
        const context = canvas.getContext('2d', { willReadFrequently: true });
        const width = frame.isSameShape ? frame.width : image.naturalWidth;
        const height = frame.isSameShape ? frame.height : image.naturalHeight;
        context.drawImage(image, 0, 0, width * frame.ratio, height * frame.ratio);
        return context.getImageData(0, 0, canvas.width, canvas.height);
    };

    const isDifferent = (before, after, index) => {
        const alphaBefore = before[index + 3];
        const alphaAfter = after[index + 3];
        if (Math.abs(alphaBefore - alphaAfter) > TOLERANCE) {
            return true;
        }
        for (let channel = index; channel < index + 3; channel++) {
            if (Math.abs(before[channel] * alphaBefore - after[channel] * alphaAfter) > TOLERANCE * 255) {
                return true;
            }
        }
        return false;
    };

    const findChangedCells = (before, after, cellSide) => {
        const columns = Math.ceil(before.width / cellSide);
        const rows = Math.ceil(before.height / cellSide);
        const cells = new Uint8Array(columns * rows);
        const exactBefore = new Uint32Array(before.data.buffer);
        const exactAfter = new Uint32Array(after.data.buffer);
        for (let y = 0; y < before.height; y++) {
            for (let x = 0; x < before.width; x++) {
                const pixel = y * before.width + x;
                if (exactBefore[pixel] === exactAfter[pixel]) {
                    continue;
                }
                const cell = Math.floor(y / cellSide) * columns + Math.floor(x / cellSide);
                if (cells[cell] === 0 && isDifferent(before.data, after.data, pixel * 4)) {
                    cells[cell] = 1;
                }
            }
        }
        return { cells, columns, rows };
    };

    const drawSquares = ({ cells, columns, rows }, radius) => {
        const joined = new Uint8Array(cells.length);
        for (let row = 0; row < rows; row++) {
            for (let column = 0; column < columns; column++) {
                if (cells[row * columns + column] === 0) {
                    continue;
                }
                const left = Math.max(0, column - radius);
                const right = Math.min(columns, column + radius + 1);
                for (let y = Math.max(0, row - radius); y < Math.min(rows, row + radius + 1); y++) {
                    joined.fill(1, y * columns + left, y * columns + right);
                }
            }
        }
        return { cells: joined, columns, rows };
    };

    const runsOf = (length, isInside) => {
        const runs = [];
        let start = -1;
        for (let position = 0; position <= length; position++) {
            const inside = position < length && isInside(position);
            if (inside && start < 0) {
                start = position;
            } else if (!inside && start >= 0) {
                runs.push([start, position]);
                start = -1;
            }
        }
        return runs;
    };

    const tracePaths = ({ cells, columns, rows }, unit) => {
        const at = (column, row) =>
            column >= 0 && column < columns && row >= 0 && row < rows && cells[row * columns + column] === 1;
        let area = '';
        let outline = '';
        for (let row = 0; row <= rows; row++) {
            for (const [start, end] of runsOf(columns, column => at(column, row))) {
                area += 'M' + start * unit + ' ' + row * unit + 'H' + end * unit + 'V' + (row + 1) * unit + 'H' + start * unit + 'Z';
            }
            for (const [start, end] of runsOf(columns, column => at(column, row) !== at(column, row - 1))) {
                outline += 'M' + start * unit + ' ' + row * unit + 'H' + end * unit;
            }
        }
        for (let column = 0; column <= columns; column++) {
            for (const [start, end] of runsOf(rows, row => at(column, row) !== at(column - 1, row))) {
                outline += 'M' + column * unit + ' ' + start * unit + 'V' + end * unit;
            }
        }
        return { area, outline };
    };

    const createShape = (tag, attributes) => {
        const shape = document.createElementNS(SVG_NAMESPACE, tag);
        for (const [name, value] of Object.entries(attributes)) {
            shape.setAttribute(name, value);
        }
        return shape;
    };

    const overlay = (image, frame, paths, clipId) => {
        const width = frame.isSameShape ? frame.width : image.naturalWidth;
        const height = frame.isSameShape ? frame.height : image.naturalHeight;
        const clip = createShape('clipPath', { id: clipId, clipPathUnits: 'objectBoundingBox' });
        clip.append(createShape('path', { d: paths.area, transform: 'scale(' + 1 / width + ' ' + 1 / height + ')' }));
        const drawing = createShape('svg', {
            class: 'image-changes',
            viewBox: '0 0 ' + width + ' ' + height,
            preserveAspectRatio: 'none',
        });
        drawing.append(
            clip,
            createShape('path', { class: 'halo', d: paths.outline }),
            createShape('path', { class: 'outline', d: paths.outline }),
        );
        const hatching = document.createElement('div');
        hatching.className = 'image-changes hatching';
        hatching.style.clipPath = 'url(#' + clipId + ')';
        const holder = document.createElement('div');
        holder.className = 'image-frame';
        image.replaceWith(holder);
        holder.append(image, hatching, drawing);
    };

    const compare = async () => {
        const [before, after] = await Promise.all(images.map(loadReadable));
        const frame = frameOf(before, after);
        const squareSide = Math.min(SQUARE_SIDE, Math.max(frame.width, frame.height) / MIN_SQUARES_PER_IMAGE) * frame.ratio;
        const cellSide = Math.max(1, Math.round(squareSide / CELLS_PER_SQUARE));
        const changed = findChangedCells(readPixels(before, frame), readPixels(after, frame), cellSide);
        if (!changed.cells.includes(1)) {
            return 'No visible changes';
        }
        const squares = drawSquares(changed, Math.round((squareSide / cellSide - 1) / 2));
        const paths = tracePaths(squares, cellSide / frame.ratio);
        overlay(images[0], frame, paths, 'changes-before');
        overlay(images[1], frame, paths, 'changes-after');
        return '';
    };

    const show = async () => {
        toggle.classList.toggle('active', isShown);
        toggle.setAttribute('aria-pressed', String(isShown));
        sides.classList.toggle('changes-shown', isShown);
        if (isShown) {
            comparison ??= compare().catch(error => 'Cannot compare the images: ' + error.message);
        }
        const text = isShown ? await comparison : '';
        status.textContent = isShown ? text : '';
    };

    toggle.addEventListener('click', () => {
        isShown = !isShown;
        host.postMessage({ type: 'imageChangesShown', isShown });
        void show();
    });
    void show();
})();
`;
