/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import * as searchEngine from '../core/search-engine.js';
import { normalizeRouteCodeForLookup } from '../core/data-store.js';
import { createPreviewApplication } from './preview-application.js';
import { createImportSummaryRenderer, createModalController, createPreviewController, createScheduleController, highlightLabsInPreviewTableDom } from '../ui/ui-components.js?v=source-table';
import * as qeConstants from '../config/constants.js';
import { escapeHtml } from '../core/utils.js';
import { setElementHtml, clearElement } from './display.js';
/** @import { createRoutesBindings } from './routes.js' */
/** @import { createNavigationBindings } from './navigation.js' */
/** @import { createResultsBindings } from './results.js' */
/** @import { createDiagnosticsBindings } from './diagnostics.js' */
/** @import { createSyncBindings } from './sync.js' */
/** @import { createDirectoryBindings } from './directory.js' */
/** @import { createDriverGridBindings } from './driver-grid.js' */
/** @import { createPeopleBindings } from './people.js' */
/** @import { createPreferencesBindings } from './preferences.js' */

/**
 * @param {object} deps
 * @param {ReturnType<typeof getAppDomRefs>} deps.dom
 * @param {any} deps.fullFileData
 * @param {any} deps.session
 * @param {any} deps.formatFileName
 * @param {any} deps.extractRouteCodeFromFileName
 * @param {any} deps.routeFileIndexByCode
 * @param {ReturnType<typeof createRoutesBindings>} deps.routes
 * @param {ReturnType<typeof createNavigationBindings>} deps.navigation
 * @param {ReturnType<typeof createResultsBindings>} deps.results
 * @param {ReturnType<typeof createDiagnosticsBindings>} deps.diagnostics
 * @param {ReturnType<typeof createSyncBindings>} deps.sync
 * @param {ReturnType<typeof createDirectoryBindings>} deps.directory
 * @param {ReturnType<typeof createDriverGridBindings>} deps.driverGrid
 * @param {ReturnType<typeof createPeopleBindings>} deps.people
 * @param {ReturnType<typeof createPreferencesBindings>} deps.preferences
 */
export function createPreviewBindings(deps) {
    const { dom, fullFileData, session, formatFileName, extractRouteCodeFromFileName, routeFileIndexByCode } = deps;

    let previewApplication = null;

    let modalController = null;

    let previewController = null;

    let importSummaryRenderer = null;

    /**
     * Wyświetla widok podglądu pełnej tabeli pliku.
     *
     * @param {string} fileName
     * @param {number|null} highlightRowIndex
     * @param {{ skipPush?: boolean, contextIsoDate?: (string|null), scrollToTop?: boolean }} [options]
     * @returns {void}
     */
    function showFilePreview(reference, highlightRowIndex, options = {}) {
        const fileName = deps.routes.resolveRouteKey(reference);
        if (!fileName) return;
        const opts = options || {};
        const skipPush = opts.skipPush === true;
        const contextIsoDate = opts.contextIsoDate ?? null;
        const scrollToTop = opts.scrollToTop === true;

        deps.navigation.trackVisibleView('preview');
        deps.navigation.rememberRoute(fileName);
        if (dom.scheduleView) dom.scheduleView.classList.add('view-hidden');
        if (dom.routesView) dom.routesView.classList.add('view-hidden');
        if (dom.driversView) dom.driversView.classList.add('view-hidden');
        deps.navigation.setPrimaryNavActive(null);
        ensurePreviewApplication().openPreview({
            fileName: String(fileName || ''),
            rowIndex: Number.isInteger(highlightRowIndex) ? highlightRowIndex : null,
            contextIsoDate,
            skipPush
        });

        // Jeśli zażądano przewinięcia, wykonaj scroll strony na samą górę.
        if (scrollToTop || !Number.isInteger(highlightRowIndex)) deps.results.scrollDocumentToTop();
        if (opts.map) document.querySelector('.qe-map-tabs [value=map]')?.click();
    }

    function ensurePreviewApplication() {
        if (previewApplication) return previewApplication;
        previewApplication = createPreviewApplication({
            getTableModel: (name) => fullFileData[String(name || '')],
            pushPreview: ({ fileName, rowIndex, contextIsoDate }) => deps.navigation.ensureNavigationService().pushPreview({ fileName, rowIndex, contextIsoDate }),
            setLastPreviewState: (s) => { session.lastPreviewState = s; },
            showPreview: ({ fileName, tableModel, highlightRowIndex, contextIsoDate }) => ensurePreviewController().showPreview({ fileName, tableModel, highlightRowIndex, contextIsoDate }),
            showSearch: () => ensurePreviewController().showSearch(),
            queuePreviewReadyEvent,
            logClientEvent: deps.diagnostics.logClientEvent
        });
        return previewApplication;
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
            modalOverlay: dom.modalOverlay,
            modalTitle: dom.modalTitle,
            modalContent: dom.modalContent,
            modalActions: dom.modalActions,
            buildTitleHtml: qeBuildModalTitleHtml,
            setElementHtml,
            clearElement,
            onBeforeHide: () => deps.sync.ensureDriveChangesModalController().teardown()
        });
        return modalController;
    }

    function ensurePreviewController() {
        if (previewController) return previewController;
        previewController = createPreviewController({
            getRouteModels: () => Object.values(fullFileData),
            searchView: dom.searchView,
            filePreviewView: dom.filePreviewView,
            previewMeta: dom.previewMeta,
            previewFileName: dom.previewFileName,
            tableHeader: dom.previewTableHeader,
            tableBody: dom.previewTableBody,
            formatFileName,
            getRouteCategoriesFromFileName: deps.routes.getRouteCategoriesForFile,
            extractRouteCodeFromFileName,
            getDriverForRouteOnDate: deps.directory.getDriverForRouteOnDate,
            getDriverForRouteOnIsoDate: deps.directory.getDriverForRouteOnIsoDate,
            buildDriverBadgesHtml: deps.driverGrid.buildDriverBadgesHtml,
            onDriverBadgeClick: (driverName) => {
                deps.people.openDriverFromPreviewBadge(driverName).catch(() => { });
            }
        });
        return previewController;
    }

    function ensureScheduleController() {
        if (session.scheduleController) return session.scheduleController;
        session.scheduleController = createScheduleController({
            scheduleView: dom.scheduleView,
            tableContainer: dom.scheduleTableContainer,
            tableHeaderRow: dom.scheduleTableHeader,
            tableBody: dom.scheduleTableBody,
            monthSelect: dom.scheduleMonthSelect,
            monthTriggerBtn: dom.scheduleMonthTrigger,
            monthTriggerLabelEl: dom.scheduleMonthTriggerLabel,
            monthToggleBtn: dom.scheduleMonthToggle,
            monthOptionsEl: dom.scheduleMonthOptions,
            selectedDayEl: dom.scheduleSelectedDay,
            subtitleEl: dom.scheduleSubtitle,
            prevMonthBtn: dom.schedulePrevMonthBtn,
            nextMonthBtn: dom.scheduleNextMonthBtn,
            todayBtn: dom.scheduleTodayBtn,
            fullscreenBtn: dom.scheduleFullscreenToggleBtn,
            driverFilterInput: dom.scheduleDriverFilter,
            driverFilterToggleBtn: dom.scheduleDriverFilterToggle,
            driverFilterOptionsEl: dom.scheduleDriverFilterOptions,
            routeFilterInput: dom.scheduleRouteFilter,
            routeFilterToggleBtn: dom.scheduleRouteFilterToggle,
            routeFilterOptionsEl: dom.scheduleRouteFilterOptions,
            clearFiltersBtn: dom.scheduleClearFiltersBtn,
            getMonthScheduleTable: (year, month) => deps.directory.ensureScheduleService().getMonthScheduleTable(year, month),
            markerMeanings: (qeConstants && qeConstants.SCHEDULE_MARKER_MEANINGS && typeof qeConstants.SCHEDULE_MARKER_MEANINGS === 'object')
                ? qeConstants.SCHEDULE_MARKER_MEANINGS
                : {},
            isRouteAvailable: (routeCode) => routeFileIndexByCode.has(normalizeRouteCodeForLookup(routeCode)),
            onOpenRoute: ({ routeCode, isoDate }) => deps.navigation.openRouteFromSchedule(routeCode, isoDate),
            storageGet: deps.preferences.storageGet,
            storageSet: deps.preferences.storageSet
        });
        return session.scheduleController;
    }

    function ensureImportSummaryRenderer() {
        if (importSummaryRenderer) return importSummaryRenderer;
        importSummaryRenderer = createImportSummaryRenderer({ formatFileName, escapeHtml, now: () => Date.now() });
        return importSummaryRenderer;
    }

    /**
     * Wyświetla podsumowanie po zakończeniu importu.
     */
    function displayImportSummary(summary) {
        setElementHtml(dom.resultsInfo, ensureImportSummaryRenderer().buildHtml(summary));
    }

    /**
     * Podświetla laboratoria w tabeli podglądu.
     */
    function highlightLabsInPreviewTable() {
        highlightLabsInPreviewTableDom({
            tbody: dom.previewTableBody,
            getLabLabel: (text) => searchEngine.getLabLabel(text, session.compiledKeyLabTokenSets)
        });
    }

    /**
     * Kolejkuje zdarzenie gotowości podglądu.
     */
    function queuePreviewReadyEvent(fileName) {
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => document.dispatchEvent(new CustomEvent('qe:preview-ready', { detail: { fileName: String(fileName || '') } }))));
    }

    return { showFilePreview, ensurePreviewApplication, showModal, hideModal, ensureModalController, ensureScheduleController, displayImportSummary, highlightLabsInPreviewTable };
}
