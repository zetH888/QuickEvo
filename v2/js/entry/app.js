import { createDataStore, extractRouteCodeFromFileName as extractRouteCode } from '../core/data-store.js';
import { getAppDomRefs } from '../core/dom-refs.js';
import { SEARCH_RESULTS_SORT_MODE_ALPHANUM } from '../features/search/search-results-sort.js';
import { formatFileName as formatDocumentName } from '../core/formatters/file-name.js';
import { formatRouteNameForResults as formatRouteName } from '../core/formatters/route-name.js';
import { createBootBindings } from '../app/boot.js';
import { createWelcomeBindings } from '../app/welcome.js';
import { createNavigationBindings } from '../app/navigation.js';
import { createSearchBindings } from '../app/search.js';
import { createResultsBindings } from '../app/results.js';
import { createPreviewBindings } from '../app/preview.js';
import { createImportsBindings } from '../app/imports.js';
import { createDirectoryBindings } from '../app/directory.js';
import { createPeopleBindings } from '../app/people.js';
import { createDriverGridBindings } from '../app/driver-grid.js';
import { createProfilesBindings } from '../app/profiles.js';
import { createSyncBindings } from '../app/sync.js';
import { createRoutesBindings } from '../app/routes.js';
import { createPredictiveBindings } from '../app/predictive.js';
import { createPreferencesBindings } from '../app/preferences.js';
import { createDiagnosticsBindings } from '../app/diagnostics.js';

const dom = getAppDomRefs();
const dataStore = createDataStore();
const allData = dataStore.getAllData();
const currentResults = dataStore.getCurrentResults();
const SEARCH_RESULTS_SORT_MODE_STORAGE_KEY = 'qeSearchResultsSortMode';
const loadedFiles = dataStore.getLoadedFiles();
const fullFileData = dataStore.getFullFileData();
const driverGridInteractionControllers = new WeakMap();
const routeFileIndexByCode = dataStore.getRouteFileIndexByCode();
const routeMetaByKey = new Map();
const routeName = key => routeMetaByKey.get(key)?.name ?? key;
const formatFileName = key => formatDocumentName(routeName(key));
const extractRouteCodeFromFileName = key => extractRouteCode(routeName(key));
const formatRouteNameForResults = key => formatRouteName(routeName(key));

// Stan współdzielony przez kontrolery w obrębie jednej karty.
const session = {
    appState: null,
    searchCache: null,
    searchOrchestrator: null,
    searchApplication: null,
    predictiveSuggestionsCache: null,
    scheduleController: null,
    pendingResultsScrollRestore: null,
    searchResultsSortMode: SEARCH_RESULTS_SORT_MODE_ALPHANUM,
    scheduleService: null,
    driverContactsService: null,
    driverRegistrationsService: null,
    activeDriverDetailsTile: null,
    activeDriverDetailsClose: null,
    isSearchEnabled: false,
    isLoading: false,
    loadErrors: [],
    compiledKeyLabTokenSets: [],
    lastHomeResetTs: 0,
    debouncedSearchRef: null,
    debouncedLogSearchRef: null,
    debouncedPredictiveRef: null,
    loadingProgressDone: false,
    loadingDataReady: false,
    loadingFailed: false,
    lastPreviewState: { fileName: null, rowIndex: null, contextIsoDate: null },
    primaryNavTransitionToken: 0,
    currentVisibleView: 'home',
    lastScheduleViewState: null,
    dashboard: undefined,
    qePredictiveAcceptStats: null,
    qePredictiveAcceptWriteTimer: null
};

// Odwołania do innych kontrolerów są odczytywane po złożeniu aplikacji.
// Fabryki rejestrują obsługę zdarzeń, a start następuje na końcu modułu.
const boot = createBootBindings({
    session,
    dom,
    allData,
    get welcome() { return welcome; },
    get preferences() { return preferences; },
    get navigation() { return navigation; },
    get results() { return results; },
    get search() { return search; },
    get imports() { return imports; },
    get sync() { return sync; },
    get preview() { return preview; },
    get profiles() { return profiles; }
});

const welcome = createWelcomeBindings({
    session,
    dom,
    formatFileName,
    get navigation() { return navigation; },
    get sync() { return sync; }
});

const navigation = createNavigationBindings({
    dom,
    session,
    fullFileData,
    routeName,
    routeMetaByKey,
    extractRouteCodeFromFileName,
    routeFileIndexByCode,
    dataStore,
    get preview() { return preview; },
    get search() { return search; },
    get results() { return results; },
    get routes() { return routes; },
    get diagnostics() { return diagnostics; },
    get welcome() { return welcome; },
    get preferences() { return preferences; },
    get directory() { return directory; },
    get people() { return people; }
});

const search = createSearchBindings({
    dataStore,
    dom,
    session,
    SEARCH_RESULTS_SORT_MODE_STORAGE_KEY,
    currentResults,
    formatRouteNameForResults,
    allData,
    routeName,
    routeMetaByKey,
    get predictive() { return predictive; },
    get preferences() { return preferences; },
    get diagnostics() { return diagnostics; },
    get routes() { return routes; },
    get directory() { return directory; },
    get navigation() { return navigation; },
    get results() { return results; }
});

const results = createResultsBindings({
    dataStore,
    dom,
    session,
    fullFileData,
    routeName,
    formatRouteNameForResults,
    extractRouteCodeFromFileName,
    currentResults,
    get preferences() { return preferences; },
    get navigation() { return navigation; },
    get routes() { return routes; },
    get directory() { return directory; },
    get driverGrid() { return driverGrid; },
    get search() { return search; },
    get preview() { return preview; },
    get people() { return people; }
});

const preview = createPreviewBindings({
    dom,
    fullFileData,
    session,
    formatFileName,
    routeName,
    extractRouteCodeFromFileName,
    routeFileIndexByCode,
    get routes() { return routes; },
    get navigation() { return navigation; },
    get results() { return results; },
    get diagnostics() { return diagnostics; },
    get sync() { return sync; },
    get directory() { return directory; },
    get driverGrid() { return driverGrid; },
    get people() { return people; },
    get preferences() { return preferences; }
});

const imports = createImportsBindings({
    session,
    dataStore,
    dom,
    formatFileName,
    routeName,
    fullFileData,
    routeMetaByKey,
    loadedFiles,
    allData,
    get directory() { return directory; },
    get routes() { return routes; },
    get search() { return search; },
    get boot() { return boot; },
    get predictive() { return predictive; },
    get welcome() { return welcome; },
    get preview() { return preview; },
    get profiles() { return profiles; }
});

const directory = createDirectoryBindings({
    session,
    formatFileName,
    routeFileIndexByCode,
    get imports() { return imports; },
    get routes() { return routes; },
    get profiles() { return profiles; },
    get welcome() { return welcome; }
});

const people = createPeopleBindings({
    session,
    dom,
    driverGridInteractionControllers,
    dataStore,
    get preferences() { return preferences; },
    get navigation() { return navigation; },
    get directory() { return directory; },
    get routes() { return routes; },
    get driverGrid() { return driverGrid; }
});

const driverGrid = createDriverGridBindings({
    driverGridInteractionControllers,
    session,
    get people() { return people; },
    get navigation() { return navigation; }
});

const profiles = createProfilesBindings({
    dataStore,
    dom,
    session,
    routeMetaByKey,
    SEARCH_RESULTS_SORT_MODE_STORAGE_KEY,
    allData,
    get routes() { return routes; },
    get directory() { return directory; },
    get navigation() { return navigation; },
    get search() { return search; },
    get results() { return results; },
    get preferences() { return preferences; },
    get imports() { return imports; },
    get preview() { return preview; }
});

const sync = createSyncBindings({
    dom,
    session,
    loadedFiles,
    allData,
    formatFileName,
    get profiles() { return profiles; },
    get preferences() { return preferences; },
    get navigation() { return navigation; },
    get directory() { return directory; },
    get routes() { return routes; },
    get search() { return search; },
    get imports() { return imports; },
    get preview() { return preview; },
    get welcome() { return welcome; }
});

const routes = createRoutesBindings({
    fullFileData,
    routeMetaByKey,
    routeName,
    extractRouteCodeFromFileName,
    formatRouteNameForResults,
    session,
    dom,
    get directory() { return directory; }
});

const predictive = createPredictiveBindings({
    session,
    get preferences() { return preferences; },
    get search() { return search; }
});

const preferences = createPreferencesBindings({
    dom,
    get welcome() { return welcome; },
    get diagnostics() { return diagnostics; }
});

const diagnostics = createDiagnosticsBindings({
    dom,
    get search() { return search; },
    get directory() { return directory; },
    get navigation() { return navigation; },
    get predictive() { return predictive; }
});

boot.qeBootstrap();
