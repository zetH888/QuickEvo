// @ts-check
/**
 * Parsuje `YYYY-MM` do części liczbowych.
 *
 * @param {unknown} ym
 * @returns {{ year: number, month: number, key: string } | null}
 */
export function parseYearMonth(ym) {
    const raw = String(ym ?? '').trim();
    const m = raw.match(/^(\d{4})-(\d{2})$/);
    if (!m) return null;
    const year = Number(m[1]);
    const month = Number(m[2]);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
    if (!Number.isInteger(month) || month < 1 || month > 12) return null;
    return { year, month, key: `${year}-${String(month).padStart(2, '0')}` };
}

/**
 * Buduje datę ISO `YYYY-MM-DD`.
 *
 * @param {number} year
 * @param {number} month
 * @param {number} day
 * @returns {string}
 */
export function buildIsoDate(year, month, day) {
    const y = Number(year);
    const m = Number(month);
    const d = Number(day);
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return '';
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Normalizuje wartość tekstową do porównań filtrów.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeFilterValue(value) {
    return String(value ?? '')
        .trim()
        .toLocaleLowerCase('pl-PL')
        .replace(/\s+/g, ' ');
}

/**
 * Sprawdza, czy string ma format ISO `YYYY-MM-DD`.
 *
 * @param {unknown} value
 * @returns {string|null}
 */
export function coerceIsoDate(value) {
    const raw = String(value ?? '').trim();
    if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
    return raw;
}

/**
 * Tworzy stabilny identyfikator kierowcy na potrzeby zaznaczenia wiersza.
 *
 * @param {unknown} driverName
 * @returns {string}
 */
export function buildDriverId(driverName) {
    return normalizeFilterValue(driverName).replace(/\s+/g, '-');
}

/**
 * Skraca nazwę kierowcy do formatu mobilnego `Nazwisko I.`.
 *
 * @param {unknown} driverName
 * @returns {string}
 */
export function formatCompactDriverName(driverName) {
    const safeName = String(driverName ?? '').replace(/\s+/g, ' ').trim();
    if (!safeName) return '';

    const tokens = safeName.split(' ').filter(Boolean);
    if (tokens.length <= 1) return safeName;

    const surname = String(tokens[0] || '').trim();
    const firstGiven = String(tokens[1] || '').trim();
    if (!surname || !firstGiven) return safeName;
    return `${surname} ${firstGiven.charAt(0).toLocaleUpperCase('pl-PL')}.`;
}

/**
 * Formatuje label dnia do headera i statusu toolbaru.
 *
 * @param {Intl.DateTimeFormat} dtfWeekday
 * @param {string} isoDate
 * @returns {{ weekday: string, date: string, fullLabel: string }}
 */
export function formatDayHeaderParts(dtfWeekday, isoDate) {
    const iso = coerceIsoDate(isoDate);
    if (!iso) return { weekday: '', date: '', fullLabel: 'Wybrano: brak' };
    const year = Number(iso.slice(0, 4));
    const month = Number(iso.slice(5, 7));
    const day = Number(iso.slice(8, 10));
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
        return { weekday: '', date: '', fullLabel: 'Wybrano: brak' };
    }
    const dateObj = new Date(year, month - 1, day);
    const weekday = dtfWeekday.format(dateObj);
    const date = `${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}`;
    return {
        weekday,
        date,
        fullLabel: `Wybrano: ${weekday} ${date}`
    };
}

/**
 * Sprawdza, czy przekazane `ym` odpowiada dzisiejszemu miesiącowi.
 *
 * @param {string} ym
 * @returns {boolean}
 */
export function isCurrentMonthKey(ym) {
    const meta = parseYearMonth(ym);
    if (!meta) return false;
    const now = new Date();
    return meta.year === now.getFullYear() && meta.month === (now.getMonth() + 1);
}
