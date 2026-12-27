import { databaseName, profileSignal } from './profile.js';
import { openLegacyDocsDb } from './legacy-docs-db.js';

// Keep the previous release's database readable during a code rollback.
const documentsStore = 'documents';
const migrationStore = 'migration';
const migrationKey = 'legacy-documents-v3';
let connection;
// Which version of each document this tab works with. Another tab may write to the same database.
let loaded;

const versionsOf = records => new Map(records.map(record => [record.key, Number(record.updatedAt || 0)]));

/** Zapamiętuje dokumenty, z których korzysta ta karta. */
export function docsMarkLoaded(records, profile = databaseName()) {
    loaded = { profile, versions: versionsOf(records) };
}

/** Dokumenty dodane, zmienione lub usunięte w innej karcie od ostatniego wczytania w tej. */
export async function docsChangedElsewhere() {
    const profile = databaseName();
    const records = await docsListFiles();
    if (loaded?.profile !== profile) return { keys: [], accept() { } };
    const versions = versionsOf(records), { versions: known } = loaded;
    const keys = [...new Set([...known.keys(), ...versions.keys()])].filter(key => known.get(key) !== versions.get(key));
    return { keys, accept() { if (loaded?.profile === profile) docsMarkLoaded(records, profile); } };
}

/** Własny zapis nie jest zmianą z innej karty. */
function markOwnChange(profile, saved, removed = []) {
    if (loaded?.profile !== profile) return;
    for (const key of removed) loaded.versions.delete(key);
    if (saved) loaded.versions.set(saved.key, saved.updatedAt);
}

export const driveDocumentKey = id => 'drive:' + String(id).trim();
const legacyDocumentKey = name => 'legacy:' + name;

function transaction(db, stores, mode, run) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(stores, mode);
        let result;
        let reason;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(reason || tx.error || new DOMException('Przerwano transakcję', 'AbortError'));
        run(tx, value => { result = value; }, error => {
            reason = error;
            tx.abort();
        });
    });
}

function readLegacyRecords(db) {
    return transaction(db, 'files', 'readonly', (tx, result) => {
        const request = tx.objectStore('files').getAll();
        request.onsuccess = () => result(request.result);
    });
}

async function migrate(db, signal) {
    const completed = await transaction(db, migrationStore, 'readonly', (tx, result) => {
        const request = tx.objectStore(migrationStore).get(migrationKey);
        request.onsuccess = () => result(request.result);
    });
    if (completed) return;
    signal.throwIfAborted();
    const records = await readLegacyRecords(await openLegacyDocsDb());
    signal.throwIfAborted();
    await transaction(db, [documentsStore, migrationStore], 'readwrite', (tx, _result, fail) => {
        const markers = tx.objectStore(migrationStore);
        const request = markers.get(migrationKey);
        request.onsuccess = () => {
            if (request.result) return;
            if (signal.aborted) return fail(signal.reason);
            const documents = tx.objectStore(documentsStore);
            const idCounts = new Map();
            for (const record of records) {
                const id = String(record.driveFileId ?? '').trim();
                if (id) idCounts.set(id, (idCounts.get(id) || 0) + 1);
            }
            for (const record of records) {
                const id = String(record.driveFileId ?? '').trim();
                // Preserve both copies of a legacy record with a conflicting claimed identity.
                const key = id && idCounts.get(id) === 1 ? driveDocumentKey(id) : legacyDocumentKey(record.name);
                documents.add({ ...record, key, driveFileId: key.startsWith('drive:') ? id : '' });
            }
            markers.add(true, migrationKey);
        };
    });
}

export function openDocsDb() {
    const profile = databaseName();
    if (connection?.profile === profile) return connection.promise;
    connection?.promise.then(db => db.close(), () => {});
    const signal = profileSignal();
    const state = { profile };
    const opening = new Promise((resolve, reject) => {
        const request = indexedDB.open(profile + '_documents', 1);
        const timer = setTimeout(() => {
            expired = true;
            reject(new Error('Baza dokumentów nie odpowiedziała w ciągu 6 sekund. Ponów próbę.'));
        }, 6000);
        let expired = false;
        request.onupgradeneeded = () => {
            if (expired || signal.aborted) return request.transaction.abort();
            const store = request.result.createObjectStore(documentsStore, { keyPath: 'key' });
            store.createIndex('name', 'name');
            request.result.createObjectStore(migrationStore);
        };
        request.onerror = () => { clearTimeout(timer); reject(request.error); };
        request.onsuccess = () => {
            clearTimeout(timer);
            if (expired) return request.result.close();
            resolve(request.result);
        };
    });
    state.promise = opening.then(async db => {
        const forget = () => { if (connection === state) connection = null; };
        db.onclose = forget;
        db.onversionchange = () => { db.close(); forget(); };
        try {
            signal.throwIfAborted();
            await migrate(db, signal);
            signal.throwIfAborted();
            return db;
        } catch (error) {
            db.close();
            throw error;
        }
    });
    connection = state;
    state.promise.catch(() => { if (connection === state) connection = null; });
    return state.promise;
}

function metadata(record) {
    if (!record) return null;
    return {
        key: record.key,
        name: record.name,
        size: Number(record.size ?? record.blob?.size ?? 0),
        updatedAt: Number(record.updatedAt || 0),
        driveModifiedAt: Number(record.driveModifiedAt || 0) || null,
        driveFileId: String(record.driveFileId ?? '').trim(),
        sourceKind: String(record.sourceKind ?? '').trim(),
        routeCategory: String(record.routeCategory ?? '').trim(),
        topLevelFolderName: String(record.topLevelFolderName ?? '').trim()
    };
}

export async function docsListFiles() {
    const db = await openDocsDb();
    return transaction(db, documentsStore, 'readonly', (tx, result) => {
        const request = tx.objectStore(documentsStore).index('name').getAll();
        request.onsuccess = () => result(request.result.map(metadata));
    });
}

async function getDocument(key) {
    if (!key) return null;
    const db = await openDocsDb();
    return transaction(db, documentsStore, 'readonly', (tx, result) => {
        const request = tx.objectStore(documentsStore).get(key);
        request.onsuccess = () => result(request.result ?? null);
    });
}

export async function docsGetBlob(key) {
    return (await getDocument(key))?.blob ?? null;
}

export async function docsGetRouteSource(key) {
    const record = await getDocument(key);
    return record ? { blob: record.blob, rawRoute: record.rawRoute, routeBackup: record.routeBackup } : null;
}

export async function docsGetFileRecord(key) {
    return metadata(await getDocument(key));
}

export async function docsPutBlob(name, blob, { driveFileId, adoptedLegacy, expected, driveModifiedAt, sourceKind, routeCategory, topLevelFolderName, rawRoute = false, routeBackup } = {}) {
    if (!name?.trim()) throw new Error('Brak nazwy pliku');
    const id = String(driveFileId ?? '').trim();
    const key = id ? driveDocumentKey(id) : legacyDocumentKey(name);
    const record = {
        key, name, blob, driveFileId: id, rawRoute,
        size: blob?.size ?? 0, updatedAt: Date.now(),
        driveModifiedAt: Number(driveModifiedAt) || null,
        sourceKind: String(sourceKind ?? '').trim().toLowerCase(),
        routeCategory: String(routeCategory ?? '').trim().toUpperCase(),
        topLevelFolderName: String(topLevelFolderName ?? '').trim()
    };
    const profile = databaseName();
    const db = await openDocsDb();
    const saved = await transaction(db, documentsStore, 'readwrite', (tx, result, fail) => {
        const store = tx.objectStore(documentsStore);
        function save(previous) {
            try {
                if (rawRoute) record.routeBackup = previous?.routeBackup ?? routeBackup;
                store.put(record);
                result(key);
            } catch (error) {
                fail(error);
            }
        }
        const request = store.get(key);
        request.onsuccess = () => {
            const previous = request.result;
            record.updatedAt = Math.max(record.updatedAt, Number(previous?.updatedAt || 0) + 1);
            if (id && expected !== undefined && (expected?.driveFileId
                ? !previous || !matchesSnapshot(previous, expected) : Boolean(previous))) {
                return fail(new Error('Dokument zmienił się od czasu rozpoczęcia synchronizacji'));
            }
            if (id && previous?.sourceKind && previous.sourceKind !== record.sourceKind) {
                return fail(new Error('Dokument należy do innego źródła'));
            }
            // An older date is fine when the person approved exactly this replacement.
            if (!expected && previous?.driveModifiedAt && record.driveModifiedAt && previous.driveModifiedAt > record.driveModifiedAt) {
                return fail(new Error('W bazie jest już nowsza wersja dokumentu'));
            }
            if (adoptedLegacy && adoptedLegacy.key !== key) {
                const legacy = store.get(adoptedLegacy.key);
                legacy.onsuccess = () => {
                    const old = legacy.result;
                    if (!old || old.driveFileId || !matchesSnapshot(old, adoptedLegacy)) {
                        return fail(new Error('Dokument zmienił się przed powiązaniem z Dyskiem'));
                    }
                    store.delete(old.key);
                    save(old);
                };
            } else {
                save(previous);
            }
        };
    });
    markOwnChange(profile, record, adoptedLegacy && adoptedLegacy.key !== key ? [adoptedLegacy.key] : []);
    return saved;
}

function matchesSnapshot(record, expected) {
    return String(record.driveFileId || '') === String(expected.driveFileId || '') &&
        Number(record.updatedAt || 0) === Number(expected.updatedAt || 0) &&
        Number(record.driveModifiedAt || 0) === Number(expected.driveModifiedAt || 0) &&
        record.name === expected.name;
}

export async function docsDeleteFiles(keys, { expected } = {}) {
    const list = [...new Set(keys.filter(Boolean))];
    if (!list.length) return { deleted: 0 };
    const profile = databaseName();
    const db = await openDocsDb();
    const outcome = await transaction(db, documentsStore, 'readwrite', (tx, result, fail) => {
        const store = tx.objectStore(documentsStore);
        if (expected && list.length === 1) {
            const request = store.get(list[0]);
            request.onsuccess = () => {
                if (!request.result || !matchesSnapshot(request.result, expected)) {
                    return fail(new Error('Dokument zmienił się przed lokalnym usunięciem'));
                }
                store.delete(list[0]);
            };
        } else {
            for (const key of list) store.delete(key);
        }
        result({ deleted: list.length });
    });
    markOwnChange(profile, null, list);
    return outcome;
}

export async function docsClearFilesStore() {
    const signal = profileSignal();
    const profile = databaseName();
    const db = await openDocsDb();
    signal.throwIfAborted();
    const legacy = await openLegacyDocsDb();
    signal.throwIfAborted();
    // The explicitly confirmed reset removes both copies for this profile.
    await transaction(legacy, ['files', 'maps'], 'readwrite', tx => {
        tx.objectStore('files').clear();
        tx.objectStore('maps').clear();
    });
    signal.throwIfAborted();
    await transaction(db, documentsStore, 'readwrite', tx => tx.objectStore(documentsStore).clear());
    docsMarkLoaded([], profile);
}
