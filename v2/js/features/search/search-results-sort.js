/**
 * @module features/search/search-results-sort
 *
 * @description
 * Funkcje sortowania grup wyników wyszukiwania (tras) dla UI.
 * Sortowanie nie zmienia kolejności sekcji (kategorii) — wpływa wyłącznie na kolejność grup wewnątrz sekcji.
 */

import { extractRouteCodeFromFileName } from '../../core/data-store.js';
import { addressKey, queryTerms, termTest, rowSearchText, splitLettersAndDigits } from '../../core/search-engine.js';
import { placeText, visitPlace } from '../../core/formatters/visit-address.js';
import { serviceDay } from '../../core/route-days.js';

export const SEARCH_RESULTS_SORT_MODE_ALPHANUM = 'alphanum';
export const SEARCH_RESULTS_SORT_MODE_TIME = 'time';
// A visit up to this many minutes ago still counts as current (the driver may be there or running late).
export const SEARCH_RESULTS_TIME_GRACE_MINUTES = 30;
// The list of pickups keeps a planned hour for this long after it has passed. Then it becomes the previous pickup.
export const VISIT_PAST_MINUTES = 60;
// With a few places in the results each one gets its own answer. More answers would only hide the list.
const ANSWERED_PLACES = 3;
const DAY_MINUTES = 24 * 60;
const WEEK_MINUTES = 7 * DAY_MINUTES;
// The last minute of the day: a visit without a time sorts after every timed visit of its day.
const UNTIMED_VISIT_MINUTES = DAY_MINUTES - 1;
// Same spellings as the visit labels in the results (Pn, Wt, Śr, Cz, Pt, Sb, Nd), Monday = 0.
// Whole words only: a sheet named „Piaseczno” or „Czerniakowska” is a place, not Friday or Thursday.
const WEEKDAY_PATTERNS = [/^(?:pn|pon|poniedz|poniedzial(?:ek|ki))$/, /^(?:wt|wto|wtor|wtor(?:ek|ki))$/, /^(?:sr|sro|srod[aey])$/,
    /^(?:cz|czw|czwart(?:ek|ki))$/, /^(?:pt|pia|piat|piat(?:ek|ki))$/, /^(?:sb|so|sob|sobot[ay])$/, /^(?:nd|ndz|nie|niedz|niedziel[aei])$/];

/**
 * Zwraca dzień tygodnia (0 = poniedziałek) z kolumny DZIEŃ albo nazwy arkusza, jeśli to jedno słowo dnia.
 * Zakresy i listy dni („Pn-Pt”, „wt, czw”) zwracają null: taka wizyta jest traktowana jak codzienna.
 *
 * @param {unknown} value
 * @returns {number|null}
 */
export function parseVisitWeekday(value) {
    const text = String(value ?? '');
    // Sheets repeat a handful of day names in thousands of rows.
    if (!weekdayByText.has(text)) weekdayByText.set(text, readWeekday(text));
    return weekdayByText.get(text);
}

const weekdayByText = new Map();

const foldText = value => value.trim().toLowerCase().replaceAll('ł', 'l').normalize('NFD').replace(/\p{M}/gu, '');

function readWeekday(value) {
    const folded = foldText(value);
    if (!/^\p{L}+\.?$/u.test(folded)) return null;
    const index = WEEKDAY_PATTERNS.findIndex(pattern => pattern.test(folded.replace('.', '')));
    return index < 0 ? null : index;
}

function extractItemWeekday(item) {
    const idx = Number(item?.headerMap?.DZIEN);
    const cell = Number.isInteger(idx) && idx >= 0 && Array.isArray(item?.cells) ? item.cells[idx] : '';
    return parseVisitWeekday(cell || item?.sheetName || '');
}

const PICKUP_LABEL = /(?<!\p{L})odbior(?:y)?(?!\p{L})\s*:?/gu;
const NOTE_HOUR = /^(?:o|od|do|godz)?\.?\s*\d{1,2}[:.]\d{2}(?:\s*[-–—]\s*\d{1,2}[:.]\d{2})?/;
// „nie” and „so” are weekday abbreviations in a day column. In a sentence „nie” means „not”.
const noteWeekday = word => ['nie', 'so'].includes(word) ? null : parseVisitWeekday(word);

/**
 * Dni tygodnia z uwag „Odbiór: wtorek, czwartek” albo „Odbiory: pn-śr” (0 = poniedziałek).
 * Zapis, którego nie da się odczytać w całości, zwraca null: taki odbiór zostaje w każdy dzień trasy.
 *
 * @param {unknown} value
 * @returns {number[]|null}
 */
export function parseNoteWeekdays(value) {
    const text = foldText(String(value ?? ''));
    const days = new Set();
    for (const { 0: label, index } of text.matchAll(PICKUP_LABEL)) {
        let rest = text.slice(index + label.length), last = null, range = false;
        for (;;) {
            rest = rest.replace(/^(?:[\s,;/+&]|(?:i|oraz|tylko|w|we)(?!\p{L}))+/u, '');
            const word = rest.match(/^\p{L}+/u)?.[0];
            const day = word ? noteWeekday(word) : null;
            if (day == null) break;
            if (range) for (let next = last; next !== day; next = (next + 1) % 7) days.add(next);
            days.add(last = day);
            rest = rest.slice(word.length).replace(/^\./, '').trimStart().replace(NOTE_HOUR, '').trimStart();
            range = /^[-–—]\s*\p{L}/u.test(rest);
            if (range) rest = rest.replace(/^[-–—]\s*/, '');
        }
        // Another day further on („wtorek, zamknięte w piątki”) makes the note unclear. Showing too much is safer than hiding.
        if ((rest.split(PICKUP_LABEL)[0].match(/\p{L}+/gu) || []).some(word => noteWeekday(word) != null)) return null;
    }
    return days.size ? [...days].sort() : null;
}

/** Dni odbioru wiersza: z kolumny DZIEŃ lub zakładki dnia, a bez nich z uwag. Null: dni kursowania trasy. */
function extractItemWeekdays(item) {
    const day = extractItemWeekday(item);
    return day != null ? [day] : noteWeekdays(item?.cells, item?.headerMap);
}

/** Dni odbioru z uwag wiersza (0 = poniedziałek) albo null, gdy wiersz ich nie podaje. */
export function noteWeekdays(cells, headerMap) {
    // A sheet can hold the note also as another line in the cell of the facility or the address.
    for (const field of ['UWAGI', 'NAZWA_PLACOWKI', 'ADRES']) {
        const note = cells?.[headerMap?.[field]];
        const days = /odbi/i.test(note ?? '') ? parseNoteWeekdays(note) : null;
        if (days) return days;
    }
    return null;
}

const rowTimings = new WeakMap();

/** Godzina i dzień tygodnia wiersza. Wiersz się nie zmienia, więc wynik jest zapamiętany. */
function rowTiming(item) {
    if (!item || typeof item !== 'object') return { time: null, end: null, weekdays: null };
    let timing = rowTimings.get(item);
    if (!timing) rowTimings.set(item, timing = { time: extractItemTimeMinutes(item), end: parseTimeEnd(timeCell(item)), weekdays: extractItemWeekdays(item), rows: null, window: null });
    return timing;
}

// Days a route runs, by its category (Monday = 0): standard and evening routes on weekdays, the others on their day.
const CATEGORY_WEEKDAYS = Object.freeze({ STANDARD: [0, 1, 2, 3, 4], WIECZOREK: [0, 1, 2, 3, 4], SOBOTA: [5], NIEDZIELA: [6] });

/**
 * Dni kursowania trasy według jej kategorii. Bez znanej kategorii zwraca null (trasa codzienna).
 *
 * @param {any} group
 * @returns {number[]|null}
 */
export function getGroupWeekdays(group) {
    const days = new Set();
    for (const category of Array.isArray(group?.categories) ? group.categories : []) {
        for (const day of CATEGORY_WEEKDAYS[String(category || '').trim().toUpperCase()] || []) days.add(day);
    }
    return days.size ? [...days] : null;
}

/**
 * Minuta odbioru bez godziny, liczona od teraz. Rozpoczęte okno zostaje dzisiejsze: wąskie liczy się jako „teraz”
 * i kończy się o swojej godzinie, szerokie stoi za odbiorami z godziną, a otwarte („po 09:30”) trwa do końca dnia.
 */
function untimedMinutes(window, nowMinutes = null) {
    const start = window?.after != null ? window.after + 0.5 : window?.before != null ? window.before - 0.5 : UNTIMED_VISIT_MINUTES;
    if (nowMinutes == null || window?.after == null || nowMinutes <= start) return start;
    if (window.before == null) return UNTIMED_VISIT_MINUTES;
    if (nowMinutes > window.before) return start;
    return isVagueWindow(window) ? window.before : nowMinutes;
}

/**
 * Minuty do najbliższej wizyty. Wiersz z dniem tygodnia albo dniami w uwagach wypada w te dni. Wiersz bez dnia wypada
 * w najbliższy dzień kursowania trasy (z kategorii), a gdy go nie znamy — codziennie.
 *
 * @param {any} item
 * @param {Date} now
 * @param {number[]|null} [routeWeekdays]
 * @returns {number}
 */
function computeItemDeltaMinutes(item, now, routeWeekdays = null) {
    return Math.abs(computeItemOffsetMinutes(item, now, routeWeekdays));
}

/**
 * Minuty od teraz do najbliższej wizyty wiersza; ujemne, gdy wizyta była przed chwilą (okno tolerancji).
 *
 * @param {any} item
 * @param {Date} now
 * @param {number[]|null} [routeWeekdays]
 * @returns {number}
 */
function computeItemOffsetMinutes(item, now, routeWeekdays = null, window = null) {
    const { time, weekdays } = rowTiming(item);
    // A visit without a time (on call) sits between its neighbours on the route: just after the visit before it,
    // else just before the next one. With neither it counts for its whole day, after the timed visits, until midnight.
    const mins = time ?? untimedMinutes(window);
    const grace = time == null ? 0 : SEARCH_RESULTS_TIME_GRACE_MINUTES;
    const nowMinutes = (Number(now?.getHours?.()) || 0) * 60 + (Number(now?.getMinutes?.()) || 0);
    const days = weekdays ?? routeWeekdays;
    // A window that has begun is still ahead today, so it must not move to the next day of the route.
    const running = time == null ? untimedMinutes(window, nowMinutes) : mins;
    if (running !== mins && (!days || days.includes(timetableDay(now)))) return running - nowMinutes;
    if (!days) return computeSignedOffsetMinutes(mins, nowMinutes, DAY_MINUTES, grace);
    const calendar = holidayCalendar(now);
    if (calendar) return computeCalendarOffset(mins, nowMinutes, days, calendar, grace);
    const nowWeek = (((Number(now?.getDay?.()) || 0) + 6) % 7) * DAY_MINUTES + nowMinutes;
    const offsets = days.map(day => computeSignedOffsetMinutes(day * DAY_MINUTES + mins, nowWeek, WEEK_MINUTES, grace));
    return offsets.reduce((best, offset) => Math.abs(offset) < Math.abs(best) ? offset : best);
}

// Two Fridays in a row can be holidays (25.12.2026 and 1.01.2027), so a week ahead is not enough.
const HOLIDAY_DAYS_AHEAD = 28;
const calendars = new WeakMap();
/** Dzień rozkładu daty (0 = poniedziałek). Święto liczy się jak niedziela. */
const timetableDay = date => (serviceDay(date) + 6) % 7;

/** Dni rozkładu od wczoraj na cztery tygodnie. Null, gdy nie ma w nich święta i wystarczy zwykły tydzień. */
function holidayCalendar(now) {
    if (!(now instanceof Date)) return null;
    if (!calendars.has(now)) {
        const dates = Array.from({ length: HOLIDAY_DAYS_AHEAD + 2 }, (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + i - 1));
        const days = dates.map(timetableDay);
        calendars.set(now, days.some((day, i) => day !== (dates[i].getDay() + 6) % 7) ? days : null);
    }
    return calendars.get(now);
}

/** Minuty do najbliższej wizyty w kalendarzu ze świętami, z tym samym oknem tolerancji co zwykły tydzień. */
function computeCalendarOffset(mins, nowMinutes, days, calendar, grace) {
    let best = Infinity;
    for (let i = 0; i < calendar.length; i++) {
        if (!days.includes(calendar[i])) continue;
        const offset = (i - 1) * DAY_MINUTES + mins - nowMinutes;
        if (offset < -grace) continue;
        if (Math.abs(offset) < Math.abs(best)) best = offset;
        if (offset >= 0) break;
    }
    return best;
}

/**
 * Oblicza liczbę minut do kolejnego wystąpienia godziny `targetMinutes`, licząc od `nowMinutes`.
 * Zasada: wybieramy „następny” moment w przyszłości (dziś lub kolejny dzień), ale godzina sprzed
 * najwyżej SEARCH_RESULTS_TIME_GRACE_MINUTES minut liczy się jako bieżąca: wynik to odległość od teraz.
 *
 * Przykład:
 * - now=20:51 (1251), target=08:00 (480) => delta=669 (11h09)
 * - now=13:30 (810), target=13:25 (805) => delta=5 (5 minut temu, w oknie tolerancji)
 * - now=13:30 (810), target=12:50 (770) => delta=1400 (poza oknem, następny dzień)
 *
 * Z `period` = tydzień (WEEK_MINUTES) te same zasady obowiązują dla minut liczonych od poniedziałku 00:00.
 *
 * @param {number} targetMinutes
 * @param {number} nowMinutes
 * @param {number} [period]
 * @returns {number}
 */
function computeNextOccurrenceDeltaMinutes(targetMinutes, nowMinutes, period = DAY_MINUTES) {
    const target = Number(targetMinutes);
    const now = Number(nowMinutes);
    if (!Number.isFinite(target) || !Number.isFinite(now)) return Number.POSITIVE_INFINITY;
    // Within the grace window the visit is as close as its distance from now, whichever side it is on.
    return Math.abs(computeSignedOffsetMinutes(target, now, period));
}

/**
 * Jak computeNextOccurrenceDeltaMinutes, ale wizyta w oknie tolerancji ma wynik ujemny (tyle minut temu).
 *
 * @param {number} target
 * @param {number} now
 * @param {number} period
 * @returns {number}
 */
function computeSignedOffsetMinutes(target, now, period, grace = SEARCH_RESULTS_TIME_GRACE_MINUTES) {
    const ahead = ((target - now) % period + period) % period;
    const behind = period - ahead;
    return behind <= grace && behind < ahead ? -behind : ahead;
}

/**
 * Parsuje zapis godziny w formacie HH:MM do liczby minut od północy.
 *
 * @param {unknown} value
 * @returns {number|null}
 */
function parseTimeToMinutes(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return null;
    const m = raw.match(/(\d{1,2})\s*[:.]\s*(\d{2})/);
    if (!m) return null;
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
    return hh * 60 + mm;
}

// A range that ends after midnight („23:00-01:00”) is a night shift. A longer one („16:00-14:00”) is a mistake in the sheet.
const NIGHT_RANGE_MINUTES = 8 * 60;

/**
 * Koniec odbioru z komórki godziny: „14:00–16:00”, „od 14:00 do 16:00” albo samo „do 17:00”.
 *
 * @param {unknown} value
 * @returns {{ until: number, open: boolean }|null} until: minuty od północy dnia odbioru, po północy ponad 1440;
 *   open: arkusz podaje tylko koniec. Null: zwykła godzina.
 */
export function parseTimeEnd(value) {
    const text = String(value ?? '');
    const start = parseTimeToMinutes(text);
    if (start == null) return null;
    const range = text.match(/\d{1,2}\s*[:.]\s*\d{2}\s*(?:[-–—]|do(?!\p{L}))\s*(\d{1,2}\s*[:.]\s*\d{2})(?!\d)/iu);
    if (!range) return /^\D*(?<!\p{L})do\s*\d/iu.test(text) ? { until: start, open: true } : null;
    // Only a range that begins with the first hour. „10:00, 14:00-16:00” is not read.
    if (parseTimeToMinutes(text.slice(range.index)) !== start || /\d{1,2}\s*[:.]\s*\d{2}/.test(text.slice(0, range.index))) return null;
    const end = parseTimeToMinutes(range[1]);
    if (end == null || end === start) return null;
    const until = end > start ? end : end + DAY_MINUTES;
    return end > start || until - start <= NIGHT_RANGE_MINUTES ? { until, open: false } : null;
}

/** Komórka z godziną odbioru, ta sama, z której czyta extractItemTimeMinutes. */
const timeCell = item => Array.isArray(item?.cells) ? item.headerMap ? item.cells[item.headerMap.GODZ] : visitPlace(item)?.time : '';

/**
 * Wyciąga minutę dnia dla rekordu (wiersza) w grupie wyników.
 *
 * @param {any} item
 * @returns {number|null}
 */
function extractItemTimeMinutes(item) {
    if (Array.isArray(item?.cells)) {
        const idx = Number(item.headerMap?.GODZ);
        // Only the time column counts. An hour inside a description („czynne do 15:00”) is not the pickup.
        if (Number.isInteger(idx) && idx >= 0 && idx < item.cells.length) return parseTimeToMinutes(item.cells[idx]);
        if (!item.headerMap) return parseTimeToMinutes(visitPlace(item)?.time);
    }
    const displayText = String(item?.displayText ?? '');
    const firstPart = displayText.split('|')[0];
    const parsedFirst = parseTimeToMinutes(firstPart);
    if (parsedFirst != null) return parsedFirst;
    const parsedAny = parseTimeToMinutes(displayText);
    return parsedAny;
}

/**
 * Oblicza metrykę sortowania czasowego dla grupy:
 * - Kluczem jest „najwcześniejsza następna godzina” w grupie (najmniejsza liczba minut do przyszłego wystąpienia).
 * - Godziny wcześniejsze niż bieżąca (poza oknem tolerancji) liczą się jako kolejne wystąpienie: jutro albo, gdy wiersz ma dzień tygodnia, za tydzień.
 *
 * Uwaga: brak dodatkowej reguły preferowania „późniejszej godziny” przy remisie.
 *
 * @param {any} group
 * @param {Date} now
 * @returns {{ key: number, hitMinutes: number|null, offset: number|null }}
 */
function computeGroupClosestTimeHit(group, now) {
    const items = Array.isArray(group?.items) ? group.items : [];
    const routeWeekdays = getGroupWeekdays(group);

    let bestKey = Number.POSITIVE_INFINITY;
    let bestHit = null;
    let bestOffset = null;

    for (const item of items) {
        const offset = computeItemOffsetMinutes(item, now, routeWeekdays);
        const key = Math.abs(offset);
        if (key < bestKey) {
            bestKey = key;
            bestHit = extractItemTimeMinutes(item);
            bestOffset = offset;
        }
    }

    return { key: bestKey, hitMinutes: bestHit, offset: bestOffset };
}

/**
 * Sortuje wiersze (trafienia) w grupie tak, aby na górze znajdowały się te, które wystąpią najwcześniej „następnym razem”.
 * Wiersze bez godziny (np. '-') trafiają na koniec, zachowując kolejność wejściową.
 *
 * @param {Array<any>} items
 * @param {Date} now
 * @param {number[]|null} [routeWeekdays]
 * @returns {Array<any>}
 */
function sortGroupItemsByNextTime(items, now, routeWeekdays = null) {
    const list = Array.isArray(items) ? items.slice() : [];
    if (list.length <= 1) return list;

    const meta = list.map((item, index) => {
        const delta = computeItemDeltaMinutes(item, now, routeWeekdays);
        return { item, index, delta };
    });

    meta.sort((a, b) => {
        if (a.delta !== b.delta) return a.delta - b.delta;
        return a.index - b.index;
    });

    return meta.map(m => m.item);
}

// A window on call longer than this is too vague to be the next pickup when the route has a better time that day.
export const WIDE_WINDOW_MINUTES = 120;

/** „14:00” z minut od północy. Minuty następnej doby zaczynają się znów od 00:00. */
const clockText = minutes => String(Math.floor(minutes / 60) % 24).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');

const isoDay = date => date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');

/** Półka z kolumny NR_POL: liczba całkowita, w każdym innym razie null. */
function readShelf(item) {
    const value = String(item?.cells?.[item?.headerMap?.NR_POL] ?? '').trim();
    return /^\d+$/.test(value) ? Number(value) : null;
}

/**
 * Karty „jedna trasa pod jednym adresem” z odbiorami, półką, kierowcą i rejestracją na dzień odbioru. Bez DOM.
 *
 * Odbiory są pogrupowane dniami od najbliższego. Identyczne odbiory (ta sama trasa, dzień, godzina lub okno,
 * placówka i półka) łączą się w jeden, a `sources` zachowuje wszystkie wiersze arkusza. Grupy `routeOnly` są pomijane.
 *
 * @param {Array<any>} groups wynik executeSearch: { fileName, items, categories }
 * @param {{
 *   index: ReturnType<typeof import('../../core/search-engine.js').buildAddressIndex>,
 *   now?: Date,
 *   getRouteName?: (fileName: string) => string,
 *   getRows?: (fileName: string) => Array<any>|null,
 *   getDrivers?: (routeCode: string, isoDate: string) => string[]|null,
 *   getRegistration?: (driverName: string, isoDate: string) => { registration: string, sourceIsoDate: string }
 *   dates?: Set<number>,
 * }} opts getRows: wszystkie wiersze trasy, do okna odbioru na telefon
 *   dates: tu trafiają dni odbiorów wszystkich kart, liczone od dziś
 * @returns {Array<{
 *   key: string,
 *   route: { key: string, code: string, title: string },
 *   address: { key: string, label: string, city: string, isLab: boolean, exact: boolean },
 *   offset: number,
 *   days: Array<{
 *     isoDate: string, day: string, lead: number, shelves: number[], facilities: string[],
 *     drivers: Array<{ name: string, registration: string, sourceIsoDate: string, stale: boolean }>,
 *     pickups: Array<{ kind: 'time'|'phone'|'lab', time: string, window: { after: number|null, before: number|null }|null,
 *       offset: number, facility: string, shelf: number|null, sources: Array<{ fileName: string, rowIndex: number }> }>
 *   }>,
 *   others: Array<{ key: string, title: string, day: string, pickup: object }>
 * }>} karty od najbliższego odbioru; days[0] to karta zwinięta, pickups[lead] to najbliższy odbiór dnia
 */
export function buildAddressCards(groups, { index, now = new Date(), getRouteName, getRows, getDrivers, getRegistration, dates }) {
    const cards = new Map(), names = new Map(), byAddress = new Map();
    const nameKey = facility => names.get(facility) ?? names.set(facility, addressKey(facility)).get(facility);
    const describe = day => describeDay(day, getDrivers, getRegistration, nameKey);
    for (const group of Array.isArray(groups) ? groups : []) {
        if (group?.routeOnly) continue;
        const fileName = String(group.fileName);
        const name = String(getRouteName?.(fileName) || fileName);
        const code = extractRouteCodeFromFileName(name);
        const route = { key: code ? 'code ' + code : 'file ' + fileName, code, title: code ? 'Trasa ' + code : name.replace(/\.(xlsx?|csv)$/i, '') };
        const weekdays = getGroupWeekdays(group);
        const rows = getRows?.(fileName) || null;
        for (const item of group.items) {
            const place = index.get(item);
            if (!place) continue;
            const cardKey = route.key + '\n' + place.key;
            let card = cards.get(cardKey);
            if (!card) {
                cards.set(cardKey, card = new AddressCard(cardKey, route, place, now, describe, byAddress));
                const sharing = byAddress.get(place.key);
                if (sharing) sharing.push(card); else byAddress.set(place.key, [card]);
            }
            const window = getItemWindow(item, rows);
            const offset = computeItemOffsetMinutes(item, now, weekdays, window);
            const day = card.add(item, place, window, offset);
            dates?.add(day);
        }
    }
    return [...cards.values()].sort((a, b) => a.offset - b.offset);
}

/**
 * Karta z listy. Przy budowaniu liczy tylko najbliższy odbiór, bo tyle wystarcza do kolejności.
 * Dni z odbiorami powstają przy pierwszym odczycie, więc lista płaci za nie tylko dla rysowanych kart.
 */
class AddressCard {
    #place; #now; #describe; #byAddress; #days = null; #address = null;
    #visits = [];
    #firstDay = Infinity; #lead = Infinity; #precise = false;

    constructor(key, route, place, now, describe, byAddress) {
        this.key = key;
        this.route = route;
        this.addressKey = place.key;
        this.#place = place;
        this.#now = now;
        this.#describe = describe;
        this.#byAddress = byAddress;
    }

    /** Dodaje wiersz i zwraca numer dnia odbioru licząc od dziś. */
    add(item, place, window, offset) {
        this.#visits.push({ item, place, window, offset });
        const day = Math.floor((this.#now.getHours() * 60 + this.#now.getMinutes() + Math.round(offset)) / DAY_MINUTES);
        const precise = rowTiming(item).time != null || !isVagueWindow(window);
        if (day < this.#firstDay || (day === this.#firstDay && (precise === this.#precise ? offset < this.#lead : precise))) {
            this.#firstDay = day;
            this.#lead = offset;
            this.#precise = precise;
        }
        return day;
    }

    // A visit from a moment ago is as close as its distance from now.
    get offset() { return Math.abs(this.#lead); }

    get address() {
        const { key, label, city, isLab, exact } = this.#place;
        return this.#address ??= { key, label, city, isLab, exact };
    }

    get days() {
        if (this.#days) return this.#days;
        const days = new Map();
        for (const { item, place, window: found, offset } of this.#visits) {
            const untimed = rowTiming(item).time == null;
            const { day, time, isoDate } = describeVisitAt(Math.round(offset), this.#now);
            if (!days.has(isoDate)) days.set(isoDate, { isoDate, day, code: this.route.code, pickups: new Map() });
            const { pickups } = days.get(isoDate);
            const window = found && (found.after != null || found.before != null) ? found : null;
            const pickup = { kind: !untimed ? 'time' : place.isLab ? 'lab' : 'phone', time: untimed ? '' : time,
                window, offset, facility: place.facility, shelf: readShelf(item), sources: [] };
            const same = [pickup.kind, pickup.time, window?.after, window?.before, addressKey(place.facility), pickup.shelf].join('\n');
            if (!pickups.has(same)) pickups.set(same, pickup);
            pickups.get(same).sources.push({ fileName: String(item.fileName), rowIndex: item.rowIndex });
        }
        return this.#days = [...days.values()].sort((a, b) => a.isoDate < b.isoDate ? -1 : 1).map(this.#describe);
    }

    /** Karty innych tras pod tym adresem z ich najbliższym odbiorem. */
    get others() {
        return this.#byAddress.get(this.addressKey).filter(other => other !== this).sort((a, b) => a.offset - b.offset).map(({ key, route, days: [day] }) => ({
            key, title: route.title, day: day.day, pickup: day.pickups[day.lead]
        }));
    }
}

/** Kierowcy trasy w danym dniu z rejestracją. Brak albo błąd grafiku lub rejestracji daje pustą listę lub puste pole. */
function describeDrivers(code, isoDate, getDrivers, getRegistration) {
    // A missing schedule or registration file must not stop the list.
    const attempt = (read, fallback) => { try { return read() ?? fallback; } catch { return fallback; } };
    const drivers = code ? attempt(() => getDrivers?.(code, isoDate), []) : [];
    return drivers.map(name => {
        const { registration = '', sourceIsoDate = '' } = attempt(() => getRegistration?.(name, isoDate), {});
        return { name, registration, sourceIsoDate, stale: Boolean(registration && sourceIsoDate && sourceIsoDate < isoDate) };
    });
}

const isVagueWindow = window => !(window?.after != null && window?.before != null && window.before - window.after <= WIDE_WINDOW_MINUTES);

function describeDay({ isoDate, day, code, pickups: found }, getDrivers, getRegistration, nameKey) {
    const pickups = [...found.values()].sort((a, b) => a.offset - b.offset);
    const vague = ({ kind, window }) => kind !== 'time' && isVagueWindow(window);
    const precise = pickups.findIndex(pickup => !vague(pickup));
    return {
        isoDate, day, lead: Math.max(precise, 0),
        shelves: [...new Set(pickups.map(pickup => pickup.shelf).filter(shelf => shelf != null))].sort((a, b) => a - b),
        facilities: [...new Map(pickups.filter(pickup => pickup.facility).map(pickup => [nameKey(pickup.facility), pickup.facility])).values()],
        drivers: describeDrivers(code, isoDate, getDrivers, getRegistration),
        pickups
    };
}

const SHORT_WEEKDAYS = ['Nd', 'Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'Sb'];

/** Dni tygodnia (0 = poniedziałek), w które wypada wiersz trasy. Null oznacza codziennie. */
const itemWeekdays = (item, routeWeekdays) => rowTiming(item).weekdays ?? routeWeekdays;

const addressTexts = new WeakMap();

/** Sam adres wiersza do porównania z zapytaniem, bez nazwy placówki. Zapamiętany dla obiektu miejsca z indeksu. */
function addressText(place, item) {
    const cached = addressTexts.get(place);
    if (cached !== undefined) return cached;
    const { label, city, isLab, exact } = place;
    // Without a building number the label may be the facility name, so only the address itself counts.
    const known = isLab ? [label] : exact ? [label, city || 'Warszawa'] : [];
    const text = splitLettersAndDigits(addressKey([...known, item.visit?.address].join(' ')));
    addressTexts.set(place, text);
    return text;
}

/** Liczy z góry teksty do wyszukiwania, żeby pierwsze zapytanie po wczytaniu nie robiło tego samo. */
export function warmSearchTexts(allData, index) {
    for (const item of allData) {
        rowSearchText(item);
        const place = index.get(item);
        if (place) addressText(place, item);
    }
}

/**
 * Model listy wyników: karty najbliższych odbiorów, dni do filtra i karty wybranego dnia. Bez DOM.
 *
 * Gdy zapytanie pasuje do samego adresu, karta obejmuje wszystkie odbiory pod tym adresem, także zapisane inaczej.
 * Gdy pasuje dopiero z nazwą placówki, karta pokazuje tylko trafione odbiory.
 *
 * @param {Array<any>} groups wynik executeSearch
 * @param {{ query: string, index: any, now?: Date, getCategories?: (fileName: string) => string[] } & Record<string, any>} opts
 *   pozostałe pola jak w buildAddressCards
 */
export function createResultCards(groups, { query, now = new Date(), getCategories = () => [], getDrivers, getRegistration, getCrew = () => null, ...opts }) {
    const { index } = opts;
    const once = read => {
        const seen = new Map();
        return (...args) => {
            const key = args.join('\n');
            if (!seen.has(key)) seen.set(key, read(...args));
            return seen.get(key);
        };
    };
    // Drivers and plates do not change the order, so they are read only for the cards that get drawn.
    const build = (list, at = now, dates) => buildAddressCards(list, { ...opts, now: at, dates });
    const categories = new Map(groups.map(group => [String(group.fileName), group.categories]));
    const weekdaysOf = once(fileName => getGroupWeekdays({ categories: categories.get(fileName) ?? getCategories(fileName) }));
    function byRoute(items) {
        const files = new Map();
        for (const item of items) {
            const fileName = String(item.fileName);
            if (!files.has(fileName)) files.set(fileName, { fileName, categories: categories.get(fileName) ?? getCategories(fileName), items: [] });
            files.get(fileName).items.push(item);
        }
        return [...files.values()];
    }

    const terms = queryTerms(query), termTests = terms.map(termTest);
    // A bare number is a building number. „7” in „Próbna 7” ranks above „Próbna 70” and is not found in an hour.
    const numbers = terms.filter(term => /^\d{1,3}\p{L}?$/u.test(term));
    const hasNumber = (text, number) => new RegExp('(?<![\\p{L}\\d])' + number + '(?![\\p{L}\\d])', 'u').test(text);
    /** 0 = trafienie poza adresem, 1 = w adres, 2 = w adres z dokładnym numerem. */
    const matchAddress = (place, item) => {
        const text = addressText(place, item);
        if (!terms.length || !termTests.every(test => test(text))) return 0;
        return numbers.every(number => hasNumber(text, number)) ? 2 : 1;
    };
    const hits = groups.filter(group => !group.routeOnly).flatMap(group => group.items);
    const addressHits = new Map();
    for (const item of hits) {
        const place = index.get(item);
        const level = place && addressHits.get(place.key) !== 2 ? matchAddress(place, item) : 0;
        if (level) addressHits.set(place.key, level);
    }
    const shown = new Set(hits.filter(item => {
        const place = index.get(item);
        if (!addressHits.size || !numbers.length || !place || addressHits.has(place.key)) return true;
        const text = splitLettersAndDigits(addressKey([place.label, place.facility].join(' ')));
        return numbers.every(number => text.includes(number));
    }));
    for (const key of addressHits.keys()) for (const item of index.itemsAt(key)) shown.add(item);

    const order = cards => {
        for (const card of cards) card.addressHit = addressHits.get(card.addressKey) ?? 0;
        return cards.sort((a, b) => b.addressHit - a.addressHit || a.offset - b.offset);
    };
    // Read only by the grouped cards. The list of visits below does not wait for them.
    const nearest = once(() => order(build(byRoute(shown))));

    const isoAfter = days => isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
    const running = new Set();
    for (const item of shown) {
        if (running.size === 7) break;
        if (index.get(item)) for (const day of itemWeekdays(item, weekdaysOf(String(item.fileName))) ?? [0, 1, 2, 3, 4, 5, 6]) running.add(day);
    }

    // Four weeks each way cover two holiday Fridays in a row, before the next pickup and after the previous one.
    const calendar = Array.from({ length: 2 * HOLIDAY_DAYS_AHEAD + 1 }, (_, i) => {
        const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i - HOLIDAY_DAYS_AHEAD);
        return { ahead: i - HOLIDAY_DAYS_AHEAD, isoDate: isoDay(date), weekday: (date.getDay() + 6) % 7, runs: timetableDay(date) };
    });
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const routeOf = once(fileName => {
        const name = String(opts.getRouteName?.(fileName) || fileName), code = extractRouteCodeFromFileName(name);
        return { key: code ? 'code ' + code : 'file ' + fileName, code, title: code ? 'Trasa ' + code : name.replace(/\.(xlsx?|csv)$/i, '') };
    });
    const weekdaysOfItem = item => itemWeekdays(item, weekdaysOf(String(item.fileName))) ?? [0, 1, 2, 3, 4, 5, 6];
    // The hour is only planned. The driver may be late, so a pickup of the last hour still counts.
    const isAhead = ({ offset, pickup }) => offset >= (pickup.kind === 'time' ? -VISIT_PAST_MINUTES : 0);
    const placed = [...shown].filter(item => index.get(item));
    const places = new Set(placed.map(item => index.get(item).key)), single = places.size === 1;

    /**
     * Minuta, od której liczy się odbiór z godziną. Przedział zaczyna się o pierwszej godzinie. Gdy trwa, wąski liczy się
     * jako „teraz”, a szeroki o swoim końcu, tak jak okno „na telefon”. Miniony liczy się od końca.
     */
    function timedMinutes(time, end, minuteNow) {
        if (!end || minuteNow <= time) return { minutes: time, running: false };
        const running = minuteNow <= end.until;
        return { minutes: running && end.until - time <= WIDE_WINDOW_MINUTES ? minuteNow : end.until, running };
    }

    /** Wizyta wiersza w danym dniu kalendarza. */
    function visitOn(item, { ahead, isoDate }) {
        const place = index.get(item), fileName = String(item.fileName), { time, end } = rowTiming(item);
        const found = getItemWindow(item, opts.getRows?.(fileName) || null);
        const window = found && (found.after != null || found.before != null) ? found : null;
        const { minutes, running } = time == null ? { minutes: untimedMinutes(window, ahead === 0 ? nowMinutes : null), running: false }
            : timedMinutes(time, end, nowMinutes - ahead * DAY_MINUTES);
        return {
            isoDate, ahead, offset: ahead * DAY_MINUTES + minutes - nowMinutes, route: routeOf(fileName), place,
            pickup: { kind: time != null ? 'time' : place.isLab ? 'lab' : 'phone', window,
                time: time == null ? '' : clockText(time), until: time == null || !end ? '' : clockText(end.until), open: Boolean(end?.open), running }
        };
    }

    /** Łączy wiersze tej samej wizyty: trasa, adres, dzień i godzina. Placówki, półki i wiersze arkusza się sumują. */
    function mergeVisits(found) {
        const visits = new Map();
        for (const [item, visit] of found) {
            const { route, place, isoDate, pickup } = visit;
            const key = [route.key, place.key, isoDate, pickup.kind, pickup.time, pickup.until, pickup.open, pickup.window?.after, pickup.window?.before].join('\n');
            if (!visits.has(key)) visits.set(key, Object.assign(visit, { key, hit: addressHits.get(place.key) ?? 0, facilities: [], shelves: [], sources: [] }));
            const { facilities, shelves, sources } = visits.get(key), shelf = readShelf(item);
            if (place.facility && !facilities.some(name => addressKey(name) === addressKey(place.facility))) facilities.push(place.facility);
            if (shelf != null && !shelves.includes(shelf)) shelves.push(shelf);
            sources.push({ fileName: String(item.fileName), rowIndex: item.rowIndex });
        }
        return [...visits.values()];
    }

    /**
     * Odbiory po kolei, po jednym wpisie na wizytę. Najpierw trafienia w adres, potem według czasu.
     * Przy jednym adresie są też kolejne tygodnie, a przy wielu każdy odbiór ma tylko najbliższy termin
     * i termin sprzed niecałej godziny. Wybrany dzień jest cały: odbiory po planowanej godzinie stoją na końcu.
     */
    const visits = once(chosen => {
        // Just after midnight a pickup of yesterday evening can still be the current one. isAhead drops the older ones.
        const dates = calendar.filter(({ ahead, isoDate }) => chosen ? isoDate === chosen : ahead >= -1);
        const found = [];
        for (const item of placed) {
            const weekdays = weekdaysOfItem(item);
            for (const date of dates) {
                if (!weekdays.includes(date.runs)) continue;
                const visit = visitOn(item, date);
                if (!chosen && !isAhead(visit)) continue;
                found.push([item, visit]);
                if (!single && visit.offset >= 0) break;
            }
        }
        const list = mergeVisits(found).sort((a, b) => b.hit - a.hit || isAhead(b) - isAhead(a) || a.offset - b.offset);
        // A vague window („po 09:30”) is a worse answer than an hour on the same day.
        for (const key of places.size <= ANSWERED_PLACES ? places : []) {
            const next = list.findIndex(({ place, offset }) => place.key === key && offset >= 0);
            const lead = next < 0 ? -1 : list.findIndex(({ place, ahead, offset, pickup }) => place.key === key && offset >= 0 && ahead === list[next].ahead && (pickup.kind === 'time' || !isVagueWindow(pickup.window)));
            if (lead > next) list.splice(next, 0, ...list.splice(lead, 1));
        }
        return list;
    });

    /**
     * Miejsce odbioru w odpowiedzi dla klienta: „past” miał być przed chwilą, „nearest” albo „next” jest pierwszy przed nami.
     * Przy kilku adresach każdy ma swoją odpowiedź, a przy wielu nie ma jej żaden.
     */
    const roles = once(() => {
        const found = new Map();
        for (const key of places.size <= ANSWERED_PLACES ? places : []) {
            const own = visits('').filter(({ place }) => place.key === key), past = own.filter(({ offset }) => offset < 0);
            for (const visit of past) found.set(visit, 'past');
            const next = own.find(({ offset }) => offset >= 0);
            if (next) found.set(next, past.length ? 'next' : 'nearest');
        }
        return found;
    });

    // Today and the same weekday next week count only when a next pickup falls there. The days between follow the timetable.
    const next = visits('').find(({ offset }) => offset >= 0);
    const dates = new Set(visits('').filter(visit => !single || visit.ahead === 0 || visit === next).map(({ ahead }) => ahead));
    // Today stays in the filter also after its last pickup, for a client who has not seen the driver.
    if (placed.some(item => weekdaysOfItem(item).includes(timetableDay(now)))) dates.add(0);
    const days = Array.from({ length: HOLIDAY_DAYS_AHEAD + 1 }, (_, ahead) => {
        const { day, date } = describeVisitAt(ahead * DAY_MINUTES, now);
        return { isoDate: isoAfter(ahead), day, runs: dates.has(ahead) || (ahead > 0 && ahead < 7 && running.has(timetableDay(date))) };
    }).filter(({ runs }) => runs).map(({ isoDate, day }) => ({ isoDate, day }));

    /** Stałe dni, poprzedni odbiór według planu i święta bez odbioru. Null, gdy wyniki mają więcej niż jeden adres. */
    const habits = once(() => {
        const [next] = visits('');
        if (!single || !next) return null;
        const past = placed.flatMap(item => calendar.filter(({ ahead, runs }) => ahead <= 0 && weekdaysOfItem(item).includes(runs)).map(date => [item, visitOn(item, date)]).filter(([, visit]) => !isAhead(visit)));
        const usual = new Set(placed.flatMap(weekdaysOfItem)), served = new Set(placed.flatMap(item => calendar.filter(({ runs }) => weekdaysOfItem(item).includes(runs)).map(({ isoDate }) => isoDate)));
        return {
            weekdays: [...usual].sort(),
            // A pickup of the last hour leads the list itself. The one before it would only confuse.
            previous: next.offset < 0 ? null : mergeVisits(past).sort((a, b) => b.offset - a.offset)[0] ?? null,
            holidays: calendar.filter(({ ahead, isoDate, weekday, runs }) => ahead >= 0 && ahead <= next.ahead && runs !== weekday && usual.has(weekday) && !served.has(isoDate)).map(({ isoDate }) => isoDate)
        };
    });

    const nearestByKey = once(() => new Map(nearest().map(card => [card.key, card])));
    const sourceKeys = day => day.pickups.flatMap(({ sources }) => sources.map(({ fileName, rowIndex }) => fileName + '\n' + rowIndex));
    const forDay = once(isoDate => {
        const label = days.find(day => day.isoDate === isoDate)?.day;
        if (!label) return [];
        const pickDay = cards => cards.flatMap(card => {
            const day = card.days.find(({ isoDate: date }) => date === isoDate);
            if (!day) return [];
            // The chosen day leads. Every other pickup keeps its next date, so each row is still listed once.
            const taken = new Set(sourceKeys(day));
            const rest = nearestByKey().get(card.key).days.map(other => ({ ...other, lead: 0,
                pickups: other.pickups.filter(({ sources }) => !sources.some(({ fileName, rowIndex }) => taken.has(fileName + '\n' + rowIndex))) }))
                .filter(({ isoDate: date, pickups }) => date !== isoDate && pickups.length);
            return [{ ...card, address: card.address, offset: day.pickups[day.lead].offset, days: [{ ...day, day: label }, ...rest] }];
        });
        if (isoDate === isoAfter(0)) return pickDay(nearest());
        const [year, month, date] = isoDate.split('-').map(Number);
        const weekday = timetableDay(new Date(year, month - 1, date));
        const items = [...shown].filter(item => (itemWeekdays(item, weekdaysOf(String(item.fileName))) ?? [weekday]).includes(weekday));
        // Half past midnight: with the grace window this is the whole day and nothing of the day before.
        return order(pickDay(build(byRoute(items), new Date(year, month - 1, date, 0, SEARCH_RESULTS_TIME_GRACE_MINUTES))));
    });

    return {
        get nearest() { return nearest(); },
        days, forDay, single, visits, habits,
        roleOf: visit => roles().get(visit) ?? '',
        /** Kierowcy z rejestracją na dzień odbioru, a bez nich powód. */
        crewOn(route, isoDate) {
            // A broken schedule must not stop the list, and it is no reason for an alarm.
            let crew = null;
            try { crew = getCrew(route.code, isoDate); } catch { }
            const { status, names } = crew ?? { status: 'unknown', names: [] };
            return { status, drivers: describeDrivers(names.length ? route.code : '', isoDate, () => names, getRegistration) };
        },
        /** Karta z kierowcami i rejestracjami na dni jej odbiorów. */
        withDrivers: card => ({ ...card, address: card.address, days: card.days.map(day => ({ ...day, drivers: describeDrivers(card.route.code, day.isoDate, getDrivers, getRegistration) })) }),
        /** Karty wszystkich tras pod adresem, także spoza wyników. */
        routesAt: once(key => build(byRoute(index.itemsAt(key)))),
        /** „pn–pt”, gdy arkusz nie dzieli odbiorów karty na dni i powtarzają się w dni kursowania trasy. */
        repeats(card) {
            const sources = new Set(card.days.flatMap(sourceKeys));
            const items = index.itemsAt(card.address.key).filter(item => sources.has(item.fileName + '\n' + item.rowIndex));
            if (!items.length || items.some(item => extractItemWeekday(item) != null)) return '';
            const routeDays = items.map(item => itemWeekdays(item, weekdaysOf(String(item.fileName))));
            // The days come from a note: one day needs no line, and rows with different days have no line in common.
            if (items.some(item => rowTiming(item).weekdays) && (routeDays[0]?.length === 1 || new Set(routeDays.map(String)).size > 1)) return '';
            if (routeDays.some(list => !list)) return 'codziennie';
            const list = [...new Set(routeDays.flat())].sort();
            return list.join() === '0,1,2,3,4' ? 'pn–pt' : list.map(day => SHORT_WEEKDAYS[(day + 1) % 7]).join(', ');
        }
    };
}

/**
 * Opis najbliższej wizyty dla karty w trybie godzinowym: „dziś 10:30”, „jutro 08:00” albo „Sb 09:00”.
 *
 * @param {number} offsetMinutes minuty od teraz (ujemne: przed chwilą)
 * @param {Date} now
 * @returns {string}
 */
export function formatNextVisit(offsetMinutes, now) {
    const { day, time } = describeVisitAt(offsetMinutes, now);
    return day + ' ' + time;
}

// The few days around one moment, shared by all rows.
const visitDays = new WeakMap();

/**
 * Dzień i godzina wizyty odległej o `offsetMinutes` od teraz, z datą tego dnia (do grafiku kierowców).
 *
 * @param {number} offsetMinutes
 * @param {Date} now
 * @returns {{ day: string, time: string, date: Date, isoDate: string }}
 */
export function describeVisitAt(offsetMinutes, now) {
    // Offsets count wall-clock minutes, so split them into calendar days and a time of day.
    // Adding milliseconds instead would shift the hour on the weekend the clocks change.
    const total = now.getHours() * 60 + now.getMinutes() + offsetMinutes;
    const days = Math.floor(total / DAY_MINUTES);
    const minuteOfDay = total - days * DAY_MINUTES;
    let known = visitDays.get(now);
    if (!known) visitDays.set(now, known = new Map());
    if (!known.has(days)) {
        const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
        const weekday = SHORT_WEEKDAYS[date.getDay()];
        // A holiday can move a pickup past the coming week, where the weekday alone would mislead.
        const label = days > 7 ? weekday + ' ' + date.getDate() + '.' + String(date.getMonth() + 1).padStart(2, '0') : weekday;
        known.set(days, { day: days === 0 ? 'dziś' : days === 1 ? 'jutro' : label, date, isoDate: isoDay(date) });
    }
    return { ...known.get(days), time: String(Math.floor(minuteOfDay / 60)).padStart(2, '0') + ':' + String(minuteOfDay % 60).padStart(2, '0') };
}

/** Okno odbioru bez godziny z sąsiednich wierszy trasy, zapamiętane dla wiersza. Z godziną albo bez wierszy: null. */
function getItemWindow(item, rows) {
    const timing = rowTiming(item);
    if (timing.time != null || !rows) return null;
    if (timing.rows !== rows) Object.assign(timing, { rows, window: estimateUntimedWindow(rows, item) });
    return timing.window;
}

/**
 * Najbliższa wizyta wiersza trasy: minuty od teraz (ujemne w oknie tolerancji), czy ma godzinę, dzień i datę.
 * Wiersz bez godziny (na telefon) wypada w swoim dniu po wizytach z godziną, a dzisiejszy liczy się do północy.
 *
 * @param {any} item
 * @param {Date} now
 * @param {number[]|null} [routeWeekdays]
 * @returns {{ offset: number, untimed: boolean, day: string, time: string, date: Date }}
 */
export function getVisitTiming(item, now, routeWeekdays = null, rows = null) {
    const untimed = rowTiming(item).time == null;
    const window = getItemWindow(item, rows);
    const offset = computeItemOffsetMinutes(item, now, routeWeekdays, window);
    return { offset, untimed, window, ...describeVisitAt(Math.round(offset), now) };
}

/**
 * Przedział godzin wizyty bez godziny: godzina najbliższego wcześniejszego i późniejszego wiersza
 * tego samego dnia na trasie (wiersze w kolejności z arkusza).
 *
 * @param {Array<{ originalRowIndex: number, cells: any[], sheetName?: string }>} rows
 * @param {any} item
 * @returns {{ after: number|null, before: number|null }}
 */
export function estimateUntimedWindow(rows, item) {
    const list = Array.isArray(rows) ? rows : [];
    const at = list.findIndex(row => row?.originalRowIndex === item?.rowIndex);
    if (at < 0) return { after: null, before: null };
    // Neighbours are read from their own cells (GODZ column), never from the searched row's display text.
    const read = row => ({ ...item, isComplete: true, displayText: '', cells: row.cells, sheetName: row.sheetName ?? item.sheetName });
    const day = extractItemWeekday(item);
    const sameDay = row => extractItemWeekday(read(row)) === day && (row.sheetName ?? item.sheetName) === item.sheetName;
    const timeAt = row => sameDay(row) ? extractItemTimeMinutes(read(row)) : null;
    let after = null, before = null;
    for (let i = at - 1; i >= 0 && after == null; i--) after = timeAt(list[i]);
    for (let i = at + 1; i < list.length && before == null; i++) before = timeAt(list[i]);
    // Rows out of time order give a reversed or empty window (10:50–10:30, 10:30–10:30). It says nothing, so show no hours.
    if (after != null && before != null && after >= before) return { after: null, before: null };
    return { after, before };
}

/**
 * Sortuje grupy wyników wyszukiwania (tras) wg wybranego trybu.
 *
 * @param {Array<any>} groups
 * @param {{
 *   mode?: string,
 *   now?: Date,
 *   formatRouteNameForResults?: (fileName: string) => string
 * }} opts
 * @returns {Array<any>}
 */
export function sortSearchResultGroups(groups, opts = {}) {
    const list = Array.isArray(groups) ? groups.slice() : [];
    const mode = String(opts?.mode || SEARCH_RESULTS_SORT_MODE_ALPHANUM);
    const now = opts?.now instanceof Date ? opts.now : new Date();
    const formatRouteNameForResults = typeof opts?.formatRouteNameForResults === 'function'
        ? opts.formatRouteNameForResults
        : (fileName) => String(fileName || '');

    const collator = new Intl.Collator('pl', { numeric: true, sensitivity: 'base' });
    // A better match stays above a weaker one in both modes: an exact route code, a partial code, then the rest.
    const rankOf = (group) => Number(group?.rank) || 0;

    const getSortLabel = (group) => formatRouteNameForResults(String(group?.fileName || ''));
    const getSortCode = (group) => {
        const label = getSortLabel(group);
        const withoutPrefix = label.replace(/^trasa\s+/i, '').trim();
        return withoutPrefix || label;
    };
    /**
     * Określa priorytet sortowania dla kodu trasy.
     * W trybie alfanumerycznym preferujemy najpierw kody zaczynające się od cyfr (np. 1, 2, 11, 12/H),
     * a dopiero potem kody zaczynające się od liter (np. I, J, O, S-5).
     *
     * @param {string} code
     * @returns {number}
     */
    const getAlphanumSortBucket = (code) => {
        const c = String(code || '').trim();
        if (!c) return 2;
        if (/^\d/.test(c)) return 0;
        if (/^[A-Za-zĄĆĘŁŃÓŚŹŻ]/.test(c)) return 1;
        return 2;
    };

    if (mode === SEARCH_RESULTS_SORT_MODE_TIME) {
        const meta = new Map();
        for (const g of list) {
            const timeMeta = computeGroupClosestTimeHit(g, now);
            const sortedItems = sortGroupItemsByNextTime(Array.isArray(g?.items) ? g.items : [], now, getGroupWeekdays(g));
            const nextVisitLabel = timeMeta.offset == null ? undefined : formatNextVisit(timeMeta.offset, now);
            meta.set(g, { key: timeMeta.key, group: { ...g, items: sortedItems, nextVisitLabel } });
        }

        const sortedGroups = list.slice().sort((a, b) => {
            if (rankOf(a) !== rankOf(b)) return rankOf(a) - rankOf(b);
            const ma = meta.get(a) || { key: Number.POSITIVE_INFINITY };
            const mb = meta.get(b) || { key: Number.POSITIVE_INFINITY };
            if (ma.key !== mb.key) return ma.key - mb.key;
            return collator.compare(getSortLabel(a), getSortLabel(b));
        });

        return sortedGroups.map((g) => (meta.get(g)?.group ?? g));
    }

    // The „next visit” line belongs to the time mode only.
    for (let i = 0; i < list.length; i++) {
        if (list[i]?.nextVisitLabel !== undefined) list[i] = { ...list[i], nextVisitLabel: undefined };
    }
    list.sort((a, b) => {
        if (rankOf(a) !== rankOf(b)) return rankOf(a) - rankOf(b);
        const la = getSortCode(a);
        const lb = getSortCode(b);
        const ba = getAlphanumSortBucket(la);
        const bb = getAlphanumSortBucket(lb);
        if (ba !== bb) return ba - bb;
        return collator.compare(la, lb);
    });

    return list;
}

// Kompletność danych trasy: kropka przy nazwie trasy w wynikach.

const DATA_WEIGHTS = { address: 0.5, time: 0.3, name: 0.2 };

/**
 * Ocenia cały arkusz trasy, a nie tylko znalezione odbiory.
 *
 * Każdy odbiór powinien mieć rozpoznany adres z numerem (albo laboratorium), poprawną godzinę i nazwę placówki.
 * Półka, uwagi, notatki i odbiór na telefon bez godziny to nie braki. Poziom 0 ma tylko arkusz spoza wzorca,
 * więc trasa z samymi brakami zawsze stoi wyżej.
 *
 * @param {Array<any>} items wszystkie wiersze jednego pliku z allData
 * @param {{ get: (item: any) => any }} index wynik buildAddressIndex
 * @param {{ skippedSheets?: string[] }|null} [model]
 * @returns {{ level: 0|1|2|3|4, issues: string[] }} issues: czego brakuje; 0 = czerwona, 4 = jasnozielona
 */
export function describeRouteData(items, index, model = null) {
    const headers = items[0]?.headerMap;
    if (headers?.GODZ == null || (headers.ADRES == null && headers.NAZWA_PLACOWKI == null)) {
        return { level: 0, issues: ['układ arkusza zgodny z wzorcem'] };
    }
    const lost = { address: 0, time: 0, name: 0 };
    const count = { address: 0, number: 0, time: 0, name: 0 };
    let visits = 0, timed = 0, untimed = 0;
    for (const item of items) {
        const hour = String(item.cells[headers.GODZ] ?? '').trim();
        const hasTime = parseTimeToMinutes(hour) != null;
        const place = index.get(item);
        const read = key => String(item.cells[headers[key]] ?? '').trim().replace(/^[-–—]$/, '');
        const note = read('NAZWA_PLACOWKI');
        // „Przerwa” with an hour is not a pickup. An hour with nothing beside it is a pickup without its place.
        if (!read('ADRES') && note ? !place || !placeText(note) : !place && !hasTime) continue;
        visits++;
        const address = item.visit?.address;
        if (!place?.exact && !place?.isLab) {
            lost.address += address ? 0.5 : 1;
            count[address ? 'number' : 'address']++;
        }
        // Without an address the label is the facility name itself.
        if (!place || !(place.isLab || place.facility || (!place.exact && !address))) { lost.name++; count.name++; }
        if (hasTime) timed++;
        else if (hour && !/^[-–—]$|tel/i.test(hour)) { lost.time++; count.time++; }
        else if (!place?.isLab) untimed++;
    }
    if (!visits) return { level: 0, issues: ['odbiory w arkuszu'] };
    // Single pickups on call are normal. A route without any hour gives nothing to estimate them from.
    const noHours = !timed && untimed > 0;
    if (noHours) lost.time += untimed;
    const score = 1 - Object.entries(DATA_WEIGHTS).reduce((sum, [field, weight]) => sum + weight * lost[field] / visits, 0);
    const of = number => ': ' + number + ' z ' + visits + ' odbiorów';
    const issues = [
        count.address && 'adres' + of(count.address), count.number && 'numer budynku' + of(count.number),
        noHours && 'godziny odbiorów', count.time && 'poprawna godzina' + of(count.time), count.name && 'nazwa placówki' + of(count.name)
    ].filter(Boolean);
    let level = score >= 0.96 ? 4 : score >= 0.8 ? 3 : score >= 0.6 ? 2 : 1;
    if (headers.ADRES == null || headers.NAZWA_PLACOWKI == null) {
        level = Math.min(level, 3);
        issues.push('osobna kolumna ' + (headers.ADRES == null ? 'ADRES' : 'PLACÓWKA'));
    }
    if (model?.skippedSheets?.length) {
        level = Math.min(level, 2);
        issues.push('odbiory z niewczytanych zakładek: ' + model.skippedSheets.join(', '));
    }
    return { level, issues };
}
