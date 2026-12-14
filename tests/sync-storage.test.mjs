import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBObjectStore } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { docsDeleteFiles, docsGetBlob, docsGetFileRecord, docsPutBlob } from '../v2/js/storage/docs-db.js';

test('v2 preserves the committed document when replacement aborts after the put request succeeds', async t => {
    const name = 'Trasa testowa.xlsx';
    await docsPutBlob(name, new Blob(['previous']), { driveModifiedAt: 1 });
    const put = IDBObjectStore.prototype.put;
    t.mock.method(IDBObjectStore.prototype, 'put', function (...args) {
        const request = put.apply(this, args);
        request.addEventListener('success', () => this.transaction.abort(), { once: true });
        return request;
    });

    await assert.rejects(docsPutBlob(name, new Blob(['replacement']), { driveModifiedAt: 2 }), {
        name: 'AbortError'
    });
    assert.equal(await (await docsGetBlob(name)).text(), 'previous');
    assert.equal((await docsGetFileRecord(name)).driveModifiedAt, 1);
});

test('v2 records the Drive ID, renames the record atomically and refuses a different ID', async () => {
    const oldName = 'Trasa pierwotna.xlsx';
    const newName = 'Trasa po zmianie.xlsx';
    const metadata = { sourceKind: 'route', driveFileId: 'drive-test-1', driveModifiedAt: 5 };
    await docsPutBlob(oldName, new Blob(['original']), metadata);

    await assert.rejects(docsPutBlob(oldName, new Blob(['unrelated']), {
        ...metadata, driveFileId: 'drive-test-2'
    }), /innego dokumentu/);
    await docsPutBlob(newName, new Blob(['renamed']), { ...metadata, previousName: oldName });
    assert.equal(await docsGetBlob(oldName), null);
    assert.equal(await (await docsGetBlob(newName)).text(), 'renamed');
    assert.equal((await docsGetFileRecord(newName)).driveFileId, metadata.driveFileId);
    await assert.rejects(docsPutBlob(newName, new Blob(['outdated']), {
        ...metadata, driveModifiedAt: 4
    }), /nowsza wersja/);
    assert.equal(await (await docsGetBlob(newName)).text(), 'renamed');
});

test('v2 does not remove a record changed after the deletion proposal', async () => {
    const name = 'Trasa chroniona.xlsx';
    await docsPutBlob(name, new Blob(['old']), { driveModifiedAt: 5 });
    const expected = await docsGetFileRecord(name);
    await docsPutBlob(name, new Blob(['new']), { driveModifiedAt: 6 });
    await assert.rejects(docsDeleteFiles([name], { expected }), /zmienił się/);
    assert.equal(await (await docsGetBlob(name)).text(), 'new');
});
