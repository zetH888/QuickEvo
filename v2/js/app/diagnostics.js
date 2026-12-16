/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { logAction } from '../devtools/log-action.js';
import { docsClearFilesStore } from '../storage/docs-db.js?v=7';
import { profileSignal } from '../storage/profile.js';
/** @import { createSearchBindings } from './search.js' */
/** @import { createDirectoryBindings } from './directory.js' */
/** @import { createNavigationBindings } from './navigation.js' */
/** @import { createPredictiveBindings } from './predictive.js' */

/**
 * @param {object} deps
 * @param {ReturnType<typeof getAppDomRefs>} deps.dom
 * @param {ReturnType<typeof createSearchBindings>} deps.search
 * @param {ReturnType<typeof createDirectoryBindings>} deps.directory
 * @param {ReturnType<typeof createNavigationBindings>} deps.navigation
 * @param {ReturnType<typeof createPredictiveBindings>} deps.predictive
 */
export function createDiagnosticsBindings(deps) {
    const { dom } = deps;

    /**
     * Rejestruje zdarzenia użytkownika do DebugLog.
     */
    function logClientEvent(type, payload) {
        const safeType = String(type || '').slice(0, 64); if (!safeType) return;
        logAction(safeType, payload, 'INFO');
    }

    function prepareClear() {
        const profile = profileSignal();
        const expires = performance.now() + 2000;
        return async () => {
            if (profile.aborted || performance.now() > expires) throw new Error('Potwierdź ponownie.');
            await docsClearFilesStore();
            if (profile.aborted) return;
            resetView();
        };
    }

    function resetView() {
        deps.directory.ensureDriverRegistrationsService().clearCache();
        deps.search.resetAppData();
        deps.directory.ensureScheduleService().clearCache();
        deps.search.clearResults();
        deps.search.setSearchEnabled(false);
        if (dom.fileCountSpan) dom.fileCountSpan.textContent = '0';
        if (dom.statusIndicator) { dom.statusIndicator.textContent = 'Baza wyczyszczona.'; dom.statusIndicator.classList.remove('status--hint'); }
        try { deps.navigation.resetToInitialState({ source: 'dev_clear_db' }); } catch { }
        deps.predictive.schedulePredictiveIndexRebuild({ reason: 'dev_clear_db' });
    }

    Object.defineProperty(window, 'QE_DevTools', { value: Object.freeze({ prepareClear }) });
    return { logClientEvent };
}
