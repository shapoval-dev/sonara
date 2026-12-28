export const MEDIA_DIMENSIONS_SCRIPT = `
(() => {
    for (const side of document.querySelectorAll('.side')) {
        const media = side.querySelector('img, video');
        const facts = side.querySelector('.side-facts');
        if (!media || !facts) {
            continue;
        }
        const size = facts.textContent;
        const show = () => {
            const width = media.naturalWidth || media.videoWidth || 0;
            const height = media.naturalHeight || media.videoHeight || 0;
            if (width > 0 && height > 0) {
                facts.textContent = width + ' × ' + height + ' px · ' + size;
            }
        };
        media.addEventListener('load', show);
        media.addEventListener('loadedmetadata', show);
        show();
    }
})();
`;
