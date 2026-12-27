import { buildDriverId, normalizeFilterValue } from './calendar.js';
import { buildNormalizedDriverLookupKey } from '../../core/utils.js';

/**
 * Filtr kierowcy bez względu na polskie znaki, łącznik i kolejność: „Jan Kowal” znajduje wiersz „Kowal Jan”.
 * Każde wpisane słowo ma być częścią nazwy, a przy kilku słowach początkiem osobnego członu.
 *
 * @param {string} filter
 * @returns {(driverName: string) => boolean}
 */
function driverMatcher(filter) {
    const needle = buildNormalizedDriverLookupKey(filter);
    if (!needle) return () => !normalizeFilterValue(filter);
    const words = needle.split(' ').sort((a, b) => b.length - a.length);
    return driverName => {
        const name = buildNormalizedDriverLookupKey(driverName);
        if (name.includes(needle)) return true;
        const parts = name.split(' ');
        return words.length > 1 && words.every(word => {
            const at = parts.findIndex(part => part.startsWith(word));
            if (at >= 0) parts.splice(at, 1);
            return at >= 0;
        });
    };
}

/**
 * Zwraca etykietę sekcji dla kategorii trasy lub kodu specjalnego.
 *
 * @param {'STANDARD'|'WIECZOREK'|'SOBOTA'|'NIEDZIELA'|'MARKER'} category
 * @returns {string}
 */
function getFilterSectionLabel(category) {
    switch (category) {
        case 'WIECZOREK':
            return 'Wieczorki';
        case 'SOBOTA':
            return 'Soboty';
        case 'NIEDZIELA':
            return 'Niedziele';
        case 'MARKER':
            return 'Kody specjalne';
        case 'STANDARD':
        default:
            return 'Standard';
    }
}

/**
 * Porządkuje kody tras/symboli w menu w sposób przyjazny dla operatora.
 *
 * @param {string} left
 * @param {string} right
 * @returns {number}
 */
function compareFilterCodes(left, right) {
    return String(left || '').localeCompare(String(right || ''), 'pl', {
        numeric: true,
        sensitivity: 'base'
    });
}

/**
 * Sprawdza, czy kod z komórki spełnia aktywny warunek filtra trasy.
 *
 * Tryb:
 * - `contains` jest używany podczas ręcznego wpisywania tekstu,
 * - `exact` jest używany po wyborze gotowego badge z dropdownu.
 *
 * @param {string} code
 * @param {string} mode
 * @param {string} routeNeedle
 * @returns {boolean}
 */
function matchesRouteFilter(code, routeNeedle, mode) {
    const normalizedCode = normalizeFilterValue(code);
    if (!routeNeedle) return true;
    if (mode === 'exact') return normalizedCode === routeNeedle;
    return normalizedCode.includes(routeNeedle);
}

/**
 * Buduje sekcje dla dropdownu tras i kodów specjalnych na podstawie aktualnego modelu widoku.
 *
 * @returns {Array<{ key: string, label: string, items: Array<{ kind: 'route'|'marker', code: string, category: string, meaning: string }> }>}
 */
export function buildRouteDropdownSections(state, markerMeanings) {
    const rows = Array.isArray(state?.viewModel?.rows) ? state.viewModel.rows : [];
    const routeNeedle = normalizeFilterValue(state.routeFilter);
    const grouped = new Map([
        ['STANDARD', []],
        ['WIECZOREK', []],
        ['SOBOTA', []],
        ['NIEDZIELA', []],
        ['MARKER', []]
    ]);
    const seen = new Set();

    for (const row of rows) {
        const cells = Array.isArray(row?.cells) ? row.cells : [];
        for (const cell of cells) {
            const tokens = Array.isArray(cell?.tokens) ? cell.tokens : [];
            for (const token of tokens) {
                const kind = token?.kind === 'marker' ? 'marker' : 'route';
                const code = String(token?.code ?? '').trim();
                if (!code) continue;
                const meaning = kind === 'marker'
                    ? String(
                        markerMeanings?.[code]
                        ?? markerMeanings?.[String(code || '').toUpperCase()]
                        ?? markerMeanings?.[String(code || '').toLowerCase()]
                        ?? markerMeanings?.[`${String(code || '').slice(0, 1).toUpperCase()}${String(code || '').slice(1).toLowerCase()}`]
                        ?? ''
                    ).trim()
                    : '';
                const haystack = `${code} ${meaning}`.trim();
                if (routeNeedle && !normalizeFilterValue(haystack).includes(routeNeedle)) continue;
                const normalizedKey = `${kind}:${normalizeFilterValue(code)}`;
                if (seen.has(normalizedKey)) continue;
                seen.add(normalizedKey);

                if (kind === 'marker') {
                    grouped.get('MARKER')?.push({
                        kind,
                        code,
                        category: 'MARKER',
                        meaning
                    });
                    continue;
                }

                const category = String(token?.category || 'STANDARD').trim() || 'STANDARD';
                if (!grouped.has(category)) grouped.set(category, []);
                grouped.get(category)?.push({
                    kind,
                    code,
                    category,
                    meaning: ''
                });
            }
        }
    }

    const order = ['STANDARD', 'WIECZOREK', 'SOBOTA', 'NIEDZIELA', 'MARKER'];
    return order
        .map((category) => {
            const items = Array.isArray(grouped.get(category)) ? grouped.get(category) : [];
            items.sort((left, right) => compareFilterCodes(left.code, right.code));
            return {
                key: category,
                label: getFilterSectionLabel(/** @type {'STANDARD'|'WIECZOREK'|'SOBOTA'|'NIEDZIELA'|'MARKER'} */ (category)),
                items
            };
        })
        .filter(section => section.items.length > 0);
}

/**
 * Buduje listę kierowców widocznych dla aktualnego kontekstu filtrów.
 *
 * @returns {Array<{ driverId: string, driverName: string }>}
 */
export function buildDriverDropdownItems(state) {
    const rows = Array.isArray(state?.viewModel?.rows) ? state.viewModel.rows : [];
    const matches = driverMatcher(state.driverFilter);
    const out = [];
    const seen = new Set();

    for (const row of rows) {
        const driverName = String(row?.driverName ?? '').trim();
        const driverId = String(row?.driverId ?? '').trim() || buildDriverId(driverName);
        if (!driverName || seen.has(driverId)) continue;
        if (!matches(driverName)) continue;
        seen.add(driverId);
        out.push({ driverId, driverName });
    }

    out.sort((left, right) => left.driverName.localeCompare(right.driverName, 'pl', { sensitivity: 'base' }));
    return out;
}

/**
 * Nakłada filtry widoku na aktualny model miesiąca.
 *
 * @returns {{
 *   days: Array<{ isoDate: string, day: number, weekday: number, isWeekend: boolean, isToday: boolean }>,
 *   rows: Array<{
 *     driverName: string,
 *     driverId: string,
 *     isSelectedDriver: boolean,
 *     cells: Array<{
 *       isoDate: string,
 *       isWeekend: boolean,
 *       isToday: boolean,
 *       isSelectedDay: boolean,
 *       isIntersection: boolean,
 *       isRouteMatch: boolean,
 *       isDimmedByRouteFilter: boolean,
 *       tokens: any[],
 *       title: string
 *     }>
 *   }>,
 *   totalDrivers: number,
 *   visibleDrivers: number
 * }}
 */
export function applyScheduleFilters(state, todayIso) {
    const monthTable = state.monthTable;
    const emptyView = { days: [], rows: [], totalDrivers: 0, visibleDrivers: 0 };
    if (!monthTable || !Array.isArray(monthTable.days) || !Array.isArray(monthTable.rows)) return emptyView;

    const matchesDriver = driverMatcher(state.driverFilter);
    const routeNeedle = normalizeFilterValue(state.routeFilter);

    const days = monthTable.days.map(day => ({
        isoDate: String(day?.isoDate || ''),
        day: Number(day?.day || 0),
        weekday: Number(day?.weekday || 0),
        isWeekend: Boolean(day?.isWeekend),
        isToday: String(day?.isoDate || '') === todayIso
    }));

    const rows = [];
    for (const rawRow of monthTable.rows) {
        const driverName = String(rawRow?.driverName ?? '').trim();
        const driverId = buildDriverId(driverName);
        if (!driverName) continue;

        if (!matchesDriver(driverName)) continue;

        const rawCells = Array.isArray(rawRow?.cells) ? rawRow.cells : [];
        const cells = rawCells.map((cell, index) => {
            const isoDate = String(cell?.isoDate || days[index]?.isoDate || '');
            const tokens = Array.isArray(cell?.tokens) ? cell.tokens.filter(Boolean) : [];
            const tokenCodes = tokens.map(token => String(token?.code ?? '').trim()).filter(Boolean);
            const routeMatch = !routeNeedle || tokenCodes.some(code => matchesRouteFilter(code, routeNeedle, state.routeFilterMode));
            const title = tokenCodes.join(' / ');
            const isSelectedDay = state.selectedIsoDate === isoDate;
            const isSelectedDriver = state.selectedDriverId && state.selectedDriverId === driverId;

            return {
                isoDate,
                isWeekend: Boolean(days[index]?.isWeekend),
                isToday: Boolean(days[index]?.isToday),
                isSelectedDay,
                isIntersection: isSelectedDay && isSelectedDriver,
                isRouteMatch: routeMatch,
                isDimmedByRouteFilter: Boolean(routeNeedle) && !routeMatch,
                tokens,
                title
            };
        });

        const rowMatchesRoute = !routeNeedle || cells.some(cell => cell.isRouteMatch);
        if (!rowMatchesRoute) continue;

        rows.push({
            driverName,
            driverId,
            isSelectedDriver: state.selectedDriverId === driverId,
            cells
        });
    }

    return {
        days,
        rows,
        totalDrivers: monthTable.rows.length,
        visibleDrivers: rows.length
    };
}
