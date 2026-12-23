import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { buildV2, release } from './v2-release.mjs';

// A promotion requires a reviewed change of the pinned Stable build.
export const stableBuild = 'e86fe8c895e2d961a2b2';

// Applied in this order to a copy of v2/. tests/beta-patches.test.mjs checks each one.
export const betaPatches = ['R1a', 'R1b', 'R1c', 'R2', 'R3', 'catalog-auth', 'address-first', 'route-cards', 'compact-chips', 'no-welcome', 'lab-names', 'nav-scroll', 'search-route-codes', 'search-words', 'search-typos', 'search-route-card', 'search-sort', 'search-weekday', 'search-timeline', 'search-next-dst', 'search-places', 'search-address-cards', 'search-clean-data', 'search-results-list', 'search-address-list', 'maps-login', 'schedule-legible', 'people-compact', 'driver-given-name'];

export async function buildBeta(output, files, sha, dirty) {
    const source = await mkdtemp(join(tmpdir(), 'quickevo-beta-'));
    const destination = join(output, 'v2/beta');
    const inputs = files.filter(path => path.startsWith('v2/'));
    try {
        for (const path of inputs) {
            const target = join(source, path);
            await mkdir(dirname(target), { recursive: true });
            await copyFile(path, target);
        }
        // Only apply the selected changes to a temporary source tree.
        execFileSync('git', ['apply', '--whitespace=nowarn', ...betaPatches.map(name => resolve('beta/' + name + '.patch'))], { cwd: source });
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
        await writeFile(join(destination, 'release.json'), JSON.stringify({ sha, dirty, v2Build, ...metadata, stableBuild }) + '\n');
        console.log('QuickEvo Beta', v2Build);
    } finally {
        await rm(source, { recursive: true, force: true });
    }
}
