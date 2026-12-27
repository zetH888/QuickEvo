import { groupVisits, routeVariant } from '../../core/formatters/route-variant.js';
import { displayVisit } from '../../core/formatters/visit-address.js';
import { spokenDate } from '../../core/route-days.js';
import { createCategoryBadge } from './results-dom.js';
import { compileKeyLabTokenSets, getLabLabel, KEY_LAB_TOKEN_SETS } from '../../core/search-engine.js';

const labs = compileKeyLabTokenSets(KEY_LAB_TOKEN_SETS);

export function createResultsRenderer(cfg) {
    const { extractRouteCodeFromFileName, getDriverForRouteOnDate, buildDriverBadgesHtml,
        escapeHtml, setElementHtml, rowMatchesKeyLab, toTitleCase, highlightText } = cfg;
    const normalize = value => value.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pl');
    const dayNames = [[/^pon/, 'Pn'], [/^wt/, 'Wt'], [/^sr/, 'Śr'], [/^czw/, 'Cz'], [/^(?:pia|pt)/, 'Pt'], [/^(?:sob|sb)/, 'Sb'], [/^(?:nie|nd)/, 'Nd']];
    function shortDay(value) {
        const text = String(value).trim();
        const folded = text.toLowerCase().replaceAll('ł', 'l').normalize('NFD').replace(/\p{M}/gu, '');
        return dayNames.find(([pattern]) => pattern.test(folded))?.[1] ?? text;
    }
    const phoneIcon = '<svg class="result-phone" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M4 3h4l2 5-3 2c1 3 4 6 7 7l2-3 5 2v4c0 1-1 2-3 2C10 21 3 14 2 6c0-2 1-3 2-3Z"/></svg>';
    function addressFirst(text) {
        const visit = displayVisit({ facility: text, address: '', notes: '' });
        return visit.address ? [visit.address, visit.facility, ...visit.notes.split(/\r?\n/)].filter(Boolean).join(', ') : text;
    }
    // Time mode only: when the next pickup is and, outside the standard routes, which category the route is.
    function nextVisitLine(group) {
        if (!group.nextVisitLabel) return '';
        const names = [...new Set((group.categories || []).map(c => String(c).trim().toUpperCase()).filter(c => c && c !== 'STANDARD'))];
        return '<div class="route-next">Najbliżej: <strong>' + escapeHtml(group.nextVisitLabel) + '</strong>' +
            names.map(name => createCategoryBadge(name).outerHTML).join('') + '</div>';
    }
    const dataText = ({ issues }) => 'Dane trasy: ' + (issues.length ? 'brakuje ' + issues.join(', ') : 'kompletne');
    /** Kropka kompletności danych: od czerwonej (0) do jasnozielonej (4). `data-hint` to treść dymka po najechaniu. */
    function dataDot(data) {
        const hint = data.issues.length ? ['Do kompletu brakuje:', ...data.issues.map(issue => '• ' + issue)].join('\n') : 'Dane trasy kompletne';
        return '<span class="route-data" role="img" title="" data-level="' + data.level + '" data-hint="' + escapeHtml(hint) +
            '" aria-label="' + escapeHtml(dataText(data)) + '"></span>';
    }

    /** To samo co w dymku kropki. Telefon nie ma najeżdżania, więc przy włączonej kropce pokazuje ten wiersz. */
    const dataNote = data => data.issues.length ? '<p class="trip-note route-data-note">' + escapeHtml(dataText(data)) + '</p>' : '';

    /** Trasa bez kierowcy dziś albo w dniu następnego kursu. Ta sama zasada co na kartach odbiorów. */
    function routeCrewNote(code, fileName) {
        const isoDate = cfg.getServiceIsoDate(fileName), { status } = cfg.getRouteCrew(code, isoDate);
        if (status === 'missing') return '<div class="visit-alert">' + alertIcon + '<strong>Brak kierowcy na ' + escapeHtml(spokenDate(isoDate)) + ', wymaga reakcji</strong></div>';
        return status === 'not-loaded' ? '<div class="visit-driver is-unknown"><span>' + notLoaded(isoDate) + '</span></div>' : '';
    }

    // One card per route: the route heads the card and each matching place follows it.
    function appendGroup(container, group, index, query) {
        const fileName = String(group.fileName);
        const name = cfg.getRouteName?.(fileName) ?? fileName;
        const info = routeVariant(name, cfg.getModel?.(fileName));
        const code = extractRouteCodeFromFileName(fileName);
        const drivers = code ? buildDriverBadgesHtml(getDriverForRouteOnDate(code, new Date())) : '';
        const crewNote = group.routeOnly && code && !drivers ? routeCrewNote(code, fileName) : '';
        const subtitle = normalize(info.label) === normalize(info.title) ? '' : info.label;
        if (group.routeOnly) {
            const card = document.createElement('article');
            card.className = 'place-card route-card route-card--compact';
            const data = cfg.getRouteData([fileName]);
            const stops = Number(group.stops) || 0;
            const many = stops % 10 >= 2 && stops % 10 <= 4 && (stops % 100 < 12 || stops % 100 > 14);
            const count = stops + ' ' + (stops === 1 ? 'przystanek' : many ? 'przystanki' : 'przystanków');
            setElementHtml(card, '<div class="result-group" data-index="' + Number(index) + '" title="' + escapeHtml(name) + '">' +
                '<div class="route-label"><button type="button" class="group-link">' +
                escapeHtml(info.title) + dataDot(data) + (subtitle ? '<span>' + escapeHtml(subtitle) + '</span>' : '') + '</button>' +
                (drivers ? '<div class="result-driver">' + drivers + '</div>' : '') + '</div>' + nextVisitLine(group) + crewNote +
                '<div class="route-summary"><span class="route-stops">' + count + '</span>' +
                '<button type="button" class="group-link route-open">Otwórz trasę</button></div>' + dataNote(data) + '</div>');
            container.appendChild(card);
            return;
        }
        // Short labels keep a place to one row: a weekday abbreviation and a time or a phone icon.
        function describe({ item, time }) {
            const untimed = !time || /^[-–—]$/.test(time);
            const phone = untimed && !rowMatchesKeyLab(item.cells?.[item.headerMap?.NAZWA_PLACOWKI] || '');
            const day = shortDay(item.cells?.[item.headerMap?.DZIEN] || item.sheetName || '');
            const when = phone ? '' : untimed ? 'LAB' : time;
            return { item, phone, day, when, key: [day, phone ? 'tel' : when].join('\n') };
        }
        function chip({ item, phone, day, when, rows }) {
            const label = [day, phone ? 'na telefon' : when].filter(Boolean).join(' ');
            const source = Number(item.sourceRowIndex ?? item.rowIndex) + 1;
            const also = rows.length ? '" data-also-rows="' + rows.map(Number).join(' ') : '';
            const count = rows.length ? ' · ' + (rows.length + 1) + ' wizyty' : '';
            return '<button type="button" class="result-row' + (phone ? ' result-row--phonepoint' : '') +
                '" data-row-index="' + Number(item.rowIndex) + also + '" data-file-name="' + escapeHtml(fileName) +
                '" aria-label="' + escapeHtml(label + count) + ' · wiersz ' + source + '" title="Wiersz ' + source + '">' +
                [day && highlightText(day, query), phone ? phoneIcon : when && highlightText(when, query)].filter(Boolean).join(' ') + '</button>';
        }
        // Visits with the same label in one place open together and highlight every row.
        function chips(visits) {
            const merged = new Map();
            for (const visit of visits.map(describe)) {
                const found = merged.get(visit.key);
                if (found) found.rows.push(visit.item.rowIndex);
                else merged.set(visit.key, { ...visit, rows: [] });
            }
            return [...merged.values()];
        }
        // Visits of one place share a row, also when the sheet has no address column.
        const places = new Map();
        for (const part of groupVisits(group.items)) {
            const { facility, address, visits } = part;
            const label = facility || (!address ? visits[0].item.displayText : 'Bez nazwy') || 'Wizyta';
            const isLab = rowMatchesKeyLab(facility);
            // A recognised lab is named only by its label, without the address.
            const labName = isLab ? getLabLabel(facility, labs) : '';
            const shown = isLab ? toTitleCase(label) : label;
            const title = labName || address || addressFirst(shown);
            const key = normalize(title) + '\n' + (address && !labName ? normalize(shown) : '');
            if (places.has(key)) places.get(key).visits.push(...visits);
            else places.set(key, { title, name: address && !labName ? shown : '', isLab, visits: [...visits] });
        }
        const card = document.createElement('article');
        card.className = 'place-card route-card';
        const rows = [...places.values()].map(({ title, name, isLab, visits: all }) => {
            const visits = chips(all);
            const limit = visits.length > 4 ? 3 : 4;
            const extra = visits.length > limit ? '<details class="other-visits"><summary aria-label="Pozostałe wizyty: ' +
                (visits.length - limit) + '">+' + (visits.length - limit) + '</summary><div class="visit-chips">' + visits.slice(limit).map(chip).join('') + '</div></details>' : '';
            const lab = isLab ? ' is-lab' : '';
            const text = name ? '<strong class="place-address">' + highlightText(title, query) + '</strong>' +
                '<span class="place-name' + lab + '">' + highlightText(name, query) + '</span>'
                : '<strong class="place-name' + lab + '">' + highlightText(title, query) + '</strong>';
            return '<div class="result-place"><div class="place-text">' + text + '</div>' +
                '<div class="route-times"><div class="visit-chips">' + visits.slice(0,limit).map(chip).join('') + '</div>' + extra + '</div></div>';
        });
        setElementHtml(card, '<div class="result-group" data-index="' + Number(index) + '" title="' + escapeHtml(name) + '">' +
            '<div class="route-label"><button type="button" class="group-link">' +
            escapeHtml(info.title) + (subtitle ? '<span>' + escapeHtml(subtitle) + '</span>' : '') + '</button>' +
            (drivers ? '<div class="result-driver">' + drivers + '</div>' : '') + '</div>' + nextVisitLine(group) + '</div>' + rows.join(''));
        container.appendChild(card);
    }
    const clock = minutes => String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
    // A visit on call has no time of its own; its neighbours on the route give the likely window.
    function windowText(window) {
        if (window?.after != null && window?.before != null) return clock(window.after) + '–' + clock(window.before);
        if (window?.after != null) return 'po ' + clock(window.after);
        if (window?.before != null) return 'przed ' + clock(window.before);
        return '';
    }
    const spoken = text => '<span class="qe-spoken">' + escapeHtml(text) + '</span>';
    // Narrow screens show the short form, see .trip-phone.
    const phoneTag = '<span class="trip-phone" data-short="tel.">na telefon</span>';
    /** Godzina odbioru: „09:00”, okno z etykietą „na telefon” albo sama etykieta. */
    function pickupTime({ kind, time, window, until, open }) {
        const hours = open ? 'do ' + until : until ? time + '–' + until : time;
        if (kind === 'time') return { text: hours, tag: '', html: '<span class="trip-hour">' + escapeHtml(hours) + '</span>' };
        const range = windowText(window);
        if (kind === 'lab') return { text: range || 'bez godziny', tag: '', html: '<span class="trip-hour">' + (range || 'bez godziny') + '</span>' };
        return {
            text: range ? 'na telefon ' + range : 'na telefon',
            tag: range ? phoneTag + ' ' : '',
            html: range ? '<span class="trip-hour">' + range + '</span>' : phoneTag
        };
    }
    const shelfLabel = shelves => '<small>Półka</small> ' + shelves.join(', ');
    /** „Brzoza Lipska Anna” → „Brzoza-Lipska” i „Anna”, gdy grafik ma łącznik w nazwisku. */
    function splitName(name) {
        const surname = cfg.getSurname?.(name) || String(name).split(' ')[0];
        return { surname, given: String(name).slice(surname.length).trim() };
    }
    const fullName = name => { const { surname, given } = splitName(name); return (surname + ' ' + given).trim(); };
    // Same rule as in Ludzie: the age counts to today, also for a pickup on a later day.
    function plate(info) {
        const { registration, sourceIsoDate, tooltipTone, age = null } = cfg.describePlate(info);
        if (!registration) return '';
        const stale = tooltipTone === 'stale';
        const number = '<span class="trip-plate-number' + (age == null ? '' : ' qe-plate-age" data-age="' + Number(age)) + '">' + escapeHtml(registration) + '</span>';
        // An old plate says from when it is only on request: a tap, the pointer or the keyboard. The colour is the warning.
        const hinted = stale ? '<button type="button" class="trip-plate-hint" data-hint="Ostatni wpis: ' + longDate(sourceIsoDate) +
            '" aria-label="' + escapeHtml('Rejestracja ' + registration + ', ostatni wpis: ' + longDate(sourceIsoDate)) + '">' + number + '</button>' : number;
        return '<span class="trip-plate' + (stale ? ' is-stale' : '') + '">' + spoken('rejestracja ') + hinted + '</span>';
    }
    function facilityText(facilities, query, limit = facilities.length) {
        const rest = facilities.length - limit;
        return facilities.slice(0, limit).map(name => highlightText(name, query)).join(', ') +
            (rest > 0 ? ' <span class="trip-more">+' + rest + '</span>' : '');
    }
    const townText = city => city ? ', ' + city : '';


    /** Wiersz do otwarcia i pozostałe wiersze tego samego pliku. Przy wariantach trasy wygrywa plik nazwany od dnia odbioru. */
    function pickupTarget(sources, isoDate) {
        const [year, month, date] = isoDate.split('-').map(Number);
        const isToday = ({ fileName }) => routeVariant(cfg.getRouteName?.(fileName) ?? fileName, cfg.getModel?.(fileName), new Date(year, month - 1, date)).today;
        const target = (sources.length > 1 && sources.find(isToday)) || sources[0];
        const also = sources.filter(source => source !== target && source.fileName === target.fileName).map(({ rowIndex }) => Number(rowIndex));
        return 'data-file-name="' + escapeHtml(target.fileName) + '" data-row-index="' + Number(target.rowIndex) + '" data-iso-date="' + isoDate + '"' +
            (also.length ? ' data-also-rows="' + also.join(' ') + '"' : '');
    }

    const driverLink = (name, label) => '<button type="button" class="trip-driver-link" data-driver-name="' + escapeHtml(name) +
        '" aria-label="Otwórz kierowcę ' + escapeHtml(fullName(name)) + '">' + label + '</button>';
    const callIcon = '<svg class="trip-call-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3H4a1 1 0 0 0-1 1c0 9.4 7.6 17 17 17a1 1 0 0 0 1-1v-3.5l-4.5-1.7-2 2a14 14 0 0 1-6.3-6.3l2-2z"/></svg>';
    /** Numery kierowców bez powtórzeń. */
    const phonesOf = drivers => drivers.flatMap(({ name }) => [...new Map((cfg.getPhones?.(name) ?? []).filter(({ phoneHref }) => phoneHref).map(phone => [phone.phoneHref, phone])).values()]
        .map(({ phoneHref, phoneDisplay }) => ({ name, href: phoneHref, number: phoneDisplay })));
    const callLink = ({ name, href, number }, label) => '<a class="trip-call" href="' + escapeHtml(href) + '" title="' + escapeHtml(number) + '" aria-label="Zadzwoń do kierowcy ' + escapeHtml(fullName(name) + ': ' + number) + '">' + callIcon + label + '</a>';
    /** Kafelek ze słuchawką, który otwiera aplikację telefonu. Numer jest w podpowiedzi i dla czytnika. Kilka numerów ma kolejne cyfry. */
    const callLinks = driver => phonesOf([driver]).map((phone, i, all) => callLink(phone, all.length > 1 ? '<span>' + (i + 1) + '</span>' : '')).join(' ');
    const dayNamesFull = ['poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota', 'niedziela'];
    const inDays = ['w poniedziałek', 'we wtorek', 'w środę', 'w czwartek', 'w piątek', 'w sobotę', 'w niedzielę'];
    const onDays = ['w poniedziałki', 'we wtorki', 'w środy', 'w czwartki', 'w piątki', 'w soboty', 'w niedziele'];
    const monthNames = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];
    const monthNamesFull = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];
    const notLoaded = isoDate => 'Nie wczytano grafiku na ' + monthNamesFull[Number(isoDate.slice(5, 7)) - 1];
    const weekdayOf = isoDate => (new Date(isoDate + 'T12:00').getDay() + 6) % 7;
    const daysAhead = isoDate => { const now = new Date(); return Math.round((new Date(isoDate + 'T12:00') - new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12)) / 86400000); };
    const nearDay = ahead => ({ '-1': 'wczoraj', 0: 'dziś', 1: 'jutro' })[ahead];
    /** „10 grudnia”. */
    const longDate = isoDate => Number(isoDate.slice(8)) + '\u00a0' + monthNames[Number(isoDate.slice(5, 7)) - 1];
    const duration = minutes => [minutes >= 60 && Math.floor(minutes / 60) + '\u00a0godz.', (minutes % 60 || !minutes) && minutes % 60 + '\u00a0min'].filter(Boolean).join(' ');
    /** Najkrótsza odpowiedź dla klienta: „za 50 min”, „32 min temu”, „dziś do 16:00”, „jutro o 08:15”, „jutro 14:00–16:00”, „we wtorek na telefon”. */
    function leadText({ ahead, isoDate, offset, pickup }) {
        if (pickup.kind === 'time' && offset < 0) return duration(-offset) + ' temu';
        // A range that is running, or a sheet that gives only the end. A night range from yesterday ends today.
        if (pickup.running && ahead < 0) return 'do\u00a0' + pickup.until;
        if (ahead === 0 && (pickup.running || pickup.open)) return 'dziś do\u00a0' + pickup.until;
        if (pickup.kind === 'time' && ahead === 0) return offset ? 'za ' + duration(offset) : 'teraz';
        const day = nearDay(ahead) ?? inDays[weekdayOf(isoDate)] + (ahead > 6 ? ', ' + longDate(isoDate) : '');
        return day + (pickup.kind === 'time' ? (pickup.until ? ' ' : ' o\u00a0') + pickupTime(pickup).text : pickup.kind === 'phone' ? ' na\u00a0telefon' : '');
    }
    const capital = text => text[0].toUpperCase() + text.slice(1);
    /** Dzień jako wyraźny kafelek, a obok reszta: „Dziś” za 40 min, „Jutro” poniedziałek, „Środa” 16 grudnia. */
    function dateHtml({ ahead, isoDate }, detail = '', tone = '') {
        const near = nearDay(ahead), weekday = dayNamesFull[weekdayOf(isoDate)];
        const rest = [ahead === 0 ? '' : near ? weekday : longDate(isoDate), detail].filter(Boolean).join(', ');
        return '<span class="visit-date' + tone + '"><strong>' + capital(near ?? weekday) + '</strong>' + (rest ? ' <span>' + escapeHtml(rest) + '</span>' : '') + '</span>';
    }
    /** Dzień odbioru, a dziś także czas od teraz. Miniona godzina jest opisana jako plan. */
    function dayHtml(visit, role) {
        // The answer above already says that it is today.
        if (role && visit.ahead === 0) return '';
        const timed = !role && visit.pickup.kind === 'time' && (visit.ahead === 0 || visit.offset < 0 || visit.pickup.running), past = visit.offset < 0;
        return dateHtml(visit, timed ? leadText(visit).replace(/^dziś /, '') + (past ? ' według\u00a0planu' : '') : '', past ? ' is-over' : visit.ahead === 0 ? ' is-today' : '');
    }
    const ROLE_LABELS = { nearest: 'Najbliższy odbiór', next: 'Następny odbiór', past: 'Według planu odbiór miał być' };
    const pinIcon = '<svg class="trip-person-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 21s7-6.2 7-11a7 7 0 0 0-14 0c0 4.8 7 11 7 11Z"/><circle cx="12" cy="10" r="2.5"/></svg>';
    const navigateIcon = '<svg class="trip-call-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 3.5 3.5 10.6l7 2.9 2.9 7z"/></svg>';
    const alertIcon = '<svg class="trip-person-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4 2.5 20h19L12 4Z"/><path d="M12 10v4.5M12 17.2v.1"/></svg>';

    /** Kierowca z rejestracją i numerem, a przy zastępstwie każdy osobno. Odbiór odbywa się zawsze, więc brak kierowcy w wypełnionym grafiku to pilna sprawa. */
    function crewHtml({ status, drivers }, isoDate) {
        if (drivers.length) return (drivers.length > 1 ? '<div class="visit-drivers">W grafiku ' + ({ 2: 'dwóch', 3: 'trzech' }[drivers.length] ?? drivers.length) + ' kierowców:</div> ' : '') + drivers.map(driver => driverRow(driver, plate(driver))).join(' ');
        if (status !== 'missing') return '<div class="visit-driver is-unknown"><span>' +
            (status === 'not-loaded' ? notLoaded(isoDate) : 'Nie ma jeszcze grafiku tej trasy na ten dzień') + '</span></div>';
        return '<div class="visit-alert">' + alertIcon + '<strong>Brak kierowcy, wymaga reakcji</strong></div>';
    }

    /** Kierowca i kafelek ze słuchawką po prawej. Brak numeru jest nazwany, żeby nikt nie szukał kafelka. */
    function driverRow(driver, more = '') {
        const calls = callLinks(driver);
        return '<div class="visit-driver"><div class="visit-who">' + driverLink(driver.name, '<span>' + escapeHtml(fullName(driver.name)) + '</span>') + ' ' + more + '</div>' +
            (calls ? ' <div class="visit-calls">' + calls + '</div>' : ' <span class="visit-no-phone">Brak numeru telefonu</span>') + '</div>';
    }

    /**
     * Karta jednego odbioru w trzech wierszach: trasa, dzień i godzina, potem kierowca z rejestracją, potem miejsce z półką.
     * Dzwonienie i nawigacja stoją przy prawej krawędzi, pod kciukiem. Nic nie trzeba rozwijać.
     * role: miejsce w odpowiedzi „za ile będzie kurier?”, zob. ROLE_LABELS. Bez niej karta podaje sam dzień i godzinę.
     * named: odpowiedź z adresem, gdy wyniki mają kilka miejsc.
     */
    function createVisitCard(visit, query, { role = '', named = false, mapUrl = '' } = {}) {
        const { route, place, pickup, crew, facilities, shelves } = visit;
        const element = document.createElement('article');
        element.className = 'trip-card visit-card' + (role ? ' has-role is-' + role + (named ? ' is-named' : '') : '');
        element.dataset.cardKey = visit.key;
        const { tag, html } = pickupTime(pickup);
        const names = facilities.filter(name => normalize(name) !== normalize(place.label));
        const where = pinIcon + '<span class="visit-where"><strong class="trip-address">' + highlightText(place.label + townText(place.city), query) + '</strong>' +
            (names.length ? ' <span class="trip-facilities">' + facilityText(names, query, 2) + '</span>' : '') + '</span>' +
            (shelves.length ? ' <span class="trip-shelf">' + shelfLabel([...shelves].sort((a, b) => a - b)) + '</span>' : '');
        const data = cfg.getRouteData(visit.sources.map(({ fileName }) => fileName));
        setElementHtml(element,
            (role ? '<p class="visit-lead"><span>' + ROLE_LABELS[role] + (named ? ', ' + escapeHtml(place.label + townText(place.city)) : '') + '</span> <strong>' + escapeHtml(leadText(visit)) + '</strong></p>' : '') +
            (role === 'past' ? '<p class="visit-note">Kurier może być jeszcze w drodze.</p>' : '') +
            '<div class="visit-head"><div class="visit-title"><h3><button type="button" class="trip-open trip-route" aria-label="Otwórz trasę: ' + escapeHtml(route.title) + '" ' + pickupTarget(visit.sources, visit.isoDate) + '>' + escapeHtml(route.title) + '</button>' +
            dataDot(data) + '</h3> ' + dayHtml(visit, role) + '</div> <span class="trip-when">' + tag + html + '</span></div> ' +
            crewHtml(crew, visit.isoDate) +
            ' ' + (mapUrl ? '<a class="visit-place trip-navigate" href="' + escapeHtml(mapUrl) + '" target="_blank" rel="noopener noreferrer" title="Nawiguj">' + spoken('Nawiguj: ') + where + ' <span class="visit-tile">' + navigateIcon + '</span></a>' : '<div class="visit-place">' + where + '</div>') + dataNote(data));
        return element;
    }

    /** Poprzedni odbiór w układzie karty: trasa, dzień i godzina, a pod nimi kierowca, do którego dzwonić, gdy klient mówi, że kuriera nie było. */
    function previousHtml({ route, crew, sources, isoDate, ahead, pickup }) {
        const { tag, html } = pickupTime(pickup);
        return '<div class="visit-previous"><div class="visit-title"><p>Poprzedni odbiór</p> ' + dateHtml({ ahead, isoDate }) + '</div> <div class="visit-head"><button type="button" class="trip-open" aria-label="Otwórz trasę: ' + escapeHtml(route.title) + '" ' + pickupTarget(sources, isoDate) + '>' + escapeHtml(route.title) + '</button> <span class="trip-when"><small>według planu</small> ' + tag + html + '</span></div> ' +
            (crew.drivers.length ? crew.drivers.map(driver => driverRow(driver)).join(' ') : crew.status === 'missing' ? '<span>W grafiku nie było kierowcy</span>' : '') + '</div>';
    }

    // The same short forms as in the header of the schedule.
    const weekLabels = ['pon.', 'wt.', 'śr.', 'czw.', 'pt.', 'sob.', 'niedz.'];
    /** Pod odpowiedzią: poprzedni odbiór, tydzień z zaznaczonymi stałymi dniami i święta bez odbioru, dla klienta, który myli dzień. */
    function createHabits({ weekdays, previous, holidays }) {
        const element = document.createElement('div');
        element.className = 'visit-habits';
        const listOf = parts => parts.length > 1 ? parts.slice(0, -1).join(', ') + ' i ' + parts.at(-1) : parts[0];
        setElementHtml(element, (previous ? previousHtml(previous) + ' ' : '') +
            '<div class="visit-week"><p>Stałe dni odbioru' + spoken(': ' + listOf(weekdays.map(day => onDays[day]))) + '</p> <div aria-hidden="true">' +
            weekLabels.map((label, day) => '<span' + (weekdays.includes(day) ? ' class="is-on"' : '') + '>' + label + '</span>').join(' ') + '</div></div>' +
            (holidays.length ? ' <div class="visit-holidays"><p>Święta bez odbioru</p> ' + holidays.map(isoDate => dateHtml({ ahead: NaN, isoDate })).join(' ') + '</div>' : ''));
        return element;
    }

    /** Kierowca znaleziony po nazwisku, z dzisiejszą trasą z grafiku i rejestracją. */
    function createDriverCard({ name, tokens, isoDate, ...registration }, query) {
        const element = document.createElement('article');
        element.className = 'trip-card driver-card';
        // „4/Z” is the morning route 4 and time off after it, not a day off.
        const worked = tokens.some(({ kind }) => kind === 'route');
        const today = tokens.map(({ kind, code, meaning, isAvailable }) => kind === 'route' && isAvailable
            ? '<button type="button" class="trip-other driver-route" data-route-code="' + escapeHtml(code) + '" data-iso-date="' + isoDate + '">Trasa ' + escapeHtml(code) + '</button>'
            : '<span class="driver-code">' + escapeHtml(kind === 'route' ? 'Trasa ' + code : worked && code === 'Z' ? 'potem wolne' : meaning ? code + ' · ' + meaning : code) + '</span>').join('');
        setElementHtml(element, '<div class="trip-person"><button type="button" class="trip-driver-link" data-driver-name="' + escapeHtml(name) + '" aria-label="Otwórz kierowcę ' + escapeHtml(fullName(name)) + '">' +
            highlightText(fullName(name), query) + '</button>' + callLinks({ name }) + plate(registration) + '</div><div class="driver-today"><span>dziś</span>' + (today || '<span class="driver-code">brak trasy w grafiku</span>') + '</div>');
        return element;
    }

    /** „Dziś”, „Jutro”, „Środa”, a od tygodnia naprzód z datą. */
    function dayButton(isoDate) {
        if (!isoDate) return 'Najbliższe';
        const ahead = daysAhead(isoDate), day = nearDay(ahead) ?? dayNamesFull[weekdayOf(isoDate)] + (ahead > 6 ? ', ' + longDate(isoDate) : '');
        return capital(day);
    }
    /** Filtr dni nad listą. */
    function createDayFilter(days, selected) {
        const element = document.createElement('div');
        element.className = 'day-filter';
        element.setAttribute('role', 'group');
        element.setAttribute('aria-label', 'Dzień odbioru');
        setElementHtml(element, [{ isoDate: '' }, ...days].map(({ isoDate }) => '<button type="button" data-day="' + isoDate + '" aria-pressed="' + (isoDate === selected) + '">' +
            escapeHtml(dayButton(isoDate)) + '</button>').join(''));
        return element;
    }
    return { appendGroup, createVisitCard, createHabits, createDriverCard, createDayFilter };
}
