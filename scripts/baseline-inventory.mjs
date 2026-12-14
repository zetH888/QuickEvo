import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const checking = process.argv.includes('--check');
const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const read = file => fs.readFileSync(file, 'utf8');
const scripts = tracked.filter(file => /\.m?js$/.test(file) && !file.includes('vendor/'));
// The test loader builds a classic script element dynamically.
const classics = new Set(tracked.filter(file => /(?:^|\/)js\/tests\/tests\.js$/.test(file)));
const graph = new Map();
const missing = new Set();
const external = new Set();
const mixedVersions = new Map();
const resources = new Set();

function link(source, raw, targetSet, { directory = false } = {}) {
    if (!raw || /^(#|data:|mailto:|javascript:)/.test(raw)) return;
    if (/^(https?:)?\/\//.test(raw)) {
        external.add(raw);
        return;
    }
    const url = new URL(raw, 'https://baseline.invalid/QuickEvo/' + source);
    if (!url.pathname.startsWith('/QuickEvo/')) {
        missing.add(source + ' -> ' + raw);
        return;
    }
    let file = decodeURIComponent(url.pathname.slice('/QuickEvo/'.length));
    if (!file || (file.endsWith('/') && !directory)) file += 'index.html';
    if (!fs.existsSync(file)) missing.add(source + ' -> ' + raw);
    targetSet.add(file + url.search);
}

const errors = [];
const moduleSources = new Map();

function inspectScript(identifier, source, classic) {
    const targets = new Set();
    try {
        if (classic) new vm.Script(source, { filename: identifier });
        else {
            const module = new vm.SourceTextModule(source, { identifier });
            moduleSources.set(identifier, source);
            for (const { specifier } of module.moduleRequests) {
                if (/^(?:\.|\/|https?:)/.test(specifier)) link(identifier, specifier, targets);
                else external.add(specifier);
            }
        }
        for (const match of source.matchAll(/(?:\bimport\(\s*|new URL\(\s*)(["'])(\.{1,2}\/[^"'\n]+|https:\/\/[^"'\n]+)\1/g)) {
            const dynamicQuery = source.slice(match.index + match[0].length).trimStart().startsWith('+');
            const specifier = dynamicQuery && match[2].includes('?') ? match[2] + '{dynamic}' : match[2];
            const directory = match[0].startsWith('new URL') && specifier.endsWith('/');
            link(identifier, specifier, targets, { directory });
        }
        graph.set(identifier, targets);
        for (const target of targets) {
            const canonical = target.split('?')[0];
            if (!mixedVersions.has(canonical)) mixedVersions.set(canonical, new Set());
            mixedVersions.get(canonical).add(target);
        }
    } catch (error) {
        errors.push(identifier + ': ' + error.message);
    }
}

for (const file of tracked.filter(file => /\.(html|css)$/.test(file))) {
    const source = read(file);
    if (file.endsWith('.html')) {
        for (const [tag] of source.matchAll(/<(?:script|img|link|source|use)\b[^>]*>/gi)) {
            const raw = /\b(?:src|href)=["']([^"']+)["']/i.exec(tag)?.[1];
            link(file, raw, resources);
            if (/^<script\b/i.test(tag) && raw && !/\btype=["']module["']/i.test(tag) && !raw.startsWith('http')) {
                classics.add(path.posix.normalize(path.posix.join(path.posix.dirname(file), raw.split('?')[0])));
            }
        }
        for (const [index, match] of [...source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].entries()) {
            const [, attributes, script] = match;
            if (/\bsrc=/i.test(attributes) || !script.trim()) continue;
            const type = /\btype=["']([^"']+)["']/i.exec(attributes)?.[1]?.toLowerCase();
            if (!type || ['module', 'text/javascript', 'application/javascript'].includes(type)) {
                inspectScript(`${file}#inline-${index + 1}`, script, type !== 'module');
            }
        }
    } else {
        for (const match of source.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(?:url\(\s*|@import\s+)(["']?)([^"')\s]+)\1/g)) {
            link(file, match[2], resources);
        }
    }
}

for (const file of scripts) inspectScript(file, read(file), classics.has(file));

const cycles = new Set();
const scanned = new Set();
function visit(url, stack, normalize) {
    if (stack.includes(url)) {
        cycles.add(stack.slice(stack.indexOf(url)).concat(url).join(' → '));
        return;
    }
    if (scanned.has(url)) return;
    for (const target of graph.get(url.split('?')[0]) ?? []) {
        const next = normalize ? target.split('?')[0] : target;
        if (graph.has(next.split('?')[0])) visit(next, stack.concat(url), normalize);
    }
    scanned.add(url);
}
const cycleCounts = [];
for (const normalize of [false, true]) {
    scanned.clear();
    cycles.clear();
    for (const f of graph.keys()) visit(f, [], normalize);
    cycleCounts.push([...cycles]);
}
const v2Files = tracked.filter(file => file.startsWith('v2/'));
const counterpart = v2Files.filter(file => tracked.includes(file.slice(3)));
const same = counterpart.filter(file => fs.readFileSync(file).equals(fs.readFileSync(file.slice(3))));
if (!checking) console.log(JSON.stringify({
    tracked: tracked.length, v2: v2Files.length, counterpart: counterpart.length, identical: same.length,
    v2Only: v2Files.filter(file => !counterpart.includes(file)),
    scripts: scripts.length, classics: [...classics], errors, resources: resources.size, missing: [...missing],
    importsWithVariants: [...mixedVersions.values()].filter(set => set.size > 1).map(set => [...set]),
    cycleCounts, external: [...external]
}, null, 2));

if (checking) {
    // Leaflet's default images are absent in the existing vendored copies.
    // QuickEvo's map controls and markers use their own rendering.
    const expectedMissing = new Set(
        ['vendor/leaflet/leaflet.css', 'v2/vendor/leaflet/leaflet.css'].flatMap(file =>
            ['layers.png', 'layers-2x.png', 'marker-icon.png'].map(image => file + ' -> images/' + image))
    );
    for (const reference of missing) {
        if (expectedMissing.has(reference)) console.warn('Known Leaflet reference:', reference);
        else errors.push('Missing resource: ' + reference);
    }
    for (const cycle of cycleCounts[1]) errors.push('Circular import: ' + cycle);

    const linkedModules = new Map();
    function localModule(identifier) {
        if (linkedModules.has(identifier)) return linkedModules.get(identifier);
        const file = identifier.split('?')[0];
        const isVendoredModule = /^(?:v2\/)?vendor\/leaflet\/leaflet\.js$/.test(file) && tracked.includes(file);
        const source = moduleSources.get(file) ?? (isVendoredModule ? read(file) : undefined);
        if (source === undefined) throw new Error('Cannot link module ' + identifier);
        const module = new vm.SourceTextModule(source, { identifier });
        linkedModules.set(identifier, module);
        return module;
    }

    async function linkModule(specifier, parent) {
        if (specifier.startsWith('.') || specifier.startsWith('/')) {
            const url = new URL(specifier, 'https://baseline.invalid/QuickEvo/' + parent.identifier);
            if (!url.pathname.startsWith('/QuickEvo/')) throw new Error('Import escapes the Pages path: ' + specifier);
            return localModule(decodeURIComponent(url.pathname.slice('/QuickEvo/'.length)) + url.search);
        }
        if (linkedModules.has(specifier)) return linkedModules.get(specifier);
        const name = specifier === 'https://esm.sh/xlsx@0.18.5' ? 'xlsx' : specifier;
        if (!name.startsWith('node:') && name !== 'xlsx' && name !== '@playwright/test'
                && !/^fake-indexeddb(?:\/auto)?$/.test(name)) {
            throw new Error('Unrecognized external import: ' + specifier);
        }
        const exports = Object.keys(await import(name));
        const module = new vm.SyntheticModule(exports, () => {}, { identifier: specifier });
        linkedModules.set(specifier, module);
        return module;
    }

    for (const identifier of moduleSources.keys()) {
        try {
            const module = localModule(identifier);
            if (module.status === 'unlinked') await module.link(linkModule);
        } catch (error) {
            errors.push(identifier + ': ' + error.message);
        }
    }

    for (const error of errors) console.error(error);
    if (errors.length) process.exitCode = 1;
    else console.log('Syntax, relative resources and static imports verified.');
}
