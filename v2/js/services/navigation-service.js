import { isSearchQuery } from '../core/search-engine.js';
function safeCall(fn, ...args) {
    try { return fn?.(...args); } catch { return undefined; }
}

function safeEncodeHashSegment(value) {
    try { return encodeURIComponent(String(value ?? '')); } catch { return ''; }
}

function safePushState(history, state, url, onError) {
    try { history.pushState(state, '', url); return true; }
    catch (e) { safeCall(onError, e); return false; }
}

function safeReplaceState(history, state, url, onError) {
    try { history.replaceState(state, '', url); return true; }
    catch (e) { safeCall(onError, e); return false; }
}

export function createNavigationService(cfg = {}) {
    const historyRef = cfg?.historyRef || globalThis.history;
    const windowRef = cfg?.windowRef || globalThis;

    const onLog = typeof cfg?.onLog === 'function' ? cfg.onLog : (() => { });
    const onShowHome = typeof cfg?.onShowHome === 'function' ? cfg.onShowHome : (() => { });
    const onShowPreview = typeof cfg?.onShowPreview === 'function' ? cfg.onShowPreview : (() => { });
    const onShowSchedule = typeof cfg?.onShowSchedule === 'function' ? cfg.onShowSchedule : (() => { });
    const onShowSearchView = typeof cfg?.onShowSearchView === 'function' ? cfg.onShowSearchView : (() => { });
    const onShowRoutes = typeof cfg?.onShowRoutes === 'function' ? cfg.onShowRoutes : (() => { });
    const onShowDrivers = typeof cfg?.onShowDrivers === 'function' ? cfg.onShowDrivers : (() => { });
    const onSetSearchInputValue = typeof cfg?.onSetSearchInputValue === 'function' ? cfg.onSetSearchInputValue : (() => { });
    const onPerformSearch = typeof cfg?.onPerformSearch === 'function' ? cfg.onPerformSearch : (() => { });
    const onClearSearchUi = typeof cfg?.onClearSearchUi === 'function' ? cfg.onClearSearchUi : (() => { });
    const onRestoreSearchScroll = typeof cfg?.onRestoreSearchScroll === 'function' ? cfg.onRestoreSearchScroll : (() => { });
    const onPageshowRestore = typeof cfg?.onPageshowRestore === 'function' ? cfg.onPageshowRestore : (() => { });
    const canOpenPreview = typeof cfg?.canOpenPreview === 'function' ? cfg.canOpenPreview : (() => true);
    const shouldIgnoreHomeClick = typeof cfg?.shouldIgnoreHomeClick === 'function' ? cfg.shouldIgnoreHomeClick : (() => false);

    const onRestoreScroll = typeof cfg?.onRestoreScroll === 'function' ? cfg.onRestoreScroll : (() => { });

    let boundBackClick = null;
    let boundHomeClick = null;

    // Every history entry gets a key. Window scroll positions stay in memory under that key,
    // so Back returns to the same place and a new screen always starts at the top.
    const keyPrefix = Math.random().toString(36).slice(2, 8) + ':';
    let keySeq = 0;
    let displayedKey = '';
    const scrollByKey = new Map();

    function nextKey() { return keyPrefix + (++keySeq); }

    function currentKey() {
        const key = historyRef.state?.qeKey;
        return typeof key === 'string' && key ? key : '';
    }

    /**
     * Zapamiętuje przewinięcie widocznego ekranu. Wywołuj tuż przed zmianą widoku:
     * po ukryciu ekranu dokument się skraca i pozycja spada do zera.
     */
    function saveScroll() {
        if (!displayedKey) return;
        const y = Number(windowRef.scrollY);
        scrollByKey.set(displayedKey, Number.isFinite(y) ? Math.max(0, Math.round(y)) : 0);
    }

    function keyed(state, key = currentKey() || nextKey()) {
        displayedKey = key;
        return { ...state, qeKey: key };
    }

    function replaceHome({ search = false, query = '' } = {}) {
        safeReplaceState(historyRef, keyed({ view: 'home', search: Boolean(search), query: String(query || '') }, nextKey()), search ? '#search' : '#home', (e) => onLog('navigation', { error: 'replaceState home failed', msg: e?.message }, 'WARN'));
    }

    function pushHome() {
        safePushState(historyRef, keyed({ view: 'home', search: false }, nextKey()), '#home', (e) => onLog('navigation', { error: 'pushState home failed', msg: e?.message }, 'WARN'));
    }

    function setSearchState({ active, query } = {}) {
        const isActive = Boolean(active);
        const q = String(query ?? '');
        const currentHistoryState = historyRef.state || {};
        if (isActive) {
            if (!currentHistoryState.search) { saveScroll(); safePushState(historyRef, keyed({ view: 'home', search: true, query: q }, nextKey()), '#search', (e) => onLog('navigation', { error: 'pushState search failed', msg: e?.message }, 'WARN')); }
            else safeReplaceState(historyRef, keyed({ view: 'home', search: true, query: q }), '#search', () => { });
            return;
        }
        if (currentHistoryState.search) safeReplaceState(historyRef, keyed({ view: 'home', search: false }), '#home', () => { });
    }

    /**
     * Dodaje wpis historii dla podglądu pliku.
     * `contextIsoDate` jest opcjonalne, ale pozwala odtworzyć „kontekst grafiku” po Back/Forward.
     *
     * @param {{ fileName?: string, rowIndex?: (number|null), contextIsoDate?: (string|null) }} [opts]
     * @returns {boolean}
     */
    function pushPreview({ fileName, rowIndex, contextIsoDate } = {}) {
        const safeFileName = String(fileName || '');
        const idx = Number.isInteger(rowIndex) ? rowIndex : null;
        const iso = String(contextIsoDate ?? '').trim() || null;
        const url = `#preview/${safeEncodeHashSegment(safeFileName)}`;
        return safePushState(
            historyRef,
            keyed({ view: 'preview', fileName: safeFileName, rowIndex: idx, contextIsoDate: iso }, nextKey()),
            url,
            (e) => onLog('navigation', { error: 'pushState preview failed', msg: e?.message }, 'WARN')
        );
    }

    /**
     * Dodaje wpis historii dla widoku grafiku (miesięczny przegląd).
     *
     * @param {{ ym?: string, selectedIsoDate?: (string|null) }} [opts]
     * @returns {boolean}
     */
    function pushSchedule({ ym, selectedIsoDate } = {}) {
        const safeYm = String(ym || '').trim();
        if (!/^\d{4}-\d{2}$/.test(safeYm)) return false;
        const iso = String(selectedIsoDate ?? '').trim() || null;
        const url = `#schedule/${safeEncodeHashSegment(safeYm)}`;
        return safePushState(
            historyRef,
            keyed({ view: 'schedule', ym: safeYm, selectedIsoDate: iso }, nextKey()),
            url,
            (e) => onLog('navigation', { error: 'pushState schedule failed', msg: e?.message }, 'WARN')
        );
    }

    function pushRoutes() {
        return safePushState(
            historyRef,
            keyed({ view: 'routes' }, nextKey()),
            '#routes',
            (e) => onLog('navigation', { error: 'pushState routes failed', msg: e?.message }, 'WARN')
        );
    }

    function pushDrivers() {
        return safePushState(
            historyRef,
            keyed({ view: 'drivers' }, nextKey()),
            '#drivers',
            (e) => onLog('navigation', { error: 'pushState drivers failed', msg: e?.message }, 'WARN')
        );
    }

    function restoreLocation() {
        // A reload starts at home. Fresh links and history traversal still restore their destination.
        const navigation = windowRef.performance?.getEntriesByType?.('navigation')?.[0];
        if (navigation?.type === 'reload') {
            replaceHome();
            return;
        }
        const hash = windowRef.location?.hash || '';
        const state = historyRef.state;
        let dest;
        if (hash === '#routes' || hash === '#drivers') dest = { view:hash.slice(1) };
        else if (/^#schedule\/\d{4}-\d{2}$/.test(hash)) {
            const ym = hash.slice(10);
            dest = state?.ym === ym ? state : { view:'schedule', ym };
        } else if (hash.startsWith('#preview/')) {
            let file;
            try { file = decodeURIComponent(hash.slice(9)); } catch { /* malformed link */ }
            if (file && canOpenPreview(file)) {
                dest = state?.view === 'preview' && state.fileName === file
                    ? state : { view:'preview', fileName:file, direct:true };
            }
        } else if (hash === '#search' && state?.search) dest = state;
        if (!dest) {
            replaceHome();
            return;
        }
        dest = keyed(dest);
        safeReplaceState(historyRef, dest, hash, () => {});
        handlePopstate({ state:dest });
    }


    function handleBackToSearchClick() {
        const st = historyRef.state || {};
        if (st.direct) { replaceHome(); onShowSearchView({ source:'direct' }); return; }
        if (st?.view === 'preview' || st?.view === 'schedule') { try { historyRef.back(); } catch { onShowSearchView({ source: 'back_button_fallback' }); } }
        else onShowSearchView({ source: 'back_button' });
    }

    function handleHomeClick() {
        const res = safeCall(cfg?.onHomeClick);
        if (res === false) return;
        pushHome();
    }

    function handlePopstate(e) {
        const state = e?.state || historyRef.state || {};
        if (state?.view === 'preview') {
            // Allow the active route to switch its own map without losing the list, filters or scroll.
            if (windowRef.dispatchEvent && !windowRef.dispatchEvent(new CustomEvent('qe:preview-history', { detail:state, cancelable:true }))) return;
        }
        // The outgoing screen is still visible here, so its position is current.
        saveScroll();
        // Until the target screen is shown, view changes must not overwrite any saved position.
        displayedKey = '';
        const key = typeof state?.qeKey === 'string' ? state.qeKey : '';
        const y = key && scrollByKey.has(key) ? scrollByKey.get(key) : null;
        const done = () => { if (key && currentKey() === key) displayedKey = key; };
        // Routes, People and the schedule render asynchronously; restore once the screen is complete.
        let shown;
        try { shown = showState(state, y != null); } catch { }
        Promise.resolve(shown).catch(() => { }).then(() => {
            if (safeCall(onRestoreScroll, { state, y, done }) !== true) done();
        });
    }

    function showState(state, returning = false) {
        if (state?.view === 'preview') {
            if (!canOpenPreview(state?.fileName)) {
                onShowHome({ source: 'popstate_preview_missing_data', search: false });
                return;
            }
            onShowPreview({ fileName: state.fileName, rowIndex: state.rowIndex, contextIsoDate: state.contextIsoDate, skipPush: true, source: 'popstate',
                // A route seen before returns to its day, view and place on the page. A fresh link goes to its row.
                back: returning ? { routeDay: state.routeDay, routeTab: state.routeTab } : null });
            if (state.fullMap) windowRef.document?.querySelector('.qe-map-tabs [value=map]')?.click();
            return;
        }

        if (state?.view === 'schedule') {
            return onShowSchedule({ ym: state.ym, selectedIsoDate: state.selectedIsoDate, skipPush: true, source: 'popstate' });
        }

        if (state?.view === 'routes') {
            return onShowRoutes({ skipPush: true, source: 'popstate' });
        }

        if (state?.view === 'drivers') {
            return onShowDrivers({ skipPush: true, source: 'popstate' });
        }

        if (state?.view === 'home') {
            onShowSearchView({ source: 'popstate_home' });
            if (!state?.search) {
                onSetSearchInputValue('');
                onClearSearchUi({ source: 'popstate_home_clear' });
                safeCall(onRestoreSearchScroll, { state: state || {}, source: 'popstate_home_clear' });
                return;
            }
            const q = String(state?.query || '');
            onSetSearchInputValue(q);
            if (isSearchQuery(q)) onPerformSearch(q);
            safeCall(onRestoreSearchScroll, { state: state || {}, source: 'popstate_home_search' });
            return;
        }

        onShowHome({ source: 'popstate_unknown', search: false });
    }

    function handlePageshow(e) {
        if (e?.persisted) onPageshowRestore({ state: historyRef.state || {} });
        if ((historyRef.state || {})?.view === 'home') safeCall(cfg?.onScrollTop);
    }

    function attach({ backToSearchBtn, homeLink } = {}) {
        if (backToSearchBtn?.addEventListener) {
            boundBackClick = () => handleBackToSearchClick();
            backToSearchBtn.addEventListener('click', boundBackClick);
        }
        if (homeLink?.addEventListener) {
            boundHomeClick = (ev) => {
                if (shouldIgnoreHomeClick(ev)) return;
                try { ev.preventDefault?.(); } catch { }
                handleHomeClick();
            };
            homeLink.addEventListener('click', boundHomeClick);
        }
        windowRef.addEventListener('popstate', handlePopstate);
        windowRef.addEventListener('pageshow', handlePageshow);
    }

    function detach({ backToSearchBtn, homeLink } = {}) {
        if (backToSearchBtn?.removeEventListener && boundBackClick) backToSearchBtn.removeEventListener('click', boundBackClick);
        if (homeLink?.removeEventListener && boundHomeClick) homeLink.removeEventListener('click', boundHomeClick);
        boundBackClick = null;
        boundHomeClick = null;
        windowRef.removeEventListener('popstate', handlePopstate);
        windowRef.removeEventListener('pageshow', handlePageshow);
    }

    return Object.freeze({
        attach, restoreLocation,
        detach,
        saveScroll,
        replaceHome,
        pushHome,
        setSearchState,
        pushPreview,
        pushSchedule,
        pushRoutes,
        pushDrivers
    });
}
