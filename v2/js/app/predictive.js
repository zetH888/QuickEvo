import { fuzzyNormalizeText } from '../core/utils.js';
/** @import { createPreferencesBindings } from './preferences.js' */
/** @import { createSearchBindings } from './search.js' */

/**
 * @param {object} deps
 * @param {any} deps.session
 * @param {ReturnType<typeof createPreferencesBindings>} deps.preferences
 * @param {ReturnType<typeof createSearchBindings>} deps.search
 */
export function createPredictiveBindings(deps) {
    const { session } = deps;

    const QE_PREDICT_MIN_CHARS = 2;

    const QE_PREDICT_ACCEPT_STORAGE_KEY = 'qePredictiveAcceptStatsV1';

    const QE_PREDICT_MAX_VARIANTS = 8;

    /**
     * Rozszerza popularne skróty adresowe dla predykcji (ul./pl./al./os.).
     *
     * @param {string} text
     * @returns {string}
     */
    function qeExpandPredictiveAbbreviations(text) {
        const raw = String(text ?? '');
        if (!raw) return '';
        const t = raw.replace(/\s+/g, ' ').trim();
        if (!t) return '';

        const replaceWord = (src, re, next) => src.replace(re, `$1${next}$2`);
        let out = t;
        out = replaceWord(out, /(^|\s)(ul)\.?(?=\s|$)/gi, 'ulica');
        out = replaceWord(out, /(^|\s)(pl)\.?(?=\s|$)/gi, 'plac');
        out = replaceWord(out, /(^|\s)(al)\.?(?=\s|$)/gi, 'aleja');
        out = replaceWord(out, /(^|\s)(os)\.?(?=\s|$)/gi, 'osiedle');
        return out;
    }

    /**
     * Normalizacja rozmyta dla predykcji (z obsługą skrótów).
     *
     * @param {unknown} text
     * @returns {string}
     */
    function qePredictiveFuzzyNormalizeText(text) {
        return fuzzyNormalizeText(qeExpandPredictiveAbbreviations(String(text ?? '')));
    }

    /**
     * Wczytuje statystyki akceptacji z localStorage do Mapy.
     *
     * @returns {Map<string, number>}
     */
    function qeLoadPredictiveAcceptStats() {
        const map = new Map();
        let raw = '';
        try { raw = String(deps.preferences.storageGet(QE_PREDICT_ACCEPT_STORAGE_KEY) || ''); } catch { raw = ''; }
        if (!raw) return map;
        try {
            const obj = JSON.parse(raw);
            if (!obj || typeof obj !== 'object') return map;
            for (const [k, v] of Object.entries(obj)) {
                const key = String(k || '').trim();
                const n = Math.max(0, Number(v || 0));
                if (key && Number.isFinite(n) && n > 0) map.set(key, n);
            }
        } catch { }
        return map;
    }

    /**
     * Zwraca liczbę akceptacji dla danego klucza rozmytego (fuzzyKey).
     *
     * @param {unknown} fuzzyKey
     * @returns {number}
     */
    function qeGetPredictiveAcceptCount(fuzzyKey) {
        if (!session.qePredictiveAcceptStats) session.qePredictiveAcceptStats = qeLoadPredictiveAcceptStats();
        const k = String(fuzzyKey ?? '').trim();
        if (!k) return 0;
        return Math.max(0, Number(session.qePredictiveAcceptStats.get(k) || 0));
    }

    /**
     * Zapisuje statystyki akceptacji do localStorage z krótkim opóźnieniem (batching),
     * aby ograniczyć liczbę zapisów przy częstych akceptacjach.
     */
    function qeSchedulePredictiveAcceptStatsWrite() {
        if (session.qePredictiveAcceptWriteTimer) return;
        session.qePredictiveAcceptWriteTimer = globalThis.setTimeout?.(() => {
            session.qePredictiveAcceptWriteTimer = null;
            try {
                const map = session.qePredictiveAcceptStats || new Map();
                const obj = Object.fromEntries(Array.from(map.entries()));
                deps.preferences.storageSet(QE_PREDICT_ACCEPT_STORAGE_KEY, JSON.stringify(obj));
            } catch { }
        }, 250);
    }

    /**
     * Zwiększa licznik akceptacji dla zaakceptowanej sugestii.
     *
     * @param {unknown} suggestion
     */
    function qeIncrementPredictiveAcceptStat(suggestion) {
        const s = String(suggestion ?? '').trim();
        if (!s) return;
        if (!session.qePredictiveAcceptStats) session.qePredictiveAcceptStats = qeLoadPredictiveAcceptStats();
        const key = qePredictiveFuzzyNormalizeText(s);
        if (!key) return;
        const next = qeGetPredictiveAcceptCount(key) + 1;
        session.qePredictiveAcceptStats.set(key, next);
        qeSchedulePredictiveAcceptStatsWrite();
    }

    /**
     * Dodaje wartość do mapy predykcji w postaci:
     * fuzzyKey -> { value, count }
     *
     * @param {Map<string, { value: string, count: number }>} map
     * @param {unknown} rawValue
     */
    function qeAddPredictiveValue(map, rawValue) {
        const value = String(rawValue || '').replace(/\s+/g, ' ').trim();
        if (!value) return;
        const key = qePredictiveFuzzyNormalizeText(value);
        if (!key) return;
        const prev = map.get(key);
        if (!prev) map.set(key, { value, count: 1 });
        else prev.count += 1;
    }

    /**
     * Dodaje wartość oraz jej warianty sufiksowe (od kolejnych tokenów).
     * Zachowuje ten sam wzorzec tokenizacji co poprzednia implementacja orchestratora.
     *
     * @param {Map<string, { value: string, count: number }>} map
     * @param {unknown} rawValue
     */
    function qeAddPredictiveValueWithVariants(map, rawValue) {
        const value = String(rawValue || '').replace(/\s+/g, ' ').trim();
        if (!value) return;
        qeAddPredictiveValue(map, value);

        const tokenRe = /[^\s,.;:/\\\-–—()]+/g;
        const matches = Array.from(value.matchAll(tokenRe));
        if (matches.length <= 1) return;

        let added = 0;
        for (let i = 1; i < matches.length && added < QE_PREDICT_MAX_VARIANTS; i++) {
            const idx = matches[i]?.index;
            if (typeof idx !== 'number' || idx < 0) continue;
            const phrase = value.slice(idx).trimStart();
            if (phrase.length < QE_PREDICT_MIN_CHARS) continue;
            qeAddPredictiveValue(map, phrase);
            added += 1;
        }
    }

    /**
     * Buduje payload predykcyjny dla pojedynczego pliku na podstawie `tableModel`.
     * Używane do aktualizacji inkrementalnej indeksu Trie po imporcie lub podmianie pliku.
     *
     * @param {string} fileName
     * @returns {{ importedAt: number, byType: { address: Map<string, { value: string, count: number }>, facility: Map<string, { value: string, count: number }> } } | null}
     */
    function qeBuildPredictiveSourcePayloadFromTableModel(tableModel, fileName) {
        const safe = String(fileName || '').trim();
        if (!safe) return null;
        if (!tableModel || !Array.isArray(tableModel.rows) || !tableModel.headerMap) return null;

        const address = new Map();
        const facility = new Map();

        const isComplete = Boolean(tableModel.isCompleteStructure);
        const h = tableModel.headerMap;
        for (const row of tableModel.rows) {
            if (!isComplete || !row || !Array.isArray(row.cells)) continue;
            const addr = String(row.cells[h.ADRES] || '').trim();
            if (addr) qeAddPredictiveValueWithVariants(address, addr);

            const fac = String(row.cells[h.NAZWA_PLACOWKI] || '').trim();
            if (fac) qeAddPredictiveValueWithVariants(facility, fac);
        }

        return { importedAt: Date.now(), byType: { address, facility } };
    }

    /**
     * Planista przebudowy indeksu podpowiedzi, aby nie wykonywać kosztownej pracy wielokrotnie podczas importu.
     */
    function schedulePredictiveIndexRebuild({ reason } = {}) {
        deps.search.ensureSearchApplication().schedulePredictiveIndexRebuild({ reason: reason || 'unknown' });
    }

    return { qeGetPredictiveAcceptCount, qeIncrementPredictiveAcceptStat, qeBuildPredictiveSourcePayloadFromTableModel, schedulePredictiveIndexRebuild };
}
