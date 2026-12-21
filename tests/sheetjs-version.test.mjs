import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildV2 } from '../scripts/v2-release.mjs';

// SheetJS before 0.20.2 is affected by CVE-2023-30533 (prototype pollution) and
// CVE-2024-22363 (ReDoS). The npm package stops at 0.18.5; fixed releases come from cdn.sheetjs.com.
test('the lockfile pins SheetJS 0.20.2 or newer from cdn.sheetjs.com', async () => {
    const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
    const entry = lock.packages['node_modules/xlsx'];
    const [major, minor, patch] = entry.version.split('.').map(Number);
    assert.ok(major > 0 || minor > 20 || (minor === 20 && patch >= 2), 'SheetJS must be 0.20.2 or newer, got ' + entry.version);
    assert.match(entry.resolved, /^https:\/\/cdn\.sheetjs\.com\/xlsx-\d+\.\d+\.\d+\/xlsx-\d+\.\d+\.\d+\.tgz$/);
    assert.equal(lock.packages['node_modules/xlsx-beta'], undefined, 'Stable and Beta share one SheetJS package');
});

test('the Stable build vendors the installed SheetJS and loads nothing from esm.sh', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'qe-stable-xlsx-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const files = execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n')
        .filter(path => /^v2\/(index\.html$|(?:js|css|assets|vendor)\/)/.test(path));
    await mkdir(join(dir, 'v2'), { recursive: true });
    const build = await buildV2(dir, files, 'a'.repeat(40));
    const root = join(dir, 'v2/build', build);
    const installed = JSON.parse(await readFile('node_modules/xlsx/package.json', 'utf8')).version;
    const vendored = await readFile(join(root, 'vendor/xlsx/xlsx.js'), 'utf8');
    assert.equal(vendored, await readFile('node_modules/xlsx/xlsx.mjs', 'utf8'));
    assert.equal(vendored.match(/^XLSX\.version = ['"]([^'"]+)['"];$/m)?.[1], installed);
    const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
    assert.equal(installed, lock.packages['node_modules/xlsx'].version, 'node_modules/xlsx matches package-lock.json (run npm ci)');
    for (const entry of await readdir(join(root, 'js'), { recursive: true })) {
        if (!entry.endsWith('.js')) continue;
        assert.ok(!(await readFile(join(root, 'js', entry), 'utf8')).includes('esm.sh'), entry + ' still imports from esm.sh');
    }
});
