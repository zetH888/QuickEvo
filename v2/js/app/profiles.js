/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { logAction } from '../devtools/log-action.js';
import { driveProfile, activateProfile } from '../storage/profile.js';
import { docsChangedElsewhere, docsListFiles } from '../storage/docs-db.js';
import { SEARCH_RESULTS_SORT_MODE_ALPHANUM, SEARCH_RESULTS_SORT_MODE_TIME } from '../features/search/search-results-sort.js';
import { isSearchQuery } from '../core/search-engine.js';
import { buildTodayIsoDate } from './driver-model.js';
/** @import { createPreviewBindings } from './preview.js' */
/** @import { createRoutesBindings } from './routes.js' */
/** @import { createDirectoryBindings } from './directory.js' */
/** @import { createNavigationBindings } from './navigation.js' */
/** @import { createSearchBindings } from './search.js' */
/** @import { createResultsBindings } from './results.js' */
/** @import { createPreferencesBindings } from './preferences.js' */
/** @import { createImportsBindings } from './imports.js' */

/**
 * @param {object} deps
 * @param {any} deps.dataStore
 * @param {ReturnType<typeof getAppDomRefs>} deps.dom
 * @param {any} deps.session
 * @param {any} deps.routeMetaByKey
 * @param {any} deps.SEARCH_RESULTS_SORT_MODE_STORAGE_KEY
 * @param {any} deps.allData
 * @param {ReturnType<typeof createRoutesBindings>} deps.routes
 * @param {ReturnType<typeof createDirectoryBindings>} deps.directory
 * @param {ReturnType<typeof createNavigationBindings>} deps.navigation
 * @param {ReturnType<typeof createSearchBindings>} deps.search
 * @param {ReturnType<typeof createResultsBindings>} deps.results
 * @param {ReturnType<typeof createPreferencesBindings>} deps.preferences
 * @param {ReturnType<typeof createImportsBindings>} deps.imports
 * @param {ReturnType<typeof createPreviewBindings>} deps.preview
 */
export function createProfilesBindings(deps) {
    const { dataStore, dom, session, routeMetaByKey, SEARCH_RESULTS_SORT_MODE_STORAGE_KEY, allData } = deps;

    /**
     * Automatycznie odświeża dane i aktywny widok aplikacji w miejscu po synchronizacji z dyskiem.
     * Zapobiega konieczności odświeżania całej strony (Ctrl+F5) lub przełączania nawigacji.
     *
     * @param {{ newDay?: boolean }} [opts] newDay: otwarta trasa bez wskazanej daty przechodzi na bieżący dzień
     */
    async function refreshAppDataAndActiveViewInPlace({ newDay = false } = {}) {
        try {
            const routeRecords = await deps.routes.getRouteFileRecords();
            deps.routes.refreshRouteMetaIndex(routeRecords);
            dataStore.rebuildRouteFileIndex(routeRecords);
            dom.fileCountSpan.textContent = String(routeRecords.length);

            const activeView = String(session.currentVisibleView || 'home');

            // 1. Odświeżenie widoku grafiku jeśli kontroler został utworzony
            if (session.scheduleController) {
                const allFiles = await docsListFiles();
                const monthEntries = [];
                const uniqueMonthKeys = [];
                for (const file of Array.isArray(allFiles) ? allFiles : []) {
                    const meta = deps.directory.scheduleMonthOf(file);
                    if (!meta) continue;
                    if (!uniqueMonthKeys.includes(meta.key)) {
                        uniqueMonthKeys.push(meta.key);
                        monthEntries.push({ key: meta.key, label: meta.displayLabel });
                    }
                }
                uniqueMonthKeys.sort();
                monthEntries.sort((a, b) => a.key.localeCompare(b.key));

                const savedState = typeof session.scheduleController.getViewState === 'function' ? session.scheduleController.getViewState() : null;
                session.scheduleController.setAvailableMonthsList(monthEntries);
                if (savedState?.monthKey && typeof session.scheduleController.restoreViewState === 'function') {
                    session.scheduleController.restoreViewState(savedState);
                }
            }

            // 2. Odświeżenie widoków Trasy lub Pracownicy w miejscu
            if (activeView === 'routes') {
                await deps.navigation.openRoutesView({ skipPush: true, source: 'auto_refresh' });
            } else if (activeView === 'drivers') {
                await deps.navigation.openDriversView({ skipPush: true, source: 'auto_refresh' });
            } else if (activeView === 'preview' && deps.routes.resolveRouteKey(session.lastPreviewState?.fileName)) {
                deps.preview.refreshFilePreview({ keepDay: !newDay });
            } else if (activeView === 'preview') {
                deps.navigation.goHome();
                deps.navigation.ensureNavigationService().replaceHome();
            }

            // 3. Wyniki wyszukiwania
            const q = String(dataStore.getLastQuery() || '').trim();
            if (isSearchQuery(q) && Boolean(session.isSearchEnabled)) {
                await deps.search.performSearch(q);
                deps.results.refreshResultCards();
            }
        } catch (err) {
            logAction('sync', { phase: 'auto_refresh_error', message: err?.message ? String(err.message) : 'Błąd odświeżenia danych' }, 'WARN');
        }
    }

    let otherTabCheck = Promise.resolve();

    /**
     * Wczytuje dokumenty zapisane w innej karcie. Bez tego ta karta pokazywałaby stare godziny i kierowców,
     * a synchronizacja porównana z bazą odpowiadałaby „Dane aktualne”. Sprawdzenia idą po kolei.
     */
    function loadChangesFromOtherTabs() {
        return otherTabCheck = otherTabCheck.catch(() => { }).then(async () => {
            // The first load reads the whole database anyway.
            if (session.isLoading || !session.loadingProgressDone) return;
            const { keys, accept } = await docsChangedElsewhere();
            if (!keys.length) return;
            for (const key of keys) if (dataStore.hasLoadedFile(key)) deps.search.removeFileData(key);
            // Files that failed to load are read once more below.
            session.loadErrors = [];
            await deps.imports.loadAllFiles({ fullReload: false, showProgress: true });
            await deps.directory.loadScheduleFiles({ fullReload: true, showProgress: false });
            deps.directory.ensureDriverRegistrationsService().clearCache();
            await deps.directory.loadDriverContactsFiles({ fullReload: true });
            await deps.directory.loadDriverRegistrationsFiles({ fullReload: true });
            accept();
            deps.search.setSearchEnabled(allData.length > 0);
            await refreshAppDataAndActiveViewInPlace();
            deps.navigation.refreshDashboard();
            logAction('sync', { phase: 'other_tab', count: keys.length }, 'INFO');
        });
    }

    /** Zmiana z innej karty w tle: błąd nie przerywa pracy, następne sprawdzenie spróbuje ponownie. */
    function checkOtherTabs() {
        if (document.hidden) return;
        if (session.isLoading) return void setTimeout(checkOtherTabs, 1000);
        loadChangesFromOtherTabs().catch(error =>
            logAction('sync', { phase: 'other_tab_error', message: error?.message }, 'WARN'));
    }

    // „za 5 min” is wrong a few minutes later.
    const RESULTS_MAX_AGE = 60_000;
    let shownDay = buildTodayIsoDate(), refreshedAt = Date.now(), lastInputAt = 0;

    /** Po zmianie dnia odświeża cały ekran, a po dłuższej przerwie godziny „dziś” i „jutro” w wynikach. */
    function refreshOutdatedView() {
        if (document.hidden || session.isLoading || !session.loadingProgressDone) return;
        const today = buildTodayIsoDate(), now = Date.now();
        if (today !== shownDay) {
            shownDay = today;
            refreshedAt = now;
            deps.navigation.refreshDashboard();
            refreshAppDataAndActiveViewInPlace({ newDay: true });
        } else if (Math.abs(now - refreshedAt) >= RESULTS_MAX_AGE) {
            refreshedAt = now;
            deps.results.refreshResultCards();
        }
    }

    function setupFreshnessListeners() {
        document.addEventListener('visibilitychange', refreshOutdatedView);
        document.addEventListener('visibilitychange', checkOtherTabs);
        window.addEventListener('pageshow', checkOtherTabs);
        window.addEventListener('pageshow', refreshOutdatedView);
        window.addEventListener('focus', refreshOutdatedView);
        for (const type of ['pointerdown', 'keydown', 'scroll']) {
            window.addEventListener(type, () => { lastInputAt = performance.now(); }, { passive: true, capture: true });
        }
        // A screen left open changes too, but not under the person's finger.
        setInterval(() => { if (performance.now() - lastInputAt > 60_000) refreshOutdatedView(); }, 60_000);
    }

    async function switchDriveProfile(token, signal, onRetry) {
        const id = await driveProfile(token, signal, onRetry);
        signal.throwIfAborted();
        if (session.isLoading) throw new Error('Zaczekaj na zakończenie wczytywania plików.');
        if (!activateProfile(id)) return;

        routeMetaByKey.clear();

        session.primaryNavTransitionToken++;
        clearTimeout(session.qePredictiveAcceptWriteTimer);
        session.qePredictiveAcceptWriteTimer = null;
        session.qePredictiveAcceptStats = null;
        deps.results.cancelResultsScrollRestore();
        session.pendingResultsScrollRestore = null;
        session.lastHomeResetTs = 0;
        deps.navigation.resetToInitialState({ source: 'account' });
        deps.navigation.ensureNavigationService().replaceHome();
        session.lastScheduleViewState = null;
        session.lastPreviewState = null;
        session.scheduleController?.resetViewState();
        session.scheduleController?.setAvailableMonthsList([]);
        session.scheduleService = session.driverContactsService = session.driverRegistrationsService = null;
        dom.driversView?.querySelector('.qe-role-sections')?.replaceChildren();
        for (const id of ['drivers-grid', 'schedule-table-body', 'schedule-table-header',
            'routes-standard-grid', 'routes-evening-grid', 'routes-weekend-grid']) {
            document.getElementById(id)?.replaceChildren();
        }
        session.searchApplication = session.searchOrchestrator = null;
        session.searchCache.clear();
        session.predictiveSuggestionsCache.clear();
        deps.search.resetAppData();
        deps.search.setSearchEnabled(false);
        dom.fileCountSpan.textContent = '0';
        session.searchResultsSortMode = deps.preferences.storageGet(SEARCH_RESULTS_SORT_MODE_STORAGE_KEY) === SEARCH_RESULTS_SORT_MODE_TIME
            ? SEARCH_RESULTS_SORT_MODE_TIME : SEARCH_RESULTS_SORT_MODE_ALPHANUM;
        if (dom.searchSortToggle) dom.searchSortToggle.checked = session.searchResultsSortMode === SEARCH_RESULTS_SORT_MODE_TIME;
        deps.navigation.refreshDashboard();
        await deps.imports.loadAllFiles({ fullReload: true, showProgress: true });
        deps.search.setSearchEnabled(allData.length > 0);
        deps.navigation.refreshDashboard();
    }

    function isDriveSourceHidden(kind) {
        return deps.preferences.storageGet('driveAccess:' + kind) === 'denied';
    }

    function setDriveSourceAccess(kind, readable) {
        if (kind !== 'driver_contacts' && kind !== 'driver_registrations') return;
        if (readable) {
            if (isDriveSourceHidden(kind)) deps.preferences.storageSet('driveAccess:' + kind, 'allowed');
            return;
        }
        if (isDriveSourceHidden(kind)) return;
        deps.preferences.storageSet('driveAccess:' + kind, 'denied');
        hideDriveSourceView(kind);
    }

    function hideDriveSourceView(kind) {
        if (kind === 'driver_contacts') session.driverContactsService = null;
        else session.driverRegistrationsService = null;
        document.getElementById('drivers-grid')?.replaceChildren();
        dom.driversView?.querySelector('.qe-role-sections')?.replaceChildren();
        session.lastHomeResetTs = 0;
        deps.navigation.resetToInitialState({ source: 'drive_access' });
    }

    // Another tab saves the state of its synchronisation after its documents.
    window.addEventListener('storage', event => {
        if (event.key !== deps.preferences.settingKey('syncAttempt') || !event.newValue || event.newValue.includes('IN_PROGRESS')) return;
        deps.navigation.refreshDashboard();
        checkOtherTabs();
    });

    window.addEventListener('storage', event => {
        if (event.newValue !== 'denied') return;
        const kind = ['driver_contacts', 'driver_registrations'].find(source =>
            event.key === deps.preferences.settingKey('driveAccess:' + source));
        if (kind && isDriveSourceHidden(kind)) hideDriveSourceView(kind);
    });

    return { loadChangesFromOtherTabs, refreshAppDataAndActiveViewInPlace, setupFreshnessListeners, switchDriveProfile, isDriveSourceHidden, setDriveSourceAccess };
}
