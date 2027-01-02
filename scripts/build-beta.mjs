import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { buildV2, release, writeServiceWorker } from './v2-release.mjs';

// A promotion requires a reviewed change of the pinned Stable build.
export const stableBuild = '0f375afff15dce84944f';

// Applied in this order to a copy of v2/. tests/beta-patches.test.mjs checks each one.
// Everything accepted by 29.12.2026 is in v2/ itself. Beta adds the location catalog, still in preparation,
// the larger layout with two panels for very wide windows, the sticky day with compact pickup cards, a header as wide as the screen, a strip of all the days, a preview of changes made of cards,
// a search index kept until the data change, a synchronization that recognises changes saved by another tab and leftover copies, a surer recognition of a pickup written anew, a quicker, cancellable reading of large sheets, a search that forgives swapped letters, „nr” and an abbreviation without a space, and a map that asks only for the tiles it shows.
export const betaPatches = ['location-catalog', 'wide-screen', 'day-cards', 'solid-header', 'day-strip', 'change-cards', 'search-index', 'storage', 'card-review', 'large-sheets', 'query-spellings', 'map-tiles'];

/** Copies the sources of v2/ to an empty directory and applies the Beta patches there. */
export async function writeBetaSource(directory, inputs) {
    for (const path of inputs) {
        const target = join(directory, path);
        await mkdir(dirname(target), { recursive: true });
        await copyFile(path, target);
    }
    if (betaPatches.length) execFileSync('git', ['apply', '--whitespace=nowarn', ...betaPatches.map(name => resolve('beta/' + name + '.patch'))], { cwd: directory });
}

export async function buildBeta(output, files, sha, dirty) {
    const source = await mkdtemp(join(tmpdir(), 'quickevo-beta-'));
    const destination = join(output, 'v2/beta');
    const inputs = files.filter(path => path.startsWith('v2/'));
    try {
        await writeBetaSource(source, inputs);
        for (const path of inputs.filter(path => path.startsWith('v2/js/') || path === 'v2/index.html')) {
            const file = join(source, path);
            const content = await readFile(file, 'utf8');
            const beta = content.replaceAll('qe.mobile.v2:', 'qe.mobile.beta:')
                .replaceAll('quickevo_mobile_preview_', 'quickevo_mobile_beta_')
                .replaceAll('../release.json', './release.json')
                .replace('<title>QuickEvo v2', '<title>QuickEvo v2 Beta')
                .replace('Witamy w QuickEvo!', 'QuickEvo · Beta')
                .replace('class="version-mark">v2<', 'class="version-mark">BETA<');
            if (beta !== content) await writeFile(file, beta);
        }
        const metadata = { ...release, channel: 'Beta' };
        await mkdir(join(destination, 'js/entry'), { recursive: true });
        await copyFile(join(source, 'v2/js/entry/release.js'), join(destination, 'js/entry/release.js'));
        const v2Build = await buildV2(output, inputs, sha, { source, destination, metadata });
        await writeServiceWorker(destination, v2Build, 'beta');
        await writeFile(join(destination, 'release.json'), JSON.stringify({ sha, dirty, v2Build, ...metadata, stableBuild }) + '\n');
        console.log('QuickEvo Beta', v2Build);
    } finally {
        await rm(source, { recursive: true, force: true });
    }
}
