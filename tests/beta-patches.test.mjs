import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { betaPatches, betaXlsx } from '../scripts/build-beta.mjs';
import { buildV2 } from '../scripts/v2-release.mjs';

const v2Files = () => execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n');

// A change in v2/ can silently break a Beta patch. Name the first one that no longer applies.
test('every Beta patch still applies, in order, to the current v2 sources', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'qe-beta-patches-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    for (const path of v2Files()) {
        await mkdir(dirname(join(dir, path)), { recursive: true });
        await copyFile(path, join(dir, path));
    }
    execFileSync('git', ['init', '-q'], { cwd: dir });
    for (const name of betaPatches) {
        const patch = resolve('beta/' + name + '.patch');
        assert.doesNotThrow(
            () => execFileSync('git', ['apply', '--whitespace=nowarn', patch], { cwd: dir, stdio: 'pipe' }),
            'beta/' + name + '.patch no longer applies after the patches before it'
        );
    }
});

test('Beta vendors the patched SheetJS while Stable keeps its pinned copy', async t => {
    const beta = JSON.parse(await readFile(join(betaXlsx, 'package.json'), 'utf8'));
    const [major, minor, patch] = beta.version.split('.').map(Number);
    assert.ok(major > 0 || minor > 20 || (minor === 20 && patch >= 2), 'Beta SheetJS must be 0.20.2 or newer, got ' + beta.version);

    const dir = await mkdtemp(join(tmpdir(), 'qe-beta-xlsx-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const files = v2Files().filter(path => /^v2\/(index\.html$|(?:js|css|assets|vendor)\/)/.test(path));
    await mkdir(join(dir, 'stable/v2'), { recursive: true });
    await mkdir(join(dir, 'beta/v2'), { recursive: true });
    const stable = await buildV2(join(dir, 'stable'), files, 'a'.repeat(40));
    const betaBuild = await buildV2(join(dir, 'beta'), files, 'a'.repeat(40), { xlsx: betaXlsx });
    const vendored = (out, build) => readFile(join(dir, out, 'v2/build', build, 'vendor/xlsx/xlsx.js'), 'utf8');
    assert.equal(await vendored('stable', stable), await readFile('node_modules/xlsx/xlsx.mjs', 'utf8'));
    assert.equal(await vendored('beta', betaBuild), await readFile(join(betaXlsx, 'xlsx.mjs'), 'utf8'));
    assert.notEqual(betaBuild, stable);
});
