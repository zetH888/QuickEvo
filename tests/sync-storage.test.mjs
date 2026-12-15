import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBObjectStore } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { docsDeleteFiles, docsGetBlob, docsGetFileRecord, docsListFiles, docsPutBlob, driveDocumentKey } from '../v2/js/storage/docs-db.js';
import { openLegacyDocsDb } from '../v2/js/storage/legacy-docs-db.js';
import { activateProfile } from '../v2/js/storage/profile.js';

const read = async key => (await docsGetBlob(key))?.text() ?? null;

function legacyTransaction(db, mode, action) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('files', mode);
        const request = action(tx.objectStore('files'));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
    });
}

test('v2 migrates a Drive record, preserving the previous release snapshot on rollback', async () => {
    activateProfile('c'.repeat(64));
    const db = await openLegacyDocsDb();
    const name = 'Trasa migracji.xlsx';
    const meta = { sourceKind: 'route', driveFileId: 'legacy-drive', driveModifiedAt: 1 };
    await legacyTransaction(db, 'readwrite', files => files.put({ name, blob: new Blob(['snapshot']), ...meta }));
    const [record] = await docsListFiles();
    assert.equal(record.key, 'drive:legacy-drive');
    assert.equal(await read(record.key), 'snapshot');
    await docsPutBlob('Nowa nazwa.xlsx', new Blob(['next release']), { ...meta, driveModifiedAt: 2 });
    assert.equal(await read(record.key), 'next release');
    assert.equal(await (await legacyTransaction(db, 'readonly', files => files.get(name))).blob.text(), 'snapshot');
    assert.equal(await legacyTransaction(db, 'readonly', files => files.get('Nowa nazwa.xlsx')), undefined);
    activateProfile('d'.repeat(64));
    assert.deepEqual(await docsListFiles(), []);
    activateProfile('c'.repeat(64));
    assert.equal(await read(record.key), 'next release');
});

test('an aborted documents migration retries without copying an incomplete snapshot', async t => {
    activateProfile('e'.repeat(64));
    const db = await openLegacyDocsDb();
    await legacyTransaction(db, 'readwrite', files => files.put({ name: 'Archiwum.xlsx', blob: new Blob(['snapshot']) }));
    const add = IDBObjectStore.prototype.add;
    const interrupted = t.mock.method(IDBObjectStore.prototype, 'add', function (...args) {
        const request = add.apply(this, args);
        if (this.name === 'documents') request.addEventListener('success', () => this.transaction.abort(), { once: true });
        return request;
    });
    await assert.rejects(docsListFiles(), { name: 'AbortError' });
    interrupted.mock.restore();
    const [record] = await docsListFiles();
    assert.equal(record.key, 'legacy:Archiwum.xlsx');
    assert.equal(await read(record.key), 'snapshot');
});

test('v2 preserves the committed document when replacement aborts after the put request succeeds', async t => {
    const name = 'Trasa testowa.xlsx';
    const key = await docsPutBlob(name, new Blob(['previous']), { driveModifiedAt: 1 });
    const put = IDBObjectStore.prototype.put;
    t.mock.method(IDBObjectStore.prototype, 'put', function (...args) {
        const request = put.apply(this, args);
        request.addEventListener('success', () => this.transaction.abort(), { once: true });
        return request;
    });

    await assert.rejects(docsPutBlob(name, new Blob(['replacement']), { driveModifiedAt: 2 }), {
        name: 'AbortError'
    });
    assert.equal(await read(key), 'previous');
    assert.equal((await docsGetFileRecord(key)).driveModifiedAt, 1);
});

test('each Drive ID has a stable key across renames and same-name documents', async () => {
    const oldName = 'Trasa pierwotna.xlsx';
    const newName = 'Trasa po zmianie.xlsx';
    const metadata = { sourceKind: 'route', driveFileId: 'drive-test-1', driveModifiedAt: 5 };
    const key = await docsPutBlob(oldName, new Blob(['original']), metadata);
    const other = await docsPutBlob(oldName, new Blob(['unrelated']), { ...metadata, driveFileId: 'drive-test-2' });
    assert.equal(await read(other), 'unrelated');
    assert.equal(await read(key), 'original');
    assert.equal(await docsPutBlob(newName, new Blob(['renamed']), metadata), key);
    assert.equal(await read(key), 'renamed');
    assert.equal((await docsGetFileRecord(key)).name, newName);
    assert.equal((await docsGetFileRecord(other)).name, oldName);
    await assert.rejects(docsPutBlob(newName, new Blob(['outdated']), {
        ...metadata, driveModifiedAt: 4
    }), /nowsza wersja/);
    assert.equal(await read(key), 'renamed');
});

test('a stale plan cannot recreate an updated document and deletes only the selected ID', async () => {
    const name = 'Trasa chroniona.xlsx';
    const metadata = { sourceKind: 'route', driveFileId: 'protected-file', driveModifiedAt: 5 };
    const key = await docsPutBlob(name, new Blob(['old']), metadata);
    const other = await docsPutBlob(name, new Blob(['other']), { ...metadata, driveFileId: 'other-file' });
    const expected = await docsGetFileRecord(key);
    await docsPutBlob(name, new Blob(['new']), { ...metadata, driveModifiedAt: 6, expected });
    await assert.rejects(docsDeleteFiles([key], { expected }), /zmienił się/);
    await assert.rejects(docsPutBlob('Stara nazwa.xlsx', new Blob(['old plan']), { ...metadata, expected }), /zmienił się/);
    assert.equal(await read(key), 'new');
    await docsDeleteFiles([key], { expected: await docsGetFileRecord(key) });
    assert.equal(await read(key), null);
    assert.equal(await read(other), 'other');
});

test('validated adoption replaces only the selected legacy document', async () => {
    const name = 'Trasa z wcześniejszej wersji.xlsx';
    const legacy = await docsPutBlob(name, new Blob(['unidentified']));
    const adoptedLegacy = await docsGetFileRecord(legacy);
    const key = await docsPutBlob(name, new Blob(['identified']), { driveFileId: 'adopted-id', adoptedLegacy });
    assert.equal(key, driveDocumentKey('adopted-id'));
    assert.equal(await read(key), 'identified');
    assert.equal(await read(legacy), null);
});

test('quota failure rolls back a replacement and preserves its blob', async t => {
    const info = { driveFileId: 'quota-fixture', sourceKind: 'route' };
    const key = await docsPutBlob('Trasa quota.xlsx', new Blob(['good']), info);
    const expected = await docsGetFileRecord(key);
    t.mock.method(IDBObjectStore.prototype, 'put', function () {
        throw new DOMException('Testowy limit IndexedDB', 'QuotaExceededError');
    });
    await assert.rejects(docsPutBlob('Trasa quota zmieniona.xlsx', new Blob(['failed']), { ...info, expected }), {
        name: 'QuotaExceededError'
    });
    assert.equal(await read(key), 'good');
    assert.deepEqual(await docsGetFileRecord(key), expected);
});

test('two open connections cannot commit different replacements from the same plan', async () => {
    const otherTab = await import('../v2/js/storage/docs-db.js?second-tab');
    const info = { driveFileId: 'two-tabs', sourceKind: 'route' };
    const key = await docsPutBlob('Trasa karty.xlsx', new Blob(['original']), info);
    const expected = await otherTab.docsGetFileRecord(key);
    const results = await Promise.allSettled([
        docsPutBlob('Trasa z karty A.xlsx', new Blob(['first']), { ...info, expected }),
        otherTab.docsPutBlob('Trasa z karty B.xlsx', new Blob(['second']), { ...info, expected })
    ]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.match(results.find(result => result.status === 'rejected').reason.message, /zmienił się/);
    assert.equal(await read(key), results[0].status === 'fulfilled' ? 'first' : 'second');
});

test('raw route replacements preserve the last structured map in the same record', async () => {
    const { docsGetRouteSource } = await import('../v2/js/storage/docs-db.js');
    const name = 'Trasa archiwalna.xlsx';
    const opts = { driveFileId: 'test-map-backup', sourceKind: 'route' };
    const blob = new Blob(['structured']);
    const key = await docsPutBlob(name, blob, opts);
    await docsPutBlob(name, new Blob(['raw 1']), { ...opts, rawRoute: true, routeBackup: { blob, name, date: 42 } });
    await docsPutBlob(name, new Blob(['raw 2']), { ...opts, rawRoute: true });
    const cached = await docsGetRouteSource(key);
    assert.equal(await cached.blob.text(), 'raw 2');
    assert.equal(await cached.routeBackup.blob.text(), 'structured');
    assert.equal(cached.routeBackup.date, 42);
    await docsPutBlob(name, new Blob(['structured again']), opts);
    assert.equal((await docsGetRouteSource(key)).routeBackup, undefined);
});
