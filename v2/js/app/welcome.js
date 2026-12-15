/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { logAction } from '../devtools/log-action.js';
import { createLoadingApplication } from './loading-application.js';
import { createLogoRenderer, createWelcomeProgressRenderer } from '../ui/ui-components.js?v=source-table';
import { createWelcomeLoadingOverlayController } from '../ui/loading/welcome-loading-overlay-controller.js';
import { buildQuickEvoLogoSvg, startLogoOrbitInContainer } from '../ui/logo/quickevo-logo.js';
import { LOADING_PROGRESS_JUMP_MAX, LOADING_PROGRESS_JUMP_MIN, LOADING_PROGRESS_MICROSTOP_MAX_MS, LOADING_PROGRESS_MICROSTOP_MIN_MS, LOADING_PROGRESS_SOFT_CAP_BEFORE_FINISH, LOADING_TITLE_FADE_IN_MS, LOADING_TITLE_FADE_OUT_MS, LOADING_TITLE_INTERVAL_MAX_MS, LOADING_TITLE_INTERVAL_MIN_MS, LOADING_TITLE_MESSAGES, WELCOME_LOGO_ENTER_DELAY_MS, WELCOME_SEQUENCE_FAILSAFE_EXTRA_MS, WELCOME_SEQUENCE_UNLOCK_AFTER_MS } from '../config/constants.js';
import { escapeHtml } from '../core/utils.js';
import { setElementHtml, setElementSvg } from './display.js';
/** @import { createNavigationBindings } from './navigation.js' */
/** @import { createSyncBindings } from './sync.js' */

/**
 * @param {object} deps
 * @param {any} deps.session
 * @param {ReturnType<typeof getAppDomRefs>} deps.dom
 * @param {any} deps.formatFileName
 * @param {ReturnType<typeof createNavigationBindings>} deps.navigation
 * @param {ReturnType<typeof createSyncBindings>} deps.sync
 */
export function createWelcomeBindings(deps) {
    const { session, dom, formatFileName } = deps;

    const DOM_READY_TS = performance.now();

    let loadingApplication = null;

    let welcomeProgressRenderer = null;

    let logoRenderer = null;

    let welcomeLoadingOverlayController = null;

    const SKIP_WELCOME_STORAGE_KEY = 'qe.mobile.v2:qe_skip_welcome';

    let uploadStatusSwapTimer = null;

    function isLoadingVisualFinishAllowed() {
        return Boolean(session.loadingProgressDone && (session.loadingDataReady || session.loadingFailed));
    }

    function ensureWelcomeLoadingOverlayController() {
        if (welcomeLoadingOverlayController) return welcomeLoadingOverlayController;
        welcomeLoadingOverlayController = createWelcomeLoadingOverlayController({
            els: {
                loadingOverlay: dom.loadingOverlay,
                loadingTitleText: dom.loadingTitleText,
                loadingStatusText: dom.loadingStatusText,
                loadingError: dom.loadingError,
                loadingContinueButton: dom.loadingContinueButton,
                loadingProgressMeta: dom.loadingProgressMeta,
                loadingProgressBar: dom.loadingProgressBar,
                welcomeImportProgress: dom.welcomeImportProgress,
                welcomeProgressList: dom.welcomeProgressList
            },
            constants: {
                LOADING_TITLE_MESSAGES,
                LOADING_TITLE_FADE_OUT_MS,
                LOADING_TITLE_FADE_IN_MS,
                LOADING_TITLE_INTERVAL_MIN_MS,
                LOADING_TITLE_INTERVAL_MAX_MS,
                LOADING_PROGRESS_SOFT_CAP_BEFORE_FINISH,
                LOADING_PROGRESS_MICROSTOP_MIN_MS,
                LOADING_PROGRESS_MICROSTOP_MAX_MS,
                LOADING_PROGRESS_JUMP_MIN,
                LOADING_PROGRESS_JUMP_MAX,
                WELCOME_LOGO_ENTER_DELAY_MS,
                WELCOME_SEQUENCE_UNLOCK_AFTER_MS,
                WELCOME_SEQUENCE_FAILSAFE_EXTRA_MS
            },
            prefersReducedMotion: deps.navigation.prefersReducedMotion,
            isVisualFinishAllowed: isLoadingVisualFinishAllowed,
            focusBodySafely: deps.navigation.focusBodySafely,
            getWelcomeGraphicEl: () => dom.welcomeGraphic,
            flags: {
                getLoadingProgressDone: () => session.loadingProgressDone,
                setLoadingProgressDone: (v) => { session.loadingProgressDone = Boolean(v); },
                getLoadingDataReady: () => session.loadingDataReady,
                getLoadingFailed: () => session.loadingFailed,
                getLoadErrorsCount: () => session.loadErrors.length
            },
            setElementHtml
        });
        return welcomeLoadingOverlayController;
    }

    function forceWelcomeSequenceDone() {
        ensureWelcomeLoadingOverlayController().forceWelcomeSequenceDone();
    }

    /**
     * Sprawdza, czy włączona jest opcja automatycznego pomijania ekranu powitalnego (localStorage).
     *
     * @returns {boolean}
     */
    function shouldSkipWelcomeScreen() {
        try {
            return localStorage.getItem(SKIP_WELCOME_STORAGE_KEY) === 'true';
        } catch {
            return false;
        }
    }

    /**
     * Konfiguruje obsługę przycisków kontynuacji na ekranie ładowania.
     */
    function setupLoadingContinueHandlers() {
        if (dom.loadingContinueButton) {
            dom.loadingContinueButton.addEventListener('click', continueToApp);
        }
        if (dom.syncGDriveButton) {
            dom.syncGDriveButton.addEventListener('click', () => deps.sync.handleGoogleDriveSync({ source: 'welcome' }));
        }
    }

    function ensureWelcomeProgressRenderer() {
        if (welcomeProgressRenderer) return welcomeProgressRenderer;
        welcomeProgressRenderer = createWelcomeProgressRenderer({
            formatFileName,
            escapeHtml,
            setElementHtml
        });
        return welcomeProgressRenderer;
    }

    function ensureLogoRenderer() {
        if (logoRenderer) return logoRenderer;
        logoRenderer = createLogoRenderer({
            setElementSvg,
            buildQuickEvoLogoSvg,
            startLogoOrbitInContainer
        });
        return logoRenderer;
    }

    function startLoadingScreen() {
        ensureWelcomeLoadingOverlayController().start();
    }

    function stopLoadingScreen() {
        ensureWelcomeLoadingOverlayController().stop();
    }

    function setLoadingProgressPercent(percent, { force = false } = {}) {
        ensureWelcomeLoadingOverlayController().setProgressPercent(percent, { force });
    }

    function setLoadingStatusText(text) {
        ensureWelcomeLoadingOverlayController().setStatusText(text);
    }

    function showLoadingError(message) {
        ensureWelcomeLoadingOverlayController().showError(message);
    }

    function prepareManualContinue() {
        ensureWelcomeLoadingOverlayController().prepareManualContinue();
    }

    /**
     * Obsługuje błąd ładowania danych.
     */
    function handleLoadError(error, showProgress) {
        dom.statusIndicator.textContent = 'Błąd ładowania.';
        if (showProgress) showLoadingError('Błąd ładowania danych.');
        logAction('load', { message: error?.message ? String(error.message) : 'Błąd ładowania' }, 'ERROR');
    }

    /**
     * Kończy proces ładowania danych.
     */
    function finalizeLoad(loadStart, showProgress) {
        session.isLoading = false;
        if (showProgress) {
            setLoadingStatusText(session.loadErrors.length > 0 ? `Gotowe (błędy: ${session.loadErrors.length}).` : 'Gotowe.');
            setLoadingProgressPercent(100);
        }
        logAction('load', { ms: Math.round(performance.now() - loadStart), errors: session.loadErrors.length });
    }

    /**
     * Normalizuje dane statusu uploadu do postaci prefiks + treść.
     * Pozwala utrzymać stały prefiks widoczny podczas animacji zmiennej części.
     * @param {string|{prefix?: string, content?: string}} nextText
     * @returns {{ prefix: string, content: string }}
     */
    function normalizeUploadStatusPayload(nextText) {
        if (typeof nextText === 'object' && nextText !== null) {
            return {
                prefix: String(nextText.prefix ?? ''),
                content: String(nextText.content ?? '')
            };
        }

        return {
            prefix: '',
            content: String(nextText ?? '')
        };
    }

    /**
     * Zapewnia wewnętrzną strukturę statusu uploadu wymaganą do osobnej animacji treści.
     * @returns {{ prefixNode: HTMLSpanElement, contentNode: HTMLSpanElement } | null}
     */
    function ensureUploadStatusNodes() {
        if (!dom.uploadStatus) return null;

        let prefixNode = dom.uploadStatus.querySelector('.qe-upload-status-prefix');
        let contentNode = dom.uploadStatus.querySelector('.qe-upload-status-dynamic');

        if (prefixNode instanceof HTMLSpanElement && contentNode instanceof HTMLSpanElement) {
            return { prefixNode, contentNode };
        }

        dom.uploadStatus.textContent = '';

        prefixNode = document.createElement('span');
        prefixNode.className = 'qe-upload-status-prefix';

        contentNode = document.createElement('span');
        contentNode.className = 'qe-upload-status-dynamic qe-text-swap-in';

        dom.uploadStatus.append(prefixNode, contentNode);
        return { prefixNode, contentNode };
    }

    /**
     * Ustawia treść statusu uploadu z animacją tylko dla zmiennej części komunikatu.
     * @param {string|{prefix?: string, content?: string}} nextText
     * @param {{ animate?: boolean }} [options]
     */
    function setUploadStatusText(nextText, { animate = true } = {}) {
        if (!dom.uploadStatus) return;

        const nodes = ensureUploadStatusNodes();
        if (!nodes) return;

        const { prefixNode, contentNode } = nodes;
        const next = normalizeUploadStatusPayload(nextText);

        if (prefixNode.textContent === next.prefix && contentNode.textContent === next.content) return;

        if (uploadStatusSwapTimer) {
            window.clearTimeout(uploadStatusSwapTimer);
            uploadStatusSwapTimer = null;
        }

        if (!animate) {
            prefixNode.textContent = next.prefix;
            contentNode.textContent = next.content;
            contentNode.classList.remove('qe-text-swap-out');
            contentNode.classList.add('qe-text-swap-in');
            return;
        }

        prefixNode.textContent = next.prefix;
        contentNode.classList.remove('qe-text-swap-in');
        contentNode.classList.add('qe-text-swap-out');

        uploadStatusSwapTimer = window.setTimeout(() => {
            contentNode.textContent = next.content;
            contentNode.classList.remove('qe-text-swap-out');
            contentNode.classList.add('qe-text-swap-in');
            uploadStatusSwapTimer = null;
        }, 140);
    }

    /**
     * Przechodzi do widoku głównego aplikacji.
     */
    function continueToApp() {
        ensureLoadingApplication().continueToApp();
    }

    /**
     * Sprawdza, czy układ strony jest mobilny (szerokość ekranu poniżej 769px).
     * Służy m.in. do pomijania wymuszonego automatycznego nadawania fokusu na polach tekstowych.
     *
     * @returns {boolean}
     */
    function isMobileViewport() {
        try {
            return Boolean(window.matchMedia && window.matchMedia('(max-width: 768px)').matches);
        } catch {
            return false;
        }
    }

    function ensureLoadingApplication() {
        if (loadingApplication) return loadingApplication;
        loadingApplication = createLoadingApplication({
            stopLoadingScreen,
            replaceHome: () => deps.navigation.ensureNavigationService().restoreLocation(),
            getDomReadyTs: () => DOM_READY_TS,
            now: () => performance.now(),
            setTimeout: (fn, ms) => window.setTimeout(fn, ms),
            requestAnimationFrame: (fn) => window.requestAnimationFrame(fn),
            showAppShell: () => { if (dom.appShell) { dom.appShell.classList.remove('app-shell-hidden'); dom.appShell.setAttribute('aria-hidden', 'false'); } },
            focusSearchIfEnabled: () => {
                // Automatyczny focus tylko na desktopie, aby zapobiec wyskakiwaniu klawiatury na mobilce
                if (session.isSearchEnabled && !isMobileViewport() && deps.navigation.getCurrentViewKey() === 'search') dom.searchInput.focus();
            }
        });
        return loadingApplication;
    }

    return { isLoadingVisualFinishAllowed, ensureWelcomeLoadingOverlayController, forceWelcomeSequenceDone, shouldSkipWelcomeScreen, setupLoadingContinueHandlers, ensureWelcomeProgressRenderer, ensureLogoRenderer, startLoadingScreen, setLoadingProgressPercent, setLoadingStatusText, showLoadingError, prepareManualContinue, handleLoadError, finalizeLoad, setUploadStatusText, continueToApp, isMobileViewport };
}
