/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { renderEmptyStart } from '../ui/results/results-dom.js';
import { normalizeRouteCodeForLookup } from '../core/data-store.js';
import { docsListFiles } from '../storage/docs-db.js';
import { getRouteCategoriesFromFileName } from '../core/formatters/route-categories.js';
import { fuzzyNormalizeText } from '../core/utils.js';
/** @import { createDirectoryBindings } from './directory.js' */

/**
 * @param {object} deps
 * @param {any} deps.fullFileData
 * @param {any} deps.routeMetaByKey
 * @param {any} deps.routeName
 * @param {any} deps.extractRouteCodeFromFileName
 * @param {any} deps.formatRouteNameForResults
 * @param {any} deps.session
 * @param {ReturnType<typeof getAppDomRefs>} deps.dom
 * @param {ReturnType<typeof createDirectoryBindings>} deps.directory
 */
export function createRoutesBindings(deps) {
    const { fullFileData, routeMetaByKey, routeName, extractRouteCodeFromFileName, formatRouteNameForResults, session, dom } = deps;

    const DRIVER_CONTACTS_SOURCE_KIND = 'driver_contacts';

    const DRIVER_REGISTRATIONS_SOURCE_KIND = 'driver_registrations';

    function resolveRouteKey(reference) {
        if (Object.hasOwn(fullFileData, reference)) return reference;
        const matches = [...routeMetaByKey].filter(([key, route]) =>
            route.name === reference && Object.hasOwn(fullFileData, key));
        return matches.length === 1 ? matches[0][0] : '';
    }

    /**
     * Normalizuje nazwę folderu z Google Drive do postaci porównywalnej.
     *
     * @param {unknown} value
     * @returns {string}
     */
    function normalizeTopLevelRouteFolderName(value) {
        return fuzzyNormalizeText(String(value ?? ''))
            .replace(/[()]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .toUpperCase();
    }

    /**
     * Mapuje nazwę folderu pierwszego poziomu pod `ROUTES_FOLDER_ID` na kategorię trasy.
     *
     * @param {unknown} folderName
     * @returns {'STANDARD'|'WIECZOREK'|'SOBOTA'|'NIEDZIELA'|''}
     */
    function mapTopLevelRouteFolderToCategory(folderName) {
        const norm = normalizeTopLevelRouteFolderName(folderName);
        if (!norm) return '';

        if (norm === 'WIECZORKI') return 'WIECZOREK';
        if (norm === 'SOBOTY') return 'SOBOTA';
        if (norm === 'NIEDZIELE') return 'NIEDZIELA';

        if (norm === 'BALTIC MEDICA' || norm === 'DOSTAWY' || norm === 'DZIKA' || norm === 'WILANOW' || norm === 'WOLOMIN') {
            return 'STANDARD';
        }

        if (norm.includes('DOSTAWY') || norm.includes('DZIKA')) return 'STANDARD';
        return '';
    }

    /**
     * Odczytuje kategorię trasy z rekordu IndexedDB.
     * Priorytet:
     * 1. jawnie zapisane `routeCategory`,
     * 2. mapowanie z `topLevelFolderName`,
     * 3. fallback po nazwie pliku dla rekordów historycznych bez metadanych folderu.
     *
     * @param {{ name?: string, routeCategory?: string, topLevelFolderName?: string } | null | undefined} record
     * @returns {'STANDARD'|'WIECZOREK'|'SOBOTA'|'NIEDZIELA'|''}
     */
    function resolveStoredRouteCategory(record) {
        const rawCategory = String(record?.routeCategory ?? '').trim().toUpperCase();
        if (rawCategory === 'STANDARD' || rawCategory === 'WIECZOREK' || rawCategory === 'SOBOTA' || rawCategory === 'NIEDZIELA') {
            return rawCategory;
        }

        const folderCategory = mapTopLevelRouteFolderToCategory(record?.topLevelFolderName);
        if (folderCategory) return folderCategory;

        const legacy = getRouteCategoriesFromFileName(String(record?.name ?? ''));
        const category = String(Array.isArray(legacy) && legacy.length > 0 ? legacy[0] : '').trim().toUpperCase();
        if (category === 'WIECZOREK' || category === 'SOBOTA' || category === 'NIEDZIELA') return category;
        return category === 'STANDARD' ? 'STANDARD' : '';
    }

    /**
     * Aktualizuje pamięciowy indeks metadanych tras na podstawie rekordów z bazy.
     *
     * @param {Array<{ name?: string, routeCategory?: string, topLevelFolderName?: string }>} routeRecords
     */
    function refreshRouteMetaIndex(routeRecords) {
        routeMetaByKey.clear();
        const list = Array.isArray(routeRecords) ? routeRecords : [];
        for (const record of list) {
            const fileName = String(record?.name ?? '').trim();
            if (!fileName) continue;
            const category = resolveStoredRouteCategory(record);
            routeMetaByKey.set(record.key, {
                name: fileName,
                category,
                topLevelFolderName: String(record?.topLevelFolderName ?? '').trim()
            });
        }
    }

    /**
     * Zwraca kategorie trasy dla pliku, preferując metadane zapisane z Google Drive.
     *
     * @param {string} fileName
     * @returns {string[]}
     */
    function getRouteCategoriesForFile(fileName) {
        const safe = String(fileName ?? '').trim();
        if (!safe) return ['STANDARD'];
        const stored = routeMetaByKey.get(safe);
        const category = String(stored?.category ?? '').trim().toUpperCase();
        if (category === 'STANDARD' || category === 'WIECZOREK' || category === 'SOBOTA' || category === 'NIEDZIELA') {
            return [category];
        }
        const fallback = getRouteCategoriesFromFileName(routeName(safe));
        return Array.isArray(fallback) && fallback.length > 0 ? fallback : ['STANDARD'];
    }

    /**
     * Pobiera rekordy plików tras z bazy, razem z metadanymi kategorii pochodzącymi z Google Drive.
     * Funkcja nie modyfikuje bezpośrednio `statusIndicator`, aby uniknąć niepotrzebnego pozostawiania
     * stanu "Sprawdzanie plików..." po zakończeniu renderowania widoków.
     *
     * @returns {Promise<Array<{ name: string, size: number, updatedAt: number, driveModifiedAt: (number|null), routeCategory?: string, topLevelFolderName?: string }>>}
     */
    async function getRouteFileRecords() {
        return selectRouteRecords(await docsListFiles());
    }

    /** Filtruje ten sam zestaw metadanych, z którego widok pobiera miesiące grafiku. */
    function selectRouteRecords(files) {
        const routeRecords = Array.isArray(files)
            ? files.filter(f => {
                const name = String(f?.name ?? '').trim();
                const lower = name.toLowerCase();
                const isSpreadsheet = lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv');
                const sourceKind = String(f?.sourceKind ?? '').trim();
                const isDriverContacts = sourceKind === DRIVER_CONTACTS_SOURCE_KIND;
                const isDriverRegistrations = sourceKind === DRIVER_REGISTRATIONS_SOURCE_KIND;
                return Boolean(name) && isSpreadsheet && (sourceKind === 'route' ||
                    (!sourceKind && !deps.directory.isScheduleFileName(name))) && !isDriverContacts && !isDriverRegistrations;
            })
            : [];
        routeRecords.sort((a, b) => a.name.localeCompare(b.name, 'pl', { sensitivity: 'base' }) || a.key.localeCompare(b.key));
        return routeRecords;
    }

    /**
     * Buduje katalog tras na potrzeby parsowania grafiku.
     * Kluczem jest znormalizowany kod trasy, a wartością kanoniczny kod i kategoria
     * wyliczona z folderu pierwszego poziomu w Google Drive.
     *
     * @returns {Promise<Map<string, { code: string, category: 'STANDARD'|'WIECZOREK'|'SOBOTA'|'NIEDZIELA' }>>}
     */
    async function buildRouteCatalogForSchedule() {
        const routeRecords = await getRouteFileRecords();
        refreshRouteMetaIndex(routeRecords);

        const catalog = new Map();
        for (const record of routeRecords) {
            const fileName = String(record?.name ?? '').trim();
            if (!fileName) continue;

            const code = normalizeRouteCodeForLookup(extractRouteCodeFromFileName(fileName));
            if (!code) continue;

            const category = resolveStoredRouteCategory(record);
            if (!category) continue;

            catalog.set(code, Object.freeze({ code, category }));
        }
        return catalog;
    }

    async function renderRoutesView() {
        const routeRecords = await getRouteFileRecords();
        refreshRouteMetaIndex(routeRecords);
        const files = Array.isArray(routeRecords) ? routeRecords : [];

        const standard = [];
        const evening = [];
        const weekend = [];

        /**
         * Buduje etykietę kafelka trasy bez prefiksu "TRASA", aby oszczędzić miejsce w UI.
         *
         * W praktyce:
         * - preferuje kod trasy wyciągnięty z nazwy pliku (np. "1", "A", "S-12"),
         * - w razie braku kodu, fallback do formatowania używanego w wynikach wyszukiwania.
         *
         * @param {string} fileName
         * @returns {string}
         */
        const buildRouteTileLabel = (fileName) => {
            const code = String(extractRouteCodeFromFileName(fileName) || '').trim();
            if (code) return code;
            const fallback = String(formatRouteNameForResults(fileName) || '').trim();
            return fallback.replace(/^\s*trasa\s+/i, '').trim();
        };

        /**
         * Dobiera wariant wizualny kafelka trasy na podstawie kategorii i/lub prefiksu kodu.
         * Kolory odpowiadają chipom z widoku grafiku.
         *
         * @param {string[]} categories
         * @param {string} label
         * @returns {string}
         */
        const resolveRouteTileVariant = (categories, label) => {
            const cats = Array.isArray(categories) ? categories.map(c => String(c || '').trim().toUpperCase()).filter(Boolean) : [];
            if (cats.includes('WIECZOREK')) return 'WIECZOREK';
            const code = String(label || '').trim().toUpperCase();
            if (code.startsWith('S-') || cats.includes('SOBOTA')) return 'SOBOTA';
            if (code.startsWith('N-') || cats.includes('NIEDZIELA')) return 'NIEDZIELA';
            return 'STANDARD';
        };

        for (const record of files) {
            const name = record.key;
            const cats = getRouteCategoriesForFile(name);
            const categories = Array.isArray(cats) ? cats.map(c => String(c || '').trim().toUpperCase()).filter(Boolean) : [];
            const label = buildRouteTileLabel(name);
            const model = { fileName: name, label, variant: resolveRouteTileVariant(categories, label) };

            if (categories.includes('WIECZOREK')) evening.push(model);
            else if (categories.includes('SOBOTA') || categories.includes('NIEDZIELA')) weekend.push(model);
            else standard.push(model);
        }

        /**
         * Sortowanie kafelków tras „0-9 i A-Z” (naturalne) z kontrolą pierwszeństwa:
         * - STANDARD: zaczyna od tras numerycznych (0-9...), potem alfabetycznych (A-Z...),
         * - WIECZOREK: zaczyna od tras alfabetycznych (A-Z...), potem numerycznych (0-9...),
         * - liczby są porównywane numerycznie (2 < 10),
         * - porównanie jest odporne na mieszane formaty (np. A-1, S-12).
         */
        const createRouteTilesComparator = ({ preferDigitsFirst }) => {
            const digitsFirst = Boolean(preferDigitsFirst);

            const extractCode = (label) => {
                const raw = String(label ?? '').trim();
                const m = raw.match(/^\s*trasa\s+(.+)\s*$/i);
                return String(m?.[1] ?? raw).trim();
            };

            const classify = (code) => {
                const c = String(code ?? '').trim();
                if (!c) return 2;
                const isDigitStart = /^\d/.test(c);
                const isAlphaStart = /^[A-Za-zĄĆĘŁŃÓŚŹŻ]/.test(c);
                if (isDigitStart) return digitsFirst ? 0 : 1;
                if (isAlphaStart) return digitsFirst ? 1 : 0;
                return 2;
            };

            const tokenize = (code) => {
                const c = String(code ?? '').toUpperCase();
                const parts = c.match(/[0-9]+|[A-ZĄĆĘŁŃÓŚŹŻ]+/g);
                return Array.isArray(parts) && parts.length > 0 ? parts : [c];
            };

            return (a, b) => {
                const codeA = extractCode(a?.label);
                const codeB = extractCode(b?.label);
                const groupA = classify(codeA);
                const groupB = classify(codeB);
                if (groupA !== groupB) return groupA - groupB;

                const toksA = tokenize(codeA);
                const toksB = tokenize(codeB);
                const max = Math.max(toksA.length, toksB.length);
                for (let i = 0; i < max; i++) {
                    const ta = toksA[i];
                    const tb = toksB[i];
                    if (ta === undefined) return -1;
                    if (tb === undefined) return 1;
                    if (ta === tb) continue;

                    const na = ta.match(/^\d+$/) ? Number(ta) : NaN;
                    const nb = tb.match(/^\d+$/) ? Number(tb) : NaN;
                    const isNumA = Number.isFinite(na);
                    const isNumB = Number.isFinite(nb);

                    if (isNumA && isNumB) {
                        if (na !== nb) return na - nb;
                        continue;
                    }
                    if (!isNumA && !isNumB) {
                        const r = String(ta).localeCompare(String(tb), 'pl', { sensitivity: 'base' });
                        if (r !== 0) return r;
                        continue;
                    }
                    return isNumA ? 1 : -1;
                }

                return 0;
            };
        };

        const standardCmp = createRouteTilesComparator({ preferDigitsFirst: true });
        const eveningCmp = createRouteTilesComparator({ preferDigitsFirst: false });
        const weekendBaseCmp = createRouteTilesComparator({ preferDigitsFirst: true });
        const weekendCmp = (a, b) => {
            const codeA = String(a?.label ?? '').trim().toUpperCase();
            const codeB = String(b?.label ?? '').trim().toUpperCase();
            const group = (code) => {
                if (code.startsWith('S-')) return 0;
                if (code.startsWith('N-')) return 2;
                return 1;
            };
            const ga = group(codeA);
            const gb = group(codeB);
            if (ga !== gb) return ga - gb;
            return weekendBaseCmp(a, b);
        };

        standard.sort(standardCmp);
        evening.sort(eveningCmp);
        weekend.sort(weekendCmp);

        const view = dom.routesStandardGrid?.closest('#routes-view');
        const isEmpty = !standard.length && !evening.length && !weekend.length;
        view?.querySelector('.empty-start')?.remove();
        view?.classList.toggle('is-empty', isEmpty);
        if (view && isEmpty) renderEmptyStart(view, 'Nie ma jeszcze tras', 'Trasy pojawią się po wczytaniu plików z Dysku Google.');

        session.dashboard.tiles(dom.routesStandardGrid, standard, 'Brak tras standardowych.');
        session.dashboard.tiles(dom.routesEveningGrid, evening, 'Brak tras wieczorowych.');
        session.dashboard.tiles(dom.routesWeekendGrid, weekend, 'Brak tras na soboty i święta.');
    }

    return { resolveRouteKey, mapTopLevelRouteFolderToCategory, resolveStoredRouteCategory, refreshRouteMetaIndex, getRouteCategoriesForFile, getRouteFileRecords, selectRouteRecords, buildRouteCatalogForSchedule, renderRoutesView };
}
