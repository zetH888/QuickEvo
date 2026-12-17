import { driveDocumentKey } from '../storage/docs-db.js';

export function createDriveUnifiedSyncApplication(cfg) {
    if (!cfg || typeof cfg.getApi !== 'function') throw new Error('drive-unified-sync-application: brak getApi');

    let isImporting = false;
    let connectSession = null;
    let connectSeq = 0;
    let pendingManualRequest = null;
    let pendingManualRunScheduled = false;

    function hasActiveSession() {
        return Boolean(connectSession && !connectSession.cancelled);
    }

    function nowMs() {
        return Date.now();
    }

    function schedulePendingManualRun(delayMs = 0) {
        if (pendingManualRunScheduled) return;
        pendingManualRunScheduled = true;
        window.setTimeout(() => {
            pendingManualRunScheduled = false;
            const req = pendingManualRequest;
            if (!req) return;

            const enqueuedAt = Number(req?.enqueuedAt);
            const ageMs = Number.isFinite(enqueuedAt) ? Math.max(0, nowMs() - enqueuedAt) : 0;
            if (ageMs > 30_000) {
                pendingManualRequest = null;
                try {
                    cfg.showModal?.('Google Drive', 'Nie udało się uruchomić kolejnej synchronizacji. Spróbuj ponownie.');
                } catch { }
                return;
            }

            if (isImporting || hasActiveSession()) {
                const prevDelay = Number(req?.retryDelayMs);
                const nextDelay = Math.min(750, Math.max(50, Number.isFinite(prevDelay) ? prevDelay : 50) * 2);
                pendingManualRequest = { ...req, retryDelayMs: nextDelay };
                schedulePendingManualRun(nextDelay);
                return;
            }

            pendingManualRequest = null;
            start({ source: req?.source || 'unknown' }).catch(() => { });
        }, Math.max(0, Number(delayMs) || 0));
    }

    function formatMonthYearLabel({ year, month }) {
        const y = Number(year);
        const m = Number(month);
        if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) return '';
        try {
            const raw = new Intl.DateTimeFormat('pl-PL', { month: 'long' }).format(new Date(y, m - 1, 1));
            const safe = String(raw || '').trim();
            const monthName = safe && typeof cfg.toTitleCase === 'function' ? cfg.toTitleCase(safe) : safe;
            return monthName ? `${monthName} ${y}` : `${m}/${y}`;
        } catch {
            return `${m}/${y}`;
        }
    }

    function listScheduleDriveFiles(files) {
        const list = Array.isArray(files) ? files : [];
        const parseStrict = typeof cfg.parseScheduleMetaStrictXlsx === 'function' ? cfg.parseScheduleMetaStrictXlsx : (() => null);
        const candidates = [];

        for (const f of list) {
            const name = String(f?.name || '').trim();
            const meta = parseStrict(name);
            if (!meta) continue;
            candidates.push({ ...f, _scheduleMeta: meta });
        }

        candidates.sort((a, b) => {
            const ta = Number.isFinite(Number(a?.driveModifiedAt)) ? Number(a.driveModifiedAt) : 0;
            const tb = Number.isFinite(Number(b?.driveModifiedAt)) ? Number(b.driveModifiedAt) : 0;
            if (tb !== ta) return tb - ta;
            return String(a?.name || '').localeCompare(String(b?.name || ''), 'pl', { sensitivity: 'base' });
        });

        return candidates;
    }

    /**
     * Sprawdza, czy wpis reprezentuje lokalne usunięcie pliku,
     * bo plik zniknął już z Google Drive.
     *
     * @param {any} file
     * @returns {boolean}
     */
    function isLocalDeleteChange(file) {
        return Boolean(file?.isDeletedOnDrive) || String(file?.qeAction || '').trim() === 'delete_local';
    }

    /**
     * Filtruje wpisy wymagające lokalnego usunięcia.
     *
     * @param {any[]} files
     * @returns {any[]}
     */
    function getLocalDeleteChanges(files) {
        const list = Array.isArray(files) ? files : [];
        return list.filter(isLocalDeleteChange);
    }

    /**
     * Otwiera modal potwierdzający lokalne usunięcie plików, które zniknęły z Drive.
     *
     * @param {any[]} files
     * @param {string} token
     * @param {{ source?: string }} opts
     * @returns {void}
     */
    function confirmLocalDeletes(files, token, context = {}) {
        const removals = getLocalDeleteChanges(files);
        if (removals.length === 0) {
            applyFiles(files, token, context);
            return;
        }

        const buildHtml = typeof cfg.buildDeletionConfirmationModalHtml === 'function'
            ? cfg.buildDeletionConfirmationModalHtml
            : (() => 'Te pliki zostaną usunięte lokalnie.');

        cfg.showModal('Potwierdź lokalne usunięcie', buildHtml(removals), [
            { label: 'Usuń lokalnie i synchronizuj', class: 'modal-btn--primary', onClick: () => applyFiles(files, token, context) },
            {
                label: 'Wróć',
                onClick: () => {
                    showChangesModal(files, token, context);
                }
            }
        ]);
    }

    /**
     * Otwiera główny modal zmian wykrytych podczas synchronizacji Google Drive.
     *
     * @param {any[]} files
     * @param {string} token
     * @param {{ source?: string }} opts
     * @returns {void}
     */
    function showChangesModal(files, token, context = {}) {
        const { unavailableSources = [], conflicts = 0, uncertain = 0, source } = context;
        const list = Array.isArray(files) ? files : [];
        const hasDeletes = getLocalDeleteChanges(list).length > 0;
        const primaryLabel = hasDeletes ? 'Zastosuj zmiany' : 'Nadpisz zmienione';

        const notice = [
            unavailableSources.length ? '<p>Nie odczytano wszystkich źródeł. Ich lokalne pliki zostaną zachowane.</p>' : '',
            conflicts ? `<p>Pominięto dokumenty z konfliktem źródła: ${conflicts}.</p>` : '',
            uncertain ? `<p>Zachowano dokumenty bez potwierdzonego usunięcia: ${uncertain}.</p>` : ''
        ].join('');
        cfg.showModal('Synchronizacja Google Drive', notice + cfg.buildChangesModalHtml(list), [
            {
                label: primaryLabel,
                class: 'modal-btn--primary',
                onClick: () => {
                    if (hasDeletes) {
                        return confirmLocalDeletes(list, token, context);
                    }
                    return applyFiles(list, token, context);
                }
            },
            { label: 'Anuluj', onClick: () => {
                if (!context.profile?.signal.aborted) cfg.onSyncAttempt?.('CANCELLED');
                safeCall(() => cfg.logAction?.('sync', { phase: 'cancelled', source: source || 'unknown' }, 'INFO'));
            } }
        ]);
        try { cfg.initChangesModal?.(list, token); } catch { }
    }

    async function collectDriveFiles(folderIdRoutes, folderIdSchedule, driverContactsFileId, driverRegistrationsFileId, token, { signal } = {}) {
        const api = cfg.getApi();
        const unavailableSources = [];

        async function readMetadata(id, kind) {
            if (!id) return null;
            try {
                const file = await api.getFileMetadata(id, token, { signal });
                if (file?.id !== id || !file?.name) throw new Error('Niekompletne metadane Google Drive');
                if (file.trashed || file.canDownload === false) {
                    cfg.onSourceAccess?.(kind, false);
                    unavailableSources.push({ kind, denied: true });
                    return null;
                }
                return file;
            } catch (error) {
                if (signal?.aborted || error?.name === 'AbortError') throw error;
                unavailableSources.push({ kind, denied: error?.status === 403 || error?.status === 404 });
                if ([403, 404].includes(error?.status)) cfg.onSourceAccess?.(kind, false);
                safeCall(() => cfg.logAction?.('sync', {
                    phase: 'source_metadata_failed', kind, status: error?.status
                }, 'WARN'));
                return null;
            }
        }

        const [routes, scheduleAll, driverContacts, driverRegistrations] = await Promise.all([
            api.crawlFolder(folderIdRoutes, token, { signal }),
            api.listFolderFilesShallow(folderIdSchedule, token, { signal }),
            readMetadata(driverContactsFileId, 'driver_contacts'),
            readMetadata(driverRegistrationsFileId, 'driver_registrations')
        ]);
        if (!Array.isArray(routes) || !Array.isArray(scheduleAll)) {
            throw new Error('Niekompletna lista plików Google Drive');
        }
        const scheduleFiles = listScheduleDriveFiles(scheduleAll);
        return { routes, scheduleFiles, scheduleAll, driverContacts, driverRegistrations, unavailableSources };
    }

    async function computeChanges({ routes, scheduleFiles, scheduleAll, driverContacts, driverRegistrations }, token, signal) {
        const records = await cfg.listDbFiles();
        if (!Array.isArray(records)) throw new Error('Nie można odczytać lokalnej listy dokumentów');
        const localById = new Map(records.filter(record => record.driveFileId)
            .map(record => [record.driveFileId, record]));
        const legacyByName = new Map(records.filter(record => !record.driveFileId)
            .map(record => [record.name, record]));
        const readFiles = [...routes, ...scheduleAll, driverContacts, driverRegistrations].filter(Boolean);
        const driveIds = new Set(readFiles.map(file => file.id));
        const idsByName = new Map();
        for (const { id, name } of readFiles) {
            if (!idsByName.has(name)) idsByName.set(name, new Set());
            idsByName.get(name).add(id);
        }

        const incoming = [
            ...routes.map(file => ({ ...file, qeKind: 'route' })),
            ...scheduleFiles.map(file => ({ ...file, qeKind: 'schedule' })),
            ...(driverContacts ? [{ ...driverContacts, qeKind: 'driver_contacts' }] : []),
            ...(driverRegistrations ? [{ ...driverRegistrations, qeKind: 'driver_registrations' }] : [])
        ];
        const targetsById = new Map();
        for (const file of incoming) {
            const targets = targetsById.get(file.id) || new Set();
            targets.add(JSON.stringify([file.name, file.qeKind, file.topLevelFolderName || '']));
            targetsById.set(file.id, targets);
        }

        const changed = [];
        const skippedFiles = [];
        const conflicts = new Set();
        const seen = new Set();
        for (const file of incoming) {
            const { id, name, qeKind } = file;
            if (seen.has(id)) continue;
            seen.add(id);
            const existing = localById.get(id);
            const legacy = legacyByName.get(name);
            const legacyKind = legacy?.sourceKind || (cfg.isScheduleFileName?.(name) ? 'schedule' : 'route');
            const adoptedLegacy = !existing && legacy && idsByName.get(name)?.size === 1 && legacyKind === qeKind
                ? legacy : null;
            const previous = existing || adoptedLegacy;
            if (targetsById.get(id)?.size > 1 || (existing?.sourceKind && existing.sourceKind !== qeKind)) {
                conflicts.add(id);
                skippedFiles.push({ name, reason: 'Konflikt źródła dokumentu' });
                continue;
            }
            const prev = Number(previous?.driveModifiedAt) || null;
            const next = Number(file.driveModifiedAt) || null;
            const renamed = previous && previous.name !== name;
            const moved = qeKind === 'route' && previous?.driveFileId &&
                String(previous.topLevelFolderName || '') !== String(file.topLevelFolderName || '');
            if (previous?.driveFileId && !renamed && !moved && prev && next && prev >= next &&
                !cfg.requiresSourceRefresh?.(qeKind)) {
                skippedFiles.push({ name, reason: 'Dane aktualne' });
                continue;
            }

            let reason = 'Nowy plik';
            if (renamed) reason = 'Zmieniono nazwę na Google Drive';
            else if (moved) reason = 'Zmieniono folder trasy na Google Drive';
            else if (qeKind === 'driver_contacts') reason = 'Zmiany w kontaktach kierowców';
            else if (qeKind === 'driver_registrations') reason = 'Zmiany w rejestracjach kierowców';
            else if (qeKind === 'schedule') {
                const label = file._scheduleMeta ? formatMonthYearLabel(file._scheduleMeta) : '';
                reason = label ? `Zmiany w grafiku na ${label}` : 'Zmiany w grafiku';
            } else if (previous) reason = previous.driveFileId ? 'Nowsza wersja na Google Drive' : 'Powiązanie z dokumentem Google Drive';

            changed.push({
                ...file,
                key: driveDocumentKey(id),
                previous,
                adoptedLegacy,
                previousDriveModifiedAt: prev,
                isNewInDb: !previous,
                changeReason: reason
            });
        }

        const missing = records.filter(record => record.driveFileId && !driveIds.has(record.driveFileId) &&
            (record.sourceKind === 'route' || record.sourceKind === 'schedule'));
        let uncertain = 0;
        if (missing.length) {
            await cfg.runWithConcurrency(missing, 4, async record => {
                signal.throwIfAborted();
                try {
                    const metadata = await cfg.getApi().getFileMetadata(record.driveFileId, token, { signal });
                    signal.throwIfAborted();
                    if (metadata?.id === record.driveFileId && metadata.trashed === true) {
                        changed.push({
                            name: record.name,
                            key: record.key || driveDocumentKey(record.driveFileId),
                            previous: record,
                            id: '',
                            qeKind: record.sourceKind,
                            qeAction: 'delete_local',
                            isDeletedOnDrive: true,
                            isNewInDb: false,
                            changeReason: 'Plik usunięty z Google Drive',
                            previousDriveModifiedAt: Number(record.driveModifiedAt) || null,
                            driveModifiedAt: null
                        });
                        return;
                    }
                } catch (error) {
                    if (signal.aborted) throw error;
                }
                uncertain += 1;
                skippedFiles.push({ name: record.name, reason: 'Nie potwierdzono usunięcia na Dysku' });
            });
        }

        changed.sort((a, b) => {
            const aa = isLocalDeleteChange(a) ? 0 : 1;
            const bb = isLocalDeleteChange(b) ? 0 : 1;
            if (aa !== bb) return aa - bb;
            const ka = String(a?.qeKind || 'route');
            const kb = String(b?.qeKind || 'route');
            if (ka !== kb) return ka.localeCompare(kb, 'pl', { sensitivity: 'base' });
            return String(a?.name || '').localeCompare(String(b?.name || ''), 'pl', { sensitivity: 'base' });
        });

        return { changed, conflicts: conflicts.size, uncertain, skippedFiles };
    }

    async function applyFiles(files, token, { source, unavailableSources = [], conflicts = 0, uncertain = 0, skippedFiles = [], profile, sessionId } = {}) {
        const api = cfg.getApi();
        const list = Array.isArray(files) ? files : [];
        if (!api) throw new Error('Moduł Google Drive jest niedostępny');
        if (!list.length || isImporting || profile?.signal.aborted ||
            (sessionId !== undefined && sessionId !== connectSeq)) return;
        const cancel = new AbortController();
        const signal = profile ? AbortSignal.any([cancel.signal, profile.signal]) : cancel.signal;

        const started = Date.now();
        isImporting = true;
        cfg.setButtonsBusy(true);
        try { cfg.logAction?.('sync', { phase: 'process', count: list.length, source: source || 'unknown' }); } catch { }

        const isWelcomeVisible = Boolean(cfg.isWelcomeVisible?.());
        if (isWelcomeVisible) {
            try { cfg.prepareWelcomeProgressList?.(); } catch { }
        }

        cfg.setUploadUiVisible(true, list.length);
        cfg.setUploadProgressValue(0);
        cfg.setUploadStatusText(`Google Drive: synchronizacja ${list.length} plik(ów)...`, { animate: false });

        /**
         * Podsumowanie jest używane przez wspólny renderer importu (UI) do rozróżnienia:
         * - nowych plików (pierwszy zapis w IndexedDB),
         * - plików nadpisanych (istniały wcześniej),
         * - plików usuniętych lokalnie po wykryciu braku na Google Drive.
         */
        const scheduleReports = [];
        const summary = { files: [], newFiles: [], updatedFiles: [], removedFiles: [], rawRouteFiles: [], failedFiles: [], skippedFiles, records: 0, errors: 0, unavailableSources, conflicts, uncertain };
        const before = cfg.getAllDataLength();
        cfg.onSyncAttempt?.('IN_PROGRESS');
        cfg.showModal('Synchronizacja Google Drive', 'Importowanie zatwierdzonych plików…', [
            { label: 'Anuluj', onClick: () => cancel.abort() }
        ]);

        try {
            const progressItems = new Map();
            if (isWelcomeVisible) {
                for (const file of list) {
                    const name = String(file?.name || '').trim();
                    if (!name) continue;
                    const progressItem = safeCall(() => cfg.createWelcomeItem(name), null);
                    if (progressItem) {
                        progressItems.set(file.key, progressItem);
                        safeCall(() => cfg.appendWelcomeItem(progressItem), undefined);
                    }
                }
                if (list.length > 0) {
                    const first = list.find(f => progressItems.has(f.key));
                    if (first) {
                        const item = progressItems.get(first.key);
                        safeCall(() => cfg.scrollWelcomeItemIntoView(item), undefined);
                    }
                }
            }

            let processed = 0;
            let indexNeedsRebuild = false;

            const importFiles = () => cfg.runWithConcurrency(list, 4, async (file) => {
                if (signal.aborted) return;
                const name = String(file?.name || '').trim();
                const id = String(file?.id || '').trim();
                if (!name || (!id && !isLocalDeleteChange(file))) {
                    processed += 1;
                    const percent = list.length > 0 ? (processed / list.length) * 100 : 100;
                    cfg.setLoadingProgress(percent, `${Math.round(percent)}%`);
                    cfg.setUploadProgressValue(Math.round(percent));
                    return;
                }

                const progressItem = progressItems.get(file.key) || null;
                const displayName = cfg.formatFileName ? cfg.formatFileName(name) : name;

                const prevUpdatedAt = Number(file.previous?.updatedAt) || null;

                try {
                    signal.throwIfAborted();
                    if (isLocalDeleteChange(file)) {
                        cfg.setLoadingStatusText(`Usuwanie lokalne: ${displayName}...`);
                        cfg.setUploadStatusText({ prefix: 'Usuwam lokalnie: ', content: `${displayName}...` });

                        if (typeof cfg.deleteDbFiles !== 'function') {
                            throw new Error('Brak deleteDbFiles w konfiguracji synchronizacji');
                        }

                        await cfg.deleteDbFiles([file.key], { expected: file.previous });
                        profile?.signal.throwIfAborted();
                        cfg.removeFileData(file.key);

                        if (String(file?.qeKind || '') === 'driver_contacts') {
                            cfg.invalidateDriverContactsFile(file.key);
                        } else if (String(file?.qeKind || '') === 'driver_registrations') {
                            cfg.invalidateDriverRegistrationsFile?.(file.key);
                        } else if (String(file?.qeKind || '') === 'schedule' || cfg.isScheduleFileName(name)) {
                            cfg.invalidateScheduleFile(file.key);
                        } else {
                            try { cfg.loadedFiles?.delete?.(file.key); } catch { }
                        }

                        summary.files.push(name);
                        summary.removedFiles.push({ name, prevUpdatedAt, nextUpdatedAt: null });
                        if (progressItem) {
                            const defer = Boolean(cfg.shouldDeferWelcomeUpdates?.());
                            safeCall(() => cfg.updateWelcomeItem(progressItem, 100, 'Usunięto lokalnie', { defer }), undefined);
                        }
                    } else {
                        cfg.setLoadingStatusText(`Pobieranie: ${displayName}...`);
                        cfg.setUploadStatusText({ prefix: 'Pobieram: ', content: `${displayName}...` });
                        if (Number(file.size) > cfg.maxImportBytes) throw new Error('Plik przekracza limit 5MB');
                        const buffer = await api.downloadFileArrayBuffer(id, token, { maxBytes: cfg.maxImportBytes, signal });
                        if (!buffer?.byteLength) throw new Error('Pusty plik z Google Drive');
                        if (buffer.byteLength > cfg.maxImportBytes) throw new Error('Plik przekracza limit 5MB');

                        const kind = file.qeKind || (cfg.isScheduleFileName(name) ? 'schedule' : 'route');
                        const blob = new Blob([buffer], { type: String(file.mimeType || '') });
                        signal.throwIfAborted();
                        const prepared = await cfg.prepareFile(file, blob, kind, signal);
                        const publish = prepared.publish ?? prepared;
                        signal.throwIfAborted();
                        await cfg.putDbBlob(name, blob, {
                            driveModifiedAt: file?.driveModifiedAt ?? null,
                            driveFileId: id,
                            adoptedLegacy: file.adoptedLegacy,
                            expected: file.previous ?? null,
                            sourceKind: kind,
                            rawRoute: prepared.rawRoute,
                            routeBackup: prepared.routeBackup,
                            topLevelFolderName: file?.topLevelFolderName ?? ''
                        });

                        profile?.signal.throwIfAborted();
                        cfg.onSourceAccess?.(kind, true);
                        try {
                            if (file.adoptedLegacy) {
                                cfg.removeFileData(file.adoptedLegacy.key);
                                if (kind === 'schedule') cfg.invalidateScheduleFile(file.adoptedLegacy.key);
                                cfg.onDocumentAdopted?.(file.adoptedLegacy, file.key);
                            }
                            cfg.removeFileData(file.key);
                            publish();
                        } catch (error) {
                            indexNeedsRebuild = true;
                            throw error;
                        }

                        summary.files.push(name);
                        if (prepared.scheduleReport) scheduleReports.push(prepared.scheduleReport);
                        if (prepared.rawRoute) summary.rawRouteFiles.push({ name, reason: 'Zaimportowano w trybie tabeli źródłowej' });
                        const nextUpdatedAt = Number.isFinite(Number(file?.driveModifiedAt)) && Number(file.driveModifiedAt) > 0 ? Number(file.driveModifiedAt) : Date.now();
                        const entry = { name, prevUpdatedAt, nextUpdatedAt };
                        if (file.isNewInDb) summary.newFiles.push(entry);
                        else summary.updatedFiles.push(entry);
                        if (progressItem) {
                            const defer = Boolean(cfg.shouldDeferWelcomeUpdates?.());
                            safeCall(() => cfg.updateWelcomeItem(progressItem, 100, 'Gotowe', { defer }), undefined);
                        }
                    }
                } catch (err) {
                    if (signal.aborted) return;
                    if ([403, 404].includes(err?.status)) cfg.onSourceAccess?.(file.qeKind, false);
                    summary.errors += 1;
                    summary.failedFiles.push({ name, reason: err?.message || 'Błąd synchronizacji' });
                    try { cfg.logAction?.('sync', { fileName: name, message: err?.message ? String(err.message) : 'Błąd' }, 'ERROR'); } catch { }
                    if (progressItem) {
                        const defer = Boolean(cfg.shouldDeferWelcomeUpdates?.());
                        safeCall(() => cfg.updateWelcomeItem(progressItem, 0, 'Błąd', { isError: true, defer }), undefined);
                    }
                } finally {
                    processed += 1;
                    const nextPercent = list.length > 0 ? (processed / list.length) * 100 : 100;
                    cfg.setLoadingProgress(nextPercent, `${Math.round(nextPercent)}%`);
                    cfg.setUploadProgressValue(Math.round(nextPercent));
                }
            });

            const locks = globalThis.navigator?.locks;
            if (locks && profile) {
                await locks.request(profile.name + ':drive-sync', { ifAvailable: true }, async lock => {
                    if (!lock) throw new Error('Synchronizacja tego profilu trwa w innej karcie');
                    return importFiles();
                });
            } else {
                await importFiles();
            }

            profile?.signal.throwIfAborted();
            if (indexNeedsRebuild) await cfg.rebuildCommittedIndex();

            const incomplete = summary.errors > 0 || unavailableSources.length > 0 || conflicts > 0 || uncertain > 0;
            summary.status = cancel.signal.aborted ? 'CANCELLED'
                : incomplete ? (summary.files.length ? 'PARTIAL' : 'FAILED') : 'SUCCESS';
            const message = {
                SUCCESS: 'Synchronizacja zakończona',
                PARTIAL: 'Synchronizacja częściowa',
                FAILED: 'Błąd synchronizacji',
                CANCELLED: 'Synchronizacja anulowana'
            }[summary.status];
            cfg.hideModal?.();
            await cfg.finalizeImport(summary, before);
            if (summary.status === 'SUCCESS') cfg.onSyncSuccess?.();
            cfg.logAction?.('sync', { phase: summary.status, durationMs: Date.now() - started },
                summary.status === 'FAILED' ? 'ERROR' : summary.status === 'PARTIAL' ? 'WARN' : 'INFO');
            cfg.onSyncAttempt?.(summary.status);
            cfg.setLoadingStatusText(message);
            cfg.setUploadStatusText(`Google Drive: ${message}.`);
            cfg.setLoadingProgress(100, '100%');
            if (profile?.signal.aborted) return;
            if (summary.status !== 'SUCCESS' || scheduleReports.length) {
                const details = [
                    summary.errors ? `Pliki z błędem: ${summary.errors}.` : '',
                    unavailableSources.length ? `Źródła bez odczytu: ${unavailableSources.length}.` : '',
                    conflicts ? `Pominięte konflikty: ${conflicts}.` : '',
                    uncertain ? `Zachowane dokumenty bez potwierdzonego usunięcia: ${uncertain}.` : '',
                    summary.status === 'CANCELLED' ? `Zakończone operacje: ${summary.files.length}.` : ''
                ].filter(Boolean).join(' ');
                const report = cfg.renderScheduleReports?.(scheduleReports) || '';
                cfg.showModal(message, details + report, [{ label: 'OK', class: 'modal-btn--primary', onClick: () => {} }]);
            }
        } catch (err) {
            if (profile?.signal.aborted) return;
            cfg.onSyncAttempt?.([401, 403].includes(err?.status) ? 'ACCESS_DENIED' : 'FAILED');
            const msg = err?.message ? String(err.message) : 'Błąd synchronizacji';
            try { cfg.logAction?.('sync', { phase: 'fatal_error', message: msg }, 'ERROR'); } catch { }
            cfg.setLoadingStatusText('Błąd synchronizacji');
            cfg.setUploadStatusText(`Google Drive: ${msg}`);
            const safeMsg = typeof cfg.escapeHtml === 'function' ? cfg.escapeHtml(msg) : msg;
            cfg.showModal('Błąd synchronizacji', `Wystąpił błąd podczas synchronizacji z Google Drive: ${safeMsg}`, [
                { label: 'OK', class: 'modal-btn--primary', onClick: () => { } }
            ]);
        } finally {
            cfg.setUploadUiVisible(false);
            cfg.setButtonsBusy(false);
            isImporting = false;
        }
    }

    async function start({ source } = {}) {
        const api = cfg.getApi();
        if (!api) {
            cfg.showModal('Google Drive', 'Synchronizacja jest niedostępna (brak modułu Google Drive).');
            return;
        }

        if (isImporting) {
            cfg.setUploadStatusText('Google Drive: trwa synchronizacja plików...');
            return;
        }

        if (hasActiveSession()) {
            pendingManualRequest = { source: source || 'unknown', enqueuedAt: nowMs(), retryDelayMs: 50 };
            cfg.showModal('Google Drive', cfg.buildConnectingModalHtml('Kończę synchronizację… uruchamiam ponownie'), [
                {
                    label: 'Anuluj',
                    onClick: () => {
                        pendingManualRequest = null;
                        try { connectSession?.cancel?.(); } catch { }
                    }
                }
            ]);
            try { cfg.setLoadingStatusText?.('Kończę synchronizację…'); } catch { }
            return;
        }

        const sessionId = ++connectSeq;
        const connectingAt = Date.now();
        const abortController = new AbortController();
        const session = {
            id: sessionId,
            cancelled: false,
            abortController,
            cancel: () => {
                if (session.cancelled) return;
                session.cancelled = true;
                try { abortController.abort(); } catch { }
                if (connectSession && connectSession.id === sessionId) connectSession = null;
                try { cfg.logAction?.('sync', { phase: 'cancelled', source: source || 'unknown' }, 'INFO'); } catch { }
            }
        };
        connectSession = session;
        let profile;
        let authorizing = true;

        try { cfg.logAction?.('sync', { phase:'start', source:source || 'unknown', mode:'manual' }); } catch { }

        try {
            cfg.showModal('Google Drive', cfg.buildConnectingModalHtml('Łączenie z Google Drive...'), [
                { label: 'Anuluj', onClick: () => session.cancel() }
            ]);
            cfg.setLoadingStatusText('Łączenie z Google Drive...');

            const token = await api.getAccessToken();
            authorizing = false;
            if (session.cancelled) return;
            const folderIdRoutes = String(cfg.getFolderIdRoutes() || '').trim();
            const folderIdSchedule = String(cfg.getFolderIdSchedule() || '').trim();
            const driverContactsFileId = String(cfg.getDriverContactsFileId?.() || '').trim();
            const driverRegistrationsFileId = String(cfg.getDriverRegistrationsFileId?.() || '').trim();
            if (!folderIdRoutes) throw new Error('drive-unified-sync-application: brak folderIdRoutes');
            if (!folderIdSchedule) throw new Error('drive-unified-sync-application: brak folderIdSchedule');

            await cfg.selectProfile?.(token, abortController.signal);
            if (session.cancelled) return;
            profile = cfg.getProfile?.();
            const signal = profile ? AbortSignal.any([abortController.signal, profile.signal]) : abortController.signal;

            cfg.showModal('Google Drive', cfg.buildConnectingModalHtml('Przeszukiwanie folderów na Google Drive...'), [
                { label: 'Anuluj', onClick: () => session.cancel() }
            ]);
            cfg.setLoadingStatusText('Przeszukiwanie folderów...');

            const allFiles = await collectDriveFiles(
                folderIdRoutes,
                folderIdSchedule,
                driverContactsFileId,
                driverRegistrationsFileId,
                token,
                { signal }
            );
            signal.throwIfAborted();

            const { changed, conflicts, uncertain, skippedFiles } = await computeChanges(allFiles, token, signal);
            signal.throwIfAborted();

            const { unavailableSources } = allFiles;
            if (changed.length === 0) {
                const incomplete = unavailableSources.length > 0 || conflicts > 0 || uncertain > 0;
                cfg.logAction?.('sync', { phase: incomplete ? 'PARTIAL' : 'UP_TO_DATE',
                    durationMs: Date.now() - connectingAt }, incomplete ? 'WARN' : 'INFO');
                if (!incomplete) cfg.onSyncSuccess?.();
                cfg.onSyncAttempt?.(!incomplete ? 'UP_TO_DATE'
                    : unavailableSources.some(item => item.denied) ? 'ACCESS_DENIED' : 'PARTIAL');
                cfg.setLoadingStatusText(incomplete ? 'Niepełny odczyt Google Drive' : 'Dane aktualne.');
                const content = incomplete
                    ? [unavailableSources.length ? 'Nie odczytano wszystkich źródeł. Ich lokalne pliki zostały zachowane.' : '',
                        conflicts ? `Pominięto dokumenty z konfliktem źródła: ${conflicts}.` : '',
                        uncertain ? `Zachowano dokumenty bez potwierdzonego usunięcia: ${uncertain}.` : ''].filter(Boolean).join(' ')
                    : cfg.buildNoChangesModalHtml();
                cfg.showModal('Google Drive', content, [
                    { label: 'OK', class: 'modal-btn--primary', onClick: () => { } }
                ]);
                return;
            }

            showChangesModal(changed, token, { source, unavailableSources, conflicts, uncertain, skippedFiles, profile, sessionId });
        } catch (err) {
            if (session.cancelled || err?.name === 'AbortError') {
                if (profile && !profile.signal.aborted) cfg.onSyncAttempt?.('CANCELLED');
                return;
            }
            if (profile && !profile.signal.aborted) {
                cfg.onSyncAttempt?.([401, 403].includes(err?.status) ? 'ACCESS_DENIED' : 'FAILED');
            }

            const msg = err?.message ? String(err.message) : 'Błąd synchronizacji';
            try { cfg.logAction?.('sync', { phase: 'error', message: msg, source: source || 'unknown' }, 'ERROR'); } catch { }
            const safeMsg = typeof cfg.escapeHtml === 'function' ? cfg.escapeHtml(msg) : msg;

            if (authorizing && err?.code === 'timeout') {
                cfg.setLoadingStatusText('Upłynął czas logowania.');
                cfg.showModal('Upłynął czas logowania', 'Zamknij poprzednie okno Google i spróbuj ponownie.', [
                    { label: 'Ponów logowanie', class: 'modal-btn--primary', onClick: () => start({ source }) },
                    { label: 'Anuluj', onClick: () => {} }
                ]);
                return;
            }
            cfg.setLoadingStatusText('Błąd synchronizacji');
            cfg.showModal('Błąd synchronizacji', `Wystąpił błąd podczas łączenia z Google Drive: ${safeMsg}`, [
                { label: 'OK', class: 'modal-btn--primary', onClick: () => { } }
            ]);
        } finally {
            if (connectSession && connectSession.id === sessionId) connectSession = null;
            if (pendingManualRequest) schedulePendingManualRun();
        }
    }

    return Object.freeze({ start });
}

function safeCall(fn, fallback) {
    try { return fn(); } catch { return fallback; }
}
