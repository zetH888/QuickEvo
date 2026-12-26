import { extractRouteCodeFromFileName } from '../data-store.js';
import { serviceDay } from '../route-days.js';

const weekdays = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'];
const names = [
    /^(nd|niedz|niedziel[aeę])$/, /^(pn|pon|poniedzial(ek|ki))$/, /^(wt|wto|wtore?k[i]?)$/,
    /^(sr|sro|srod[aye])$/, /^(cz|czw|czwart(ek|ki))$/, /^(pt|pia|piat(ek|ki))$/, /^(sb|sob|sobot[ay])$/
];
const fold = s => s.toLowerCase().replaceAll('ł', 'l').normalize('NFD').replace(/\p{M}/gu, '');

function describe(value) {
    const words = fold(value).split(/[^a-z0-9]+/).filter(Boolean);
    const days = names.flatMap((pattern, i) => words.some(w => pattern.test(w)) ? [i] : []);
    const partner = words.includes('cmp') ? 'CMP'
        : words.includes('medicover') ? 'Medicover'
        : words.some(w => /^(lab|laboratoria|laboratorium|laboratoriow)$/.test(w)) ? 'Laboratoria' : '';
    return { days, partner };
}

// Use only names and headings. An intermediate stop does not identify a route.
export function routeVariant(fileName, model, date = new Date()) {
    const code = extractRouteCodeFromFileName(fileName);
    const base = fileName.replace(/\.(xlsx?|csv)$/i, '');
    const tail = base.replace(/\btrasa\s*[\p{L}0-9]+(?:\s*[-–]\s*\d+)?/iu, '')
        .replace(/[()[\]{}_,–—-]+/g, ' ').trim();
    const fromName = describe(tail);
    const fromMeta = describe((model?.metaLines || []).join(' '));
    const days = fromName.days.length ? fromName.days : fromMeta.days;
    const partner = fromName.partner || fromMeta.partner;
    const label = [partner, days.map(i => weekdays[i]).join(', ')].filter(Boolean).join(' · ');
    return {
        code, title: code ? 'Trasa ' + code : base, fileName,
        label: label || tail || base,
        today: days.includes(serviceDay(date))
    };
}

export function groupVariants(items) {
    const groups = new Map();
    for (const item of items) {
        const key = item.label.trim().toLocaleUpperCase('pl');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(item);
    }
    return [...groups.values()];
}

export function groupVisits(items) {
    const groups = new Map();
    const normalize = s => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pl');
    for (const item of items) {
        const { cells = [], headerMap: h = {} } = item;
        const read = key => String(cells[h?.[key]] ?? '').trim();
        const facility = read('NAZWA_PLACOWKI'), address = read('ADRES'), time = read('GODZ');
        const key = facility && address && facility !== '-' && address !== '-'
            ? JSON.stringify([item.fileName, normalize(facility), normalize(address)]) : Symbol();
        if (!groups.has(key)) groups.set(key, { facility, address, visits: [] });
        groups.get(key).visits.push({ item, time });
    }
    return [...groups.values()];
}
