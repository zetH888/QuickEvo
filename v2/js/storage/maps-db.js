import { openLegacyDocsDb } from './legacy-docs-db.js';

// Cache failures must never block the file preview.
export async function cache(key, value, signal) {
    try {
        signal?.throwIfAborted();
        const db = await openLegacyDocsDb();
        signal?.throwIfAborted();
        const write = value !== undefined;
        return await new Promise((resolve, reject) => {
            const tx = db.transaction('maps', write ? 'readwrite' : 'readonly');
            const store = tx.objectStore('maps');
            const req = write ? store.put(value, key) : store.get(key);
            tx.oncomplete = () => resolve(req.result);
            tx.onabort = () => reject(tx.error);
        });
    } catch { return undefined; }
}
