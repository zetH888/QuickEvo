/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { profileKey } from '../storage/profile.js';
/** @import { createWelcomeBindings } from './welcome.js' */
/** @import { createDiagnosticsBindings } from './diagnostics.js' */

/**
 * @param {object} deps
 * @param {ReturnType<typeof getAppDomRefs>} deps.dom
 * @param {ReturnType<typeof createWelcomeBindings>} deps.welcome
 * @param {ReturnType<typeof createDiagnosticsBindings>} deps.diagnostics
 */
export function createPreferencesBindings(deps) {
    const { dom } = deps;

    const memoryStorage = new Map();

    /**
     * Konfiguruje motyw graficzny aplikacji.
     */
    function setupTheme() {
        let isMatrixThemeActive = (storageGet('matrixThemeActive') === 'true') || Boolean(window.isMatrixThemeActive);

        window.addEventListener('qe:matrix-theme-changed', (ev) => {
            isMatrixThemeActive = Boolean(ev && ev.detail && ev.detail.active);
            try { window.isMatrixThemeActive = isMatrixThemeActive; } catch { }
            // Przy aktywnym MATRIX® blokujemy przełącznik dark/light, aby nie mieszać dwóch systemów styli.
            updateThemeToggleLock();
            // Prze-renderowanie logo zapewnia spójne kolory w headerze i na ekranie powitalnym.
            deps.welcome.ensureLogoRenderer().renderHeaderLogo(dom.appHeaderLogo);
            deps.welcome.ensureLogoRenderer().refreshWelcomeGraphicIfPresent(dom.welcomeGraphic);
        }, { passive: true });

        function updateThemeToggleLock() {
            if (!dom.themeToggle) return;
            const container = dom.themeToggle.closest('.theme-switch-container');
            dom.themeToggle.disabled = isMatrixThemeActive;
            if (container) container.classList.toggle('matrix-theme-locked', isMatrixThemeActive);
        }

        const savedTheme = storageGet('theme') || 'dark';
        applyTheme(savedTheme);
        dom.themeToggle.checked = savedTheme === 'dark';
        updateThemeToggleLock();

        dom.themeToggle.addEventListener('click', (e) => {
            if (!isMatrixThemeActive) return;
            if (e && typeof e.preventDefault === 'function') e.preventDefault();
            if (e && typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        }, true);

        dom.themeToggle.addEventListener('change', (e) => {
            if (isMatrixThemeActive) {
                if (e && typeof e.preventDefault === 'function') e.preventDefault();
                if (e && typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
                dom.themeToggle.checked = document.body.classList.contains('dark-theme');
                return;
            }
            const newTheme = dom.themeToggle.checked ? 'dark' : 'light';
            applyTheme(newTheme);
            storageSet('theme', newTheme);
            deps.diagnostics.logClientEvent('theme', { theme: newTheme });
        });
    }

    /**
     * Aplikuje wybrany motyw graficzny.
     */
    function applyTheme(theme) {
        document.body.classList.remove('light-theme', 'dark-theme');
        document.body.classList.add(theme + '-theme');
        dom.themeIcon.textContent = theme === 'dark' ? '🌙' : '☀️';
        deps.welcome.ensureLogoRenderer().renderHeaderLogo(dom.appHeaderLogo);
        deps.welcome.ensureLogoRenderer().refreshWelcomeGraphicIfPresent(dom.welcomeGraphic);
    }

    /**
     * Pobiera wartość z localStorage.
     */
    function settingKey(key) {
        return key === 'theme' || key === 'matrixThemeActive' ? 'qe.mobile.v2:' + key : profileKey(key);
    }

    function storageGet(key) {
        try { return window.localStorage.getItem(settingKey(key)); } catch { }
        return memoryStorage.get(settingKey(key)) || null;
    }

    /**
     * Zapisuje wartość w localStorage.
     */
    function storageSet(key, value) {
        try { window.localStorage.setItem(settingKey(key), value); return; } catch { }
        memoryStorage.set(settingKey(key), String(value));
    }

    return { setupTheme, settingKey, storageGet, storageSet };
}
