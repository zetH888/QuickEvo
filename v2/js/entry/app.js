/**
 * QuickEvo - Logika Frontendowa
 * 
 * Aplikacja do wyszukiwania tras i dokumentów w plikach Excel (.xlsx, .xls) oraz CSV.
 * Obsługuje synchronizację plików z Google Drive oraz lokalne przetwarzanie danych w przeglądarce.
 * Wykorzystuje IndexedDB do przechowywania plików i Web Workers (opcjonalnie) do przetwarzania.
 */

import { profileKey, driveProfile, activateProfile, databaseName, profileSignal } from '../storage/profile.js';
import { createDashboard } from '../ui/route-dashboard.js';
import { getDriveSources } from '../services/drive-sources.js';
import * as utils from '../core/utils.js';
import * as searchEngine from '../core/search-engine.js';
import * as state from '../core/state.js';
import * as excelProcessor from '../core/excel-processor.js?v=6';
import { createDataStore, extractRouteCodeFromFileName as extractRouteCode, normalizeRouteCodeForLookup } from '../core/data-store.js';
import { getAppDomRefs } from '../core/dom-refs.js';
import { buildSimpleXlsxDiff } from '../core/simple-xlsx-diff.js';
import * as driveService from '../services/drive-service.js';
import { docsClearFilesStore, docsDeleteFiles, docsGetBlob, docsGetRouteSource, docsListFiles, docsPutBlob, openDocsDb } from '../storage/docs-db.js?v=7';
import { createSearchApplication } from '../app/search-application.js';
import { createPreviewApplication } from '../app/preview-application.js';
import { createDriveUnifiedSyncApplication } from '../app/drive-unified-sync-application.js?v=source-table';
import { createNavigationApplication } from '../app/navigation-application.js';
import { createLoadingApplication } from '../app/loading-application.js';
import { createDriverContactsService } from '../services/driver-contacts-service.js';
import { createDriverRegistrationsService } from '../services/driver-registrations-service.js';
import { createScheduleService } from '../services/schedule-service.js';
import { createSearchOrchestrator } from '../features/search/search-orchestrator.js';
import { SEARCH_RESULTS_SORT_MODE_ALPHANUM, SEARCH_RESULTS_SORT_MODE_TIME, sortSearchResultGroups } from '../features/search/search-results-sort.js';
import { createNavigationService } from '../services/navigation-service.js';
import { createImportSummaryRenderer, createLogoRenderer, createModalController, createPreviewController, createResultsCategoryController, createResultsRenderer, createScheduleController, createWelcomeProgressRenderer, highlightLabsInPreviewTableDom, prepareResultsListDom, updateResultsCountInfoDom } from '../ui/ui-components.js?v=source-table';
import { createDriveChangesModalController } from '../ui/drive/drive-changes-modal.js';
import { createXlsxDiffModalController } from '../ui/drive/xlsx-diff-modal.js';
import { createWelcomeLoadingOverlayController } from '../ui/loading/welcome-loading-overlay-controller.js';
import { createPredictiveGhostController } from '../ui/search/predictive-ghost.js';
import { buildQuickEvoLogoSvg, startLogoOrbitInContainer } from '../ui/logo/quickevo-logo.js';
import { formatFileName as formatDocumentName } from '../core/formatters/file-name.js';
import { highlightText } from '../core/formatters/highlight.js';
import { getRouteCategoriesFromFileName } from '../core/formatters/route-categories.js';
import { formatRouteNameForResults as formatRouteName } from '../core/formatters/route-name.js';
import { toTitleCase } from '../core/formatters/title-case.js';
import { BOOT_WATCHDOG_MS, LOADING_PROGRESS_JUMP_MAX, LOADING_PROGRESS_JUMP_MIN, LOADING_PROGRESS_MICROSTOP_MAX_MS, LOADING_PROGRESS_MICROSTOP_MIN_MS, LOADING_PROGRESS_SOFT_CAP_BEFORE_FINISH, LOADING_TITLE_FADE_IN_MS, LOADING_TITLE_FADE_OUT_MS, LOADING_TITLE_INTERVAL_MAX_MS, LOADING_TITLE_INTERVAL_MIN_MS, LOADING_TITLE_MESSAGES, MAX_IMPORT_BYTES, ROUTE_CATEGORIES_ORDER, ROUTE_CATEGORY_STORAGE_PREFIX, WELCOME_LOGO_ENTER_DELAY_MS, WELCOME_SEQUENCE_FAILSAFE_EXTRA_MS, WELCOME_SEQUENCE_UNLOCK_AFTER_MS } from '../config/constants.js';
import * as qeConstants from '../config/constants.js';

//////////////////////////////////////////////////
// STAŁE GLOBALNE, KONFIGURACJA, IMPORTY
//////////////////////////////////////////////////

/**
 * Globalne instancje parserów DOM dla HTML i SVG.
 */
const htmlDomParser = new DOMParser();
const svgDomParser = new DOMParser();

/**
 * Rezerwowy magazyn danych w pamięci.
 * @type {Map<string, string>}
 */
const memoryStorage = new Map();

/**
 * Referencje do modułów ESM.
 *
 * @type {{ utils: any, searchEngine: any, state: any, excelProcessor: any, driveService: any }}
 */
const qeModules = { utils, searchEngine, state, excelProcessor, driveService };

/**
 * Stan aplikacji przekazywany do modułów.
 * Jest inicjalizowany w `qeBootstrap()` i przechowywany wyłącznie wewnątrz tego pliku (brak global scope).
 *
 * @type {ReturnType<any> | null}
 */
let appState = null;

/**
 * Uruchamia aplikację po załadowaniu modułów ESM oraz zainicjalizowaniu stanu.
 * W przypadku błędu startu, blokuje inicjalizację i pokazuje komunikat awaryjny.
 *
 * @returns {Promise<void>}
 */
async function qeBootstrap() {
    try {
        appState = qeModules.state.createAppState();
        searchCache = appState.search.searchCache;
        predictiveSuggestionsCache = appState.predictive.predictiveSuggestionsCache;
        compiledKeyLabTokenSets = appState.search.compiledKeyLabTokenSets;

        const onDomReady = () => {
            const ctrl = ensureWelcomeLoadingOverlayController();
            ctrl.markWelcomeLogoDomContentLoadedNow();
            ctrl.scheduleWelcomeLogoEntrance();
        };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onDomReady, { once: true });
        else onDomReady();

        await init();
    } catch (err) {
        console.error(err);
        alert('Nie udało się uruchomić aplikacji. Odśwież stronę i spróbuj ponownie.');
    }
}

/**
 * Zapewnia dostęp do modułu utils i umożliwia wczesne wykrycie błędów inicjalizacji.
 *
 * @returns {any}
 */
function qeGetUtils() {
    if (!qeModules.utils) throw new Error('Moduł utils nie został załadowany.');
    return qeModules.utils;
}

/**
 * Zapewnia dostęp do modułu search-engine i umożliwia wczesne wykrycie błędów inicjalizacji.
 *
 * @returns {any}
 */
function qeGetSearchEngine() {
    if (!qeModules.searchEngine) throw new Error('Moduł search-engine nie został załadowany.');
    return qeModules.searchEngine;
}

/**
 * Zapewnia dostęp do modułu excel-processor i umożliwia wczesne wykrycie błędów inicjalizacji.
 *
 * @returns {any}
 */
function qeGetExcelProcessor() {
    if (!qeModules.excelProcessor) throw new Error('Moduł excel-processor nie został załadowany.');
    return qeModules.excelProcessor;
}

/**
 * Zapewnia dostęp do modułu drive-service i umożliwia wczesne wykrycie błędów inicjalizacji.
 *
 * @returns {any}
 */
function qeGetDriveService() {
    if (!qeModules.driveService) throw new Error('Moduł drive-service nie został załadowany.');
    return qeModules.driveService;
}

const DOM_READY_TS = performance.now();

/**
 * Cache dla wyników wyszukiwania (LRU).
 */
let searchCache = null;
let searchOrchestrator = null;
let navigationService = null;
let searchApplication = null;
let previewApplication = null;
let driveUnifiedSyncApplication = null;
let navigationApplication = null;
let loadingApplication = null;

let predictiveSuggestionsCache = null;
let predictiveGhostController = null;

/**
 * Licznik blokad przycisków synchronizacji Google Drive.
 * Pozwala bezpiecznie nakładać się kilku procesom (np. import tras + import grafiku) bez ryzyka przedwczesnego odblokowania UI.
 */
let googleDriveSyncBusyLocks = 0;

/**
 * Typ źródła pliku kontaktów kierowców zapisywany w IndexedDB.
 */
const DRIVER_CONTACTS_SOURCE_KIND = 'driver_contacts';

/**
 * Typ źródła pliku rejestracji kierowców zapisywany w IndexedDB.
 */
const DRIVER_REGISTRATIONS_SOURCE_KIND = 'driver_registrations';


//////////////////////////////////////////////////
// CACHE ELEMENTÓW DOM
//////////////////////////////////////////////////

const dom = getAppDomRefs();
const {
    searchInput,
    resultsList,
    resultsInfo,
    statusIndicator,
    fileCountSpan,
    searchSortToggle,
    themeToggle,
    themeIcon,
    googleDriveButton,
    scheduleButton,
    navRoutesButton,
    navDriversButton,
    navScheduleButton,
    uploadProgressContainer,
    uploadProgress,
    uploadStatus,
    searchView,
    routesView,
    routesStandardGrid,
    routesEveningGrid,
    routesWeekendGrid,
    driversView,
    driversGrid,
    filePreviewView,
    backToSearchBtn,
    scheduleView,
    backToSearchFromScheduleBtn,
    scheduleTableContainer,
    scheduleTableHeader,
    scheduleTableBody,
    scheduleMonthSelect,
    scheduleMonthTrigger,
    scheduleMonthTriggerLabel,
    scheduleMonthToggle,
    scheduleMonthOptions,
    schedulePrevMonthBtn,
    scheduleNextMonthBtn,
    scheduleTodayBtn,
    scheduleFullscreenToggleBtn,
    scheduleSelectedDay,
    scheduleSubtitle,
    scheduleDriverFilter,
    scheduleDriverFilterToggle,
    scheduleDriverFilterOptions,
    scheduleRouteFilter,
    scheduleRouteFilterToggle,
    scheduleRouteFilterOptions,
    scheduleClearFiltersBtn,
    previewMeta,
    loadingOverlay,
    loadingTitleText,
    loadingStatusText,
    loadingProgressBar,
    loadingProgressMeta,
    loadingError,
    loadingContinueButton,
    appShell,
    appHeaderLogo,
    homeLink,
    syncGDriveButton,
    modalOverlay,
    modalTitle,
    modalContent,
    modalActions,
    welcomeImportProgress,
    welcomeProgressList,
    ghostOverlay,
    ghostPrefix,
    ghostSuffix,
    ghostHint,
    previewFileName,
    previewTableHeader,
    previewTableBody,
    welcomeGraphic
} = dom;

/** @type {{ show: Function, hide: Function } | null} */
let modalController = null;

/** @type {{ showSearch: Function, showPreview: Function } | null} */
let previewController = null;

/** @type {{ isVisible: Function, getViewState: Function, resetViewState: Function, restoreViewState: Function, setAvailableMonthsList: Function, setMonthByKey: Function, renderMonthDays: Function, setSelectedDay: Function, goToday: Function } | null} */
let scheduleController = null;

/** @type {{ ensureSections: Function, updateCounts: Function, syncHeights: Function, toggleCategory: Function } | null} */
let resultsCategoryController = null;

/** @type {{ appendGroup: Function } | null} */
let resultsRenderer = null;

/** @type {{ createItem: Function, updateItem: Function } | null} */
let welcomeProgressRenderer = null;

let importSummaryRenderer = null;

/** @type {{ renderHeaderLogo: Function, refreshWelcomeGraphicIfPresent: Function, lazyLoadWelcomeGraphic: Function } | null} */
let logoRenderer = null;

//////////////////////////////////////////////////
// KLUCZOWY STAN APLIKACJI
//////////////////////////////////////////////////

/**
 * Znormalizowane wiersze ze wszystkich załadowanych plików.
 * Tymczasowo zachowujemy zmienną `allData` dla kompatybilności w `app.js`,
 * ale źródłem prawdy staje się `dataStore`.
 *
 * @type {ReturnType<typeof createDataStore>}
 */
const dataStore = createDataStore();

/** @type {Array<Object>} */
const allData = dataStore.getAllData();

/**
 * Aktualnie wyświetlana strona wyników wyszukiwania.
 * Referencja pochodzi z dataStore, aby ograniczyć stan trzymany bezpośrednio w `app.js`.
 *
 * @type {Array<any>}
 */
const currentResults = dataStore.getCurrentResults();

/**
 * Wszystkie dopasowania dla bieżącego zapytania.
 * Referencja pochodzi z dataStore, aby ograniczyć stan trzymany bezpośrednio w `app.js`.
 *
 * @type {Array<any>}
 */
const matchedResults = dataStore.getMatchedResults();

/**
 * Stan potrzebny do przywrócenia scrolla listy wyników po powrocie z podglądu (Back / „Powrót”).
 * Zapisujemy zarówno `scrollTop`, jak i offset klikniętego wiersza względem górnej krawędzi kontenera,
 * żeby po powrocie odtworzyć możliwie identyczne położenie wiersza na ekranie, niezależnie od rozdzielczości.
 *
 * @type {{
 *   query: string,
 *   fileName: string,
 *   rowIndex: number,
 *   scrollTop: number,
 *   rowOffsetTop: number,
 *   ts: number
 * } | null}
 */
let pendingResultsScrollRestore = null;

/**
 * Kontroluje wielokrotne próby restore, gdy wynik DOM jeszcze się nie wyrenderował (np. po popstate + render).
 *
 * @type {{ attempt: number, maxAttempts: number, rafId: number, reason?: string } | null}
 */
let pendingResultsScrollRestoreRunner = null;

/**
 * Tryb sortowania wyników wyszukiwania (domyślnie alfanumerycznie).
 * Wartość jest przechowywana w localStorage i odczytywana podczas startu aplikacji.
 *
 * @type {string}
 */
let searchResultsSortMode = SEARCH_RESULTS_SORT_MODE_ALPHANUM;

/**
 * Klucz localStorage dla trybu sortowania wyników wyszukiwania.
 */
const SEARCH_RESULTS_SORT_MODE_STORAGE_KEY = 'qeSearchResultsSortMode';

/** @type {{ query: string, dataRevision: number }} Ostatnio wyrenderowane wyniki (zapytanie + rewizja danych). */
const lastRenderedSearch = dataStore.getLastRenderedSearch();

/** @type {Set<string>} Zbiór nazw plików, które zostały już przetworzone. */
const loadedFiles = dataStore.getLoadedFiles();

/** @type {Object<string, Object>} Mapowanie nazwy pliku na pełny model danych tabeli. */
const fullFileData = dataStore.getFullFileData(); 
let scheduleService = null;
let driverContactsService = null;
let driverRegistrationsService = null;
const driverGridInteractionControllers = new WeakMap();
let activeDriverDetailsTile = null;
let activeDriverDetailsClose = null;
let pendingDriverTileReveal = null;

/**
 * Indeks tras zaimportowanych do bazy (kod trasy -> nazwa pliku).
 * Używany do ograniczenia klikalności w grafiku wyłącznie do tras dostępnych w IndexedDB.
 *
 * @type {Map<string, string>}
 */
const routeFileIndexByCode = dataStore.getRouteFileIndexByCode();

/**
 * Pamięciowy indeks metadanych tras pobranych z Google Drive.
 * Kluczem jest nazwa pliku, a wartością kategoria wyznaczona z folderu pierwszego poziomu.
 *
 * Folder jest źródłem prawdy dla kategorii tras:
 * - STANDARD: Baltic Medica, Dostawy, Dzika, Wilanów, Wołomin
 * - WIECZOREK: Wieczorki
 * - SOBOTA / NIEDZIELA: odpowiednio foldery Soboty / Niedziele
 *
 * @type {Map<string, { category: string, topLevelFolderName: string }>}
 */
const routeMetaByKey = new Map();
const routeName = key => routeMetaByKey.get(key)?.name ?? key;
const formatFileName = key => formatDocumentName(routeName(key));
const extractRouteCodeFromFileName = key => extractRouteCode(routeName(key));
const formatRouteNameForResults = key => formatRouteName(routeName(key));

function resolveRouteKey(reference) {
    if (Object.hasOwn(fullFileData, reference)) return reference;
    const matches = [...routeMetaByKey].filter(([key, route]) =>
        route.name === reference && Object.hasOwn(fullFileData, key));
    return matches.length === 1 ? matches[0][0] : '';
}

/** @type {boolean} Flaga określająca, czy wyszukiwarka jest aktywna. */
let isSearchEnabled = false; 

/** @type {boolean} Flaga wskazująca, czy trwa obecnie proces ładowania plików. */
let isLoading = false; 

/** @type {Array<Object>} Lista błędów napotkanych podczas wczytywania plików. */
let loadErrors = []; 

/** @type {Array<Array<string>>} Skompilowane zestawy tokenów do szybkich dopasowań. */
let compiledKeyLabTokenSets = []; 

/** @type {number} Timestamp ostatniego kliknięcia przycisku Home. */
let lastHomeResetTs = 0; 

/** @type {Function|null} Referencja do debounce dla wyszukiwania. */
let debouncedSearchRef = null; 

/** @type {Function|null} Referencja do debounce dla logowania wyszukiwań. */
let debouncedLogSearchRef = null; 

/** @type {Function|null} Referencja do debounce dla predykcyjnych podpowiedzi ghost. */
let debouncedPredictiveRef = null; 

/**
 * Kontroler animacji paska postępu na ekranie ładowania.
 */
let welcomeLoadingOverlayController = null;

/** @type {boolean} Flaga zakończenia animacji ładowania. */
let loadingProgressDone = false;

/** @type {boolean} Flaga gotowości danych aplikacji. */
let loadingDataReady = false;

/** @type {boolean} Flaga błędu ładowania. */
let loadingFailed = false;

/** @type {number} Czas rozpoczęcia procesu ładowania. */
let loadingStartedAt = 0;

/** @type {Object} Ostatni stan podglądu pliku. */
let lastPreviewState = { fileName: null, rowIndex: null, contextIsoDate: null };

/**
 * Monotoniczny identyfikator aktywnej operacji głównej nawigacji.
 *
 * Pozwala odrzucić spóźnione zakończenia asynchronicznych renderów,
 * gdy użytkownik zdążył już zamknąć sekcję albo przełączyć się na inny ekran.
 *
 * @type {number}
 */
let primaryNavTransitionToken = 0;
let currentVisibleView = 'home';
let currentViewEnteredFrom = '';
let lastScheduleViewState = null;

/**
 * Obserwatory listy wyników utrzymujące poprawny layout (np. wysokości sekcji kategorii)
 * oraz umożliwiające odtworzenie scrolla po powrocie z podglądu.
 *
 * @type {{
 *   resize: ResizeObserver | null,
 *   mutation: MutationObserver | null
 * }}
 */
let resultsListLayoutObservers = { resize: null, mutation: null };
let bootWatchdogTimer = null;

function prefersReducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

/**
 * Sprawdza, czy dany kontener widoku jest aktualnie widoczny.
 *
 * @param {Element | null | undefined} el
 * @returns {boolean}
 */
function isViewCurrentlyVisible(el) {
    return Boolean(el && !el.classList.contains('view-hidden'));
}

/**
 * Zwraca klucz bieżącego widoku aplikacji.
 *
 * @returns {'search' | 'preview' | 'routes' | 'drivers' | 'schedule'}
 */
function getCurrentViewKey() {
    if (isViewCurrentlyVisible(filePreviewView)) return 'preview';
    if (isViewCurrentlyVisible(scheduleView)) return 'schedule';
    if (isViewCurrentlyVisible(routesView)) return 'routes';
    if (isViewCurrentlyVisible(driversView)) return 'drivers';
    return 'search';
}

/**
 * Obsługuje kliknięcie głównego przycisku nawigacji.
 *
 * Ponowne kliknięcie aktywnego przycisku nie wraca już do poprzedniej sekcji,
 * tylko zamyka bieżący ekran i pokazuje widok wyszukiwania z paskiem inputu.
 *
 * @param {'routes' | 'drivers' | 'schedule'} navKey
 * @param {(opts?: { source?: string }) => Promise<void>} openView
 * @returns {Promise<void>}
 */
async function handlePrimaryNavButtonClick(navKey, openView) {
    const safeNavKey = String(navKey || '').trim();
    if (!safeNavKey || typeof openView !== 'function') return;

    if (getCurrentViewKey() === safeNavKey) {
        primaryNavTransitionToken += 1;
        const currentQuery = String(searchInput?.value || '').trim();
        goHome();
        ensureNavigationService().replaceHome({
            search: currentQuery.length >= 3,
            query: currentQuery
        });
        return;
    }

    const transitionToken = primaryNavTransitionToken + 1;
    primaryNavTransitionToken = transitionToken;
    await openView({ source: 'nav', transitionToken });
}


function isLoadingVisualFinishAllowed() {
    return Boolean(loadingProgressDone && (loadingDataReady || loadingFailed));
}

function ensureWelcomeLoadingOverlayController() {
    if (welcomeLoadingOverlayController) return welcomeLoadingOverlayController;
    welcomeLoadingOverlayController = createWelcomeLoadingOverlayController({
        els: {
            loadingOverlay,
            loadingTitleText,
            loadingStatusText,
            loadingError,
            loadingContinueButton,
            loadingProgressMeta,
            loadingProgressBar,
            welcomeImportProgress,
            welcomeProgressList
        },
        constants: {
            LOADING_TITLE_MESSAGES,
            LOADING_TITLE_FADE_OUT_MS,
            LOADING_TITLE_FADE_IN_MS,
            LOADING_TITLE_INTERVAL_MIN_MS,
            LOADING_TITLE_INTERVAL_MAX_MS,
            LOADING_PROGRESS_SOFT_CAP_BEFORE_FINISH,
            LOADING_PROGRESS_MICROSTOP_MIN_MS,
            LOADING_PROGRESS_MICROSTOP_MAX_MS,
            LOADING_PROGRESS_JUMP_MIN,
            LOADING_PROGRESS_JUMP_MAX,
            WELCOME_LOGO_ENTER_DELAY_MS,
            WELCOME_SEQUENCE_UNLOCK_AFTER_MS,
            WELCOME_SEQUENCE_FAILSAFE_EXTRA_MS
        },
        prefersReducedMotion,
        isVisualFinishAllowed: isLoadingVisualFinishAllowed,
        focusBodySafely,
        getWelcomeGraphicEl: () => welcomeGraphic,
        flags: {
            getLoadingProgressDone: () => loadingProgressDone,
            setLoadingProgressDone: (v) => { loadingProgressDone = Boolean(v); },
            getLoadingDataReady: () => loadingDataReady,
            getLoadingFailed: () => loadingFailed,
            getLoadErrorsCount: () => loadErrors.length
        },
        setElementHtml
    });
    return welcomeLoadingOverlayController;
}

function forceWelcomeSequenceDone() {
    ensureWelcomeLoadingOverlayController().forceWelcomeSequenceDone();
}

function ensurePredictiveGhostController() {
    if (predictiveGhostController) return predictiveGhostController;
    predictiveGhostController = createPredictiveGhostController({
        searchInput,
        ghostOverlay,
        ghostPrefix,
        ghostSuffix,
        ghostHint,
        minChars: 2,
        maxNavigableItems: 5,
        isSearchEnabled: () => isSearchEnabled,
        fuzzyNormalizeText,
        getPredictiveSuggestions: (norm, opts) => ensureSearchApplication().getPredictiveSuggestions(norm, opts),
        onAcceptSuggestion: (_query, suggestion) => { try { qeIncrementPredictiveAcceptStat(suggestion); } catch { } }
    });
    return predictiveGhostController;
}

//////////////////////////////////////////////////
// FUNKCJE INICJALIZACYJNE
//////////////////////////////////////////////////

const SKIP_WELCOME_STORAGE_KEY = 'qe.mobile.v2:qe_skip_welcome';

/**
 * Sprawdza, czy włączona jest opcja automatycznego pomijania ekranu powitalnego (localStorage).
 *
 * @returns {boolean}
 */
function shouldSkipWelcomeScreen() {
    try {
        return localStorage.getItem(SKIP_WELCOME_STORAGE_KEY) === 'true';
    } catch {
        return false;
    }
}

/**
 * Główna funkcja startowa aplikacji.
 */
async function init() {
    ensureFetchPolyfill();
    setupTheme();
    setupMobileShell();
    setupEventListeners();
    setupLoadingContinueHandlers();
    setupResultsListLayoutObservers();
    compileKeyLabTokenSets();

    const skipWelcome = shouldSkipWelcomeScreen();

    if (!skipWelcome) {
        ensureWelcomeLoadingOverlayController().setupParallax();
        ensureLogoRenderer().lazyLoadWelcomeGraphic(welcomeGraphic);
    }

    ensureLogoRenderer().renderHeaderLogo(appHeaderLogo);

    setSearchEnabled(false);
    if (skipWelcome) {
        const overlay = document.getElementById('loading-overlay');
        if (overlay) {
            overlay.classList.add('hidden');
            overlay.setAttribute('aria-hidden', 'true');
        }
    } else {
        startLoadingScreen();
    }
    loadingStartedAt = performance.now();
    logAction('boot', { phase: 'start', skipWelcome });

    if (bootWatchdogTimer !== null) {
        window.clearTimeout(bootWatchdogTimer);
        bootWatchdogTimer = null;
    }
    bootWatchdogTimer = window.setTimeout(() => {
        bootWatchdogTimer = null;
        if (loadingProgressDone) return;
        forceWelcomeSequenceDone();
        loadingFailed = true;
        setLoadingProgressPercent(100, { force: true });
        showLoadingError('Ładowanie trwa zbyt długo. Możesz przejść dalej do aplikacji i uruchomić synchronizację z Google Drive.');
        finalizeBoot();
    }, BOOT_WATCHDOG_MS);

    await performInitialDataLoad();
}

/**
 * Wykonuje wstępne ładowanie danych z bazy.
 */
async function performInitialDataLoad() {
    try {
        await openDocsDb();
        await loadAllFiles({ fullReload: true, showProgress: true });
        loadingDataReady = true;
        loadingFailed = false;
        setSearchEnabled(allData.length > 0);
        if (allData.length === 0) {
            setLoadingStatusText('Brak danych. Kliknij „Dalej”, a potem uruchom synchronizację z Google Drive.');
        }
    } catch (err) {
        handleInitialLoadError(err);
    } finally {
        finalizeBoot();
    }
}

/**
 * Obsługuje błąd wstępnego ładowania danych.
 */
function handleInitialLoadError(err) {
    loadingFailed = true;
    setSearchEnabled(false);
    showLoadingError('Błąd ładowania danych. Uruchom synchronizację z Google Drive.');
    logAction('boot', { phase: 'error', message: err?.message ? String(err.message) : 'error' }, 'ERROR');
}

/**
 * Kończy proces startu aplikacji.
 */
function finalizeBoot() {
    if (bootWatchdogTimer !== null) {
        window.clearTimeout(bootWatchdogTimer);
        bootWatchdogTimer = null;
    }
    loadingProgressDone = true;
    refreshDashboard();
    prepareManualContinue();
    const totalMs = Math.round(performance.now() - loadingStartedAt);
    logAction('boot', { phase: 'done', ms: totalMs });

    // Jeśli włączenie ekranu powitalnego zostało wyłączone w debuggerze, przechodzimy natychmiast do aplikacji
    if (shouldSkipWelcomeScreen()) {
        continueToApp();
    }
}

/**
 * Aktualizuje stan paska postępu na początku ładowania.
 */
function updateLoadingProgressStart(total) {
    ensureWelcomeLoadingOverlayController().updateProgressStart(total);
}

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
        ensureLogoRenderer().renderHeaderLogo(appHeaderLogo);
        ensureLogoRenderer().refreshWelcomeGraphicIfPresent(welcomeGraphic);
    }, { passive: true });

    function updateThemeToggleLock() {
        if (!themeToggle) return;
        const container = themeToggle.closest('.theme-switch-container');
        themeToggle.disabled = isMatrixThemeActive;
        if (container) container.classList.toggle('matrix-theme-locked', isMatrixThemeActive);
    }

    const savedTheme = storageGet('theme') || 'dark';
    applyTheme(savedTheme);
    themeToggle.checked = savedTheme === 'dark';
    updateThemeToggleLock();

    themeToggle.addEventListener('click', (e) => {
        if (!isMatrixThemeActive) return;
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        if (e && typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    }, true);

    themeToggle.addEventListener('change', (e) => {
        if (isMatrixThemeActive) {
            if (e && typeof e.preventDefault === 'function') e.preventDefault();
            if (e && typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
            themeToggle.checked = document.body.classList.contains('dark-theme');
            return;
        }
        const newTheme = themeToggle.checked ? 'dark' : 'light';
        applyTheme(newTheme);
        storageSet('theme', newTheme);
        logClientEvent('theme', { theme: newTheme });
    });
}

/**
 * Aplikuje wybrany motyw graficzny.
 */
function applyTheme(theme) {
    document.body.classList.remove('light-theme', 'dark-theme');
    document.body.classList.add(theme + '-theme');
    themeIcon.textContent = theme === 'dark' ? '🌙' : '☀️';
    ensureLogoRenderer().renderHeaderLogo(appHeaderLogo);
    ensureLogoRenderer().refreshWelcomeGraphicIfPresent(welcomeGraphic);
}

/**
 * Konfiguruje przełącznik trybu sortowania wyników wyszukiwania.
 */
function setupSearchResultsSortToggle() {
    if (!searchSortToggle) return;

    const rawMode = String(storageGet(SEARCH_RESULTS_SORT_MODE_STORAGE_KEY) || '').trim();
    if (rawMode === SEARCH_RESULTS_SORT_MODE_TIME || rawMode === SEARCH_RESULTS_SORT_MODE_ALPHANUM) {
        searchResultsSortMode = rawMode;
    } else {
        searchResultsSortMode = SEARCH_RESULTS_SORT_MODE_ALPHANUM;
    }

    const applyToggleState = () => {
        const isTime = searchResultsSortMode === SEARCH_RESULTS_SORT_MODE_TIME;
        searchSortToggle.checked = isTime;
        const label = isTime ? 'Sortowanie godzinowe (najbliższa następna godzina)' : 'Sortowanie alfanumeryczne';
        searchSortToggle.setAttribute('aria-label', label);
        searchSortToggle.setAttribute('title', label);
    };

    applyToggleState();

    searchSortToggle.addEventListener('change', () => {
        searchResultsSortMode = searchSortToggle.checked ? SEARCH_RESULTS_SORT_MODE_TIME : SEARCH_RESULTS_SORT_MODE_ALPHANUM;
        storageSet(SEARCH_RESULTS_SORT_MODE_STORAGE_KEY, searchResultsSortMode);
        applyToggleState();

        const hasResults = Array.isArray(currentResults) && currentResults.length > 0;
        const activeQuery = String(dataStore.getLastQuery() || '').trim();
        if (hasResults && activeQuery.length >= 3) {
            const sorted = sortSearchResultGroups(currentResults, { mode: searchResultsSortMode, now: new Date(), formatRouteNameForResults });
            dataStore.setCurrentResults(sorted);
            void renderResults(activeQuery, { append: false, startIndex: 0 }).catch((err) => console.error(err));
        }

        logClientEvent('search_sort_mode', { mode: searchResultsSortMode });
    });
}

/**
 * Rejestruje globalne event listenery.
 */
function setupEventListeners() {
    setupSearchResultsSortToggle();
    setupSearchListeners();
    setupSyncListeners();
    setupNavigationListeners();
    setupGlobalErrorListeners();
    setupDeveloperFakeLoadingBypass();

    document.addEventListener('qe:preview-ready', () => highlightLabsInPreviewTable(), { passive: true });
}

/**
 * Konfiguruje listenery wyszukiwarki.
 */
function setupSearchListeners() {
    const debouncedSearch = debounce((query) => performSearch(query), 180);
    const debouncedLogSearch = debounce((query) => logClientEvent('search', { query }), 450);
    const debouncedPredictive = debounce((query, source) => ensurePredictiveGhostController().update(query, { source }), 150);
    debouncedSearchRef = debouncedSearch;
    debouncedLogSearchRef = debouncedLogSearch;
    debouncedPredictiveRef = debouncedPredictive;

    searchInput.addEventListener('input', (e) => {
        if (!isSearchEnabled) return;
        const query = e.target.value.trim();
        debouncedPredictive(query, 'input');
        handleSearchInput(query, debouncedSearch, debouncedLogSearch);
    });

    searchInput.addEventListener('keydown', (e) => ensurePredictiveGhostController().onKeydown(e));
    searchInput.addEventListener('scroll', () => ensurePredictiveGhostController().onScroll(), { passive: true });
    searchInput.addEventListener('blur', () => ensurePredictiveGhostController().onBlur(), { passive: true });
    searchInput.addEventListener('compositionstart', () => ensurePredictiveGhostController().onCompositionStart(), { passive: true });
    searchInput.addEventListener('compositionend', () => ensurePredictiveGhostController().onCompositionEnd(searchInput.value), { passive: true });
}

/**
 * Konfiguruje listenery synchronizacji z Google Drive.
 */
function setupSyncListeners() {
    if (googleDriveButton) googleDriveButton.addEventListener('click', async () => {
        logAction('sync', { phase: 'start', source: 'toolbar' }, 'INFO');
        await handleGoogleDriveSync({ source: 'toolbar' });
    });
}

/**
 * Konfiguruje obsługę nawigacji w aplikacji.
 */
function setupNavigationListeners() {
    history.scrollRestoration = 'manual';
    ensureNavigationService().attach({ backToSearchBtn, homeLink });
    if (scheduleButton) {
        scheduleButton.addEventListener('click', async () => {
            try { await openScheduleView({ source: 'toolbar' }); } catch { }
        });
    }
    if (navRoutesButton) {
        navRoutesButton.addEventListener('click', async () => {
            try { await handlePrimaryNavButtonClick('routes', openRoutesView); } catch { }
        });
    }
    if (navDriversButton) {
        navDriversButton.addEventListener('click', async () => {
            try { await handlePrimaryNavButtonClick('drivers', openDriversView); } catch { }
        });
    }
    if (navScheduleButton) {
        navScheduleButton.addEventListener('click', async () => {
            try { await handlePrimaryNavButtonClick('schedule', openScheduleView); } catch { }
        });
    }
    if (backToSearchFromScheduleBtn) {
        backToSearchFromScheduleBtn.addEventListener('click', () => handleBackFromSchedule());
    }
    if (routesView) {
        routesView.addEventListener('click', (e) => {
            const tile = e.target.closest('.qe-tile');
            if (!tile) return;
            const fileName = String(tile.dataset.fileName || '').trim();
            if (!fileName) return;
            showFilePreview(fileName, null, { scrollToTop: true });
        });
    }
}

function ensureNavigationApplication() {
    if (navigationApplication) return navigationApplication;
    navigationApplication = createNavigationApplication({
        onLog: logAction,
        resetToInitialState,
        showFilePreview,
        showSearchView: ({ source } = {}) => { goHome(); ensurePreviewApplication().openSearch({ source: String(source || '') }); },
        showScheduleView: ({ ym, selectedIsoDate, skipPush, source } = {}) => openScheduleView({ ym: String(ym || ''), selectedIsoDate: selectedIsoDate ?? null, skipPush: Boolean(skipPush), source: String(source || '') }),
        showRoutesView: ({ skipPush, source } = {}) => openRoutesView({ skipPush: Boolean(skipPush), source: String(source || '') }),
        showDriversView: ({ skipPush, source } = {}) => openDriversView({ skipPush: Boolean(skipPush), source: String(source || '') }),
        setSearchInputValue: (value) => {
            const val = String(value ?? '');
            if (searchInput) searchInput.value = val;
            refreshDashboard();
            if (debouncedPredictiveRef?.cancel) debouncedPredictiveRef.cancel();
            const ghost = ensurePredictiveGhostController();
            if (val.trim()) {
                ghost.update(val, { source: 'programmatic' });
            } else {
                ghost.reset();
            }
        },
        performSearch: (q) => performSearch(String(q || '')),
        getIsSearchEnabled: () => Boolean(isSearchEnabled),
        clearSearchUi: () => {
            refreshDashboard();
            clearResults();
            statusIndicator.textContent = 'Dane gotowe.';
            statusIndicator.classList.remove('status--hint');
        },
        restoreSearchScroll: ({ state, source } = {}) => {
            const q = String(state?.query || '').trim();
            if (pendingResultsScrollRestore && q) pendingResultsScrollRestore.query = q;
            requestResultsScrollRestore({ reason: String(source || '') });
        },
        onPageshowRestore: () => requestResultsScrollRestore({ reason: 'pageshow' }),
        canOpenPreview: fileName => Boolean(resolveRouteKey(fileName)),
        isHomeState: () => Boolean(history.state && history.state.view === 'home' && !history.state.search && !searchInput.value),
        shouldIgnoreHomeClick: (e) => Boolean(e?.metaKey || e?.ctrlKey || e?.shiftKey || e?.altKey),
        onScrollTop: () => {
            try { if (resultsList) resultsList.scrollTo({ top: 0, left: 0, behavior: 'auto' }); } catch { try { if (resultsList) resultsList.scrollTop = 0; } catch { } }
            try { window.scrollTo({ top: 0, left: 0, behavior: 'auto' }); } catch { try { window.scrollTo(0, 0); } catch { } }
        },
        logClientEvent
    });
    return navigationApplication;
}

function ensureNavigationService() {
    if (navigationService) return navigationService;
    navigationService = createNavigationService(ensureNavigationApplication().createServiceConfig());
    return navigationService;
}

/**
 * Rejestruje globalne listenery błędów.
 */
function setupGlobalErrorListeners() {
    window.addEventListener('error', (e) => {
        const msg = e?.message ? String(e.message) : 'window.error';
        logAction('error', { message: msg }, 'ERROR');
    });
    window.addEventListener('unhandledrejection', (e) => {
        const reason = e?.reason;
        const msg = reason?.message ? String(reason.message) : (reason ? String(reason) : 'unhandledrejection');
        logAction('error', { message: msg }, 'ERROR');
    });
}

/**
 * Konfiguruje obserwatory listy wyników, aby:
 * - utrzymać poprawne wysokości sekcji kategorii (po renderze i mutacjach DOM),
 * - umożliwić deterministyczne przywrócenie scrolla po powrocie z podglądu.
 */
function setupResultsListLayoutObservers() {
    if (!resultsList) return;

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
    resultsListLayoutObservers.mutation.observe(resultsList, { childList: true, subtree: true, attributes: true });

    if (typeof ResizeObserver === 'function') {
        resultsListLayoutObservers.resize = new ResizeObserver(() => debouncedUpdate());
        resultsListLayoutObservers.resize.observe(resultsList);
    }

    debouncedUpdate();
}

/**
 * Konfiguruje obsługę przycisków kontynuacji na ekranie ładowania.
 */
function setupLoadingContinueHandlers() {
    if (loadingContinueButton) {
        loadingContinueButton.addEventListener('click', continueToApp);
    }
    if (syncGDriveButton) {
        syncGDriveButton.addEventListener('click', () => handleGoogleDriveSync({ source: 'welcome' }));
    }
}

/**
 * Backdoor deweloperski: umożliwia pominięcie „fake loading” poprzez kliknięcie w centralną część loga na ekranie ładowania.
 * Mechanizm działa wyłącznie wtedy, gdy faktyczne ładowanie danych jest zakończone, ale UI nadal symuluje domykanie progresu.
 */
function setupDeveloperFakeLoadingBypass() {
    const container = welcomeGraphic;
    if (!container || !loadingOverlay) return;

    const HIT_RADIUS_SCALE = 0.72;
    const MIN_HIT_RADIUS_PX = 10;

    const isFakeLoadingActive = () => {
        if (!loadingOverlay || loadingOverlay.classList.contains('hidden')) return false;
        if (!loadingContinueButton || !loadingContinueButton.disabled) return false;
        return isLoadingVisualFinishAllowed();
    };

    const getPulseCircleRect = () => {
        const svg = container.querySelector('svg');
        if (!svg) return null;
        const circle = svg.querySelector('circle.qe-pulse');
        if (!circle) return null;
        const rect = circle.getBoundingClientRect();
        if (!rect || rect.width <= 0 || rect.height <= 0) return null;
        return rect;
    };

    container.addEventListener('pointerdown', (e) => {
        if (!isFakeLoadingActive()) return;
        if (!e.isTrusted) return;
        if (e.pointerType === 'mouse' && typeof e.button === 'number' && e.button !== 0) return;

        const rect = getPulseCircleRect();
        if (!rect) return;

        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const baseRadius = Math.min(rect.width, rect.height) / 2;
        const hitRadius = Math.max(MIN_HIT_RADIUS_PX, baseRadius * HIT_RADIUS_SCALE);

        const dx = e.clientX - cx;
        const dy = e.clientY - cy;
        if ((dx * dx + dy * dy) > (hitRadius * hitRadius)) return;

        e.preventDefault();
        e.stopPropagation();
        continueToApp();
    }, { passive: false });
}

//////////////////////////////////////////////////
// OBSŁUGA ŁADOWANIA I PARSOWANIA ARKUSZY (SheetJS)
//////////////////////////////////////////////////

/**
 * Ładuje wszystkie pliki z bazy danych.
 */
async function loadAllFiles({ fullReload, showProgress } = { fullReload: false, showProgress: false }) {
    if (isLoading) return;
    isLoading = true;
    const loadStart = performance.now();

    try {
        await loadScheduleFiles({ fullReload, showProgress });
        const routeRecords = await getRouteFileRecords();
        refreshRouteMetaIndex(routeRecords);
        const spreadsheetFiles = routeRecords.map(record => record.key);
        if (fullReload) resetAppData();
        dataStore.rebuildRouteFileIndex(routeRecords);
        fileCountSpan.textContent = String(routeRecords.length);
        const filesToLoad = fullReload ? spreadsheetFiles : spreadsheetFiles.filter((fileName) => !dataStore.hasLoadedFile(fileName));
        if (showProgress) updateLoadingProgressStart(filesToLoad.length);

        if (filesToLoad.length > 0) {
            await processFilesWithConcurrency(filesToLoad, showProgress);
            statusIndicator.textContent = loadErrors.length > 0 ? `Dane gotowe (błędy: ${loadErrors.length}).` : 'Dane gotowe.';
        } else {
            statusIndicator.textContent = 'Dane aktualne.';
        }

        schedulePredictiveIndexRebuild({ reason: 'load_all_files_done' });
        const activeQuery = String(dataStore.getLastQuery() || '').trim();
        if (isSearchEnabled && activeQuery.length >= 3) {
            performSearch(activeQuery);
        }
    } catch (error) {
        handleLoadError(error, showProgress);
        if (showProgress) throw error;
    } finally {
        finalizeLoad(loadStart, showProgress);
    }
}

/**
 * Pobiera listę plików tras (arkuszy) z bazy danych.
 * Pliki grafiku są celowo pomijane, aby nie zanieczyszczały indeksu wyszukiwania.
 */
async function getRouteSpreadsheetFiles() {
    const routeRecords = await getRouteFileRecords();
    refreshRouteMetaIndex(routeRecords);
    return routeRecords.map(record => record.key);
}

/**
 * Przetwarza pliki z wykorzystaniem współbieżności.
 */
async function processFilesWithConcurrency(filesToLoad, showProgress) {
    let done = 0;
    const total = filesToLoad.length;
    const concurrency = Math.max(1, Math.min(6, (navigator?.hardwareConcurrency ? Math.floor(navigator.hardwareConcurrency / 2) : 4)));
    let cursor = 0;
    
    const workers = new Array(Math.min(concurrency, total)).fill(0).map(async () => {
        while (true) {
            const i = cursor++;
            if (i >= total) break;
            const file = filesToLoad[i];
            const displayName = formatFileName(file);
            if (showProgress) setLoadingStatusText(`Wczytuję: ${displayName}`);
            try {
                await processFile(file);
                dataStore.addLoadedFile(file);
            } catch (err) {
                loadErrors.push({ fileName: String(file), message: err?.message ? String(err.message) : 'Błąd pliku' });
                logAction('load_file', { fileName: String(file), message: err?.message ? String(err.message) : 'Błąd pliku' }, 'WARN');
            } finally {
                done += 1;
                if (showProgress) setLoadingProgressPercent((done / total) * 100);
            }
        }
    });
    await Promise.all(workers);
}

/**
 * Przetwarza pojedynczy plik.
 */
async function processFile(fileName) {
    const signal = profileSignal();
    const source = await docsGetRouteSource(fileName);
    if (!source?.blob) throw new Error('Nie można odczytać pliku z /docs');
    const processor = qeGetExcelProcessor();
    signal.throwIfAborted();
    const name = routeName(fileName);
    if (!source.rawRoute) {
        const table = await processor.parseTableModelFromSource(source.blob, name);
        signal.throwIfAborted();
        publishRouteTable(fileName, table);
        return;
    }
    const workbook = await processor.readDriveWorkbook(source.blob, name, { signal });
    const table = processor.buildImportRouteModel(workbook);
    if (table.sourceSheets && source.routeBackup) {
        try {
            const { blob, name: previousName, date } = source.routeBackup;
            const previous = await processor.readDriveWorkbook(blob, previousName, { signal });
            const model = processor.buildImportRouteModel(previous);
            if (canKeepRouteMap(model)) table.mapBackup = { model, date };
        } catch (error) {
            signal.throwIfAborted();
            logAction('parse', { fileName, message: error.message }, 'WARN');
        }
    }
    signal.throwIfAborted();
    publishRouteTable(fileName, table);
}

function canKeepRouteMap(model) {
    return model?.headerMap?.ADRES != null && model.headerMap.DZIEN == null &&
        model.rows.some(row => /[^\s–—-]/.test(String(row.cells[model.headerMap.ADRES] ?? '')));
}

function publishRouteTable(fileName, tableModel) {
    searchCache?.clear();
    dataStore.setFullFileData(fileName, tableModel);
    addTableRows(tableModel, fileName);
    try {
        const payload = qeBuildPredictiveSourcePayloadFromTableModel(tableModel, fileName);
        if (payload) ensureSearchApplication().upsertPredictiveSource(fileName, payload);
    } catch { }
}

async function prepareDriveFile(file, blob, kind, signal) {
    const { name, key } = file;
    const processor = qeGetExcelProcessor();
    const workbook = await processor.readDriveWorkbook(blob, name, { signal, registrations: kind === 'driver_registrations' });
    if (kind === 'driver_contacts') {
        const service = ensureDriverContactsService();
        const contacts = service.prepareDriverContactsWorkbook(workbook, name);
        return () => {
            service.invalidateDriverContactsFile(key);
            service.publishDriverContacts(contacts, key);
        };
    }
    if (kind === 'driver_registrations') {
        const service = ensureDriverRegistrationsService();
        const registrations = service.prepareDriverRegistrationsWorkbook(workbook, name);
        return () => {
            service.invalidateDriverRegistrationsFile(key);
            service.publishDriverRegistrations(registrations, key);
        };
    }
    if (kind === 'schedule') {
        const service = ensureScheduleService();
        const schedule = await service.prepareScheduleWorkbook(workbook, name);
        return () => service.publishSchedule(schedule, key, file.driveModifiedAt);
    }

    const table = processor.buildImportRouteModel(workbook);
    let routeBackup;
    if (table.sourceSheets && file.previous?.key) {
        const previous = fullFileData[file.previous.key];
        if (previous?.mapBackup) table.mapBackup = previous.mapBackup;
        else if (!previous || canKeepRouteMap(previous)) {
            const stored = await docsGetRouteSource(file.previous.key);
            const date = file.previous.driveModifiedAt || file.previous.updatedAt;
            if (stored?.blob && !stored.rawRoute) {
                try {
                    const previousBook = await processor.readDriveWorkbook(stored.blob, file.previous.name, { signal });
                    const model = processor.buildImportRouteModel(previousBook);
                    if (canKeepRouteMap(model)) {
                        routeBackup = { blob: stored.blob, name: file.previous.name, date };
                        table.mapBackup = { model, date };
                    }
                } catch (error) {
                    signal.throwIfAborted();
                    if (canKeepRouteMap(previous)) throw error;
                }
            }
        }
    }
    return {
        rawRoute: Boolean(table.sourceSheets),
        routeBackup,
        publish() {
            routeMetaByKey.set(key, { name, category: resolveStoredRouteCategory(file), topLevelFolderName: file.topLevelFolderName });
            publishRouteTable(key, table);
            loadedFiles.add(key);
        }
    };
}

//////////////////////////////////////////////////
// OBSŁUGA GRAFIKU KIEROWCÓW (TRASA -> KIEROWCA)
//////////////////////////////////////////////////

function ensureScheduleService() {
    if (scheduleService) return scheduleService;
    scheduleService = createScheduleService({
        fuzzyNormalizeText,
        readWorkbook,
        sheetToMatrix: (worksheet) => qeGetExcelProcessor().sheetToMatrix(worksheet),
        getBlob: docsGetBlob,
        listFiles: docsListFiles,
        getRouteCatalog: () => buildRouteCatalogForSchedule(),
        logAction
    });
    return scheduleService;
}

function ensureDriverContactsService() {
    if (driverContactsService) return driverContactsService;
    driverContactsService = createDriverContactsService({
        listFiles: () => isDriveSourceHidden('driver_contacts') ? [] : docsListFiles(),
        getBlob: docsGetBlob,
        readWorkbook,
        sheetToMatrix: (worksheet) => qeGetExcelProcessor().sheetToMatrix(worksheet),
        logAction
    });
    return driverContactsService;
}

function ensureDriverRegistrationsService() {
    if (driverRegistrationsService) return driverRegistrationsService;
    driverRegistrationsService = createDriverRegistrationsService({
        listFiles: () => isDriveSourceHidden('driver_registrations') ? [] : docsListFiles(),
        getBlob: docsGetBlob,
        readWorkbook: (source, name) => qeGetExcelProcessor().readDriveWorkbook(source, name, { registrations: true }),
        sheetToMatrix: (worksheet) => qeGetExcelProcessor().sheetToMatrix(worksheet),
        logAction
    });
    return driverRegistrationsService;
}

function parseScheduleFileNameYearMonth(fileName) {
    return ensureScheduleService().parseScheduleFileNameYearMonth(fileName);
}

function isScheduleFileName(fileName) {
    return ensureScheduleService().isScheduleFileName(fileName);
}

async function parseScheduleSpreadsheet(source, fileName) {
    return await ensureScheduleService().parseScheduleSpreadsheet(source, fileName);
}


function invalidateScheduleFile(fileName) {
    ensureScheduleService().invalidateScheduleFile(fileName);
}

async function loadScheduleFiles({ fullReload, showProgress } = { fullReload: false, showProgress: false }) {
    return await ensureScheduleService().loadScheduleFiles({
        fullReload: Boolean(fullReload),
        showProgress: Boolean(showProgress),
        onStatusText: (text) => setLoadingStatusText(text),
        formatFileName
    });
}


function invalidateDriverContactsFile(fileName) {
    ensureDriverContactsService().invalidateDriverContactsFile(fileName);
}

async function loadDriverContactsFiles({ fullReload } = { fullReload: false }) {
    return await ensureDriverContactsService().loadDriverContactsFiles({
        fullReload: Boolean(fullReload)
    });
}


function invalidateDriverRegistrationsFile(fileName) {
    ensureDriverRegistrationsService().invalidateDriverRegistrationsFile(fileName);
}

async function loadDriverRegistrationsFiles({ fullReload } = { fullReload: false }) {
    return await ensureDriverRegistrationsService().loadDriverRegistrationsFiles({
        fullReload: Boolean(fullReload)
    });
}

function getDriverRegistrationInfoForNameOnIsoDate(driverName, isoDate) {
    if (isDriveSourceHidden('driver_registrations')) return { registration: '', sourceIsoDate: '', sourceSheetName: '' };
    return ensureDriverRegistrationsService().getRegistrationInfoForDriverNameOnIsoDate(driverName, isoDate);
}

function getDriverRegistrationForNameOnIsoDate(driverName, isoDate) {
    return getDriverRegistrationInfoForNameOnIsoDate(driverName, isoDate).registration;
}

function getDriverContactForName(driverName) {
    if (isDriveSourceHidden('driver_contacts')) return null;
    return ensureDriverContactsService().getContactForDriverName(driverName);
}

function getDriverContactsByRole(roleCategory) {
    if (isDriveSourceHidden('driver_contacts')) return [];
    return ensureDriverContactsService().getContactsByRole(roleCategory);
}

function getDriverForRouteOnDate(routeCode, date) {
    return ensureScheduleService().getDriverNamesForRouteOnDate(routeCode, date);
}

/**
 * Zwraca kierowcę dla trasy w konkretnym dniu (YYYY-MM-DD).
 * To preferowana ścieżka dla UI, bo jest niezależna od stref czasowych.
 *
 * @param {string} routeCode
 * @param {string} isoDate
 * @returns {string[] | null}
 */
function getDriverForRouteOnIsoDate(routeCode, isoDate) {
    return ensureScheduleService().getDriverNamesForRouteOnIsoDate(routeCode, isoDate);
}

function normalizeDriverDisplayName(value) {
    return utils.normalizeDriverDisplayName(value);
}

/**
 * Zwraca nazwisko kierowcy na podstawie danych z grafiku.
 *
 * Zgodnie z założeniem widoku pierwszy człon w grafiku jest źródłem prawdy
 * dla nazwiska i to po nim sortujemy oraz grupujemy kafelki.
 *
 * @param {string} driverName
 * @returns {string}
 */
function getDriverSurnameFromScheduleName(driverName) {
    const normalized = normalizeDriverDisplayName(driverName);
    if (!normalized) return '';
    const [surname = ''] = normalized.split(' ');
    return surname.trim();
}

/**
 * Buduje klucz sortowania kierowcy po nazwisku, a następnie po pełnej nazwie.
 *
 * @param {string} driverName
 * @returns {string}
 */
function buildDriverSurnameSortKey(driverName) {
    const normalized = normalizeDriverDisplayName(driverName);
    const surname = getDriverSurnameFromScheduleName(normalized);
    const surnameKey = fuzzyNormalizeText(surname);
    const fullKey = fuzzyNormalizeText(normalized);
    return `${surnameKey}||${fullKey}`;
}

/**
 * Wyznacza literę sekcji alfabetycznej na podstawie nazwiska kierowcy.
 *
 * @param {string} driverName
 * @returns {string}
 */
function buildDriverSectionLetter(driverName) {
    const surname = getDriverSurnameFromScheduleName(driverName);
    const normalized = fuzzyNormalizeText(surname);
    const letter = String(normalized.charAt(0) || '').toUpperCase();
    return /^[A-Z]$/.test(letter) ? letter : '#';
}

const DRIVER_ROLE_SECTION_CONFIG = Object.freeze([
    { key: 'szef', singular: 'Szef', plural: 'Szefowie' },
    { key: 'kierownik', singular: 'Kierownik', plural: 'Kierownicy' },
    { key: 'koordynator', singular: 'Koordynator', plural: 'Koordynatorzy' },
    { key: 'dyspozytor', singular: 'Dyspozytor', plural: 'Dyspozytorzy' }
]);
const DRIVER_SECTION_STORAGE_PREFIX = 'qe:driverSectionCollapsed:';

function getDriverRoleSectionTitle(roleKey, count) {
    const config = DRIVER_ROLE_SECTION_CONFIG.find((item) => item.key === String(roleKey ?? '').trim());
    if (!config) return '';
    return Number(count) === 1 ? config.singular : config.plural;
}

/**
 * Buduje pełny klucz pamięci dla stanu zwinięcia sekcji w widoku `KIEROWCY`.
 *
 * @param {string} sectionKey
 * @returns {string}
 */
function buildDriverSectionStorageKey(sectionKey) {
    return `${DRIVER_SECTION_STORAGE_PREFIX}${String(sectionKey ?? '').trim()}`;
}

/**
 * Sprawdza, czy wskazana sekcja widoku `KIEROWCY` jest zwinięta.
 *
 * @param {string} sectionKey
 * @returns {boolean}
 */
function isDriverSectionCollapsed(sectionKey) {
    const key = String(sectionKey ?? '').trim();
    if (!key) return false;
    return storageGet(buildDriverSectionStorageKey(key)) === '1';
}

/**
 * Zapamiętuje stan zwinięcia sekcji widoku `KIEROWCY`.
 *
 * @param {string} sectionKey
 * @param {boolean} collapsed
 * @returns {void}
 */
function setDriverSectionCollapsed(sectionKey, collapsed) {
    const key = String(sectionKey ?? '').trim();
    if (!key) return;
    storageSet(buildDriverSectionStorageKey(key), collapsed ? '1' : '0');
}

/**
 * Nakłada wspólny stan rozwinięcia na sekcję kierowców i synchronizuje atrybuty A11Y.
 *
 * @param {HTMLButtonElement | null} toggleEl
 * @param {HTMLElement | null} contentEl
 * @param {boolean} collapsed
 * @param {{ animate?: boolean }} [options]
 * @returns {void}
 */
function applyDriverSectionCollapsedState(toggleEl, contentEl, collapsed, { animate = false } = {}) {
    if (!(toggleEl instanceof HTMLButtonElement) || !(contentEl instanceof HTMLElement)) return;
    contentEl.classList.add('qe-driver-group__content');
    toggleEl.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    toggleEl.classList.toggle('is-collapsed', collapsed);

    if (collapsed && activeDriverDetailsTile instanceof HTMLElement && contentEl.contains(activeDriverDetailsTile)) {
        activeDriverDetailsTile = null;
        activeDriverDetailsClose = null;
    }

    const height = contentEl.scrollHeight;
    const reduceMotion = prefersReducedMotion();

    if (!animate || reduceMotion) {
        contentEl.classList.toggle('is-collapsed', collapsed);
        contentEl.hidden = collapsed;
        contentEl.style.setProperty('--qe-driver-group-max', collapsed ? '0px' : `${height}px`);
        if (!collapsed) contentEl.style.removeProperty('--qe-driver-group-max');
        return;
    }

    const previousCleanup = contentEl.__qeDriverGroupTransitionCleanup;
    if (typeof previousCleanup === 'function') {
        try { previousCleanup(); } catch { }
    }

    contentEl.hidden = false;
    contentEl.classList.remove('is-collapsed');

    if (!collapsed) {
        contentEl.style.setProperty('--qe-driver-group-max', '0px');
        window.requestAnimationFrame(() => {
            const nextHeight = contentEl.scrollHeight;
            contentEl.style.setProperty('--qe-driver-group-max', `${nextHeight}px`);
            const onEnd = (event) => {
                if (event?.propertyName !== 'max-height') return;
                contentEl.removeEventListener('transitionend', onEnd);
                contentEl.style.removeProperty('--qe-driver-group-max');
                contentEl.__qeDriverGroupTransitionCleanup = null;
            };
            contentEl.__qeDriverGroupTransitionCleanup = () => {
                contentEl.removeEventListener('transitionend', onEnd);
                contentEl.__qeDriverGroupTransitionCleanup = null;
            };
            contentEl.addEventListener('transitionend', onEnd);
        });
        return;
    }

    contentEl.style.setProperty('--qe-driver-group-max', `${height}px`);
    void contentEl.offsetHeight;
    contentEl.classList.add('is-collapsed');
    const onEnd = (event) => {
        if (event?.propertyName !== 'max-height') return;
        contentEl.removeEventListener('transitionend', onEnd);
        contentEl.hidden = true;
        contentEl.style.setProperty('--qe-driver-group-max', '0px');
        contentEl.__qeDriverGroupTransitionCleanup = null;
    };
    contentEl.__qeDriverGroupTransitionCleanup = () => {
        contentEl.removeEventListener('transitionend', onEnd);
        contentEl.__qeDriverGroupTransitionCleanup = null;
    };
    contentEl.addEventListener('transitionend', onEnd);
    contentEl.style.setProperty('--qe-driver-group-max', '0px');
}

/**
 * Buduje klikany nagłówek sekcji w widoku `KIEROWCY` i podpina zapis stanu.
 *
 * @param {{ title: string, sectionKey: string, controlsId: string, contentEl: HTMLElement | null, modifierClass?: string }} params
 * @returns {HTMLButtonElement}
 */
function createDriverSectionToggle({ title, sectionKey, controlsId, contentEl, modifierClass = '' }) {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = ['qe-driver-group__toggle', modifierClass].filter(Boolean).join(' ');
    toggle.setAttribute('aria-controls', String(controlsId ?? '').trim());

    const label = document.createElement('span');
    label.className = 'qe-driver-group__toggle-label';
    label.textContent = String(title ?? '').trim() || 'Sekcja';

    const chevron = document.createElement('span');
    chevron.className = 'qe-driver-group__toggle-chevron';
    chevron.setAttribute('aria-hidden', 'true');

    toggle.append(chevron, label);

    const syncState = (collapsed, options) => applyDriverSectionCollapsedState(toggle, contentEl, collapsed, options);
    syncState(isDriverSectionCollapsed(sectionKey), { animate: false });

    toggle.addEventListener('click', () => {
        const nextCollapsed = toggle.getAttribute('aria-expanded') === 'true';
        setDriverSectionCollapsed(sectionKey, nextCollapsed);
        syncState(nextCollapsed, { animate: true });
    });

    return toggle;
}

/**
 * Rozwija sekcję sterującą wskazaną zawartością, np. gdy aplikacja przewija do konkretnego kierowcy.
 *
 * @param {HTMLElement | null} contentEl
 * @returns {void}
 */
function ensureDriverSectionExpandedForContent(contentEl) {
    if (!(contentEl instanceof HTMLElement) || !contentEl.id || !(driversView instanceof HTMLElement)) return;
    const toggles = driversView.querySelectorAll('.qe-driver-group__toggle[aria-controls]');
    for (const toggle of toggles) {
        if (!(toggle instanceof HTMLButtonElement)) continue;
        if (toggle.getAttribute('aria-controls') !== contentEl.id) continue;
        if (toggle.getAttribute('aria-expanded') === 'true') return;
        toggle.click();
        return;
    }
}

function ensureDriverRoleSectionsContainer() {
    if (!driversView) return null;
    let container = driversView.querySelector('.qe-role-sections');
    if (!(container instanceof HTMLElement)) {
        container = document.createElement('div');
        container.className = 'qe-role-sections';
    }

    const driversGridEl = driversView.querySelector('#drivers-grid');
    if (driversGridEl?.parentNode === driversView) {
        driversView.insertBefore(container, driversGridEl.nextSibling);
    } else {
        const header = driversView.querySelector('.qe-view-header');
        if (header?.parentNode === driversView) {
            driversView.insertBefore(container, header.nextSibling);
        } else {
            driversView.appendChild(container);
        }
    }

    return container;
}

function cleanupDriverGridInteractions(rootEl) {
    if (!(rootEl instanceof HTMLElement)) return;
    if (activeDriverDetailsTile instanceof HTMLElement && rootEl.contains(activeDriverDetailsTile)) {
        activeDriverDetailsTile = null;
        activeDriverDetailsClose = null;
    }
    const containers = [rootEl, ...rootEl.querySelectorAll('.qe-driver-sections, .qe-driver-role-grid')];
    for (const container of containers) {
        if (!(container instanceof HTMLElement)) continue;
        const controller = driverGridInteractionControllers.get(container);
        if (!controller) continue;
        try { controller.abort(); } catch { }
        driverGridInteractionControllers.delete(container);
    }
}

/**
 * Normalizuje listę dzisiejszych tokenów grafiku widocznych w kafelku kierowcy.
 *
 * Zachowujemy kolejność z komórki grafiku, ale usuwamy duplikaty powstałe przy
 * składaniu modelu z kilku źródeł.
 *
 * @param {Array<{ kind?: 'route'|'marker', code?: string, isoDate?: string, category?: string, isAvailable?: boolean, meaning?: string }>} tokens
 * @returns {Array<{ kind: 'route'|'marker', code: string, isoDate: string, category?: string, isAvailable?: boolean, meaning?: string }>}
 */
function normalizeDriverTileScheduleTokens(tokens) {
    const list = Array.isArray(tokens) ? tokens : [];
    const normalized = [];
    const seen = new Set();

    for (const token of list) {
        const kind = token?.kind === 'marker' ? 'marker' : 'route';
        const code = String(token?.code ?? '').trim();
        const isoDate = String(token?.isoDate ?? '').trim();
        const category = kind === 'route' ? String(token?.category ?? '').trim().toUpperCase() : '';
        const meaning = kind === 'marker' ? String(token?.meaning ?? '').trim() : '';
        const isAvailable = kind === 'route' ? token?.isAvailable !== false : false;
        if (!code) continue;

        const identity = `${kind}:${code}:${isoDate}:${category}:${isAvailable ? '1' : '0'}:${meaning}`;
        if (seen.has(identity)) continue;
        seen.add(identity);

        normalized.push(kind === 'marker'
            ? Object.freeze({ kind, code, isoDate, meaning })
            : Object.freeze({ kind, code, isoDate, category, isAvailable }));
    }

    return normalized;
}

function buildDriverTileModel(label, phones, registration, roleCategory = '', roleNote = '', todayScheduleTokens = []) {
    const nextTodayScheduleTokens = normalizeDriverTileScheduleTokens(todayScheduleTokens);
    const nextRegistrationInfo = normalizeDriverTileRegistrationInfo(registration);

    return {
        label: normalizeDriverDisplayName(label),
        phones: Array.isArray(phones)
            ? phones.map((phone) => ({
                phoneDisplay: String(phone?.phoneDisplay ?? '').trim(),
                phoneHref: String(phone?.phoneHref ?? '').trim()
            })).filter((phone) => phone.phoneDisplay)
            : [],
        registration: nextRegistrationInfo.registration,
        registrationInfo: nextRegistrationInfo,
        hasContact: Array.isArray(phones) && phones.length > 0,
        roleCategory: String(roleCategory ?? '').trim(),
        roleNote: String(roleNote ?? '').trim(),
        todayScheduleTokens: nextTodayScheduleTokens
    };
}

/**
 * Normalizuje metadane rejestracji widoczne w kafelku kierowcy.
 *
 * @param {unknown} registrationInfo
 * @returns {{ registration: string, sourceIsoDate: string, tooltipText: string, tooltipTone: string, ariaLabel: string }}
 */
function normalizeDriverTileRegistrationInfo(registrationInfo) {
    const isObject = registrationInfo && typeof registrationInfo === 'object';
    const normalized = {
        registration: isObject
            ? String(registrationInfo?.registration ?? '').trim()
            : String(registrationInfo ?? '').trim(),
        sourceIsoDate: isObject ? String(registrationInfo?.sourceIsoDate ?? '').trim() : '',
        tooltipText: isObject ? String(registrationInfo?.tooltipText ?? '').trim() : '',
        tooltipTone: isObject ? String(registrationInfo?.tooltipTone ?? '').trim() : '',
        ariaLabel: isObject ? String(registrationInfo?.ariaLabel ?? '').trim() : ''
    };

    if (normalized.tooltipTone !== 'current' && normalized.tooltipTone !== 'stale') {
        normalized.tooltipTone = normalized.tooltipText ? 'current' : '';
    }

    return normalized;
}

/**
 * Wybiera lepszy wariant metadanych rejestracji przy scalaniu duplikatów kafelków.
 *
 * Preferowany jest wariant:
 * - z niepustą rejestracją,
 * - oznaczony jako aktualny,
 * - z nowszą datą źródłową.
 *
 * @param {unknown} currentInfo
 * @param {unknown} nextInfo
 * @returns {{ registration: string, sourceIsoDate: string, tooltipText: string, tooltipTone: string, ariaLabel: string }}
 */
function choosePreferredDriverTileRegistrationInfo(currentInfo, nextInfo) {
    const current = normalizeDriverTileRegistrationInfo(currentInfo);
    const next = normalizeDriverTileRegistrationInfo(nextInfo);

    if (!current.registration) return next;
    if (!next.registration) return current;

    const currentRank = current.tooltipTone === 'current' ? 2 : 1;
    const nextRank = next.tooltipTone === 'current' ? 2 : 1;
    if (nextRank > currentRank) return next;
    if (currentRank > nextRank) return current;
    if (next.sourceIsoDate > current.sourceIsoDate) return next;
    return current;
}

/**
 * Scala zduplikowane modele kafelków kierowców po tej samej, znormalizowanej nazwie.
 *
 * Dzięki temu widok `KIEROWCY` pozostaje odporny na duplikaty pochodzące
 * z różnych grafików lub wariantów zapisu tej samej osoby.
 *
 * @param {Array<{ label?: string, phones?: Array<{ phoneDisplay?: string, phoneHref?: string }>, registration?: string, registrationInfo?: { registration?: string, sourceIsoDate?: string, tooltipText?: string, tooltipTone?: string, ariaLabel?: string }, roleCategory?: string, roleNote?: string, todayScheduleTokens?: Array<{ kind?: 'route'|'marker', code?: string, isoDate?: string, category?: string, isAvailable?: boolean, meaning?: string }> }>} items
 * @returns {Array<{ label: string, phones: Array<{ phoneDisplay: string, phoneHref: string }>, registration: string, registrationInfo: { registration: string, sourceIsoDate: string, tooltipText: string, tooltipTone: string, ariaLabel: string }, hasContact: boolean, roleCategory: string, roleNote: string, todayScheduleTokens: Array<{ kind: 'route'|'marker', code: string, isoDate: string, category?: string, isAvailable?: boolean, meaning?: string }> }>}
 */
function dedupeDriverTileModels(items) {
    const list = Array.isArray(items) ? items : [];
    const mergedByLabel = new Map();

    for (const item of list) {
        const nextModel = buildDriverTileModel(
            item?.label,
            item?.phones,
            item?.registration,
            item?.roleCategory,
            item?.roleNote,
            item?.todayScheduleTokens
        );
        const label = String(nextModel?.label ?? '').trim();
        if (!label) continue;

        const currentModel = mergedByLabel.get(label);
        if (!currentModel) {
            mergedByLabel.set(label, nextModel);
            continue;
        }

        const phonesByIdentity = new Map();
        for (const phone of [...currentModel.phones, ...nextModel.phones]) {
            const phoneDisplay = String(phone?.phoneDisplay ?? '').trim();
            const phoneHref = String(phone?.phoneHref ?? '').trim();
            const phoneIdentity = `${phoneDisplay}::${phoneHref}`;
            if (!phoneDisplay || phonesByIdentity.has(phoneIdentity)) continue;
            phonesByIdentity.set(phoneIdentity, { phoneDisplay, phoneHref });
        }

        mergedByLabel.set(label, buildDriverTileModel(
            label,
            Array.from(phonesByIdentity.values()),
            choosePreferredDriverTileRegistrationInfo(currentModel.registrationInfo, nextModel.registrationInfo),
            currentModel.roleCategory || nextModel.roleCategory,
            currentModel.roleNote || nextModel.roleNote,
            normalizeDriverTileScheduleTokens([
                ...currentModel.todayScheduleTokens,
                ...nextModel.todayScheduleTokens
            ])
        ));
    }

    return Array.from(mergedByLabel.values());
}

/**
 * Rozdziela nazwę kierowcy na dwa wiersze:
 * - pierwszy wiersz: nazwisko,
 * - drugi wiersz: pozostałe człony (najczęściej imię).
 *
 * @param {string} driverName
 * @returns {{ surname: string, givenNames: string }}
 */
function splitDriverNameForTile(driverName) {
    const normalized = normalizeDriverDisplayName(driverName);
    if (!normalized) return { surname: '', givenNames: '' };
    const [surname = '', ...rest] = normalized.split(' ');
    return {
        surname: surname.trim(),
        givenNames: rest.join(' ').trim()
    };
}

/**
 * Zwraca modyfikator rozmiaru typografii dla nazwy kierowcy tak,
 * aby utrzymać jednolitą szerokość kafelków bez łamania słów.
 *
 * @param {string} driverName
 * @returns {''|'qe-driver-tile__title--compact'|'qe-driver-tile__title--dense'}
 */
function getDriverTileNameSizeModifier(driverName) {
    const { surname, givenNames } = splitDriverNameForTile(driverName);
    const longestLineLength = Math.max(
        String(surname || '').length,
        String(givenNames || '').length
    );

    if (longestLineLength >= 19) return 'qe-driver-tile__title--dense';
    if (longestLineLength >= 16) return 'qe-driver-tile__title--compact';
    return '';
}

/**
 * Wyznacza docelową szerokość kafelka dla całego zestawu kierowców
 * na podstawie najdłuższego wiersza nazwy.
 *
 * @param {Array<{ label?: string }>} items
 * @returns {string}
 */
function estimateDriverSectionTileWidth(items) {
    const list = dedupeDriverTileModels(items);
    let longestLineChars = 16;

    for (const item of list) {
        const { surname, givenNames } = splitDriverNameForTile(String(item?.label ?? ''));
        longestLineChars = Math.max(
            longestLineChars,
            String(surname || '').length,
            String(givenNames || surname || '').length
        );
    }

    const clampedChars = Math.max(18, Math.min(longestLineChars + 6, 38));
    return `max(16rem, calc(${clampedChars}ch + 2.75rem))`;
}

/**
 * Zwraca krótką etykietę roli do badge w panelu szczegółów.
 *
 * @param {string} roleCategory
 * @returns {string}
 */
function getDriverRoleBadgeLabel(roleCategory) {
    const title = getDriverRoleSectionTitle(roleCategory, 1);
    return String(title ?? '').trim();
}

function buildDriverBadgesHtml(driverNames, { interactive = false } = {}) {
    const names = Array.isArray(driverNames) ? driverNames.map(normalizeDriverDisplayName).filter(Boolean) : [];
    if (names.length === 0) return '';
    const parts = [];
    for (let i = 0; i < names.length; i++) {
        if (i > 0) parts.push('<span class="result-driver-sep">i/lub</span>');
        if (interactive) {
            parts.push(
                `<button type="button" class="result-driver-badge result-driver-badge--interactive" data-driver-name="${escapeHtml(names[i])}" aria-label="Otwórz kierowcę ${escapeHtml(names[i])}">` +
                `${escapeHtml(names[i])}</button>`
            );
        } else {
            parts.push(`<span class="result-driver-badge">${escapeHtml(names[i])}</span>`);
        }
    }
    return parts.join('');
}

/**
 * Zapamiętuje kierowcę, którego kafelek należy otworzyć po wyrenderowaniu widoku `KIEROWCY`.
 *
 * @param {string} driverName
 * @returns {void}
 */
function queueDriverTileReveal(driverName) {
    const normalizedName = normalizeDriverDisplayName(driverName);
    const lookupKey = utils.buildNormalizedDriverLookupKey(normalizedName);
    if (!normalizedName || !lookupKey) return;
    pendingDriverTileReveal = {
        driverName: normalizedName,
        lookupKey,
        requestedAt: Date.now()
    };
}

/**
 * Otwiera i chwilowo podświetla kafelek kierowcy po przejściu z podglądu trasy.
 *
 * @param {HTMLElement | null} rootEl
 * @returns {boolean}
 */
function revealPendingDriverTile(rootEl) {
    if (!(rootEl instanceof HTMLElement) || !pendingDriverTileReveal?.lookupKey) return false;
    const lookupKey = String(pendingDriverTileReveal.lookupKey || '').trim();
    if (!lookupKey) return false;

    const driverTiles = rootEl.querySelectorAll('.qe-driver-tile[data-driver-lookup-key]');
    let targetTile = null;
    for (const tile of driverTiles) {
        if (!(tile instanceof HTMLElement)) continue;
        if (String(tile.dataset.driverLookupKey || '').trim() === lookupKey) {
            targetTile = tile;
            break;
        }
    }
    if (!(targetTile instanceof HTMLElement)) return false;

    const controlledContent = targetTile.closest('.qe-driver-group__content');
    if (controlledContent instanceof HTMLElement) ensureDriverSectionExpandedForContent(controlledContent);

    const trigger = targetTile.querySelector('.qe-driver-tile__trigger');
    targetTile.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });

    window.setTimeout(() => {
        if (trigger instanceof HTMLButtonElement && !targetTile.classList.contains('is-open')) {
            trigger.click();
        }
        targetTile.classList.remove('qe-driver-tile--flash');
        void targetTile.offsetWidth;
        targetTile.classList.add('qe-driver-tile--flash');
        try { trigger?.focus?.({ preventScroll: true }); } catch { }
        window.setTimeout(() => targetTile?.classList.remove('qe-driver-tile--flash'), 1800);
    }, 40);

    pendingDriverTileReveal = null;
    return true;
}

/**
 * Otwiera widok kierowców na wskazanej osobie na podstawie kliknięcia badge'a w podglądzie trasy.
 *
 * @param {string} driverName
 * @returns {Promise<void>}
 */
async function openDriverFromPreviewBadge(driverName) {
    const normalizedName = normalizeDriverDisplayName(driverName);
    if (!normalizedName) return;
    queueDriverTileReveal(normalizedName);
    await openDriversView({ source: 'preview_driver_badge', targetDriverName: normalizedName });
}

/**
 * Automatycznie odświeża dane i aktywny widok aplikacji w miejscu po synchronizacji z dyskiem.
 * Zapobiega konieczności odświeżania całej strony (Ctrl+F5) lub przełączania nawigacji.
 */
async function refreshAppDataAndActiveViewInPlace() {
    try {
        const routeRecords = await getRouteFileRecords();
        refreshRouteMetaIndex(routeRecords);
        dataStore.rebuildRouteFileIndex(routeRecords);
        fileCountSpan.textContent = String(routeRecords.length);

        const activeView = String(currentVisibleView || 'home');

        // 1. Odświeżenie widoku grafiku jeśli kontroler został utworzony
        if (scheduleController) {
            const allFiles = await docsListFiles();
            const scheduleFileNames = Array.isArray(allFiles)
                ? allFiles.map(f => String(f?.name ?? '')).filter(n => isScheduleFileName(n))
                : [];

            const monthEntries = [];
            const uniqueMonthKeys = [];
            for (const name of scheduleFileNames) {
                const meta = ensureScheduleService().parseScheduleFileNameYearMonth(name);
                if (!meta) continue;
                if (!uniqueMonthKeys.includes(meta.key)) {
                    uniqueMonthKeys.push(meta.key);
                    monthEntries.push({ key: meta.key, label: meta.displayLabel });
                }
            }
            uniqueMonthKeys.sort();
            monthEntries.sort((a, b) => a.key.localeCompare(b.key));

            const savedState = typeof scheduleController.getViewState === 'function' ? scheduleController.getViewState() : null;
            scheduleController.setAvailableMonthsList(monthEntries);
            if (savedState?.monthKey && typeof scheduleController.restoreViewState === 'function') {
                scheduleController.restoreViewState(savedState);
            }
        }

        // 2. Odświeżenie widoków Trasy lub Pracownicy w miejscu
        if (activeView === 'routes') {
            await openRoutesView({ skipPush: true, source: 'auto_refresh' });
        } else if (activeView === 'drivers') {
            await openDriversView({ skipPush: true, source: 'auto_refresh' });
        } else if (activeView === 'preview' && !resolveRouteKey(lastPreviewState?.fileName)) {
            goHome();
            ensureNavigationService().replaceHome();
        }

        // 3. Wyniki wyszukiwania
        const q = String(dataStore.getLastQuery() || '').trim();
        if (q.length >= 3 && Boolean(isSearchEnabled)) {
            performSearch(q);
        }
    } catch (err) {
        logAction('sync', { phase: 'auto_refresh_error', message: err?.message ? String(err.message) : 'Błąd odświeżenia danych' }, 'WARN');
    }
}

/**
 * Finalizuje import plików po synchronizacji z Google Drive.
 * To wydzielony wariant wspólny dla ścieżki synchronizacji, po usunięciu importu lokalnego.
 *
 * @param {{ files?: string[], records?: number, errors?: number }} summary
 * @param {number} before
 * @returns {Promise<void>}
 */
async function finalizeImportedFiles(summary, before) {
    const after = Number(allData.length) || 0;
    const base = summary && typeof summary === 'object' ? summary : { files: [], records: 0, errors: 0 };
    base.records = Math.max(0, after - (Number(before) || 0));

    try { if (uploadProgress) uploadProgress.value = 100; } catch { }
    try { logAction('import', { files: base.files?.length || 0, records: base.records, errors: base.errors }, 'INFO'); } catch { }
    try { displayImportSummary(base); } catch { }
    try { fileCountSpan.textContent = String((await getRouteFileRecords()).length); } catch { }
    try { setSearchEnabled(after > 0); } catch { }

    // Automatyczne odświeżenie danych i aktualnego widoku bez przeładowania strony
    await refreshAppDataAndActiveViewInPlace();

    try { schedulePredictiveIndexRebuild({ reason: 'drive_sync_done' }); } catch { }
}

//////////////////////////////////////////////////
// OBSŁUGA IMPORTU GRAFIKU Z GOOGLE DRIVE
//////////////////////////////////////////////////

async function switchDriveProfile(token, signal) {
    const id = await driveProfile(token, signal);
    signal.throwIfAborted();
    if (isLoading) throw new Error('Zaczekaj na zakończenie wczytywania plików.');
    if (!activateProfile(id)) return;

    routeMetaByKey.clear();

    primaryNavTransitionToken++;
    clearTimeout(qePredictiveAcceptWriteTimer);
    qePredictiveAcceptWriteTimer = null;
    qePredictiveAcceptStats = null;
    cancelResultsScrollRestore();
    pendingResultsScrollRestore = null;
    lastHomeResetTs = 0;
    resetToInitialState({ source: 'account' });
    ensureNavigationService().replaceHome();
    lastScheduleViewState = null;
    lastPreviewState = null;
    scheduleController?.resetViewState();
    scheduleController?.setAvailableMonthsList([]);
    scheduleService = driverContactsService = driverRegistrationsService = null;
    driversView?.querySelector('.qe-role-sections')?.replaceChildren();
    for (const id of ['drivers-grid', 'schedule-table-body', 'schedule-table-header',
        'routes-standard-grid', 'routes-evening-grid', 'routes-weekend-grid']) {
        document.getElementById(id)?.replaceChildren();
    }
    searchApplication = searchOrchestrator = null;
    searchCache.clear();
    predictiveSuggestionsCache.clear();
    resetAppData();
    setSearchEnabled(false);
    fileCountSpan.textContent = '0';
    searchResultsSortMode = storageGet(SEARCH_RESULTS_SORT_MODE_STORAGE_KEY) === SEARCH_RESULTS_SORT_MODE_TIME
        ? SEARCH_RESULTS_SORT_MODE_TIME : SEARCH_RESULTS_SORT_MODE_ALPHANUM;
    if (searchSortToggle) searchSortToggle.checked = searchResultsSortMode === SEARCH_RESULTS_SORT_MODE_TIME;
    refreshDashboard();
    await loadAllFiles({ fullReload: true, showProgress: true });
    setSearchEnabled(allData.length > 0);
    refreshDashboard();
}


function isDriveSourceHidden(kind) {
    return storageGet('driveAccess:' + kind) === 'denied';
}

// An online denial hides this source in this profile, including after reload.
// Its stored workbook is retained and can be restored by a validated download.
function setDriveSourceAccess(kind, readable) {
    if (kind !== 'driver_contacts' && kind !== 'driver_registrations') return;
    if (readable) {
        if (isDriveSourceHidden(kind)) storageSet('driveAccess:' + kind, 'allowed');
        return;
    }
    if (isDriveSourceHidden(kind)) return;
    storageSet('driveAccess:' + kind, 'denied');
    hideDriveSourceView(kind);
}

function hideDriveSourceView(kind) {
    if (kind === 'driver_contacts') driverContactsService = null;
    else driverRegistrationsService = null;
    document.getElementById('drivers-grid')?.replaceChildren();
    driversView?.querySelector('.qe-role-sections')?.replaceChildren();
    lastHomeResetTs = 0;
    resetToInitialState({ source: 'drive_access' });
}

window.addEventListener('storage', event => {
    if (event.newValue !== 'denied') return;
    const kind = ['driver_contacts', 'driver_registrations'].find(source =>
        event.key === settingKey('driveAccess:' + source));
    if (kind && isDriveSourceHidden(kind)) hideDriveSourceView(kind);
});

function ensureDriveUnifiedSyncApplication() {
    if (driveUnifiedSyncApplication) return driveUnifiedSyncApplication;

    let sources;

    driveUnifiedSyncApplication = createDriveUnifiedSyncApplication({
        getApi: () => qeGetDriveService(),
        selectProfile: switchDriveProfile,
        getProfile: () => ({ name: databaseName(), signal: profileSignal() }),
        requiresSourceRefresh: isDriveSourceHidden,
        onSourceAccess: setDriveSourceAccess,
        onSyncAttempt(status) {
            storageSet('syncAttempt', JSON.stringify({ at: Date.now(), status }));
            refreshDashboard();
        },
        onSyncSuccess() {
            storageSet('syncAt', String(Date.now()));
            refreshDashboard();
        },
        async loadSources(signal) { sources = await getDriveSources(signal); },
        getFolderIdRoutes: () => sources.ROUTES_FOLDER_ID,
        getFolderIdSchedule: () => sources.DRIVE_SCHEDULE_FOLDER_ID,
        getDriverContactsFileId: () => sources.DRIVE_DRIVER_CONTACTS_FILE_ID,
        getDriverRegistrationsFileId: () => sources.DRIVE_DRIVER_REGISTRATIONS_FILE_ID,
        parseScheduleMetaStrictXlsx: (name) => ensureScheduleService().parseScheduleFileNameYearMonthStrictXlsx(name),
        toTitleCase,
        maxImportBytes: MAX_IMPORT_BYTES,
        listDbFiles: () => docsListFiles(),
        deleteDbFiles: (names, options) => docsDeleteFiles(names, options),
        putDbBlob: (name, blob, meta) => docsPutBlob(name, blob, {
            driveModifiedAt: meta?.driveModifiedAt ?? null,
            driveFileId: meta?.driveFileId,
            adoptedLegacy: meta?.adoptedLegacy,
            expected: meta?.expected,
            rawRoute: meta?.rawRoute,
            routeBackup: meta?.routeBackup,
            sourceKind: String(meta?.sourceKind ?? '').trim() || 'route',
            topLevelFolderName: meta?.topLevelFolderName ?? '',
            routeCategory: mapTopLevelRouteFolderToCategory(meta?.topLevelFolderName)
        }),
        removeFileData,
        onDocumentAdopted: (previous, key) => dashboard?.replaceReference(previous.key, key, previous.name),
        isScheduleFileName,
        invalidateScheduleFile,
        invalidateDriverContactsFile,
        invalidateDriverRegistrationsFile,
        prepareFile: prepareDriveFile,
        async rebuildCommittedIndex() {
            await loadAllFiles({ fullReload: true, showProgress: true });
            await loadDriverContactsFiles({ fullReload: true });
            await loadDriverRegistrationsFiles({ fullReload: true });
        },
        loadedFiles,
        getAllDataLength: () => allData.length,
        finalizeImport: (summary, before) => finalizeImportedFiles(summary, before),
        logAction,
        escapeHtml,
        buildConnectingModalHtml: buildDriveConnectingModalHtml,
        buildNoChangesModalHtml: buildDriveNoChangesModalHtml,
        buildDeletionConfirmationModalHtml: buildDriveDeletionConfirmationModalHtml,
        buildChangesModalHtml: (changed) => ensureDriveChangesModalController().buildChangesModalHtml(changed),
        showModal: (title, content, actions) => showModal(title, content, actions),
        hideModal: () => hideModal(),
        setLoadingStatusText: (text) => {
            setLoadingStatusText(text);
            if (String(text || '').trim() === 'Dane aktualne.') {
                if (statusIndicator) statusIndicator.textContent = 'Dane aktualne.';
            }
        },
        setUploadStatusText: (text, opts) => setUploadStatusText(text, opts),
        setUploadProgressValue: (v) => { if (uploadProgress) uploadProgress.value = Number(v) || 0; },
        setLoadingProgress: (value, metaText) => {
            if (loadingProgressBar) loadingProgressBar.value = Number(value) || 0;
            if (loadingProgressMeta && metaText) loadingProgressMeta.textContent = String(metaText);
        },
        setUploadUiVisible: (visible, total) => {
            if (visible) {
                uploadProgressContainer?.classList.remove('hidden');
                if (uploadProgress) uploadProgress.value = 0;
                setUploadStatusText(`Google Drive: synchronizacja ${Number(total) || 0} plik(ów)...`, { animate: false });
                return;
            }
            window.setTimeout(() => uploadProgressContainer?.classList.add('hidden'), 900);
        },
        setButtonsBusy: (busy) => setGoogleDriveSyncButtonsBusy(Boolean(busy)),
        initChangesModal: (files, token) => ensureDriveChangesModalController().init({
            files,
            token,
            onOpenDiff: (change, context) => openDriveXlsxDiffPreview(change, context)
        }),
        formatFileName,
        isWelcomeVisible: () => ensureWelcomeLoadingOverlayController().isVisible(),
        prepareWelcomeProgressList: () => ensureWelcomeLoadingOverlayController().prepareWelcomeProgressList(),
        createWelcomeItem: (name) => ensureWelcomeProgressRenderer().createItem(name),
        appendWelcomeItem: (item) => { if (welcomeProgressList && item) welcomeProgressList.appendChild(item); },
        scrollWelcomeItemIntoView: (item) => { try { item?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }); } catch { } },
        updateWelcomeItem: (item, percent, label, opts) => ensureWelcomeProgressRenderer().updateItem(item, percent, label, opts),
        shouldDeferWelcomeUpdates: () => ensureWelcomeLoadingOverlayController().shouldDeferWelcomeUpdates(),
        runWithConcurrency
    });

    return driveUnifiedSyncApplication;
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
    const files = await docsListFiles();
    const routeRecords = Array.isArray(files)
        ? files.filter(f => {
            const name = String(f?.name ?? '').trim();
            const lower = name.toLowerCase();
            const isSpreadsheet = lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv');
            const sourceKind = String(f?.sourceKind ?? '').trim();
            const isDriverContacts = sourceKind === DRIVER_CONTACTS_SOURCE_KIND;
            const isDriverRegistrations = sourceKind === DRIVER_REGISTRATIONS_SOURCE_KIND;
            return Boolean(name) && isSpreadsheet && (sourceKind === 'route' ||
                (!sourceKind && !isScheduleFileName(name))) && !isDriverContacts && !isDriverRegistrations;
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

/**
 * Odczytuje skoroszyt z różnych źródeł danych.
 */
async function readWorkbook(source, fileName) {
    return await qeGetExcelProcessor().readWorkbook(source, fileName);
}

/**
 * Przełącza stan „zajętości” przycisków Google Drive, aby uniknąć uruchamiania wielu synchronizacji równocześnie.
 */
function setGoogleDriveSyncButtonsBusy(loading) {
    const isLock = Boolean(loading);
    if (isLock) googleDriveSyncBusyLocks += 1;
    else googleDriveSyncBusyLocks = Math.max(0, googleDriveSyncBusyLocks - 1);

    const effectiveBusy = googleDriveSyncBusyLocks > 0;
    const busy = String(effectiveBusy);
    if (googleDriveButton) { googleDriveButton.setAttribute('aria-busy', busy); googleDriveButton.disabled = effectiveBusy; }
    if (syncGDriveButton) { syncGDriveButton.setAttribute('aria-busy', busy); syncGDriveButton.disabled = effectiveBusy; }
}

let driveChangesModalController = null;
let xlsxDiffModalController = null;
let driveXlsxDiffPreviewSeq = 0;

function ensureDriveChangesModalController() {
    if (driveChangesModalController) return driveChangesModalController;
    driveChangesModalController = createDriveChangesModalController({
        modalOverlay,
        modalContent,
        setElementHtml,
        prefersReducedMotion,
        formatFileName
    });
    return driveChangesModalController;
}

/**
 * Zapewnia kontroler drugiego modala z podgladem roznic XLSX.
 *
 * @returns {{ openLoading: Function, showDiff: Function, showError: Function, close: Function }}
 */
function ensureXlsxDiffModalController() {
    if (xlsxDiffModalController) return xlsxDiffModalController;
    xlsxDiffModalController = createXlsxDiffModalController({
        modalController: ensureModalController(),
        formatFileName,
        escapeHtml,
        onClose: () => { driveXlsxDiffPreviewSeq += 1; }
    });
    return xlsxDiffModalController;
}

/**
 * Otwiera drugi modal z lazy-generowanym diffem XLSX dla wskazanego pliku.
 *
 * @param {{ name?: string, xlsxDiff?: any, xlsxDiffPromise?: Promise<any> }} change
 * @param {{ token?: string }} [opts]
 * @returns {Promise<void>}
 */
async function openDriveXlsxDiffPreview(change, { token } = {}) {
    const fileName = String(change?.name || '').trim();
    if (!fileName) return;

    const seq = ++driveXlsxDiffPreviewSeq;
    ensureXlsxDiffModalController().openLoading(fileName);

    try {
        const diff = change?.xlsxDiff || await resolveDriveXlsxDiff(change, token);
        if (seq !== driveXlsxDiffPreviewSeq) return;
        ensureXlsxDiffModalController().showDiff(fileName, diff);
    } catch (err) {
        if (seq !== driveXlsxDiffPreviewSeq) return;
        ensureXlsxDiffModalController().showError(fileName);
        logAction('sync', {
            phase: 'xlsx_diff_error',
            fileName,
            message: err?.message ? String(err.message) : 'Nie udało się wygenerować diffu XLSX'
        }, 'WARN');
    }
}

/**
 * Generuje i cache'uje diff XLSX dla zmodyfikowanego pliku z Google Drive.
 *
 * @param {{ id?: string, name?: string, xlsxDiff?: any, xlsxDiffPromise?: Promise<any> }} change
 * @param {string} token
 * @returns {Promise<any>}
 */
async function resolveDriveXlsxDiff(change, token) {
    if (change?.xlsxDiff) return change.xlsxDiff;
    if (change?.xlsxDiffPromise) return await change.xlsxDiffPromise;

    const fileName = String(change?.name || '').trim();
    const fileId = String(change?.id || '').trim();
    const safeToken = String(token || '').trim();
    if (!fileName) throw new Error('Brak nazwy pliku dla diffu XLSX.');
    if (!fileId) throw new Error(`Brak identyfikatora Google Drive dla pliku "${fileName}".`);
    if (!safeToken) throw new Error('Brak tokenu Google Drive dla podgladu diffu.');

    const signal = profileSignal();
    change.xlsxDiffPromise = (async () => {
        const localBlob = await docsGetBlob(change.previous?.key);
        if (!localBlob) throw new Error(`Brak lokalnej wersji pliku "${fileName}" w IndexedDB.`);

        const remoteBuffer = await qeGetDriveService().downloadFileArrayBuffer(fileId, safeToken, {
            maxBytes: MAX_IMPORT_BYTES, signal
        });
        const diff = await buildSimpleXlsxDiff({
            fileName,
            oldSource: localBlob,
            oldFileName: change.previous?.name,
            newSource: remoteBuffer,
            signal
        });
        change.xlsxDiff = diff;
        return diff;
    })().finally(() => {
        try { delete change.xlsxDiffPromise; } catch { change.xlsxDiffPromise = null; }
    });

    return await change.xlsxDiffPromise;
}

function buildDriveConnectingModalHtml(stageText) {
    const stage = escapeHtml(String(stageText || '').trim() || 'Łączenie z Google Drive...');
    return `<div class="qe-drive-connecting"><div class="qe-spinner" aria-hidden="true"></div><div class="qe-drive-connecting-title">${stage}</div><div class="qe-drive-connecting-sub">To może potrwać kilka sekund. Nie zamykaj aplikacji.</div><div class="qe-indeterminate" aria-hidden="true"><div class="qe-indeterminate-bar"></div></div></div>`;
}

function buildDriveNoChangesModalHtml() {
    return `<div class="qe-drive-modal qe-drive-modal--ok"><div class="qe-drive-summary"><strong>Dane aktualne.</strong> Nie wykryto zmian w folderze Google Drive od ostatniej synchronizacji.</div></div>`;
}

/**
 * Buduje modal potwierdzający lokalne usunięcie plików,
 * które nie istnieją już na Google Drive.
 *
 * @param {Array<{ name?: string }>} files
 * @returns {string}
 */
function buildDriveDeletionConfirmationModalHtml(files) {
    const list = Array.isArray(files) ? files : [];
    const items = list
        .map((file) => {
            const name = String(file?.name || '').trim();
            if (!name) return '';
            return `<li class="qe-drive-delete-item">${escapeHtml(formatFileName(name))}</li>`;
        })
        .filter(Boolean)
        .join('');

    const count = items ? list.length : 0;
    return `<div class="qe-drive-modal qe-drive-modal--warn"><div class="qe-drive-summary"><strong>Potwierdź lokalne usunięcie.</strong> Poniższe pliki nie istnieją już na Google Drive i zostaną skasowane z lokalnej bazy aplikacji:</div><ul class="qe-drive-delete-list">${items}</ul><div class="qe-drive-question">Usunąć lokalnie ${escapeHtml(count)} plik(ów) i kontynuować synchronizację?</div></div>`;
}


/**
 * Obsługuje synchronizację z Google Drive (folder stały).
 */
async function handleGoogleDriveSync({ source } = {}) {
    const src = source || 'unknown';
    await ensureDriveUnifiedSyncApplication().start({ source: src });
}

//////////////////////////////////////////////////
// GŁÓWNA LOGIKA PRZETWARZANIA DANYCH
//////////////////////////////////////////////////

/**
 * Dodaje wiersze tabeli do globalnego zbioru allData.
 */
function addTableRows(tableModel, fileName) {
    if (!tableModel || !Array.isArray(tableModel.rows)) return 0;
    const existingKeys = new Set(allData.map(d => `${d.fileName}:${d.rowIndex}`));
    const normalizedRows = [];
    for (const row of tableModel.rows) {
        const key = `${fileName}:${row.originalRowIndex}`;
        if (existingKeys.has(key)) continue;
        const normalizedRow = createNormalizedRow(row, tableModel, fileName);
        if (normalizedRow) normalizedRows.push(normalizedRow);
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
    const searchableText = `${displayText} ${routeName(fileName)} ${row.cells.join(' ')}`;
    return {
        fileName: fileName,
        rowIndex: row.originalRowIndex,
        sourceRowIndex: row.sourceRowIndex,
        sheetName: row.sheetName,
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
    if (trimmed.length >= 3) {
        const renderedMatchesQuery = String(lastRenderedSearch?.query || '').trim() === trimmed;
        const renderedMatchesData = Number(lastRenderedSearch?.dataRevision) === dataStore.getRevision();
        const lastMatchesQuery = String(dataStore.getLastQuery() || '').trim() === trimmed;
        const hasRenderedDom = Boolean(resultsList && resultsList.childElementCount > 0);
        if (renderedMatchesQuery && renderedMatchesData && lastMatchesQuery && currentResults.length > 0 && hasRenderedDom) {
            if (statusIndicator) statusIndicator.textContent = 'Dane gotowe.';
            return;
        }
    }
    await ensureSearchApplication().search(trimmed);
}

function ensureSearchApplication() {
    if (searchApplication) return searchApplication;
    const signal = profileSignal();
    searchApplication = createSearchApplication({
        signal,
        createOrchestrator: () => {
            if (searchOrchestrator) return searchOrchestrator;
            searchOrchestrator = createSearchOrchestrator({
                signal,
                getAllData: () => allData,
                searchEngine: qeGetSearchEngine(),
                searchCache,
                predictiveSuggestionsCache,
                getRouteCategoriesFromFileName: getRouteCategoriesForFile,
                formatRouteNameForResults,
                normalizeText,
                fuzzyNormalizeText,
                predictiveIndexMode: 'trie',
                getPredictiveAcceptCount: (fuzzyKey) => qeGetPredictiveAcceptCount(fuzzyKey),
                logAction
            });
            return searchOrchestrator;
        },
        setStatusText: (text) => { if (statusIndicator) statusIndicator.textContent = String(text ?? ''); },
        setStatusHint: (isHint) => {
            if (!statusIndicator) return;
            statusIndicator.classList.toggle('status--hint', Boolean(isHint));
        },
        setLastQuery: (q) => { dataStore.setLastQuery(q); },
        setMatchedResults: (results) => { dataStore.setMatchedResults(results); },
        setCurrentResults: (results) => {
            const list = Array.isArray(results) ? results : [];
            const sorted = sortSearchResultGroups(list, { mode: searchResultsSortMode, now: new Date(), formatRouteNameForResults });
            dataStore.setCurrentResults(sorted);
        },
        renderResults: async (q) => { await renderResults(String(q || ''), { signal }); },
        handleShortQuery: handleSearchShortQuery,
        handleNoResults: handleNoSearchResults,
        handleError: handleSearchError,
        logAction
    });
    return searchApplication;
}

//////////////////////////////////////////////////
// FUNKCJE POMOCNICZE BIZNESOWE
//////////////////////////////////////////////////

/**
 * Sprawdza, czy wiersz pasuje do reguł "laboratorium".
 */
function rowMatchesKeyLab(text) {
    return qeGetSearchEngine().rowMatchesKeyLab(text, compiledKeyLabTokenSets);
}

/**
 * Kompiluje zestawy tokenów dla laboratoriów.
 */
function compileKeyLabTokenSets() {
    const compiled = qeGetSearchEngine().compileKeyLabTokenSets(qeGetSearchEngine().KEY_LAB_TOKEN_SETS);
    compiledKeyLabTokenSets = compiled;
    if (appState?.search) appState.search.compiledKeyLabTokenSets = compiled;
}

/**
 * Usuwa dane powiązane z konkretnym plikiem.
 */
function removeFileData(fileName) {
    const safe = String(fileName || '');
    if (!safe) return;
    dataStore.removeDataForFile(safe);
    searchCache?.clear();
    routeMetaByKey.delete(safe);
    loadErrors = loadErrors.filter(e => e?.fileName !== safe);
    try { ensureSearchApplication().removePredictiveSource(safe); } catch { }
}

/**
 * Resetuje kluczowe dane aplikacji.
 */
function resetAppData() {
    searchCache?.clear();
    dataStore.resetDataRuntimeState();
    loadErrors = [];
    try { ensureDriverContactsService().clearCache(); } catch { }
    try { schedulePredictiveIndexRebuild({ reason: 'full_reload_force' }); } catch { }
}

//////////////////////////////////////////////////
// FUNKCJE RENDERUJĄCE UI
//////////////////////////////////////////////////

/**
 * Renderuje listę wyników wyszukiwania.
 */
async function renderResults(query, { append = false, startIndex = 0, signal = profileSignal() } = {}) {
    const reduceMotion = prefersReducedMotion();
    await prepareResultsListDom(resultsList, { append, reduceMotion, exitClass: 'qe-results-exiting', exitDelayMs: 160, signal });
    if (signal.aborted) return;

    if (currentResults.length === 0) {
        handleNoResultsToRender();
        requestResultsScrollRestore({ reason: 'render_results_empty' });
        return;
    }
    updateResultsCountInfo();

    const shouldAnimateEnter = !reduceMotion;
    const sections = ensureResultsCategoryController().ensureSections({ animate: shouldAnimateEnter && !append });
    const renderer = ensureResultsRenderer();
    for (let index = startIndex; index < currentResults.length; index++) {
        const group = currentResults[index];
        const cats = Array.isArray(group?.categories) && group.categories.length > 0 ? group.categories : ['STANDARD'];
        const uniqueCats = Array.from(new Set(cats.map(c => String(c || '').trim()).filter(Boolean)));
        const targetCats = uniqueCats.length > 0 ? uniqueCats : ['STANDARD'];
        for (const category of targetCats) {
            const section = sections.get(category);
            if (section) renderer.appendGroup(section.inner || section.body, group, index, query);
        }
    }

    ensureResultsCategoryController().updateCounts(sections, currentResults);
    ensureResultsCategoryController().syncHeights(sections);
    if (!append && startIndex === 0) {
        dataStore.setLastRenderedSearch(query, dataStore.getRevision());
    }
    window.requestAnimationFrame(() => {
        if (signal.aborted) return;
        try { syncRouteCategorySectionHeights(sections); } catch { }
        requestResultsScrollRestore({ reason: 'render_results' });
    });
}

function cssEscapeAttrValue(value) {
    const v = String(value ?? '');
    if (typeof CSS !== 'undefined' && CSS && typeof CSS.escape === 'function') return CSS.escape(v);
    return v.replace(/["\\\]]/g, '\\$&');
}

function findResultRowElement(fileName, rowIndex) {
    if (!resultsList) return null;
    const safeName = String(fileName ?? '');
    const idx = Number(rowIndex);
    if (!safeName || !Number.isFinite(idx)) return null;
    const selector = `.result-row[data-file-name="${cssEscapeAttrValue(safeName)}"][data-row-index="${String(idx)}"]`;
    try { return resultsList.querySelector(selector); } catch { return null; }
}

function clearActiveResultRow() {
    if (!resultsList) return;
    const active = resultsList.querySelectorAll('.result-row--active');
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
    if (!pendingResultsScrollRestore || !resultsList) return true;

    const expectedQuery = String(pendingResultsScrollRestore.query || '').trim();
    const currentQuery = String(dataStore.getLastQuery() || '').trim();
    if (expectedQuery && currentQuery && expectedQuery !== currentQuery) {
        pendingResultsScrollRestore = null;
        return true;
    }

    const rowEl = findResultRowElement(pendingResultsScrollRestore.fileName, pendingResultsScrollRestore.rowIndex);
    if (!rowEl) return false;

    const details = rowEl.closest('details');
    if (details) details.open = true;
    clearActiveResultRow();
    try { rowEl.classList.add('result-row--active'); } catch { }

    const rowRect = rowEl.getBoundingClientRect();
    const containerRect = resultsList.getBoundingClientRect();
    const currentScrollTop = Number(resultsList.scrollTop) || 0;
    const rowTopInContainer = (rowRect.top - containerRect.top) + currentScrollTop;
    const savedOffset = Number(pendingResultsScrollRestore.rowOffsetTop);
    const savedScrollTop = Number(pendingResultsScrollRestore.scrollTop);

    let desiredScrollTop = Number.isFinite(savedOffset)
        ? (rowTopInContainer - savedOffset)
        : (Number.isFinite(savedScrollTop) ? savedScrollTop : 0);

    const maxScrollTop = Math.max(0, resultsList.scrollHeight - resultsList.clientHeight);
    desiredScrollTop = Math.min(Math.max(0, desiredScrollTop), maxScrollTop);

    try { resultsList.scrollTop = desiredScrollTop; } catch { }

    try {
        if (Number.isFinite(pendingResultsScrollRestore.viewportY)) {
            window.scrollBy({top:rowEl.getBoundingClientRect().top - pendingResultsScrollRestore.viewportY, behavior:'instant'});
        }
        const afterRowRect = rowEl.getBoundingClientRect();
        const afterContainerRect = resultsList.getBoundingClientRect();
        const margin = 10;
        const isVisible = afterRowRect.top >= afterContainerRect.top + margin && afterRowRect.bottom <= afterContainerRect.bottom - margin;
        if (!isVisible && typeof rowEl.scrollIntoView === 'function') rowEl.scrollIntoView({ block: 'nearest' });
    } catch { }

    pendingResultsScrollRestore = null;
    return true;
}

/**
 * Próbuje przywrócić scroll listy wyników po powrocie z podglądu.
 * Mechanizm odpala się wielokrotnie w `requestAnimationFrame`, aby poczekać na render DOM po `popstate`.
 *
 * @param {{ reason?: string }} [opts]
 */
function requestResultsScrollRestore(opts = {}) {
    if (!pendingResultsScrollRestore || !resultsList) return;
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
            pendingResultsScrollRestore = null;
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
    if (!resultsList) return;
    const safeName = String(fileName ?? '');
    const idx = Number(rowIndex);
    if (!safeName || !Number.isFinite(idx)) return;

    cancelResultsScrollRestore();

    const scrollTop = Number(resultsList.scrollTop) || 0;
    let rowOffsetTop = 0;
    try {
        if (anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
            const rowRect = anchorEl.getBoundingClientRect();
            const containerRect = resultsList.getBoundingClientRect();
            const off = rowRect.top - containerRect.top;
            if (Number.isFinite(off)) rowOffsetTop = off;
        }
    } catch { }

    pendingResultsScrollRestore = {
        query: String(dataStore.getLastQuery() || '').trim(),
        fileName: safeName,
        rowIndex: idx,
        scrollTop,
        rowOffsetTop,
        viewportY: anchorEl?.getBoundingClientRect().top,
        ts: Date.now()
    };

    const rowEl = anchorEl && anchorEl.classList && anchorEl.classList.contains('result-row')
        ? anchorEl
        : findResultRowElement(safeName, idx);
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
    return storageGet(`${ROUTE_CATEGORY_STORAGE_PREFIX}${cat}`) === '1';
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
    try { backToSearchBtn?.focus?.({ preventScroll: true }); } catch { }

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

/**
 * Wyświetla widok podglądu pełnej tabeli pliku.
 *
 * @param {string} fileName
 * @param {number|null} highlightRowIndex
 * @param {{ skipPush?: boolean, contextIsoDate?: (string|null), scrollToTop?: boolean }} [options]
 * @returns {void}
 */
function showFilePreview(reference, highlightRowIndex, options = {}) {
    const fileName = resolveRouteKey(reference);
    if (!fileName) return;
    const opts = options || {};
    const skipPush = opts.skipPush === true;
    const contextIsoDate = opts.contextIsoDate ?? null;
    const scrollToTop = opts.scrollToTop === true;

    trackVisibleView('preview');
    rememberRoute(fileName);
    if (scheduleView) scheduleView.classList.add('view-hidden');
    if (routesView) routesView.classList.add('view-hidden');
    if (driversView) driversView.classList.add('view-hidden');
    setPrimaryNavActive(null);
    ensurePreviewApplication().openPreview({
        fileName: String(fileName || ''),
        rowIndex: Number.isInteger(highlightRowIndex) ? highlightRowIndex : null,
        contextIsoDate,
        skipPush
    });
    
    // Jeśli zażądano przewinięcia, wykonaj scroll strony na samą górę.
    if (scrollToTop || !Number.isInteger(highlightRowIndex)) scrollDocumentToTop();
    if (opts.map) document.querySelector('.qe-map-tabs [value=map]')?.click();
}

function ensurePreviewApplication() {
    if (previewApplication) return previewApplication;
    previewApplication = createPreviewApplication({
        getTableModel: (name) => fullFileData[String(name || '')],
        pushPreview: ({ fileName, rowIndex, contextIsoDate }) => ensureNavigationService().pushPreview({ fileName, rowIndex, contextIsoDate }),
        setLastPreviewState: (s) => { lastPreviewState = s; },
        showPreview: ({ fileName, tableModel, highlightRowIndex, contextIsoDate }) => ensurePreviewController().showPreview({ fileName, tableModel, highlightRowIndex, contextIsoDate }),
        showSearch: () => ensurePreviewController().showSearch(),
        queuePreviewReadyEvent,
        logClientEvent
    });
    return previewApplication;
}

/**
 * Aktualizuje informację o liczbie znalezionych wyników.
 */
function updateResultsCountInfo() {
    updateResultsCountInfoDom(resultsInfo, { matchedCount: matchedResults.length, loadedFileCount: loadedFiles.size });
}

/**
 * Wyświetla systemowy modal z opcjami.
 */
function showModal(title, content, actions = []) {
    ensureModalController().show(title, content, actions);
}

/**
 * Ukrywa aktualnie wyświetlany modal.
 */
function hideModal() {
    ensureModalController().hide();
}

function qeBuildModalTitleHtml(title) {
    const safe = escapeHtml(String(title ?? ''));
    const hasDrive = safe.includes('Google Drive');
    const html = hasDrive ? safe.replaceAll('Google Drive', '<span class="qe-modal-gdrive">Google Drive</span>') : safe;
    return { html, hasDrive };
}

function ensureModalController() {
    if (modalController) return modalController;
    modalController = createModalController({
        modalOverlay,
        modalTitle,
        modalContent,
        modalActions,
        buildTitleHtml: qeBuildModalTitleHtml,
        setElementHtml,
        clearElement,
        onBeforeHide: () => ensureDriveChangesModalController().teardown()
    });
    return modalController;
}

function ensurePreviewController() {
    if (previewController) return previewController;
    previewController = createPreviewController({
        searchView,
        filePreviewView,
        previewMeta,
        previewFileName,
        tableHeader: previewTableHeader,
        tableBody: previewTableBody,
        formatFileName,
        getRouteCategoriesFromFileName: getRouteCategoriesForFile,
        extractRouteCodeFromFileName,
        getDriverForRouteOnDate,
        getDriverForRouteOnIsoDate,
        buildDriverBadgesHtml,
        onDriverBadgeClick: (driverName) => {
            openDriverFromPreviewBadge(driverName).catch(() => { });
        }
    });
    return previewController;
}

function ensureScheduleController() {
    if (scheduleController) return scheduleController;
    scheduleController = createScheduleController({
        scheduleView,
        tableContainer: scheduleTableContainer,
        tableHeaderRow: scheduleTableHeader,
        tableBody: scheduleTableBody,
        monthSelect: scheduleMonthSelect,
        monthTriggerBtn: scheduleMonthTrigger,
        monthTriggerLabelEl: scheduleMonthTriggerLabel,
        monthToggleBtn: scheduleMonthToggle,
        monthOptionsEl: scheduleMonthOptions,
        selectedDayEl: scheduleSelectedDay,
        subtitleEl: scheduleSubtitle,
        prevMonthBtn: schedulePrevMonthBtn,
        nextMonthBtn: scheduleNextMonthBtn,
        todayBtn: scheduleTodayBtn,
        fullscreenBtn: scheduleFullscreenToggleBtn,
        driverFilterInput: scheduleDriverFilter,
        driverFilterToggleBtn: scheduleDriverFilterToggle,
        driverFilterOptionsEl: scheduleDriverFilterOptions,
        routeFilterInput: scheduleRouteFilter,
        routeFilterToggleBtn: scheduleRouteFilterToggle,
        routeFilterOptionsEl: scheduleRouteFilterOptions,
        clearFiltersBtn: scheduleClearFiltersBtn,
        getMonthScheduleTable: (year, month) => ensureScheduleService().getMonthScheduleTable(year, month),
        markerMeanings: (qeConstants && qeConstants.SCHEDULE_MARKER_MEANINGS && typeof qeConstants.SCHEDULE_MARKER_MEANINGS === 'object')
            ? qeConstants.SCHEDULE_MARKER_MEANINGS
            : {},
        isRouteAvailable: (routeCode) => routeFileIndexByCode.has(normalizeRouteCodeForLookup(routeCode)),
        onOpenRoute: ({ routeCode, isoDate }) => openRouteFromSchedule(routeCode, isoDate),
        storageGet,
        storageSet
    });
    return scheduleController;
}

function ensureResultsCategoryController() {
    if (resultsCategoryController) return resultsCategoryController;
    resultsCategoryController = createResultsCategoryController({
        resultsList,
        categories: ROUTE_CATEGORIES_ORDER,
        getCollapsed: isRouteCategoryCollapsed,
        setCollapsed: (category, collapsed) => {
            const cat = String(category || '').trim();
            if (!cat) return;
            storageSet(`${ROUTE_CATEGORY_STORAGE_PREFIX}${cat}`, collapsed ? '1' : '0');
        },
        prefersReducedMotion,
        onLayout: () => requestResultsScrollRestore({ reason: 'results_category_layout' })
    });
    return resultsCategoryController;
}

function ensureResultsRenderer() {
    if (resultsRenderer) return resultsRenderer;
    resultsRenderer = createResultsRenderer({
        getModel: key => fullFileData[key],
        getRouteName: routeName,
        category: name => toTitleCase(getRouteCategoriesForFile(name)[0]),
        formatRouteNameForResults,
        extractRouteCodeFromFileName,
        getDriverForRouteOnDate,
        buildDriverBadgesHtml,
        escapeHtml,
        setElementHtml,
        rowMatchesKeyLab,
        toTitleCase,
        highlightText,
        isEmptyCell
    });
    return resultsRenderer;
}

function ensureWelcomeProgressRenderer() {
    if (welcomeProgressRenderer) return welcomeProgressRenderer;
    welcomeProgressRenderer = createWelcomeProgressRenderer({
        formatFileName,
        escapeHtml,
        setElementHtml
    });
    return welcomeProgressRenderer;
}

function ensureImportSummaryRenderer() {
    if (importSummaryRenderer) return importSummaryRenderer;
    importSummaryRenderer = createImportSummaryRenderer({ formatFileName, escapeHtml, now: () => Date.now() });
    return importSummaryRenderer;
}

function ensureLogoRenderer() {
    if (logoRenderer) return logoRenderer;
    logoRenderer = createLogoRenderer({
        setElementSvg,
        buildQuickEvoLogoSvg,
        startLogoOrbitInContainer
    });
    return logoRenderer;
}

/**
 * Wyświetla podsumowanie po zakończeniu importu.
 */
function displayImportSummary(summary) {
    setElementHtml(resultsInfo, ensureImportSummaryRenderer().buildHtml(summary));
}

/**
 * Podświetla laboratoria w tabeli podglądu.
 */
function highlightLabsInPreviewTable() {
    highlightLabsInPreviewTableDom({
        tbody: previewTableBody,
        getLabLabel: (text) => searchEngine.getLabLabel(text, compiledKeyLabTokenSets)
    });
}

function startLoadingScreen() {
    ensureWelcomeLoadingOverlayController().start();
}

function stopLoadingScreen() {
    ensureWelcomeLoadingOverlayController().stop();
}

function setLoadingProgressPercent(percent, { force = false } = {}) {
    ensureWelcomeLoadingOverlayController().setProgressPercent(percent, { force });
}

function setLoadingStatusText(text) {
    ensureWelcomeLoadingOverlayController().setStatusText(text);
}

function showLoadingError(message) {
    ensureWelcomeLoadingOverlayController().showError(message);
}

function prepareManualContinue() {
    ensureWelcomeLoadingOverlayController().prepareManualContinue();
}

/**
 * Włącza lub wyłącza wyszukiwarkę.
 * Gdy wyszukiwarka zostaje wyłączona, czyści stan predykcyjnych podpowiedzi ghost.
 */
function setSearchEnabled(enabled) {
    isSearchEnabled = enabled; searchInput.disabled = !enabled;
    searchInput.setAttribute('aria-disabled', (!enabled).toString());
    if (!enabled) {
        if (debouncedPredictiveRef?.cancel) debouncedPredictiveRef.cancel();
        try { ensurePredictiveGhostController().reset(); } catch { }
    }
}

/**
 * Czyści wyniki wyszukiwania oraz resetuje nakładkę podpowiedzi ghost.
 */
function clearResults() {
    if (debouncedPredictiveRef?.cancel) debouncedPredictiveRef.cancel();
    dataStore.clearLastQuery();
    dataStore.clearMatchedResults();
    dataStore.clearCurrentResults();
    dataStore.resetLastRenderedSearch();
    clearElement(resultsList);
    resultsInfo.textContent = '';
    clearActiveResultRow();
    cancelResultsScrollRestore();
    pendingResultsScrollRestore = null;
    try { ensurePredictiveGhostController().reset(); } catch { }
}

/**
 * Obsługuje brak wyników wyszukiwania.
 */
function handleNoSearchResults() {
    resultsInfo.textContent = 'Brak wyników.'; statusIndicator.textContent = 'Dane gotowe.';
}

/**
 * Obsługuje brak wyników do wyrenderowania.
 */
function handleNoResultsToRender() {
    resultsInfo.textContent = 'Brak wyników.';
}

/**
 * Obsługuje błąd wyszukiwania.
 */
function handleSearchError(err) {
    console.error('Search error:', err); logAction('search_error', { message: err.message }, 'ERROR');
    statusIndicator.textContent = 'Błąd wyszukiwania.'; resultsInfo.textContent = 'Wystąpił błąd podczas przeszukiwania danych.';
}

/**
 * Obsługuje błąd ładowania danych.
 */
function handleLoadError(error, showProgress) {
    statusIndicator.textContent = 'Błąd ładowania.';
    if (showProgress) showLoadingError('Błąd ładowania danych.');
    logAction('load', { message: error?.message ? String(error.message) : 'Błąd ładowania' }, 'ERROR');
}

/**
 * Kończy proces ładowania danych.
 */
function finalizeLoad(loadStart, showProgress) {
    isLoading = false;
    if (showProgress) {
        setLoadingStatusText(loadErrors.length > 0 ? `Gotowe (błędy: ${loadErrors.length}).` : 'Gotowe.');
        setLoadingProgressPercent(100);
    }
    logAction('load', { ms: Math.round(performance.now() - loadStart), errors: loadErrors.length });
}

let uploadStatusSwapTimer = null;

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
    if (!uploadStatus) return null;

    let prefixNode = uploadStatus.querySelector('.qe-upload-status-prefix');
    let contentNode = uploadStatus.querySelector('.qe-upload-status-dynamic');

    if (prefixNode instanceof HTMLSpanElement && contentNode instanceof HTMLSpanElement) {
        return { prefixNode, contentNode };
    }

    uploadStatus.textContent = '';

    prefixNode = document.createElement('span');
    prefixNode.className = 'qe-upload-status-prefix';

    contentNode = document.createElement('span');
    contentNode.className = 'qe-upload-status-dynamic qe-text-swap-in';

    uploadStatus.append(prefixNode, contentNode);
    return { prefixNode, contentNode };
}

/**
 * Ustawia treść statusu uploadu z animacją tylko dla zmiennej części komunikatu.
 * @param {string|{prefix?: string, content?: string}} nextText
 * @param {{ animate?: boolean }} [options]
 */
function setUploadStatusText(nextText, { animate = true } = {}) {
    if (!uploadStatus) return;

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
 * Przechodzi do widoku głównego aplikacji.
 */
function continueToApp() {
    ensureLoadingApplication().continueToApp();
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

function ensureLoadingApplication() {
    if (loadingApplication) return loadingApplication;
    loadingApplication = createLoadingApplication({
        stopLoadingScreen,
        replaceHome: () => ensureNavigationService().restoreLocation(),
        getDomReadyTs: () => DOM_READY_TS,
        now: () => performance.now(),
        setTimeout: (fn, ms) => window.setTimeout(fn, ms),
        requestAnimationFrame: (fn) => window.requestAnimationFrame(fn),
        showAppShell: () => { if (appShell) { appShell.classList.remove('app-shell-hidden'); appShell.setAttribute('aria-hidden', 'false'); } },
        focusSearchIfEnabled: () => {
            // Automatyczny focus tylko na desktopie, aby zapobiec wyskakiwaniu klawiatury na mobilce
            if (isSearchEnabled && !isMobileViewport() && getCurrentViewKey() === 'search') searchInput.focus();
        }
    });
    return loadingApplication;
}

let currentActiveNavKey = null;
let isNavResizeListenerAdded = false;

function setPrimaryNavActive(activeKey) {
    const items = [
        { key: 'search', el: document.getElementById('nav-search-button') },
        { key: 'routes', el: navRoutesButton },
        { key: 'drivers', el: navDriversButton },
        { key: 'schedule', el: navScheduleButton }
    ];
    for (const it of items) {
        if (!it.el) continue;
        try { it.el.classList.remove('is-active'); } catch { }
        try { it.el.removeAttribute('aria-current'); } catch { }
    }
    const key = String(activeKey || '').trim();
    currentActiveNavKey = key || null;
    const nav = document.querySelector('.primary-nav');
    if (!key) {
        if (nav) {
            nav.style.setProperty('--nav-active-opacity', '0');
        }
        return;
    }
    const target = items.find(i => i.key === key);
    if (!target?.el) {
        if (nav) {
            nav.style.setProperty('--nav-active-opacity', '0');
        }
        return;
    }
    try { target.el.classList.add('is-active'); } catch { }
    try { target.el.setAttribute('aria-current', 'page'); } catch { }

    if (nav) {
        const offsetLeft = target.el.offsetLeft;
        const offsetWidth = target.el.offsetWidth;
        nav.style.setProperty('--nav-active-left', `${offsetLeft}px`);
        nav.style.setProperty('--nav-active-width', `${offsetWidth}px`);
        nav.style.setProperty('--nav-active-opacity', '1');
    }

    // Dodanie jednorazowego nasłuchiwania na zmianę rozmiaru okna
    if (!isNavResizeListenerAdded) {
        isNavResizeListenerAdded = true;
        window.addEventListener('resize', () => {
            if (currentActiveNavKey) {
                const activeEl = items.find(i => i.key === currentActiveNavKey)?.el;
                const navContainer = document.querySelector('.primary-nav');
                if (activeEl && navContainer) {
                    navContainer.style.setProperty('--nav-active-left', `${activeEl.offsetLeft}px`);
                    navContainer.style.setProperty('--nav-active-width', `${activeEl.offsetWidth}px`);
                }
            }
        }, { passive: true });
    }
}

/**
 * Zapisuje stan grafiku przed opuszczeniem widoku oraz śledzi,
 * z jakiego ekranu otwarto aktualny widok.
 *
 * @param {'home'|'preview'|'routes'|'drivers'|'schedule'} nextView
 */
function trackVisibleView(nextView) {
    const next = String(nextView || '').trim();
    const prev = String(currentVisibleView || '').trim();

    if (prev === 'schedule' && next !== 'schedule' && scheduleController && typeof scheduleController.getViewState === 'function') {
        try { lastScheduleViewState = scheduleController.getViewState(); } catch { }
    }

    if (next !== 'home' && next !== 'search') {
        if (debouncedPredictiveRef?.cancel) debouncedPredictiveRef.cancel();
        try { ensurePredictiveGhostController().reset(); } catch { }
    } else {
        const val = String(searchInput?.value || '').trim();
        if (!val) {
            try { ensurePredictiveGhostController().reset(); } catch { }
        }
    }

    currentViewEnteredFrom = prev;
    if (next !== prev && next !== 'preview') window.scrollTo({ top:0, behavior:'instant' });
    currentVisibleView = next || prev || 'home';
    appShell.dataset.view = currentVisibleView;
}

/**
 * Określa, czy wejście do widoku grafiku powinno odtworzyć
 * poprzedni stan po wyjściu z grafiku.
 *
 * @returns {boolean}
 */
function shouldRestoreScheduleView() {
    return currentVisibleView === 'schedule' || currentViewEnteredFrom === 'schedule';
}

/**
 * Powraca do głównego widoku wyszukiwania.
 */
function goHome() {
    trackVisibleView('home');
    if (filePreviewView) filePreviewView.classList.add('view-hidden');
    if (scheduleView) scheduleView.classList.add('view-hidden');
    if (routesView) routesView.classList.add('view-hidden');
    if (driversView) driversView.classList.add('view-hidden');
    if (searchView) searchView.classList.remove('view-hidden');
    setPrimaryNavActive('search');
    refreshDashboard();

    if (isSearchEnabled && !isMobileViewport()) searchInput.focus();
    requestResultsScrollRestore({ reason: 'go_home' });
}

let dashboard;
function setupMobileShell() {
    dashboard = createDashboard({
        getRoutes: () => fullFileData,
        getRouteName: routeName,
        getRouteFolder: key => routeMetaByKey.get(key)?.topLevelFolderName,
        resolveRouteKey,
        read: storageGet, write: storageSet,
        open: (file, options) => showFilePreview(file, null, options),
        sync: () => googleDriveButton.click(),
        today: () => openScheduleView({ source:'today', ym:buildTodayIsoDate().slice(0,7), selectedIsoDate:buildTodayIsoDate() }),
        hasSchedule: async () => {
            const month = buildTodayIsoDate().slice(0, 7);
            return (await docsListFiles()).some(f => parseScheduleFileNameYearMonth(f.name)?.key === month);
        },
        search: () => {
            primaryNavTransitionToken++;
            goHome();
            const query = searchInput.value.trim();
            ensureNavigationService().replaceHome({ search:query.length >= 3, query });
            window.scrollTo({ top:0, behavior:'instant' });
            if (isSearchEnabled) searchInput.focus({ preventScroll:true });
        }
    });
}
function refreshDashboard() { dashboard?.refresh(); }
function rememberRoute(name) { dashboard?.remember(name); }



/**
 * Kopiuje tekst do schowka, korzystając z nowoczesnego API lub fallbacku
 * opartego o tymczasowe pole tekstowe.
 *
 * @param {string} text
 * @returns {Promise<boolean>}
 */
async function copyTextToClipboard(text) {
    const safeText = String(text ?? '');
    if (!safeText) return false;

    try {
        if (navigator?.clipboard?.writeText) {
            await navigator.clipboard.writeText(safeText);
            return true;
        }
    } catch { }

    try {
        const textarea = document.createElement('textarea');
        textarea.value = safeText;
        textarea.setAttribute('readonly', 'true');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        textarea.style.pointerEvents = 'none';
        document.body.appendChild(textarea);
        textarea.select();
        textarea.setSelectionRange(0, textarea.value.length);
        const success = Boolean(document.execCommand?.('copy'));
        textarea.remove();
        return success;
    } catch {
        return false;
    }
}

/**
 * Czyści numer telefonu do postaci przeznaczonej do schowka.
 *
 * Zachowuje wyłącznie cyfry oraz ewentualny wiodący znak `+`.
 *
 * @param {string} phoneDisplay
 * @returns {string}
 */
function normalizePhoneForClipboard(phoneDisplay) {
    const raw = String(phoneDisplay ?? '').trim();
    if (!raw) return '';
    const hasLeadingPlus = raw.startsWith('+');
    const digitsOnly = raw.replace(/\D+/g, '');
    if (!digitsOnly) return hasLeadingPlus ? '+' : '';
    return hasLeadingPlus ? `+${digitsOnly}` : digitsOnly;
}

/**
 * Buduje bieżącą datę w formacie ISO (`YYYY-MM-DD`) bez zależności od stref.
 *
 * @param {Date} [date]
 * @returns {string}
 */
function buildTodayIsoDate(date = new Date()) {
    const safeDate = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
    return `${safeDate.getFullYear()}-${String(safeDate.getMonth() + 1).padStart(2, '0')}-${String(safeDate.getDate()).padStart(2, '0')}`;
}

/**
 * Formatuje datę ISO do krótkiej, czytelnej postaci dla tooltipa.
 *
 * @param {string} isoDate
 * @returns {string}
 */
function formatDriverRegistrationTooltipDate(isoDate) {
    const safeIsoDate = String(isoDate ?? '').trim();
    const match = safeIsoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return safeIsoDate;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return safeIsoDate;

    const monthNamesGenitive = [
        'Stycznia',
        'Lutego',
        'Marca',
        'Kwietnia',
        'Maja',
        'Czerwca',
        'Lipca',
        'Sierpnia',
        'Września',
        'Października',
        'Listopada',
        'Grudnia'
    ];
    const weekdayShortNames = ['Nd', 'Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'Sb'];
    const date = new Date(year, month - 1, day);
    if (Number.isNaN(date.getTime())) return safeIsoDate;

    const monthLabel = monthNamesGenitive[month - 1] || `${month}`;
    const weekdayLabel = weekdayShortNames[date.getDay()] || '';
    return `${day} ${monthLabel} ${year}${weekdayLabel ? ` (${weekdayLabel})` : ''}`;
}

/**
 * Buduje model prezentacyjny rejestracji kierowcy dla widoku kafelka.
 *
 * Tooltip porównuje datę znalezionej rejestracji do realnego dnia dzisiejszego:
 * - rejestracja z dziś lub z przyszłości jest traktowana jako aktualna,
 * - rejestracja starsza niż dziś dostaje status historyczny z datą źródłową.
 *
 * @param {{ registration?: string, sourceIsoDate?: string, sourceSheetName?: string } | string | null | undefined} registrationInfo
 * @param {string} [todayIsoDate]
 * @returns {{ registration: string, sourceIsoDate: string, tooltipText: string, tooltipTone: 'current'|'stale'|'', ariaLabel: string }}
 */
function buildDriverRegistrationDisplayModel(registrationInfo, todayIsoDate = buildTodayIsoDate()) {
    const isObject = registrationInfo && typeof registrationInfo === 'object';
    const registration = isObject
        ? String(registrationInfo?.registration ?? '').trim()
        : String(registrationInfo ?? '').trim();
    const sourceIsoDate = isObject ? String(registrationInfo?.sourceIsoDate ?? '').trim() : '';
    if (!registration) {
        return {
            registration: '',
            sourceIsoDate: '',
            tooltipText: '',
            tooltipTone: '',
            ariaLabel: 'Brak przypisanej rejestracji pojazdu'
        };
    }

    const safeTodayIsoDate = String(todayIsoDate ?? '').trim();
    const isHistorical = Boolean(sourceIsoDate && safeTodayIsoDate && sourceIsoDate < safeTodayIsoDate);
    const tooltipText = isHistorical
        ? `Na dzień ${formatDriverRegistrationTooltipDate(sourceIsoDate)}`
        : 'Aktualny';
    const tooltipTone = isHistorical ? 'stale' : 'current';
    const ariaLabel = isHistorical
        ? `Pojazd ${registration}. Na dzień ${formatDriverRegistrationTooltipDate(sourceIsoDate)}.`
        : `Pojazd ${registration}. Aktualny.`;

    return {
        registration,
        sourceIsoDate,
        tooltipText,
        tooltipTone,
        ariaLabel
    };
}

/**
 * Wyznacza datę odniesienia dla numerów rejestracyjnych w widoku kierowców.
 *
 * Logika fallbacku między miesiącami została przeniesiona do serwisu
 * rejestracji kierowców, więc warstwa UI wskazuje tylko preferowany dzień:
 * aktywnie wybrany w grafiku, ostatnio zapamiętany albo bieżący.
 *
 * @returns {string}
 */
function resolveDriverRegistrationsReferenceIsoDate() {
    const activeScheduleState = typeof scheduleController?.getViewState === 'function'
        ? scheduleController.getViewState()
        : null;
    const candidateIsoDates = [
        typeof activeScheduleState?.selectedIsoDate === 'string' ? activeScheduleState.selectedIsoDate.trim() : '',
        typeof lastScheduleViewState?.selectedIsoDate === 'string' ? lastScheduleViewState.selectedIsoDate.trim() : ''
    ].filter((iso) => /^\d{4}-\d{2}-\d{2}$/.test(iso));
    if (candidateIsoDates.length > 0) return candidateIsoDates[0];
    return buildTodayIsoDate();
}

/**
 * Zwraca opis znaczenia kodu informacyjnego z grafiku.
 *
 * Wyszukiwanie toleruje różne warianty zapisu klucza (`Dk`, `DK`, `dk`),
 * dzięki czemu badge'e specjalne mają poprawny tooltip bez duplikacji logiki.
 *
 * @param {string} markerCode
 * @returns {string}
 */
function getScheduleMarkerMeaning(markerCode) {
    const code = String(markerCode ?? '').trim();
    if (!code) return '';

    const markerMeanings = qeConstants?.SCHEDULE_MARKER_MEANINGS && typeof qeConstants.SCHEDULE_MARKER_MEANINGS === 'object'
        ? qeConstants.SCHEDULE_MARKER_MEANINGS
        : {};
    const titleCaseCode = `${code.slice(0, 1).toUpperCase()}${code.slice(1).toLowerCase()}`;
    const lookupVariants = [code, code.toUpperCase(), code.toLowerCase(), titleCaseCode];

    for (const key of lookupVariants) {
        const meaning = String(markerMeanings?.[key] ?? '').trim();
        if (meaning) return meaning;
    }

    return '';
}

/**
 * Buduje indeks wszystkich dzisiejszych kodów grafiku dla każdego kierowcy.
 *
 * Kafelek ma pokazywać pełną zawartość komórki z bieżącego dnia: prawdziwe
 * trasy oraz kody specjalne, w oryginalnej kolejności.
 *
 * @param {string} isoDate
 * @returns {Map<string, Array<{ kind: 'route'|'marker', code: string, isoDate: string, category?: string, isAvailable?: boolean, meaning?: string }>>}
 */
function buildDriverTodayScheduleIndex(isoDate) {
    const safeIsoDate = String(isoDate ?? '').trim();
    const match = safeIsoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return new Map();

    const year = Number(match[1]);
    const month = Number(match[2]);
    const table = ensureScheduleService().getMonthScheduleTable(year, month);
    const rows = Array.isArray(table?.rows) ? table.rows : [];
    if (rows.length === 0) return new Map();

    const routeIndex = new Map();
    for (const row of rows) {
        const driverName = normalizeDriverDisplayName(row?.driverName);
        if (!driverName) continue;

        const cells = Array.isArray(row?.cells) ? row.cells : [];
        const targetCell = cells.find((cell) => String(cell?.isoDate ?? '').trim() === safeIsoDate);
        const tokens = Array.isArray(targetCell?.tokens) ? targetCell.tokens : [];
        const visibleTokens = [];

        for (const token of tokens) {
            const kind = token?.kind === 'marker' ? 'marker' : 'route';
            const code = String(token?.code ?? '').trim();
            if (!code) continue;

            if (kind === 'marker') {
                visibleTokens.push(Object.freeze({
                    kind,
                    code,
                    isoDate: safeIsoDate,
                    meaning: getScheduleMarkerMeaning(code)
                }));
                continue;
            }

            visibleTokens.push(Object.freeze({
                kind,
                code,
                isoDate: safeIsoDate,
                category: String(token?.category ?? '').trim().toUpperCase(),
                isAvailable: Boolean(routeFileIndexByCode.get(normalizeRouteCodeForLookup(code)))
            }));

            if (visibleTokens.length >= 2) break;
        }

        if (visibleTokens.length === 0) continue;
        routeIndex.set(driverName, visibleTokens);
    }

    return routeIndex;
}

/**
 * Renderuje kafelki kierowców z rozwijanym panelem kontaktowym.
 *
 * Panel jest przygotowany pod dwa pola:
 * - numer telefonu,
 * - numer rejestracyjny.
 *
 * Dzięki temu w kolejnym etapie można łatwo podmienić testową rejestrację
 * na dane z osobnego pliku źródłowego bez przebudowy UI.
 *
 * @param {HTMLElement | null} containerEl
 * @param {Array<{ label?: string, phones?: Array<{ phoneDisplay?: string, phoneHref?: string }>, registration?: string, hasContact?: boolean, todayScheduleTokens?: Array<{ kind?: 'route'|'marker', code?: string, isoDate?: string, category?: string, isAvailable?: boolean, meaning?: string }> }>} items
 * @param {{ emptyText?: string, groupByLetter?: boolean }} [opts]
 * @returns {void}
 */
function renderDriverTileGrid(containerEl, items, { emptyText = 'Brak danych.', groupByLetter = true } = {}) {
    if (!containerEl) return;
    const previousController = driverGridInteractionControllers.get(containerEl);
    if (previousController) {
        try { previousController.abort(); } catch { }
        driverGridInteractionControllers.delete(containerEl);
    }
    containerEl.classList.add('qe-driver-sections');
    containerEl.classList.toggle('qe-driver-sections--inline', !groupByLetter);
    clearElement(containerEl);

    const list = Array.isArray(items) ? items : [];
    if (list.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'status status--hint';
        empty.textContent = String(emptyText || 'Brak danych.');
        containerEl.appendChild(empty);
        return;
    }

    const interactionAbortController = new AbortController();
    driverGridInteractionControllers.set(containerEl, interactionAbortController);
    const { signal } = interactionAbortController;

    /** @type {HTMLElement | null} */
    let openedTile = null;

    const setPanelInteractivity = (panelEl, enabled) => {
        if (!(panelEl instanceof HTMLElement)) return;
        try {
            if ('inert' in panelEl) panelEl.inert = !enabled;
        } catch { }
        const focusables = panelEl.querySelectorAll('button, a[href], [tabindex]');
        for (const el of focusables) {
            if (!(el instanceof HTMLElement)) continue;
            if (!enabled) {
                if (!el.dataset.qePrevTabindex) el.dataset.qePrevTabindex = String(el.getAttribute('tabindex') ?? '');
                el.setAttribute('tabindex', '-1');
            } else {
                const prev = el.dataset.qePrevTabindex;
                if (prev === '') el.removeAttribute('tabindex');
                else if (prev) el.setAttribute('tabindex', prev);
                else el.removeAttribute('tabindex');
                delete el.dataset.qePrevTabindex;
            }
        }
    };

    const setTileOpenState = (tileEl, isOpen) => {
        if (!(tileEl instanceof HTMLElement)) return;
        const trigger = tileEl.querySelector('.qe-driver-tile__trigger');
        const panel = tileEl.querySelector('.qe-driver-tile__panel');
        if (trigger instanceof HTMLElement) {
            trigger.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        }
        setPanelInteractivity(panel, isOpen);
        tileEl.classList.toggle('is-open', isOpen);
        if (!isOpen && openedTile === tileEl) openedTile = null;
        if (isOpen) openedTile = tileEl;
        if (!isOpen && activeDriverDetailsTile === tileEl) {
            activeDriverDetailsTile = null;
            activeDriverDetailsClose = null;
        }
        if (isOpen) {
            activeDriverDetailsTile = tileEl;
            activeDriverDetailsClose = () => setTileOpenState(tileEl, false);
        }
    };

    const setTileManualCloseState = (tileEl, isClosedByUser) => {
        if (!(tileEl instanceof HTMLElement)) return;
        tileEl.classList.toggle('is-manually-closed', Boolean(isClosedByUser));
    };

    const closeOpenedTile = () => {
        if (!openedTile) return;
        setTileOpenState(openedTile, false);
    };

    /**
     * Delikatnie dosuwa otwarty panel szczegółów do viewportu na desktopie.
     * Na mobile panel jest elementem flow i zwykle mieści się naturalnie w układzie.
     *
     * @param {HTMLElement} tileEl
     * @returns {void}
     */
    const ensureOpenedTilePanelVisible = (tileEl) => {
        if (!(tileEl instanceof HTMLElement)) return;
        try {
            if (globalThis.matchMedia?.('(max-width: 860px)')?.matches) return;
        } catch { }

        const scheduleScrollIntoView = () => {
            const panelEl = tileEl.querySelector('.qe-driver-tile__panel');
            if (!(panelEl instanceof HTMLElement)) return;
            const panelRect = panelEl.getBoundingClientRect();
            const viewportMargin = 16;
            const viewportTop = viewportMargin;
            const viewportBottom = Math.max(viewportMargin, window.innerHeight - viewportMargin);

            if (panelRect.bottom > viewportBottom) {
                const delta = panelRect.bottom - viewportBottom;
                try { window.scrollBy({ top: delta, left: 0, behavior: 'smooth' }); } catch { }
                return;
            }

            if (panelRect.top < viewportTop) {
                const delta = panelRect.top - viewportTop;
                try { window.scrollBy({ top: delta, left: 0, behavior: 'smooth' }); } catch { }
            }
        };

        // Dwie klatki dają przeglądarce czas na przeliczenie wysokości po zmianie klasy `is-open`.
        window.requestAnimationFrame(() => {
            window.requestAnimationFrame(scheduleScrollIntoView);
        });
    };

    const sortedItems = list.slice().sort((a, b) => {
        const bySurname = buildDriverSurnameSortKey(String(a?.label ?? '')).localeCompare(buildDriverSurnameSortKey(String(b?.label ?? '')), 'pl', { sensitivity: 'base' });
        if (bySurname !== 0) return bySurname;
        return String(a?.label ?? '').localeCompare(String(b?.label ?? ''), 'pl', { sensitivity: 'base' });
    });
    const sharedTileWidth = estimateDriverSectionTileWidth(sortedItems);

    let tileCounter = 0;
    const appendTilesToGrid = (gridEl, sectionItems) => {
        if (!(gridEl instanceof HTMLElement) || !Array.isArray(sectionItems) || sectionItems.length === 0) return null;
        gridEl.className = 'qe-tile-grid qe-driver-section__grid';
        gridEl.setAttribute('role', 'list');
        /* Wszystkie kafelki w danym widoku mają wspólną szerokość,
           aby zachować spójny rytm siatki i zapas dla dłuższych nazwisk. */
        gridEl.style.setProperty('--qe-driver-section-tile-width', sharedTileWidth);

        for (const item of sectionItems) {
            const label = String(item?.label ?? '').trim();
            const phones = Array.isArray(item?.phones)
                ? item.phones.map((phone) => ({
                    phoneDisplay: String(phone?.phoneDisplay ?? '').trim(),
                    phoneHref: String(phone?.phoneHref ?? '').trim()
                })).filter((phone) => phone.phoneDisplay)
                : [];
            const registrationInfo = normalizeDriverTileRegistrationInfo(item?.registrationInfo ?? item?.registration);
            const registration = String(registrationInfo?.registration ?? '').trim();
            const hasContact = Boolean(item?.hasContact) && phones.length > 0;
            const roleNote = String(item?.roleNote ?? '').trim();
            const roleCategory = String(item?.roleCategory ?? '').trim();
            const shouldShowRegistration = !roleCategory;
            const todayScheduleTokens = normalizeDriverTileScheduleTokens(item?.todayScheduleTokens).slice(0, 2);

            const tile = document.createElement('div');
            tile.className = 'qe-driver-tile';
            tile.setAttribute('role', 'listitem');
            tile.dataset.driverLookupKey = utils.buildNormalizedDriverLookupKey(label);

            /* Warstwa główna utrzymuje badge'e względem frontowej części kafelka także na mobile. */
            const tileMain = document.createElement('div');
            tileMain.className = 'qe-driver-tile__main';

            const trigger = document.createElement('button');
            trigger.type = 'button';
            trigger.className = 'qe-tile qe-driver-tile__trigger';
            trigger.setAttribute('aria-expanded', 'false');
            trigger.setAttribute('aria-haspopup', 'dialog');
            trigger.setAttribute('aria-label', hasContact
                ? `${label} — pokaż ${shouldShowRegistration ? 'numery telefonu i rejestrację' : 'numery telefonu'}`
                : `${label} — pokaż szczegóły kierowcy`);

            const title = document.createElement('span');
            title.className = ['qe-driver-tile__title', getDriverTileNameSizeModifier(label)]
                .filter(Boolean)
                .join(' ');
            const { surname, givenNames } = splitDriverNameForTile(label);
            const surnameLine = document.createElement('span');
            surnameLine.className = 'qe-driver-tile__line qe-driver-tile__line--surname';
            surnameLine.textContent = surname || label;
            title.appendChild(surnameLine);
            if (givenNames) {
                const givenNamesLine = document.createElement('span');
                givenNamesLine.className = 'qe-driver-tile__line qe-driver-tile__line--given';
                givenNamesLine.textContent = givenNames;
                title.appendChild(givenNamesLine);
            }
            trigger.appendChild(title);

            let todayScheduleBadgesEl = null;
            if (todayScheduleTokens.length > 0) {
                const badgesWrap = document.createElement('div');
                badgesWrap.className = [
                    'qe-driver-tile__route-badges',
                    `qe-driver-tile__route-badges--count-${todayScheduleTokens.length}`
                ].join(' ');
                badgesWrap.setAttribute('aria-label', `Dzisiejsze kody z grafiku dla kierowcy ${label}`);

                for (let index = 0; index < todayScheduleTokens.length; index += 1) {
                    const scheduleToken = todayScheduleTokens[index];
                    const kind = scheduleToken?.kind === 'marker' ? 'marker' : 'route';
                    const code = String(scheduleToken?.code ?? '').trim();
                    if (!code) continue;
                    const badgeSlotClass = index === 0
                        ? 'qe-driver-tile__route-badge--slot-top'
                        : 'qe-driver-tile__route-badge--slot-bottom';

                    if (kind === 'marker') {
                        const markerBadge = document.createElement('span');
                        const meaning = String(scheduleToken?.meaning ?? '').trim();
                        markerBadge.className = [
                            'qe-driver-tile__route-badge',
                            'qe-driver-tile__route-badge--marker',
                            badgeSlotClass
                        ].join(' ');
                        markerBadge.textContent = code;
                        markerBadge.dataset.markerCode = code.toUpperCase();
                        markerBadge.title = meaning ? `${code}: ${meaning}` : code;
                        markerBadge.setAttribute('aria-label', meaning ? `${code}: ${meaning}` : code);
                        badgesWrap.appendChild(markerBadge);
                        continue;
                    }

                    const routeBadgeClasses = [
                        'qe-driver-tile__route-badge',
                        badgeSlotClass,
                        scheduleToken?.category ? `qe-driver-tile__route-badge--${String(scheduleToken.category).trim().toUpperCase()}` : '',
                        scheduleToken?.isAvailable !== false ? '' : 'is-unavailable'
                    ].filter(Boolean).join(' ');
                    const routeIsoDate = String(scheduleToken?.isoDate ?? '').trim();

                    if (scheduleToken?.isAvailable !== false && routeIsoDate) {
                        const routeBadgeButton = document.createElement('button');
                        routeBadgeButton.type = 'button';
                        routeBadgeButton.className = routeBadgeClasses;
                        routeBadgeButton.textContent = code;
                        routeBadgeButton.title = `Otwórz dzisiejszą trasę: ${code}`;
                        routeBadgeButton.setAttribute('aria-label', `Otwórz dzisiejszą trasę kierowcy ${label}: ${code}`);
                        routeBadgeButton.addEventListener('click', (event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            openRouteFromSchedule(code, routeIsoDate);
                        }, { signal });
                        badgesWrap.appendChild(routeBadgeButton);
                        continue;
                    }

                    const routeBadgeLabel = document.createElement('span');
                    routeBadgeLabel.className = routeBadgeClasses;
                    routeBadgeLabel.textContent = code;
                    routeBadgeLabel.title = `Dzisiejsza trasa: ${code} (brak pliku źródłowego)`;
                    routeBadgeLabel.setAttribute('aria-label', `Dzisiejsza trasa kierowcy ${label}: ${code} (brak pliku źródłowego)`);
                    badgesWrap.appendChild(routeBadgeLabel);
                }

                if (badgesWrap.childElementCount > 0) {
                    tile.classList.add('qe-driver-tile--with-route-badges');
                    todayScheduleBadgesEl = badgesWrap;
                }
            }

            const panel = document.createElement('div');
            panel.className = 'qe-driver-tile__panel';
            panel.setAttribute('role', 'dialog');
            panel.setAttribute('aria-label', `Szczegóły kierowcy ${label}`);
            panel.id = `driver-contact-panel-${tileCounter}`;
            trigger.setAttribute('aria-controls', panel.id);
            setPanelInteractivity(panel, false);

            if (roleCategory && roleNote) {
                const roleBadge = document.createElement('div');
                roleBadge.className = 'qe-driver-tile__role-wrap';
                const roleBadgeLabel = document.createElement('span');
                roleBadgeLabel.className = 'qe-driver-tile__role-badge';
                roleBadgeLabel.textContent = getDriverRoleBadgeLabel(roleCategory) || roleNote.split(/\s+/)[0] || roleNote;
                roleBadge.appendChild(roleBadgeLabel);
                panel.appendChild(roleBadge);
            }

            const phoneRow = document.createElement('div');
            phoneRow.className = 'qe-driver-tile__row';
            const phoneLabel = document.createElement('span');
            phoneLabel.className = 'qe-driver-tile__row-label';
            phoneLabel.textContent = phones.length > 1 ? 'Telefony' : 'Telefon';
            phoneRow.appendChild(phoneLabel);

            const phoneList = document.createElement('div');
            phoneList.className = 'qe-driver-tile__phone-list';
            if (hasContact) {
                for (const phone of phones) {
                    const phoneEntry = document.createElement('div');
                    phoneEntry.className = 'qe-driver-tile__phone-entry';

                    const phoneValue = document.createElement('span');
                    phoneValue.className = 'qe-driver-tile__row-value';
                    phoneValue.textContent = phone.phoneDisplay;
                    phoneEntry.appendChild(phoneValue);

                    const phoneActions = document.createElement('div');
                    phoneActions.className = 'qe-driver-tile__actions qe-driver-tile__actions--inline';

                    const callAction = document.createElement('a');
                    callAction.className = 'qe-driver-tile__action qe-driver-tile__action--primary qe-driver-tile__action--icon';
                    callAction.href = phone.phoneHref || '#';
                    callAction.textContent = '☎';
                    callAction.setAttribute('aria-label', `Zadzwoń do kierowcy ${label}: ${phone.phoneDisplay}`);
                    callAction.title = 'Zadzwoń';

                    const copyAction = document.createElement('button');
                    copyAction.type = 'button';
                    copyAction.className = 'qe-driver-tile__action qe-driver-tile__action--icon';
                    copyAction.textContent = '⧉';
                    copyAction.setAttribute('aria-label', `Kopiuj numer telefonu kierowcy ${label}: ${phone.phoneDisplay}`);
                    copyAction.title = 'Kopiuj';
                    copyAction.addEventListener('click', async (event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        const copiedPhone = normalizePhoneForClipboard(phone.phoneDisplay);
                        const copied = await copyTextToClipboard(copiedPhone);
                        const previousLabel = copyAction.textContent;
                        const previousTitle = copyAction.title;
                        copyAction.textContent = copied ? '✓' : '!';
                        copyAction.title = copied ? 'Skopiowano' : 'Błąd kopiowania';
                        window.setTimeout(() => {
                            copyAction.textContent = previousLabel;
                            copyAction.title = previousTitle;
                        }, 1400);
                    }, { signal });

                    phoneActions.appendChild(callAction);
                    phoneActions.appendChild(copyAction);
                    phoneEntry.appendChild(phoneActions);
                    phoneList.appendChild(phoneEntry);
                }
            } else {
                const emptyPhone = document.createElement('span');
                emptyPhone.className = 'qe-driver-tile__row-value is-muted';
                emptyPhone.textContent = 'Brak kontaktu';
                phoneList.appendChild(emptyPhone);
            }
            phoneRow.appendChild(phoneList);

            panel.appendChild(phoneRow);
            if (shouldShowRegistration) {
                const registrationRow = document.createElement('div');
                registrationRow.className = 'qe-driver-tile__row';
                const registrationLabel = document.createElement('span');
                registrationLabel.className = 'qe-driver-tile__row-label';
                registrationLabel.textContent = 'Pojazd';
                const registrationValue = document.createElement('span');
                registrationValue.className = 'qe-driver-tile__row-value qe-driver-tile__plate';
                if (registrationInfo.ariaLabel) {
                    registrationValue.setAttribute('aria-label', registrationInfo.ariaLabel);
                }
                const registrationText = document.createElement('span');
                registrationText.className = 'qe-driver-tile__plate-text';
                registrationText.textContent = registration || '-';
                registrationValue.appendChild(registrationText);
                if (registration && registrationInfo.tooltipText) {
                    registrationValue.tabIndex = 0;
                    registrationValue.classList.add('has-tooltip', `is-${registrationInfo.tooltipTone || 'current'}`);
                    registrationValue.dataset.tooltip = registrationInfo.tooltipText;
                }
                registrationRow.appendChild(registrationLabel);
                registrationRow.appendChild(registrationValue);
                panel.appendChild(registrationRow);
            }

            trigger.addEventListener('click', (event) => {
                event.preventDefault();
                const nextOpenState = !tile.classList.contains('is-open');
                if (nextOpenState && activeDriverDetailsTile && activeDriverDetailsTile !== tile) {
                    try { activeDriverDetailsClose?.(); } catch { }
                }
                if (nextOpenState) {
                    const openTiles = document.querySelectorAll('.qe-driver-tile.is-open');
                    for (const openTile of openTiles) {
                        if (!(openTile instanceof HTMLElement) || openTile === tile) continue;
                        const openTrigger = openTile.querySelector('.qe-driver-tile__trigger');
                        const openPanel = openTile.querySelector('.qe-driver-tile__panel');
                        if (openTrigger instanceof HTMLElement) {
                            openTrigger.setAttribute('aria-expanded', 'false');
                        }
                        setPanelInteractivity(openPanel, false);
                        openTile.classList.remove('is-open');
                        if (openedTile === openTile) openedTile = null;
                        if (activeDriverDetailsTile === openTile) {
                            activeDriverDetailsTile = null;
                            activeDriverDetailsClose = null;
                        }
                    }
                } else if (openedTile && openedTile !== tile) {
                    closeOpenedTile();
                }
                setTileOpenState(tile, nextOpenState);
                setTileManualCloseState(tile, false);
                if (nextOpenState) ensureOpenedTilePanelVisible(tile);
            }, { signal });

            tile.addEventListener('keydown', (event) => {
                if (event.key !== 'Escape') return;
                closeOpenedTile();
                setPanelInteractivity(panel, false);
                trigger.focus();
            }, { signal });

            tileMain.appendChild(trigger);
            if (todayScheduleBadgesEl instanceof HTMLElement) tileMain.appendChild(todayScheduleBadgesEl);
            tile.appendChild(tileMain);
            tile.appendChild(panel);
            gridEl.appendChild(tile);
            tileCounter += 1;
        }
        return gridEl;
    };

    if (!groupByLetter) {
        const flatGrid = appendTilesToGrid(document.createElement('div'), sortedItems);
        if (flatGrid) containerEl.appendChild(flatGrid);
    } else {
        const sections = new Map();
        for (const item of sortedItems) {
            const letter = buildDriverSectionLetter(String(item?.label ?? ''));
            if (!sections.has(letter)) sections.set(letter, []);
            sections.get(letter).push(item);
        }

        const orderedSectionLetters = Array.from(sections.keys()).sort((a, b) => {
            if (a === '#') return 1;
            if (b === '#') return -1;
            return a.localeCompare(b, 'pl', { sensitivity: 'base' });
        });

        for (const sectionLetter of orderedSectionLetters) {
            const sectionItems = sections.get(sectionLetter);
            if (!Array.isArray(sectionItems) || sectionItems.length === 0) continue;

            const section = document.createElement('section');
            section.className = 'qe-driver-section';
            section.setAttribute('aria-label', `Sekcja kierowców ${sectionLetter}`);

            const sectionHeader = document.createElement('div');
            sectionHeader.className = 'qe-driver-section__header';
            const sectionBadge = document.createElement('span');
            sectionBadge.className = 'qe-driver-section__letter';
            sectionBadge.textContent = sectionLetter;
            sectionHeader.appendChild(sectionBadge);

            const sectionGrid = appendTilesToGrid(document.createElement('div'), sectionItems);
            if (!sectionGrid) continue;
            sectionGrid.className = 'qe-tile-grid qe-driver-section__grid';

            section.appendChild(sectionHeader);
            section.appendChild(sectionGrid);
            containerEl.appendChild(section);
        }
    }

    // Używamy zdarzenia 'click' zamiast 'pointerdown', aby zapobiec zamykaniu panelu
    // szczegółów kierowcy podczas przewijania (scrollowania) ekranu na urządzeniach mobilnych.
    document.addEventListener('click', (event) => {
        if (!openedTile) return;
        if (openedTile.contains(event.target)) return;
        closeOpenedTile();
    }, { signal });

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        closeOpenedTile();
    }, { signal });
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

    dashboard.tiles(routesStandardGrid, standard, 'Brak tras standardowych.');
    dashboard.tiles(routesEveningGrid, evening, 'Brak tras wieczorowych.');
    dashboard.tiles(routesWeekendGrid, weekend, 'Brak tras na soboty i święta.');
}

async function renderDriversView() {
    const signal = profileSignal();
    await loadScheduleFiles({ fullReload: false, showProgress: false });
    await loadDriverContactsFiles({ fullReload: false });
    await loadDriverRegistrationsFiles({ fullReload: false });
    const routeRecords = await getRouteFileRecords();
    const scheduleFiles = await docsListFiles();
    if (signal.aborted) return;
    refreshRouteMetaIndex(routeRecords);
    dataStore.rebuildRouteFileIndex(routeRecords);
    const todayIsoDate = buildTodayIsoDate();
    const roleSectionsContainer = ensureDriverRoleSectionsContainer();
    if (roleSectionsContainer) {
        cleanupDriverGridInteractions(roleSectionsContainer);
        clearElement(roleSectionsContainer);
    }
    const list = Array.isArray(scheduleFiles) ? scheduleFiles : [];
    const todayScheduleIndex = buildDriverTodayScheduleIndex(todayIsoDate);
    const registrationsReferenceIsoDate = resolveDriverRegistrationsReferenceIsoDate();

    const names = new Set();
    for (const f of list) {
        const name = String(f?.name ?? '').trim();
        if (!name) continue;
        const meta = parseScheduleFileNameYearMonth(name);
        if (!meta?.year || !meta?.month) continue;
        const table = ensureScheduleService().getMonthScheduleTable(meta.year, meta.month);
        const rows = Array.isArray(table?.rows) ? table.rows : [];
        for (const r of rows) {
            const dn = normalizeDriverDisplayName(r?.driverName);
            if (dn) names.add(dn);
        }
    }

    const drivers = Array.from(names).sort((a, b) => {
        const bySurname = buildDriverSurnameSortKey(String(a)).localeCompare(buildDriverSurnameSortKey(String(b)), 'pl', { sensitivity: 'base' });
        if (bySurname !== 0) return bySurname;
        return String(a).localeCompare(String(b), 'pl', { sensitivity: 'base' });
    });
    const excludedDriverKeys = new Set();

    if (roleSectionsContainer) {
        for (const roleConfig of DRIVER_ROLE_SECTION_CONFIG) {
            const roleContacts = getDriverContactsByRole(roleConfig.key);
            if (!Array.isArray(roleContacts) || roleContacts.length === 0) continue;

            for (const contact of roleContacts) {
                const keys = Array.isArray(contact?.lookupKeys) ? contact.lookupKeys : [];
                for (const key of keys) excludedDriverKeys.add(String(key ?? '').trim());
            }

            const roleSection = document.createElement('section');
            roleSection.className = 'qe-role-segment qe-driver-group';
            roleSection.setAttribute('aria-label', `Sekcja ${getDriverRoleSectionTitle(roleConfig.key, roleContacts.length)}`);

            const roleTitle = document.createElement('h3');
            roleTitle.className = 'qe-role-segment__title qe-driver-group__heading';

            const roleGrid = document.createElement('div');
            roleGrid.className = 'qe-driver-role-grid';
            roleGrid.id = `qe-driver-role-grid-${roleConfig.key}`;
            roleGrid.setAttribute('role', 'list');
            roleGrid.setAttribute('aria-label', getDriverRoleSectionTitle(roleConfig.key, roleContacts.length));

            roleTitle.appendChild(createDriverSectionToggle({
                title: getDriverRoleSectionTitle(roleConfig.key, roleContacts.length),
                sectionKey: `role:${roleConfig.key}`,
                controlsId: roleGrid.id,
                contentEl: roleGrid
            }));

            roleSection.appendChild(roleTitle);
            roleSection.appendChild(roleGrid);
            roleSectionsContainer.appendChild(roleSection);

            const roleTiles = roleContacts.map((contact) => buildDriverTileModel(
                contact?.driverName,
                contact?.phones,
                buildDriverRegistrationDisplayModel(
                    getDriverRegistrationInfoForNameOnIsoDate(String(contact?.driverName ?? ''), registrationsReferenceIsoDate),
                    todayIsoDate
                ),
                contact?.roleCategory,
                contact?.roleNote,
                todayScheduleIndex.get(normalizeDriverDisplayName(String(contact?.driverName ?? ''))) || []
            ));

            renderDriverTileGrid(roleGrid, roleTiles, { emptyText: '', groupByLetter: false });
        }
    }

    const tiles = drivers
        .filter((driverName) => {
            const contact = getDriverContactForName(driverName);
            const keys = Array.isArray(contact?.lookupKeys) ? contact.lookupKeys : [];
            return !keys.some((key) => excludedDriverKeys.has(String(key ?? '').trim()));
        })
        .map((driverName) => {
        const contact = getDriverContactForName(driverName);
        return buildDriverTileModel(
            driverName,
            contact?.phones,
            buildDriverRegistrationDisplayModel(
                getDriverRegistrationInfoForNameOnIsoDate(driverName, registrationsReferenceIsoDate),
                todayIsoDate
            ),
            contact?.roleCategory,
            contact?.roleNote,
            todayScheduleIndex.get(normalizeDriverDisplayName(driverName)) || []
        );
    });
    renderDriverTileGrid(driversGrid, tiles, { emptyText: 'Brak kierowców w zaimportowanych plikach grafiku.' });

    const driversViewHeader = driversView?.querySelector('.qe-view-header');
    const driversViewTitle = driversViewHeader?.querySelector('.qe-view-title');
    if (driversViewTitle instanceof HTMLElement && driversGrid instanceof HTMLElement) {
        driversViewTitle.classList.add('qe-driver-group__heading', 'qe-driver-group__heading--view');
        clearElement(driversViewTitle);
        driversViewTitle.appendChild(createDriverSectionToggle({
            title: 'Kierowcy',
            sectionKey: 'all-drivers',
            controlsId: driversGrid.id || 'drivers-grid',
            contentEl: driversGrid,
            modifierClass: 'qe-driver-group__toggle--view'
        }));
    }

}

function showRoutesShell() {
    trackVisibleView('routes');
    if (searchView) searchView.classList.add('view-hidden');
    if (filePreviewView) filePreviewView.classList.add('view-hidden');
    if (scheduleView) scheduleView.classList.add('view-hidden');
    if (driversView) driversView.classList.add('view-hidden');
    if (routesView) routesView.classList.remove('view-hidden');
    setPrimaryNavActive('routes');
}

function showDriversShell() {
    trackVisibleView('drivers');
    if (searchView) searchView.classList.add('view-hidden');
    if (filePreviewView) filePreviewView.classList.add('view-hidden');
    if (scheduleView) scheduleView.classList.add('view-hidden');
    if (routesView) routesView.classList.add('view-hidden');
    if (driversView) driversView.classList.remove('view-hidden');
    setPrimaryNavActive('drivers');
}

async function openRoutesView({ skipPush = false, source = '', transitionToken = 0 } = {}) {
    showRoutesShell();
    await renderRoutesView();
    if (transitionToken && transitionToken !== primaryNavTransitionToken) return;
    if (!skipPush) ensureNavigationService().pushRoutes();
    logClientEvent('navigate', { to: 'routes', source: String(source || '') });
}

async function openDriversView({ skipPush = false, source = '', transitionToken = 0, targetDriverName = '' } = {}) {
    const signal = profileSignal();
    if (String(targetDriverName || '').trim()) {
        queueDriverTileReveal(String(targetDriverName || '').trim());
    }
    // Widok odsłaniamy dopiero po zakończeniu pierwszego renderu,
    // aby użytkownik nie widział przejściowego, „surowego” nagłówka.
    await renderDriversView();
    if (signal.aborted) return;
    if (transitionToken && transitionToken !== primaryNavTransitionToken) return;
    showDriversShell();
    revealPendingDriverTile(driversView);
    if (!skipPush) ensureNavigationService().pushDrivers();
    logClientEvent('navigate', { to: 'drivers', source: String(source || '') });
}

/**
 * Otwiera podgląd trasy z widoku grafiku, zachowując kontekst daty.
 *
 * @param {string} routeCode
 * @param {string} isoDate
 */
function openRouteFromSchedule(routeCode, isoDate) {
    const code = normalizeRouteCodeForLookup(routeCode);
    const files = Object.keys(fullFileData).filter(f => normalizeRouteCodeForLookup(extractRouteCodeFromFileName(f)) === code);
    if (files.length > 1) return dashboard.choose(files, { contextIsoDate:isoDate, title:'Trasa ' + code + ' · warianty' });
    const fileName = files[0] || routeFileIndexByCode.get(code);
    if (!fileName) return;
    
    // Otwieramy podgląd trasy z przekazaniem parametru przewinięcia strony na samą górę
    showFilePreview(fileName, null, {
        contextIsoDate: String(isoDate || '').trim() || null,
        scrollToTop: true
    });
}

/**
 * Pokazuje widok grafiku, ukrywając pozostałe widoki.
 */
function showScheduleShell() {
    trackVisibleView('schedule');
    if (searchView) searchView.classList.add('view-hidden');
    if (filePreviewView) filePreviewView.classList.add('view-hidden');
    if (routesView) routesView.classList.add('view-hidden');
    if (driversView) driversView.classList.add('view-hidden');
    if (scheduleView) scheduleView.classList.remove('view-hidden');
    setPrimaryNavActive('schedule');
}

/**
 * Wczytuje i pokazuje widok grafiku dla wybranego miesiąca.
 *
 * @param {{ ym?: string, selectedIsoDate?: (string|null), skipPush?: boolean, source?: string }} opts
 */
async function openScheduleView({ ym, selectedIsoDate, skipPush = false, source = '', transitionToken = 0 } = {}) {
    const restoreScheduleState = source !== 'today' && shouldRestoreScheduleView();
    showScheduleShell();
    if (scheduleSubtitle) scheduleSubtitle.textContent = 'Ładowanie grafiku...';

    const list = Array.isArray(scheduleFiles) ? scheduleFiles : [];
    const monthEntriesMap = new Map();
    for (const f of list) {
        const name = String(f?.name ?? '').trim();
        if (!name) continue;
        const meta = parseScheduleFileNameYearMonth(name);
        if (!meta?.key) continue;
        const existing = monthEntriesMap.get(meta.key);
        const candidate = {
            key: meta.key,
            label: String(meta.displayLabel || meta.key).trim(),
            fileName: name
        };
        if (!existing || String(candidate.fileName).localeCompare(String(existing.fileName), 'pl', { sensitivity: 'base' }) < 0) {
            monthEntriesMap.set(meta.key, candidate);
        }
    }
    const monthEntries = Array.from(monthEntriesMap.values())
        .sort((a, b) => String(a.key).localeCompare(String(b.key), 'pl', { sensitivity: 'base' }));
    const uniqueMonthKeys = monthEntries.map(item => item.key);

    const now = new Date();
    const nowYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const requestedYm = String(ym || '').trim();
    const restoredYm = restoreScheduleState ? String(lastScheduleViewState?.monthKey || '').trim() : '';
    const defaultYm = uniqueMonthKeys.includes(nowYm)
        ? nowYm
        : (uniqueMonthKeys.length > 0 ? uniqueMonthKeys[uniqueMonthKeys.length - 1] : '');
    const targetYm = uniqueMonthKeys.includes(restoredYm)
        ? restoredYm
        : (uniqueMonthKeys.includes(requestedYm) ? requestedYm : defaultYm);

    const routeRecords = await getRouteFileRecords();
    refreshRouteMetaIndex(routeRecords);
    dataStore.rebuildRouteFileIndex(routeRecords);

    const ctrl = ensureScheduleController();
    ctrl.setAvailableMonthsList(monthEntries);

    const iso = typeof selectedIsoDate === 'string' ? selectedIsoDate.trim() : '';
    if (restoreScheduleState && lastScheduleViewState && typeof ctrl.restoreViewState === 'function') {
        ctrl.restoreViewState(lastScheduleViewState, { fallbackMonthKey: targetYm });
    } else {
        if (typeof ctrl.resetViewState === 'function') ctrl.resetViewState();
        if (targetYm) ctrl.setMonthByKey(targetYm);
        if (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso)) ctrl.setSelectedDay(iso);
    }

    if (transitionToken && transitionToken !== primaryNavTransitionToken) return;

    const activeScheduleState = typeof ctrl.getViewState === 'function' ? ctrl.getViewState() : null;
    const resolvedYm = String(activeScheduleState?.monthKey || targetYm || '').trim();
    const resolvedIso = typeof activeScheduleState?.selectedIsoDate === 'string' ? activeScheduleState.selectedIsoDate.trim() : (iso || null);

    if (!skipPush && resolvedYm) {
        ensureNavigationService().pushSchedule({ ym: resolvedYm, selectedIsoDate: resolvedIso || null });
    }
    logClientEvent('navigate', { to: 'schedule', ym: resolvedYm || targetYm, source: String(source || '') });
}

/**
 * Obsługuje powrót z widoku grafiku do poprzedniego widoku.
 * Przed nawigacją kończy pełny ekran, aby zachowanie było spójne z klawiszem `Esc`.
 */
async function handleBackFromSchedule() {
    try {
        await ensureScheduleController()?.exitScheduleFullscreen?.();
    } catch { }
    const st = history.state || {};
    if (st?.view === 'schedule') {
        try { history.back(); return; } catch { }
    }
    goHome();
}

/**
 * Resetuje aplikację do stanu początkowego.
 */
function resetToInitialState({ source } = {}) {
    const now = Date.now(); if (now - lastHomeResetTs < 450) return; lastHomeResetTs = now;
    if (debouncedSearchRef?.cancel) debouncedSearchRef.cancel();
    if (debouncedLogSearchRef?.cancel) debouncedLogSearchRef.cancel();
    if (debouncedPredictiveRef?.cancel) debouncedPredictiveRef.cancel();
    if (searchInput) searchInput.value = '';
    clearResults();
    try { ensurePredictiveGhostController().reset(); } catch { }
    const thead = previewTableHeader, tbody = previewTableBody;
    clearElement(thead); clearElement(tbody);
    if (previewMeta) { previewMeta.textContent = ''; previewMeta.classList.add('hidden'); }
    if (previewFileName) previewFileName.replaceChildren();
    goHome(); logClientEvent('home', { source: source || 'unknown' });
}

//////////////////////////////////////////////////
// FUNKCJE FORMATOWANIA TEKSTU / DANYCH
//////////////////////////////////////////////////

/**
 * Normalizuje tekst do małych liter.
 */
function normalizeText(text) {
    return qeGetUtils().normalizeText(text);
}

/**
 * Normalizuje tekst usuwając polskie znaki diakrytyczne.
 */
function fuzzyNormalizeText(text) {
    return qeGetUtils().fuzzyNormalizeText(text);
}

/**
 * Formatuje wartość komórki (obsługa czasu Excela).
 */
function formatCellValue(value) {
    return qeGetUtils().formatCellValue(value);
}

/**
 * Parsuje ciąg znaków do formatu czasu.
 */
function parseTimeString(value) {
    return qeGetUtils().parseTimeString(value);
}

/**
 * Zabezpiecza tekst przed atakami XSS.
 */
function escapeHtml(value) {
    return qeGetUtils().escapeHtml(value);
}

//////////////////////////////////////////////////
// EVENT LISTENERY
//////////////////////////////////////////////////

// Obsługa kliknięć w wyniki (delegacja zdarzeń)
resultsList.addEventListener('click', (e) => {
    const categoryToggle = e.target.closest('.results-category-toggle');
    if (categoryToggle) {
        toggleRouteCategorySection(categoryToggle.dataset.category);
        return;
    }
    const row = e.target.closest('.result-row');
    if (row) {
        const fileName = row.dataset.fileName, rowIndex = parseInt(row.dataset.rowIndex);
        if (fileName && !isNaN(rowIndex)) {
            capturePendingResultsScrollRestore(row, { fileName, rowIndex });
            showFilePreview(fileName, rowIndex);
        }
        return;
    }
    if (!e.target.closest('.group-link')) return;
    const group = e.target.closest('.result-group');
    if (group) {
        const index = parseInt(group.dataset.index), groupData = currentResults[index];
        if (groupData) {
            const firstRow = group.querySelector('.result-row');
            capturePendingResultsScrollRestore(firstRow || group, { fileName: groupData.fileName, rowIndex: Number(firstRow?.dataset.rowIndex ?? groupData.items[0].rowIndex) });
            showFilePreview(groupData.fileName, Number(firstRow?.dataset.rowIndex ?? groupData.items[0].rowIndex));
        }
    }
});

//////////////////////////////////////////////////
// UTILITY / FALLBACK
//////////////////////////////////////////////////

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

/**
 * Polifill dla funkcji fetch.
 */
function ensureFetchPolyfill() {
    if (typeof window.fetch === 'function') return;
    window.fetch = (url, opts = {}) => new Promise((resolve, reject) => {
        try {
            const xhr = new XMLHttpRequest(); xhr.open(String(opts.method || 'GET').toUpperCase(), url, true); xhr.responseType = 'arraybuffer';
            for (const [k, v] of Object.entries(opts.headers || {})) xhr.setRequestHeader(k, String(v));
            xhr.onload = () => {
                const ab = xhr.response || new ArrayBuffer(0), response = {
                    ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, arrayBuffer: async () => ab,
                    text: async () => new TextDecoder('utf-8').decode(new Uint8Array(ab)),
                    json: async () => JSON.parse(new TextDecoder('utf-8').decode(new Uint8Array(ab))), blob: async () => new Blob([ab])
                }; resolve(response);
            };
            xhr.onerror = () => reject(new Error('fetch() polyfill: network error')); xhr.send(opts.body || null);
        } catch (err) { reject(err); }
    });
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

/**
 * Czyści zawartość elementu DOM.
 */
function clearElement(el) { if (el) el.replaceChildren(); }

/**
 * Bezpiecznie ustawia HTML elementu.
 */
function setElementHtml(el, html) {
    if (!el) return;
    const doc = htmlDomParser.parseFromString(`<div>${String(html ?? '')}</div>`, 'text/html'), wrapper = doc.body?.firstElementChild;
    if (wrapper) el.replaceChildren(...Array.from(wrapper.childNodes)); else clearElement(el);
}

/**
 * Bezpiecznie ustawia SVG elementu.
 */
function setElementSvg(el, svgSource) {
    if (!el) return; const source = String(svgSource ?? '').trim(); if (!source) { clearElement(el); return; }
    const doc = svgDomParser.parseFromString(source, 'image/svg+xml'), root = doc.documentElement;
    if (root && root.nodeName.toLowerCase() === 'svg') el.replaceChildren(document.importNode(root, true)); else clearElement(el);
}

/**
 * Funkcja debounce.
 */
function debounce(fn, delayMs) {
    return qeGetUtils().debounce(fn, delayMs);
}

/**
 * Wykonuje zadania z ograniczoną współbieżnością.
 */
async function runWithConcurrency(items, limit, worker) {
    const list = Array.isArray(items) ? items : []; let idx = 0;
    const workers = new Array(Math.min(limit || 1, list.length)).fill(null).map(async () => {
        while (true) { const i = idx++; if (i >= list.length) break; await worker(list[i], i); }
    });
    await Promise.all(workers);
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
    resetAppData();
    ensureScheduleService().clearCache();
    clearResults();
    setSearchEnabled(false);
    if (fileCountSpan) fileCountSpan.textContent = '0';
    if (statusIndicator) { statusIndicator.textContent = 'Baza wyczyszczona.'; statusIndicator.classList.remove('status--hint'); }
    try { resetToInitialState({ source: 'dev_clear_db' }); } catch { }
    schedulePredictiveIndexRebuild({ reason: 'dev_clear_db' });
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
        removeFileData(name);
        if (list.some(record => record.key === name && isScheduleFileName(record.name))) {
            invalidateScheduleFile(name);
        } else {
            dataStore.removeLoadedFile(name);
        }
    }
    clearResults();
    setSearchEnabled(allData.length > 0);
    try { resetToInitialState({ source: 'dev_clear_rnd' }); } catch { }
    if (fileCountSpan) fileCountSpan.textContent = String((await getRouteSpreadsheetFiles()).length);
    if (statusIndicator) {
        statusIndicator.textContent = allData.length > 0 ? 'Dane gotowe.' : 'Brak danych.';
        statusIndicator.classList.toggle('status--hint', allData.length === 0);
    }
    schedulePredictiveIndexRebuild({ reason: 'dev_clear_rnd' });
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

/**
 * Sprawdza, czy komórka jest pusta.
 */
function isEmptyCell(cell) { return cell === null || cell === undefined || (typeof cell === 'string' && cell.trim() === ''); }

/**
 * Bezpiecznie ustawia focus na body.
 */
function focusBodySafely() {
    const body = document.body; if (!body) return; const prev = body.getAttribute('tabindex');
    body.setAttribute('tabindex', '-1'); try { body.focus({ preventScroll: true }); } catch { }
    if (prev == null) body.removeAttribute('tabindex'); else body.setAttribute('tabindex', prev);
}

/**
 * Kolejkuje zdarzenie gotowości podglądu.
 */
function queuePreviewReadyEvent(fileName) {
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => document.dispatchEvent(new CustomEvent('qe:preview-ready', { detail: { fileName: String(fileName || '') } }))));
}

/**
 * Obsługuje wejście wyszukiwania.
 */
function handleSearchInput(query, debouncedSearch, debouncedLogSearch) {
    const isSearchActive = query.length >= 3;
    if (isSearchActive) {
        ensureNavigationService().setSearchState({ active: true, query });
        debouncedSearch(query); debouncedLogSearch(query);
    } else {
        debouncedSearch.cancel(); debouncedLogSearch.cancel();
        ensureNavigationService().setSearchState({ active: false, query: '' });
        if (query.length > 0) { statusIndicator.textContent = 'Wpisz minimum 3 znaki, aby wyszukać...'; statusIndicator.classList.add('status--hint'); }
        else { statusIndicator.textContent = 'Dane gotowe.'; statusIndicator.classList.remove('status--hint'); }
        clearResults();
    }
}

//////////////////////////////////////////////////
// PREDYKCJA / PODPOWIEDZI WPISYWANEJ FRAZY
//////////////////////////////////////////////////

/**
 * Minimalna liczba znaków dla predykcji (zgodna z ghostem i orchestrator'em).
 */
const QE_PREDICT_MIN_CHARS = 2;

/**
 * Klucz localStorage do statystyk akceptacji predykcji.
 */
const QE_PREDICT_ACCEPT_STORAGE_KEY = 'qePredictiveAcceptStatsV1';

/**
 * Maksymalna liczba wariantów (sufiksów) generowanych dla jednej frazy.
 * Odpowiada dotychczasowemu zachowaniu predykcji, aby zminimalizować ryzyko regresji.
 */
const QE_PREDICT_MAX_VARIANTS = 8;

/**
 * Bufor statystyk akceptacji predykcji:
 * fuzzyKey -> liczba akceptacji.
 *
 * @type {Map<string, number>|null}
 */
let qePredictiveAcceptStats = null;

/**
 * @type {number|null}
 */
let qePredictiveAcceptWriteTimer = null;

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
    try { raw = String(storageGet(QE_PREDICT_ACCEPT_STORAGE_KEY) || ''); } catch { raw = ''; }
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
    if (!qePredictiveAcceptStats) qePredictiveAcceptStats = qeLoadPredictiveAcceptStats();
    const k = String(fuzzyKey ?? '').trim();
    if (!k) return 0;
    return Math.max(0, Number(qePredictiveAcceptStats.get(k) || 0));
}

/**
 * Zapisuje statystyki akceptacji do localStorage z krótkim opóźnieniem (batching),
 * aby ograniczyć liczbę zapisów przy częstych akceptacjach.
 */
function qeSchedulePredictiveAcceptStatsWrite() {
    if (qePredictiveAcceptWriteTimer) return;
    qePredictiveAcceptWriteTimer = globalThis.setTimeout?.(() => {
        qePredictiveAcceptWriteTimer = null;
        try {
            const map = qePredictiveAcceptStats || new Map();
            const obj = Object.fromEntries(Array.from(map.entries()));
            storageSet(QE_PREDICT_ACCEPT_STORAGE_KEY, JSON.stringify(obj));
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
    if (!qePredictiveAcceptStats) qePredictiveAcceptStats = qeLoadPredictiveAcceptStats();
    const key = qePredictiveFuzzyNormalizeText(s);
    if (!key) return;
    const next = qeGetPredictiveAcceptCount(key) + 1;
    qePredictiveAcceptStats.set(key, next);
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
    ensureSearchApplication().schedulePredictiveIndexRebuild({ reason: reason || 'unknown' });
}

/**
 * Obsługuje zbyt krótkie zapytanie wyszukiwania.
 */
function handleSearchShortQuery() {
    statusIndicator.textContent = 'Wpisz minimum 3 znaki, aby wyszukać...';
    statusIndicator.classList.add('status--hint'); clearResults();
}

// Start aplikacji
qeBootstrap();
