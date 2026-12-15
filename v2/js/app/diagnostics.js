/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { logAction } from '../devtools/log-action.js';
import { docsClearFilesStore, docsDeleteFiles, docsListFiles } from '../storage/docs-db.js?v=7';
import { normalizeText } from '../core/utils.js';
/** @import { createSearchBindings } from './search.js' */
/** @import { createDirectoryBindings } from './directory.js' */
/** @import { createNavigationBindings } from './navigation.js' */
/** @import { createPredictiveBindings } from './predictive.js' */
/** @import { createImportsBindings } from './imports.js' */

/**
 * @param {object} deps
 * @param {ReturnType<typeof getAppDomRefs>} deps.dom
 * @param {any} deps.dataStore
 * @param {any} deps.allData
 * @param {ReturnType<typeof createSearchBindings>} deps.search
 * @param {ReturnType<typeof createDirectoryBindings>} deps.directory
 * @param {ReturnType<typeof createNavigationBindings>} deps.navigation
 * @param {ReturnType<typeof createPredictiveBindings>} deps.predictive
 * @param {ReturnType<typeof createImportsBindings>} deps.imports
 */
export function createDiagnosticsBindings(deps) {
    const { dom, dataStore, allData } = deps;

    /**
     * Rejestruje zdarzenia użytkownika do DebugLog.
     */
    function logClientEvent(type, payload) {
        const safeType = String(type || '').slice(0, 64); if (!safeType) return;
        const norm = (val) => {
            if (typeof val === 'string') return normalizeText(val);
            if (!val || typeof val !== 'object') return val;
            if (Array.isArray(val)) return val.map(norm);
            const out = {}; for (const k of Object.keys(val)) out[k] = norm(val[k]); return out;
        };
        logAction(safeType, norm(payload) ?? null, 'INFO');
    }

    function pickRandomSample(list, count) {
        const arr = Array.isArray(list) ? list.slice() : [];
        const n = Math.max(0, Math.min(arr.length, Number(count) || 0));
        for (let i = arr.length - 1; i > 0; i--) {
            const j = (Math.random() * (i + 1)) | 0;
            const tmp = arr[i];
            arr[i] = arr[j];
            arr[j] = tmp;
        }
        return arr.slice(0, n);
    }

    async function qeDevClearDbFilesStore() {
        await docsClearFilesStore();
        deps.search.resetAppData();
        deps.directory.ensureScheduleService().clearCache();
        deps.search.clearResults();
        deps.search.setSearchEnabled(false);
        if (dom.fileCountSpan) dom.fileCountSpan.textContent = '0';
        if (dom.statusIndicator) { dom.statusIndicator.textContent = 'Baza wyczyszczona.'; dom.statusIndicator.classList.remove('status--hint'); }
        try { deps.navigation.resetToInitialState({ source: 'dev_clear_db' }); } catch { }
        deps.predictive.schedulePredictiveIndexRebuild({ reason: 'dev_clear_db' });
        return { ok: true };
    }

    async function qeDevClearRandomFiles({ fraction = 0.2 } = {}) {
        const safeFraction = Math.max(0, Math.min(1, Number(fraction)));
        const list = await docsListFiles();
        const names = list.map(record => record.key);
        const total = names.length;
        if (total === 0) return { ok: true, total: 0, deleted: 0 };
        const count = Math.max(1, Math.floor(total * safeFraction));
        const toDelete = pickRandomSample(names, count);
        const res = await docsDeleteFiles(toDelete);
        for (const name of toDelete) {
            deps.search.removeFileData(name);
            if (list.some(record => record.key === name && deps.directory.isScheduleFileName(record.name))) {
                deps.directory.invalidateScheduleFile(name);
            } else {
                dataStore.removeLoadedFile(name);
            }
        }
        deps.search.clearResults();
        deps.search.setSearchEnabled(allData.length > 0);
        try { deps.navigation.resetToInitialState({ source: 'dev_clear_rnd' }); } catch { }
        if (dom.fileCountSpan) dom.fileCountSpan.textContent = String((await deps.imports.getRouteSpreadsheetFiles()).length);
        if (dom.statusIndicator) {
            dom.statusIndicator.textContent = allData.length > 0 ? 'Dane gotowe.' : 'Brak danych.';
            dom.statusIndicator.classList.toggle('status--hint', allData.length === 0);
        }
        deps.predictive.schedulePredictiveIndexRebuild({ reason: 'dev_clear_rnd' });
        return { ok: true, total, deleted: res?.deleted ?? toDelete.length };
    }

    try {
        const api = Object.freeze({
            clearFilesStore: qeDevClearDbFilesStore,
            clearRandomFiles: qeDevClearRandomFiles
        });
        Object.defineProperty(window, 'QE_DevTools', { value: api, writable: false, configurable: false });
    } catch {
        if (window.QE_Debugger) window.QE_DevTools = { clearFilesStore: qeDevClearDbFilesStore, clearRandomFiles: qeDevClearRandomFiles };
    }

    return { logClientEvent };
}
