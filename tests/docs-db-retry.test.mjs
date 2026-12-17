import test from 'node:test';
import assert from 'node:assert/strict';
import { openLegacyDocsDb as openDocsDb } from '../v2/js/storage/legacy-docs-db.js';

test('a late IndexedDB request cannot replace or close the retry connection', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const requests = [];
    const previous = globalThis.indexedDB;
    globalThis.indexedDB = { open() { const request = {}; requests.push(request); return request; } };
    t.after(() => {
        if (previous === undefined) delete globalThis.indexedDB;
        else globalThis.indexedDB = previous;
    });

    const failed = openDocsDb();
    assert.equal(openDocsDb(), failed);
    const rejected = assert.rejects(failed, /Inna karta blokuje/);
    requests[0].onblocked();
    t.mock.timers.tick(6000);
    await rejected;

    const retry = openDocsDb();
    let closed = 0;
    let aborted = 0;
    requests[0].transaction = { abort() { aborted++; } };
    requests[0].onupgradeneeded();
    assert.equal(aborted, 1);
    requests[0].result = { close() { closed++; } };
    requests[0].onsuccess();
    assert.equal(closed, 1);
    requests[1].result = { close() { closed++; } };
    requests[1].onsuccess();
    assert.equal(await retry, requests[1].result);
    assert.equal(openDocsDb(), retry);
    requests[1].result.onclose();
    const next = openDocsDb();
    requests[2].result = { close() { closed++; } };
    requests[2].onsuccess();
    assert.equal(await next, requests[2].result);
    assert.equal(closed, 1);
});
