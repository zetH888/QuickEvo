/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { logAction } from '../devtools/log-action.js';
import * as state from '../core/state.js';
import { openDocsDb } from '../storage/docs-db.js?v=7';
import { BOOT_WATCHDOG_MS } from '../config/constants.js';
/** @import { createWelcomeBindings } from './welcome.js' */
/** @import { createPreferencesBindings } from './preferences.js' */
/** @import { createNavigationBindings } from './navigation.js' */
/** @import { createResultsBindings } from './results.js' */
/** @import { createSearchBindings } from './search.js' */
/** @import { createImportsBindings } from './imports.js' */
/** @import { createSyncBindings } from './sync.js' */
/** @import { createPreviewBindings } from './preview.js' */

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
 */
export function createBootBindings(deps) {
    const { session, dom, allData } = deps;

    let loadingStartedAt = 0;

    let bootWatchdogTimer = null;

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

            const onDomReady = () => {
                const ctrl = deps.welcome.ensureWelcomeLoadingOverlayController();
                ctrl.markWelcomeLogoDomContentLoadedNow();
                ctrl.scheduleWelcomeLogoEntrance();
            };
            if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onDomReady, { once: true });
            else onDomReady();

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
        deps.navigation.setupMobileShell();
        setupEventListeners();
        deps.welcome.setupLoadingContinueHandlers();
        deps.results.setupResultsListLayoutObservers();
        deps.search.compileKeyLabTokenSets();

        const skipWelcome = deps.welcome.shouldSkipWelcomeScreen();

        if (!skipWelcome) {
            deps.welcome.ensureWelcomeLoadingOverlayController().setupParallax();
            deps.welcome.ensureLogoRenderer().lazyLoadWelcomeGraphic(dom.welcomeGraphic);
        }

        deps.welcome.ensureLogoRenderer().renderHeaderLogo(dom.appHeaderLogo);

        deps.search.setSearchEnabled(false);
        if (skipWelcome) {
            const overlay = document.getElementById('loading-overlay');
            if (overlay) {
                overlay.classList.add('hidden');
                overlay.setAttribute('aria-hidden', 'true');
            }
        } else {
            deps.welcome.startLoadingScreen();
        }
        loadingStartedAt = performance.now();
        logAction('boot', { phase: 'start', skipWelcome });

        if (bootWatchdogTimer !== null) {
            window.clearTimeout(bootWatchdogTimer);
            bootWatchdogTimer = null;
        }
        bootWatchdogTimer = window.setTimeout(() => {
            bootWatchdogTimer = null;
            if (session.loadingProgressDone) return;
            deps.welcome.forceWelcomeSequenceDone();
            session.loadingFailed = true;
            deps.welcome.setLoadingProgressPercent(100, { force: true });
            deps.welcome.showLoadingError('Ładowanie trwa zbyt długo. Możesz przejść dalej do aplikacji i uruchomić synchronizację z Google Drive.');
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
            if (allData.length === 0) {
                deps.welcome.setLoadingStatusText('Brak danych. Kliknij „Dalej”, a potem uruchom synchronizację z Google Drive.');
            }
        } catch (err) {
            handleInitialLoadError(err);
        } finally {
            finalizeBoot();
        }
    }

    /**
     * Obsługuje błąd wstępnego ładowania danych.
     */
    function handleInitialLoadError(err) {
        session.loadingFailed = true;
        deps.search.setSearchEnabled(false);
        deps.welcome.showLoadingError('Błąd ładowania danych. Uruchom synchronizację z Google Drive.');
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
        deps.welcome.prepareManualContinue();
        const totalMs = Math.round(performance.now() - loadingStartedAt);
        logAction('boot', { phase: 'done', ms: totalMs });

        // Jeśli włączenie ekranu powitalnego zostało wyłączone w debuggerze, przechodzimy natychmiast do aplikacji
        if (deps.welcome.shouldSkipWelcomeScreen()) {
            deps.welcome.continueToApp();
        }
    }

    /**
     * Aktualizuje stan paska postępu na początku ładowania.
     */
    function updateLoadingProgressStart(total) {
        deps.welcome.ensureWelcomeLoadingOverlayController().updateProgressStart(total);
    }

    /**
     * Rejestruje globalne event listenery.
     */
    function setupEventListeners() {
        deps.search.setupSearchResultsSortToggle();
        deps.search.setupSearchListeners();
        deps.sync.setupSyncListeners();
        deps.navigation.setupNavigationListeners();
        setupGlobalErrorListeners();
        setupDeveloperFakeLoadingBypass();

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
     * Backdoor deweloperski: umożliwia pominięcie „fake loading” poprzez kliknięcie w centralną część loga na ekranie ładowania.
     * Mechanizm działa wyłącznie wtedy, gdy faktyczne ładowanie danych jest zakończone, ale UI nadal symuluje domykanie progresu.
     */
    function setupDeveloperFakeLoadingBypass() {
        const container = dom.welcomeGraphic;
        if (!container || !dom.loadingOverlay) return;

        const HIT_RADIUS_SCALE = 0.72;
        const MIN_HIT_RADIUS_PX = 10;

        const isFakeLoadingActive = () => {
            if (!dom.loadingOverlay || dom.loadingOverlay.classList.contains('hidden')) return false;
            if (!dom.loadingContinueButton || !dom.loadingContinueButton.disabled) return false;
            return deps.welcome.isLoadingVisualFinishAllowed();
        };

        const getPulseCircleRect = () => {
            const svg = container.querySelector('svg');
            if (!svg) return null;
            const circle = svg.querySelector('circle.qe-pulse');
            if (!circle) return null;
            const rect = circle.getBoundingClientRect();
            if (!rect || rect.width <= 0 || rect.height <= 0) return null;
            return rect;
        };

        container.addEventListener('pointerdown', (e) => {
            if (!isFakeLoadingActive()) return;
            if (!e.isTrusted) return;
            if (e.pointerType === 'mouse' && typeof e.button === 'number' && e.button !== 0) return;

            const rect = getPulseCircleRect();
            if (!rect) return;

            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            const baseRadius = Math.min(rect.width, rect.height) / 2;
            const hitRadius = Math.max(MIN_HIT_RADIUS_PX, baseRadius * HIT_RADIUS_SCALE);

            const dx = e.clientX - cx;
            const dy = e.clientY - cy;
            if ((dx * dx + dy * dy) > (hitRadius * hitRadius)) return;

            e.preventDefault();
            e.stopPropagation();
            deps.welcome.continueToApp();
        }, { passive: false });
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
