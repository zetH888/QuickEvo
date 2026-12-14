import { databaseName } from './profile.js';
const DOCS_DB_VERSION = 3;
const DOCS_DB_STORE = 'files';
const DOCS_DB_OPEN_TIMEOUT_MS = 6000;

/** @type {Promise<IDBDatabase> | null} */
let docsDbPromise = null;

const docsDbConfig = {
    get dbName() { return databaseName(); },
    dbVersion: DOCS_DB_VERSION,
    storeName: DOCS_DB_STORE,
    openTimeoutMs: DOCS_DB_OPEN_TIMEOUT_MS
};

/**
 * Otwiera połączenie z IndexedDB.
 */
export function openLegacyDocsDb() {
    const dbName = databaseName();
    if (docsDbPromise && docsDbPromise.dbName !== dbName) {
        docsDbPromise.then(db => db.close(), () => {});
        docsDbPromise = null;
    }
    if (docsDbPromise) return docsDbPromise;
    const pending = new Promise((resolve, reject) => {
        const req = indexedDB.open(docsDbConfig.dbName, docsDbConfig.dbVersion);
        let expired = false;
        let upgradeBlocked = false;
        const timeout = setTimeout(() => {
            expired = true;
            const message = upgradeBlocked
                ? 'Inna karta blokuje aktualizację bazy QuickEvo. Zamknij pozostałe karty QuickEvo i ponów.'
                : 'Baza QuickEvo nie odpowiedziała w ciągu 6 sekund. Ponów próbę.';
            reject(new Error(message));
        }, docsDbConfig.openTimeoutMs);
        req.onblocked = () => { upgradeBlocked = true; };
        req.onupgradeneeded = () => {
            if (expired) {
                req.transaction.abort();
                return;
            }
            if (!req.result.objectStoreNames.contains('maps')) req.result.createObjectStore('maps');
            if (!req.result.objectStoreNames.contains(docsDbConfig.storeName)) {
                req.result.createObjectStore(docsDbConfig.storeName, { keyPath: 'name' });
            }
        };
        req.onsuccess = () => {
            clearTimeout(timeout);
            const db = req.result;
            if (expired) {
                db.close();
                return;
            }
            const forget = () => {
                if (docsDbPromise === pending) docsDbPromise = null;
            };
            db.onversionchange = () => { db.close(); forget(); };
            db.onclose = forget;
            resolve(db);
        };
        req.onerror = () => {
            clearTimeout(timeout);
            reject(req.error);
        };
    });
    pending.dbName = dbName;
    docsDbPromise = pending;
    pending.catch(() => {
        if (docsDbPromise === pending) docsDbPromise = null;
    });
    return pending;
}
