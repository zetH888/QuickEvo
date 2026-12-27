import { nextServiceIsoDate, routeDays } from '../core/route-days.js';
import { searchVisit } from '../core/formatters/visit-address.js';
/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { logAction } from '../devtools/log-action.js';
import { profileSignal } from '../storage/profile.js';
import * as excelProcessor from '../core/excel-processor.js';
import { compareSchedules, contactEntries, registrationEntries, routeEntries, scheduleEntries, warsawDay } from '../core/schedule-changes.js';
import { formatFileName as formatDocumentName } from '../core/formatters/file-name.js';
import { getGroupWeekdays, noteWeekdays } from '../features/search/search-results-sort.js';
import { fuzzyNormalizeText } from '../core/utils.js';
import { docsGetBlob, docsGetRouteSource, docsListFiles, docsMarkLoaded } from '../storage/docs-db.js';
import { isSearchQuery } from '../core/search-engine.js';
/** @import { createDirectoryBindings } from './directory.js' */
/** @import { createRoutesBindings } from './routes.js' */
/** @import { createSearchBindings } from './search.js' */
/** @import { createBootBindings } from './boot.js' */
/** @import { createPredictiveBindings } from './predictive.js' */
/** @import { createWelcomeBindings } from './welcome.js' */
/** @import { createPreviewBindings } from './preview.js' */
/** @import { createProfilesBindings } from './profiles.js' */

/**
 * @param {object} deps
 * @param {any} deps.session
 * @param {any} deps.dataStore
 * @param {ReturnType<typeof getAppDomRefs>} deps.dom
 * @param {any} deps.formatFileName
 * @param {any} deps.routeName
 * @param {any} deps.fullFileData
 * @param {any} deps.routeMetaByKey
 * @param {any} deps.loadedFiles
 * @param {any} deps.allData
 * @param {ReturnType<typeof createDirectoryBindings>} deps.directory
 * @param {ReturnType<typeof createRoutesBindings>} deps.routes
 * @param {ReturnType<typeof createSearchBindings>} deps.search
 * @param {ReturnType<typeof createBootBindings>} deps.boot
 * @param {ReturnType<typeof createPredictiveBindings>} deps.predictive
 * @param {ReturnType<typeof createWelcomeBindings>} deps.welcome
 * @param {ReturnType<typeof createPreviewBindings>} deps.preview
 * @param {ReturnType<typeof createProfilesBindings>} deps.profiles
 */
const weekdayNames = ['poniedzialek', 'wtorek', 'sroda', 'czwartek', 'piatek', 'sobota', 'niedziela'];

export function createImportsBindings(deps) {
    const { session, dataStore, dom, formatFileName, routeName, fullFileData, routeMetaByKey, loadedFiles, allData } = deps;

    /**
     * Ładuje wszystkie pliki z bazy danych.
     */
    async function loadAllFiles({ fullReload, showProgress } = { fullReload: false, showProgress: false }) {
        if (session.isLoading) return;
        session.isLoading = true;
        const loadStart = performance.now();

        try {
            // Taken before the reading: a document that changes meanwhile will count as changed.
            const records = fullReload && await docsListFiles();
            await deps.directory.loadScheduleFiles({ fullReload, showProgress });
            const routeRecords = await deps.routes.getRouteFileRecords();
            deps.routes.refreshRouteMetaIndex(routeRecords);
            const spreadsheetFiles = routeRecords.map(record => record.key);
            if (fullReload) deps.search.resetAppData();
            dataStore.rebuildRouteFileIndex(routeRecords);
            dom.fileCountSpan.textContent = String(routeRecords.length);
            const filesToLoad = fullReload ? spreadsheetFiles : spreadsheetFiles.filter((fileName) => !dataStore.hasLoadedFile(fileName));
            if (showProgress) deps.boot.updateLoadingProgressStart(filesToLoad.length);

            if (records) docsMarkLoaded(records);
            if (filesToLoad.length > 0) {
                await processFilesWithConcurrency(filesToLoad, showProgress);
                dom.statusIndicator.textContent = session.loadErrors.length > 0 ? `Dane gotowe (błędy: ${session.loadErrors.length}).` : 'Dane gotowe.';
            } else {
                dom.statusIndicator.textContent = 'Dane aktualne.';
            }

            deps.predictive.schedulePredictiveIndexRebuild({ reason: 'load_all_files_done' });
            deps.search.prepareResults();
            const activeQuery = String(dataStore.getLastQuery() || '').trim();
            if (session.isSearchEnabled && isSearchQuery(activeQuery)) {
                deps.search.performSearch(activeQuery);
            }
        } catch (error) {
            deps.welcome.handleLoadError(error, showProgress);
            if (showProgress) throw error;
        } finally {
            deps.welcome.finalizeLoad(loadStart, showProgress);
        }
    }

    /**
     * Pobiera listę plików tras (arkuszy) z bazy danych.
     * Pliki grafiku są celowo pomijane, aby nie zanieczyszczały indeksu wyszukiwania.
     */
    async function getRouteSpreadsheetFiles() {
        const routeRecords = await deps.routes.getRouteFileRecords();
        deps.routes.refreshRouteMetaIndex(routeRecords);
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

        const failed = [];
        const read = async file => {
            await processFile(file);
            dataStore.addLoadedFile(file);
        };

        const workers = new Array(Math.min(concurrency, total)).fill(0).map(async () => {
            while (true) {
                const i = cursor++;
                if (i >= total) break;
                const file = filesToLoad[i];
                const displayName = formatFileName(file);
                if (showProgress) deps.welcome.setLoadingStatusText(`Wczytuję: ${displayName}`);
                try {
                    await read(file);
                } catch {
                    failed.push(file);
                } finally {
                    done += 1;
                    if (showProgress) deps.welcome.setLoadingProgressPercent((done / total) * 100);
                }
            }
        });
        await Promise.all(workers);
        // One interrupted read must not hide a route until the next reload.
        for (const file of failed) {
            try {
                await read(file);
            } catch (err) {
                session.loadErrors.push({ fileName: String(file), message: err?.message ? String(err.message) : 'Błąd pliku' });
                logAction('load_file', { fileName: String(file), message: err?.message ? String(err.message) : 'Błąd pliku' }, 'WARN');
            }
        }
    }

    /**
     * Przetwarza pojedynczy plik.
     */
    async function processFile(fileName) {
        const signal = profileSignal();
        const source = await docsGetRouteSource(fileName);
        if (!source?.blob) throw new Error('Nie można odczytać pliku z /docs');
        const processor = excelProcessor;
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
        if (!model?.headerMap || (model.headerMap.DZIEN != null && !routeDays(model))) return false;
        return model.rows.some(row => searchVisit(row.cells, model.headerMap).address);
    }

    function publishRouteTable(fileName, tableModel) {
        session.searchCache?.clear();
        dataStore.setFullFileData(fileName, tableModel);
        deps.search.addTableRows(tableModel, fileName);
        try {
            const payload = deps.predictive.qeBuildPredictiveSourcePayloadFromTableModel(tableModel, fileName);
            if (payload) deps.search.ensureSearchApplication().upsertPredictiveSource(fileName, payload);
        } catch { }
    }

    async function prepareDriveFile(file, blob, kind, signal, previousBlob) {
        const { name, key } = file;
        const processor = excelProcessor;
        const workbook = await processor.readDriveWorkbook(blob, name, { signal, registrations: kind === 'driver_registrations' });
        if (kind === 'driver_contacts') {
            const service = deps.directory.ensureDriverContactsService();
            const contacts = service.prepareDriverContactsWorkbook(workbook, name);
            return () => {
                service.invalidateDriverContactsFile(key);
                service.publishDriverContacts(contacts, key);
            };
        }
        if (kind === 'driver_registrations') {
            const service = deps.directory.ensureDriverRegistrationsService();
            const registrations = service.prepareDriverRegistrationsWorkbook(workbook, name);
            return () => {
                service.invalidateDriverRegistrationsFile(key);
                service.publishDriverRegistrations(registrations, key);
            };
        }
        if (kind === 'schedule') {
            const service = deps.directory.ensureScheduleService();
            const schedule = await service.prepareScheduleWorkbook(workbook, name);
            const publish = () => service.publishSchedule(schedule, key, file.driveModifiedAt);
            if (!file.previous?.key) return publish;
            try {
                const oldName = file.previous.name || name;
                const oldBlob = previousBlob ?? await docsGetBlob(file.previous.key);
                const oldWorkbook = await processor.readDriveWorkbook(oldBlob, oldName, { signal });
                const before = await service.prepareScheduleWorkbook(oldWorkbook, oldName);
                return { publish, scheduleReport: compareSchedules(before, schedule) };
            } catch {
                signal?.throwIfAborted();
                return { publish, scheduleReport: compareSchedules(null, schedule) };
            }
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
            skippedSheets: table.skippedSheets,
            routeBackup,
            publish() {
                routeMetaByKey.set(key, { name, category: deps.routes.resolveStoredRouteCategory(file), topLevelFolderName: file.topLevelFolderName });
                publishRouteTable(key, table);
                loadedFiles.add(key);
            }
        };
    }

    /**
     * Opisuje różnice między zapisaną a nową wersją pliku z Dysku, bez zapisu.
     *
     * @returns {Promise<{ entries: any[]|null, notes: string[] }>} entries null: pliku nie da się opisać słowami
     */
    async function describeDriveFile(file, blob, previousBlob, signal) {
        const today = warsawDay(new Date());
        const kind = file.qeKind;
        if (kind === 'schedule') {
            const { scheduleReport } = await prepareDriveFile(file, blob, kind, signal, previousBlob);
            return { entries: scheduleEntries(scheduleReport, today), notes: scheduleReport.notes };
        }
        const read = (source, name) => excelProcessor.readDriveWorkbook(source, name, { signal, registrations: kind === 'driver_registrations' });
        const before = await read(previousBlob, file.previous.name), after = await read(blob, file.name);
        if (kind === 'driver_contacts') {
            const prepare = deps.directory.ensureDriverContactsService().prepareDriverContactsWorkbook;
            return { entries: contactEntries(prepare(before, file.name), prepare(after, file.name)), notes: [] };
        }
        if (kind === 'driver_registrations') {
            const prepare = deps.directory.ensureDriverRegistrationsService().prepareDriverRegistrationsWorkbook;
            return { entries: registrationEntries(prepare(before, file.name), prepare(after, file.name)), notes: [] };
        }
        const routeWeekdays = getGroupWeekdays({ categories: [deps.routes.resolveStoredRouteCategory(file)] });
        const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
        const dateOf = (row, { headerMap }) => {
            const own = weekdayNames.indexOf(fuzzyNormalizeText(row.cells[headerMap.DZIEN]));
            const noted = noteWeekdays(row.cells, headerMap)?.filter(day => !routeWeekdays || routeWeekdays.includes(day));
            const date = nextServiceIsoDate(own >= 0 ? [own] : noted?.length ? noted : routeWeekdays);
            return date === today || date === tomorrow ? date : null;
        };
        const { buildImportRouteModel } = excelProcessor;
        return { entries: routeEntries(buildImportRouteModel(before), buildImportRouteModel(after), formatDocumentName(file.name), dateOf), notes: [] };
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

        try { if (dom.uploadProgress) dom.uploadProgress.value = 100; } catch { }
        try { logAction('import', { files: base.files?.length || 0, records: base.records, errors: base.errors }, 'INFO'); } catch { }
        try { deps.preview.displayImportSummary(base); } catch { }
        try { dom.fileCountSpan.textContent = String((await deps.routes.getRouteFileRecords()).length); } catch { }
        try { deps.search.setSearchEnabled(after > 0); } catch { }

        // Automatyczne odświeżenie danych i aktualnego widoku bez przeładowania strony
        // The schedule may have arrived before the route files it names, such as 38A.
        if (base.newFiles?.length || base.removedFiles?.length) await deps.directory.loadScheduleFiles({ fullReload: true, showProgress: false });
        await deps.profiles.refreshAppDataAndActiveViewInPlace();

        try { deps.predictive.schedulePredictiveIndexRebuild({ reason: 'drive_sync_done' }); } catch { }
    }

    /**
     * Odczytuje skoroszyt z różnych źródeł danych.
     */
    async function readWorkbook(source, fileName) {
        return await excelProcessor.readWorkbook(source, fileName);
    }

    return { loadAllFiles, getRouteSpreadsheetFiles, prepareDriveFile, describeDriveFile, finalizeImportedFiles, readWorkbook };
}
