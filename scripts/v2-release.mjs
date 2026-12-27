import { createHash } from 'node:crypto';
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, posix, relative, sep } from 'node:path';

const manifest = JSON.parse(await readFile('package.json', 'utf8'));
export const release = Object.freeze({ version: manifest.version, channel: manifest.releaseChannel });
if (!/^\d+\.\d+\.\d+$/.test(release.version) || !['Stable', 'RC', 'Preview'].includes(release.channel)) {
    throw Error('Invalid QuickEvo release metadata');
}

export const sheetJsSourcePin = 'https://esm.sh/xlsx@0.18.5';

// Relative imports, workers and Leaflet URLs all stay in one immutable namespace.
export async function buildV2(output, files, sha, {
    source: sourceDir = '.', destination = join(output, 'v2'), metadata = release, fastStart = false
} = {}) {
    const hash = createHash('sha256').update(JSON.stringify(metadata));
    const assets = new Map();
    for (const path of files.filter(f => f.startsWith('v2/')).sort()) {
        const bytes = await readFile(join(sourceDir, path));
        assets.set(path.slice(3), bytes);
    }
    // The sources keep the esm.sh import shared with v1, the last SheetJS release on npm.
    // The build replaces it with the module npm ci verified against package-lock
    // (SheetJS 0.20.3 from cdn.sheetjs.com, which fixes CVE-2023-30533 and CVE-2024-22363).
    const external = sheetJsSourcePin;
    for (const [file, bytes] of assets) {
        if (!file.startsWith('js/') || !file.endsWith('.js')) continue;
        const source = bytes.toString();
        if (!source.includes('https://esm.sh/')) continue;
        const local = posix.relative(posix.dirname(file), 'vendor/xlsx/xlsx.js');
        const result = source.replaceAll(external, local);
        if (result.includes('https://esm.sh/')) throw Error('Unpinned CDN import: ' + file);
        assets.set(file, Buffer.from(result));
    }
    assets.set('vendor/xlsx/xlsx.js', await readFile('node_modules/xlsx/xlsx.mjs'));
    assets.set('vendor/xlsx/LICENSE', await readFile('node_modules/xlsx/LICENSE'));
    assets.set('index.html', Buffer.from(assets.get('index.html').toString().replaceAll(' https://esm.sh ', ' ')));
    // Inline the local CSS imports in order. Relative URLs would need rebasing.
    const css = assets.get('css/style.css').toString().replace(/@import "(styles\/[^"]+\.css)";/g, (_, file) => {
        const source = assets.get('css/' + file).toString();
        if (/url\s*\(|@import/i.test(source)) throw Error('Review relative CSS dependencies: ' + file);
        return source;
    });
    assets.set('css/style.css', Buffer.from(css));
    for (const [file, bytes] of assets) hash.update(file + '\0' + bytes.length + '\0').update(bytes);
    const version = hash.digest('hex').slice(0, 20);
    const prefix = 'build/' + version + '/';
    // Without the list the browser finds modules one level at a time, and each level waits for the network.
    // `async`: the update check must not hold back the application. Beta only; Stable keeps its page unchanged.
    const preloads = fastStart ? staticImports(assets, 'js/entry/app.js')
        .map(file => `    <link rel="modulepreload" href="${prefix}${file}">\n`).join('') : '';
    const html = assets.get('index.html').toString()
        .replace(/(src|href)="(js|css|assets|vendor)\//g, '$1="' + prefix + '$2/')
        .replace('data-qe-release>QuickEvo v2', 'data-qe-release>QuickEvo ' + metadata.version + ' · ' + metadata.channel)
        .replace('<title>', '<meta name="qe-build" content="' + version + '">\n    <meta name="qe-commit" content="' + sha + '">\n    <script ' + (fastStart ? 'async' : 'defer') + ' src="js/entry/release.js"></script>\n    <title>')
        // After the styles, so the page itself does not wait behind the modules.
        .replace('</head>', preloads + '</head>');
    await writeFile(join(destination,'index.html'), html);
    assets.delete('index.html');
    for (const [file, bytes] of assets) {
        const dest = join(destination, prefix, file);
        await mkdir(dirname(dest), {recursive:true});
        await writeFile(dest, bytes);
    }
    return version;
}

/** Moduły, które przeglądarka pobiera przed startem `entry`. Importy na żądanie i workery nie należą do nich. */
export function staticImports(assets, entry) {
    const found = new Set();
    const visit = file => {
        if (found.has(file)) return;
        if (!assets.has(file)) throw Error('Unknown module: ' + file);
        found.add(file);
        const source = assets.get(file).toString().replace(/\/\*[\s\S]*?\*\//g, '');
        for (const [, path] of source.matchAll(/^\s*(?:import|export)\s(?:[^'";]*?\sfrom\s*)?['"](\.[^'"]+)['"]/gm)) {
            visit(posix.normalize(posix.join(posix.dirname(file), path)));
        }
    };
    visit(entry);
    return [...found];
}

/**
 * Lista plików jednego wydania dla startu bez internetu. Testy i diagnostyka nie są w niej potrzebne.
 * `channel` nadaje przedrostek pamięci podręcznej, bo Stable i Beta mają wspólny origin.
 */
export async function writeServiceWorker(destination, build, channel) {
    const prefix = 'build/' + build + '/';
    const files = (await readdir(join(destination, prefix), { recursive: true, withFileTypes: true }))
        .filter(entry => entry.isFile())
        .map(entry => relative(destination, join(entry.parentPath, entry.name)).split(sep).join('/'))
        .filter(file => !file.startsWith(prefix + 'js/tests/') && !file.endsWith('/LICENSE'))
        .sort();
    const source = await readFile('scripts/service-worker.js', 'utf8');
    await writeFile(join(destination, 'sw.js'), source.replaceAll('__BUILD__', build).replaceAll('__CHANNEL__', channel)
        .replace('__FILES__', JSON.stringify(['./', 'js/entry/release.js', ...files])));
}
