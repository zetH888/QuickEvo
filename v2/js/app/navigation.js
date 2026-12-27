/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { logAction } from '../devtools/log-action.js';
import { profileSignal } from '../storage/profile.js';
import { createDashboard } from '../ui/route-dashboard.js';
import { normalizeRouteCodeForLookup } from '../core/data-store.js';
import { docsListFiles } from '../storage/docs-db.js';
import { createNavigationApplication } from './navigation-application.js';
import { createNavigationService } from '../services/navigation-service.js';
import { buildTodayIsoDate } from './driver-model.js';
import { clearElement } from './display.js';
import { isSearchQuery } from '../core/search-engine.js';
/** @import { createPreviewBindings } from './preview.js' */
/** @import { createSearchBindings } from './search.js' */
/** @import { createResultsBindings } from './results.js' */
/** @import { createRoutesBindings } from './routes.js' */
/** @import { createDiagnosticsBindings } from './diagnostics.js' */
/** @import { createWelcomeBindings } from './welcome.js' */
/** @import { createPreferencesBindings } from './preferences.js' */
/** @import { createDirectoryBindings } from './directory.js' */
/** @import { createPeopleBindings } from './people.js' */

/**
 * @param {object} deps
 * @param {ReturnType<typeof getAppDomRefs>} deps.dom
 * @param {any} deps.session
 * @param {any} deps.fullFileData
 * @param {any} deps.routeName
 * @param {any} deps.routeMetaByKey
 * @param {any} deps.extractRouteCodeFromFileName
 * @param {any} deps.routeFileIndexByCode
 * @param {any} deps.dataStore
 * @param {ReturnType<typeof createPreviewBindings>} deps.preview
 * @param {ReturnType<typeof createSearchBindings>} deps.search
 * @param {ReturnType<typeof createResultsBindings>} deps.results
 * @param {ReturnType<typeof createRoutesBindings>} deps.routes
 * @param {ReturnType<typeof createDiagnosticsBindings>} deps.diagnostics
 * @param {ReturnType<typeof createWelcomeBindings>} deps.welcome
 * @param {ReturnType<typeof createPreferencesBindings>} deps.preferences
 * @param {ReturnType<typeof createDirectoryBindings>} deps.directory
 * @param {ReturnType<typeof createPeopleBindings>} deps.people
 */
export function createNavigationBindings(deps) {
    const { dom, session, fullFileData, routeName, routeMetaByKey, extractRouteCodeFromFileName, routeFileIndexByCode, dataStore } = deps;

    let navigationService = null;

    let navigationApplication = null;

    let currentViewEnteredFrom = '';

    function prefersReducedMotion() {
        return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    /**
     * Sprawdza, czy dany kontener widoku jest aktualnie widoczny.
     *
     * @param {Element | null | undefined} el
     * @returns {boolean}
     */
    function isViewCurrentlyVisible(el) {
        return Boolean(el && !el.classList.contains('view-hidden'));
    }

    /**
     * Zwraca klucz bieżącego widoku aplikacji.
     *
     * @returns {'search' | 'preview' | 'routes' | 'drivers' | 'schedule'}
     */
    function getCurrentViewKey() {
        if (isViewCurrentlyVisible(dom.filePreviewView)) return 'preview';
        if (isViewCurrentlyVisible(dom.scheduleView)) return 'schedule';
        if (isViewCurrentlyVisible(dom.routesView)) return 'routes';
        if (isViewCurrentlyVisible(dom.driversView)) return 'drivers';
        return 'search';
    }

    /**
     * Obsługuje kliknięcie głównego przycisku nawigacji.
     *
     * Ponowne kliknięcie aktywnego przycisku nie wraca już do poprzedniej sekcji,
     * tylko zamyka bieżący ekran i pokazuje widok wyszukiwania z paskiem inputu.
     *
     * @param {'routes' | 'drivers' | 'schedule'} navKey
     * @param {(opts?: { source?: string }) => Promise<void>} openView
     * @returns {Promise<void>}
     */
    async function handlePrimaryNavButtonClick(navKey, openView) {
        const safeNavKey = String(navKey || '').trim();
        if (!safeNavKey || typeof openView !== 'function') return;

        if (getCurrentViewKey() === safeNavKey) {
            session.primaryNavTransitionToken += 1;
            const currentQuery = String(dom.searchInput?.value || '').trim();
            goHome();
            ensureNavigationService().replaceHome({
                search: isSearchQuery(currentQuery),
                query: currentQuery
            });
            return;
        }

        const transitionToken = session.primaryNavTransitionToken + 1;
        session.primaryNavTransitionToken = transitionToken;
        await openView({ source: 'nav', transitionToken });
    }

    /**
     * Konfiguruje obsługę nawigacji w aplikacji.
     */
    function setupNavigationListeners() {
        history.scrollRestoration = 'manual';
        ensureNavigationService().attach({ backToSearchBtn: dom.backToSearchBtn, homeLink: dom.homeLink });
        if (dom.scheduleButton) {
            dom.scheduleButton.addEventListener('click', async () => {
                try { await openScheduleView({ source: 'toolbar' }); } catch { }
            });
        }
        if (dom.navRoutesButton) {
            dom.navRoutesButton.addEventListener('click', async () => {
                try { await handlePrimaryNavButtonClick('routes', openRoutesView); } catch { }
            });
        }
        if (dom.navDriversButton) {
            dom.navDriversButton.addEventListener('click', async () => {
                try { await handlePrimaryNavButtonClick('drivers', openDriversView); } catch { }
            });
        }
        if (dom.navScheduleButton) {
            dom.navScheduleButton.addEventListener('click', async () => {
                try { await handlePrimaryNavButtonClick('schedule', openScheduleView); } catch { }
            });
        }
        if (dom.backToSearchFromScheduleBtn) {
            dom.backToSearchFromScheduleBtn.addEventListener('click', () => handleBackFromSchedule());
        }
        if (dom.routesView) {
            dom.routesView.addEventListener('click', (e) => {
                const tile = e.target.closest('.qe-tile');
                if (!tile) return;
                const fileName = String(tile.dataset.fileName || '').trim();
                if (!fileName) return;
                deps.preview.showFilePreview(fileName, null, { scrollToTop: true });
            });
        }
    }

    function ensureNavigationApplication() {
        if (navigationApplication) return navigationApplication;
        navigationApplication = createNavigationApplication({
            onLog: logAction,
            resetToInitialState,
            showFilePreview: deps.preview.showFilePreview,
            showSearchView: ({ source } = {}) => { goHome(); deps.preview.ensurePreviewApplication().openSearch({ source: String(source || '') }); },
            showScheduleView: ({ ym, selectedIsoDate, skipPush, source } = {}) => openScheduleView({ ym: String(ym || ''), selectedIsoDate: selectedIsoDate ?? null, skipPush: Boolean(skipPush), source: String(source || '') }),
            showRoutesView: ({ skipPush, source } = {}) => openRoutesView({ skipPush: Boolean(skipPush), source: String(source || '') }),
            showDriversView: ({ skipPush, source } = {}) => openDriversView({ skipPush: Boolean(skipPush), source: String(source || '') }),
            setSearchInputValue: (value) => {
                const val = String(value ?? '');
                if (dom.searchInput) dom.searchInput.value = val;
                refreshDashboard();
                if (session.debouncedPredictiveRef?.cancel) session.debouncedPredictiveRef.cancel();
                const ghost = deps.search.ensurePredictiveGhostController();
                if (val.trim()) {
                    ghost.update(val, { source: 'programmatic' });
                } else {
                    ghost.reset();
                }
            },
            performSearch: (q) => deps.search.performSearch(String(q || '')),
            getIsSearchEnabled: () => Boolean(session.isSearchEnabled),
            clearSearchUi: () => {
                refreshDashboard();
                deps.search.clearResults();
                // refreshDashboard ustawia licznik aktywnego profilu.
                dom.statusIndicator.classList.remove('status--hint');
            },
            restoreSearchScroll: ({ state, source } = {}) => {
                const q = String(state?.query || '').trim();
                if (session.pendingResultsScrollRestore && q) session.pendingResultsScrollRestore.query = q;
                deps.results.requestResultsScrollRestore({ reason: String(source || '') });
            },
            onPageshowRestore: () => deps.results.requestResultsScrollRestore({ reason: 'pageshow' }),
            canOpenPreview: fileName => Boolean(deps.routes.resolveRouteKey(fileName)),
            isHomeState: () => Boolean(history.state && history.state.view === 'home' && !history.state.search && !dom.searchInput.value),
            shouldIgnoreHomeClick: (e) => Boolean(e?.metaKey || e?.ctrlKey || e?.shiftKey || e?.altKey),
            onScrollTop: () => {
                try { if (dom.resultsList) dom.resultsList.scrollTo({ top: 0, left: 0, behavior: 'auto' }); } catch { try { if (dom.resultsList) dom.resultsList.scrollTop = 0; } catch { } }
                try { window.scrollTo({ top: 0, left: 0, behavior: 'auto' }); } catch { try { window.scrollTo(0, 0); } catch { } }
            },
            restoreScroll: restoreWindowScroll,
            logClientEvent: deps.diagnostics.logClientEvent
        });
        return navigationApplication;
    }

    let scrollRestoreToken = 0;

    /**
     * Po Back czeka, aż docelowy ekran będzie widoczny i dość wysoki, i wraca do zapamiętanej pozycji.
     * Wyniki wyszukiwania po powrocie z podglądu przywraca results.js względem klikniętego wiersza.
     *
     * @param {{ state: any, y: (number|null), done: () => void }} ctx
     * @returns {boolean} true, gdy `done` zostanie wywołane później
     */
    function restoreWindowScroll({ state, y, done }) {
        const token = ++scrollRestoreToken;
        const view = state?.view === 'home' ? 'home' : String(state?.view || '');
        const anchored = view === 'home' && Boolean(session.pendingResultsScrollRestore);
        const target = Number.isFinite(y) && !anchored ? y : null;
        let attempts = 0;
        const step = () => {
            if (token !== scrollRestoreToken) return;
            const shown = dom.appShell.dataset.view === view;
            const room = document.documentElement.scrollHeight - window.innerHeight;
            attempts++;
            if (shown && (target == null || room >= target - 1 || attempts > 60)) {
                if (target != null) window.scrollTo({ top: target, behavior: 'instant' });
                done();
                return;
            }
            if (attempts > 120) { done(); return; }
            window.requestAnimationFrame(step);
        };
        window.requestAnimationFrame(step);
        return true;
    }

    function ensureNavigationService() {
        if (navigationService) return navigationService;
        navigationService = createNavigationService(ensureNavigationApplication().createServiceConfig());
        return navigationService;
    }

    function setPrimaryNavActive(activeKey) {
        const items = [
            { key: 'search', el: document.getElementById('nav-search-button') },
            { key: 'routes', el: dom.navRoutesButton },
            { key: 'drivers', el: dom.navDriversButton },
            { key: 'schedule', el: dom.navScheduleButton }
        ];
        const key = String(activeKey || '').trim();
        const target = items.find(item => item.key === key)?.el;
        const previous = items.find(item => item.el?.classList.contains('is-active'))?.el;
        for (const { el } of items) {
            el?.classList.toggle('is-active', el === target);
            if (el !== target) el?.removeAttribute('aria-current');
        }
        target?.setAttribute('aria-current', 'page');
        if (target && previous && previous !== target) slideNavMark(previous, target);
    }

    /** The mark behind the active tab arrives from the tab that was active before. */
    function slideNavMark(from, to) {
        const start = from.getBoundingClientRect(), end = to.getBoundingClientRect();
        if (!start.width || !end.width || prefersReducedMotion()) return;
        to.animate([
            { transform: `translateX(${start.left - end.left}px) scaleX(${start.width / end.width})` },
            { transform: 'none' }
        ], { pseudoElement: '::before', duration: 220, easing: 'cubic-bezier(.2, .7, .3, 1)' });
    }

    /**
     * Zapisuje stan grafiku przed opuszczeniem widoku oraz śledzi,
     * z jakiego ekranu otwarto aktualny widok.
     *
     * @param {'home'|'preview'|'routes'|'drivers'|'schedule'} nextView
     */
    function trackVisibleView(nextView) {
        const next = String(nextView || '').trim();
        const prev = String(session.currentVisibleView || '').trim();

        if (prev === 'schedule' && next !== 'schedule' && session.scheduleController && typeof session.scheduleController.getViewState === 'function') {
            try { session.lastScheduleViewState = session.scheduleController.getViewState(); } catch { }
        }

        if (next !== 'home' && next !== 'search') {
            if (session.debouncedPredictiveRef?.cancel) session.debouncedPredictiveRef.cancel();
            try { deps.search.ensurePredictiveGhostController().reset(); } catch { }
        } else {
            const val = String(dom.searchInput?.value || '').trim();
            if (!val) {
                try { deps.search.ensurePredictiveGhostController().reset(); } catch { }
            }
        }

        currentViewEnteredFrom = prev;
        if (next !== prev) ensureNavigationService().saveScroll();
        if (next !== prev && next !== 'preview') window.scrollTo({ top:0, behavior:'instant' });
        session.currentVisibleView = next || prev || 'home';
        dom.appShell.dataset.view = session.currentVisibleView;
    }

    /**
     * Określa, czy wejście do widoku grafiku powinno odtworzyć
     * poprzedni stan po wyjściu z grafiku.
     *
     * @returns {boolean}
     */
    function shouldRestoreScheduleView() {
        return session.currentVisibleView === 'schedule' || currentViewEnteredFrom === 'schedule';
    }

    /**
     * Powraca do głównego widoku wyszukiwania.
     */
    function goHome() {
        trackVisibleView('home');
        if (dom.filePreviewView) dom.filePreviewView.classList.add('view-hidden');
        if (dom.scheduleView) dom.scheduleView.classList.add('view-hidden');
        if (dom.routesView) dom.routesView.classList.add('view-hidden');
        if (dom.driversView) dom.driversView.classList.add('view-hidden');
        if (dom.searchView) dom.searchView.classList.remove('view-hidden');
        setPrimaryNavActive('search');
        refreshDashboard();

        if (session.isSearchEnabled && !deps.welcome.isMobileViewport()) dom.searchInput.focus();
        deps.results.requestResultsScrollRestore({ reason: 'go_home' });
    }

    function setupMobileShell() {
        session.dashboard = createDashboard({
            getRoutes: () => fullFileData,
            getRouteName: routeName,
            getRouteFolder: key => routeMetaByKey.get(key)?.topLevelFolderName,
            resolveRouteKey: deps.routes.resolveRouteKey,
            read: deps.preferences.storageGet, write: deps.preferences.storageSet,
            open: (file, options) => deps.preview.showFilePreview(file, null, options),
            sync: () => dom.googleDriveButton.click(),
            today: () => openScheduleView({ source:'today', ym:buildTodayIsoDate().slice(0,7), selectedIsoDate:buildTodayIsoDate() }),
            hasSchedule: async () => {
                const month = buildTodayIsoDate().slice(0, 7);
                return (await docsListFiles()).some(f => deps.directory.scheduleMonthOf(f)?.key === month);
            },
            search: () => {
                session.primaryNavTransitionToken++;
                goHome();
                const query = dom.searchInput.value.trim();
                ensureNavigationService().replaceHome({ search:isSearchQuery(query), query });
                window.scrollTo({ top:0, behavior:'instant' });
                if (session.isSearchEnabled) dom.searchInput.focus({ preventScroll:true });
            }
        });
    }

    function refreshDashboard() { session.dashboard?.refresh(); }

    function rememberRoute(name) { session.dashboard?.remember(name); }

    function showRoutesShell() {
        trackVisibleView('routes');
        if (dom.searchView) dom.searchView.classList.add('view-hidden');
        if (dom.filePreviewView) dom.filePreviewView.classList.add('view-hidden');
        if (dom.scheduleView) dom.scheduleView.classList.add('view-hidden');
        if (dom.driversView) dom.driversView.classList.add('view-hidden');
        if (dom.routesView) dom.routesView.classList.remove('view-hidden');
        setPrimaryNavActive('routes');
    }

    function showDriversShell() {
        trackVisibleView('drivers');
        if (dom.searchView) dom.searchView.classList.add('view-hidden');
        if (dom.filePreviewView) dom.filePreviewView.classList.add('view-hidden');
        if (dom.scheduleView) dom.scheduleView.classList.add('view-hidden');
        if (dom.routesView) dom.routesView.classList.add('view-hidden');
        if (dom.driversView) dom.driversView.classList.remove('view-hidden');
        setPrimaryNavActive('drivers');
    }

    async function openRoutesView({ skipPush = false, source = '', transitionToken = 0 } = {}) {
        showRoutesShell();
        await deps.routes.renderRoutesView();
        if (transitionToken && transitionToken !== session.primaryNavTransitionToken) return;
        if (!skipPush) ensureNavigationService().pushRoutes();
        deps.diagnostics.logClientEvent('navigate', { to: 'routes', source: String(source || '') });
    }

    async function openDriversView({ skipPush = false, source = '', transitionToken = 0, targetDriverName = '' } = {}) {
        const signal = profileSignal();
        if (String(targetDriverName || '').trim()) {
            deps.people.queueDriverTileReveal(String(targetDriverName || '').trim());
        }
        // Widok odsłaniamy dopiero po zakończeniu pierwszego renderu,
        // aby użytkownik nie widział przejściowego, „surowego” nagłówka.
        await deps.people.renderDriversView();
        if (signal.aborted) return;
        if (transitionToken && transitionToken !== session.primaryNavTransitionToken) return;
        showDriversShell();
        deps.people.revealPendingDriverTile(dom.driversView);
        if (!skipPush) ensureNavigationService().pushDrivers();
        deps.diagnostics.logClientEvent('navigate', { to: 'drivers', source: String(source || '') });
    }

    /**
     * Otwiera podgląd trasy z widoku grafiku, zachowując kontekst daty.
     *
     * @param {string} routeCode
     * @param {string} isoDate
     */
    function openRouteFromSchedule(routeCode, isoDate) {
        const code = normalizeRouteCodeForLookup(routeCode);
        const files = Object.keys(fullFileData).filter(f => normalizeRouteCodeForLookup(extractRouteCodeFromFileName(f)) === code);
        if (files.length > 1) return session.dashboard.choose(files, { contextIsoDate:isoDate, title:'Trasa ' + code + ' · warianty' });
        const fileName = files[0] || routeFileIndexByCode.get(code);
        if (!fileName) return;

        // Otwieramy podgląd trasy z przekazaniem parametru przewinięcia strony na samą górę
        deps.preview.showFilePreview(fileName, null, {
            contextIsoDate: String(isoDate || '').trim() || null,
            scrollToTop: true
        });
    }

    /**
     * Pokazuje widok grafiku, ukrywając pozostałe widoki.
     */
    function showScheduleShell() {
        trackVisibleView('schedule');
        if (dom.searchView) dom.searchView.classList.add('view-hidden');
        if (dom.filePreviewView) dom.filePreviewView.classList.add('view-hidden');
        if (dom.routesView) dom.routesView.classList.add('view-hidden');
        if (dom.driversView) dom.driversView.classList.add('view-hidden');
        if (dom.scheduleView) dom.scheduleView.classList.remove('view-hidden');
        setPrimaryNavActive('schedule');
    }

    /**
     * Wczytuje i pokazuje widok grafiku dla wybranego miesiąca.
     *
     * @param {{ ym?: string, selectedIsoDate?: (string|null), skipPush?: boolean, source?: string }} opts
     */
    async function openScheduleView({ ym, selectedIsoDate, skipPush = false, source = '', transitionToken = 0 } = {}) {
        const restoreScheduleState = source !== 'today' && shouldRestoreScheduleView();
        showScheduleShell();
        if (dom.scheduleSubtitle) dom.scheduleSubtitle.textContent = 'Ładowanie grafiku...';

        const signal = profileSignal();
        const scheduleFiles = await docsListFiles();
        if (signal.aborted || (transitionToken && transitionToken !== session.primaryNavTransitionToken)) return;
        const routeRecords = deps.routes.selectRouteRecords(scheduleFiles);
        const list = Array.isArray(scheduleFiles) ? scheduleFiles : [];
        const monthEntriesMap = new Map();
        for (const f of list) {
            const name = String(f?.name ?? '').trim();
            if (!name) continue;
            const meta = deps.directory.scheduleMonthOf(f);
            if (!meta?.key) continue;
            const existing = monthEntriesMap.get(meta.key);
            const candidate = {
                key: meta.key,
                label: String(meta.displayLabel || meta.key).trim(),
                fileName: name
            };
            if (!existing || String(candidate.fileName).localeCompare(String(existing.fileName), 'pl', { sensitivity: 'base' }) < 0) {
                monthEntriesMap.set(meta.key, candidate);
            }
        }
        const monthEntries = Array.from(monthEntriesMap.values())
            .sort((a, b) => String(a.key).localeCompare(String(b.key), 'pl', { sensitivity: 'base' }));
        const uniqueMonthKeys = monthEntries.map(item => item.key);

        const now = new Date();
        const nowYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const requestedYm = String(ym || '').trim();
        const restoredYm = restoreScheduleState ? String(session.lastScheduleViewState?.monthKey || '').trim() : '';
        // This month also without its file: the screen says so, and an older schedule never stands in for it.
        const defaultYm = uniqueMonthKeys.length ? nowYm : '';
        const targetYm = uniqueMonthKeys.includes(restoredYm)
            ? restoredYm
            : (uniqueMonthKeys.includes(requestedYm) ? requestedYm : defaultYm);

        deps.routes.refreshRouteMetaIndex(routeRecords);
        dataStore.rebuildRouteFileIndex(routeRecords);

        const ctrl = deps.preview.ensureScheduleController();
        ctrl.setAvailableMonthsList(monthEntries);

        const iso = typeof selectedIsoDate === 'string' ? selectedIsoDate.trim() : '';
        if (restoreScheduleState && session.lastScheduleViewState && typeof ctrl.restoreViewState === 'function') {
            ctrl.restoreViewState(session.lastScheduleViewState, { fallbackMonthKey: targetYm });
        } else {
            if (typeof ctrl.resetViewState === 'function') ctrl.resetViewState();
            if (targetYm) ctrl.setMonthByKey(targetYm);
            if (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso)) ctrl.setSelectedDay(iso);
        }

        if (transitionToken && transitionToken !== session.primaryNavTransitionToken) return;

        const activeScheduleState = typeof ctrl.getViewState === 'function' ? ctrl.getViewState() : null;
        const resolvedYm = String(activeScheduleState?.monthKey || targetYm || '').trim();
        const resolvedIso = typeof activeScheduleState?.selectedIsoDate === 'string' ? activeScheduleState.selectedIsoDate.trim() : (iso || null);

        if (!skipPush && resolvedYm) {
            ensureNavigationService().pushSchedule({ ym: resolvedYm, selectedIsoDate: resolvedIso || null });
        }
        deps.diagnostics.logClientEvent('navigate', { to: 'schedule', ym: resolvedYm || targetYm, source: String(source || '') });
    }

    /**
     * Obsługuje powrót z widoku grafiku do poprzedniego widoku.
     * Przed nawigacją kończy pełny ekran, aby zachowanie było spójne z klawiszem `Esc`.
     */
    async function handleBackFromSchedule() {
        try {
            await deps.preview.ensureScheduleController()?.exitScheduleFullscreen?.();
        } catch { }
        const st = history.state || {};
        if (st?.view === 'schedule') {
            try { history.back(); return; } catch { }
        }
        goHome();
    }

    /**
     * Resetuje aplikację do stanu początkowego.
     */
    function resetToInitialState({ source } = {}) {
        const now = Date.now(); if (now - session.lastHomeResetTs < 450) return; session.lastHomeResetTs = now;
        if (session.debouncedSearchRef?.cancel) session.debouncedSearchRef.cancel();
        if (session.debouncedLogSearchRef?.cancel) session.debouncedLogSearchRef.cancel();
        if (session.debouncedPredictiveRef?.cancel) session.debouncedPredictiveRef.cancel();
        if (dom.searchInput) dom.searchInput.value = '';
        deps.search.clearResults();
        try { deps.search.ensurePredictiveGhostController().reset(); } catch { }
        const thead = dom.previewTableHeader, tbody = dom.previewTableBody;
        clearElement(thead); clearElement(tbody);
        if (dom.previewMeta) { dom.previewMeta.textContent = ''; dom.previewMeta.classList.add('hidden'); }
        if (dom.previewFileName) dom.previewFileName.replaceChildren();
        goHome(); deps.diagnostics.logClientEvent('home', { source: source || 'unknown' });
    }

    /**
     * Bezpiecznie ustawia focus na body.
     */
    function focusBodySafely() {
        const body = document.body; if (!body) return; const prev = body.getAttribute('tabindex');
        body.setAttribute('tabindex', '-1'); try { body.focus({ preventScroll: true }); } catch { }
        if (prev == null) body.removeAttribute('tabindex'); else body.setAttribute('tabindex', prev);
    }

    return { prefersReducedMotion, getCurrentViewKey, setupNavigationListeners, ensureNavigationService, setPrimaryNavActive, trackVisibleView, goHome, setupMobileShell, refreshDashboard, rememberRoute, openRoutesView, openDriversView, openRouteFromSchedule, resetToInitialState, focusBodySafely };
}
