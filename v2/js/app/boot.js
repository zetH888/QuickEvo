/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { logAction } from '../devtools/log-action.js';
import * as state from '../core/state.js';
import { openDocsDb } from '../storage/docs-db.js';
import { BOOT_WATCHDOG_MS } from '../config/constants.js';
/** @import { createWelcomeBindings } from './welcome.js' */
/** @import { createPreferencesBindings } from './preferences.js' */
/** @import { createNavigationBindings } from './navigation.js' */
/** @import { createResultsBindings } from './results.js' */
/** @import { createSearchBindings } from './search.js' */
/** @import { createImportsBindings } from './imports.js' */
/** @import { createSyncBindings } from './sync.js' */
/** @import { createPreviewBindings } from './preview.js' */
/** @import { createProfilesBindings } from './profiles.js' */

/**
 * @param {object} deps
 * @param {any} deps.session
 * @param {ReturnType<typeof getAppDomRefs>} deps.dom
 * @param {any} deps.allData
 * @param {ReturnType<typeof createWelcomeBindings>} deps.welcome
 * @param {ReturnType<typeof createPreferencesBindings>} deps.preferences
 * @param {ReturnType<typeof createNavigationBindings>} deps.navigation
 * @param {ReturnType<typeof createResultsBindings>} deps.results
 * @param {ReturnType<typeof createSearchBindings>} deps.search
 * @param {ReturnType<typeof createImportsBindings>} deps.imports
 * @param {ReturnType<typeof createSyncBindings>} deps.sync
 * @param {ReturnType<typeof createPreviewBindings>} deps.preview
 * @param {ReturnType<typeof createProfilesBindings>} deps.profiles
 */
export function createBootBindings(deps) {
    const { session, dom, allData } = deps;

    let loadingStartedAt = 0;

    let bootWatchdogTimer = null;

    let bootError = '';

    /**
     * Uruchamia aplikację po załadowaniu modułów ESM oraz zainicjalizowaniu stanu.
     * W przypadku błędu startu, blokuje inicjalizację i pokazuje komunikat awaryjny.
     *
     * @returns {Promise<void>}
     */
    async function qeBootstrap() {
        try {
            session.appState = state.createAppState();
            session.searchCache = session.appState.search.searchCache;
            session.predictiveSuggestionsCache = session.appState.predictive.predictiveSuggestionsCache;
            session.compiledKeyLabTokenSets = session.appState.search.compiledKeyLabTokenSets;

            await init();
        } catch (err) {
            console.error(err);
            alert('Nie udało się uruchomić aplikacji. Odśwież stronę i spróbuj ponownie.');
        }
    }

    /**
     * Główna funkcja startowa aplikacji.
     */
    async function init() {
        ensureFetchPolyfill();
        deps.preferences.setupTheme();
        deps.preferences.setupRouteDataToggle();
        deps.navigation.setupMobileShell();
        setupEventListeners();
        deps.results.setupResultsListLayoutObservers();
        deps.search.compileKeyLabTokenSets();

        deps.welcome.ensureLogoRenderer().renderHeaderLogo(dom.appHeaderLogo);

        deps.search.setSearchEnabled(false);
        loadingStartedAt = performance.now();
        logAction('boot', { phase: 'start' });

        if (bootWatchdogTimer !== null) {
            window.clearTimeout(bootWatchdogTimer);
            bootWatchdogTimer = null;
        }
        bootWatchdogTimer = window.setTimeout(() => {
            bootWatchdogTimer = null;
            if (session.loadingProgressDone) return;
            session.loadingFailed = true;
            bootError = 'Ładowanie trwa zbyt długo. Uruchom synchronizację z Google Drive.';
            finalizeBoot();
        }, BOOT_WATCHDOG_MS);

        await performInitialDataLoad();
    }

    /**
     * Wykonuje wstępne ładowanie danych z bazy.
     */
    async function performInitialDataLoad() {
        try {
            await openDocsDb();
            await deps.imports.loadAllFiles({ fullReload: true, showProgress: true });
            session.loadingDataReady = true;
            session.loadingFailed = false;
            deps.search.setSearchEnabled(allData.length > 0);
        } catch (err) {
            handleInitialLoadError(err);
        } finally {
            const typed = dom.searchInput.value;
            finalizeBoot();
            // Until now the field stayed open for typing even without data.
            deps.search.setSearchEnabled(session.isSearchEnabled);
            deps.search.searchTypedEarly(typed);
        }
    }

    /**
     * Obsługuje błąd wstępnego ładowania danych.
     */
    function handleInitialLoadError(err) {
        session.loadingFailed = true;
        deps.search.setSearchEnabled(false);
        bootError = 'Błąd ładowania danych. Uruchom synchronizację z Google Drive.';
        logAction('boot', { phase: 'error', message: err?.message ? String(err.message) : 'error' }, 'ERROR');
    }

    /**
     * Kończy proces startu aplikacji.
     */
    function finalizeBoot() {
        if (bootWatchdogTimer !== null) {
            window.clearTimeout(bootWatchdogTimer);
            bootWatchdogTimer = null;
        }
        session.loadingProgressDone = true;
        deps.navigation.refreshDashboard();
        // Bez ekranu powitalnego błąd startu zostaje w wierszu statusu, ponad komunikatem pulpitu.
        if (session.loadingFailed && bootError) deps.welcome.showLoadingError(bootError);
        const totalMs = Math.round(performance.now() - loadingStartedAt);
        logAction('boot', { phase: 'done', ms: totalMs });
        deps.welcome.continueToApp();
    }

    /**
     * Aktualizuje stan paska postępu na początku ładowania.
     */
    function updateLoadingProgressStart() { }

    /**
     * Rejestruje globalne event listenery.
     */
    function setupEventListeners() {
        deps.search.setupSearchResultsSortToggle();
        deps.search.setupSearchListeners();
        deps.sync.setupSyncListeners();
        deps.navigation.setupNavigationListeners();
        deps.profiles.setupFreshnessListeners();
        setupGlobalErrorListeners();

        document.addEventListener('qe:preview-ready', () => deps.preview.highlightLabsInPreviewTable(), { passive: true });
    }

    /**
     * Rejestruje globalne listenery błędów.
     */
    function setupGlobalErrorListeners() {
        window.addEventListener('error', (e) => {
            const msg = e?.message ? String(e.message) : 'window.error';
            logAction('error', { message: msg }, 'ERROR');
        });
        window.addEventListener('unhandledrejection', (e) => {
            const reason = e?.reason;
            const msg = reason?.message ? String(reason.message) : (reason ? String(reason) : 'unhandledrejection');
            logAction('error', { message: msg }, 'ERROR');
        });
    }

    /**
     * Polifill dla funkcji fetch.
     */
    function ensureFetchPolyfill() {
        if (typeof window.fetch === 'function') return;
        window.fetch = (url, opts = {}) => new Promise((resolve, reject) => {
            try {
                const xhr = new XMLHttpRequest(); xhr.open(String(opts.method || 'GET').toUpperCase(), url, true); xhr.responseType = 'arraybuffer';
                for (const [k, v] of Object.entries(opts.headers || {})) xhr.setRequestHeader(k, String(v));
                xhr.onload = () => {
                    const ab = xhr.response || new ArrayBuffer(0), response = {
                        ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, arrayBuffer: async () => ab,
                        text: async () => new TextDecoder('utf-8').decode(new Uint8Array(ab)),
                        json: async () => JSON.parse(new TextDecoder('utf-8').decode(new Uint8Array(ab))), blob: async () => new Blob([ab])
                    }; resolve(response);
                };
                xhr.onerror = () => reject(new Error('fetch() polyfill: network error')); xhr.send(opts.body || null);
            } catch (err) { reject(err); }
        });
    }

    return { qeBootstrap, updateLoadingProgressStart };
}
