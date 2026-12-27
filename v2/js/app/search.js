import { searchVisit } from '../core/formatters/visit-address.js';
/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { logAction } from '../devtools/log-action.js';
import { profileSignal } from '../storage/profile.js';
import * as searchEngine from '../core/search-engine.js';
import { createSearchApplication } from './search-application.js';
import { isSearchQuery } from '../core/search-engine.js';
import { createSearchOrchestrator } from '../features/search/search-orchestrator.js';
import { SEARCH_RESULTS_SORT_MODE_ALPHANUM, SEARCH_RESULTS_SORT_MODE_TIME, sortSearchResultGroups } from '../features/search/search-results-sort.js';
import { createPredictiveGhostController } from '../ui/search/predictive-ghost.js';
import { fuzzyNormalizeText, debounce, normalizeText } from '../core/utils.js';
import { isEmptyCell, clearElement } from './display.js';
/** @import { createPredictiveBindings } from './predictive.js' */
/** @import { createPreferencesBindings } from './preferences.js' */
/** @import { createDiagnosticsBindings } from './diagnostics.js' */
/** @import { createRoutesBindings } from './routes.js' */
/** @import { createDirectoryBindings } from './directory.js' */
/** @import { createNavigationBindings } from './navigation.js' */
/** @import { createResultsBindings } from './results.js' */

/**
 * @param {object} deps
 * @param {any} deps.dataStore
 * @param {ReturnType<typeof getAppDomRefs>} deps.dom
 * @param {any} deps.session
 * @param {any} deps.SEARCH_RESULTS_SORT_MODE_STORAGE_KEY
 * @param {any} deps.currentResults
 * @param {any} deps.formatRouteNameForResults
 * @param {any} deps.allData
 * @param {any} deps.routeName
 * @param {any} deps.routeMetaByKey
 * @param {ReturnType<typeof createPredictiveBindings>} deps.predictive
 * @param {ReturnType<typeof createPreferencesBindings>} deps.preferences
 * @param {ReturnType<typeof createDiagnosticsBindings>} deps.diagnostics
 * @param {ReturnType<typeof createRoutesBindings>} deps.routes
 * @param {ReturnType<typeof createDirectoryBindings>} deps.directory
 * @param {ReturnType<typeof createNavigationBindings>} deps.navigation
 * @param {ReturnType<typeof createResultsBindings>} deps.results
 */
export function createSearchBindings(deps) {
    const { dataStore, dom, session, SEARCH_RESULTS_SORT_MODE_STORAGE_KEY, currentResults, formatRouteNameForResults, allData, routeName, routeMetaByKey } = deps;

    let predictiveGhostController = null;

    const lastRenderedSearch = dataStore.getLastRenderedSearch();

    function ensurePredictiveGhostController() {
        if (predictiveGhostController) return predictiveGhostController;
        predictiveGhostController = createPredictiveGhostController({
            searchInput: dom.searchInput,
            ghostOverlay: dom.ghostOverlay,
            ghostPrefix: dom.ghostPrefix,
            ghostSuffix: dom.ghostSuffix,
            ghostHint: dom.ghostHint,
            minChars: 2,
            maxNavigableItems: 5,
            isSearchEnabled: () => session.isSearchEnabled,
            fuzzyNormalizeText,
            getPredictiveSuggestions: (norm, opts) => ensureSearchApplication().getPredictiveSuggestions(norm, opts),
            onAcceptSuggestion: (_query, suggestion) => { try { deps.predictive.qeIncrementPredictiveAcceptStat(suggestion); } catch { } }
        });
        return predictiveGhostController;
    }

    /**
     * Konfiguruje przełącznik trybu sortowania wyników wyszukiwania.
     */
    function setupSearchResultsSortToggle() {
        if (!dom.searchSortToggle) return;

        const rawMode = String(deps.preferences.storageGet(SEARCH_RESULTS_SORT_MODE_STORAGE_KEY) || '').trim();
        if (rawMode === SEARCH_RESULTS_SORT_MODE_TIME || rawMode === SEARCH_RESULTS_SORT_MODE_ALPHANUM) {
            session.searchResultsSortMode = rawMode;
        } else {
            session.searchResultsSortMode = SEARCH_RESULTS_SORT_MODE_ALPHANUM;
        }

        const applyToggleState = () => {
            const isTime = session.searchResultsSortMode === SEARCH_RESULTS_SORT_MODE_TIME;
            // The checkbox means „sort by time”, so one label stays true in both states.
            dom.searchSortToggle.checked = isTime;
        };

        applyToggleState();

        dom.searchSortToggle.addEventListener('change', () => {
            session.searchResultsSortMode = dom.searchSortToggle.checked ? SEARCH_RESULTS_SORT_MODE_TIME : SEARCH_RESULTS_SORT_MODE_ALPHANUM;
            deps.preferences.storageSet(SEARCH_RESULTS_SORT_MODE_STORAGE_KEY, session.searchResultsSortMode);
            applyToggleState();

            const hasResults = Array.isArray(currentResults) && currentResults.length > 0;
            const activeQuery = String(dataStore.getLastQuery() || '').trim();
            if (hasResults && isSearchQuery(activeQuery)) {
                const sorted = sortSearchResultGroups(currentResults, { mode: session.searchResultsSortMode, now: new Date(), formatRouteNameForResults });
                dataStore.setCurrentResults(sorted);
                void renderResults(activeQuery).catch((err) => console.error(err));
            }

            deps.diagnostics.logClientEvent('search_sort_mode', { mode: session.searchResultsSortMode });
        });
    }

    /**
     * Konfiguruje listenery wyszukiwarki.
     */
    function setupSearchListeners() {
        const debouncedSearch = debounce((query) => performSearch(query), 65);
        const debouncedLogSearch = debounce((query) => deps.diagnostics.logClientEvent('search', { query }), 450);
        const debouncedPredictive = debounce((query, source) => ensurePredictiveGhostController().update(query, { source }), 150);
        session.debouncedSearchRef = debouncedSearch;
        session.debouncedLogSearchRef = debouncedLogSearch;
        session.debouncedPredictiveRef = debouncedPredictive;

        dom.searchInput.addEventListener('input', (e) => {
            if (!session.isSearchEnabled) return showTypedEarly();
            const query = e.target.value.trim();
            ensurePredictiveGhostController().follow(e.target.value);
            debouncedPredictive(query, 'input');
            handleSearchInput(query, debouncedSearch, debouncedLogSearch);
        });

        document.getElementById('search-clear')?.addEventListener('click', () => {
            dom.searchInput.value = '';
            dom.searchInput.dispatchEvent(new Event('input', { bubbles: true }));
            dom.searchInput.focus({ preventScroll: true });
        });

        // The field works before this module starts, so the query may already be there.
        showTypedEarly();

        dom.searchInput.addEventListener('keydown', (e) => ensurePredictiveGhostController().onKeydown(e));
        dom.searchInput.addEventListener('scroll', () => ensurePredictiveGhostController().onScroll(), { passive: true });
        dom.searchInput.addEventListener('blur', () => ensurePredictiveGhostController().onBlur(), { passive: true });
        dom.searchInput.addEventListener('compositionstart', () => ensurePredictiveGhostController().onCompositionStart(), { passive: true });
        dom.searchInput.addEventListener('compositionend', () => ensurePredictiveGhostController().onCompositionEnd(dom.searchInput.value), { passive: true });
    }

    /** Tekst wpisany przed końcem wczytywania nie przepada: mówi o tym wiersz statusu. */
    function showTypedEarly() {
        if (session.loadingProgressDone) return;
        dom.statusIndicator.textContent = dom.searchInput.value.trim() ? 'Wczytuję trasy, wyniki pokażą się same.' : 'Ładowanie...';
    }

    /**
     * Po wczytaniu tras szuka tego, co zostało wpisane wcześniej. Bez tego ekran był pusty aż do kolejnej litery.
     *
     * @param {string} typed
     */
    function searchTypedEarly(typed) {
        if (!typed.trim() || deps.navigation.getCurrentViewKey() !== 'search') return;
        // Without data the start screen explains what to do, and it shows only with an empty field.
        dom.searchInput.value = session.isSearchEnabled ? typed : '';
        if (session.isSearchEnabled) dom.searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        else if (!session.loadingFailed) deps.navigation.refreshDashboard();
    }

    /**
     * Dodaje wiersze tabeli do globalnego zbioru allData.
     */
    function addTableRows(tableModel, fileName) {
        if (!tableModel || !Array.isArray(tableModel.rows)) return 0;
        // Drive replaces a document only after removing its old rows.
        // Deduplicate within this document without scanning every other route.
        if (dataStore.hasLoadedFile(fileName)) return 0;
        const existingKeys = new Set();
        const normalizedRows = [];
        for (const row of tableModel.rows) {
            const key = row.originalRowIndex;
            if (existingKeys.has(key)) continue;
            const normalizedRow = createNormalizedRow(row, tableModel, fileName);
            if (normalizedRow) {
                existingKeys.add(key);
                normalizedRows.push(normalizedRow);
            }
        }
        dataStore.addRows(normalizedRows);
        return normalizedRows.length;
    }

    /**
     * Tworzy znormalizowany obiekt wiersza do wyszukiwania.
     */
    function createNormalizedRow(row, tableModel, fileName) {
        const displayText = getRowDisplayText(row, tableModel);
        if (!displayText.trim()) return null;
        const visit = searchVisit(row.cells, tableModel.headerMap);
        const searchableText = `${displayText} ${routeName(fileName)} ${row.cells.join(' ')}`;
        return {
            fileName: fileName,
            rowIndex: row.originalRowIndex,
            sourceRowIndex: row.sourceRowIndex,
            sheetName: row.sheetName,
            visit,
            addressKey: searchEngine.addressKey(visit.address),
            displayText: displayText,
            searchable: normalizeText(searchableText),
            searchableFuzzy: fuzzyNormalizeText(searchableText),
            isComplete: tableModel.isCompleteStructure,
            headerMap: tableModel.headerMap,
            cells: row.cells
        };
    }

    /**
     * Pobiera tekst reprezentujący wiersz do wyświetlenia.
     */
    function getRowDisplayText(row, tableModel) {
        if (tableModel.isCompleteStructure) {
            const h = tableModel.headerMap;
            const time = row.cells[h.GODZ] || '-';
            const address = row.cells[h.ADRES] || '';
            const facility = row.cells[h.NAZWA_PLACOWKI] || '';
            return `${time} | ${address} | ${facility}`;
        }
        return row.cells.filter(c => !isEmptyCell(c)).join(' | ');
    }

    /**
     * Wykonuje proces wyszukiwania.
     */
    async function performSearch(query) {
        const trimmed = String(query || '').trim();
        if (isSearchQuery(trimmed)) {
            const renderedMatchesQuery = String(lastRenderedSearch?.query || '').trim() === trimmed;
            const renderedMatchesData = Number(lastRenderedSearch?.dataRevision) === dataStore.getRevision();
            const lastMatchesQuery = String(dataStore.getLastQuery() || '').trim() === trimmed;
            const hasRenderedDom = Boolean(dom.resultsList && dom.resultsList.childElementCount > 0);
            if (renderedMatchesQuery && renderedMatchesData && lastMatchesQuery && currentResults.length > 0 && hasRenderedDom) {
                if (dom.statusIndicator) dom.statusIndicator.textContent = 'Dane gotowe.';
                return;
            }
        }
        await ensureSearchApplication().search(trimmed);
    }

    let indexLifetime = new AbortController();
    function ensureSearchApplication() {
        if (session.searchApplication) return session.searchApplication;
        const signal = AbortSignal.any([profileSignal(), indexLifetime.signal]);
        session.searchApplication = createSearchApplication({
            signal,
            createOrchestrator: () => {
                if (session.searchOrchestrator) return session.searchOrchestrator;
                session.searchOrchestrator = createSearchOrchestrator({
                    signal,
                    getAllData: () => allData,
                    searchEngine: searchEngine,
                    searchCache: session.searchCache,
                    predictiveSuggestionsCache: session.predictiveSuggestionsCache,
                    getRouteCategoriesFromFileName: deps.routes.getRouteCategoriesForFile,
                    getRouteName: routeName,
                    formatRouteNameForResults,
                    normalizeText,
                    fuzzyNormalizeText,
                    predictiveIndexMode: 'trie',
                    getPredictiveAcceptCount: (fuzzyKey) => deps.predictive.qeGetPredictiveAcceptCount(fuzzyKey),
                    logAction
                });
                return session.searchOrchestrator;
            },
            setStatusText: (text) => {
                const status = dom.statusIndicator;
                if (status) status.textContent = !dom.searchInput.value.trim() && text === 'Dane gotowe.'
                    ? status.dataset.homeStatus || text : String(text ?? '');
            },
            setStatusHint: (isHint) => {
                if (!dom.statusIndicator) return;
                dom.statusIndicator.classList.toggle('status--hint', Boolean(isHint));
            },
            setLastQuery: (q) => { dataStore.setLastQuery(q); },
            setMatchedResults: (results) => {
                session.searchSuggestion = String(results?.suggestion || '');
                session.searchMissing = String(results?.missing || '');
                dataStore.setMatchedResults(results);
            },
            setCurrentResults: (results) => {
                const list = Array.isArray(results) ? results : [];
                const sorted = sortSearchResultGroups(list, { mode: session.searchResultsSortMode, now: new Date(), formatRouteNameForResults });
                dataStore.setCurrentResults(sorted);
            },
            renderResults: async (q) => { await renderResults(String(q || ''), { signal }); },
            handleShortQuery: handleSearchShortQuery,
            handleNoResults: handleNoSearchResults,
            handleError: handleSearchError,
            logAction
        });
        return session.searchApplication;
    }

    /**
     * Sprawdza, czy wiersz pasuje do reguł "laboratorium".
     */
    function rowMatchesKeyLab(text) {
        return searchEngine.rowMatchesKeyLab(text, session.compiledKeyLabTokenSets);
    }

    /**
     * Kompiluje zestawy tokenów dla laboratoriów.
     */
    function compileKeyLabTokenSets() {
        const compiled = searchEngine.compileKeyLabTokenSets(searchEngine.KEY_LAB_TOKEN_SETS);
        session.compiledKeyLabTokenSets = compiled;
        if (session.appState?.search) session.appState.search.compiledKeyLabTokenSets = compiled;
    }

    /**
     * Usuwa dane powiązane z konkretnym plikiem.
     */
    function removeFileData(fileName) {
        const safe = String(fileName || '');
        if (!safe) return;
        clearResults({ preserveQuery: true });
        dataStore.removeDataForFile(safe);
        session.searchCache?.clear();
        routeMetaByKey.delete(safe);
        session.loadErrors = session.loadErrors.filter(e => e?.fileName !== safe);
        try { ensureSearchApplication().removePredictiveSource(safe); } catch { }
    }

    /**
     * Resetuje kluczowe dane aplikacji.
     */
    function resetAppData() {
        session.searchCache?.clear();
        indexLifetime.abort();
        session.debouncedSearchRef?.cancel?.();
        session.debouncedLogSearchRef?.cancel?.();
        indexLifetime = new AbortController();
        session.searchApplication = session.searchOrchestrator = null;
        session.predictiveSuggestionsCache.clear();
        clearResults();
        dataStore.resetDataRuntimeState();
        session.loadErrors = [];
        try { deps.directory.ensureDriverContactsService().clearCache(); } catch { }

    }

    /**
     * Renderuje listę wyników wyszukiwania.
     */
    async function renderResults(query, { signal = profileSignal() } = {}) {
        // Avoid queuing a delayed DOM clear behind a newer keystroke.
        if (signal.aborted) return;

        if (currentResults.length === 0) {
            handleNoResultsToRender();
            deps.results.requestResultsScrollRestore({ reason: 'render_results_empty' });
            return;
        }
        deps.results.renderResultCards(query, { highlight: searchEngine.cleanQuery(session.searchSuggestion || query) });
        appendSuggestion();
        appendMissingNumber(query);
        dataStore.setLastRenderedSearch(query, dataStore.getRevision());
        window.requestAnimationFrame(() => {
            if (signal.aborted) return;
            deps.results.requestResultsScrollRestore({ reason: 'render_results' });
        });
    }

    /**
     * Włącza lub wyłącza wyszukiwarkę.
     * Gdy wyszukiwarka zostaje wyłączona, czyści stan predykcyjnych podpowiedzi ghost.
     */
    function setSearchEnabled(enabled) {
        session.isSearchEnabled = enabled;
        // Blocking the field during the start would close the keyboard in the middle of a word.
        const blocked = !enabled && session.loadingProgressDone;
        dom.searchInput.disabled = blocked;
        dom.searchInput.setAttribute('aria-disabled', String(blocked));
        if (!enabled) {
            if (session.debouncedPredictiveRef?.cancel) session.debouncedPredictiveRef.cancel();
            try { ensurePredictiveGhostController().reset(); } catch { }
        }
    }

    /**
     * Czyści wyniki wyszukiwania oraz resetuje nakładkę podpowiedzi ghost.
     */
    function clearResults({ preserveQuery = false } = {}) {
        session.searchApplication?.cancelSearch();
        if (session.debouncedPredictiveRef?.cancel) session.debouncedPredictiveRef.cancel();
        if (!preserveQuery) {
            dataStore.clearLastQuery();
            deps.results.resetResultCards();
        }
        dataStore.clearMatchedResults();
        dataStore.clearCurrentResults();
        dataStore.resetLastRenderedSearch();
        session.searchSuggestion = session.searchMissing = '';
        clearElement(dom.resultsList);
        dom.resultsInfo.textContent = '';
        deps.results.clearActiveResultRow();
        deps.results.cancelResultsScrollRestore();
        session.pendingResultsScrollRestore = null;
        try { ensurePredictiveGhostController().reset(); } catch { }
    }

    /**
     * Obsługuje brak wyników wyszukiwania.
     */
    function handleNoSearchResults() {
        const suggestion = session.searchSuggestion, missing = session.searchMissing;
        clearResults({ preserveQuery: true });
        // Nobody and nothing on the routes matches, but the query may name a driver from the schedule.
        if (deps.results.renderResultCards(String(dataStore.getLastQuery() || ''))) {
            dom.statusIndicator.textContent = 'Dane gotowe.';
            return;
        }
        dom.resultsInfo.textContent = 'Brak wyników.'; dom.statusIndicator.textContent = 'Dane gotowe.';
        session.searchSuggestion = suggestion;
        session.searchMissing = missing;
        if (missing) return appendMissingNumber(String(dataStore.getLastQuery() || ''));
        const note = document.createElement('p');
        note.className = 'empty-note';
        note.textContent = 'Wpisz numer trasy, ulicę, placówkę albo nazwisko kierowcy.';
        if (session.loadErrors.length) {
            const names = [...new Set(session.loadErrors.map(error => formatRouteNameForResults(error.fileName)))];
            note.textContent = 'Nie wczytano: ' + names.slice(0, 3).join(', ') + (names.length > 3 ? ' i ' + (names.length - 3) + ' więcej' : '')
                + '. Szukane miejsce może być właśnie tam. Odśwież aplikację albo zsynchronizuj ją z Dyskiem.';
        }
        dom.resultsList.append(note);
        appendSuggestion();
    }

    /**
     * Pokazuje „Czy chodziło o: …?”, gdy zapytanie ma tylko trafienia z literówką albo żadnych.
     * Kliknięcie podstawia propozycję do pola i wyszukuje ją.
     */
    function appendSuggestion() {
        const suggestion = String(session.searchSuggestion || '');
        if (!suggestion || !dom.resultsList) return;
        const box = document.createElement('p');
        box.className = 'search-suggestion';
        box.append('Czy chodziło o: ', createQueryButton(suggestion, suggestion), '?');
        dom.resultsList.prepend(box);
    }

    /** Przycisk, który podstawia zapytanie do pola i wyszukuje je. */
    function createQueryButton(text, query) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'search-suggestion-button';
        button.textContent = text;
        button.addEventListener('click', () => {
            dom.searchInput.value = query;
            dom.searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        });
        return button;
    }

    /** Mówi wprost, że wpisanego numeru nie ma w trasach, i daje wyszukanie bez numeru. */
    function appendMissingNumber(query) {
        const words = String(session.searchMissing || '');
        if (!words || !dom.resultsList) return;
        const box = document.createElement('p');
        box.className = 'search-suggestion search-missing';
        const text = document.createElement('strong');
        text.textContent = 'W trasach nie ma „' + searchEngine.cleanQuery(query) + '”.';
        box.append(text, dom.resultsList.childElementCount ? ' Poniżej podobne numery. ' : ' ', createQueryButton('Pokaż wszystko dla „' + words + '”', words));
        dom.resultsList.prepend(box);
    }

    /**
     * Obsługuje brak wyników do wyrenderowania.
     */
    function handleNoResultsToRender() {
        dom.resultsInfo.textContent = 'Brak wyników.';
    }

    /**
     * Obsługuje błąd wyszukiwania.
     */
    function handleSearchError(err) {
        console.error('Search error:', err); logAction('search_error', { message: err.message }, 'ERROR');
        dom.statusIndicator.textContent = 'Błąd wyszukiwania.'; dom.resultsInfo.textContent = 'Wystąpił błąd podczas przeszukiwania danych.';
    }

    /**
     * Obsługuje wejście wyszukiwania.
     */
    function handleSearchInput(query, debouncedSearch, debouncedLogSearch) {
        const isSearchActive = isSearchQuery(query);
        if (isSearchActive) {
            deps.navigation.ensureNavigationService().setSearchState({ active: true, query });
            debouncedSearch(query); debouncedLogSearch(query);
        } else {
            debouncedSearch.cancel(); debouncedLogSearch.cancel();
            deps.navigation.ensureNavigationService().setSearchState({ active: false, query: '' });
            if (query.length > 0) { dom.statusIndicator.textContent = 'Wpisz minimum 3 znaki, aby wyszukać...'; dom.statusIndicator.classList.add('status--hint'); }
            else { dom.statusIndicator.textContent = dom.statusIndicator.dataset.homeStatus || 'Dane gotowe.'; dom.statusIndicator.classList.remove('status--hint'); }
            clearResults();
        }
    }

    /**
     * Obsługuje zbyt krótkie zapytanie wyszukiwania.
     */
    function handleSearchShortQuery() {
        dom.statusIndicator.textContent = 'Wpisz minimum 3 znaki, aby wyszukać...';
        dom.statusIndicator.classList.add('status--hint'); clearResults();
    }

    /** Po wczytaniu tras przygotowuje dane kart, żeby pierwsze zapytanie na nie nie czekało. */
    function prepareResults() {
        deps.results.prepareResults().catch(err => logAction('search', { phase: 'prepare_results', message: err?.message }, 'WARN'));
    }

    return { searchTypedEarly, prepareResults, ensurePredictiveGhostController, setupSearchResultsSortToggle, setupSearchListeners, addTableRows, performSearch, ensureSearchApplication, rowMatchesKeyLab, compileKeyLabTokenSets, removeFileData, resetAppData, setSearchEnabled, clearResults };
}
