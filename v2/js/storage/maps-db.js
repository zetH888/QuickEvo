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
            // A successful put can still be rolled back until the transaction commits.
            const cancel = () => {
                try { tx.abort(); }
                catch (error) {
                    if (error.name !== 'InvalidStateError') throw error;
                }
            };
            const cleanup = () => signal?.removeEventListener('abort', cancel);
            tx.oncomplete = () => { cleanup(); resolve(req.result); };
            tx.onabort = () => { cleanup(); reject(tx.error); };
            signal?.addEventListener('abort', cancel, { once: true });
        });
    } catch { return undefined; }
}
