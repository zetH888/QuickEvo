import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { betaPatches } from '../scripts/build-beta.mjs';

async function betaModule(t, path) {
    const dir = await mkdtemp(join(tmpdir(), 'qe-change-groups-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    for (const file of execFileSync('git', ['ls-files', 'v2/js'], { encoding: 'utf8' }).trim().split('\n').concat('v2/index.html', 'v2/css/styles/modals.css')) {
        await mkdir(dirname(join(dir, file)), { recursive: true });
        await copyFile(file, join(dir, file));
    }
    await copyFile('package.json', join(dir, 'package.json'));
    execFileSync('git', ['init', '-q'], { cwd: dir });
    for (const name of betaPatches) execFileSync('git', ['apply', '--whitespace=nowarn', resolve('beta/' + name + '.patch')], { cwd: dir });
    return import(pathToFileURL(join(dir, path)).href);
}

test('route numbers of the schedule stand by category, unknown marks where they were written', async t => {
    const { compareSchedules, scheduleEntries } = await betaModule(t, 'v2/js/core/schedule-changes.js');
    const route = (code, category, guessed) => ({ kind: 'route', code, category, ...guessed && { guessed } });
    const grid = tokens => ({ key: '2026-12', fileName: 'grafik', days: ['2026-12-14'], driverRows: [{ driverName: 'Jan Test', byIsoDate: new Map([['2026-12-14', tokens]]) }] });
    const shown = tokens => scheduleEntries(compareSchedules(grid([]), grid(tokens)), '2026-12-14')[0].toCodes.map(({ text, category }) => [text, category]);
    const evening = route('24', 'WIECZOREK'), morning = route('9', 'STANDARD'), unknown = route('XY', 'STANDARD', true), marker = { kind: 'marker', code: '*P' };
    assert.deepEqual(shown([evening, morning]), [['9', 'STANDARD'], ['24', 'WIECZOREK']]);
    assert.deepEqual(shown([unknown, evening]), [['XY', undefined], ['24', 'WIECZOREK']]);
    assert.deepEqual(shown([morning, unknown]), [['9', 'STANDARD'], ['XY', undefined]]);
    assert.deepEqual(shown([marker, evening]), [['*P', undefined], ['24', 'WIECZOREK']]);
    assert.deepEqual(shown([morning, { kind: 'marker', code: 'Z' }]), [['9', 'STANDARD'], ['urlop', undefined]]);
});
