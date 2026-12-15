import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire, registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import 'fake-indexeddb/auto';

const require = createRequire(import.meta.url);
const fixtureDir = new URL('./fixtures/revitalization/', import.meta.url);
const sample = 'Trasa 1 poniedziałek.xlsx';
const sheetJs = pathToFileURL(join(dirname(require.resolve('xlsx/package.json')), 'xlsx.mjs')).href;
registerHooks({
    resolve(specifier, context, next) {
        if (specifier === 'https://esm.sh/xlsx@0.18.5') return { url: sheetJs, shortCircuit: true };
        return next(specifier, context);
    }
});

const versions = [
    { label: 'v1', path: '../js', database: 'quickevo_docs_v2' },
    { label: 'v2', path: '../v2/js', database: 'quickevo_mobile_preview_guest' }
];

for (const { label, path, database } of versions) {
    test(`${label}: XLSX and CSV produce complete route tables`, async () => {
        const { parseTableModelFromSource } = await import(path + '/core/excel-processor.js');
        for (const [name, expectedStops] of [[sample, 6], ['Trasa 1 wtorek.csv', 2]]) {
            const blob = new Blob([await readFile(new URL(encodeURIComponent(name), fixtureDir))]);
            const result = await parseTableModelFromSource(blob, name);
            assert.equal(result.isCompleteStructure, true);
            assert.equal(result.rows.length, expectedStops);
            assert.ok(result.rows.some(row => row.cells[result.headerMap.NAZWA_PLACOWKI] === 'Placówka Testowa Alfa'));
        }
    });

    test(`${label}: schema 2 upgrades to 3 while preserving a document`, async () => {
        const legacyDb = await new Promise((resolve, reject) => {
            const request = indexedDB.open(database, 2);
            request.onupgradeneeded = () => {
                request.result.createObjectStore('files', { keyPath: 'name' })
                    .put({ name: sample, blob: new Blob(['legacy fixture']), size: 14, updatedAt: 1 });
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        legacyDb.close();

        const docs = await import(path + '/storage/docs-db.js');
        const db = label === 'v1' ? await docs.openDocsDb()
            : await (await import('../v2/js/storage/legacy-docs-db.js')).openLegacyDocsDb();
        assert.equal(db.version, 3);
        assert.deepEqual(Array.from(db.objectStoreNames), ['files', 'maps']);
        assert.deepEqual((await docs.docsListFiles()).map(file => file.name), [sample]);
        const [record] = await docs.docsListFiles();
        assert.equal(await (await docs.docsGetBlob(record.key ?? record.name)).text(), 'legacy fixture');
    });

    test(`${label}: a Drive metadata request propagates the HTTP status and respects cancellation`, async t => {
        const { getFileMetadata } = await import(path + '/services/drive-service.js');
        t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
            signal?.throwIfAborted();
            return new Response('synthetic denial', { status: 403 });
        });
        await assert.rejects(getFileMetadata('test-drive-file', 'test-token'), { status: 403 });
        const controller = new AbortController();
        controller.abort();
        await assert.rejects(getFileMetadata('test-drive-file', 'test-token', { signal: controller.signal }), {
            name: 'AbortError'
        });
    });
}

test('v2: switching profiles opens databases with distinct documents', async () => {
    const { activateProfile } = await import('../v2/js/storage/profile.js');
    const docs = await import('../v2/js/storage/docs-db.js');
    const first = 'a'.repeat(64);
    const second = 'b'.repeat(64);
    activateProfile(first);
    const key = await docs.docsPutBlob(sample, new Blob(['first profile']));
    activateProfile(second);
    assert.deepEqual(await docs.docsListFiles(), []);
    await docs.docsPutBlob(sample, new Blob(['second profile']));
    activateProfile(first);
    assert.equal(await (await docs.docsGetBlob(key)).text(), 'first profile');
});

test('v2 checks the incoming archive before starting the workbook parser', async () => {
    const { readDriveWorkbook } = await import('../v2/js/core/excel-processor.js');
    const blob = new Blob([await readFile(new URL(encodeURIComponent(sample), fixtureDir))]);
    assert.equal((await readDriveWorkbook(blob, sample)).SheetNames.length, 1);
    await assert.rejects(readDriveWorkbook(new Blob(['bad file']), sample), /Nieprawidłowe archiwum/);
    const buffer = await blob.arrayBuffer();
    const data = new DataView(buffer);
    const end = buffer.byteLength - 22;
    assert.equal(data.getUint32(end, true), 0x06054b50);
    const directory = data.getUint32(end + 16, true);
    data.setUint32(directory + 24, 65 * 1024 * 1024, true);
    await assert.rejects(readDriveWorkbook(buffer, sample), /limit rozpakowanych danych/);
});

test('v2 validates local ZIP headers and the expanded workbook stream', async () => {
    const { readDriveWorkbook } = await import('../v2/js/core/excel-processor.js');
    const XLSX = require('xlsx');
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Sintetyczny nagłówek'], ['Test']]), 'Test');
    const valid = XLSX.write(workbook, { bookType: 'xlsx', type: 'array', compression: true });
    assert.deepEqual((await readDriveWorkbook(valid, sample)).SheetNames, ['Test']);

    const badLocal = valid.slice(0);
    const localHeader = new DataView(badLocal);
    localHeader.setUint32(22, localHeader.getUint32(22, true) + 1, true);
    await assert.rejects(readDriveWorkbook(badLocal, sample), /Nieprawidłowe archiwum/);

    const badStream = valid.slice(0);
    const headers = new DataView(badStream);
    const central = headers.getUint32(badStream.byteLength - 6, true);
    assert.equal(headers.getUint16(central + 10, true), 8);
    const local = headers.getUint32(central + 42, true);
    headers.setUint32(central + 24, 1, true);
    headers.setUint32(local + 22, 1, true);
    await assert.rejects(readDriveWorkbook(badStream, sample), /Nieprawidłowe archiwum/);
    await assert.rejects(readDriveWorkbook(badStream, 'Test.xls'), /Nieprawidłowe archiwum/);

    const badChecksum = valid.slice(0);
    const checksums = new DataView(badChecksum);
    const checksum = checksums.getUint32(central + 16, true);
    checksums.setUint32(central + 16, (checksum + 1) >>> 0, true);
    checksums.setUint32(local + 14, (checksum + 1) >>> 0, true);
    await assert.rejects(readDriveWorkbook(badChecksum, sample), /Nieprawidłowe archiwum/);
});

test('v2 ignores a search result when its original profile has been cancelled', async () => {
    const { createSearchApplication } = await import('../v2/js/app/search-application.js');
    const controller = new AbortController();
    let published = 0;
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const search = createSearchApplication({
        signal: controller.signal,
        createOrchestrator: () => ({ executeSearch: () => pending }),
        setMatchedResults: () => published++,
        setCurrentResults: () => published++
    });
    const result = search.search('synthetic search');
    controller.abort();
    finish([{ fileName: 'stale test file' }]);
    await result;
    assert.equal(published, 0);
});

test('v2 imports monthly registrations with oversized empty worksheet ranges', async () => {
    const { readDriveWorkbook, sheetToMatrix } = await import('../v2/js/core/excel-processor.js');
    const { createDriverRegistrationsService } = await import('../v2/js/services/driver-registrations-service.js');
    const XLSX = require('xlsx');
    const workbook = XLSX.utils.book_new();
    for (const month of ['LISTOPAD 2026', 'GRUDZIEŃ 2026']) {
        const worksheet = XLSX.utils.aoa_to_sheet([
            [month],
            ['IMIE I NAZWISKO', 1, 2],
            ['', 'wt', 'śr'],
            ['Kierowca Testowy', 'WX 00001', 'WX 00002']
        ]);
        worksheet['!ref'] = 'A1:XFD4';
        XLSX.utils.book_append_sheet(workbook, worksheet, month);
    }
    const filename = 'Grafik rejestracji.xlsx';
    const buffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array', compression: true });
    await assert.rejects(readDriveWorkbook(buffer, filename), /LISTOPAD 2026/);
    const parsed = await readDriveWorkbook(buffer, filename, { registrations: true });
    for (const name of parsed.SheetNames) assert.equal(parsed.Sheets[name]['!ref'], 'A1:C4');
    const service = createDriverRegistrationsService({ sheetToMatrix });
    const data = service.prepareDriverRegistrationsWorkbook(parsed, filename);
    assert.equal(data.sheets.length, 2);
    for (const { registrations } of data.sheets) {
        assert.equal(registrations.length, 1);
        assert.equal(registrations[0].dayRegistrations.get(2), 'WX 00002');
    }

    workbook.Sheets['GRUDZIEŃ 2026'].XFD4 = { t: 's', v: 'Rzeczywista odległa wartość' };
    const oversized = XLSX.write(workbook, { bookType: 'xlsx', type: 'array', compression: true });
    await assert.rejects(readDriveWorkbook(oversized, filename, { registrations: true }), /GRUDZIEŃ 2026.*XFD4/);
});

test('v2 reads adjacent day blocks without mixing visits or row identifiers', async () => {
    const { readDriveWorkbook, buildRouteTableFromWorkbook } = await import('../v2/js/core/excel-processor.js');
    const XLSX = require('xlsx');
    const source = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
        ['Trasa testowa'],
        ['ŚRODA', '', '', 'CZWARTEK', '', '', 'PIĄTEK'],
        ['NR PÓŁ', 'GODZ', 'PLACÓWKA', 'NR PÓŁ', 'GODZ', 'PLACÓWKA', 'NR PÓŁ', 'GODZ', 'PLACÓWKA'],
        [1, '07:00', 'Punkt Ś', 2, '', 'Punkt C', 3, '09:00', 'Punkt P'],
        ['', '', '', '', '10:00', 'Punkt C2']
    ]);
    sheet['!merges'] = ['A2:C2', 'D2:F2', 'G2:I2'].map(XLSX.utils.decode_range);
    XLSX.utils.book_append_sheet(source, sheet, 'Trasy');
    const buffer = XLSX.write(source, { bookType: 'xlsx', type: 'array', compression: true });
    const table = buildRouteTableFromWorkbook(await readDriveWorkbook(buffer, sample));
    const { DZIEN, NAZWA_PLACOWKI } = table.headerMap;
    assert.deepEqual(table.rows.map(row => [row.cells[DZIEN], row.cells[NAZWA_PLACOWKI]]), [
        ['ŚRODA', 'Punkt Ś'], ['CZWARTEK', 'Punkt C'], ['CZWARTEK', 'Punkt C2'], ['PIĄTEK', 'Punkt P']
    ]);
    assert.equal(new Set(table.rows.map(row => row.originalRowIndex)).size, 4);
    assert.deepEqual(table.rows.map(row => row.sourceRowIndex), [3, 3, 4, 3]);
    assert.equal(table.headerMap.ADRES, undefined);
});

test('v2 groups shifted headers and headerless visits by day without losing notes', async () => {
    const { buildImportRouteModel } = await import('../v2/js/core/excel-processor.js');
    const { utils } = require('xlsx');
    function parse(matrix) {
        const book = utils.book_new();
        utils.book_append_sheet(book, utils.aoa_to_sheet(matrix), 'Test');
        return buildImportRouteModel(book);
    }
    const cells = matrix => parse(matrix).rows.map(row => row.cells);
    const block = ['NR PÓŁ.', 'GODZ', 'ADRES', 'PLACÓWKA'];
    assert.deepEqual(cells([
        ['', 'Wtorek', '', '', '', '', 'Środa'], [...block, ...block],
        [1, '08:00', 'A', 'X', 2, '09:00', 'B', 'Y']
    ]), [['Wtorek', 1, '08:00', 'A', 'X'], ['Środa', 2, '09:00', 'B', 'Y']]);
    assert.deepEqual(cells([['Trasa'], [0.5, 'A'], ['–', 'B'], ['13:00', 'C']]),
        [['12:00', 'A'], ['-', 'B'], ['13:00', 'C']]);
    const pairs = [['', 'Wtorek', 'Środa', ''], ['08:00', 'A', '10:00', 'C'],
        ['09:00', 'B', '-', 'D'], ['', '', '11:00', 'E']];
    assert.deepEqual(cells(pairs), [['Wtorek', '08:00', 'A'], ['Wtorek', '09:00', 'B'],
        ['Środa', '10:00', 'C'], ['Środa', '-', 'D'], ['Środa', '11:00', 'E']]);
    assert.deepEqual(cells([['Wtorek', 'Środa'], ['8:00 • A', '9:00 • B'],
        ['• 3 PIĘTRO', '- C'], ['10:00 D', '11:00 E']]),
        [['Wtorek', '08:00', 'A\n• 3 PIĘTRO'], ['Wtorek', '10:00', 'D'],
            ['Środa', '09:00', 'B'], ['Środa', '-', 'C'], ['Środa', '11:00', 'E']]);
    assert.ok(parse(pairs.slice(0, 3)).sourceSheets);
    assert.ok(parse([['Wtorek'], [...block, ...block], [1, '08:00', 'A', 'X']]).sourceSheets);
});
