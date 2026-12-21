import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { betaPatches } from '../scripts/build-beta.mjs';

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
