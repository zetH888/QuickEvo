/** Karta w miejscu danych, których jeszcze nie ma: czego brakuje i przycisk, który to wczyta. */
export function renderEmptyStart(parent, title, text, onSync = () => document.getElementById('import-google-drive-button')?.click()) {
    const card = document.createElement('section');
    card.className = 'empty-start';
    for (const [tag, content] of [['h2', title], ['p', text], ['button', 'Synchronizuj z Dyskiem']]) {
        const el = document.createElement(tag);
        el.textContent = content;
        card.append(el);
    }
    card.lastChild.type = 'button';
    card.lastChild.addEventListener('click', onSync);
    parent.append(card);
    return card;
}

export function updateResultsCountInfoDom(resultsInfoEl, { matchedCount = 0, loadedFileCount = 0 } = {}) {
    if (!resultsInfoEl) return;
    const a = Number.isFinite(matchedCount) ? matchedCount : 0;
    const b = Number.isFinite(loadedFileCount) ? loadedFileCount : 0;
    resultsInfoEl.innerHTML = `Trasy: ${a} / ${b}`;
}

const CATEGORY_NAMES = { STANDARD: 'Standard', WIECZOREK: 'Wieczorek', SOBOTA: 'Sobota', NIEDZIELA: 'Niedziela' };
/** Etykieta kategorii trasy. Ikonę i kolor daje CSS według `data-route-category`. */
export function createCategoryBadge(category) {
    const badge = document.createElement('span');
    badge.className = 'route-category-badge';
    badge.dataset.routeCategory = category;
    badge.textContent = CATEGORY_NAMES[category] ?? category;
    return badge;
}

// iOS shows the pressed state of a button only when something listens for touches.
globalThis.document?.addEventListener('touchstart', () => {}, { passive: true });

/** New cards rise once. Only those on the screen move, and they are readable from the first frame. */
export function riseIn(cards) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const seen = [];
    for (const card of cards) {
        const { top, bottom, height } = card.getBoundingClientRect();
        if (top >= innerHeight) break;
        if (height && bottom > 0) seen.push(card);
    }
    for (const card of seen) {
        card.animate([{ opacity: .35, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
            { duration: 180, easing: 'ease-out' });
    }
}
