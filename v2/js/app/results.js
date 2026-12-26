/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { createResultsCategoryController, createResultsRenderer } from '../ui/ui-components.js';
import { highlightText } from '../core/formatters/highlight.js';
import { toTitleCase } from '../core/formatters/title-case.js';
import { ROUTE_CATEGORIES_ORDER, ROUTE_CATEGORY_STORAGE_PREFIX } from '../config/constants.js';
import { debounce, escapeHtml } from '../core/utils.js';
import { profileSignal } from '../storage/profile.js';
import { setElementHtml, isEmptyCell } from './display.js';
import { buildAddressIndex, executeSearch, findDrivers, getLabLabel, groupSearchResults } from '../core/search-engine.js';
import { labAddresses } from '../core/formatters/visit-address.js';
import { navigation as mapsLink, normalize as normalizeAddress } from '../features/maps/route-model.js';
import { createResultCards, describeRouteData, warmSearchTexts } from '../features/search/search-results-sort.js';
import { buildDriverRegistrationDisplayModel, buildTodayIsoDate, normalizeDriverDisplayName } from './driver-model.js';
/** @import { createPreferencesBindings } from './preferences.js' */
/** @import { createNavigationBindings } from './navigation.js' */
/** @import { createRoutesBindings } from './routes.js' */
/** @import { createDirectoryBindings } from './directory.js' */
/** @import { createDriverGridBindings } from './driver-grid.js' */
/** @import { createSearchBindings } from './search.js' */
/** @import { createPreviewBindings } from './preview.js' */
/** @import { createPeopleBindings } from './people.js' */

// Cards drawn at once; „Pokaż kolejne” adds the next ones.
const CARDS_PER_PAGE = 20;
const MAX_DRIVER_CARDS = 5;

/**
 * @param {object} deps
 * @param {any} deps.dataStore
 * @param {ReturnType<typeof getAppDomRefs>} deps.dom
 * @param {any} deps.session
 * @param {any} deps.fullFileData
 * @param {any} deps.routeName
 * @param {any} deps.formatRouteNameForResults
 * @param {any} deps.extractRouteCodeFromFileName
 * @param {any} deps.currentResults
 * @param {ReturnType<typeof createPreferencesBindings>} deps.preferences
 * @param {ReturnType<typeof createNavigationBindings>} deps.navigation
 * @param {ReturnType<typeof createRoutesBindings>} deps.routes
 * @param {ReturnType<typeof createDirectoryBindings>} deps.directory
 * @param {ReturnType<typeof createDriverGridBindings>} deps.driverGrid
 * @param {ReturnType<typeof createSearchBindings>} deps.search
 * @param {ReturnType<typeof createPreviewBindings>} deps.preview
 * @param {ReturnType<typeof createPeopleBindings>} deps.people
 */
export function createResultsBindings(deps) {
    const { dataStore, dom, session, fullFileData, routeName, formatRouteNameForResults, extractRouteCodeFromFileName, currentResults } = deps;

    let resultsCategoryController = null;

    let resultsRenderer = null;

    let pendingResultsScrollRestoreRunner = null;

    let resultsListLayoutObservers = { resize: null, mutation: null };

    /**
     * Konfiguruje obserwatory listy wyników, aby:
     * - utrzymać poprawne wysokości sekcji kategorii (po renderze i mutacjach DOM),
     * - umożliwić deterministyczne przywrócenie scrolla po powrocie z podglądu.
     */
    function setupResultsListLayoutObservers() {
        if (!dom.resultsList) return;

        const debouncedUpdate = debounce(() => {
            syncRouteCategorySectionHeights();
            requestResultsScrollRestore({ reason: 'results_list_layout' });
        }, 120);

        if (resultsListLayoutObservers.mutation) {
            try { resultsListLayoutObservers.mutation.disconnect(); } catch { }
            resultsListLayoutObservers.mutation = null;
        }
        if (resultsListLayoutObservers.resize) {
            try { resultsListLayoutObservers.resize.disconnect(); } catch { }
            resultsListLayoutObservers.resize = null;
        }

        resultsListLayoutObservers.mutation = new MutationObserver(() => debouncedUpdate());
        resultsListLayoutObservers.mutation.observe(dom.resultsList, { childList: true, subtree: true, attributes: true });

        if (typeof ResizeObserver === 'function') {
            resultsListLayoutObservers.resize = new ResizeObserver(() => debouncedUpdate());
            resultsListLayoutObservers.resize.observe(dom.resultsList);
        }

        debouncedUpdate();
    }

    function cssEscapeAttrValue(value) {
        const v = String(value ?? '');
        if (typeof CSS !== 'undefined' && CSS && typeof CSS.escape === 'function') return CSS.escape(v);
        return v.replace(/["\\\]]/g, '\\$&');
    }

    function findResultRowElement(fileName, rowIndex, cardKey = '') {
        if (!dom.resultsList) return null;
        const safeName = String(fileName ?? '');
        const idx = Number(rowIndex);
        if (!safeName || !Number.isFinite(idx)) return null;
        const scope = cardKey ? findTripCard(cardKey) : dom.resultsList;
        const selector = `.result-row[data-file-name="${cssEscapeAttrValue(safeName)}"][data-row-index="${String(idx)}"]`;
        try { return scope?.querySelector(selector) ?? null; } catch { return null; }
    }

    function findTripCard(cardKey) {
        return [...(dom.resultsList?.querySelectorAll('.trip-card') || [])].find(card => card.dataset.cardKey === cardKey) ?? null;
    }

    function clearActiveResultRow() {
        if (!dom.resultsList) return;
        const active = dom.resultsList.querySelectorAll('.result-row--active');
        for (const el of active) {
            try { el.classList.remove('result-row--active'); } catch { }
        }
    }

    function cancelResultsScrollRestore() {
        if (!pendingResultsScrollRestoreRunner) return;
        try { window.cancelAnimationFrame(pendingResultsScrollRestoreRunner.rafId); } catch { }
        pendingResultsScrollRestoreRunner = null;
    }

    function applyResultsScrollRestoreOnce() {
        if (!session.pendingResultsScrollRestore || !dom.resultsList) return true;

        const expectedQuery = String(session.pendingResultsScrollRestore.query || '').trim();
        const currentQuery = String(dataStore.getLastQuery() || '').trim();
        if (expectedQuery && currentQuery && expectedQuery !== currentQuery) {
            session.pendingResultsScrollRestore = null;
            return true;
        }

        const { cardKey } = session.pendingResultsScrollRestore;
        const row = findResultRowElement(session.pendingResultsScrollRestore.fileName, session.pendingResultsScrollRestore.rowIndex, cardKey);
        // A card stays the anchor: its row may be tapped through „Otwórz trasę” or not be listed any more.
        const rowEl = cardKey ? findTripCard(cardKey) : row;
        if (!rowEl) return false;

        const details = rowEl.closest('details');
        if (details) details.open = true;
        clearActiveResultRow();
        try { row?.classList.add('result-row--active'); } catch { }

        const rowRect = rowEl.getBoundingClientRect();
        const containerRect = dom.resultsList.getBoundingClientRect();
        const currentScrollTop = Number(dom.resultsList.scrollTop) || 0;
        const rowTopInContainer = (rowRect.top - containerRect.top) + currentScrollTop;
        const savedOffset = Number(session.pendingResultsScrollRestore.rowOffsetTop);
        const savedScrollTop = Number(session.pendingResultsScrollRestore.scrollTop);

        let desiredScrollTop = Number.isFinite(savedOffset)
            ? (rowTopInContainer - savedOffset)
            : (Number.isFinite(savedScrollTop) ? savedScrollTop : 0);

        const maxScrollTop = Math.max(0, dom.resultsList.scrollHeight - dom.resultsList.clientHeight);
        desiredScrollTop = Math.min(Math.max(0, desiredScrollTop), maxScrollTop);

        try { dom.resultsList.scrollTop = desiredScrollTop; } catch { }

        try {
            if (Number.isFinite(session.pendingResultsScrollRestore.viewportY)) {
                window.scrollBy({top:rowEl.getBoundingClientRect().top - session.pendingResultsScrollRestore.viewportY, behavior:'instant'});
            }
            const afterRowRect = rowEl.getBoundingClientRect();
            const afterContainerRect = dom.resultsList.getBoundingClientRect();
            const margin = 10;
            const isVisible = afterRowRect.top >= afterContainerRect.top + margin && afterRowRect.bottom <= afterContainerRect.bottom - margin;
            if (!cardKey && !isVisible && typeof rowEl.scrollIntoView === 'function') rowEl.scrollIntoView({ block: 'nearest' });
        } catch { }

        session.pendingResultsScrollRestore = null;
        return true;
    }

    /**
     * Próbuje przywrócić scroll listy wyników po powrocie z podglądu.
     * Mechanizm odpala się wielokrotnie w `requestAnimationFrame`, aby poczekać na render DOM po `popstate`.
     *
     * @param {{ reason?: string }} [opts]
     */
    function requestResultsScrollRestore(opts = {}) {
        if (!session.pendingResultsScrollRestore || !dom.resultsList) return;
        // Layout observers fire while the preview opens. Keep the position until the list is visible again.
        if (dom.searchView?.classList.contains('view-hidden')) return;
        if (pendingResultsScrollRestoreRunner) return;

        pendingResultsScrollRestoreRunner = {
            attempt: 0,
            maxAttempts: 24,
            rafId: 0,
            reason: String(opts?.reason || '')
        };
        const run = () => {
            if (!pendingResultsScrollRestoreRunner) return;
            const done = applyResultsScrollRestoreOnce();
            if (done) { pendingResultsScrollRestoreRunner = null; return; }
            pendingResultsScrollRestoreRunner.attempt += 1;
            if (pendingResultsScrollRestoreRunner.attempt >= pendingResultsScrollRestoreRunner.maxAttempts) {
                pendingResultsScrollRestoreRunner = null;
                session.pendingResultsScrollRestore = null;
                return;
            }
            pendingResultsScrollRestoreRunner.rafId = window.requestAnimationFrame(run);
        };

        pendingResultsScrollRestoreRunner.rafId = window.requestAnimationFrame(run);
    }

    /**
     * Zapamiętuje pozycję scrolla i kontekst klikniętego wyniku, żeby po Back/„Powrót” wrócić dokładnie
     * w to samo miejsce na liście.
     *
     * @param {Element|null} anchorEl
     * @param {{ fileName?: string, rowIndex?: number }} opts
     */
    function capturePendingResultsScrollRestore(anchorEl, { fileName, rowIndex } = {}) {
        if (!dom.resultsList) return;
        const safeName = String(fileName ?? '');
        const idx = Number(rowIndex);
        if (!safeName || !Number.isFinite(idx)) return;

        cancelResultsScrollRestore();

        const card = anchorEl?.closest?.('.trip-card');
        const position = card ?? anchorEl;
        const scrollTop = Number(dom.resultsList.scrollTop) || 0;
        let rowOffsetTop = 0;
        try {
            if (position && typeof position.getBoundingClientRect === 'function') {
                const rowRect = position.getBoundingClientRect();
                const containerRect = dom.resultsList.getBoundingClientRect();
                const off = rowRect.top - containerRect.top;
                if (Number.isFinite(off)) rowOffsetTop = off;
            }
        } catch { }

        session.pendingResultsScrollRestore = {
            query: String(dataStore.getLastQuery() || '').trim(),
            fileName: safeName,
            rowIndex: idx,
            scrollTop,
            rowOffsetTop,
            cardKey: card?.dataset.cardKey || '',
            viewportY: position?.getBoundingClientRect().top,
            ts: Date.now()
        };

        const rowEl = anchorEl && anchorEl.classList && anchorEl.classList.contains('result-row')
            ? anchorEl
            : findResultRowElement(safeName, idx, card?.dataset.cardKey);
        if (rowEl) {
            clearActiveResultRow();
            try { rowEl.classList.add('result-row--active'); } catch { }
        }
    }

    function syncRouteCategorySectionHeights(sections) {
        ensureResultsCategoryController().syncHeights(sections);
    }

    function toggleRouteCategorySection(category) {
        ensureResultsCategoryController().toggleCategory(category);
    }

    function isRouteCategoryCollapsed(category) {
        const cat = String(category || '').trim();
        if (!cat) return false;
        return deps.preferences.storageGet(`${ROUTE_CATEGORY_STORAGE_PREFIX}${cat}`) === '1';
    }

    /**
     * Przewija główny dokument do początku i wykonuje powtórkę po kolejnej klatce,
     * aby układ po zmianie widoku nie „odbił” z powrotem na poprzednią pozycję.
     *
     * Dodatkowo przenosimy fokus poza kliknięty kafelek z listy tras, bo przeglądarka
     * potrafi utrzymywać aktywny element w obszarze widocznym i w ten sposób niwelować
     * ręczny reset scrolla.
     *
     * @returns {void}
     */
    function scrollDocumentToTop() {
        try { dom.backToSearchBtn?.focus?.({ preventScroll: true }); } catch { }

        const performScroll = () => {
            try { window.scrollTo({ top: 0, left: 0, behavior: 'auto' }); } catch { try { window.scrollTo(0, 0); } catch { } }
            try {
                const scrollingElement = document.scrollingElement;
                if (scrollingElement) scrollingElement.scrollTop = 0;
            } catch { }
            try { document.documentElement.scrollTop = 0; } catch { }
            try { document.body.scrollTop = 0; } catch { }
        };

        performScroll();
        window.requestAnimationFrame(() => {
            performScroll();
            window.requestAnimationFrame(() => performScroll());
        });
    }

    // Lista wyników: karty „jedna trasa pod jednym adresem”.

    let addressIndex = null, addressIndexRevision = -1;

    /** Indeks adresów wszystkich tras. Budowany po wczytaniu danych, żeby pierwsze zapytanie na niego nie czekało. */
    function getAddressIndex() {
        if (!addressIndex || addressIndexRevision !== dataStore.getRevision()) {
            addressIndex = buildAddressIndex(dataStore.getAllData());
            addressIndexRevision = dataStore.getRevision();
        }
        return addressIndex;
    }

    let routeData = new Map(), routeItems = new Map(), routeDataRevision = -1;

    /** Kompletność danych arkuszy, z których powstał wiersz. Przy kilku wariantach trasy liczy się najsłabszy. */
    function getRouteData(fileNames) {
        const index = getAddressIndex();
        if (routeDataRevision !== dataStore.getRevision()) {
            routeDataRevision = dataStore.getRevision();
            routeData = new Map();
            routeItems = new Map();
            for (const item of dataStore.getAllData()) {
                if (!routeItems.has(item.fileName)) routeItems.set(item.fileName, []);
                routeItems.get(item.fileName).push(item);
            }
        }
        return [...new Set(fileNames)].map(fileName => {
            if (!routeData.has(fileName)) routeData.set(fileName, describeRouteData(routeItems.get(fileName) ?? [], index, fullFileData[fileName]));
            return routeData.get(fileName);
        }).reduce((worst, data) => data.level < worst.level ? data : worst);
    }

    /** Próbne wyszukiwanie bez rysowania. Przeglądarka kompiluje kod teraz, a nie przy pierwszym zapytaniu. */
    async function rehearseSearch(signal) {
        // A pause between the steps lets taps and typing through.
        const pause = () => new Promise(resolve => setTimeout(resolve));
        const allData = dataStore.getAllData();
        const getRouteCategoriesFromFileName = fileName => deps.routes.getRouteCategoriesForFile(fileName);
        const query = 'warszawa';
        await executeSearch({ query, allData, getRouteCategoriesFromFileName, getRouteName: routeName });
        await pause();
        if (signal.aborted) return;
        const model = createResultCards(groupSearchResults(allData, { getRouteCategoriesFromFileName }), { ...cardOptions(), query });
        await pause();
        if (signal.aborted) return;
        searchDrivers(query, true);
        for (const card of model.nearest.slice(0, CARDS_PER_PAGE)) ensureResultsRenderer().createAddressCard([model.withDrivers(card)], query);
    }

    /** Przygotowuje indeks, rejestracje i telefony. Lista na nie nie czeka: dochodzą do kart, gdy się wczytają. */
    async function prepareResults() {
        warmSearchTexts(dataStore.getAllData(), getAddressIndex());
        const signal = profileSignal();
        await rehearseSearch(signal);
        if (signal.aborted) return;
        await Promise.all([deps.directory.loadDriverRegistrationsFiles({ fullReload: false }), deps.directory.loadDriverContactsFiles({ fullReload: false })]);
        // Once more with the plates, which the first round did not have yet.
        await rehearseSearch(signal);
        if (!signal.aborted && view && dom.resultsList.childElementCount > 0) renderResultCards(view.query, { refresh: true });
    }

    /**
     * Stan listy dla jednego zapytania. Zostaje przy powrocie z trasy i przy odświeżeniu danych.
     * @type {{ query: string, highlight: string, day: string, limit: number, open: Set<string>, extra: Map<string, string[]>, autoOpened: string|null, model: any, drivers: any[] }|null}
     */
    let view = null;

    const cardOptions = () => ({
        index: getAddressIndex(),
        getCategories: fileName => deps.routes.getRouteCategoriesForFile(fileName),
        getRouteName: routeName,
        getRows: fileName => fullFileData[fileName]?.rows || null,
        getDrivers: deps.directory.getDriverForRouteOnIsoDate,
        getRegistration: deps.directory.getDriverRegistrationInfoForNameOnIsoDate
    });

    /** Kierowcy z grafiku bieżącego miesiąca pasujący do zapytania, z dzisiejszą trasą. */
    function searchDrivers(query, hasOtherResults) {
        try {
            const isoDate = buildTodayIsoDate();
            const [year, month] = isoDate.split('-').map(Number);
            const rows = deps.directory.ensureScheduleService().getMonthScheduleTable(year, month)?.rows || [];
            const names = [...new Set(rows.map(row => normalizeDriverDisplayName(row?.driverName)).filter(Boolean))];
            const found = findDrivers(query, names, { fuzzy: !hasOtherResults });
            if (!found.length) return [];
            const today = deps.directory.buildDriverTodayScheduleIndex(isoDate);
            return found.sort((a, b) => Number(b.surname) - Number(a.surname) || a.name.localeCompare(b.name, 'pl')).slice(0, MAX_DRIVER_CARDS).map(driver => {
                const { registration, sourceIsoDate } = deps.directory.getDriverRegistrationInfoForNameOnIsoDate(driver.name, isoDate);
                return { ...driver, isoDate, tokens: today.get(driver.name) || [], registration, sourceIsoDate };
            });
        } catch {
            // A broken schedule must not stop the list of routes.
            return [];
        }
    }

    /** Pozycje listy w kolejności: kierowca o tym nazwisku, trasy po kodzie, trafienia w adres, trasy po nazwie, reszta odbiorów, pozostali kierowcy. */
    function listEntries() {
        const { model, day, drivers, extra } = view;
        const cards = day ? model.forDay(day) : model.nearest;
        const named = day ? [] : currentResults.flatMap((group, index) => group.routeOnly ? [{ kind: 'route', group, index }] : []);
        const ranks = [[], [], [], [], [], []];
        for (const driver of drivers) ranks[driver.surname || !cards.length ? 0 : 5].push({ kind: 'driver', driver });
        for (const entry of named) ranks[entry.group.rank < 2 ? 1 : 3].push(entry);
        // One entry per address, in the place of its nearest pickup. Its routes follow in the same order.
        const places = new Map();
        for (const card of cards) {
            let place = places.get(card.addressKey);
            if (!place) {
                places.set(card.addressKey, place = { kind: 'place', cards: [] });
                ranks[card.addressHit ? 2 : 4].push(place);
            }
            place.cards.push(card);
            // A card added after another one keeps its place next to it.
            for (const key of extra.get(card.key) || []) {
                const other = model.routesAt(card.address.key).find(route => route.key === key);
                if (other) place.cards.push({ ...other, address: other.address, days: other.days, added: true });
            }
        }
        return ranks.flat();
    }

    const plural = (count, one, few, many) => count + ' ' + (count === 1 ? one : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14) ? few : many);

    const placeCards = entries => entries.flatMap(({ kind, cards }) => kind === 'place' ? cards : []);

    function describeCount(entries) {
        const cards = placeCards(entries).filter(card => !card.added);
        const files = entries.filter(({ kind }) => kind === 'route').map(({ group }) => 'file ' + group.fileName);
        const routes = new Set([...cards.map(card => card.route.key), ...files]).size;
        const addresses = new Set(cards.map(card => card.addressKey)).size;
        const drivers = entries.filter(({ kind }) => kind === 'driver').length;
        return [drivers && plural(drivers, 'kierowca', 'kierowców', 'kierowców'), routes && plural(routes, 'trasa', 'trasy', 'tras'),
            addresses && plural(addresses, 'adres', 'adresy', 'adresów')].filter(Boolean).join(' · ');
    }

    function tripDetails(card) {
        const { address } = card;
        const item = getAddressIndex().itemsAt(address.key)[0];
        let destination = address.exact ? (address.city || 'Warszawa') + ', ' + address.label : item?.visit?.address || '';
        if (address.isLab) destination = labAddresses(Object.values(fullFileData), text => getLabLabel(text), normalizeAddress).get(address.label) || '';
        // The routes that are on the list already stand on the same card.
        const listed = new Set(placeCards(listEntries()).map(({ key }) => key));
        const others = view.model.routesAt(address.key).filter(({ key }) => key !== card.key && !listed.has(key));
        return {
            card, query: view.highlight, repeats: view.model.repeats(card),
            mapUrl: destination ? mapsLink([{ address: destination }]) : '',
            others: others.map(({ key, route, days: [day] }) => ({ key, title: route.title, day: day.day, pickup: day.pickups[day.lead] }))
        };
    }

    function createEntryElement(entry) {
        const renderer = ensureResultsRenderer();
        if (entry.kind === 'driver') return renderer.createDriverCard(entry.driver, view.highlight);
        if (entry.kind === 'route') {
            const holder = document.createDocumentFragment();
            renderer.appendGroup(holder, entry.group, entry.index, view.highlight);
            return holder;
        }
        const cards = entry.cards.map(view.model.withDrivers);
        const element = renderer.createAddressCard(cards, view.highlight);
        const rows = element.querySelectorAll('.trip-card');
        cards.forEach((card, i) => { if (view.open.has(card.key)) renderer.setTripOpen(rows[i], tripDetails(card)); });
        return element;
    }

    /**
     * Rysuje listę: licznik, filtr dni i pierwsze karty.
     *
     * @param {string} query
     * @param {{ highlight?: string, refresh?: boolean }} [opts] refresh: te same wyniki, nowe dane pomocnicze
     * @returns {boolean} false, gdy nie ma nic do pokazania
     */
    function renderResultCards(query, { highlight = query, refresh = false } = {}) {
        const sameQuery = view?.query === query;
        const model = createResultCards(currentResults, { ...cardOptions(), query: refresh ? view.highlight : highlight, now: new Date() });
        view = {
            query, highlight: refresh ? view.highlight : highlight, day: '', limit: CARDS_PER_PAGE, open: new Set(), extra: new Map(), autoOpened: null,
            ...(sameQuery ? { day: view.day, limit: view.limit, open: view.open, extra: view.extra, autoOpened: view.autoOpened } : {}),
            model, drivers: searchDrivers(query, currentResults.length > 0)
        };
        // A suggestion belongs to the query it was made for.
        if (!refresh) dom.resultsList.querySelector('.search-suggestion')?.remove();
        if (view.day && !model.days.some(({ isoDate }) => isoDate === view.day)) view.day = '';
        drawResultCards();
        return dom.resultsList.childElementCount > 0;
    }

    function drawResultCards() {
        const focused = dom.resultsList.contains(document.activeElement) ? document.activeElement : null;
        const focusedCard = focused?.closest('.trip-card')?.dataset.cardKey, focusedDay = focused?.dataset.day;
        const suggestion = dom.resultsList.querySelector('.search-suggestion');
        const entries = listEntries();
        const trips = placeCards(entries);
        // A single result opens by itself, once: the person may close it again.
        if (entries.length === 1 && trips.length === 1 && view.autoOpened !== view.day) {
            view.autoOpened = view.day;
            view.open.clear();
            view.open.add(trips[0].key);
        }
        const list = document.createElement('div');
        list.className = 'trip-list';
        const end = pageEnd(entries);
        list.append(...entries.slice(0, end).map(createEntryElement));
        const { days } = view.model;
        dom.resultsList.replaceChildren(...[suggestion, days.length ? ensureResultsRenderer().createDayFilter(days, view.day) : null, entries.length ? list : null].filter(Boolean));
        appendMoreButton(list, entries.length - end);
        markOpenTrip();
        dom.resultsInfo.setAttribute('role', 'status');
        dom.resultsInfo.textContent = describeCount(entries);
        if (focusedCard) findTripCard(focusedCard)?.querySelector('.trip-toggle')?.focus({ preventScroll: true });
        else if (focusedDay != null) dom.resultsList.querySelector('.day-filter [aria-pressed="true"]')?.focus({ preventScroll: true });
    }

    /** Wiersze (trasy) wpisów. Karta kierowcy albo trasy liczy się jako jeden. */
    const countRows = entries => entries.reduce((sum, { cards }) => sum + (cards?.length ?? 1), 0);

    /** Ile wpisów mieści się w limicie wierszy. Karta adresu nie jest dzielona, więc ostatnia może go przekroczyć. */
    function pageEnd(entries) {
        let end = 0;
        for (let rows = 0; end < entries.length && rows < view.limit; end++) rows += entries[end].cards?.length ?? 1;
        return end;
    }

    function appendMoreButton(list, left) {
        dom.resultsList.querySelector('.trip-show-more')?.remove();
        if (!left) return;
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'trip-show-more';
        more.textContent = 'Pokaż kolejne (' + left + ')';
        list.after(more);
    }

    function showMoreCards() {
        const list = dom.resultsList.querySelector('.trip-list');
        const entries = listEntries();
        const start = pageEnd(entries);
        view.limit = countRows(entries.slice(0, start)) + CARDS_PER_PAGE;
        const end = pageEnd(entries);
        const before = list.childElementCount;
        list.append(...entries.slice(start, end).map(createEntryElement));
        appendMoreButton(list, entries.length - end);
        list.children[before]?.querySelector('button')?.focus({ preventScroll: true });
    }

    const findCard = key => placeCards(listEntries()).find(card => card.key === key);

    function toggleTripCard(element) {
        const key = element.dataset.cardKey;
        const card = findCard(key);
        if (!card) return;
        const renderer = ensureResultsRenderer(), animate = !deps.navigation.prefersReducedMotion();
        const open = !view.open.has(key);
        const previous = dom.resultsList.querySelector('.trip-card.is-open');
        const height = previous?.querySelector('.trip-details').offsetHeight ?? 0;
        view.open.clear();
        if (open) {
            view.open.add(key);
            renderer.setTripOpen(element, tripDetails(view.model.withDrivers(card)), { animate });
        }
        if (previous) {
            // A route that closes above the tapped one must not pull it away. The page gives back as much height as it has
            // scrolled, and only the rest folds in view.
            const above = element.compareDocumentPosition(previous) & Node.DOCUMENT_POSITION_PRECEDING;
            const held = above ? Math.min(height, Math.max(0, window.scrollY)) : 0;
            renderer.setTripOpen(previous, null, { animate, from: height - held });
            if (held) window.scrollBy({ top: -held, behavior: 'instant' });
        }
        markOpenTrip();
    }

    /** Pozostałe trasy przygasają, gdy jedna jest otwarta. */
    function markOpenTrip() {
        const list = dom.resultsList.querySelector('.trip-list');
        list?.classList.toggle('has-open', Boolean(list.querySelector('.trip-card.is-open')));
    }

    /** Przełącza na kartę innej trasy pod tym adresem. Karta spoza wyników albo wybranego dnia dochodzi obok bieżącej. */
    function switchToRoute(fromElement, key) {
        const fromKey = fromElement.dataset.cardKey;
        const current = findCard(fromKey);
        if (!current) return;
        view.open.clear();
        view.open.add(key);
        if (!findCard(key)) {
            const anchor = [...view.extra].find(([, keys]) => keys.includes(fromKey))?.[0] ?? fromKey;
            view.extra.set(anchor, [...(view.extra.get(anchor) || []), key]);
        }
        const entries = listEntries();
        const position = entries.findIndex(({ cards }) => cards?.some(card => card.key === key));
        while (pageEnd(entries) <= position) view.limit += CARDS_PER_PAGE;
        drawResultCards();
        const target = findTripCard(key);
        target?.scrollIntoView({ block: 'nearest' });
        target?.querySelector('.trip-toggle').focus({ preventScroll: true });
    }

    /** Przelicza widoczną listę na bieżącą godzinę. Dzień i otwarte karty zostają. */
    function refreshResultCards() {
        if (view && dom.resultsList.childElementCount > 0) renderResultCards(view.query, { refresh: true });
    }

    /** Zapomina otwarte karty i dzień, gdy pole wyszukiwania zostaje wyczyszczone. */
    function resetResultCards() { view = null; }

    function openPickup(button) {
        const fileName = button.dataset.fileName, rowIndex = parseInt(button.dataset.rowIndex);
        if (!fileName || isNaN(rowIndex)) return;
        capturePendingResultsScrollRestore(button, { fileName, rowIndex });
        deps.preview.showFilePreview(fileName, rowIndex, { contextIsoDate: button.dataset.isoDate || null });
        // A merged label stands for several visits. Mark the others on the same day too.
        for (const extra of String(button.dataset.alsoRows || '').split(' ').filter(Boolean)) {
            document.querySelector('#table-body tr[data-source-row="' + Number(extra) + '"]')?.classList.add('highlighted-row', 'also-match');
        }
    }

    function ensureResultsCategoryController() {
        if (resultsCategoryController) return resultsCategoryController;
        resultsCategoryController = createResultsCategoryController({
            resultsList: dom.resultsList,
            categories: ROUTE_CATEGORIES_ORDER,
            getCollapsed: isRouteCategoryCollapsed,
            setCollapsed: (category, collapsed) => {
                const cat = String(category || '').trim();
                if (!cat) return;
                deps.preferences.storageSet(`${ROUTE_CATEGORY_STORAGE_PREFIX}${cat}`, collapsed ? '1' : '0');
            },
            prefersReducedMotion: deps.navigation.prefersReducedMotion,
            onLayout: () => requestResultsScrollRestore({ reason: 'results_category_layout' })
        });
        return resultsCategoryController;
    }

    function ensureResultsRenderer() {
        if (resultsRenderer) return resultsRenderer;
        resultsRenderer = createResultsRenderer({
            getModel: key => fullFileData[key],
            getRouteName: routeName,
            getSurname: deps.directory.getDriverSurname,
            getRouteData,
            describePlate: info => buildDriverRegistrationDisplayModel(info),
            getPhones: name => deps.directory.getDriverContactForName(name)?.phones ?? [],
            category: name => toTitleCase(deps.routes.getRouteCategoriesForFile(name)[0]),
            formatRouteNameForResults,
            extractRouteCodeFromFileName,
            getDriverForRouteOnDate: deps.directory.getDriverForRouteOnDate,
            buildDriverBadgesHtml: deps.driverGrid.buildDriverBadgesHtml,
            escapeHtml,
            setElementHtml,
            rowMatchesKeyLab: deps.search.rowMatchesKeyLab,
            toTitleCase,
            highlightText,
            isEmptyCell
        });
        return resultsRenderer;
    }

    // One hint for every dot, outside the list, because a card cuts off whatever sticks out of it.
    const dataHint = document.createElement('div');
    dataHint.id = 'route-data-hint';
    dataHint.setAttribute('aria-hidden', 'true');
    dataHint.hidden = true;
    document.body.append(dataHint);
    const hideDataHint = () => { dataHint.hidden = true; };
    dom.resultsList.addEventListener('pointerover', event => {
        const dot = event.pointerType === 'mouse' && event.target.closest('.route-data');
        if (!dot) return hideDataHint();
        dataHint.textContent = dot.dataset.hint;
        dataHint.hidden = false;
        const at = dot.getBoundingClientRect(), box = dataHint.getBoundingClientRect();
        const below = at.bottom + 8, above = below + box.height > innerHeight - 8;
        dataHint.style.left = Math.max(8, Math.min(at.left - 12, innerWidth - box.width - 8)) + 'px';
        dataHint.style.top = (above ? at.top - box.height - 8 : below) + 'px';
        dataHint.style.setProperty('--hint-from', above ? '6px' : '-6px');
    });
    dom.resultsList.addEventListener('pointerleave', hideDataHint);
    dom.resultsList.addEventListener('pointerdown', hideDataHint);
    window.addEventListener('scroll', hideDataHint, { passive: true, capture: true });
    window.addEventListener('keydown', hideDataHint);

    dom.resultsList.addEventListener('click', (e) => {
        const categoryToggle = e.target.closest('.results-category-toggle');
        if (categoryToggle) {
            toggleRouteCategorySection(categoryToggle.dataset.category);
            return;
        }
        const button = e.target.closest('button');
        const card = e.target.closest('.trip-card');
        if (button?.dataset.driverName) {
            deps.people.openDriverFromPreviewBadge(button.dataset.driverName).catch(() => { });
            return;
        }
        if (button?.dataset.routeCode) {
            deps.navigation.openRouteFromSchedule(button.dataset.routeCode, button.dataset.isoDate);
            return;
        }
        if (button?.dataset.fileName) {
            openPickup(button);
            return;
        }
        if (view && button) {
            if (button.classList.contains('trip-toggle')) return toggleTripCard(card);
            if (button.classList.contains('trip-other')) return switchToRoute(card, button.dataset.cardKey);
            if (button.classList.contains('trip-show-more')) return showMoreCards();
            if (button.dataset.day != null) {
                view.day = button.dataset.day;
                view.limit = CARDS_PER_PAGE;
                view.extra.clear();
                drawResultCards();
                return;
            }
        }
        if (!e.target.closest('.group-link')) return;
        const group = e.target.closest('.result-group');
        if (group) {
            const index = parseInt(group.dataset.index), groupData = currentResults[index];
            // A compact route card has no stops: open the route from its top.
            if (groupData?.routeOnly) {
                deps.preview.showFilePreview(groupData.fileName, null, { scrollToTop: true });
                return;
            }
            if (groupData) {
                const firstRow = group.querySelector('.result-row');
                capturePendingResultsScrollRestore(firstRow || group, { fileName: groupData.fileName, rowIndex: Number(firstRow?.dataset.rowIndex ?? groupData.items[0].rowIndex) });
                deps.preview.showFilePreview(groupData.fileName, Number(firstRow?.dataset.rowIndex ?? groupData.items[0].rowIndex));
            }
        }
    });

    return { setupResultsListLayoutObservers, clearActiveResultRow, cancelResultsScrollRestore, requestResultsScrollRestore, syncRouteCategorySectionHeights, scrollDocumentToTop, prepareResults, renderResultCards, refreshResultCards, resetResultCards, ensureResultsCategoryController, ensureResultsRenderer };
}
