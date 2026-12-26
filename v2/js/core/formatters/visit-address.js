import { getLabLabel } from '../search-engine.js';
import { formatCellValue, fuzzyNormalizeText } from '../utils.js';

// Display only. The original worksheet text remains available in the details.
export function displayVisit(visit) {
    if (visit.address || !visit.facility.includes(',')) return visit;
    const [line, ...extra] = visit.facility.split(/\r?\n/);
    const parts = line.split(',').map(s => s.trim());
    const index = parts.findIndex((part, i) => i > 0 &&
        !/^(?:pi[eę]tro|gab(?:inet)?|lok(?:al)?|wejście|pok(?:ój)?|tel(?:efon)?|recepcja|rejestracja|oddział|budynek|klatka|punkt|sala|brama|poziom|pawilon|odbiór|instrukcja|winda)(?=[\s.:]|$)/iu.test(part) &&
        /^(?:\p{L}|[0-9]+[ -]\p{L}).*\s\d+\p{L}?(?=$|[\s/–—-])/u.test(part));
    if (index < 1 || !parts[0]) return visit;
    const prefix = parts.slice(0, index);
    const [street, ...suffix] = parts[index].split(/\s+[-–—]\s+|(?<=\d)[-–—]\s*(?=\p{L})/u);
    const address = street.replace(/^(ul|al|pl)\.\s*/i, '$1. ');
    const trailing = parts.slice(index + 1);
    let facility = prefix[0];
    const location = prefix.slice(1);
    if (suffix.length && index === 1) {
        location.push(facility);
        facility = suffix.join(' - ');
    } else {
        trailing.unshift(...suffix);
    }
    const notes = [...trailing, ...extra, visit.notes].filter(Boolean).join('\n');
    return { ...visit, facility, address: [...location, address].join(', '), notes };
}

// Never send the full description to geocoding. Keep only a building address.
function building(value) {
    const street = value.trim().replace(/^ul\.\s*/iu, 'ul. ')
        .replace(/\s*(?:\/\s*)?(?:lok\.?\s*U?|\/\s*U)\d+$/iu, '').trim();
    if (/^(?:tel|telefon|lok|gabinet|kod|piętro|pokój|punkt|sala|oddział|wejście|recepcja|CMP|PP|LAB|laboratorium)\b/iu.test(street)) return '';
    return /^[\p{L}][\p{L} ."’'–-]*(?:\s\d{1,2}\s[\p{L} .-]+)?\s\d{1,4}\p{L}?(?:[/-]\d{1,4}\p{L}?)?$/u.test(street) ? street : '';
}

export function inlineAddress(facility) {
    const line = String(facility ?? '').split(/\r?\n/)[0].trim();
    const parts = line.split(',').map(p => p.trim());
    if (parts.length > 1) {
        const second = parts[1].split(/\s+[-–—]\s*/u);
        const street = building(second[0]);
        if (street) {
            const city = (/^(?:Warszawa|Piaseczno|Ząbki|Wołomin)$/iu.test(parts[0]) ||
                (second.length > 1 && /^[A-ZĄĆĘŁŃÓŚŹŻ][\p{L} -]*$/u.test(parts[0]) && !/^(?:CMP|PP|LAB|Punkt|Placówka)\b/iu.test(parts[0]))) ? parts[0]
                : /^CMP\s+Ząbki$/iu.test(parts[0]) ? 'Ząbki' : '';
            return city ? city + ', ' + street : street;
        }
        const third = parts[2] && building(parts[2]);
        return third && /^[\p{L} -]+$/u.test(parts[1]) ? parts[1] + ', ' + third : '';
    }
    const [left, right] = line.split(/\s+[-–—]\s*|(?<=Synevo)-/iu);
    const marked = left.match(/(?:^|\s)(ul\.\s*.+)$/iu);
    if (marked) return building(marked[1]);
    if (right && building(left)) return building(left);
    if (right && /^(?:CMP|PP\s+Synevo)$/iu.test(left)) return building(right);
    if (/^CMP\s+/iu.test(left)) return building(left.replace(/^CMP\s+(?:Wola\s+)?/iu, ''));
    return '';
}

export function supportsMap(model) {
    const h = model?.headerMap;
    if (!model?.rows?.length || !h) return false;
    return h.ADRES != null || (h.NAZWA_PLACOWKI != null &&
        model.rows.some(row => inlineAddress(row.cells[h.NAZWA_PLACOWKI]) || getLabLabel(row.cells[h.NAZWA_PLACOWKI])));
}

// Apply only to an isolated street and house number. Preserve qualified addresses.
export function mapAddress(visit) {
    const address = visit.address || inlineAddress(visit.facility);
    if (!address || !building(address)) return address;
    if (/^(?:Warszawa|Piaseczno|Wołomin|Ząbki|Pruszków|Łomianki|Legionowo|Otwock|Marki|Zielonka|Józefów)\s+/iu.test(address)) return address;
    const hint = visit.facility?.match(/\b(Piaseczno|Wołomin|Ząbki|Pruszków|Łomianki|Legionowo|Otwock|Marki|Zielonka|Józefów)(?=,|$)/iu);
    return (hint?.[1] || 'Warszawa') + ', ' + address;
}

// Restrict fallback to explicit address cells of the currently loaded profile.
export function labAddresses(models, labLabel, normalize) {
    const found = new Map();
    for (const model of models) {
        const h = model?.headerMap;
        if (h?.ADRES == null || h.NAZWA_PLACOWKI == null) continue;
        for (const { cells } of model.rows) {
            const facility = String(cells[h.NAZWA_PLACOWKI] ?? '');
            const address = String(cells[h.ADRES] ?? '').trim();
            if (!/\d/.test(address) || !/lab|szpital|\bLM\b/iu.test(facility)) continue;
            const label = labLabel(facility);
            if (!label) continue;
            const value = mapAddress({ address, facility });
            if (!found.has(label)) found.set(label, value);
            else if (normalize(found.get(label)) !== normalize(value)) found.set(label, '');
        }
    }
    return found;
}

export function visitFields(cells, headers) {
    const read = key => String(cells[headers[key]] ?? '').trim().replace(/^[-–—]$/, '');
    return { address: read('ADRES'), facility: read('NAZWA_PLACOWKI'),
        time: read('GODZ'), notes: read('UWAGI') };
}

// Search and autocomplete share the map's address rules without editing source cells.
export function searchVisit(cells, headers) {
    // Notes in the address or facility cell are neither searched nor suggested.
    const visit = visitPlace({ cells, headerMap: headers });
    if (!visit) return { address: '', facility: '' };
    const address = mapAddress(visit).replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ');
    const facility = displayVisit(visit).facility.split(/\r?\n/)[0].trim();
    return { address, facility };
}

// Notatki i instrukcje w arkuszu. Rozpoznawane po treści, bo arkusz nie oznacza ich w żaden sposób.

const NOTE_START = new RegExp('^(?:' + [
    'uwag[ai]', 'wazne', 'info', 'informacj[aei]', 'instrukcj[aei]', 'legenda', 'prosze', 'prosimy', 'prosba', 'nalezy', 'trzeba',
    'pamietaj(?:cie)?', 'pamietac', 'nie', 'jesli', 'jezeli', 'gdy', 'gdyby', 'kiedy', 'w razie', 'w przypadku', 'przed', 'po odbiorze',
    'klucz(?:e|y|yk)?', 'tel', 'telefon(?:y|u)?',
    'kontakt(?=\\s*(?::|\\d|$)|\\s+(?:z|do|tel)\\b)', 'dzwon(?:ic|cie)?', 'zadzwon(?:ic|cie)?', 'wejscie', 'wjazd', 'dojazd',
    'odbior(?=\\s+(?:od|do|o|po|tylko|przez|w)\\b)', 'odebrac', 'odbierac', 'zabrac', 'zabierz', 'zostaw(?:ic)?', 'zawiezc', 'zawiez',
    'dostarczyc', 'oddac', 'przekazac', 'sprawdz(?:ic)?', 'podpisac', 'pobrac', 'parkowac', 'skrecic', 'wypelnic', 'wpisac',
    'wyjazd', 'powrot', 'przerwa', 'czynn[ey]', 'otwarte', 'zamkniet[ey]', 'wysylka(?=\\s+(?:na|do)\\b)',
    'poniedzialek$', 'wtorek$', 'sroda$', 'czwartek$', 'piatek$', 'sobota$', 'niedziela$', 'adres$', 'godz(?:ina)?\\.?$', '(?:nazwa )?placowk[ai]$'
].join('|') + ')(?![\\p{L}\\p{N}])', 'u');
// Unmistakable instructions. Without a time or an address column they stay notes, also when they mention an address.
const INSTRUCTION = new RegExp('^(?:uwag[ai]\\s*[:!–—-]|(?:' + [
    'prosze', 'prosimy', 'prosba', 'nalezy', 'pamietaj(?:cie)?', 'pamietac', 'dzwon(?:ic|cie)?', 'zadzwon(?:ic|cie)?', 'odebrac', 'zabrac', 'zabierz',
    'zostaw(?:ic)?', 'zawiezc', 'zawiez', 'dostarczyc', 'oddac', 'przekazac', 'sprawdz(?:ic)?', 'parkowac', 'skrecic'
].join('|') + ')(?!\\p{L}))', 'u');
// The same words inside a description that starts with a place: the text before them stays.
const NOTE_INSIDE = new RegExp('(?<![\\p{L}\\p{N}])(?:' + [
    'uwaga', 'prosze', 'prosimy', 'nalezy', 'dzwonic', 'zadzwonic', 'wejscie od', 'wjazd od', 'wysylka (?:na|do)'
].join('|') + ')(?![\\p{L}\\p{N}])', 'u');
// Codes, passwords, keys and contacts. These are cut from every row, also from a real visit.
const SECRET = new RegExp('(?<![\\p{L}\\p{N}])(?:' + [
    'hasl\\p{L}+', 'szyfr\\p{L}*', 'domofon\\p{L}*', 'login\\p{L}*', 'wi-?fi', 'pin(?=\\s*[:#*]|\\s+\\S*\\d)', 'alarm(?=\\s*:|\\s+\\S*\\d|\\s+\\p{Ll})',
    'kod(?:y|em|u|ow)?(?=\\s*[:#*]|\\s+\\S*\\d|\\s+(?:do|dostepu|pin|domofonu|bramy|wejscia|drzwi|to|jest)(?!\\p{L}))',
    'klucz(?:e|a|em|yk)?(?=\\s*:|\\s+(?:do|w|u|na|pod|od|jest|sa)(?!\\p{L}))', 'tel(?=[\\s.:]*\\+?\\d)', 'telefon(?=[\\s.:]*\\+?\\d)'
].join('|') + ')(?![\\p{L}\\p{N}])', 'u');
// „Info Med” or „Info-Med” is a name, „Info: …” is a note.
const NAMED_LIKE_NOTE = /^(?:[Ii]nfo|INFO|[Ii]nformacja|[Ll]egenda)[ -]\p{Lu}/u;
const PHONE_NUMBER = /(?<![\p{L}\p{N}])(?:\+?48[ -]?)?\d{3}[ -]?\d{3}[ -]?\d{3}(?!\p{N})/u;
const BULLET = /^\s*[•●▪►→*!]/u;
const FACILITY_WORD = /(?<!\p{L})(?:punkt|pp|cm|cmp|lab|laborator\p{L}*|przychodni\p{L}*|szpital\p{L}*|centrum|klinik\p{L}*|poradni\p{L}*|gabinet\p{L}*|aptek\p{L}*|medicover|synevo)(?!\p{L})/u;
const TIME_CELL = /^\d{1,2}[:.]\d{2}(?::\d{2})?(?:\s*[ap]m)?(?:\s*[-–—]\s*\d{1,2}[:.]\d{2})?$/i;
const DASH_CELL = /^[-–—]$/;

/** Tekst bez polskich znaków, małymi literami, o tej samej długości co wejście (NFC). */
const foldInPlace = text => Array.from(text, char => {
    const folded = char.toLowerCase().replace('ł', 'l').normalize('NFD').replace(/\p{M}/gu, '');
    return folded.length === char.length ? folded : char;
}).join('');

/** Zdanie: od sześciu słów, głównie małymi literami i bez numeru budynku. */
function isProse(text) {
    const words = text.match(/\p{L}{2,}/gu) || [];
    return words.length >= 6 && !/\p{L}\s+\d/u.test(text) && words.filter(word => /^\p{Ll}/u.test(word)).length >= words.length * 0.6;
}

function firstSecret(folded) {
    const at = [folded.search(SECRET), folded.search(PHONE_NUMBER), folded.search(/\S*@|https?:|www\./)].filter(index => index >= 0);
    return at.length ? Math.min(...at) : -1;
}

function withoutNote(segment, secretsOnly = false) {
    const folded = foldInPlace(segment);
    if (!secretsOnly && NOTE_START.test(folded) && !NAMED_LIKE_NOTE.test(segment)) return '';
    const at = [firstSecret(folded), secretsOnly ? -1 : folded.search(NOTE_INSIDE)].filter(index => index >= 0);
    return at.length ? segment.slice(0, Math.min(...at)).replace(/[\s.:;,/–—-]+$/u, '') : segment;
}

/**
 * Opis miejsca bez notatek: adres i nazwa zostają, instrukcje, kody, hasła, numery telefonów i punktory znikają.
 * Gdy cały tekst jest notatką, wynik jest pusty.
 *
 * @param {unknown} text
 * @param {{ secretsOnly?: boolean }} [options] `secretsOnly` wycina tylko kody, hasła, klucze i kontakty
 * @returns {string}
 */
export function placeText(text, { secretsOnly = false } = {}) {
    const lines = [];
    for (const [index, raw] of String(text ?? '').normalize('NFC').split(/\r?\n/).entries()) {
        if (!secretsOnly && (BULLET.test(raw) || (index > 0 && isProse(raw)))) continue;
        const line = raw.replace(/\(([^()]*)\)/g, (whole, inner) => withoutNote(inner.trim(), secretsOnly) === inner.trim() ? whole : ' ');
        // Even entries are segments, odd entries are the separators before the next segment.
        const parts = line.split(/(\s*[,;]\s*|\s+[-–—]\s+)/);
        let kept = '', dropped = false, secret = false;
        for (let i = 0; i < parts.length; i += 2) {
            const segment = parts[i].trim();
            const clean = withoutNote(segment, secretsOnly);
            // „kod do bramy, 1234”: digits right after a note belong to it, and after a secret so does all but a place.
            const orphan = (dropped && !/\p{L}{2}/u.test(segment)) ||
                (secret && !building(segment) && !inlineAddress(segment) && !FACILITY_WORD.test(foldInPlace(segment)));
            secret ||= firstSecret(foldInPlace(segment)) >= 0;
            dropped = clean !== segment || orphan;
            if (clean && !orphan) kept += (kept ? parts[i - 1] : '') + clean;
        }
        const place = kept.replace(/\s+([,;])/g, '$1').replace(/\s+/g, ' ').trim();
        if (place && !DASH_CELL.test(place)) lines.push(place);
    }
    return lines.join('\n');
}

/** Wizyty wiersza bez rozpoznanych kolumn: godzina w osobnej komórce albo na początku opisu. */
function rawVisitPlace(cells) {
    const values = cells.map(cell => String(formatCellValue(cell) ?? '').trim()).filter(Boolean);
    let time = '', dash = false;
    const texts = [], sources = [];
    for (const value of values) {
        const inline = value.match(/^(\d{1,2}[:.]\d{2})(?:\s*•\s*|\s+)([\s\S]*\p{L}{2}[\s\S]*)$/u);
        if (TIME_CELL.test(value)) time ||= value;
        else if (DASH_CELL.test(value)) dash = true;
        else if (/\p{L}{2}/u.test(value)) {
            if (inline) time ||= inline[1];
            const source = inline ? inline[2] : value;
            const text = placeText(source);
            sources.push(source);
            if (text) texts.push(text);
        }
    }
    // A row with a time is never hidden: only its codes and contacts are.
    if (time && !texts.length) texts.push(...sources.map(source => placeText(source, { secretsOnly: true })).filter(Boolean));
    const facility = texts.join(', ');
    // Without a time only an address or a facility name tells a point on call from a note.
    const named = texts.some(text => !isProse(text) && ((dash && FACILITY_WORD.test(foldInPlace(text))) || inlineAddress(text) || building(text)));
    return facility && (named || time) ? { address: '', facility, time, notes: '' } : null;
}

const visitPlaces = new WeakMap();

/**
 * Wizyta zapisana w wierszu, z adresem i nazwą bez notatek. `null`, gdy wiersz jest notatką, instrukcją albo nagłówkiem.
 *
 * @param {{ cells?: any[], headerMap?: Record<string, number>|null }} row
 * @returns {{ address: string, facility: string, time: string, notes: string }|null}
 */
export function visitPlace(row) {
    const { cells, headerMap } = row || {};
    if (!Array.isArray(cells)) return null;
    if (visitPlaces.has(cells)) return visitPlaces.get(cells);
    const place = headerMap ? tableVisitPlace(cells, headerMap) : rawVisitPlace(cells);
    visitPlaces.set(cells, place);
    return place;
}

function tableVisitPlace(cells, headers) {
    const visit = visitFields(cells, headers);
    const timed = /\d{1,2}\s*[:.]\s*\d{2}/.test(visit.time);
    // Hiding a real pickup is worse than showing a note. A time or a building address keeps the row whatever it is called;
    // only codes, passwords, keys and contacts are cut then.
    const bare = text => placeText(text, { secretsOnly: true });
    const address = placeText(visit.address) || building(bare(visit.address));
    const anchored = timed || /\p{L}\S*\s+\d/u.test(address);
    if (!anchored && INSTRUCTION.test(foldInPlace(visit.facility))) return null;
    const facility = placeText(visit.facility) || (anchored ? bare(visit.facility) : '');
    if (!address && !facility) return null;
    const shelf = Number.parseInt(cells[headers.NR_POL], 10);
    if (!timed && !address && !Number.isInteger(shelf) && !getLabLabel(facility) && isProse(facility)) return null;
    return { ...visit, address, facility };
}
