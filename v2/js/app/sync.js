/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { logAction } from '../devtools/log-action.js';
import { databaseName, profileSignal } from '../storage/profile.js';
import { driveSources as sources } from '../config/drive.js';
import { renderScheduleChanges } from '../core/schedule-changes.js';
import { buildSimpleXlsxDiff } from '../core/simple-xlsx-diff.js';
import * as driveService from '../services/drive-service.js';
import { docsDeleteFiles, docsGetBlob, docsListFiles, docsPutBlob } from '../storage/docs-db.js';
import { createDriveUnifiedSyncApplication } from './drive-unified-sync-application.js';
import { createDriveChangesModalController } from '../ui/drive/drive-changes-modal.js';
import { createXlsxDiffModalController } from '../ui/drive/xlsx-diff-modal.js';
import { toTitleCase } from '../core/formatters/title-case.js';
import { MAX_IMPORT_BYTES } from '../config/constants.js';
import { escapeHtml } from '../core/utils.js';
import { runWithConcurrency, setElementHtml } from './display.js';
/** @import { createProfilesBindings } from './profiles.js' */
/** @import { createPreferencesBindings } from './preferences.js' */
/** @import { createNavigationBindings } from './navigation.js' */
/** @import { createDirectoryBindings } from './directory.js' */
/** @import { createRoutesBindings } from './routes.js' */
/** @import { createSearchBindings } from './search.js' */
/** @import { createImportsBindings } from './imports.js' */
/** @import { createPreviewBindings } from './preview.js' */
/** @import { createWelcomeBindings } from './welcome.js' */

/**
 * @param {object} deps
 * @param {ReturnType<typeof getAppDomRefs>} deps.dom
 * @param {any} deps.session
 * @param {any} deps.loadedFiles
 * @param {any} deps.allData
 * @param {any} deps.formatFileName
 * @param {ReturnType<typeof createProfilesBindings>} deps.profiles
 * @param {ReturnType<typeof createPreferencesBindings>} deps.preferences
 * @param {ReturnType<typeof createNavigationBindings>} deps.navigation
 * @param {ReturnType<typeof createDirectoryBindings>} deps.directory
 * @param {ReturnType<typeof createRoutesBindings>} deps.routes
 * @param {ReturnType<typeof createSearchBindings>} deps.search
 * @param {ReturnType<typeof createImportsBindings>} deps.imports
 * @param {ReturnType<typeof createPreviewBindings>} deps.preview
 * @param {ReturnType<typeof createWelcomeBindings>} deps.welcome
 */
export function createSyncBindings(deps) {
    const { dom, session, loadedFiles, allData, formatFileName } = deps;

    let driveUnifiedSyncApplication = null;

    let googleDriveSyncBusyLocks = 0;

    let driveChangesModalController = null;

    let xlsxDiffModalController = null;

    let driveXlsxDiffPreviewSeq = 0;

    /**
     * Konfiguruje listenery synchronizacji z Google Drive.
     */
    function setupSyncListeners() {
        if (dom.googleDriveButton) dom.googleDriveButton.addEventListener('click', async () => {
            logAction('sync', { phase: 'start', source: 'toolbar' }, 'INFO');
            await handleGoogleDriveSync({ source: 'toolbar' });
        });
    }

    function ensureDriveUnifiedSyncApplication() {
        if (driveUnifiedSyncApplication) return driveUnifiedSyncApplication;



        driveUnifiedSyncApplication = createDriveUnifiedSyncApplication({
            getApi: () => driveService,
            selectProfile: deps.profiles.switchDriveProfile,
            getProfile: () => ({ name: databaseName(), signal: profileSignal() }),
            requiresSourceRefresh: deps.profiles.isDriveSourceHidden,
            onSourceAccess: deps.profiles.setDriveSourceAccess,
            onSyncAttempt(status) {
                deps.preferences.storageSet('syncAttempt', JSON.stringify({ at: Date.now(), status }));
                deps.navigation.refreshDashboard();
            },
            onSyncSuccess() {
                deps.preferences.storageSet('syncAt', String(Date.now()));
                deps.navigation.refreshDashboard();
            },

            getFolderIdRoutes: () => sources.ROUTES_FOLDER_ID,
            getFolderIdSchedule: () => sources.DRIVE_SCHEDULE_FOLDER_ID,
            getDriverContactsFileId: () => sources.DRIVE_DRIVER_CONTACTS_FILE_ID,
            getDriverRegistrationsFileId: () => sources.DRIVE_DRIVER_REGISTRATIONS_FILE_ID,
            parseScheduleMetaStrictXlsx: (name) => deps.directory.ensureScheduleService().parseScheduleFileNameYearMonthStrictXlsx(name),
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
                routeCategory: deps.routes.mapTopLevelRouteFolderToCategory(meta?.topLevelFolderName)
            }),
            removeFileData: deps.search.removeFileData,
            onDocumentAdopted: (previous, key) => session.dashboard?.replaceReference(previous.key, key, previous.name),
            isScheduleFileName: deps.directory.isScheduleFileName,
            invalidateScheduleFile: deps.directory.invalidateScheduleFile,
            invalidateDriverContactsFile: deps.directory.invalidateDriverContactsFile,
            invalidateDriverRegistrationsFile: deps.directory.invalidateDriverRegistrationsFile,
            renderScheduleReports: reports => reports.length ? renderScheduleChanges(reports, escapeHtml) : '',
            prepareFile: deps.imports.prepareDriveFile,
            async rebuildCommittedIndex() {
                await deps.imports.loadAllFiles({ fullReload: true, showProgress: true });
                await deps.directory.loadDriverContactsFiles({ fullReload: true });
                await deps.directory.loadDriverRegistrationsFiles({ fullReload: true });
            },
            loadedFiles,
            getAllDataLength: () => allData.length,
            finalizeImport: (summary, before) => deps.imports.finalizeImportedFiles(summary, before),
            logAction,
            escapeHtml,
            buildConnectingModalHtml: buildDriveConnectingModalHtml,
            buildNoChangesModalHtml: buildDriveNoChangesModalHtml,
            buildDeletionConfirmationModalHtml: buildDriveDeletionConfirmationModalHtml,
            buildChangesModalHtml: (changed) => ensureDriveChangesModalController().buildChangesModalHtml(changed),
            showModal: (title, content, actions) => deps.preview.showModal(title, content, actions),
            hideModal: () => deps.preview.hideModal(),
            setLoadingStatusText: (text) => {
                deps.welcome.setLoadingStatusText(text);
                if (String(text || '').trim() === 'Dane aktualne.') {
                    if (dom.statusIndicator) dom.statusIndicator.textContent = 'Dane aktualne.';
                }
            },
            setUploadStatusText: (text, opts) => deps.welcome.setUploadStatusText(text, opts),
            setUploadProgressValue: (v) => { if (dom.uploadProgress) dom.uploadProgress.value = Number(v) || 0; },
            setLoadingProgress: (value, metaText) => {
                if (dom.loadingProgressBar) dom.loadingProgressBar.value = Number(value) || 0;
                if (dom.loadingProgressMeta && metaText) dom.loadingProgressMeta.textContent = String(metaText);
            },
            setUploadUiVisible: (visible, total) => {
                if (visible) {
                    dom.uploadProgressContainer?.classList.remove('hidden');
                    if (dom.uploadProgress) dom.uploadProgress.value = 0;
                    deps.welcome.setUploadStatusText(`Google Drive: synchronizacja ${Number(total) || 0} plik(ów)...`, { animate: false });
                    return;
                }
                window.setTimeout(() => dom.uploadProgressContainer?.classList.add('hidden'), 900);
            },
            setButtonsBusy: (busy) => setGoogleDriveSyncButtonsBusy(Boolean(busy)),
            initChangesModal: (files, token) => ensureDriveChangesModalController().init({
                files,
                token,
                onOpenDiff: (change, context) => openDriveXlsxDiffPreview(change, context)
            }),
            formatFileName,
            isWelcomeVisible: () => deps.welcome.ensureWelcomeLoadingOverlayController().isVisible(),
            prepareWelcomeProgressList: () => deps.welcome.ensureWelcomeLoadingOverlayController().prepareWelcomeProgressList(),
            createWelcomeItem: (name) => deps.welcome.ensureWelcomeProgressRenderer().createItem(name),
            appendWelcomeItem: (item) => { if (dom.welcomeProgressList && item) dom.welcomeProgressList.appendChild(item); },
            scrollWelcomeItemIntoView: (item) => { try { item?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }); } catch { } },
            updateWelcomeItem: (item, percent, label, opts) => deps.welcome.ensureWelcomeProgressRenderer().updateItem(item, percent, label, opts),
            shouldDeferWelcomeUpdates: () => deps.welcome.ensureWelcomeLoadingOverlayController().shouldDeferWelcomeUpdates(),
            runWithConcurrency
        });

        return driveUnifiedSyncApplication;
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
        if (dom.googleDriveButton) { dom.googleDriveButton.setAttribute('aria-busy', busy); dom.googleDriveButton.disabled = effectiveBusy; }
        if (dom.syncGDriveButton) { dom.syncGDriveButton.setAttribute('aria-busy', busy); dom.syncGDriveButton.disabled = effectiveBusy; }
    }

    function ensureDriveChangesModalController() {
        if (driveChangesModalController) return driveChangesModalController;
        driveChangesModalController = createDriveChangesModalController({
            modalOverlay: dom.modalOverlay,
            modalContent: dom.modalContent,
            setElementHtml,
            prefersReducedMotion: deps.navigation.prefersReducedMotion,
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
            modalController: deps.preview.ensureModalController(),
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

            const remoteBuffer = await driveService.downloadFileArrayBuffer(fileId, safeToken, {
                maxBytes: MAX_IMPORT_BYTES, signal
            });
            if (change.qeKind === 'schedule') {
                try {
                    const { scheduleReport } = await deps.imports.prepareDriveFile(
                        change, new Blob([remoteBuffer]), 'schedule', signal, localBlob
                    );
                    signal?.throwIfAborted();
                    if (scheduleReport) {
                        change.xlsxDiff = { scheduleReport };
                        return change.xlsxDiff;
                    }
                } catch {
                    signal?.throwIfAborted();
                }
            }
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

    return { setupSyncListeners, ensureDriveChangesModalController, handleGoogleDriveSync };
}
