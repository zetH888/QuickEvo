import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { betaPatches } from '../scripts/build-beta.mjs';

const dir = await mkdtemp(join(tmpdir(), 'qe-beta-registrations-'));
test.after(() => rm(dir, { recursive: true, force: true }));
for (const path of execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n')) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await copyFile(path, join(dir, path));
}
execFileSync('git', ['apply', '--whitespace=nowarn', ...betaPatches.map(name => resolve('beta/' + name + '.patch'))], { cwd: dir });
const load = path => import(pathToFileURL(join(dir, 'v2/js', path)).href);
const { createDriverRegistrationsService } = await load('services/driver-registrations-service.js');
const { getRegistrationAge, buildDriverRegistrationDisplayModel, buildDriverTileModel } = await load('app/driver-model.js');

const driver = 'Bartosz Fikcyjny';
const sheet = days => [['IMIE I NAZWISKO', ...Array.from({ length: 31 }, (_, i) => i + 1)],
    [driver, ...Array.from({ length: 31 }, (_, i) => days[i + 1] ?? '')]];
async function lookup(sheets, now = '2026-12-31') {
    const service = createDriverRegistrationsService({
        listFiles: async () => [{ name: 'Rejestracje.xlsx', sourceKind: 'driver_registrations' }],
        getBlob: async () => ({}),
        readWorkbook: async () => ({ SheetNames: Object.keys(sheets), Sheets: sheets }),
        sheetToMatrix: days => sheet(days),
        getNow: () => new Date(now + 'T12:00:00')
    });
    await service.loadDriverRegistrationsFiles({ fullReload: true });
    return iso => {
        const { registration, sourceIsoDate } = service.getRegistrationInfoForDriverNameOnIsoDate(driver, iso);
        return registration && registration + ' ' + sourceIsoDate;
    };
}

test('a new month without its own sheet uses the last entry of the previous month', async () => {
    const on = await lookup({ 'LISTOPAD 2026': { 30: 'TEST-L' }, 'GRUDZIEŃ 2026': { 1: 'TEST-A', 31: 'TEST-Z' } });
    assert.equal(on('2027-01-04'), 'TEST-Z 2026-12-31');
    assert.equal(on('2026-12-30'), 'TEST-A 2026-12-01');
    assert.equal(on('2026-11-30'), 'TEST-L 2026-11-30');
});

test('entries of a prepared next month never leak into an earlier day', async () => {
    const on = await lookup({ 'GRUDZIEŃ 2026': { 1: 'TEST-A', 30: 'TEST-Z' }, 'STYCZEŃ 2027': { 4: 'TEST-S' } });
    assert.equal(on('2026-12-31'), 'TEST-Z 2026-12-30');
    assert.equal(on('2027-01-03'), 'TEST-Z 2026-12-30');
    assert.equal(on('2027-01-04'), 'TEST-S 2027-01-04');
    assert.equal(on('2026-11-30'), '');
});

test('sheet order does not matter and a December sheet without a year stays in the past', async () => {
    const reversed = await lookup({ 'STYCZEŃ 2027': { 4: 'TEST-S' }, 'GRUDZIEŃ 2026': { 31: 'TEST-Z' } });
    assert.equal(reversed('2027-01-02'), 'TEST-Z 2026-12-31');
    assert.equal(reversed('2027-01-05'), 'TEST-S 2027-01-04');
    const yearless = await lookup({ 'Grudzień': { 31: 'TEST-Z' }, 'Styczeń': { 4: 'TEST-S' } }, '2027-01-02');
    assert.equal(yearless('2027-01-02'), 'TEST-Z 2026-12-31');
});

test('registration age counts working days', () => {
    const cases = [
        ['2026-12-21', '2026-12-21', 0], // Monday, the same day
        ['2026-12-22', '2026-12-21', 0], // planned ahead
        ['2026-12-18', '2026-12-20', 0], // Friday entry on Sunday
        ['2026-12-18', '2026-12-21', 1], // Friday entry on Monday
        ['2026-12-17', '2026-12-21', 2],
        ['2026-12-14', '2026-12-21', 3],
        ['2026-12-07', '2026-12-21', 4],
        ['2020-01-01', '2026-12-21', 4],
        ['2026-12-23', '2026-12-28', 1], // Christmas Eve and Christmas are not working days
        ['2026-12-31', '2027-01-04', 1],
        ['2027-01-05', '2027-01-07', 1], // Epiphany
        ['2026-04-03', '2026-04-07', 1], // Easter Monday
        ['2026-06-03', '2026-06-05', 1], // Corpus Christi
        ['', '2026-12-21', null]
    ];
    for (const [source, today, age] of cases) assert.equal(getRegistrationAge(source, today), age, source + ' on ' + today);
});

test('only an outdated registration gets the date hint', () => {
    const model = (sourceIsoDate, today) => buildDriverRegistrationDisplayModel({ registration: 'TEST-A', sourceIsoDate }, today);
    assert.deepEqual([model('2026-12-18', '2026-12-21').tooltipTone, model('2026-12-18', '2026-12-21').tooltipText], ['current', 'Aktualny']);
    const stale = model('2026-12-18', '2026-12-22');
    assert.deepEqual([stale.tooltipTone, stale.tooltipText, stale.age], ['stale', 'Na dzień 18 Grudnia 2026 (Pt)', 2]);
    assert.equal(buildDriverTileModel(driver, [], stale).registrationInfo.age, 2);
    assert.equal(buildDriverRegistrationDisplayModel(null).age, null);
});
