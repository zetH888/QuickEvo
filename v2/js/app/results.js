/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { createResultsCategoryController, createResultsRenderer, updateResultsCountInfoDom } from '../ui/ui-components.js?v=source-table';
import { highlightText } from '../core/formatters/highlight.js';
import { toTitleCase } from '../core/formatters/title-case.js';
import { ROUTE_CATEGORIES_ORDER, ROUTE_CATEGORY_STORAGE_PREFIX } from '../config/constants.js';
import { debounce, escapeHtml } from '../core/utils.js';
import { setElementHtml, isEmptyCell } from './display.js';
/** @import { createPreferencesBindings } from './preferences.js' */
/** @import { createNavigationBindings } from './navigation.js' */
/** @import { createRoutesBindings } from './routes.js' */
/** @import { createDirectoryBindings } from './directory.js' */
/** @import { createDriverGridBindings } from './driver-grid.js' */
/** @import { createSearchBindings } from './search.js' */
/** @import { createPreviewBindings } from './preview.js' */

/**
 * @param {object} deps
 * @param {any} deps.dataStore
 * @param {ReturnType<typeof getAppDomRefs>} deps.dom
 * @param {any} deps.session
 * @param {any} deps.loadedFiles
 * @param {any} deps.fullFileData
 * @param {any} deps.routeName
 * @param {any} deps.formatRouteNameForResults
 * @param {any} deps.extractRouteCodeFromFileName
 * @param {any} deps.currentResults
 * @param {ReturnType<typeof createPreferencesBindings>} deps.preferences
 * @param {ReturnType<typeof createNavigationBindings>} deps.navigation
 * @param {ReturnType<typeof createRoutesBindings>} deps.routes
 * @param {ReturnType<typeof createDirectoryBindings>} deps.directory
 * @param {ReturnType<typeof createDriverGridBindings>} deps.driverGrid
 * @param {ReturnType<typeof createSearchBindings>} deps.search
 * @param {ReturnType<typeof createPreviewBindings>} deps.preview
 */
export function createResultsBindings(deps) {
    const { dataStore, dom, session, loadedFiles, fullFileData, routeName, formatRouteNameForResults, extractRouteCodeFromFileName, currentResults } = deps;

    let resultsCategoryController = null;

    let resultsRenderer = null;

    const matchedResults = dataStore.getMatchedResults();

    let pendingResultsScrollRestoreRunner = null;

    let resultsListLayoutObservers = { resize: null, mutation: null };

    /**
     * Konfiguruje obserwatory listy wyników, aby:
     * - utrzymać poprawne wysokości sekcji kategorii (po renderze i mutacjach DOM),
     * - umożliwić deterministyczne przywrócenie scrolla po powrocie z podglądu.
     */
    function setupResultsListLayoutObservers() {
        if (!dom.resultsList) return;

        const debouncedUpdate = debounce(() => {
            syncRouteCategorySectionHeights();
            requestResultsScrollRestore({ reason: 'results_list_layout' });
        }, 120);

        if (resultsListLayoutObservers.mutation) {
            try { resultsListLayoutObservers.mutation.disconnect(); } catch { }
            resultsListLayoutObservers.mutation = null;
        }
        if (resultsListLayoutObservers.resize) {
            try { resultsListLayoutObservers.resize.disconnect(); } catch { }
            resultsListLayoutObservers.resize = null;
        }

        resultsListLayoutObservers.mutation = new MutationObserver(() => debouncedUpdate());
        resultsListLayoutObservers.mutation.observe(dom.resultsList, { childList: true, subtree: true, attributes: true });

        if (typeof ResizeObserver === 'function') {
            resultsListLayoutObservers.resize = new ResizeObserver(() => debouncedUpdate());
            resultsListLayoutObservers.resize.observe(dom.resultsList);
        }

        debouncedUpdate();
    }

    function cssEscapeAttrValue(value) {
        const v = String(value ?? '');
        if (typeof CSS !== 'undefined' && CSS && typeof CSS.escape === 'function') return CSS.escape(v);
        return v.replace(/["\\\]]/g, '\\$&');
    }

    function findResultRowElement(fileName, rowIndex) {
        if (!dom.resultsList) return null;
        const safeName = String(fileName ?? '');
        const idx = Number(rowIndex);
        if (!safeName || !Number.isFinite(idx)) return null;
        const selector = `.result-row[data-file-name="${cssEscapeAttrValue(safeName)}"][data-row-index="${String(idx)}"]`;
        try { return dom.resultsList.querySelector(selector); } catch { return null; }
    }

    function clearActiveResultRow() {
        if (!dom.resultsList) return;
        const active = dom.resultsList.querySelectorAll('.result-row--active');
        for (const el of active) {
            try { el.classList.remove('result-row--active'); } catch { }
        }
    }

    function cancelResultsScrollRestore() {
        if (!pendingResultsScrollRestoreRunner) return;
        try { window.cancelAnimationFrame(pendingResultsScrollRestoreRunner.rafId); } catch { }
        pendingResultsScrollRestoreRunner = null;
    }

    function applyResultsScrollRestoreOnce() {
        if (!session.pendingResultsScrollRestore || !dom.resultsList) return true;

        const expectedQuery = String(session.pendingResultsScrollRestore.query || '').trim();
        const currentQuery = String(dataStore.getLastQuery() || '').trim();
        if (expectedQuery && currentQuery && expectedQuery !== currentQuery) {
            session.pendingResultsScrollRestore = null;
            return true;
        }

        const rowEl = findResultRowElement(session.pendingResultsScrollRestore.fileName, session.pendingResultsScrollRestore.rowIndex);
        if (!rowEl) return false;

        const details = rowEl.closest('details');
        if (details) details.open = true;
        clearActiveResultRow();
        try { rowEl.classList.add('result-row--active'); } catch { }

        const rowRect = rowEl.getBoundingClientRect();
        const containerRect = dom.resultsList.getBoundingClientRect();
        const currentScrollTop = Number(dom.resultsList.scrollTop) || 0;
        const rowTopInContainer = (rowRect.top - containerRect.top) + currentScrollTop;
        const savedOffset = Number(session.pendingResultsScrollRestore.rowOffsetTop);
        const savedScrollTop = Number(session.pendingResultsScrollRestore.scrollTop);

        let desiredScrollTop = Number.isFinite(savedOffset)
            ? (rowTopInContainer - savedOffset)
            : (Number.isFinite(savedScrollTop) ? savedScrollTop : 0);

        const maxScrollTop = Math.max(0, dom.resultsList.scrollHeight - dom.resultsList.clientHeight);
        desiredScrollTop = Math.min(Math.max(0, desiredScrollTop), maxScrollTop);

        try { dom.resultsList.scrollTop = desiredScrollTop; } catch { }

        try {
            if (Number.isFinite(session.pendingResultsScrollRestore.viewportY)) {
                window.scrollBy({top:rowEl.getBoundingClientRect().top - session.pendingResultsScrollRestore.viewportY, behavior:'instant'});
            }
            const afterRowRect = rowEl.getBoundingClientRect();
            const afterContainerRect = dom.resultsList.getBoundingClientRect();
            const margin = 10;
            const isVisible = afterRowRect.top >= afterContainerRect.top + margin && afterRowRect.bottom <= afterContainerRect.bottom - margin;
            if (!isVisible && typeof rowEl.scrollIntoView === 'function') rowEl.scrollIntoView({ block: 'nearest' });
        } catch { }

        session.pendingResultsScrollRestore = null;
        return true;
    }

    /**
     * Próbuje przywrócić scroll listy wyników po powrocie z podglądu.
     * Mechanizm odpala się wielokrotnie w `requestAnimationFrame`, aby poczekać na render DOM po `popstate`.
     *
     * @param {{ reason?: string }} [opts]
     */
    function requestResultsScrollRestore(opts = {}) {
        if (!session.pendingResultsScrollRestore || !dom.resultsList) return;
        if (pendingResultsScrollRestoreRunner) return;

        pendingResultsScrollRestoreRunner = {
            attempt: 0,
            maxAttempts: 24,
            rafId: 0,
            reason: String(opts?.reason || '')
        };
        const run = () => {
            if (!pendingResultsScrollRestoreRunner) return;
            const done = applyResultsScrollRestoreOnce();
            if (done) { pendingResultsScrollRestoreRunner = null; return; }
            pendingResultsScrollRestoreRunner.attempt += 1;
            if (pendingResultsScrollRestoreRunner.attempt >= pendingResultsScrollRestoreRunner.maxAttempts) {
                pendingResultsScrollRestoreRunner = null;
                session.pendingResultsScrollRestore = null;
                return;
            }
            pendingResultsScrollRestoreRunner.rafId = window.requestAnimationFrame(run);
        };

        pendingResultsScrollRestoreRunner.rafId = window.requestAnimationFrame(run);
    }

    /**
     * Zapamiętuje pozycję scrolla i kontekst klikniętego wyniku, żeby po Back/„Powrót” wrócić dokładnie
     * w to samo miejsce na liście.
     *
     * @param {Element|null} anchorEl
     * @param {{ fileName?: string, rowIndex?: number }} opts
     */
    function capturePendingResultsScrollRestore(anchorEl, { fileName, rowIndex } = {}) {
        if (!dom.resultsList) return;
        const safeName = String(fileName ?? '');
        const idx = Number(rowIndex);
        if (!safeName || !Number.isFinite(idx)) return;

        cancelResultsScrollRestore();

        const scrollTop = Number(dom.resultsList.scrollTop) || 0;
        let rowOffsetTop = 0;
        try {
            if (anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
                const rowRect = anchorEl.getBoundingClientRect();
                const containerRect = dom.resultsList.getBoundingClientRect();
                const off = rowRect.top - containerRect.top;
                if (Number.isFinite(off)) rowOffsetTop = off;
            }
        } catch { }

        session.pendingResultsScrollRestore = {
            query: String(dataStore.getLastQuery() || '').trim(),
            fileName: safeName,
            rowIndex: idx,
            scrollTop,
            rowOffsetTop,
            viewportY: anchorEl?.getBoundingClientRect().top,
            ts: Date.now()
        };

        const rowEl = anchorEl && anchorEl.classList && anchorEl.classList.contains('result-row')
            ? anchorEl
            : findResultRowElement(safeName, idx);
        if (rowEl) {
            clearActiveResultRow();
            try { rowEl.classList.add('result-row--active'); } catch { }
        }
    }

    function syncRouteCategorySectionHeights(sections) {
        ensureResultsCategoryController().syncHeights(sections);
    }

    function toggleRouteCategorySection(category) {
        ensureResultsCategoryController().toggleCategory(category);
    }

    function isRouteCategoryCollapsed(category) {
        const cat = String(category || '').trim();
        if (!cat) return false;
        return deps.preferences.storageGet(`${ROUTE_CATEGORY_STORAGE_PREFIX}${cat}`) === '1';
    }

    /**
     * Przewija główny dokument do początku i wykonuje powtórkę po kolejnej klatce,
     * aby układ po zmianie widoku nie „odbił” z powrotem na poprzednią pozycję.
     *
     * Dodatkowo przenosimy fokus poza kliknięty kafelek z listy tras, bo przeglądarka
     * potrafi utrzymywać aktywny element w obszarze widocznym i w ten sposób niwelować
     * ręczny reset scrolla.
     *
     * @returns {void}
     */
    function scrollDocumentToTop() {
        try { dom.backToSearchBtn?.focus?.({ preventScroll: true }); } catch { }

        const performScroll = () => {
            try { window.scrollTo({ top: 0, left: 0, behavior: 'auto' }); } catch { try { window.scrollTo(0, 0); } catch { } }
            try {
                const scrollingElement = document.scrollingElement;
                if (scrollingElement) scrollingElement.scrollTop = 0;
            } catch { }
            try { document.documentElement.scrollTop = 0; } catch { }
            try { document.body.scrollTop = 0; } catch { }
        };

        performScroll();
        window.requestAnimationFrame(() => {
            performScroll();
            window.requestAnimationFrame(() => performScroll());
        });
    }

    /**
     * Aktualizuje informację o liczbie znalezionych wyników.
     */
    function updateResultsCountInfo() {
        updateResultsCountInfoDom(dom.resultsInfo, { matchedCount: matchedResults.length, loadedFileCount: loadedFiles.size });
    }

    function ensureResultsCategoryController() {
        if (resultsCategoryController) return resultsCategoryController;
        resultsCategoryController = createResultsCategoryController({
            resultsList: dom.resultsList,
            categories: ROUTE_CATEGORIES_ORDER,
            getCollapsed: isRouteCategoryCollapsed,
            setCollapsed: (category, collapsed) => {
                const cat = String(category || '').trim();
                if (!cat) return;
                deps.preferences.storageSet(`${ROUTE_CATEGORY_STORAGE_PREFIX}${cat}`, collapsed ? '1' : '0');
            },
            prefersReducedMotion: deps.navigation.prefersReducedMotion,
            onLayout: () => requestResultsScrollRestore({ reason: 'results_category_layout' })
        });
        return resultsCategoryController;
    }

    function ensureResultsRenderer() {
        if (resultsRenderer) return resultsRenderer;
        resultsRenderer = createResultsRenderer({
            getModel: key => fullFileData[key],
            getRouteName: routeName,
            category: name => toTitleCase(deps.routes.getRouteCategoriesForFile(name)[0]),
            formatRouteNameForResults,
            extractRouteCodeFromFileName,
            getDriverForRouteOnDate: deps.directory.getDriverForRouteOnDate,
            buildDriverBadgesHtml: deps.driverGrid.buildDriverBadgesHtml,
            escapeHtml,
            setElementHtml,
            rowMatchesKeyLab: deps.search.rowMatchesKeyLab,
            toTitleCase,
            highlightText,
            isEmptyCell
        });
        return resultsRenderer;
    }

    dom.resultsList.addEventListener('click', (e) => {
        const categoryToggle = e.target.closest('.results-category-toggle');
        if (categoryToggle) {
            toggleRouteCategorySection(categoryToggle.dataset.category);
            return;
        }
        const row = e.target.closest('.result-row');
        if (row) {
            const fileName = row.dataset.fileName, rowIndex = parseInt(row.dataset.rowIndex);
            if (fileName && !isNaN(rowIndex)) {
                capturePendingResultsScrollRestore(row, { fileName, rowIndex });
                deps.preview.showFilePreview(fileName, rowIndex);
            }
            return;
        }
        if (!e.target.closest('.group-link')) return;
        const group = e.target.closest('.result-group');
        if (group) {
            const index = parseInt(group.dataset.index), groupData = currentResults[index];
            if (groupData) {
                const firstRow = group.querySelector('.result-row');
                capturePendingResultsScrollRestore(firstRow || group, { fileName: groupData.fileName, rowIndex: Number(firstRow?.dataset.rowIndex ?? groupData.items[0].rowIndex) });
                deps.preview.showFilePreview(groupData.fileName, Number(firstRow?.dataset.rowIndex ?? groupData.items[0].rowIndex));
            }
        }
    });

    return { setupResultsListLayoutObservers, clearActiveResultRow, cancelResultsScrollRestore, requestResultsScrollRestore, syncRouteCategorySectionHeights, scrollDocumentToTop, updateResultsCountInfo, ensureResultsCategoryController, ensureResultsRenderer };
}
