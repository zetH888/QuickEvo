import test from 'node:test';
import assert from 'node:assert/strict';
import { createDriveUnifiedSyncApplication } from '../v2/js/app/drive-unified-sync-application.js';
import { crawlFolder, listFolderFilesShallow } from '../v2/js/services/drive-service.js';

for (const read of [crawlFolder, listFolderFilesShallow]) {
    test(`${read.name}: an incomplete or malformed Drive page cannot return a complete list`, async t => {
        for (const payload of [{ files: [], incompleteSearch: true }, {}, { files: [{ id: 'test-id' }] }]) {
            await t.test(JSON.stringify(payload), async subtest => {
                subtest.mock.method(globalThis, 'fetch', async () => Response.json(payload));
                await assert.rejects(read('test-folder', 'test-token'), /Niekompletna lista/);
            });
        }
    });

    test(`${read.name}: Drive repeating a page cursor aborts the listing`, async t => {
        const fetch = t.mock.method(globalThis, 'fetch', async () =>
            Response.json({ files: [], nextPageToken: 'test-cursor' }));
        await assert.rejects(read('test-folder', 'test-token'), /Nieprawidłowa kontynuacja/);
        assert.equal(fetch.mock.callCount(), 2);
    });
}

test('failed singleton metadata and unclassified legacy records do not produce local deletions', async () => {
    const failing = id => {
        if (id === 'missing-route') return { id, trashed: true };
        const error = new Error('Synthetic access failure');
        error.status = id === 'test-contacts' ? 403 : 404;
        throw error;
    };
    let changes;
    const sync = createDriveUnifiedSyncApplication({
        getApi: () => ({
            getAccessToken: async () => 'test-token',
            crawlFolder: async () => [],
            listFolderFilesShallow: async () => [],
            getFileMetadata: async id => failing(id)
        }),
        getFolderIdRoutes: () => 'test-routes',
        getFolderIdSchedule: () => 'test-schedules',
        getDriverContactsFileId: () => 'test-contacts',
        getDriverRegistrationsFileId: () => 'test-registrations',
        listDbFiles: async () => [
            { name: 'Kontakty testowe.xlsx', sourceKind: 'driver_contacts' },
            { name: 'Rejestracje testowe.xlsx', sourceKind: 'driver_registrations' },
            { name: 'Niesklasyfikowany dokument.xlsx', sourceKind: '' },
            { name: 'Trasa niedostępna.xlsx', driveFileId: 'inaccessible-route', sourceKind: 'route' },
            { name: 'Potwierdzony brak trasy.xlsx', sourceKind: 'route', driveFileId: 'missing-route' }
        ],
        runWithConcurrency: async (items, _limit, work) => Promise.all(items.map(work)),
        showModal() {},
        setLoadingStatusText() {},
        buildConnectingModalHtml: () => '',
        buildChangesModalHtml(files) {
            changes = files;
            return '';
        }
    });

    await sync.start({ source: 'test' });
    assert.deepEqual(changes?.map(item => [item.name, item.qeAction]), [
        ['Potwierdzony brak trasy.xlsx', 'delete_local']
    ]);
});

test('an optional metadata failure does not mark a session up to date', async () => {
    let successes = 0;
    let message;
    const sync = createDriveUnifiedSyncApplication({
        getApi: () => ({
            getAccessToken: async () => 'test-token',
            crawlFolder: async () => [],
            listFolderFilesShallow: async () => [],
            getFileMetadata: async () => { throw Object.assign(new Error('Synthetic denial'), { status: 403 }); }
        }),
        getFolderIdRoutes: () => 'test-routes',
        getFolderIdSchedule: () => 'test-schedules',
        getDriverContactsFileId: () => 'test-contacts',
        listDbFiles: async () => [],
        runWithConcurrency: async (items, _limit, work) => Promise.all(items.map(work)),
        showModal(_title, content) { message = content; },
        setLoadingStatusText() {},
        buildConnectingModalHtml: () => '',
        buildNoChangesModalHtml: () => 'Dane aktualne',
        onSyncSuccess() { successes++; }
    });

    await sync.start();
    assert.equal(successes, 0);
    assert.match(message, /Nie odczytano wszystkich źródeł/);
});

test('a same-name Drive document is imported independently of a missing Drive ID', async () => {
    let changes;
    const name = 'Trasa testowa.xlsx';
    const sync = createDriveUnifiedSyncApplication({
        getApi: () => ({
            getAccessToken: async () => 'test-token',
            crawlFolder: async () => [
                { id: 'one', name, driveModifiedAt: 1 },
                { id: 'two', name, driveModifiedAt: 1 }
            ],
            listFolderFilesShallow: async () => [],
            getFileMetadata: async id => ({ id, trashed: true })
        }),
        getFolderIdRoutes: () => 'test-routes',
        getFolderIdSchedule: () => 'test-schedules',
        runWithConcurrency: async (items, _limit, work) => Promise.all(items.map(work)),
        listDbFiles: async () => [
            { key: 'drive:one', name, driveFileId: 'one', sourceKind: 'route', driveModifiedAt: 1 },
            { key: 'drive:missing', name, driveFileId: 'missing', sourceKind: 'route', driveModifiedAt: 1 }
        ],
        showModal() {},
        setLoadingStatusText() {},
        buildConnectingModalHtml: () => '',
        buildChangesModalHtml(files) { changes = files; }
    });
    await sync.start();
    assert.deepEqual(changes?.map(file => [file.key, file.qeAction, file.isNewInDb]), [
        ['drive:missing', 'delete_local', false],
        ['drive:two', undefined, true]
    ]);
});

test('Drive respects Retry-After when the delay exceeds the retry window', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () =>
        Response.json({}, { status: 429, headers: { 'Retry-After': '60' } }));
    await assert.rejects(listFolderFilesShallow('test-folder', 'test-token'), { status: 429 });
    assert.equal(fetch.mock.callCount(), 1);
});

test('Drive retries a temporary response and returns the complete list', async t => {
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => ++calls === 1
        ? Response.json({}, { status: 503 })
        : Response.json({ files: [] }));
    assert.deepEqual(await listFolderFilesShallow('test-folder', 'test-token'), []);
    assert.equal(calls, 2);
});

test('cancelling while downloading stops the import and leaves the index untouched', async () => {
    let modal;
    let startDownload;
    const downloading = new Promise(resolve => { startDownload = resolve; });
    const mutations = [];
    let status;
    const sync = createDriveUnifiedSyncApplication({
        getApi: () => ({
            getAccessToken: async () => 'test-token',
            crawlFolder: async () => [{ id: 'one', name: 'Trasa testowa.xlsx' }],
            listFolderFilesShallow: async () => [],
            downloadFileArrayBuffer: async (_id, _token, { signal }) => {
                startDownload();
                return new Promise((_resolve, reject) => {
                    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
                });
            }
        }),
        getFolderIdRoutes: () => 'test-routes',
        getFolderIdSchedule: () => 'test-schedules',
        listDbFiles: async () => [],
        getDbFileRecord: async () => null,
        getAllDataLength: () => 0,
        runWithConcurrency: async (items, _limit, work) => Promise.all(items.map(work)),
        showModal(_title, _content, actions) { modal = actions; },
        setButtonsBusy() {},
        setLoadingStatusText() {},
        setLoadingProgress() {},
        setUploadProgressValue() {},
        setUploadUiVisible() {},
        setUploadStatusText() {},
        buildConnectingModalHtml: () => '',
        buildChangesModalHtml: () => '',
        finalizeImport(summary) { status = summary.status; },
        prepareFile: () => mutations.push('prepare'),
        putDbBlob: () => mutations.push('put'),
        removeFileData: () => mutations.push('remove')
    });

    await sync.start();
    const applying = modal.find(action => action.label === 'Nadpisz zmienione').onClick();
    await downloading;
    modal.find(action => action.label === 'Anuluj').onClick();
    await applying;
    assert.equal(status, 'CANCELLED');
    assert.deepEqual(mutations, []);
});

for (const status of [401, 403, 404]) {
    test(`Drive metadata preserves HTTP ${status} without retrying`, async t => {
        const { getFileMetadata } = await import('../v2/js/services/drive-service.js');
        const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status }));
        await assert.rejects(getFileMetadata('test-id', 'test-token'), { status });
        assert.equal(fetch.mock.callCount(), 1);
    });
}
