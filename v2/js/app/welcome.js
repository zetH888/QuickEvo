/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { logAction } from '../devtools/log-action.js';
import { buildQuickEvoLogoSvg } from '../ui/logo/quickevo-logo.js';
import { setElementSvg } from './display.js';
/** @import { createNavigationBindings } from './navigation.js' */

/**
 * @param {object} deps
 * @param {any} deps.session
 * @param {ReturnType<typeof getAppDomRefs>} deps.dom
 * @param {ReturnType<typeof createNavigationBindings>} deps.navigation
 */
export function createWelcomeBindings(deps) {
    const { session, dom } = deps;

    // Bez ekranu powitalnego. Aplikacja jest widoczna od pierwszej klatki,
    // a stan ładowania i błędy pokazuje wiersz statusu pod wyszukiwarką.
    let logoRenderer = null;

    let uploadStatusSwapTimer = null;

    function setStatusText(text) {
        if (!dom.statusIndicator) return;
        dom.statusIndicator.textContent = String(text || '');
        dom.statusIndicator.classList.remove('status--hint');
    }

    function ensureLogoRenderer() {
        if (logoRenderer) return logoRenderer;
        // Statyczne logo w nagłówku: bez orbity i pętli requestAnimationFrame.
        logoRenderer = Object.freeze({
            renderHeaderLogo(el) {
                if (el) setElementSvg(el, buildQuickEvoLogoSvg({ size: 'header' }));
            }
        });
        return logoRenderer;
    }

    // Postęp wczytywania był rysowany na ekranie powitalnym. Bez niego te wywołania nic nie robią.
    function setLoadingProgressPercent() { }

    function setLoadingStatusText() { }

    function showLoadingError(message) {
        setStatusText(message);
    }

    /**
     * Obsługuje błąd ładowania danych.
     */
    function handleLoadError(error) {
        setStatusText('Błąd ładowania danych.');
        logAction('load', { message: error?.message ? String(error.message) : 'Błąd ładowania' }, 'ERROR');
    }

    /**
     * Kończy proces ładowania danych.
     */
    function finalizeLoad(loadStart) {
        session.isLoading = false;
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
     * Odtwarza widok z adresu (np. #search, podgląd trasy) po wczytaniu danych.
     */
    function continueToApp() {
        deps.navigation.ensureNavigationService().restoreLocation();
        // Automatyczny focus tylko na desktopie, aby zapobiec wyskakiwaniu klawiatury na mobilce
        if (session.isSearchEnabled && !isMobileViewport() && deps.navigation.getCurrentViewKey() === 'search') dom.searchInput.focus();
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

    return { ensureLogoRenderer, setLoadingProgressPercent, setLoadingStatusText, showLoadingError, handleLoadError, finalizeLoad, setUploadStatusText, continueToApp, isMobileViewport };
}
