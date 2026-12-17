import { buildBeta, stableBuild } from './build-beta.mjs';
import { buildV2, release } from './v2-release.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const output = 'dist/pages';
const stableSha = '5960e9c58ae31100ceb0b7aba1470801f1ff30c6';
const stableDigest = 'd9bb8cfa031a0df48860e404e40c83f856ded92d0a608ab1fdbe60f3073c6da4';
const git = (cwd, ...args) => execFileSync('git', args, {cwd, encoding:'utf8'}).trim();
const isBeta = git('.', 'ls-files', '.beta-source') === '.beta-source';
const remote = await mkdtemp(join(tmpdir(), 'quickevo-channel-'));
const files = root => git(root, 'ls-files', '-z', 'v2').split('\0')
    .filter(path => /^v2\/(?:index\.html$|(?:assets|css|js|vendor)\/)/.test(path));

async function verifyStable() {
    const hash = createHash('sha256');
    for (const name of (await readdir(output, {recursive:true})).sort()) {
        if (name !== 'release.json' && (!name.startsWith('v2/') || name.startsWith('v2/beta/'))) continue;
        const path = join(output, name);
        if ((await stat(path)).isFile()) hash.update(name + '\0').update(createHash('sha256').update(await readFile(path)).digest());
    }
    if (hash.digest('hex') !== stableDigest) throw Error('Stable artifact differs from approved release');
}

try {
    // Read only the other channel's v2 tree. Never execute build scripts from the other branch.
    const ref = isBeta ? stableSha : 'refs/heads/beta';
    git(remote, 'init', '-q');
    git(remote, 'fetch', '-q', '--depth=1', process.env.QE_SOURCE_REPO || 'https://github.com/zetH888/QuickEvo.git', ref);
    if (git(remote, 'ls-tree', '-r', 'FETCH_HEAD', 'v2').split('\n').some(line => !line.startsWith('100644 blob '))) {
        throw Error('Unexpected source type');
    }
    git(remote, 'checkout', 'FETCH_HEAD', '--', 'v2');
    const stable = isBeta ? remote : '.';
    const beta = isBeta ? '.' : remote;
    const betaSha = isBeta ? git('.', 'rev-parse', 'HEAD') : git(remote, 'rev-parse', 'FETCH_HEAD');
    const stableFiles = files(stable);
    await rm(output, {recursive:true, force:true});
    for (const file of [...stableFiles, 'tests/maps.html', 'index.html']) {
        const target = join(output, file);
        await mkdir(dirname(target), {recursive:true});
        await copyFile(file.startsWith('v2/') ? join(stable,file) : file, target);
    }
    const v2Build = await buildV2(output, stableFiles, stableSha, {source:stable});
    if (v2Build !== stableBuild) throw Error('Stable build changed. Explicit promotion approval required.');
    await writeFile(join(output, '.nojekyll'), '');
    await writeFile(join(output, 'release.json'), JSON.stringify({sha:stableSha, dirty:false, v2Build, ...release}) + '\n');
    await buildBeta(output, files(beta), betaSha, isBeta && Boolean(git('.', 'status', '--porcelain', '--untracked-files=no')), beta);
    await verifyStable();
    console.log('Stable verified', stableSha, 'Beta', betaSha);
} finally {
    await rm(remote, {recursive:true, force:true});
}
