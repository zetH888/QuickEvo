import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { firstDifference, sharedChanges, stableFiles } from '../scripts/stable-unchanged.mjs';

test('only Beta files, documents and Beta tests allow a shorter run', () => {
    assert.deepEqual(sharedChanges(['beta/motion.patch', 'scripts/build-beta.mjs', 'docs/testing.md', 'CHANGELOG.md',
        'tests/audit.test.mjs', 'tests/e2e/beta-next.spec.mjs']), []);
    const shared = ['v2/js/app/welcome.js', 'js/entry/app.js', 'css/style.css', 'index.html', 'assets/hero.png', 'package-lock.json', '.nvmrc',
        '.github/workflows/quickevo.yml', 'playwright.config.mjs', 'scripts/build-pages.mjs', 'scripts/v2-release.mjs', 'scripts/serve-pages.mjs',
        'scripts/stable-unchanged.mjs', 'scripts/service-worker.js', 'tests/e2e/audit.spec.mjs', 'tests/e2e/quickevo.spec.mjs', 'tests/e2e/bug-fixes.spec.mjs', 'tests/e2e/new.spec.mjs',
        'tests/fixtures/results-list.mjs', 'tests/maps.html', 'worker/maps.mjs'];
    assert.deepEqual(sharedChanges(shared), shared);
});

test('the build comparison sees v1 and Stable, but neither Beta nor the commit', async () => {
    const root = await mkdtemp(join(tmpdir(), 'quickevo-stable-'));
    const pages = async (name, sha, stable, beta, extra = {}) => {
        for (const [file, text] of Object.entries({ 'v2/index.html': sha + stable, 'v2/beta/index.html': beta, ...extra })) {
            await mkdir(join(root, name, file, '..'), { recursive: true });
            await writeFile(join(root, name, file), text);
        }
        return stableFiles(join(root, name), sha);
    };
    try {
        const base = await pages('base', 'a'.repeat(40), 'one', 'x');
        assert.equal(firstDifference(base, await pages('beta', 'b'.repeat(40), 'one', 'y')), null);
        assert.equal(firstDifference(base, await pages('stable', 'b'.repeat(40), 'two', 'x')), 'v2/index.html');
        assert.equal(firstDifference(base, await pages('added', 'b'.repeat(40), 'one', 'x', { 'js/new.js': '' })), 'js/new.js');
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});
