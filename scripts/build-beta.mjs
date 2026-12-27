import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { buildV2, release, writeServiceWorker } from './v2-release.mjs';

// A promotion requires a reviewed change of the pinned Stable build.
export const stableBuild = 'fd024421b5105210641d';

// Applied in this order to a copy of v2/. tests/beta-patches.test.mjs checks each one.
// Everything accepted by 26.12.2026 is in v2/ itself; Beta adds the location catalog, still in preparation, and the changes accepted since.
export const betaPatches = ['location-catalog', 'dash-address', 'sync-rate-limit', 'sync-tabs', 'visit-cards', 'address-query', 'route-return', 'calm-colours', 'pickup-answers', 'name-lookup', 'hospital-lab', 'lab-address-line', 'no-timeline', 'pickup-window', 'schedule-gaps', 'sheet-reading', 'visit-glance', 'logo-clock'];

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
        if (betaPatches.length) execFileSync('git', ['apply', '--whitespace=nowarn', ...betaPatches.map(name => resolve('beta/' + name + '.patch'))], { cwd: source });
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
