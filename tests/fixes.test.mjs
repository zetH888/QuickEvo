import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';

const load = path => import(new URL('../v2/js/' + path, import.meta.url).href);
const { isHoliday, routeDays } = await load('core/route-days.js');
const { extractRouteCodeFromFileName, normalizeRouteCodeForLookup } = await load('core/data-store.js');
const { createScheduleService } = await load('services/schedule-service.js');
const { describeVisitAt, sortSearchResultGroups } = await load('features/search/search-results-sort.js');
const { fuzzyNormalizeText } = await load('core/utils.js');
const drive = await load('services/drive-service.js');

test('Polish holidays, fixed and movable', () => {
    for (const day of [[2026, 12, 24], [2026, 12, 25], [2027, 1, 1], [2027, 1, 6], [2026, 4, 6], [2026, 6, 4], [2027, 3, 29], [2027, 5, 27]]) assert.ok(isHoliday(...day), day.join('-'));
    for (const day of [[2026, 12, 23], [2026, 12, 31], [2026, 4, 7], [2026, 6, 5], [2026, 5, 2]]) assert.ok(!isHoliday(...day), day.join('-'));
});

test('on a holiday only Sunday routes run', () => {
    const next = (now, category, time, day = '') => {
        const [group] = sortSearchResultGroups([{ fileName: 'Trasa', categories: category ? [category] : [], items: [{ isComplete: true, headerMap: { GODZ: 0, ADRES: 1, DZIEN: 2 }, cells: [time, 'Próbna 1', day] }] }], { mode: 'time', now });
        return group.nextVisitLabel;
    };
    // Wednesday 23.12.2026: Thursday, Friday and Saturday are holidays, then comes Sunday.
    const wednesday = new Date(2026, 11, 23, 20, 0);
    assert.equal(next(wednesday, 'STANDARD', '10:00'), 'Pn 10:00');
    assert.equal(next(wednesday, 'WIECZOREK', '21:00'), 'dziś 21:00');
    assert.equal(next(wednesday, 'NIEDZIELA', '09:00'), 'jutro 09:00');
    assert.equal(next(wednesday, 'SOBOTA', '09:00'), 'Sb 2.01 09:00');
    assert.equal(next(wednesday, '', '09:00'), 'jutro 09:00');
    // A Thursday row waits a week, a Friday row two weeks, because New Year is a Friday.
    assert.equal(next(wednesday, 'STANDARD', '10:00', 'Czwartek'), 'Cz 31.12 10:00');
    assert.equal(next(wednesday, 'STANDARD', '10:00', 'Piątek'), 'Pt 8.01 10:00');
    assert.equal(next(new Date(2026, 11, 18, 20, 0), 'STANDARD', '10:00', 'Piątek'), 'Pt 8.01 10:00');
    // Half an hour of grace also holds at midnight and beside a holiday.
    assert.equal(next(new Date(2026, 11, 28, 10, 20), 'STANDARD', '10:00'), 'dziś 10:00');
    assert.equal(next(new Date(2026, 11, 23, 10, 40), 'STANDARD', '10:00'), 'Pn 10:00');
});

test('the holiday calendar agrees with a plain week when no holiday is near', () => {
    // 6.10 has no holiday in four weeks, 1.12 has: both Tuesdays must give the same answer.
    for (const category of ['STANDARD', 'SOBOTA', 'NIEDZIELA']) for (let hour = 0; hour < 24 * 6; hour += 5) for (const time of ['00:10', '08:00', '23:50']) {
        const labels = [[9, 6], [11, 1]].map(([month, day]) => sortSearchResultGroups([{ fileName: 'Trasa', categories: [category],
            items: [{ isComplete: true, headerMap: { GODZ: 0, ADRES: 1 }, cells: [time, 'Próbna 1'] }] }], { mode: 'time', now: new Date(2026, month, day, hour, 5) })[0].nextVisitLabel);
        assert.equal(labels[0], labels[1], category + ' ' + hour + ' ' + time);
    }
    assert.equal(describeVisitAt(8 * 24 * 60, new Date(2026, 11, 23, 8, 0)).day, 'Cz 31.12');
});

test('a route opened after its last day shows the coming days, and a holiday the Sunday timetable', () => {
    const names = ['Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek'];
    const model = days => ({ headerMap: { DZIEN: 0 }, rows: days.map((day, i) => ({ originalRowIndex: i, cells: [day] })) });
    const open = (days, now, iso, row) => { const { selected } = routeDays(model(days), row, iso, now); return selected.name + ' ' + selected.iso; };
    assert.equal(open(names, new Date(2026, 11, 16, 10)), 'Środa 2026-12-16');
    assert.equal(open(names, new Date(2026, 11, 19, 10)), 'Poniedziałek 2026-12-21');
    assert.equal(open(names, new Date(2026, 11, 24, 10)), 'Poniedziałek 2026-12-28');
    assert.equal(open([...names, 'Niedziela'], new Date(2026, 11, 24, 10)), 'Niedziela 2026-12-24');
    // A date or a row chosen by the person still wins.
    assert.equal(open(names, new Date(2026, 11, 19, 10), '2026-12-16'), 'Środa 2026-12-16');
    assert.equal(open(names, new Date(2026, 11, 14, 10), null, 4), 'Piątek 2026-12-18');
});

test('route codes with Polish letters, a date in the name and both spellings of S-1', () => {
    const cases = { 'Trasa Ł.xlsx': 'Ł', 'Trasa Ł1.xlsx': 'Ł1', 'Trasa 38A.xlsx': '38A', 'Trasa S - 1 (SOBOTA).xlsx': 'S-1', 'Trasa 12 – 14.12.2026.xlsx': '12',
        'Trasa N-10.xlsx': 'N-10', 'Trasa 6.xlsx': '6', 'Trasa 38 Medicover piątek.xlsx': '38', 'Tratrasa 6.xlsx': '' };
    for (const [name, code] of Object.entries(cases)) assert.equal(extractRouteCodeFromFileName(name), code, name);
    assert.equal(normalizeRouteCodeForLookup('S1'), normalizeRouteCodeForLookup('S-1'));
});

const schedule = async (cell, codes, { files, dates } = {}) => {
    const service = createScheduleService({ fuzzyNormalizeText,
        listFiles: async () => files ?? [{ name: 'GRAFIK GRUDZIEŃ 2026.xlsx', sourceKind: 'schedule' }],
        getBlob: async key => key, readWorkbook: async key => ({ SheetNames: ['A'], Sheets: { A: key } }),
        sheetToMatrix: key => [['IMIĘ I NAZWISKO', 1], [dates?.[key] ?? 'Testowa Anna', cell]],
        logAction: (_, entry) => assert.fail(entry.message),
        getRouteScheduleConfig: () => ({ monthsPl: { GRUDZIEN: 12 }, dayMarkers: ['Z'] }),
        getRouteCatalog: async () => new Map(codes.map(code => [normalizeRouteCodeForLookup(code), { code: normalizeRouteCodeForLookup(code), category: 'STANDARD' }]))
    });
    await service.loadScheduleFiles({ fullReload: true });
    return code => service.getDriverNamesForRouteOnIsoDate(code, '2026-12-01');
};

test('schedule codes 38A, S-1 and Ł reach the route of that name', async () => {
    const combined = await schedule('38A', ['38', '38A']);
    assert.ok(combined('38A'));
    assert.equal(combined('38'), null);
    // Without a file for 38A the cell still means route 38 and code A.
    const split = await schedule('38A', ['38']);
    assert.ok(split('38') && split('A'));
    assert.ok((await schedule('S-1', ['S1']))('S1'));
    assert.ok((await schedule('S1', ['S-1']))('S-1'));
    assert.ok((await schedule('Ł/38A', ['Ł', '38A']))('Ł'));
});

test('the newest of two schedules for one month wins, whatever its name', async () => {
    const files = [{ name: 'A GRUDZIEŃ 2026.xlsx', key: 'old', sourceKind: 'schedule', driveModifiedAt: 1 }, { name: 'B GRUDZIEŃ 2026.xls', key: 'new', sourceKind: 'schedule', driveModifiedAt: 2 }];
    const dates = { old: 'Dawna Ewa', new: 'Nowa Ewa' };
    assert.deepEqual([...(await schedule('5', ['5'], { files, dates }))('5')], ['Nowa Ewa']);
    assert.deepEqual([...(await schedule('5', ['5'], { files: files.toReversed(), dates }))('5')], ['Nowa Ewa']);
});

test('a download cut off half way is fetched again, a cancelled one is not', async t => {
    let calls = 0;
    const broken = () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(2)); controller.error(new TypeError('network error')); } }));
    t.mock.method(globalThis, 'fetch', async () => ++calls === 1 ? broken() : new Response(new Uint8Array(4)));
    assert.equal((await drive.downloadFileArrayBuffer('cut', 'token-1', { maxBytes: 100 })).byteLength, 4);
    assert.equal(calls, 2);
    await assert.rejects(drive.downloadFileArrayBuffer('big', 'token-1', { maxBytes: 3 }), /limit/);
    assert.equal(calls, 3);
    t.mock.method(globalThis, 'fetch', async () => { calls++; return broken(); });
    calls = 0;
    await assert.rejects(drive.downloadFileArrayBuffer('dead', 'token-1', { maxBytes: 100 }), TypeError);
    assert.equal(calls, 3);
    const cancel = new AbortController();
    calls = 0;
    t.mock.method(globalThis, 'fetch', async () => { calls++; cancel.abort(); return broken(); });
    await assert.rejects(drive.downloadFileArrayBuffer('stop', 'token-1', { maxBytes: 100, signal: cancel.signal }), { name: 'AbortError' });
    assert.equal(calls, 1);
});

test('a Google Sheet among the schedules is exported as xlsx', async t => {
    const urls = [];
    t.mock.method(globalThis, 'fetch', async url => {
        urls.push(String(url));
        return url.includes('/files?') ? Response.json({ files: [{ id: 'native', name: 'GRAFIK GRUDZIEŃ 2026', mimeType: 'application/vnd.google-apps.spreadsheet' }] }) : new Response(new Uint8Array(4));
    });
    const [file] = await drive.listFolderFilesShallow('folder', 'token-2');
    assert.equal(file.name, 'GRAFIK GRUDZIEŃ 2026.xlsx');
    await drive.downloadFileArrayBuffer('native', 'token-2', { maxBytes: 100 });
    assert.match(urls.at(-1), /files\/native\/export\?mimeType=application%2Fvnd\.openxmlformats/);
});

/** Synchronizacja bez zmian w plikach: trasa `kept` jest na liście, `gone` już nie. */
async function syncMissing(metadata, { listed = [{ id: 'kept', name: 'Trasa 1.xlsx', driveModifiedAt: 1 }] } = {}) {
    const shown = [], deleted = [], attempts = [];
    let successes = 0;
    const sync = (await load('app/drive-unified-sync-application.js')).createDriveUnifiedSyncApplication({
        getApi: () => ({ getAccessToken: async () => 'token', crawlFolder: async () => listed, listFolderFilesShallow: async () => [], getFileMetadata: async () => metadata() }),
        getFolderIdRoutes: () => 'routes', getFolderIdSchedule: () => 'schedules',
        listDbFiles: async () => [{ name: 'Trasa 1.xlsx', key: 'drive:kept', driveFileId: 'kept', sourceKind: 'route', driveModifiedAt: 1, topLevelFolderName: '' },
            { name: 'Trasa 9.xlsx', key: 'drive:gone', driveFileId: 'gone', sourceKind: 'route', driveModifiedAt: 1 }],
        deleteDbFiles: async keys => { deleted.push(...keys); }, removeFileData() {}, isScheduleFileName: () => false,
        runWithConcurrency: async (items, _limit, work) => { await Promise.all(items.map(work)); },
        showModal: (title, content, actions) => shown.push({ title, content, actions }), escapeHtml: text => text, buildConnectingModalHtml: text => text, buildNoChangesModalHtml: () => 'Dane aktualne',
        setLoadingStatusText() {}, setButtonsBusy() {}, setUploadUiVisible() {}, setUploadProgressValue() {}, setUploadStatusText() {}, setLoadingProgress() {},
        getAllDataLength: () => 0, finalizeImport: async () => {}, onSyncSuccess() { successes++; }, onSyncAttempt: status => attempts.push(status)
    });
    const { window } = globalThis;
    globalThis.window = globalThis;
    try {
        await sync.start({ source: 'test' });
        const { content, actions } = shown.at(-1);
        const remove = actions.find(({ label }) => label.startsWith('Usuń'));
        await remove?.onClick();
        return { content, offered: Boolean(remove), deleted, status: attempts.at(-1), successes };
    } finally { globalThis.window = window; }
}
const httpError = status => () => { throw Object.assign(new Error('HTTP ' + status), { status }); };

test('a file moved out of the folder or deleted for good can be removed after the person confirms', async () => {
    for (const metadata of [() => ({ id: 'gone', name: 'Trasa 9.xlsx', trashed: false }), httpError(404)]) {
        const { content, offered, deleted, status, successes } = await syncMissing(metadata);
        assert.match(content, /Trasa 9/);
        assert.ok(offered);
        assert.deepEqual([deleted, status, successes], [['drive:gone'], 'SUCCESS', 1]);
    }
});

test('an unconfirmed absence offers no removal', async () => {
    for (const result of [await syncMissing(httpError(403)), await syncMissing(httpError(500)), await syncMissing(httpError(404), { listed: [] })]) {
        assert.deepEqual([result.offered, result.deleted, result.status, result.successes], [false, [], 'PARTIAL', 0]);
    }
});

test('the service worker refuses a page of another build', async () => {
    const source = (await readFile('scripts/service-worker.js', 'utf8')).replaceAll('__BUILD__', 'new').replace('__FILES__', '["./"]');
    const install = async html => {
        const handlers = {}, deleted = [];
        const cache = { addAll: async () => {}, match: async () => new Response(html) };
        const caches = { open: async () => cache, delete: async key => deleted.push(key) };
        const self = { addEventListener: (type, run) => { handlers[type] = run; }, skipWaiting: async () => {} };
        new Function('self', 'caches', 'Request', source)(self, caches, class {});
        let done;
        handlers.install({ waitUntil: promise => { done = promise; } });
        await done;
        return deleted;
    };
    assert.deepEqual(await install('<meta name="qe-build" content="new">'), []);
    await assert.rejects(install('<meta name="qe-build" content="old">'), /another build/);
});

test('the service worker of a channel keeps the other channel and its own previous build', async () => {
    const source = (await readFile('scripts/service-worker.js', 'utf8')).replaceAll('__BUILD__', 'new').replaceAll('__CHANNEL__', 'stable').replace('__FILES__', '["./"]');
    const handlers = {}, deleted = [];
    const caches = { keys: async () => ['qe-beta-shell-old', 'qe-beta-shell-older', 'qe-stable-shell-older', 'qe-stable-shell-old', 'qe-stable-shell-new'], delete: async key => deleted.push(key) };
    const self = { addEventListener: (type, run) => { handlers[type] = run; }, clients: { claim: async () => {} }, registration: { scope: 'https://example.test/QuickEvo/v2/' } };
    new Function('self', 'caches', 'Request', source)(self, caches, class {});
    let done;
    handlers.activate({ waitUntil: promise => { done = promise; } });
    await done;
    assert.deepEqual(deleted, ['qe-stable-shell-older']);
    // The scope of Stable contains Beta, so Stable must leave its requests alone.
    for (const url of ['https://example.test/QuickEvo/v2/beta/', 'https://example.test/QuickEvo/v2/beta/build/x/js/a.js', 'https://example.test/QuickEvo/release.json']) {
        handlers.fetch({ request: { method: 'GET', url, mode: 'navigate' }, respondWith: () => assert.fail(url) });
    }
});
