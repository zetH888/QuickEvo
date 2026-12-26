import { buildBeta, stableBuild } from './build-beta.mjs';
import { buildV2, release, writeServiceWorker } from './v2-release.mjs';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const output = 'dist/pages';
const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0');
const publicFiles = tracked.filter(file =>
    file === 'tests/maps.html' ||
    /^(?:v2\/)?(?:index\.html$|(?:assets|css|js|vendor)\/)/.test(file));
const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const dirty = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim() !== '';

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const file of publicFiles) {
    const target = join(output, file);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(file, target);
}
const v2Build = await buildV2(output, publicFiles, sha);
if (v2Build !== stableBuild) {
    throw Error(`Stable build changed to ${v2Build} (pinned ${stableBuild}). Explicit promotion approval required.`);
}
await writeServiceWorker(join(output, 'v2'), v2Build, 'stable');
await buildBeta(output, publicFiles, sha, dirty);
await writeFile(join(output, '.nojekyll'), '');
await writeFile(join(output, 'release.json'), JSON.stringify({ sha, dirty, v2Build, ...release }) + '\n');
console.log(`Prepared ${publicFiles.length} static files for Pages (${sha}).`);
