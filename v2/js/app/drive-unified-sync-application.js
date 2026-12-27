import { driveDocumentKey } from '../storage/docs-db.js';
import { countPl } from '../core/schedule-changes.js';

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

    /** Arkusze z folderu grafików, których nazwa nie mówi, na jaki są miesiąc. */
    function listUnnamedSchedules(all, recognized) {
        const known = new Set(recognized.map(({ id }) => id));
        // Excel keeps a „~$” lock file next to a sheet that someone has open.
        return all.filter(({ id, name }) => !known.has(id) && /\.xlsx?$/i.test(name) && !name.startsWith('~$')).map(({ name }) => name);
    }

    function describeUnnamed(names) {
        if (!names?.length) return '';
        const one = names.length === 1;
        return `<p>${one ? 'Pominięto plik z folderu grafików, bo jego nazwa nie zawiera' : 'Pominięto pliki z folderu grafików, bo ich nazwy nie zawierają'} miesiąca i roku: ${
            nameList(names)}. Przykład dobrej nazwy: „GRAFIK GRUDZIEŃ 2026”.</p>`;
    }

    function nameList(names, limit = 5) {
        const escape = cfg.escapeHtml ?? (() => '');
        const format = cfg.formatFileName ?? (name => name);
        const rest = names.length - limit;
        return names.slice(0, limit).map(name => '„' + escape(format(name)) + '”').join(', ') + (rest > 0 ? ` i jeszcze ${rest}` : '');
    }

    /** Jedno zdanie na przyczynę, z nazwami plików. */
    function describeFailed(failedFiles) {
        const byReason = new Map();
        for (const { name, reason } of failedFiles) byReason.set(reason, [...byReason.get(reason) ?? [], name]);
        return [...byReason].map(([reason, names]) => `Nie zapisano ${countPl(names.length, 'pliku', 'plików', 'plików')}: ${nameList(names)}. Powód: ${
            (cfg.escapeHtml ?? (() => ''))(reason.replace(/\.$/, ''))}.`);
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
     * Otwiera główny modal zmian wykrytych podczas synchronizacji Google Drive.
     *
     * @param {any[]} files
     * @param {string} token
     * @param {{ source?: string }} opts
     * @returns {void}
     */
    function showChangesModal(files, token, context = {}) {
        const { unavailableSources = [], conflicts = 0, uncertain = 0, unnamedSchedules, source } = context;
        const list = Array.isArray(files) ? files : [];
        let removeDeleted = true;

        const notice = [
            unavailableSources.length ? '<p>Nie odczytano wszystkich źródeł. Ich lokalne pliki zostaną zachowane.</p>' : '',
            conflicts ? `<p>Pominięto dokumenty z konfliktem źródła: ${conflicts}.</p>` : '',
            uncertain ? `<p>Zachowano dokumenty bez potwierdzonego usunięcia: ${uncertain}.</p>` : '',
            describeUnnamed(unnamedSchedules)
        ].join('');
        cfg.showModal('Zmiany na Dysku', notice + cfg.buildChangesModalHtml(list), [
            {
                // The preview names the exact action, also the files to remove, and updates the label.
                label: 'Zapisz zmiany',
                class: 'modal-btn--primary',
                onClick: () => applyFiles(removeDeleted ? list : list.filter(file => !isLocalDeleteChange(file)), token,
                    { ...context, changes: cfg.takeChanges?.(), kept: !removeDeleted })
            },
            { label: 'Anuluj', class: 'modal-close', onClick: () => {
                if (!context.profile?.signal.aborted) cfg.onSyncAttempt?.('CANCELLED');
                safeCall(() => cfg.logAction?.('sync', { phase: 'cancelled', source: source || 'unknown' }, 'INFO'));
            } }
        ]);
        try { cfg.initChangesModal?.(list, token, checked => { removeDeleted = checked; }); } catch { }
    }

    function describeAbsent(absent) {
        if (!absent?.length) return '';
        const escape = cfg.escapeHtml ?? (() => '');
        const format = cfg.formatFileName ?? (name => name);
        return '<p>Tych plików nie ma już w folderze na Dysku, ale nadal są w aplikacji:</p><ul>' +
            absent.map(({ name }) => '<li>' + escape(format(name)) + '</li>').join('') + '</ul>';
    }

    /** Wynik synchronizacji: ikona (ok, warn, error) obok tytułu okna, pod nim zdania i mniejszy dopisek. */
    function resultHtml(kind, lines, note = '') {
        return `<div class="sync-result is-${kind}">` + [lines].flat().filter(Boolean).map(line => `<p>${line}</p>`).join('') +
            (note ? `<small>${note}</small>` : '') + '</div>';
    }

    function showFailure(error, text, retry) {
        const actions = [
            { label: 'Spróbuj ponownie', class: 'modal-btn--primary', onClick: retry },
            { label: 'Zamknij', onClick: () => {} }
        ];
        if (isOffline(error)) {
            cfg.showModal('Brak połączenia', resultHtml('error', ['Nie udało się połączyć z Dyskiem Google.',
                'Sprawdź internet i spróbuj ponownie.']), actions);
            return;
        }
        if (error?.status === 401) {
            cfg.showModal('Logowanie wygasło', resultHtml('warn', 'Google zakończył logowanie. Zaloguj się ponownie.'), actions);
            return;
        }
        const message = String(error?.message || '');
        cfg.showModal('Błąd synchronizacji', resultHtml('error', text,
            message && 'Szczegóły: ' + (cfg.escapeHtml?.(message) ?? message)), actions);
    }

    /** Przycisk usuwa tylko pliki wymienione nad nim. Bez niego zostają, jak dotąd. */
    function absentActions(absent, token, context) {
        if (!absent?.length) return [];
        const keys = new Set(absent.map(({ name }) => name));
        return [{
            label: `Usuń z aplikacji (${absent.length})`,
            onClick: () => applyFiles(absent, token, { ...context, absent: [],
                uncertain: Math.max(0, context.uncertain - absent.length),
                skippedFiles: context.skippedFiles.filter(({ name }) => !keys.has(name)) })
        }];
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
            api.crawlFolder(folderIdRoutes, token, { signal, onRetry: cfg.onRetry, onProgress: count => cfg.onFilesListed?.(count) }),
            api.listFolderFilesShallow(folderIdSchedule, token, { signal, onRetry: cfg.onRetry }),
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
            // A file replaced from someone's computer keeps the date it had there, so a newer content can have an older date.
            const older = Boolean(previous?.driveFileId && prev && next && prev > next);
            if (previous?.driveFileId && !renamed && !moved && prev && next && prev >= next &&
                !cfg.requiresSourceRefresh?.(qeKind) && (!older || await cfg.isSameContent?.(previous.key, file.sha256))) {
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
            } else if (older) reason = 'Inna wersja na Google Drive, ze starszą datą';
            else if (previous) reason = previous.driveFileId ? 'Nowsza wersja na Google Drive' : 'Powiązanie z dokumentem Google Drive';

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
        // Files that left the Drive folder. They stay here until the person chooses to remove them.
        const absent = [];
        // An empty folder more likely means lost access than every file moved away.
        const listed = { route: routes.length > 0, schedule: scheduleAll.length > 0 };
        const localDelete = (record, changeReason) => ({
            name: record.name,
            key: record.key || driveDocumentKey(record.driveFileId),
            previous: record,
            id: '',
            qeKind: record.sourceKind,
            qeAction: 'delete_local',
            isDeletedOnDrive: true,
            isNewInDb: false,
            changeReason,
            previousDriveModifiedAt: Number(record.driveModifiedAt) || null,
            driveModifiedAt: null
        });
        if (missing.length) {
            await cfg.runWithConcurrency(missing, 4, async record => {
                signal.throwIfAborted();
                try {
                    const metadata = await cfg.getApi().getFileMetadata(record.driveFileId, token, { signal });
                    signal.throwIfAborted();
                    if (metadata?.id === record.driveFileId && metadata.trashed === true) {
                        changed.push(localDelete(record, 'Plik usunięty z Google Drive'));
                        return;
                    }
                    if (metadata?.id === record.driveFileId && listed[record.sourceKind]) {
                        absent.push(localDelete(record, 'Pliku nie ma już w folderze na Google Drive'));
                    }
                } catch (error) {
                    if (signal.aborted) throw error;
                    if (error?.status === 404 && listed[record.sourceKind]) {
                        absent.push(localDelete(record, 'Pliku nie ma już na Google Drive'));
                    }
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

        return { changed, conflicts: conflicts.size, uncertain, absent, skippedFiles };
    }

    async function applyFiles(files, token, { source, unavailableSources = [], conflicts = 0, uncertain = 0, absent = [], unnamedSchedules = [], skippedFiles = [], changes = null, kept = false, profile, sessionId } = {}) {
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
        const summary = { files: [], newFiles: [], updatedFiles: [], removedFiles: [], rawRouteFiles: [], partialRouteFiles: [], failedFiles: [], skippedFiles, records: 0, errors: 0, unavailableSources, conflicts, uncertain, changes, kept };
        const before = cfg.getAllDataLength();
        cfg.onSyncAttempt?.('IN_PROGRESS');
        cfg.showModal('Synchronizacja', cfg.buildConnectingModalHtml?.('Zapisuję w aplikacji...', 3) ?? 'Importowanie zatwierdzonych plików…', [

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
            // Without a connection or a sign-in every next download would wait and fail the same way.
            let lost = null;
            let indexNeedsRebuild = false;

            const importFiles = async () => {
                // Files saved by another tab since the preview must not stay old in this one.
                await cfg.loadChangesFromOtherTabs?.();
                await importList();
            };
            const importList = () => cfg.runWithConcurrency(list, 4, async (file) => {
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
                        if (lost) throw lost;
                        const buffer = await api.downloadFileArrayBuffer(id, token, { maxBytes: cfg.maxImportBytes, signal, onRetry: cfg.onRetry }).catch(error => {
                            if (!signal.aborted && (error?.status === 401 || isOffline(error) && !error.interrupted)) lost = error;
                            throw error;
                        });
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
                        if (prepared.rawRoute) summary.rawRouteFiles.push({ name, reason: 'Zaimportowano w trybie tabeli źródłowej' });
                        if (prepared.skippedSheets) summary.partialRouteFiles.push({ name, reason: prepared.skippedSheets.join(', ') });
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
                    summary.failedFiles.push({ name, reason: failureReason(err), retry: canRetry(err) });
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
                    cfg.onFileSaved?.(processed, list.length);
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
            // The changes were on the screen before the approval, so a complete import does not list them again.
            if (summary.status !== 'SUCCESS') {
                const details = [
                    ...describeFailed(summary.failedFiles),
                    unavailableSources.length ? `Źródła bez odczytu: ${unavailableSources.length}.` : '',
                    conflicts ? `Pominięte konflikty: ${conflicts}.` : '',
                    uncertain ? `Zachowane dokumenty bez potwierdzonego usunięcia: ${uncertain}.` : '',
                    summary.status === 'CANCELLED' ? `Zakończone operacje: ${summary.files.length}.` : ''
                ];
                const failed = summary.status === 'FAILED';
                const retry = failed || summary.status === 'PARTIAL' && summary.failedFiles.some(file => file.retry);
                cfg.showModal(message, resultHtml(failed ? 'error' : 'warn', details) + describeAbsent(absent), [
                    ...(retry ? [{ label: 'Spróbuj ponownie', class: 'modal-btn--primary', onClick: () => start({ source }) }] : []),
                    ...absentActions(absent, token, { source, unavailableSources, conflicts, uncertain, skippedFiles, profile, sessionId }),
                    retry ? { label: 'Zamknij', onClick: () => {} } : { label: 'OK', class: 'modal-btn--primary', onClick: () => {} }
                ]);
            }
        } catch (err) {
            if (profile?.signal.aborted) return;
            cfg.onSyncAttempt?.([401, 403].includes(err?.status) ? 'ACCESS_DENIED' : 'FAILED');
            const msg = err?.message ? String(err.message) : 'Błąd synchronizacji';
            try { cfg.logAction?.('sync', { phase: 'fatal_error', message: msg }, 'ERROR'); } catch { }
            cfg.setLoadingStatusText('Błąd synchronizacji');
            cfg.setUploadStatusText(`Google Drive: ${msg}`);
            showFailure(err, 'Zapis zmian z Dysku został przerwany.', () => start({ source }));
        } finally {
            cfg.setUploadUiVisible(false);
            cfg.setButtonsBusy(false);
            isImporting = false;
        }
    }

    async function start({ source } = {}) {
        const api = cfg.getApi();
        if (!api) {
            cfg.showModal('Google Drive', resultHtml('error', 'Synchronizacja jest niedostępna (brak modułu Google Drive).'));
            return;
        }

        if (isImporting) {
            cfg.setUploadStatusText('Google Drive: trwa synchronizacja plików...');
            return;
        }

        if (hasActiveSession()) {
            pendingManualRequest = { source: source || 'unknown', enqueuedAt: nowMs(), retryDelayMs: 50 };
            cfg.showModal('Synchronizacja', cfg.buildConnectingModalHtml('Kończę synchronizację… uruchamiam ponownie', 0), [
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
            cfg.showModal('Synchronizacja', cfg.buildConnectingModalHtml('Łączenie z Google Drive...', 0), [
                { label: 'Anuluj', onClick: () => session.cancel() }
            ]);
            cfg.setLoadingStatusText('Łączenie z Google Drive...');

            const token = await api.getAccessToken({ signal: abortController.signal });
            authorizing = false;
            if (session.cancelled) return;
            const folderIdRoutes = String(cfg.getFolderIdRoutes() || '').trim();
            const folderIdSchedule = String(cfg.getFolderIdSchedule() || '').trim();
            const driverContactsFileId = String(cfg.getDriverContactsFileId?.() || '').trim();
            const driverRegistrationsFileId = String(cfg.getDriverRegistrationsFileId?.() || '').trim();
            if (!folderIdRoutes) throw new Error('drive-unified-sync-application: brak folderIdRoutes');
            if (!folderIdSchedule) throw new Error('drive-unified-sync-application: brak folderIdSchedule');

            await cfg.selectProfile?.(token, abortController.signal, cfg.onRetry);
            if (session.cancelled) return;
            profile = cfg.getProfile?.();
            const signal = profile ? AbortSignal.any([abortController.signal, profile.signal]) : abortController.signal;

            cfg.showModal('Synchronizacja', cfg.buildConnectingModalHtml('Szukam zmian...', 1), [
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

            const { changed, conflicts, uncertain, absent, skippedFiles } = await computeChanges(allFiles, token, signal);
            signal.throwIfAborted();
            // The comparison reads the database, so this tab must show what is in it.
            await cfg.loadChangesFromOtherTabs?.();
            signal.throwIfAborted();

            const { unavailableSources } = allFiles;
            const unnamedSchedules = listUnnamedSchedules(allFiles.scheduleAll, allFiles.scheduleFiles);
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
                        uncertain ? `Zachowano dokumenty bez potwierdzonego usunięcia: ${uncertain}.` : '']
                    : cfg.buildNoChangesModalHtml();
                const checkedAt = 'Sprawdzono o ' + new Date().toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
                const context = { source, unavailableSources, conflicts, uncertain, absent, skippedFiles, profile, sessionId };
                cfg.showModal(incomplete ? 'Niepełna synchronizacja' : 'Dane aktualne',
                    resultHtml(incomplete || unnamedSchedules.length ? 'warn' : 'ok', content, checkedAt) + describeUnnamed(unnamedSchedules) + describeAbsent(absent), [
                    ...absentActions(absent, token, context),
                    { label: 'OK', class: 'modal-btn--primary', onClick: () => { } }
                ]);
                return;
            }

            showChangesModal(changed, token, { source, unavailableSources, conflicts, uncertain, absent, unnamedSchedules, skippedFiles, profile, sessionId });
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

            if (authorizing && err?.code === 'timeout') {
                cfg.setLoadingStatusText('Upłynął czas logowania.');
                cfg.showModal('Upłynął czas logowania', resultHtml('warn', 'Zamknij poprzednie okno Google i spróbuj ponownie.'), [
                    { label: 'Ponów logowanie', class: 'modal-btn--primary', onClick: () => start({ source }) },
                    { label: 'Anuluj', onClick: () => {} }
                ]);
                return;
            }
            const interrupted = authorizing && {
                popup_closed: 'Okno logowania Google zostało zamknięte.',
                popup_failed_to_open: 'Przeglądarka zablokowała okno logowania Google. Zezwól na wyskakujące okna i spróbuj ponownie.',
                access_denied: 'Nie udzielono dostępu do Dysku Google.'
            }[err?.code];
            if (interrupted) {
                cfg.setLoadingStatusText('Logowanie przerwane.');
                cfg.showModal('Logowanie przerwane', resultHtml('warn', interrupted), [
                    { label: 'Ponów logowanie', class: 'modal-btn--primary', onClick: () => start({ source }) },
                    { label: 'Anuluj', onClick: () => {} }
                ]);
                return;
            }
            cfg.setLoadingStatusText('Błąd synchronizacji');
            showFailure(err, 'Nie udało się sprawdzić zmian na Dysku.', () => start({ source }));
        } finally {
            if (connectSession && connectSession.id === sessionId) connectSession = null;
            if (pendingManualRequest) schedulePendingManualRun();
        }
    }

    return Object.freeze({ start });
}

/** Przeglądarka nie dostała żadnej odpowiedzi: brak sieci, przekroczony czas albo niepobrany skrypt logowania. */
function isOffline(error) {
    return globalThis.navigator?.onLine === false || error?.name === 'TimeoutError'
        || (error instanceof TypeError && /fetch|network|load failed/i.test(error.message))
        || /^Nie udało się załadować skryptu/.test(error?.message);
}

/** Przyczyna błędu jednego pliku, słowami dla dyspozytora. */
function failureReason(error) {
    if (error?.name === 'TimeoutError') return 'Dysk Google nie odpowiada albo internet jest bardzo wolny';
    if (isOffline(error)) return 'brak połączenia z internetem';
    if (error?.name === 'QuotaExceededError') return 'brak wolnego miejsca w pamięci urządzenia';
    const { status } = error ?? {};
    if (status === 401) return 'logowanie do Google wygasło';
    if (status === 403) return 'brak dostępu do pliku na Dysku';
    if (status === 404) return 'pliku nie ma już na Dysku';
    if (status === 429) return 'Google chwilowo ogranicza liczbę pobrań, spróbuj za kilka minut';
    if (status >= 500) return 'chwilowa awaria Dysku Google';
    return error?.message || 'nieznany błąd';
}

const canRetry = error => isOffline(error) || [401, 408, 429].includes(error?.status) || error?.status >= 500;

function safeCall(fn, fallback) {
    try { return fn(); } catch { return fallback; }
}
