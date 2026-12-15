/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { logAction } from '../devtools/log-action.js';
import { driveProfile, activateProfile } from '../storage/profile.js';
import { docsListFiles } from '../storage/docs-db.js?v=7';
import { SEARCH_RESULTS_SORT_MODE_ALPHANUM, SEARCH_RESULTS_SORT_MODE_TIME } from '../features/search/search-results-sort.js';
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
 */
export function createProfilesBindings(deps) {
    const { dataStore, dom, session, routeMetaByKey, SEARCH_RESULTS_SORT_MODE_STORAGE_KEY, allData } = deps;

    /**
     * Automatycznie odświeża dane i aktywny widok aplikacji w miejscu po synchronizacji z dyskiem.
     * Zapobiega konieczności odświeżania całej strony (Ctrl+F5) lub przełączania nawigacji.
     */
    async function refreshAppDataAndActiveViewInPlace() {
        try {
            const routeRecords = await deps.routes.getRouteFileRecords();
            deps.routes.refreshRouteMetaIndex(routeRecords);
            dataStore.rebuildRouteFileIndex(routeRecords);
            dom.fileCountSpan.textContent = String(routeRecords.length);

            const activeView = String(session.currentVisibleView || 'home');

            // 1. Odświeżenie widoku grafiku jeśli kontroler został utworzony
            if (session.scheduleController) {
                const allFiles = await docsListFiles();
                const scheduleFileNames = Array.isArray(allFiles)
                    ? allFiles.map(f => String(f?.name ?? '')).filter(n => deps.directory.isScheduleFileName(n))
                    : [];

                const monthEntries = [];
                const uniqueMonthKeys = [];
                for (const name of scheduleFileNames) {
                    const meta = deps.directory.ensureScheduleService().parseScheduleFileNameYearMonth(name);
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
            } else if (activeView === 'preview' && !deps.routes.resolveRouteKey(session.lastPreviewState?.fileName)) {
                deps.navigation.goHome();
                deps.navigation.ensureNavigationService().replaceHome();
            }

            // 3. Wyniki wyszukiwania
            const q = String(dataStore.getLastQuery() || '').trim();
            if (q.length >= 3 && Boolean(session.isSearchEnabled)) {
                deps.search.performSearch(q);
            }
        } catch (err) {
            logAction('sync', { phase: 'auto_refresh_error', message: err?.message ? String(err.message) : 'Błąd odświeżenia danych' }, 'WARN');
        }
    }

    async function switchDriveProfile(token, signal) {
        const id = await driveProfile(token, signal);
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

    window.addEventListener('storage', event => {
        if (event.newValue !== 'denied') return;
        const kind = ['driver_contacts', 'driver_registrations'].find(source =>
            event.key === deps.preferences.settingKey('driveAccess:' + source));
        if (kind && isDriveSourceHidden(kind)) hideDriveSourceView(kind);
    });

    return { refreshAppDataAndActiveViewInPlace, switchDriveProfile, isDriveSourceHidden, setDriveSourceAccess };
}
