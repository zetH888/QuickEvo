/**
 * @module search-engine
 *
 * @description
 * Moduł odpowiedzialny za wyszukiwanie, dopasowanie oraz grupowanie wyników.
 * Zawiera wyłącznie logikę przetwarzania danych (bez bezpośredniego dostępu do DOM),
 * dzięki czemu może być testowany i wykorzystywany przez różne kontrolery UI.
 *
 * @zaleznosci
 * - utils.js — normalizacja tekstu.
 *
 * @publicznyInterfejs
 * - executeSearch — wykonuje wyszukiwanie z cache i grupowaniem.
 * - matchItem — logika dopasowania pojedynczego rekordu.
 * - groupSearchResults — grupowanie wyników po nazwie pliku.
 * - compileKeyLabTokenSets / rowMatchesKeyLab — reguły wykrywania wierszy „laboratorium”.
 */
 
import { compileKeyLabTokenSets, getLabLabel, KEY_LAB_TOKEN_SETS } from './lab-rules.js';
import { fuzzyNormalizeText, normalizeText } from './utils.js';
import { extractRouteCodeFromFileName } from './data-store.js';
import { TOWNS, visitPlace } from './formatters/visit-address.js';

export { compileKeyLabTokenSets, getLabLabel, KEY_LAB_TOKEN_SETS, rowMatchesKeyLab } from './lab-rules.js';
 
export function addressKey(text) {
    return fuzzyNormalizeText(text).replace(/\s*,\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Sprawdza, czy element danych pasuje do zapytania.
 *
 * @param {any} item
 * @param {string} lowerQuery
 * @param {string} fuzzyQuery
 * @returns {boolean}
 */
export function matchItem(item, lowerQuery, fuzzyQuery, addressQuery = addressKey(fuzzyQuery)) {
    const matches = Boolean(item?.searchable?.includes(lowerQuery) || item?.searchableFuzzy?.includes(fuzzyQuery));
    if (addressQuery && item?.addressKey?.includes(addressQuery)) return true;
    if (!matches) return false;
 
    const fileName = String(item?.fileName ?? '');
    if (normalizeText(fileName).includes(lowerQuery) || fuzzyNormalizeText(fileName).includes(fuzzyQuery)) return true;
 
    if (item?.isComplete) {
        const h = item?.headerMap;
        if (!h) return true;
        return Array.isArray(item?.cells) && item.cells.some((cell, idx) => {
            if (idx === h.NR_POL || idx === h.UWAGI) return false;
            const cellText = String(cell ?? '');
            return normalizeText(cellText).includes(lowerQuery) || fuzzyNormalizeText(cellText).includes(fuzzyQuery);
        });
    }
    return true;
}
 
/**
 * Grupuje wyniki wyszukiwania według nazw plików.
 *
 * @param {Array<any>} filtered
 * @param {{ getRouteCategoriesFromFileName: (fileName: string) => any }} deps
 * @returns {Array<{ fileName: string, isComplete: boolean, items: Array<any>, categories: any }>}
 */
export function groupSearchResults(filtered, deps) {
    const list = Array.isArray(filtered) ? filtered : [];
    const getCategories = typeof deps?.getRouteCategoriesFromFileName === 'function'
        ? deps.getRouteCategoriesFromFileName
        : () => [];
    const groups = new Map();
    for (const item of list) {
        const fileName = String(item?.fileName ?? '');
        if (!groups.has(fileName)) {
            groups.set(fileName, {
                fileName,
                isComplete: Boolean(item?.isComplete),
                items: [],
                categories: getCategories(fileName)
            });
        }
        groups.get(fileName).items.push(item);
    }
    return Array.from(groups.values());
}
 
/**
 * Aktualizuje cache wyników wyszukiwania.
 *
 * @param {{ set: (key: string, value: any) => void }} searchCache
 * @param {string} query
 * @param {any} results
 */
export function updateSearchCache(searchCache, query, results) {
    searchCache?.set?.(query, results);
}
 
/**
 * Realizuje niskopoziomowe wyszukiwanie w danych z wykorzystaniem cache LRU.
 *
 * @param {{
 *   query: string,
 *   allData: Array<any>,
 *   searchCache: { has: (key: string) => boolean, get: (key: string) => any, set: (key: string, value: any) => void },
 *   getRouteCategoriesFromFileName: (fileName: string) => any
 * }} args
 * @returns {Promise<any>}
 */
export async function executeSearch(args) {
    const query = String(args?.query ?? '').trim();
    const allData = Array.isArray(args?.allData) ? args.allData : [];
    const searchCache = args?.searchCache;
    const getRouteCategoriesFromFileName = args?.getRouteCategoriesFromFileName;
    const getCategories = typeof getRouteCategoriesFromFileName === 'function' ? getRouteCategoriesFromFileName : () => [];
 
    if (searchCache?.has?.(query)) return searchCache.get(query);
    const routes = buildRouteIndex(allData, args?.getRouteName);
    // A hit only in the route name or code is a compact card: no stops are listed.
    const routeGroup = (route, rank) => ({
        fileName: route.fileName, isComplete: Boolean(route.rows[0]?.isComplete), items: [],
        categories: getCategories(route.fileName), rank, routeOnly: true, stops: route.rows.filter(isVisitRow).length || route.rows.length
    });

    // A route number or code lists the routes: exact code first, then codes that start with it.
    const codeHits = matchRouteCode(routes, parseRouteQuery(query));
    if (codeHits.length > 0 || query.length < 3) {
        const grouped = codeHits.map(({ route, rank }) => routeGroup(route, rank));
        updateSearchCache(searchCache, query, grouped);
        return grouped;
    }

    // Each word must occur somewhere in the row: address, facility and notes together, in any order.
    // A word of five or more letters found nowhere in the data may match with one typo, ranked below exact hits.
    const terms = queryTerms(cleanQuery(query));
    const nameTerms = terms.filter(term => term !== 'trasa');
    // „Wilcza 45”: a number next to a word is a building number, so it is checked apart from the hour of the pickup.
    const numbers = terms.filter(term => houseNumberTerm.test(term));
    const words = numbers.length < terms.length ? terms.filter(term => !numbers.includes(term)) : terms;
    const inside = words.some(word => insideWord.test(word));
    // Notes and instructions are no places, so they are neither matched nor offered as a correction.
    const visitRows = allData.filter(isVisitRow);
    const rowText = visitRows.map(rowSearchText);
    const matcher = createTermMatcher(words, [...rowText, ...routes.map(route => route.text)]);
    const levels = new Map();
    let filtered = visitRows.filter((item, idx) => {
        const level = matcher.match(rowText[idx]);
        if (level) levels.set(item, level);
        return level > 0;
    });
    let suggestion = matcher.suggest([...rowText, ...routes.map(route => route.text)]);
    let missing = null;
    if (words !== terms) {
        const withNumbers = pattern => filtered.filter(item => numbers.every(number => pattern(number).test(placeSearchText(item, inside))));
        const exact = withNumbers(exactNumber);
        if (!exact.length && filtered.length) missing = suggestion || queryWithoutNumbers(query);
        // The corrected words go back to their places between the numbers.
        const corrected = matcher.suggest(exact.map(rowSearchText)).split(' ').filter(Boolean);
        suggestion = corrected.length ? terms.map(term => numbers.includes(term) ? term : corrected.shift()).join(' ') : '';
        // No such building: offer only the numbers that may still be typed, „Wilcza 4” to „Wilcza 45”, and say so.
        filtered = exact.length ? exact : withNumbers(startOfNumber);
    }
    const grouped = groupSearchResults(filtered, { getRouteCategoriesFromFileName });
    for (const group of grouped) group.rank = group.items.some(item => levels.get(item) === 1) ? 2 : 3;
    // The route name, its variant and the file name are searchable too.
    if (nameTerms.join(' ').length >= 3) {
        const nameMatcher = createTermMatcher(nameTerms, [...rowText, ...routes.map(route => route.text)]);
        const found = new Set(grouped.map(group => group.fileName));
        for (const route of routes) {
            const level = found.has(route.fileName) ? 0 : nameMatcher.match(route.text);
            if (level) grouped.push(routeGroup(route, level === 1 ? 2 : 3));
        }
    }
    // Only fuzzy hits, or none: offer the corrected query.
    if (suggestion && !grouped.some(group => group.rank < 3)) grouped.suggestion = suggestion;
    // „38 medicover” is a route, not a building that is missing.
    if (missing && !grouped.some(group => group.routeOnly)) grouped.missing = missing;
    updateSearchCache(searchCache, query, grouped);
    return grouped;
}

// Zapytania o trasę, indeks nazw tras, słowa i literówki.

/** Klucz porównania kodu trasy: „S - 1”, „s-1” i „S1” dają „s1”, „Ł1” daje „l1”. */
export function routeCodeKey(value) {
    return fuzzyNormalizeText(value).replace(/[\s\-–—_.]+/g, '');
}

const routeCodePattern = /^(?:trasa\s*)?(?:[a-z]\s*[-–—]?\s*\d{1,3}|\d{1,3})$/;
const routeLetterPattern = /^trasa\s+[a-z]$/;

/**
 * Zwraca klucz kodu trasy, gdy zapytanie wygląda na numer lub kod trasy, w przeciwnym razie ''.
 *
 * @param {unknown} query
 * @returns {string}
 */
export function parseRouteQuery(query) {
    const q = fuzzyNormalizeText(query).replace(/\s+/g, ' ').trim();
    if (!routeCodePattern.test(q) && !routeLetterPattern.test(q)) return '';
    return routeCodeKey(q.replace(/^trasa\s*/, ''));
}

/** Zapytanie o kod trasy omija limit 3 znaków. */
export function isSearchQuery(query) {
    const q = String(query ?? '').trim();
    return q.length >= 3 || Boolean(parseRouteQuery(q));
}

/**
 * Kod trasy z nazwy pliku. Bez słowa „Trasa” przyjmuje kod na początku nazwy, np. „S-2 sobota.xlsx”.
 *
 * @param {string} name
 * @returns {string}
 */
export function routeCodeFromName(name) {
    const code = extractRouteCodeFromFileName(name);
    if (code) return code;
    const lead = String(name ?? '').trim().match(/^([A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż]\s*[-–]?\s*\d{1,3}|\d{1,3})(?![\p{L}\p{N}])/u);
    return lead ? lead[1].replace(/\s*[-–]\s*/g, '-').toUpperCase() : '';
}

/**
 * Tekst nazwy trasy do wyszukiwania słowami: nazwa pliku bez rozszerzenia i bez słowa „trasa”.
 *
 * @param {string} name
 */
export function routeNameText(name) {
    return fuzzyNormalizeText(String(name ?? '').replace(/\.(xlsx?|csv)$/i, ''))
        .replace(/\btrasa\b/g, ' ').replace(/[()[\]{}_,;]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Indeks tras z wczytanych wierszy: jedna pozycja na plik.
 *
 * @param {Array<any>} allData
 * @param {(fileName: string) => string} getRouteName
 * @returns {Array<{ fileName: string, name: string, code: string, codeKey: string, text: string, rows: Array<any> }>}
 */
export function buildRouteIndex(allData, getRouteName) {
    const byFile = new Map();
    for (const item of Array.isArray(allData) ? allData : []) {
        const fileName = String(item?.fileName ?? '');
        if (!fileName) continue;
        let route = byFile.get(fileName);
        if (!route) {
            const name = String((typeof getRouteName === 'function' ? getRouteName(fileName) : '') || fileName);
            const code = routeCodeFromName(name);
            route = { fileName, name, code, codeKey: routeCodeKey(code), text: routeNameText(name), rows: [] };
            byFile.set(fileName, route);
        }
        route.rows.push(item);
    }
    return Array.from(byFile.values());
}

/**
 * Trasy pasujące do kodu: najpierw dokładne (rank 0), potem zaczynające się od kodu (rank 1).
 *
 * @param {ReturnType<typeof buildRouteIndex>} routes
 * @param {string} codeKey
 */
export function matchRouteCode(routes, codeKey) {
    const hits = [];
    if (!codeKey) return hits;
    for (const route of routes) {
        if (!route.codeKey) continue;
        if (route.codeKey === codeKey) hits.push({ route, rank: 0 });
        else if (route.codeKey.startsWith(codeKey)) hits.push({ route, rank: 1 });
    }
    return hits;
}

/**
 * Słowa zapytania po normalizacji (bez polskich znaków, małe litery).
 * Dwukropek, kropka i myślnik wewnątrz słowa zostają („10:40”, „s-1”), interpunkcja na brzegach znika.
 *
 * @param {unknown} query
 * @returns {string[]}
 */
export function queryTerms(query) {
    const terms = [];
    for (const raw of splitLettersAndDigits(fuzzyNormalizeText(query)).split(/[\s,;/\\()[\]{}"'„”]+/)) {
        const term = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
        if (term && !terms.includes(term)) terms.push(term);
    }
    return terms;
}

const houseNumberTerm = /^\d{1,4}\p{L}?$/u;
// Words before a number inside a building: „piętro 2” is no building number unless the query asks for it.
const insideWord = /^(?:pietro|pok|pokoj|gab|gabinet|sala|lok|lokal|klatka|wejscie|budynek|bud)$/;
const insideNumber = /(?<!\p{L})(?:pietro|pok|pokoj|gab|gabinet|sala|lok|lokal|klatka|wejscie|m)\.?\s*(?:nr\.?\s*)?\d+\p{L}?(?!\p{L})|(?<=\d\p{L}?[\s,]+)\d+\s*pietro/gu;
const joinHouseLetter = text => text.replace(/(\d)\s+([a-h])(?![\p{L}\d.])/giu, '$1$2');
const exactNumber = number => new RegExp('(?<![\\p{L}\\d])' + number + '(?![\\p{L}\\d])', 'u');
const startOfNumber = number => new RegExp('(?<![\\p{L}\\d])' + number, 'u');

/**
 * Zapytanie bez słów, których arkusz może nie mieć: „ul.”, „aleja”, kod pocztowy i numer lokalu.
 * Znika też przyimek na początku: „na ulicy Cichej 7” → „Cichej 7”.
 * „ul. Krótka 5/12, 00-001 Warszawa” → „Krótka 5, Warszawa”. Gdy nic by nie zostało, zwraca zapytanie bez zmian.
 *
 * @param {unknown} query
 * @returns {string}
 */
export function cleanQuery(query) {
    const source = String(query ?? '').normalize('NFC').trim();
    if (parseRouteQuery(source)) return source;
    const text = joinHouseLetter(source
        .replace(/(?<![\p{L}\d])(?:ulic[ayeęą]|ul|alejach|alej[aeęą]|alei|al|placu?|pl|osiedl[eua]|os)(?:\.\s*|\s+)(?=[\p{L}\d])/giu, ' ')
        .replace(/^\s*(?:na|przy|do|od|we?|ze?)\s+/iu, '')
        .replace(/(?<![\p{L}\d/-])\d{2}-\d{3}(?![\p{L}\d])/gu, ' ')
        .replace(/(?<=\d\p{L}?)\s*[,/]?\s*(?<!\p{L})(?:lok(?:al)?|mieszkani[ea]|m)\.?\s*(?:nr\.?\s*)?(?:u[\s-]?)?\d+\p{L}?(?![\p{L}\d])/giu, '')
        .replace(/(?<=\d\p{L}?)\s*\/\s*(?:u[\s-]?)?\d+\p{L}?(?![\p{L}\d])/giu, ''))
        .replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/g, '');
    return (text.match(/\p{L}/gu) || []).length >= 3 ? text : source;
}

/** „Wilcza 45” → „Wilcza”, w pisowni z zapytania. */
function queryWithoutNumbers(query) {
    return cleanQuery(query).split(/[\s,]+/).filter(word => !houseNumberTerm.test(fuzzyNormalizeText(word))).join(' ');
}

/** „jerozolimskie96” → „jerozolimskie 96”. Krótkie kody jak „ł1” lub „s1” zostają bez zmian. */
export function splitLettersAndDigits(text) {
    return String(text ?? '').replace(/(\p{L}{3,})(?=\p{N})/gu, '$1 ');
}

/** Wiersz jest wizytą, a nie notatką lub instrukcją z arkusza. */
export function isVisitRow(item) {
    return !Array.isArray(item?.cells) || Boolean(visitPlace(item));
}

const rowTexts = new WeakMap();

/**
 * Tekst wiersza do wyszukiwania słowami: dzień, godzina, adres i placówka bez notatek oraz adres do mapy.
 * Uwagi i półka nie są przeszukiwane: trafienie w samej notatce pokazywałoby niezwiązany punkt.
 * Wynik jest zapamiętany dla obiektu wiersza.
 *
 * @param {any} item
 * @returns {string}
 */
export function rowSearchText(item) {
    if (!item || typeof item !== 'object') return '';
    const cached = rowTexts.get(item);
    if (cached !== undefined) return cached;
    const place = visitPlace(item);
    const lab = place ? getLabLabel(place.facility) : '';
    // A laboratory card shows only its label, so a remark in brackets must not lead to it.
    const facility = lab ? lab + ' ' + place.facility.split('\n')[0].replace(/\([^)]*\)/g, ' ') : place?.facility;
    const cells = Array.isArray(item.cells) ? [item.cells[item.headerMap?.DZIEN], place?.time, place?.address, facility] : [item.displayText];
    const text = splitLettersAndDigits(fuzzyNormalizeText([...cells, item.visit?.address].map(value => value ?? '').join(' '))).replace(/\s+/g, ' ');
    rowTexts.set(item, text);
    return text;
}

const placeRowTexts = new WeakMap();

/** Adres i nazwa placówki bez dnia i godziny, do szukania numeru budynku. `inside` zostawia numery pięter i gabinetów. */
function placeSearchText(item, inside) {
    let texts = placeRowTexts.get(item);
    if (!texts) {
        const place = visitPlace(item);
        const source = Array.isArray(item.cells) ? [place?.address, place?.facility, item.visit?.address] : [item.displayText];
        const whole = joinHouseLetter(splitLettersAndDigits(fuzzyNormalizeText(source.map(value => value ?? '').join(' , '))));
        placeRowTexts.set(item, texts = { whole, building: whole.replace(insideNumber, ' ') });
    }
    return inside ? texts.whole : texts.building;
}

/** Odległość Levenshteina co najwyżej 1. */
export function withinOneEdit(a, b) {
    if (a === b) return true;
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 1) return false;
    let i = 0;
    while (i < la && i < lb && a[i] === b[i]) i++;
    if (la === lb) return a.slice(i + 1) === b.slice(i + 1);
    return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

const wordPattern = /[\p{L}\p{N}]+(?:[-:.][\p{L}\p{N}]+)*/gu;
const letterCount = term => (term.match(/\p{L}/gu) || []).length;

// Titles in street names: the abbreviation, then the full forms without Polish letters.
const titles = [
    ['gen', 'general', 'generala'], ['sw', 'swiety', 'swieta', 'swietego', 'swietej', 'swietych'], ['bl', 'blogoslawiony', 'blogoslawiona', 'blogoslawionego', 'blogoslawionej'],
    ['ks', 'ksiadz', 'ksiedza'], ['bp', 'biskup', 'biskupa'], ['abp', 'arcybiskup', 'arcybiskupa'], ['kard', 'kardynal', 'kardynala'],
    ['marsz', 'marszalek', 'marszalka'], ['plk', 'pulkownik', 'pulkownika'], ['pplk', 'podpulkownik', 'podpulkownika'], ['mjr', 'major', 'majora'],
    ['kpt', 'kapitan', 'kapitana'], ['rtm', 'rotmistrz', 'rotmistrza'], ['por', 'porucznik', 'porucznika'],
    ['dr', 'doktor', 'doktora'], ['prof', 'profesor', 'profesora'], ['inz', 'inzynier', 'inzyniera']
];

/**
 * Inne zapisy słowa z zapytania, które mogą stać w arkuszu: „rozanej” → „rozana”, „jerozolimskich” → „jerozolimskie”,
 * „generala” → „gen”. Końcówka „-ego” zostaje bez zmian, bo to zwykle nazwisko patrona, a „Wolskiego” to nie „Wolska”.
 *
 * @param {string} term słowo bez polskich znaków, małymi literami
 * @returns {string[]}
 */
export function termForms(term) {
    const title = titles.find(forms => forms.includes(term));
    if (title) return title.filter(form => form !== term);
    if (term === 'swiecie') return ['swiat'];
    if (term.length < 5) return [];
    if (term.endsWith('ej')) return [term.slice(0, -2).replace(/(?<=[kg])i$/, '') + 'a'];
    const plural = term.match(/^(\p{L}+)([iy])(?:ch|mi?)$/u);
    if (plural) return plural[2] === 'i' ? [plural[1] + 'ie', plural[1] + 'i'] : [plural[1] + 'e', plural[1] + 'y'];
    // „na Krakowskim Przedmieściu”, „na Podwalu”
    return term.endsWith('u') ? [term.slice(0, -1) + 'e'] : [];
}

/**
 * Sprawdza słowo zapytania w tekście: podciąg albo inna forma jako całe słowo.
 * Całe słowo, bo „Nowej 5” to „Nowa 5”, a nie „Klonowa 5”.
 *
 * @param {string} term
 * @returns {(text: string) => boolean}
 */
export function termTest(term) {
    const forms = termForms(term);
    if (!forms.length) return text => text.includes(term);
    const other = new RegExp('(?<![\\p{L}\\d])(?:' + forms.join('|') + ')(?![\\p{L}\\d])', 'u');
    return text => text.includes(term) || other.test(text);
}

/**
 * Dopasowanie słów: dokładne (podciąg lub inna forma słowa) albo rozmyte dla słowa od 5 liter, którego nie ma nigdzie w danych.
 * Rozmyte dopuszcza jedną literówkę względem słowa w danych lub jego początku.
 *
 * @param {string[]} terms
 * @param {string[]} texts wszystkie przeszukiwane teksty (wiersze i nazwy tras)
 * @returns {{ match: (text: string) => 0|1|2, suggest: (rows: string[]) => string }} 0 brak, 1 dokładne, 2 rozmyte; suggest: poprawione zapytanie z podanych wierszy
 */
export function createTermMatcher(terms, texts) {
    const fuzzy = new Map();
    const tests = new Map(terms.map(term => [term, termTest(term)]));
    for (const term of terms) {
        if (letterCount(term) < 5 || texts.some(tests.get(term))) continue;
        fuzzy.set(term, new Map());
    }
    if (fuzzy.size > 0) {
        const seen = new Map();
        for (const text of texts) {
            for (const [word] of text.matchAll(wordPattern)) seen.set(word, (seen.get(word) || 0) + 1);
        }
        for (const [term, close] of fuzzy) {
            for (const [word, count] of seen) {
                if (word.length < term.length - 1) continue;
                // A whole word with one typo, or the start of a longer word that is still being typed.
                const hit = withinOneEdit(term, word) ? word
                    : [term.length - 1, term.length, term.length + 1].map(n => word.slice(0, n)).find(start => start.length < word.length && withinOneEdit(term, start));
                if (hit) close.set(hit, (close.get(hit) || 0) + count);
            }
            if (close.size === 0) fuzzy.delete(term);
        }
    }
    const exact = terms.filter(term => !fuzzy.has(term)).map(term => tests.get(term));
    const alternatives = [...fuzzy.values()].map(close => [...close.keys()]);
    function match(text) {
        if (!exact.every(test => test(text))) return 0;
        if (alternatives.length === 0) return terms.length > 0 ? 1 : 0;
        return alternatives.every(words => words.some(word => text.includes(word))) ? 2 : 0;
    }
    // Whole words from a row which has all of them: „jerozolimska 12” gives „jerozolimskie 12”, not a cut „jerozolimsk 12”.
    function suggest(rows) {
        const offers = new Map();
        for (const text of fuzzy.size > 0 ? rows : []) {
            if (match(text) !== 2) continue;
            const words = [...text.matchAll(wordPattern)].map(([word]) => word);
            const offer = terms.map(term => !fuzzy.has(term) ? term
                : words.find(word => fuzzy.get(term).has(word)) ?? words.find(word => [...fuzzy.get(term).keys()].some(start => word.startsWith(start)))).join(' ');
            offers.set(offer, (offers.get(offer) || 0) + 1);
        }
        return [...offers].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? '';
    }
    return { match, suggest };
}

/**
 * Kierowcy pasujący do zapytania. Każde słowo musi zaczynać imię lub nazwisko; literówka liczy się tylko,
 * gdy nikt nie pasuje dokładnie. `surname` = zapytanie zawiera całe nazwisko („Nazwisko Imię”).
 *
 * @param {string} query
 * @param {string[]} names
 * @returns {Array<{ name: string, surname: boolean, fuzzy: boolean }>}
 */
export function findDrivers(query, names, { fuzzy = true } = {}) {
    const terms = queryTerms(query);
    if (parseRouteQuery(query) || !terms.some(term => term.length >= 3)) return [];
    const people = names.map(name => ({ name, words: queryTerms(name) }));
    const found = people.filter(({ words }) => terms.every(term => words.some(word => word.startsWith(term))));
    const matcher = found.length || !fuzzy ? null : createTermMatcher(terms, people.map(({ words }) => words.join(' ')));
    const close = matcher ? people.filter(({ words }) => matcher.match(words.join(' ')) === 2) : found;
    return close.map(({ name, words }) => ({ name, surname: terms.includes(words[0]), fuzzy: Boolean(matcher) }));
}

// Jeden budynek mimo różnych zapisów adresu. Czyste funkcje, bez DOM.

const townNames = new Map(TOWNS.map(name => [addressWords(name).join(' '), name]));
const districts = new Set(('bemowo bialoleka bielany mokotow ochota poludnie polnoc praga rembertow srodmiescie targowek ursus ursynow wawer ' +
    'wesola wilanow wlochy wola zoliborz').split(' '));
// Words that name a facility or a place inside a building, never a street.
const facilityWords = new Set(('punkt punktu pobran pobrania pp cmp cm lab laboratorium lm synevo medicover przychodnia szpital centrum medyczne ' +
    'poradnia klinika gabinet gab apteka placowka filia oddzial recepcja rejestracja pietro pokoj pok sala budynek bud blok klatka brama ' +
    'poziom pawilon wejscie winda lok lokal tel telefon kod trasa nr numer dzielnica galeria').split(' '));
const streetMarker = /(?:^|[\s.,(–—-])(ulica|ul|aleje|aleja|alei|al|plac|pl|osiedle|os|rondo)(?:\.\s*|\s+)(?=[\p{L}\d])/giu;
// „/U2”, „lok. 5”, „/ lok. U2”, „m. 3”: the unit inside a building.
const unitPattern = /\s*(?:[/,]\s*)?(?:(?<!\p{L})(?:lok(?:al)?|m)(?:\.\s*|\s+)(?:nr\.?\s*)?(?:U[\s-]?)?\d+\p{L}?|(?:\/\s*|\s)U[\s-]?\d+)(?![\p{L}\d])/giu;
const houseNumber = /(?<![\p{L}\d.:+])(\d{1,4}(?:(?:[a-z]|\s[a-h])(?![\p{L}\d.]))?(?:\s?[/-]\s?\d{1,4}(?:[a-z](?![\p{L}\d]))?)?)(?![\p{L}\d:]|\.\d)/giu;
// The first half of a double-barrelled street name („Boya-Żeleńskiego”), not a facility before a dash („Punkt-Polna 7”).
const joinedName = /(?:^|\s)(?:bora|boya|grota|rydza|kaden|\p{L}+(?:ego|iej))$/u;

function addressWords(text) {
    return fuzzyNormalizeText(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

const isFacilityWord = word => facilityWords.has(addressWords(word)[0]);

/** Miasto na początku lub końcu tekstu i pozostała część. */
function takeTown(text) {
    const words = text.trim().split(/\s+/).filter(Boolean);
    for (let size = Math.min(3, words.length); size > 0; size--) {
        const start = townNames.get(addressWords(words.slice(0, size).join(' ')).join(' '));
        if (start) return { town: start, rest: words.slice(size).join(' ') };
        const end = townNames.get(addressWords(words.slice(-size).join(' ')).join(' '));
        if (end) return { town: end, rest: words.slice(0, -size).join(' ') };
    }
    return { town: '', rest: words.join(' ') };
}

/** Dzieli wiersz na części: przecinek, średnik, nawias, myślnik między nazwą a adresem. */
function addressSegments(text) {
    const parts = [];
    for (const part of text.replace(/[–—]/g, '-').split(/[,;()\n]+|\s-\s*|\s*-\s|(?<=\d\p{L}?)-(?=\p{L})/u)) {
        const pieces = part.split('-');
        let current = pieces[0];
        for (const piece of pieces.slice(1)) {
            const split = /\p{L}$/u.test(current) && /^\p{L}/u.test(piece) && !joinedName.test(fuzzyNormalizeText(current)) &&
                !townNames.has(addressWords(current + ' ' + piece).join(' '));
            if (split) { parts.push(current); current = piece; } else current += '-' + piece;
        }
        parts.push(current);
    }
    return parts.map(part => part.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/** Ulica i numer w jednej części tekstu, z tym, co stoi przed adresem i za nim. */
function streetInSegment(segment) {
    let before = '', text = segment, type = '', town = '';
    const marker = [...segment.matchAll(streetMarker)].at(-1);
    if (marker) {
        const at = marker.index + marker[0].indexOf(marker[1]);
        ({ town, rest: before } = takeTown(segment.slice(0, at).replace(/[\s.,-]+$/, '')));
        text = segment.slice(marker.index + marker[0].length);
        type = marker[1].toLowerCase();
    }
    if (!marker) {
        // Drop the facility, the district and the town in front: „CMP Wola Prosta 5” → „Prosta 5”.
        const words = text.split(' ');
        let skip = 0;
        while (skip < words.length - 2 && !/^\d/.test(words[skip + 1])) {
            const size = [3, 2, 1].find(n => skip + n < words.length - 1 && townNames.has(addressWords(words.slice(skip, skip + n).join(' ')).join(' ')));
            if (size) town = townNames.get(addressWords(words.slice(skip, skip + size).join(' ')).join(' '));
            else if (!isFacilityWord(words[skip]) && !districts.has(addressWords(words[skip])[0])) break;
            skip += size || 1;
        }
        before = words.slice(0, skip).join(' ');
        text = words.slice(skip).join(' ');
    }
    for (const match of text.matchAll(houseNumber)) {
        const street = text.slice(0, match.index).trim();
        const words = addressWords(street);
        // „3 Maja 2”: the first number belongs to the street name.
        if (!words.some(word => /^\p{L}{2}/u.test(word))) continue;
        if (words.length > 5 || isFacilityWord(words[0]) || isFacilityWord(words.at(-1))) return null;
        const number = match[1].toLowerCase().replace(/\s+/g, '');
        const after = takeTown(text.slice(match.index + match[0].length));
        return { street, number, type, town: after.town || town, before, after: after.rest, marked: Boolean(marker) };
    }
    return null;
}

/**
 * Rozpoznaje ulicę, numer i miasto w tekście, także gdy w tym samym polu stoi nazwa placówki.
 * Bez numeru budynku zwraca pustą listę. Zwykle jest jedna możliwość; więcej jest np. dla „Zdrowie 24, Polna 7”.
 *
 * @param {unknown} text
 * @param {{ column?: boolean }} [opts] column: tekst z kolumny ADRES
 * @returns {Array<{ street: string, number: string, type: string, town: string, words: string[], facility: string, clean: boolean }>}
 */
export function parseVisitAddress(text, { column = false } = {}) {
    const source = String(text ?? '').trim();
    const line = (column ? source : source.split(/\r?\n/)[0]).replace(unitPattern, ' ');
    let town = '', mentioned = '';
    const segments = [];
    for (const part of addressSegments(line)) {
        // „05-200 Wołomin”: a postal code names the town after it, also one outside the list.
        const postal = part.match(/^(\d{2})-(\d{3})\s*(.*)$/);
        const rest = postal ? postal[3] : part;
        if (!postal && !/^[\p{L}\s.-]+$/u.test(part)) { segments.push({ text: part }); continue; }
        const found = takeTown(rest);
        if (found.town && !found.rest) town ||= found.town;
        else if (postal && /^[\p{L}\s-]+$/u.test(rest)) town ||= rest;
        else if (rest) {
            // „Punkt Wyszków, KEN 5”: a town inside the facility name counts when nothing states it more clearly.
            mentioned ||= found.town;
            segments.push({ text: found.town === 'Warszawa' ? found.rest : rest });
        }
    }
    const hits = segments.flatMap((segment, index) => {
        const hit = streetInSegment(segment.text);
        return hit ? [{ ...hit, index }] : [];
    });
    const marked = hits.filter(hit => hit.marked);
    return (marked.length ? marked : hits).map(hit => {
        const names = segments.flatMap(({ text: name }, index) => index === hit.index ? [hit.before, hit.after] : [name])
            .map(withoutPlaces).filter(Boolean);
        const words = addressWords(hit.street);
        if (/^(?:pl|plac)$/.test(hit.type)) words.unshift('plac');
        else if (/^(?:os|osiedle)$/.test(hit.type)) words.unshift('osiedle');
        else if (hit.type === 'rondo') words.unshift('rondo');
        // In the address column a single word before the street is a town, even one that is not on the list.
        const previous = column && segments[hit.index - 1]?.text;
        const unlisted = previous && /^\p{Lu}[\p{L}-]*$/u.test(previous) &&
            !addressWords(previous).some(word => facilityWords.has(word) || districts.has(word)) ? previous : '';
        return {
            street: hit.street, number: hit.number, type: hit.type, words, town: hit.town || town || unlisted || mentioned,
            facility: names.filter(name => name !== unlisted).join(', '),
            // „Przychodnia Zdrowie Polna 7”: nothing separates the name from the street, so the street is a guess.
            clean: column || hit.marked || words.length === 1 || names.some(name => name !== hit.before)
        };
    });
}

/** Nazwa placówki bez dzielnicy i miasta na końcu: „Punkt MOKOTÓW” → „Punkt”. Sama dzielnica znika. */
function withoutPlaces(text) {
    let words = String(text ?? '').replace(/^[\s/.-]+|[\s/-]+$/g, '').split(/\s+/).filter(Boolean);
    while (words.length && districts.has(addressWords(words.at(-1))[0])) words = words.slice(0, -1);
    const name = words.join(' ');
    return /^dzielnica$/i.test(name) ? '' : name;
}

/** Słowo bez podwojonych liter: „zielonna” → „zielona”. */
const singleLetters = word => word.replace(/(\p{L})\1+/gu, '$1');

/** „J” lub „gen” to skrót słowa, które się tak zaczyna. */
const abbreviates = (short, word) => short.length <= 3 && short.length < word.length && !/\d/.test(short) && word.startsWith(short);

/**
 * Drobna literówka w nazwie ulicy: przestawiona albo podwojona litera („Gandhi” i „Ghandi”, „Zielona” i „Zielonna”).
 * Dopisana, brakująca lub zamieniona litera to nie literówka, bo „Zielona” i „Zielna” albo „Wiśniowska” i „Wiśniewska”
 * to różne ulice. Osobna karta przy literówce szkodzi mniej niż droga pod zły adres.
 */
function streetTypo(a, b) {
    if (Math.min(a.length, b.length) < 6 || a[0] !== b[0] || /\d/.test(a + b)) return false;
    if (a.length !== b.length) return singleLetters(a) === singleLetters(b);
    // One letter moved: taking it out of both words leaves the same rest.
    for (let i = 0; i < a.length; i++) {
        const rest = a.slice(0, i) + a.slice(i + 1);
        for (let j = 0; j < b.length; j++) {
            if (a[i] === b[j] && rest === b.slice(0, j) + b.slice(j + 1)) return true;
        }
    }
    return false;
}

/**
 * Ta sama ulica przy tym samym numerze: słowa krótszego zapisu mieszczą się w dłuższym.
 *
 * @param {string[]} a
 * @param {string[]} b
 */
export function sameStreet(a, b) {
    const [short, long] = a.length <= b.length ? [a, b] : [b, a];
    const left = [...long];
    // Whole words first, so an abbreviation cannot take the place of an exact word.
    const rules = [(x, y) => x === y, streetTypo, (x, y) => abbreviates(x, y) || abbreviates(y, x)];
    let open = [...short], whole = 0;
    rules.forEach((rule, step) => {
        open = open.filter(word => {
            const at = left.findIndex(other => rule(word, other));
            if (at < 0) return true;
            left.splice(at, 1);
            if (step < 2) whole++;
            return false;
        });
    });
    return open.length === 0 && whole > 0;
}

const placeTexts = new WeakMap();
const labRules = compileKeyLabTokenSets(KEY_LAB_TOKEN_SETS);

/**
 * Jedyne miejsce, w którym indeks adresów czyta wiersz. Teksty stąd trafiają na kartę, więc muszą być bez notatek.
 *
 * @param {any} item
 * @returns {{ address: string, facility: string }|null} null = wiersz nie jest wizytą
 */
function readVisit(item) {
    return visitPlace(item);
}

/** Odczyt jednego wiersza: etykieta laboratorium albo możliwe adresy i nazwa placówki. Zapamiętany dla obiektu wiersza. */
function readPlace(item) {
    const cached = placeTexts.get(item);
    if (cached) return cached;
    const { address: column, facility } = readVisit(item) ?? { address: '', facility: '' };
    const line = facility.split(/\r?\n/)[0].trim();
    const lab = getLabLabel(facility, labRules);
    let options = lab ? [] : parseVisitAddress(column, { column: true });
    if (options.length) {
        // The address column has no town: the facility may name it („Punkt Wyszków”).
        const hint = line.split(/[,;()]/).map(part => takeTown(part).town).find(Boolean) || '';
        options = options.map(option => ({ ...option, town: option.town || hint, facility: line || option.facility }));
    } else if (!lab) {
        const { town } = takeTown(column);
        options = parseVisitAddress(facility).map(option => ({ ...option, town: option.town || town }));
    }
    const place = { lab, options, column, facility: line };
    placeTexts.set(item, place);
    return place;
}

// Prefer the spelling with the most whole words, then the most frequent one, then the one with Polish letters.
function bestSpelling(spellings) {
    const score = ({ words, clean, count, text }) => [Number(clean), words.filter(word => word.length > 3 || /\d/.test(word)).length,
        count, (text.match(/[ąćęłńóśźż]/giu) || []).length, Number(text !== text.toUpperCase())];
    return [...spellings].sort((a, b) => {
        const sa = score(a), sb = score(b);
        const at = sa.findIndex((value, i) => value !== sb[i]);
        return at < 0 ? a.text.localeCompare(b.text, 'pl') : sb[at] - sa[at];
    })[0];
}

function streetTitle({ text, type }) {
    const name = text === text.toUpperCase() && /\p{L}{4}/u.test(text)
        ? text.toLowerCase().replace(/(^|[\s.-])(\p{L})/gu, (_, gap, letter) => gap + letter.toUpperCase())
            .replace(/(?<=\s)I{1,3}$/i, roman => roman.toUpperCase()) : text;
    const prefix = /^al/.test(type) ? 'Al. ' : /^pl/.test(type) ? 'Pl. ' : /^os/.test(type) ? 'Os. ' : type === 'rondo' ? 'Rondo ' : '';
    return prefix + name.replace(/^\p{L}/u, letter => letter.toUpperCase());
}

/**
 * Wspólny adres dla wierszy ze wszystkich tras. Klucz to miasto, ulica i numer budynku. Bez miasta przyjmuje Warszawę.
 * Krótszy zapis, który pasuje do dwóch różnych ulic, zostaje osobno. Adres bez numeru łączy się tylko z identycznym zapisem.
 *
 * Buduj z wszystkich wczytanych wierszy (allData), a nie z samych wyników: zapis adresu nie zależy wtedy od zapytania.
 *
 * @param {Array<any>} allData
 * @returns {{
 *   get: (item: any) => ({ key: string, label: string, city: string, facility: string, isLab: boolean, exact: boolean } | null),
 *   itemsAt: (key: string) => Array<any>
 * }} get: city jest puste dla Warszawy, exact = rozpoznany numer budynku, null = wiersz bez placówki i adresu
 */
export function buildAddressIndex(allData) {
    const rows = [];
    for (const item of Array.isArray(allData) ? allData : []) {
        if (!item || typeof item !== 'object') continue;
        const place = readPlace(item);
        if (place.lab || place.column || place.facility) rows.push({ item, place });
    }
    const spot = option => fuzzyNormalizeText(option.town || 'Warszawa') + '\n' + option.number;
    // „Zdrowie 24, Polna 7” reads two ways: take the street that another row names on its own.
    const known = new Set(rows.filter(({ place }) => place.options.length === 1).map(({ place: { options: [option] } }) => option.words.join(' ')));
    const buildings = new Map();
    for (const row of rows) {
        const { options } = row.place;
        row.address = options.find(option => known.has(option.words.join(' '))) ?? options[0];
        if (!row.address) continue;
        const { words, clean, street, type } = row.address;
        const building = spot(row.address);
        if (!buildings.has(building)) buildings.set(building, new Map());
        const spellings = buildings.get(building);
        const name = words.join(' ');
        if (!spellings.has(name)) spellings.set(name, { name, words, clean: false, count: 0, texts: new Map() });
        const spelling = spellings.get(name);
        spelling.clean ||= clean;
        spelling.count++;
        const text = street + '\n' + type;
        spelling.texts.set(text, (spelling.texts.get(text) || 0) + 1);
    }
    const streets = new Map();
    for (const [building, spellings] of buildings) {
        // The longest clean spelling names a street; a shorter one joins it only when no other street fits.
        const order = [...spellings.values()].sort((a, b) => Number(b.clean) - Number(a.clean) || b.words.length - a.words.length ||
            b.name.length - a.name.length || b.count - a.count || a.name.localeCompare(b.name));
        const found = [];
        for (const spelling of order) {
            const fits = found.filter(street => sameStreet(street.words, spelling.words));
            const street = fits.length === 1 ? fits[0] : { words: spelling.words, spellings: [] };
            if (fits.length !== 1) found.push(street);
            street.spellings.push(spelling);
        }
        for (const street of found) {
            const best = bestSpelling(street.spellings.flatMap(({ words, clean, count, texts }) => [...texts].map(([source, times]) => {
                const [text, type] = source.split('\n');
                return { words, clean, count: count + times / 1e6, text, type };
            })));
            for (const { name } of street.spellings) streets.set(building + '\n' + name, { key: building + '\n' + street.words.join(' '), title: streetTitle(best) });
        }
    }
    const places = new Map(), items = new Map();
    for (const { item, place, address } of rows) {
        let result;
        if (place.lab) {
            result = { key: 'lab\n' + place.lab, label: place.lab, city: '', facility: '', isLab: true, exact: false };
        } else if (address) {
            const { key, title } = streets.get(spot(address) + '\n' + address.words.join(' '));
            const town = address.town || 'Warszawa';
            // „Przychodnia Zdrowie Polna 7” at „Polna 7”: the words before the street belong to the name.
            const extra = address.clean ? 0 : address.words.length - key.split('\n')[2].split(' ').length;
            const facility = extra > 0 ? [address.facility, ...address.street.split(' ').slice(0, extra)].filter(Boolean).join(' ') : address.facility;
            result = { key, label: title + ' ' + address.number, city: town === 'Warszawa' ? '' : town, facility, isLab: false, exact: true };
        } else {
            const text = [place.column, place.facility].map(value => addressWords(value).join(' ')).join('\n');
            result = { key: 'text\n' + text, label: place.column || place.facility, city: '', facility: place.column ? place.facility : '', isLab: false, exact: false };
        }
        places.set(item, result);
        if (!items.has(result.key)) items.set(result.key, []);
        items.get(result.key).push(item);
    }
    return { get: item => places.get(item) ?? null, itemsAt: key => items.get(key) ?? [] };
}
