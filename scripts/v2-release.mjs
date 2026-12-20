import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';

const manifest = JSON.parse(await readFile('package.json', 'utf8'));
export const release = Object.freeze({ version: manifest.version, channel: manifest.releaseChannel });
if (!/^\d+\.\d+\.\d+$/.test(release.version) || !['Stable', 'RC', 'Preview'].includes(release.channel)) {
    throw Error('Invalid QuickEvo release metadata');
}

// Relative imports, workers and Leaflet URLs all stay in one immutable namespace.
export async function buildV2(output, files, sha, {
    source: sourceDir = '.', destination = join(output, 'v2'), metadata = release,
    // Directory of the SheetJS package to vendor. Beta may ship a newer release than Stable.
    xlsx: xlsxDir = 'node_modules/xlsx'
} = {}) {
    const hash = createHash('sha256').update(JSON.stringify(metadata));
    const assets = new Map();
    for (const path of files.filter(f => f.startsWith('v2/')).sort()) {
        const bytes = await readFile(join(sourceDir, path));
        assets.set(path.slice(3), bytes);
    }
    // Use the exact module npm ci verified against package-lock, including its licence.
    const pkg = JSON.parse(await readFile('node_modules/xlsx/package.json', 'utf8'));
    const external = 'https://esm.sh/xlsx@' + pkg.version;
    for (const [file, bytes] of assets) {
        if (!file.startsWith('js/') || !file.endsWith('.js')) continue;
        const source = bytes.toString();
        if (!source.includes('https://esm.sh/')) continue;
        const local = posix.relative(posix.dirname(file), 'vendor/xlsx/xlsx.js');
        const result = source.replaceAll(external, local);
        if (result.includes('https://esm.sh/')) throw Error('Unpinned CDN import: ' + file);
        assets.set(file, Buffer.from(result));
    }
    // The source pin above names the import to replace; xlsxDir decides which release is shipped.
    assets.set('vendor/xlsx/xlsx.js', await readFile(join(xlsxDir, 'xlsx.mjs')));
    assets.set('vendor/xlsx/LICENSE', await readFile(join(xlsxDir, 'LICENSE')));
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
    const html = assets.get('index.html').toString()
        .replace(/(src|href)="(js|css|assets|vendor)\//g, '$1="' + prefix + '$2/')
        .replace('data-qe-release>QuickEvo v2', 'data-qe-release>QuickEvo ' + metadata.version + ' · ' + metadata.channel)
        .replace('<title>', '<meta name="qe-build" content="' + version + '">\n    <meta name="qe-commit" content="' + sha + '">\n    <script defer src="js/entry/release.js"></script>\n    <title>');
    await writeFile(join(destination,'index.html'), html);
    assets.delete('index.html');
    for (const [file, bytes] of assets) {
        const dest = join(destination, prefix, file);
        await mkdir(dirname(dest), {recursive:true});
        await writeFile(dest, bytes);
    }
    return version;
}
