import { logAction } from '../devtools/log-action.js';
import * as excelProcessor from '../core/excel-processor.js';
import { normalizeRouteCodeForLookup } from '../core/data-store.js';
import { docsGetBlob, docsListFiles } from '../storage/docs-db.js';
import { createDriverContactsService } from '../services/driver-contacts-service.js';
import { createDriverRegistrationsService } from '../services/driver-registrations-service.js';
import { createScheduleService } from '../services/schedule-service.js';
import * as qeConstants from '../config/constants.js';
import { fuzzyNormalizeText } from '../core/utils.js';
import { buildTodayIsoDate, normalizeDriverDisplayName } from './driver-model.js';
/** @import { createImportsBindings } from './imports.js' */
/** @import { createRoutesBindings } from './routes.js' */
/** @import { createProfilesBindings } from './profiles.js' */
/** @import { createWelcomeBindings } from './welcome.js' */

/**
 * @param {object} deps
 * @param {any} deps.session
 * @param {any} deps.formatFileName
 * @param {any} deps.routeFileIndexByCode
 * @param {ReturnType<typeof createImportsBindings>} deps.imports
 * @param {ReturnType<typeof createRoutesBindings>} deps.routes
 * @param {ReturnType<typeof createProfilesBindings>} deps.profiles
 * @param {ReturnType<typeof createWelcomeBindings>} deps.welcome
 */
export function createDirectoryBindings(deps) {
    const { session, formatFileName, routeFileIndexByCode } = deps;

    function ensureScheduleService() {
        if (session.scheduleService) return session.scheduleService;
        session.scheduleService = createScheduleService({
            fuzzyNormalizeText,
            readWorkbook: deps.imports.readWorkbook,
            sheetToMatrix: (worksheet) => excelProcessor.sheetToMatrix(worksheet),
            getBlob: docsGetBlob,
            listFiles: docsListFiles,
            getRouteCatalog: () => deps.routes.buildRouteCatalogForSchedule(),
            logAction
        });
        return session.scheduleService;
    }

    function ensureDriverContactsService() {
        if (session.driverContactsService) return session.driverContactsService;
        session.driverContactsService = createDriverContactsService({
            listFiles: () => deps.profiles.isDriveSourceHidden('driver_contacts') ? [] : docsListFiles(),
            getBlob: docsGetBlob,
            readWorkbook: deps.imports.readWorkbook,
            sheetToMatrix: (worksheet) => excelProcessor.sheetToMatrix(worksheet),
            logAction
        });
        return session.driverContactsService;
    }

    function ensureDriverRegistrationsService() {
        if (session.driverRegistrationsService) return session.driverRegistrationsService;
        session.driverRegistrationsService = createDriverRegistrationsService({
            listFiles: () => deps.profiles.isDriveSourceHidden('driver_registrations') ? [] : docsListFiles(),
            getBlob: docsGetBlob,
            readWorkbook: (source, name) => excelProcessor.readDriveWorkbook(source, name, { registrations: true }),
            sheetToMatrix: (worksheet) => excelProcessor.sheetToMatrix(worksheet),
            logAction
        });
        return session.driverRegistrationsService;
    }

    function parseScheduleFileNameYearMonth(fileName) {
        return ensureScheduleService().parseScheduleFileNameYearMonth(fileName);
    }

    function isScheduleFileName(fileName) {
        return ensureScheduleService().isScheduleFileName(fileName);
    }

    /** Miesiąc grafiku z zapisanego pliku. Trasa albo rejestracje „… grudzień 2026.xlsx” nie są grafikiem. */
    function scheduleMonthOf(record) {
        const kind = String(record?.sourceKind ?? '').trim();
        return kind && kind !== 'schedule' ? null : parseScheduleFileNameYearMonth(record?.name);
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
            onStatusText: (text) => deps.welcome.setLoadingStatusText(text),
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

    let registrationsLoad = Promise.resolve();

    /** Wczytania idą po kolei. Równoległe dodałyby ten sam arkusz dwa razy i zmieniły kolejność miesięcy. */
    function loadDriverRegistrationsFiles({ fullReload } = { fullReload: false }) {
        const load = () => ensureDriverRegistrationsService().loadDriverRegistrationsFiles({ fullReload: Boolean(fullReload) });
        return registrationsLoad = registrationsLoad.then(load, load);
    }

    function getDriverRegistrationInfoForNameOnIsoDate(driverName, isoDate) {
        if (deps.profiles.isDriveSourceHidden('driver_registrations')) return { registration: '', sourceIsoDate: '', sourceSheetName: '' };
        return ensureDriverRegistrationsService().getRegistrationInfoForDriverNameOnIsoDate(driverName, isoDate);
    }

    function getDriverRegistrationForNameOnIsoDate(driverName, isoDate) {
        return getDriverRegistrationInfoForNameOnIsoDate(driverName, isoDate).registration;
    }

    function getDriverContactForName(driverName) {
        if (deps.profiles.isDriveSourceHidden('driver_contacts')) return null;
        return ensureDriverContactsService().getContactForDriverName(driverName);
    }

    function getDriverContactsByRole(roleCategory) {
        if (deps.profiles.isDriveSourceHidden('driver_contacts')) return [];
        return ensureDriverContactsService().getContactsByRole(roleCategory);
    }

    function getDriverForRouteOnDate(routeCode, date) {
        return ensureScheduleService().getDriverNamesForRouteOnDate(routeCode, date);
    }

    /** Nazwisko z łącznikiem, gdy tak zapisano je w grafiku; w innym razie pusty tekst. */
    function getDriverSurname(driverName) {
        return ensureScheduleService().getDriverSurname(driverName);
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

    const getRouteCrewOnIsoDate = (routeCode, isoDate) => ensureScheduleService().getRouteCrewOnIsoDate(routeCode, isoDate);

    /**
     * Ludzie pokazują dzisiejsze trasy, więc rejestracje też są na dziś, bez względu na dzień wybrany w grafiku.
     *
     * @returns {string}
     */
    function resolveDriverRegistrationsReferenceIsoDate() {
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
            }

            if (visibleTokens.length === 0) continue;
            // A driver with two rows in the schedule has the routes of both.
            routeIndex.set(driverName, [...(routeIndex.get(driverName) || []), ...visibleTokens]);
        }

        return routeIndex;
    }

    return { ensureScheduleService, ensureDriverContactsService, ensureDriverRegistrationsService, parseScheduleFileNameYearMonth, scheduleMonthOf, isScheduleFileName, invalidateScheduleFile, loadScheduleFiles, invalidateDriverContactsFile, loadDriverContactsFiles, invalidateDriverRegistrationsFile, loadDriverRegistrationsFiles, getDriverRegistrationInfoForNameOnIsoDate, getDriverContactForName, getDriverContactsByRole, getDriverForRouteOnDate, getDriverForRouteOnIsoDate, getRouteCrewOnIsoDate, getDriverSurname, resolveDriverRegistrationsReferenceIsoDate, buildDriverTodayScheduleIndex };
}
