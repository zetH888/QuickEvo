import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeBetaSource } from '../scripts/build-beta.mjs';

// Saved documents and the synchronization over the real storage module, Beta only. Synthetic data.
const directory = await mkdtemp(join(tmpdir(), 'qe-storage-'));
after(() => rm(directory, { recursive: true, force: true }));
await writeBetaSource(directory, execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n'));
await writeFile(join(directory, 'package.json'), '{"type":"module"}');
// `copy` gives a separate instance of the module, like another browser tab.
const load = (path, copy = '') => import(pathToFileURL(join(directory, 'v2/js', path)).href + copy);

const docs = await load('storage/docs-db.js'), otherTab = await load('storage/docs-db.js', '?other-tab');
const { openLegacyDocsDb } = await load('storage/legacy-docs-db.js');
const { activateProfile } = await load('storage/profile.js');
const { createDriveUnifiedSyncApplication } = await load('app/drive-unified-sync-application.js');
globalThis.window ??= globalThis;

const route = (id, name, driveModifiedAt = 5) => ({ id, name, driveModifiedAt, topLevelFolderName: '' });
const names = async () => (await docs.docsListFiles()).map(({ key }) => key).sort();

async function seedLegacy(profile, records) {
    activateProfile(profile.repeat(64));
    const db = await openLegacyDocsDb();
    await new Promise((resolve, reject) => {
        const tx = db.transaction('files', 'readwrite');
        for (const record of records) tx.objectStore('files').put({ blob: new Blob(['old']), updatedAt: 1, sourceKind: 'route', ...record });
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
    });
}

/** The synchronization with a mock Drive. The windows wait in `modals`; `press` runs a button and waits for the saving. */
function setup(routes, schedules = []) {
    const modals = [], summaries = [], downloads = [];
    const ignore = () => { };
    const sync = createDriveUnifiedSyncApplication({
        getApi: () => ({
            getAccessToken: async () => 'token', crawlFolder: async () => routes, listFolderFilesShallow: async () => schedules,
            getFileMetadata: async id => { throw Object.assign(new Error(id), { status: 404 }); },
            downloadFileArrayBuffer: async id => { downloads.push(id); return new TextEncoder().encode('new').buffer; }
        }),
        getFolderIdRoutes: () => 'routes', getFolderIdSchedule: () => 'schedules',
        listDbFiles: docs.docsListFiles, deleteDbFiles: docs.docsDeleteFiles,
        putDbBlob: (name, blob, meta) => docs.docsPutBlob(name, blob, meta),
        prepareFile: async () => ignore, isScheduleFileName: name => name.startsWith('GRAFIK'),
        runWithConcurrency: async (items, _limit, work) => { for (const item of items) await work(item); },
        getAllDataLength: () => 0, maxImportBytes: 1e6, escapeHtml: text => text,
        buildConnectingModalHtml: () => '', buildChangesModalHtml: () => '', buildNoChangesModalHtml: () => 'aktualne',
        finalizeImport: async summary => summaries.push(summary), showModal: (title, html, actions) => modals.push({ title, html, actions }),
        removeFileData: ignore, invalidateScheduleFile: ignore, setButtonsBusy: ignore, setUploadUiVisible: ignore, setUploadProgressValue: ignore,
        setUploadStatusText: ignore, setLoadingStatusText: ignore, setLoadingProgress: ignore
    });
    return { start: () => sync.start({ source: 'test' }), modals, summaries, downloads,
        last: () => modals.at(-1), press: label => modals.at(-1).actions.find(action => action.label.startsWith(label)).onClick() };
}

test('a change saved by another tab after the preview is not a failure and is not downloaded again', async () => {
    activateProfile('1'.repeat(64));
    for (const id of ['changed', 'removed', 'own']) await docs.docsPutBlob(id + '.xlsx', new Blob(['old']), { driveFileId: id, driveModifiedAt: 1, sourceKind: 'route' });
    const app = setup([route('changed', 'changed.xlsx'), route('own', 'own.xlsx'), route('fresh', 'fresh.xlsx')]);
    await app.start();
    assert.equal(app.last().title, 'Zmiany na Dysku');
    for (const id of ['changed', 'fresh']) await otherTab.docsPutBlob(id + '.xlsx', new Blob(['new']), { driveFileId: id, driveModifiedAt: 5, sourceKind: 'route' });
    await app.press('Zapisz zmiany');
    const [summary] = app.summaries;
    assert.deepEqual(summary.failedFiles, []);
    assert.deepEqual(app.downloads, ['own']);
    assert.deepEqual(summary.updatedFiles.map(({ name }) => name).sort(), ['changed.xlsx', 'own.xlsx']);
    assert.deepEqual(summary.newFiles.map(({ name }) => name), ['fresh.xlsx']);
});

test('a different version saved by another tab is still refused', async () => {
    activateProfile('2'.repeat(64));
    const put = (tab, driveModifiedAt, text) => tab.docsPutBlob('one.xlsx', new Blob([text]), { driveFileId: 'one', driveModifiedAt, sourceKind: 'route' });
    await put(docs, 1, 'old');
    const app = setup([route('one', 'one.xlsx')]);
    await app.start();
    await put(otherTab, 9, 'newest');
    await app.press('Zapisz zmiany');
    assert.match(app.summaries[0].failedFiles[0].reason, /zmienił się/);
    assert.equal(await (await docs.docsGetBlob('drive:one')).text(), 'newest');
});

test('a removal already made by another tab is not a failure', async () => {
    activateProfile('3'.repeat(64));
    for (const id of ['kept', 'gone']) await docs.docsPutBlob(id + '.xlsx', new Blob(['old']), { driveFileId: id, driveModifiedAt: 5, sourceKind: 'route' });
    const app = setup([route('kept', 'kept.xlsx')]);
    await app.start();
    await otherTab.docsDeleteFiles(['drive:gone']);
    await app.press('Usuń z aplikacji (1)');
    assert.deepEqual([app.summaries[0].failedFiles, app.summaries[0].removedFiles.length, app.summaries[0].status], [[], 1, 'SUCCESS']);
});

test('copies left by the migration are named and go only after a press', async () => {
    await seedLegacy('4', [
        { name: 'Trasa 1.xlsx', driveFileId: 'one', driveModifiedAt: 5 },
        // The same ID claimed twice: one is taken over by the file on Drive, the other stays.
        { name: 'Trasa 2.xlsx', driveFileId: 'two' }, { name: 'Trasa 2 stara.xlsx', driveFileId: 'two' },
        { name: 'GRAFIK STARY.xlsx', sourceKind: '' }, { name: 'Kontakty.xlsx', sourceKind: 'driver_contacts' }
    ]);
    const files = [route('one', 'Trasa 1.xlsx'), route('two', 'Trasa 2.xlsx')];
    const first = setup(files);
    await first.start();
    await first.press('Zapisz zmiany');
    assert.deepEqual(await names(), ['drive:one', 'drive:two', 'legacy:GRAFIK STARY.xlsx', 'legacy:Kontakty.xlsx', 'legacy:Trasa 2 stara.xlsx']);

    const second = setup(files);
    await second.start();
    assert.equal(second.last().title, 'Dane aktualne', 'a leftover does not spoil the result');
    assert.match(second.last().html, /starszej wersji aplikacji.*<li>Trasa 2 stara\.xlsx<\/li><\/ul>$/);
    assert.doesNotMatch(second.last().html, /GRAFIK STARY|Kontakty|nie ma już w folderze/, 'an empty folder of schedules may mean lost access');
    await second.press('Usuń z aplikacji (1)');
    assert.deepEqual(await names(), ['drive:one', 'drive:two', 'legacy:GRAFIK STARY.xlsx', 'legacy:Kontakty.xlsx']);
});

test('a copy from before the migration stays unnamed while a file on Drive may take it over', async () => {
    await seedLegacy('5', [{ name: 'Trasa 3.xlsx' }]);
    const files = [route('a', 'Trasa 3.xlsx'), route('b', 'Trasa 3.xlsx')];
    const app = setup(files);
    await app.start();
    await app.press('Zapisz zmiany');
    assert.equal(app.summaries[0].failedFiles.length, 0);
    const next = setup(files);
    await next.start();
    assert.match(next.last().html, /starszej wersji aplikacji.*Trasa 3/, 'both files are saved, so the old copy is a duplicate');
});

test('clearing the files in another tab counts as a change', async () => {
    activateProfile('6'.repeat(64));
    await docs.docsPutBlob('one.xlsx', new Blob(['a']), { driveFileId: 'one', sourceKind: 'route' });
    docs.docsMarkLoaded(await docs.docsListFiles());
    await otherTab.docsPutBlob('one.xlsx', new Blob(['b']), { driveFileId: 'one', sourceKind: 'route' });
    await otherTab.docsPutBlob('two.xlsx', new Blob(['b']), { driveFileId: 'two', sourceKind: 'route' });
    await docs.docsPutBlob('three.xlsx', new Blob(['own']), { driveFileId: 'three', sourceKind: 'route' });
    assert.deepEqual((await docs.docsChangedElsewhere()).keys.sort(), ['drive:one', 'drive:two']);
    await otherTab.docsClearFilesStore();
    assert.deepEqual((await docs.docsChangedElsewhere()).keys.sort(), ['drive:one', 'drive:three']);
});
