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
        const savedTheme = storageGet('theme') || 'dark';
        applyTheme(savedTheme);
        dom.themeToggle.checked = savedTheme === 'dark';

        dom.themeToggle.addEventListener('change', () => {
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
        return key === 'theme' ? 'qe.mobile.v2:' + key : profileKey(key);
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
