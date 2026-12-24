// Decides whether CI may leave out the @stable browser tests. It may only when v1, Stable and the tests that
// cover them are the same as in the published revision, which passed them. Any doubt means the full run.
import { execFileSync } from 'node:child_process';
import { appendFile, mkdtemp, readdir, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const published = 'https://zeth888.github.io/QuickEvo/release.json';

// Changes here cannot reach a @stable test, except through the build, which is compared below.
const betaOnly = [
    /^beta\//,
    /^docs\//,
    /^[^/]+\.md$/,
    /^scripts\/(?:build-beta\.mjs|beta-service-worker\.js)$/,
    /^tests\/[^/]+\.test\.mjs$/,
    /^tests\/e2e\/(?:audit|beta-look|quiet-screens|results-list|route-data)\.spec\.mjs$/
];

/** Changed files that call for the full run. */
export const sharedChanges = files => files.filter(file => !betaOnly.some(pattern => pattern.test(file)));

/** Published files outside Beta, with the commit SHA of the build left out. */
export async function stableFiles(root, sha) {
    const files = new Map();
    for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const path = join(entry.parentPath, entry.name);
        const name = relative(root, path).split(sep).join('/');
        if (name.startsWith('v2/beta/')) continue;
        files.set(name, (await readFile(path)).toString('latin1').replaceAll(sha, '<sha>'));
    }
    return files;
}

/** Name of the first file that differs, or null when both builds are the same. */
export function firstDifference(a, b) {
    for (const name of new Set([...a.keys(), ...b.keys()])) if (a.get(name) !== b.get(name)) return name;
    return null;
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const build = cwd => execFileSync(process.execPath, ['scripts/build-pages.mjs'], { cwd, stdio: 'ignore' });

async function reasonForFullRun() {
    const response = await fetch(published, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return 'the published release.json answered ' + response.status;
    const { sha: base } = await response.json();
    if (!/^[a-f0-9]{40}$/.test(base)) return 'the published release.json has no commit SHA';
    git('fetch', '--no-tags', '--depth=1', 'origin', base);
    const shared = sharedChanges(git('diff', '--name-only', '--no-renames', base, 'HEAD').split('\n').filter(Boolean));
    if (shared.length) return 'changed: ' + shared.slice(0, 5).join(', ');

    const tree = await mkdtemp(join(tmpdir(), 'quickevo-published-'));
    try {
        git('worktree', 'add', '--detach', '--force', tree, base);
        await symlink(resolve('node_modules'), join(tree, 'node_modules'));
        build(tree);
        build('.');
        const different = firstDifference(await stableFiles(join(tree, 'dist/pages'), base), await stableFiles('dist/pages', git('rev-parse', 'HEAD')));
        return different && 'the build differs in ' + different;
    } finally {
        git('worktree', 'remove', '--force', tree);
        await rm(tree, { recursive: true, force: true });
    }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    const reason = await reasonForFullRun().catch(error => 'the comparison failed: ' + error.message);
    console.log(reason ? 'Full run, ' + reason : 'v1 and Stable are the same as published. Leaving out the @stable browser tests.');
    if (!reason && process.env.GITHUB_ENV) await appendFile(process.env.GITHUB_ENV, 'QUICKEVO_SKIP_STABLE=1\n');
}
