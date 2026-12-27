/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { logAction } from '../devtools/log-action.js';
import { databaseName, profileSignal } from '../storage/profile.js';
import { driveSources as sources } from '../config/drive.js';
import { countPl } from '../core/schedule-changes.js';
import { buildSimpleXlsxDiff } from '../core/simple-xlsx-diff.js';
import * as driveService from '../services/drive-service.js';
import { docsDeleteFiles, docsGetBlob, docsListFiles, docsPutBlob } from '../storage/docs-db.js';
import { createDriveUnifiedSyncApplication } from './drive-unified-sync-application.js';
import { createDriveChangesModalController } from '../ui/drive/drive-changes-modal.js';
import { renderXlsxDiff } from '../ui/drive/xlsx-diff-modal.js';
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

    let syncSucceeded = false, syncDoneTimer = 0, syncIcon;

    /**
     * Konfiguruje listenery synchronizacji z Google Drive.
     */
    function setupSyncListeners() {
        if (dom.googleDriveButton) dom.googleDriveButton.addEventListener('click', async () => {
            logAction('sync', { phase: 'start', source: 'toolbar' }, 'INFO');
            await handleGoogleDriveSync({ source: 'toolbar' });
        });
        if (dom.modalOverlay) new MutationObserver(announceSyncDone).observe(dom.modalOverlay, { attributeFilter: ['class'] });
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
                syncSucceeded = true;
                queueMicrotask(announceSyncDone);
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
            loadChangesFromOtherTabs: deps.profiles.loadChangesFromOtherTabs,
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
            onRetry: () => setStepNote('Próbuję połączyć się ponownie…'),
            isSameContent: async (key, sha256) => {
                const blob = sha256 && await docsGetBlob(key);
                if (!blob) return false;
                const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
                return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('') === sha256.toLowerCase();
            },
            onFilesListed: count => setStepNote('Pliki tras na Dysku: ' + count),
            onFileSaved: (saved, total) => setStepNote(saved + ' z ' + countPl(total, 'pliku', 'plików', 'plików')),
            takeChanges: () => ensureDriveChangesModalController().takeChanges(),
            buildNoChangesModalHtml: buildDriveNoChangesModalHtml,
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
            setLoadingProgress: () => { },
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
            initChangesModal: (files, token, onRemovalChange) => ensureDriveChangesModalController().init({
                files,
                onRemovalChange,
                describe: (change, signal) => describeChange(change, token, signal),
                renderCells: async (change, signal) => renderXlsxDiff(await compareCells(change, token, signal), { escapeHtml, inline: true })
            }),
            formatFileName,
            // Bez ekranu powitalnego postęp pokazuje tylko pasek synchronizacji.
            isWelcomeVisible: () => false,
            prepareWelcomeProgressList: () => { },
            createWelcomeItem: () => null,
            appendWelcomeItem: () => { },
            scrollWelcomeItemIntoView: () => { },
            updateWelcomeItem: () => { },
            shouldDeferWelcomeUpdates: () => false,
            runWithConcurrency
        });

        return driveUnifiedSyncApplication;
    }

    /** The result of a synchronisation is a dialog over the button, so the check mark waits until it closes. */
    function announceSyncDone() {
        if (!syncSucceeded || googleDriveSyncBusyLocks || !dom.modalOverlay?.classList.contains('hidden')) return;
        syncSucceeded = false;
        showSyncDone(true);
    }

    /** After a complete synchronisation the icon of the button is a check mark for a moment. */
    function showSyncDone(done) {
        const button = dom.googleDriveButton, icon = button?.querySelector('svg path');
        if (!icon) return;
        clearTimeout(syncDoneTimer);
        syncIcon ??= icon.getAttribute('d');
        icon.setAttribute('d', done ? 'm4.5 12.5 5 5 10-11' : syncIcon);
        button.toggleAttribute('data-synced', done);
        if (done) syncDoneTimer = setTimeout(showSyncDone, 1500, false);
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
        announceSyncDone();
    }

    function ensureDriveChangesModalController() {
        if (driveChangesModalController) return driveChangesModalController;
        driveChangesModalController = createDriveChangesModalController({
            modalOverlay: dom.modalOverlay,
            modalContent: dom.modalContent,
            setElementHtml,
            runWithConcurrency,
            formatFileName
        });
        return driveChangesModalController;
    }

    /** Pobiera nową wersję pliku raz na otwarte okno. Przerwane pobieranie nie zostaje w pamięci. */
    function readRemote(change, token, signal) {
        change.remoteBlob ??= driveService.downloadFileArrayBuffer(change.id, token, { maxBytes: MAX_IMPORT_BYTES, signal })
            .then(buffer => new Blob([buffer]))
            .catch(error => { change.remoteBlob = null; throw error; });
        return change.remoteBlob;
    }

    async function readVersions(change, token, signal) {
        const previous = await docsGetBlob(change.previous?.key);
        if (!previous) throw new Error('Brak lokalnej wersji pliku');
        const next = await readRemote(change, token, signal);
        signal.throwIfAborted();
        return { previous, next };
    }

    const previewSignal = lifetime => AbortSignal.any([profileSignal(), lifetime].filter(Boolean));

    /** Co zmienia nowa wersja pliku: wpisy podglądu i uwagi do porównania. */
    async function describeChange(change, token, lifetime) {
        const signal = previewSignal(lifetime);
        const { previous, next } = await readVersions(change, token, signal);
        let described = { entries: null, notes: [] };
        try {
            described = await deps.imports.describeDriveFile(change, next, previous, signal);
        } catch {
            signal.throwIfAborted();
        }
        if (described.entries?.length || described.notes.length) return { ...described, entries: described.entries ?? [] };
        // Something else in the sheet, such as a heading. The cells are one tap away in the list of files.
        const { changes } = await compareCells(change, token, lifetime);
        const kind = change.qeKind === 'schedule' ? 'schedule' : change.qeKind === 'route' ? 'route' : 'person';
        return { notes: [], entries: changes.length ? [{ kind, title: formatFileName(change.name), date: null, count: 1,
            sub: 'inne zmiany w arkuszu, komórki: ' + changes.length, to: 'zmieniono' }] : [] };
    }

    async function compareCells(change, token, lifetime) {
        const signal = previewSignal(lifetime);
        const { previous, next } = await readVersions(change, token, signal);
        return buildSimpleXlsxDiff({
            fileName: change.name, oldSource: previous, oldFileName: change.previous.name, newSource: next, signal
        });
    }

    /** Kroki synchronizacji. Bieżący nosi dokładny opis, zakończone są odhaczone. */
    function buildDriveConnectingModalHtml(stageText, current = 0) {
        const steps = ['Połączono z Dyskiem', 'Lista plików sprawdzona', 'Podgląd zmian', 'Zapis w aplikacji'];
        const waiting = ['Połączenie z Dyskiem', 'Szukanie zmian', 'Podgląd zmian', 'Zapis w aplikacji'];
        const items = steps.map((done, index) => index < current ? `<li class="is-done"><b>${done}</b></li>`
            : index > current ? `<li><b>${waiting[index]}</b></li>`
            : `<li class="is-current" aria-current="step"><b>${escapeHtml(stageText)}</b><small class="sync-step-note" role="status"></small></li>`);
        return `<ol class="sync-steps">${items.join('')}</ol>`;
    }

    function setStepNote(text) {
        const note = dom.modalContent?.querySelector('.sync-step-note');
        if (note) note.textContent = text;
    }

    function buildDriveNoChangesModalHtml() {
        return 'Na Dysku nie ma nowych zmian.';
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
