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
        const group = dom.themeToggle.closest('fieldset');
        const scheme = window.matchMedia('(prefers-color-scheme: dark)');
        const saved = storageGet('theme');
        let choice = ['light', 'system'].includes(saved) ? saved : 'dark';

        function refresh() {
            const resolved = scheme.matches ? 'dark' : 'light';
            applyTheme(choice === 'system' ? resolved : choice);
        }

        group.querySelector('input[value="' + choice + '"]').checked = true;
        refresh();
        group.addEventListener('change', event => {
            choice = event.target.value;
            storageSet('theme', choice);
            refresh();
            deps.diagnostics.logClientEvent('theme', { theme: choice });
        });
        scheme.addEventListener('change', () => {
            if (choice === 'system') refresh();
        });
    }

    /** Kropka kompletności danych tras na telefonie. Domyślnie wyłączona, na komputerze widoczna zawsze. */
    function setupRouteDataToggle() {
        const toggle = /** @type {HTMLInputElement} */ (document.getElementById('route-data-mobile'));
        const apply = () => document.body.classList.toggle('route-data-mobile', toggle.checked);
        toggle.checked = storageGet('routeDataMobile') === 'true';
        apply();
        toggle.addEventListener('change', () => {
            storageSet('routeDataMobile', String(toggle.checked));
            apply();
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
    }

    /**
     * Pobiera wartość z localStorage.
     */
    function settingKey(key) {
        return key === 'theme' || key === 'routeDataMobile' ? 'qe.mobile.v2:' + key : profileKey(key);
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

    return { setupTheme, setupRouteDataToggle, settingKey, storageGet, storageSet };
}
