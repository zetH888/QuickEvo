import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeBetaSource } from '../scripts/build-beta.mjs';

// Sheets near the import limits and a cancellation in the middle of reading, Beta only. Synthetic data.
const directory = await mkdtemp(join(tmpdir(), 'qe-large-sheets-'));
after(() => rm(directory, { recursive: true, force: true }));
await writeBetaSource(directory, execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n'));
await writeFile(join(directory, 'package.json'), '{"type":"module"}');
const xlsxUrl = pathToFileURL(createRequire(import.meta.url).resolve('xlsx').replace(/[^/]+$/, 'xlsx.mjs')).href;
for (const name of ['excel-processor', 'simple-xlsx-diff']) {
    const file = join(directory, 'v2/js/core', name + '.js');
    await writeFile(file, (await readFile(file, 'utf8')).replace('https://esm.sh/xlsx@0.18.5', xlsxUrl));
}
const load = path => import(pathToFileURL(join(directory, 'v2/js', path)).href);
const XLSX = await import(xlsxUrl);
const { buildTableModel, readDriveWorkbook, sheetToMatrix, buildImportRouteModel } = await load('core/excel-processor.js');
const { buildSimpleXlsxDiff } = await load('core/simple-xlsx-diff.js');
const { createDriveUnifiedSyncApplication } = await load('app/drive-unified-sync-application.js');

globalThis.window ??= globalThis;

const book = sheet => XLSX.write({ SheetNames: ['Test'], Sheets: { Test: sheet } }, { type: 'array', bookType: 'xlsx' });
const headers = ['GODZ', 'ADRES', 'NAZWA PLACÓWKI'];
const visits = count => Array.from({ length: count }, (_, i) => ['09:00', 'Zmyślona ' + i, 'Punkt ' + i]);

/** How many texts were normalized meanwhile: the cost that grew with cells times header names. */
async function countNormalized(work) {
    const original = String.prototype.normalize;
    let count = 0;
    String.prototype.normalize = function (...args) { count++; return original.apply(this, args); };
    try { await work(); } finally { String.prototype.normalize = original; }
    return count;
}

test('looking for the headers reads each cell about once, not once for every header name', async () => {
    const rows = visits(300), cells = 900;
    const model = await countNormalized(() => buildTableModel(rows));
    assert.ok(model <= cells * 3, `${model} for ${cells} cells`);
    const source = book(XLSX.utils.aoa_to_sheet(rows));
    const diff = await countNormalized(() => buildSimpleXlsxDiff({ fileName: 'Trasa.xlsx', oldSource: source, newSource: source }));
    assert.ok(diff <= cells * 2 * 4, `${diff} for two sheets of ${cells} cells`);
});

test('empty rows at the end of the range are not built, and the row numbers stay', async () => {
    const sheet = XLSX.utils.aoa_to_sheet([[], [], headers, ...visits(2), [], ...visits(1)]);
    sheet['!ref'] = 'A1:Z25000';
    const workbook = await readDriveWorkbook(book(sheet), 'Trasa.xlsx');
    assert.equal(workbook.Sheets.Test['!ref'], 'A1:Z25000', 'the limits still see the whole range');
    assert.equal(sheetToMatrix(workbook.Sheets.Test).length, 7);
    assert.deepEqual(buildImportRouteModel(workbook).rows.map(row => row.originalRowIndex), [3, 4, 6]);
    assert.ok(sheetToMatrix({ '!ref': 'A1:C9000' }).length <= 1);
    assert.deepEqual(sheetToMatrix({}), []);
});

test('the limits of rows, columns and cells stay as they were', async () => {
    const withRange = reference => {
        const sheet = XLSX.utils.aoa_to_sheet([headers, ...visits(1)]);
        sheet['!ref'] = reference;
        return readDriveWorkbook(book(sheet), 'Trasa.xlsx');
    };
    for (const reference of ['A1:AN25000', 'A1:IV3906']) await withRange(reference);
    for (const reference of ['A1:C25001', 'A1:IW2', 'A1:AO25000']) await assert.rejects(withRange(reference), /przekracza limit/, reference);
});

/** A tap waiting for the first pause, like one made during a long step. */
const tap = action => setTimeout(action, 0);
/** A step that takes longer than a tap may wait. */
const busy = milliseconds => { for (const end = performance.now() + milliseconds; performance.now() < end;); };

test('a cancellation made while SheetJS reads stops the file', async () => {
    // An .xls has no archive to check, so the whole reading goes without a pause.
    const source = XLSX.write({ SheetNames: ['Test'], Sheets: { Test: XLSX.utils.aoa_to_sheet([headers, ...visits(20000)]) } }, { type: 'array', bookType: 'biff8' });
    const cancel = new AbortController();
    tap(() => cancel.abort());
    await assert.rejects(readDriveWorkbook(source, 'Trasa.xls', { signal: cancel.signal }), { name: 'AbortError' });
});

test('„Anuluj” pressed while a file is prepared keeps that file and the next ones out', async () => {
    const saved = [], modals = [], summaries = [], prepared = [];
    const ignore = () => { };
    const files = ['one', 'two'].map(id => ({ id, name: id + '.xlsx', driveModifiedAt: 5, topLevelFolderName: '' }));
    const press = label => modals.at(-1).actions.find(action => action.label.startsWith(label)).onClick();
    const sync = createDriveUnifiedSyncApplication({
        getApi: () => ({
            getAccessToken: async () => 'token', crawlFolder: async () => files, listFolderFilesShallow: async () => [],
            downloadFileArrayBuffer: async () => new ArrayBuffer(8)
        }),
        getFolderIdRoutes: () => 'routes', getFolderIdSchedule: () => 'schedules', listDbFiles: async () => [], putDbBlob: async name => saved.push(name),
        prepareFile: async file => { prepared.push(file.id); tap(() => press('Anuluj')); busy(80); return ignore; },
        isScheduleFileName: () => false, runWithConcurrency: async (items, _limit, work) => { for (const item of items) await work(item); },
        getAllDataLength: () => 0, maxImportBytes: 1e6, escapeHtml: text => text,
        buildConnectingModalHtml: () => '', buildChangesModalHtml: () => '', finalizeImport: async summary => summaries.push(summary),
        showModal: (title, html, actions) => modals.push({ title, html, actions }),
        removeFileData: ignore, setButtonsBusy: ignore, setUploadUiVisible: ignore, setUploadProgressValue: ignore,
        setUploadStatusText: ignore, setLoadingStatusText: ignore, setLoadingProgress: ignore
    });
    await sync.start({ source: 'test' });
    await press('Zapisz zmiany');
    assert.deepEqual([prepared, saved], [['one'], []]);
});
