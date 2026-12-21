import * as utils from '../core/utils.js';
import { fuzzyNormalizeText } from '../core/utils.js';

export function normalizeDriverDisplayName(value) {
    return utils.normalizeDriverDisplayName(value);
}

/**
 * Zwraca nazwisko kierowcy na podstawie danych z grafiku.
 *
 * Zgodnie z założeniem widoku pierwszy człon w grafiku jest źródłem prawdy
 * dla nazwiska i to po nim sortujemy oraz grupujemy kafelki.
 *
 * @param {string} driverName
 * @returns {string}
 */
function getDriverSurnameFromScheduleName(driverName) {
    const normalized = normalizeDriverDisplayName(driverName);
    if (!normalized) return '';
    const [surname = ''] = normalized.split(' ');
    return surname.trim();
}

/**
 * Buduje klucz sortowania kierowcy po nazwisku, a następnie po pełnej nazwie.
 *
 * @param {string} driverName
 * @returns {string}
 */
export function buildDriverSurnameSortKey(driverName) {
    const normalized = normalizeDriverDisplayName(driverName);
    const surname = getDriverSurnameFromScheduleName(normalized);
    const surnameKey = fuzzyNormalizeText(surname);
    const fullKey = fuzzyNormalizeText(normalized);
    return `${surnameKey}||${fullKey}`;
}

/**
 * Wyznacza literę sekcji alfabetycznej na podstawie nazwiska kierowcy.
 *
 * @param {string} driverName
 * @returns {string}
 */
export function buildDriverSectionLetter(driverName) {
    const surname = getDriverSurnameFromScheduleName(driverName);
    const normalized = fuzzyNormalizeText(surname);
    const letter = String(normalized.charAt(0) || '').toUpperCase();
    return /^[A-Z]$/.test(letter) ? letter : '#';
}

/**
 * Normalizuje listę dzisiejszych tokenów grafiku widocznych w kafelku kierowcy.
 *
 * Zachowujemy kolejność z komórki grafiku, ale usuwamy duplikaty powstałe przy
 * składaniu modelu z kilku źródeł.
 *
 * @param {Array<{ kind?: 'route'|'marker', code?: string, isoDate?: string, category?: string, isAvailable?: boolean, meaning?: string }>} tokens
 * @returns {Array<{ kind: 'route'|'marker', code: string, isoDate: string, category?: string, isAvailable?: boolean, meaning?: string }>}
 */
export function normalizeDriverTileScheduleTokens(tokens) {
    const list = Array.isArray(tokens) ? tokens : [];
    const normalized = [];
    const seen = new Set();

    for (const token of list) {
        const kind = token?.kind === 'marker' ? 'marker' : 'route';
        const code = String(token?.code ?? '').trim();
        const isoDate = String(token?.isoDate ?? '').trim();
        const category = kind === 'route' ? String(token?.category ?? '').trim().toUpperCase() : '';
        const meaning = kind === 'marker' ? String(token?.meaning ?? '').trim() : '';
        const isAvailable = kind === 'route' ? token?.isAvailable !== false : false;
        if (!code) continue;

        const identity = `${kind}:${code}:${isoDate}:${category}:${isAvailable ? '1' : '0'}:${meaning}`;
        if (seen.has(identity)) continue;
        seen.add(identity);

        normalized.push(kind === 'marker'
            ? Object.freeze({ kind, code, isoDate, meaning })
            : Object.freeze({ kind, code, isoDate, category, isAvailable }));
    }

    return normalized;
}

export function buildDriverTileModel(label, phones, registration, roleCategory = '', roleNote = '', todayScheduleTokens = []) {
    const nextTodayScheduleTokens = normalizeDriverTileScheduleTokens(todayScheduleTokens);
    const nextRegistrationInfo = normalizeDriverTileRegistrationInfo(registration);

    return {
        label: normalizeDriverDisplayName(label),
        phones: Array.isArray(phones)
            ? phones.map((phone) => ({
                phoneDisplay: String(phone?.phoneDisplay ?? '').trim(),
                phoneHref: String(phone?.phoneHref ?? '').trim()
            })).filter((phone) => phone.phoneDisplay)
            : [],
        registration: nextRegistrationInfo.registration,
        registrationInfo: nextRegistrationInfo,
        hasContact: Array.isArray(phones) && phones.length > 0,
        roleCategory: String(roleCategory ?? '').trim(),
        roleNote: String(roleNote ?? '').trim(),
        todayScheduleTokens: nextTodayScheduleTokens
    };
}

/**
 * Normalizuje metadane rejestracji widoczne w kafelku kierowcy.
 *
 * @param {unknown} registrationInfo
 * @returns {{ registration: string, sourceIsoDate: string, age: number | null, tooltipText: string, tooltipTone: string, ariaLabel: string }}
 */
export function normalizeDriverTileRegistrationInfo(registrationInfo) {
    const isObject = registrationInfo && typeof registrationInfo === 'object';
    const normalized = {
        registration: isObject
            ? String(registrationInfo?.registration ?? '').trim()
            : String(registrationInfo ?? '').trim(),
        sourceIsoDate: isObject ? String(registrationInfo?.sourceIsoDate ?? '').trim() : '',
        age: registrationInfo?.age ?? null,
        tooltipText: isObject ? String(registrationInfo?.tooltipText ?? '').trim() : '',
        tooltipTone: isObject ? String(registrationInfo?.tooltipTone ?? '').trim() : '',
        ariaLabel: isObject ? String(registrationInfo?.ariaLabel ?? '').trim() : ''
    };

    if (normalized.tooltipTone !== 'current' && normalized.tooltipTone !== 'stale') {
        normalized.tooltipTone = normalized.tooltipText ? 'current' : '';
    }

    return normalized;
}

/**
 * Wybiera lepszy wariant metadanych rejestracji przy scalaniu duplikatów kafelków.
 *
 * Preferowany jest wariant:
 * - z niepustą rejestracją,
 * - oznaczony jako aktualny,
 * - z nowszą datą źródłową.
 *
 * @param {unknown} currentInfo
 * @param {unknown} nextInfo
 * @returns {{ registration: string, sourceIsoDate: string, tooltipText: string, tooltipTone: string, ariaLabel: string }}
 */
function choosePreferredDriverTileRegistrationInfo(currentInfo, nextInfo) {
    const current = normalizeDriverTileRegistrationInfo(currentInfo);
    const next = normalizeDriverTileRegistrationInfo(nextInfo);

    if (!current.registration) return next;
    if (!next.registration) return current;

    const currentRank = current.tooltipTone === 'current' ? 2 : 1;
    const nextRank = next.tooltipTone === 'current' ? 2 : 1;
    if (nextRank > currentRank) return next;
    if (currentRank > nextRank) return current;
    if (next.sourceIsoDate > current.sourceIsoDate) return next;
    return current;
}

/**
 * Scala zduplikowane modele kafelków kierowców po tej samej, znormalizowanej nazwie.
 *
 * Dzięki temu widok `KIEROWCY` pozostaje odporny na duplikaty pochodzące
 * z różnych grafików lub wariantów zapisu tej samej osoby.
 *
 * @param {Array<{ label?: string, phones?: Array<{ phoneDisplay?: string, phoneHref?: string }>, registration?: string, registrationInfo?: { registration?: string, sourceIsoDate?: string, tooltipText?: string, tooltipTone?: string, ariaLabel?: string }, roleCategory?: string, roleNote?: string, todayScheduleTokens?: Array<{ kind?: 'route'|'marker', code?: string, isoDate?: string, category?: string, isAvailable?: boolean, meaning?: string }> }>} items
 * @returns {Array<{ label: string, phones: Array<{ phoneDisplay: string, phoneHref: string }>, registration: string, registrationInfo: { registration: string, sourceIsoDate: string, tooltipText: string, tooltipTone: string, ariaLabel: string }, hasContact: boolean, roleCategory: string, roleNote: string, todayScheduleTokens: Array<{ kind: 'route'|'marker', code: string, isoDate: string, category?: string, isAvailable?: boolean, meaning?: string }> }>}
 */
export function dedupeDriverTileModels(items) {
    const list = Array.isArray(items) ? items : [];
    const mergedByLabel = new Map();

    for (const item of list) {
        const nextModel = buildDriverTileModel(
            item?.label,
            item?.phones,
            item?.registration,
            item?.roleCategory,
            item?.roleNote,
            item?.todayScheduleTokens
        );
        const label = String(nextModel?.label ?? '').trim();
        if (!label) continue;

        const currentModel = mergedByLabel.get(label);
        if (!currentModel) {
            mergedByLabel.set(label, nextModel);
            continue;
        }

        const phonesByIdentity = new Map();
        for (const phone of [...currentModel.phones, ...nextModel.phones]) {
            const phoneDisplay = String(phone?.phoneDisplay ?? '').trim();
            const phoneHref = String(phone?.phoneHref ?? '').trim();
            const phoneIdentity = `${phoneDisplay}::${phoneHref}`;
            if (!phoneDisplay || phonesByIdentity.has(phoneIdentity)) continue;
            phonesByIdentity.set(phoneIdentity, { phoneDisplay, phoneHref });
        }

        mergedByLabel.set(label, buildDriverTileModel(
            label,
            Array.from(phonesByIdentity.values()),
            choosePreferredDriverTileRegistrationInfo(currentModel.registrationInfo, nextModel.registrationInfo),
            currentModel.roleCategory || nextModel.roleCategory,
            currentModel.roleNote || nextModel.roleNote,
            normalizeDriverTileScheduleTokens([
                ...currentModel.todayScheduleTokens,
                ...nextModel.todayScheduleTokens
            ])
        ));
    }

    return Array.from(mergedByLabel.values());
}

/**
 * Rozdziela nazwę kierowcy na dwa wiersze:
 * - pierwszy wiersz: nazwisko,
 * - drugi wiersz: pozostałe człony (najczęściej imię).
 *
 * @param {string} driverName
 * @returns {{ surname: string, givenNames: string }}
 */
export function splitDriverNameForTile(driverName) {
    const normalized = normalizeDriverDisplayName(driverName);
    if (!normalized) return { surname: '', givenNames: '' };
    const [surname = '', ...rest] = normalized.split(' ');
    return {
        surname: surname.trim(),
        givenNames: rest.join(' ').trim()
    };
}

/**
 * Zwraca modyfikator rozmiaru typografii dla nazwy kierowcy tak,
 * aby utrzymać jednolitą szerokość kafelków bez łamania słów.
 *
 * @param {string} driverName
 * @returns {''|'qe-driver-tile__title--compact'|'qe-driver-tile__title--dense'}
 */
export function getDriverTileNameSizeModifier(driverName) {
    const { surname, givenNames } = splitDriverNameForTile(driverName);
    const longestLineLength = Math.max(
        String(surname || '').length,
        String(givenNames || '').length
    );

    if (longestLineLength >= 19) return 'qe-driver-tile__title--dense';
    if (longestLineLength >= 16) return 'qe-driver-tile__title--compact';
    return '';
}

/**
 * Czyści numer telefonu do postaci przeznaczonej do schowka.
 *
 * Zachowuje wyłącznie cyfry oraz ewentualny wiodący znak `+`.
 *
 * @param {string} phoneDisplay
 * @returns {string}
 */
export function normalizePhoneForClipboard(phoneDisplay) {
    const raw = String(phoneDisplay ?? '').trim();
    if (!raw) return '';
    const hasLeadingPlus = raw.startsWith('+');
    const digitsOnly = raw.replace(/\D+/g, '');
    if (!digitsOnly) return hasLeadingPlus ? '+' : '';
    return hasLeadingPlus ? `+${digitsOnly}` : digitsOnly;
}

/**
 * Buduje bieżącą datę w formacie ISO (`YYYY-MM-DD`) bez zależności od stref.
 *
 * @param {Date} [date]
 * @returns {string}
 */
export function buildTodayIsoDate(date = new Date()) {
    const safeDate = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
    return `${safeDate.getFullYear()}-${String(safeDate.getMonth() + 1).padStart(2, '0')}-${String(safeDate.getDate()).padStart(2, '0')}`;
}

/**
 * Formatuje datę ISO do krótkiej, czytelnej postaci dla tooltipa.
 *
 * @param {string} isoDate
 * @returns {string}
 */
function formatDriverRegistrationTooltipDate(isoDate) {
    const safeIsoDate = String(isoDate ?? '').trim();
    const match = safeIsoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return safeIsoDate;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return safeIsoDate;

    const monthNamesGenitive = [
        'Stycznia',
        'Lutego',
        'Marca',
        'Kwietnia',
        'Maja',
        'Czerwca',
        'Lipca',
        'Sierpnia',
        'Września',
        'Października',
        'Listopada',
        'Grudnia'
    ];
    const weekdayShortNames = ['Nd', 'Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'Sb'];
    const date = new Date(year, month - 1, day);
    if (Number.isNaN(date.getTime())) return safeIsoDate;

    const monthLabel = monthNamesGenitive[month - 1] || `${month}`;
    const weekdayLabel = weekdayShortNames[date.getDay()] || '';
    return `${day} ${monthLabel} ${year}${weekdayLabel ? ` (${weekdayLabel})` : ''}`;
}

/**
 * Sprawdza, czy dzień jest roboczy: pn–pt poza świętami ustawowymi w Polsce.
 *
 * @param {Date} date północ UTC
 * @returns {boolean}
 */
function isWorkingDay(date) {
    if (date.getUTCDay() % 6 === 0) return false;
    if (['1-1', '1-6', '5-1', '5-3', '8-15', '11-1', '11-11', '12-24', '12-25', '12-26']
        .includes(`${date.getUTCMonth() + 1}-${date.getUTCDate()}`)) return false;
    // Niedziela wielkanocna (algorytm Meeusa). Ruchome święta w dni powszednie: poniedziałek i Boże Ciało.
    const year = date.getUTCFullYear();
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
    const e = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - d - (c % 4)) % 7;
    const f = d + e - 7 * Math.floor((a + 11 * d + 22 * e) / 451) + 114;
    const easter = Date.UTC(year, Math.floor(f / 31) - 1, (f % 31) + 1);
    const daysAfterEaster = (date.getTime() - easter) / 86400000;
    return daysAfterEaster !== 1 && daysAfterEaster !== 60;
}

/**
 * Wiek wpisu rejestracji jako stopień koloru, wspólny dla wszystkich widoków.
 * Liczą się dni robocze, które minęły od wpisu, więc wpis z piątku jest w poniedziałek aktualny.
 *
 * Stopnie: 0 = z dziś, 1 = sprzed 1 dnia roboczego, 2 = 2–4, 3 = 5–9, 4 = 10 i więcej.
 * Od stopnia 2 wpis jest nieaktualny. Kolory: `.qe-plate-age[data-age]` w drivers.css.
 *
 * @param {string} sourceIsoDate dzień wpisu
 * @param {string} [todayIsoDate]
 * @returns {number | null} null, gdy dzień wpisu jest nieznany
 */
export function getRegistrationAge(sourceIsoDate, todayIsoDate = buildTodayIsoDate()) {
    const day = new Date(`${sourceIsoDate}T00:00:00Z`);
    const today = new Date(`${todayIsoDate}T00:00:00Z`);
    if (Number.isNaN(day.getTime()) || Number.isNaN(today.getTime())) return null;
    let workingDays = 0;
    while (day < today && workingDays < 10) {
        day.setUTCDate(day.getUTCDate() + 1);
        if (isWorkingDay(day)) workingDays += 1;
    }
    if (workingDays < 2) return workingDays;
    if (workingDays < 5) return 2;
    return workingDays < 10 ? 3 : 4;
}

/**
 * Buduje model prezentacyjny rejestracji kierowcy, wspólny dla wszystkich widoków.
 *
 * Wiek wpisu jest liczony do realnego dnia dzisiejszego (`getRegistrationAge`):
 * - wpis z dziś, z przyszłości albo sprzed 1 dnia roboczego jest aktualny,
 * - starszy wpis dostaje status historyczny i podpowiedź z datą źródłową.
 *
 * @param {{ registration?: string, sourceIsoDate?: string, sourceSheetName?: string } | string | null | undefined} registrationInfo
 * @param {string} [todayIsoDate]
 * @returns {{ registration: string, sourceIsoDate: string, age: number | null, tooltipText: string, tooltipTone: 'current'|'stale'|'', ariaLabel: string }}
 */
export function buildDriverRegistrationDisplayModel(registrationInfo, todayIsoDate = buildTodayIsoDate()) {
    const isObject = registrationInfo && typeof registrationInfo === 'object';
    const registration = isObject
        ? String(registrationInfo?.registration ?? '').trim()
        : String(registrationInfo ?? '').trim();
    const sourceIsoDate = isObject ? String(registrationInfo?.sourceIsoDate ?? '').trim() : '';
    if (!registration) {
        return {
            registration: '',
            sourceIsoDate: '',
            age: null,
            tooltipText: '',
            tooltipTone: '',
            ariaLabel: 'Brak przypisanej rejestracji pojazdu'
        };
    }

    const age = getRegistrationAge(sourceIsoDate, todayIsoDate);
    const isHistorical = age >= 2;
    const tooltipText = isHistorical
        ? `Na dzień ${formatDriverRegistrationTooltipDate(sourceIsoDate)}`
        : 'Aktualny';
    const tooltipTone = isHistorical ? 'stale' : 'current';
    const ariaLabel = isHistorical
        ? `Pojazd ${registration}. Na dzień ${formatDriverRegistrationTooltipDate(sourceIsoDate)}.`
        : `Pojazd ${registration}. Aktualny.`;

    return {
        registration,
        sourceIsoDate,
        age,
        tooltipText,
        tooltipTone,
        ariaLabel
    };
}
