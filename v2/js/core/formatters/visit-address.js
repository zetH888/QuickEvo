import { getLabLabel } from '../lab-rules.js';
import { formatCellValue, fuzzyNormalizeText } from '../utils.js';

// Localities outside Warsaw that the sheets may name. A district is still Warsaw.
export const TOWNS = ['Białystok', 'Błonie', 'Brwinów', 'Ciechanów', 'Garwolin', 'Góra Kalwaria', 'Grodzisk Mazowiecki', 'Grójec', 'Halinów',
    'Izabelin', 'Jabłonna', 'Józefów', 'Karczew', 'Katowice', 'Kobyłka', 'Konstancin-Jeziorna', 'Konstancin', 'Kraków', 'Legionowo',
    'Lublin', 'Łomianki', 'Łódź', 'Marki', 'Michałowice', 'Milanówek', 'Mińsk Mazowiecki', 'Mława', 'Mszczonów', 'Nadarzyn',
    'Nowy Dwór Mazowiecki', 'Ostrołęka', 'Ostrów Mazowiecka', 'Otwock', 'Ożarów Mazowiecki', 'Piaseczno', 'Piastów', 'Płock', 'Płońsk',
    'Podkowa Leśna', 'Pruszków', 'Pułtusk', 'Radom', 'Radzymin', 'Raszyn', 'Siedlce', 'Serock', 'Skierniewice', 'Sochaczew',
    'Stare Babice', 'Sulejówek', 'Tłuszcz', 'Warka', 'Warszawa', 'Wołomin', 'Wyszków', 'Ząbki', 'Zielonka', 'Żyrardów',
    'Celestynów', 'Chotomów', 'Czosnów', 'Józefosław', 'Kampinos', 'Klembów', 'Kołbiel', 'Komorów', 'Kozienice', 'Leoncin', 'Lesznowola',
    'Łajski', 'Łochów', 'Łowicz', 'Maków Mazowiecki', 'Mysiadło', 'Nasielsk', 'Nieporęt', 'Nowa Iwiczna', 'Nowy Dwór', 'Pomiechówek',
    'Prażmów', 'Przasnysz', 'Sokołów Podlaski', 'Tarczyn', 'Teresin', 'Węgrów', 'Wiązowna', 'Wieliszew', 'Zakroczym', 'Zegrze',
    'Brańszczyk', 'Długosiodło', 'Gzy', 'Krasne', 'Michałów-Reginów', 'Obryte', 'Pokrzywnica', 'Rząśnik', 'Somianka', 'Świercze', 'Winnica', 'Zabrodzie', 'Zatory', 'Laski', 'Łazy',
    'Duczki', 'Leśniakowizna', 'Nowe Lipiny', 'Ossów', 'Stare Lipiny', 'Zagościniec'];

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
    if (/^(?:tel|telefon|lok|gabinet|kod|piętro|pokój|punkt|sala|oddział|wejście|recepcja|CMP|PP|LAB|laboratorium)(?!\p{L})/iu.test(street)) return '';
    return /^(?:ul\. )?(?:\d{1,2}\s(?=\p{Lu}))?[\p{L}][\p{L} ."’'–-]*(?:\s\d{1,2}\s[\p{L} .-]+)?\s\d{1,4}(?:\p{L}|\s[A-H])?(?:[/-]\d{1,4}\p{L}?)?$/u.test(street) ? street : '';
}

const byLength = [...TOWNS].sort((a, b) => b.length - a.length);
const townKeys = new Map(TOWNS.map(name => [name.toLocaleLowerCase('pl').replace('-', ' '), name]));
const townPattern = '(?:' + byLength.join('|').replaceAll('-', '[ -]') + ')';
const TOWN_FIRST = new RegExp('^(?:\\d{2}-\\d{3}\\s+)?(' + townPattern + ')(?![\\p{L}-])[\\s,.]*', 'iu');
const TOWN_LAST = new RegExp('(?<![\\p{L}-])(' + townPattern + ')$', 'iu');
// „Punkt Legionowo, Polna 4”: the town closes the name of the facility.
const TOWN_HINT = new RegExp('(?<![\\p{L}-])(' + townPattern + ')(?=\\s*(?:,|$))', 'iu');
const TOWN_ANYWHERE_ONCE = new RegExp('(?<![\\p{L}-])' + townPattern + '(?![\\p{L}-])', 'iu');
const DISTRICT = /(?<!\p{L})(?:Bemowo|Białołęka|Bielany|Mokotów|Ochota|Praga|Rembertów|Śródmieście|Targówek|Ursus|Ursynów|Wawer|Wesoła|Wilanów|Włochy|Wola|Żoliborz)(?!\p{L})/iu;
// Words that may precede a number after a dash without being a street.
const NOT_STREET = /^(?:n?zoz|spzoz|poz|cm|przychodnia|poradnia|szpital|centrum|klinika|apteka|gab|pok|budynek|bud|blok|klatka|brama|poziom|pawilon|parter|winda|box|sektor|magazyn|filia|oddz|trasa|nr|numer|godz|godzina|do|od|ok|po|co|odbiór|odbiory|półka|torba|osoba|kontakt)(?!\p{L})/iu;
const STREET_ENDING = /(?:a|ej|ego|ich|ych|ów|i|y)\s+\d\S*$/u;
// „Boya - Żeleńskiego 4”: a dash inside a street name.
const HALF_STREET = /(?:^|\s)(?:Bora|Boya|Grota|Rydza|Kadena?|Skłodowskiej)$/iu;

const townName = text => townKeys.get(text.toLocaleLowerCase('pl').replace('-', ' '));
function townOf(text) {
    const clean = text.replace(/["„”()]/g, ' ').trim();
    const found = clean.match(TOWN_LAST) ?? clean.match(TOWN_FIRST);
    return found ? townName(found[1]) : DISTRICT.test(clean) ? 'Warszawa' : '';
}

/** „Dzierzba 101” to miejscowość z numerem domu, bez ulicy. Poznajemy ją po końcówce jednego słowa albo z listy miejscowości. */
export function villageAddress(text) {
    const name = String(text ?? '').match(/^([\p{L} -]+?)\s+\d+\s?\p{L}?(?:\/\d+)?$/u)?.[1];
    return Boolean(name) && (Boolean(townName(name)) || /^\p{Lu}\p{L}+(?:in|yn|ew|wo|ice|sk)$/u.test(name));
}

/** Ulica i numer w jednej części opisu po myślniku, z miastem obok nich. */
function streetPiece(text) {
    const piece = text.replace(/(?<=\d\p{L}?)\s+(?:(?:[IVX]+|\d+)\s+)?(?:piętro|parter|pok(?:ój)?|gab(?:inet)?|wejście|m)(?!\p{L}).*$/iu, '').trim();
    if (firstSecret(foldInPlace(piece)) >= 0 || withoutNote(piece) !== piece) return null;
    const first = piece.match(TOWN_FIRST);
    // A town followed directly by a number has no street.
    const rest = first && /\p{L}/u.test(piece.slice(first[0].length)) ? piece.slice(first[0].length) : piece;
    let town = rest === piece ? '' : townName(first[1]);
    let street = rest;
    const last = rest.match(TOWN_LAST);
    if (last && /\d/.test(rest.slice(0, last.index))) {
        town ||= townName(last[1]);
        street = rest.slice(0, last.index).replace(/[\s,]+(?:\d{2}-\d{3}\s*)?$/u, '');
    }
    street = building(street);
    return street && !NOT_STREET.test(street) ? { street, town } : null;
}

/**
 * Adres po myślniku: „Placówka Miejscowość - Ulica 4”. Sam myślnik bywa też w nazwie placówki, dlatego liczy się ostatnia część
 * z ulicą i numerem. `guess` mówi, czego arkusz nie podaje: `town` = brak miejscowości, `unclear` = zapis można odczytać inaczej.
 *
 * @param {unknown} facility
 * @returns {{ address: string, guess: ''|'town'|'unclear' }|null}
 */
function dashAddress(facility) {
    const line = String(facility ?? '').split(/\r?\n/)[0].replace(/\(([^()]*)\)/g, (whole, inner) => townOf(inner) ? whole : ' ').trim();
    const parts = line.split(/\s+[-–—]\s*|\s*[-–—]\s+/u).map(part => part.trim()).filter(Boolean);
    if (parts.length < 2 || getLabLabel(line) || !withoutNote(parts[0])) return null;
    for (let i = parts.length - 1; i > 0; i--) {
        if (HALF_STREET.test(parts[i - 1]) && /\d/.test(parts[i])) parts.splice(i - 1, 2, parts[i - 1] + '-' + parts[i]);
    }
    const pieces = parts.flatMap((part, i) => part.split(',').map(text => ({ text: text.trim(), after: i > 0 }))).filter(({ text }) => text);
    const found = pieces.map((piece, i) => piece.after ? { ...streetPiece(piece.text), i } : {}).filter(({ street }) => street);
    const marked = found.filter(({ street }) => /^(?:ul|al|pl|os)\.?\s/iu.test(street));
    const hit = (marked.length ? marked : found).at(-1);
    if (!hit) return null;
    const other = marked.length > 1 || (!marked.length && (found.length > 1 || Boolean(streetPiece(pieces[0].text))));
    // The town next to the street counts first, then the one in the name of the facility.
    const near = [pieces[hit.i + 1], pieces[hit.i - 1]].map(piece => {
        const first = piece?.text.match(TOWN_FIRST);
        return first && first[0].length === piece.text.length ? townName(first[1]) : '';
    }).find(Boolean);
    const town = hit.town || near || pieces.slice(0, hit.i).map(({ text }) => townOf(text)).filter(Boolean).at(-1) || '';
    const village = !town && !marked.length && villageAddress(hit.street);
    const known = village && Boolean(townName(hit.street.replace(/\s+\d.*$/u, '')));
    return { address: town ? town + ', ' + hit.street : hit.street, guess: other || (village && !known) ? 'unclear' : town || known ? '' : 'town' };
}

/** Adres odczytany po myślniku albo `null`, gdy wiersz ma już pewniejszy zapis: kolumnę adresu, przecinek lub ulicę przed nazwą. */
function addressAfterDash(facility) {
    const line = String(facility ?? '').split(/\r?\n/)[0].trim();
    if (!/\s[-–—]|[-–—]\s/u.test(line)) return null;
    const found = dashAddress(facility);
    if (!found) return null;
    const [left, right = ''] = line.split(/\s+[-–—]\s*|\s*[-–—]\s+/u);
    if (/(?:^|\s)ul\.\s*\p{L}.*\d/iu.test(left)) return null;
    const street = building(left);
    // „Polna 4 - Zdrowie 24”: the part that reads like a street wins.
    if (street && !NOT_STREET.test(street) && STREET_ENDING.test(street) && !STREET_ENDING.test(right)) return null;
    return found;
}

export function inlineAddress(facility) {
    const line = String(facility ?? '').split(/\r?\n/)[0].trim();
    return addressAfterDash(facility)?.address ?? listedAddress(line);
}

/** Czego brakuje w adresie odczytanym z nazwy: `town`, `unclear` albo pusty tekst, gdy nic nie zgadujemy. */
export function addressGuess(visit) {
    if (visit.address) return '';
    const dashed = addressAfterDash(visit.facility);
    // „Dekamed, ul. Polna 5”: one word before the street may be a name or a town the list does not know.
    if (!dashed && maybeTown(visit.facility) && /^Warszawa, /u.test(mapAddress(visit))) return 'town';
    // „Próbniewo, ul. Polna 5”: the ending of the word is all that points to a town.
    if (!dashed && !String(visit.facility).split(',')[2] && maybeTown(visit.facility)) return 'unclear';
    const { guess = '' } = dashed ?? {};
    // These facilities have always been in Warsaw unless their name says otherwise.
    return guess === 'town' && /^(?:CMP|PP\s+Synevo)(?!\p{L})/iu.test(visit.facility.trim()) ? '' : guess;
}

/** Pierwsza część wiersza „X, ul. Polna 5, Y”, gdy wygląda na nazwę własną, a nie na znaną placówkę, osobę lub dzielnicę. */
function maybeTown(facility) {
    const [first, street = ''] = String(facility ?? '').split(/\r?\n/)[0].split(',').map(part => part.trim());
    return /^\p{Lu}\p{Ll}+(?:[ -]\p{Lu}\p{Ll}+){0,2}$/u.test(first) && /^ul\.? /iu.test(street.replace(/^(ul\.)(?=\S)/iu, '$1 ')) && building(street) &&
        !townName(first) && !DISTRICT.test(first) && !FACILITY_WORD.test(foldInPlace(first)) && !NAMED_PLACE.test(first) && !PERSON.test(first) && !NOT_STREET.test(first) ? first : '';
}

/**
 * Miejscowość spoza listy. Arkusze piszą „Miejscowość, ul. Polna 5, Placówka”, więc gdy po ulicy stoi nazwa placówki,
 * pierwsza część jest miejscowością. Bez niej rozstrzyga końcówka nazwy.
 */
const TOWN_ENDING = /(?:iec|yn|ew|wo|ice|sk|ów)$/u;
function unlistedTown(line) {
    const first = maybeTown(line);
    if (!first || /(?:med|dent|lab|medica|diag|vita)$/iu.test(first)) return '';
    const after = line.split(',').slice(2).join(',').trim();
    if (TOWN_ANYWHERE_ONCE.test(after)) return '';
    const names = /\p{L}{2}/u.test(after) && withoutNote(after) === after &&
        !/^(?:pi[eę]tro|parter|gab|lok|pok|wej|tel|recep|rejestr|oddzia|budyn|klatk|sala|brama|poziom|pawilon|winda|\d)/iu.test(after);
    return names || (!after && TOWN_ENDING.test(first)) ? first : '';
}

function listedAddress(line) {
    const parts = line.split(',').map(p => p.trim());
    if (parts.length > 1) {
        const second = parts[1].split(/\s+[-–—]\s*/u);
        const street = building(second[0]);
        if (street) {
            const city = (/^(?:Warszawa|Piaseczno|Ząbki|Wołomin)$/iu.test(parts[0]) ||
                (second.length > 1 && /^[A-ZĄĆĘŁŃÓŚŹŻ][\p{L} -]*$/u.test(parts[0]) && !/^(?:CMP|PP|LAB|Punkt|Placówka)\b/iu.test(parts[0]))) ? parts[0]
                : /^CMP\s+Ząbki$/iu.test(parts[0]) ? 'Ząbki' : unlistedTown(line);
            return city ? city + ', ' + street : street;
        }
        const third = parts[2] && building(parts[2]);
        return third && /^[\p{L} -]+$/u.test(parts[1]) ? parts[1] + ', ' + third : '';
    }
    const [left, right] = line.split(/\s+[-–—]\s*|(?<=Synevo)-/iu);
    const marked = left.match(/(?:^|\s)(ul\.\s*.+)$/iu);
    if (marked) {
        // „Wyszków ul. Polna 4 - Punkt”: the town stands right before the street.
        const street = building(marked[1]), town = street && left.slice(0, marked.index).trim().match(TOWN_LAST);
        return town ? townName(town[1]) + ', ' + street : street;
    }
    if (right && building(left)) return building(left);
    if (right && /^(?:CMP|PP\s+Synevo)$/iu.test(left)) return building(right);
    if (/^CMP\s+/iu.test(left)) return building(left.replace(/^CMP\s+(?:Wola\s+)?/iu, ''));
    return '';
}

export function supportsMap(model) {
    const h = model?.headerMap;
    if (!model?.rows?.length || !h) return false;
    return h.ADRES != null || (h.NAZWA_PLACOWKI != null &&
        model.rows.some(row => mapPlace({ address: '', facility: String(row.cells[h.NAZWA_PLACOWKI] ?? '') }).address || getLabLabel(row.cells[h.NAZWA_PLACOWKI])));
}

// Apply only to an isolated street and house number. Preserve qualified addresses.
export function mapAddress(visit) {
    const address = visit.address || inlineAddress(visit.facility);
    if (!address || !building(address)) return address;
    if (/^(?:Warszawa|Piaseczno|Wołomin|Ząbki|Pruszków|Łomianki|Legionowo|Otwock|Marki|Zielonka|Józefów)\s+/iu.test(address)) return address;
    if (!visit.address && villageAddress(address)) return address;
    const hint = visit.facility?.match(TOWN_HINT);
    return (hint?.[1] || 'Warszawa') + ', ' + address;
}

const TOWN_ANYWHERE = new RegExp('(?<![\\p{L}-])' + townPattern + '(?![\\p{L}-])', 'giu');
const HOUSE = /(?<![\p{L}\d/:.+-])\d{1,4}\p{L}?(?:\/\d{1,4}\p{L}?)?(?![\p{L}\d/:]|[.-]\d)/gu;
const STREET_MARK = /(?:^|[\s,])(?:ulica|ul|aleja|aleje|al|plac|pl|osiedle|os)(?:\.\s*|\s+)/giu;

// „w Piasecznie”: the inflected town, matched by its stem.
function plainTown(text) {
    return text.replace(/(?<!\p{L})we?\s+(\p{Lu}\p{L}{4,})/gu, (match, word) =>
        TOWNS.find(town => !town.includes(' ') && town.length > 5 && Math.abs(town.length - word.length) < 3 &&
            word.toLowerCase().startsWith(town.slice(0, -2).toLowerCase())) ?? match);
}

/**
 * Ulica i miejscowość z opisu bez myślnika i przecinka: „Placówka Miejscowość Ulica 5 REJESTRACJA”.
 * Nic nie oddziela nazwy od ulicy, więc pewna jest tylko ulica po miejscowości, po „ul.” albo na początku wiersza.
 */
function looseAddress(facility) {
    const line = plainTown(String(facility ?? '').split(/\r?\n/)[0].replace(/\([^()]*\)/g, ' ').replace(/Nowy Dwór Maz\./giu, 'Nowy Dwór Mazowiecki'))
        .replace(/(\p{L}{4,})(?=\d)/gu, '$1 ').replace(/(\d)\s*\/\s*(?=\d)/g, '$1/').replace(/(\d)-(?=\p{L}{4})/gu, '$1 ').replace(/["„”]/g, '').replace(/\s+/g, ' ').trim();
    if (getLabLabel(facility) || !withoutNote(line)) return null;
    const towns = [...line.matchAll(TOWN_ANYWHERE)].map(match => ({ name: townName(match[0]), start: match.index, end: match.index + match[0].length }));
    for (const house of line.matchAll(HOUSE)) {
        const before = line.slice(0, house.index).trimEnd();
        const mark = [...before.matchAll(STREET_MARK)].at(-1);
        const town = towns.filter(({ end }) => end <= before.length).at(-1);
        const comma = before.lastIndexOf(',') + 1;
        const from = Math.max(mark ? mark.index + mark[0].length : 0, town?.end ?? 0, comma);
        const words = before.slice(from).replace(/^[\s,.]+/, '').split(' ').filter(Boolean);
        const last = words.at(-1) ?? '';
        if (!/^\p{L}{3,}(?:-\p{L}{3,})?$/u.test(last) || NOT_STREET.test(last) || /^(?:PŁN|PŁD|piętro|pietro|sala|tel|lok|kod|dzw)$/iu.test(last)) continue;
        // „3 maja 43”: the first number belongs to the street.
        const dated = /^\d{1,2}$/.test(words.at(-2) ?? '') && /^(?:stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia)$/iu.test(last);
        if (words.slice(0, dated ? -2 : -1).some(word => /\d/.test(word)) && from > 0) continue;
        const size = dated ? 2 : /^(?:z|ze|na|pod|nad|od)$/iu.test(words.at(-2) ?? '') ? 3 : 1;
        const alone = from > 0 ? words.length <= 4 : words.length === size;
        const street = (alone ? words : words.slice(-size)).join(' ') + ' ' + house[0];
        if (firstSecret(foldInPlace(street)) >= 0) continue;
        const name = (town ?? towns[0])?.name || (DISTRICT.test(line) ? 'Warszawa' : '');
        return { address: (name || 'Warszawa') + ', ' + street, guess: alone ? name ? '' : 'town' : 'unclear' };
    }
    return null;
}

// Names of facilities and brands may go to the maps service. The name of a person may not.
const NAMED_PLACE = /(?<!\p{L})(?:szpital|instytut|przychodni|klinik|centrum|clinic|medic|hospicj|sanatori|cmp(?!\p{L})|zoz(?!\p{L})|nzoz|spzoz)/iu;
const PERSON = /(?<!\p{L})(?:gabinet|praktyk|Adam|Agata|Agnieszka|Aleksandra|Alicja|Andrzej|Anna|Barbara|Beata|Bożena|Dariusz|Dorota|Elżbieta|Ewa|Grażyna|Grzegorz|Halina|Hanna|Irena|Iwona|Jacek|Jadwiga|Jan|Janusz|Jerzy|Joanna|Jolanta|Józef|Justyna|Karolina|Katarzyna|Krystyna|Krzysztof|Maciej|Magdalena|Małgorzata|Marcin|Marek|Maria|Mariusz|Marta|Michał|Monika|Natalia|Paweł|Piotr|Renata|Robert|Ryszard|Stanisław|Sylwia|Teresa|Tomasz|Urszula|Wojciech|Zbigniew|Zofia)(?!\p{L})|(?<!\p{L})gabinet|(?<!\p{L})praktyk/iu;
const GENERIC = /^(?:szpital|instytut|przychodni|poradni|klinik|centrum|medyczn|clinic|medic|dental|stomatolog|praktyk|lekarsk|rodzinn|specjalist|punkt|nzoz|spzoz|rejestracj|gabinet|zakład)/iu;

/** Słowa z nazwy, które odróżniają tę placówkę od innych, bez miejscowości i słów ogólnych. */
function ownWords(name) {
    return name.replace(TOWN_ANYWHERE, ' ').split(/[^\p{L}\d]+/u).filter(word => word.length > 3 && !GENERIC.test(word));
}

/** Nazwa i miejscowość do wyszukania na mapie, gdy sam adres nie wystarcza. `null`, gdy nazwa może być osobą albo jest zbyt ogólna. */
function placeName(facility, town, street) {
    const line = placeText(plainTown(String(facility ?? '').split(/\r?\n/)[0]).replace(/\([^()]*\)/g, ' '));
    const full = line.split(/,|\s[-–—]|[-–—]\s|\d|(?<!\p{L})(?:ul|al|dr|lek|prof)(?:\.|\s)/iu)[0].replace(/["„”]/g, '').replace(/\s+/g, ' ').trim();
    const name = street && full.toLowerCase().endsWith(street.toLowerCase()) ? full.slice(0, -street.length).trim() : full;
    const words = ownWords(name);
    if (!NAMED_PLACE.test(name) || PERSON.test(name) || getLabLabel(facility)) return null;
    // „Centrum Medyczne Wieliszew”: a general name still helps when the sheet names the town.
    if (!words.length && !(town && /szpital|hospicj|sanatori|centrum medyczne|przychodni/iu.test(name))) return null;
    return { name: name.replace(TOWN_ANYWHERE, ' ').replace(/\s+/g, ' ').trim(), town: town || 'Warszawa' };
}

/**
 * Miejsce na mapie: adres jak w `mapAddress`, a gdy go brak, ulica z reszty wiersza. Wyszukiwarka i rozpoznawanie notatek
 * z tego nie korzystają. `words` i `place` pomagają wybrać właściwy budynek po nazwie placówki.
 */
export function mapPlace(visit) {
    const known = mapAddress(visit);
    const loose = known || visit.address ? null : looseAddress(visit.facility);
    const address = known || loose?.address || '';
    const guess = loose ? loose.guess : addressGuess(visit);
    const towns = [...plainTown(String(visit.facility ?? '').split(/\r?\n/)[0]).matchAll(TOWN_ANYWHERE)];
    const town = guess === 'town' || !address ? towns.length ? townName(towns.at(-1)[0]) : '' : address.includes(',') ? townOf(address.split(',')[0]) : '';
    const street = address.split(',').at(-1).replace(/\s+\d\S*$/u, '').trim();
    const place = placeName(visit.facility, town, street);
    const inStreet = new Set(street.toLowerCase().split(/[^\p{L}\d]+/u));
    const words = ownWords(place?.name ?? String(visit.facility ?? '').split(/\s[-–—]|,|\d/u)[0]).filter(word => !inStreet.has(word.toLowerCase()));
    return { address, guess, words, place };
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
