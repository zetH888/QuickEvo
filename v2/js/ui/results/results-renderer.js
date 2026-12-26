import { groupVisits, routeVariant } from '../../core/formatters/route-variant.js';
import { displayVisit } from '../../core/formatters/visit-address.js';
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
    /** To samo słowami dla telefonu, gdzie nie ma dymka. */
    const dataNote = data => data.issues.length ? '<p class="trip-note route-data-note">' + escapeHtml(dataText(data)) + '</p>' : '';
    const cardFiles = ({ days }) => days.flatMap(({ pickups }) => pickups.flatMap(({ sources }) => sources.map(({ fileName }) => fileName)));

    // One card per route: the route heads the card and each matching place follows it.
    function appendGroup(container, group, index, query) {
        const fileName = String(group.fileName);
        const name = cfg.getRouteName?.(fileName) ?? fileName;
        const info = routeVariant(name, cfg.getModel?.(fileName));
        const code = extractRouteCodeFromFileName(fileName);
        const drivers = code ? buildDriverBadgesHtml(getDriverForRouteOnDate(code, new Date())) : '';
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
                (drivers ? '<div class="result-driver">' + drivers + '</div>' : '') + '</div>' + nextVisitLine(group) +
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
    const shortDate = isoDate => Number(isoDate.slice(8)) + '.' + isoDate.slice(5, 7);
    // Narrow screens show the short form, see .trip-phone.
    const phoneTag = '<span class="trip-phone" data-short="tel.">na telefon</span>';
    /** Godzina odbioru: „09:00”, okno z etykietą „na telefon” albo sama etykieta. */
    function pickupTime({ kind, time, window }) {
        if (kind === 'time') return { text: time, tag: '', html: '<span class="trip-hour">' + escapeHtml(time) + '</span>' };
        const range = windowText(window);
        if (kind === 'lab') return { text: range || 'bez godziny', tag: '', html: '<span class="trip-hour">' + (range || 'bez godziny') + '</span>' };
        return {
            text: range ? 'na telefon ' + range : 'na telefon',
            tag: range ? phoneTag + ' ' : '',
            html: range ? '<span class="trip-hour">' + range + '</span>' : phoneTag
        };
    }
    /** Dzień i godziny: najpierw najbliższy odbiór, potem kolejne bez powtórzeń. Każde okno na telefon ma swój wiersz, a zwykłe godziny stoją razem. */
    function dayTimes({ day, pickups, lead }) {
        const times = new Map();
        for (const pickup of [pickups[lead], ...pickups.filter((_, i) => i !== lead)]) {
            const time = pickupTime(pickup);
            if (!times.has(time.text)) times.set(time.text, time);
        }
        const slots = [];
        let plain;
        for (const { tag, html } of times.values()) {
            if (!tag && plain) { plain.hours.push(html); continue; }
            const slot = { tag, hours: [html] };
            if (!tag) plain = slot;
            slots.push(slot);
        }
        return slots.map(({ tag, hours }, i) => '<span class="trip-slot"><span class="trip-lead">' + (i ? '' : '<span class="trip-day">' + escapeHtml(day) + '</span> ') + tag + '</span>' +
            '<span class="trip-times">' + hours.join('<span class="trip-comma">, </span>') + '</span></span>').join(spoken(', '));
    }
    const shelfLabel = shelves => '<small>Półka</small> ' + shelves.join(', ');
    /** „Brzoza Lipska Anna” → „Brzoza-Lipska” i „Anna”, gdy grafik ma łącznik w nazwisku. */
    function splitName(name) {
        const surname = cfg.getSurname?.(name) || String(name).split(' ')[0];
        return { surname, given: String(name).slice(surname.length).trim() };
    }
    const fullName = name => { const { surname, given } = splitName(name); return (surname + ' ' + given).trim(); };
    // Given names take only the room that is left, so the surname and the plate always stay whole.
    function driverName(name) {
        const { surname, given } = splitName(name);
        return '<span class="trip-surname">' + escapeHtml(surname) + '</span> <span class="trip-given"><span class="trip-given-names">' + given.split(' ').map(word => '<span>' + escapeHtml(word) + '</span>').join(' ') + '</span></span>';
    }
    // Same rule as in Ludzie: the age counts to today, also for a pickup on a later day.
    function plate(info) {
        const { registration, sourceIsoDate, tooltipTone, age = null } = cfg.describePlate(info);
        if (!registration) return '';
        const stale = tooltipTone === 'stale';
        return '<span class="trip-plate' + (stale ? ' is-stale' : '') + '">' + spoken('rejestracja ') + '<span class="trip-plate-number' + (age == null ? '' : ' qe-plate-age" data-age="' + Number(age)) + '">' + escapeHtml(registration) + '</span>' +
            (stale ? ' <small>' + spoken('starsza, ') + 'z ' + shortDate(sourceIsoDate) + '</small>' : '') + '</span>';
    }
    function facilityText(facilities, query, limit = facilities.length) {
        const rest = facilities.length - limit;
        return facilities.slice(0, limit).map(name => highlightText(name, query)).join(', ') +
            (rest > 0 ? ' <span class="trip-more">+' + rest + '</span>' : '');
    }
    const townText = city => city ? ', ' + city : '';

    const personIcon = '<svg class="trip-person-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg>';

    /** Placówki z najbliższych dni wszystkich tras pod adresem. „CMT” znika, gdy obok jest „CMT Testowa”. */
    function placeFacilities(cards) {
        const words = name => normalize(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
        const [{ address }] = cards;
        const names = new Map(cards.flatMap(({ days: [day] }) => day.facilities).filter(name => normalize(name) !== normalize(address.label)).map(name => [words(name).join(' '), name]));
        const all = [...names].map(([key, name]) => ({ name, words: new Set(key.split(' ')) }));
        return all.filter(one => !all.some(other => other !== one && other.words.size > one.words.size && [...one.words].every(word => other.words.has(word)))).map(({ name }) => name);
    }

    /** Wiersz trasy na karcie adresu. Kolejność w kodzie to kolejność czytania: trasa, godzina, półka, kierowca, rejestracja. */
    function tripSummary(card) {
        const { route, days: [day] } = card;
        return '<span class="trip-line"><span class="trip-route' + (route.title.length > 10 ? ' is-long' : '') + '">' + escapeHtml(route.title) + dataDot(cfg.getRouteData(cardFiles(card))) + '</span> ' +
            '<span class="trip-when">' + dayTimes(day) + '</span>' +
            (day.shelves.length ? ' <span class="trip-shelf">' + shelfLabel(day.shelves) + '</span>' : '') + '</span> ' +
            (day.drivers.length ? day.drivers.map(driver => '<span class="trip-driver">' + personIcon + driverName(driver.name) + ' ' + plate(driver) + '</span>').join(' ')
                : '<span class="trip-driver is-missing">' + personIcon + '<span>Brak kierowcy w grafiku</span></span>');
    }

    /** Wiersz do otwarcia i pozostałe wiersze tego samego pliku. Przy wariantach trasy wygrywa plik nazwany od dnia odbioru. */
    function pickupTarget(sources, isoDate) {
        const [year, month, date] = isoDate.split('-').map(Number);
        const isToday = ({ fileName }) => routeVariant(cfg.getRouteName?.(fileName) ?? fileName, cfg.getModel?.(fileName), new Date(year, month - 1, date)).today;
        const target = (sources.length > 1 && sources.find(isToday)) || sources[0];
        const also = sources.filter(source => source !== target && source.fileName === target.fileName).map(({ rowIndex }) => Number(rowIndex));
        return 'data-file-name="' + escapeHtml(target.fileName) + '" data-row-index="' + Number(target.rowIndex) + '" data-iso-date="' + isoDate + '"' +
            (also.length ? ' data-also-rows="' + also.join(' ') + '"' : '');
    }

    const WEEKDAYS = ['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'Sb', 'Nd'];
    const facilityOf = (pickup, card) => pickup.facility || card.address.label;
    const crew = day => day.drivers.map(driver => driver.name + plate(driver)).join('\n');
    /** Dni z tymi samymi odbiorami, kierowcami i rejestracjami stoją razem. Różnica w czymkolwiek je rozdziela. */
    function groupDays(card) {
        const groups = new Map();
        const nearest = card.days.reduce((min, { isoDate }) => isoDate < min ? isoDate : min, card.days[0].isoDate);
        card.days.forEach((day, i) => {
            const content = JSON.stringify([crew(day),
                day.pickups.map(pickup => [pickupTime(pickup).text, normalize(facilityOf(pickup, card)), pickup.shelf ?? ''])]);
            // The day chosen in the filter stays by itself, even if an earlier one is the same.
            const key = i === 0 && day.isoDate !== nearest ? 'chosen' : content;
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(day);
        });
        return [...groups.values()];
    }
    /** „Pn–Pt”, „Pn, Śr”. */
    function weekdaySpan(days) {
        const list = [...new Set(days.map(({ isoDate }) => (new Date(isoDate + 'T12:00').getDay() + 6) % 7))].sort();
        const joined = list.length > 2 && list.at(-1) - list[0] === list.length - 1;
        return joined ? WEEKDAYS[list[0]] + '–' + WEEKDAYS[list.at(-1)] : list.map(day => WEEKDAYS[day]).join(', ');
    }
    const driverLink = (name, label) => '<button type="button" class="trip-driver-link" data-driver-name="' + escapeHtml(name) +
        '" aria-label="Otwórz kierowcę ' + escapeHtml(fullName(name)) + '">' + label + '</button>';
    const callIcon = '<svg class="trip-call-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3H4a1 1 0 0 0-1 1c0 9.4 7.6 17 17 17a1 1 0 0 0 1-1v-3.5l-4.5-1.7-2 2a14 14 0 0 1-6.3-6.3l2-2z"/></svg>';
    /** Numery kierowców bez powtórzeń. */
    const phonesOf = drivers => drivers.flatMap(({ name }) => [...new Map((cfg.getPhones?.(name) ?? []).filter(({ phoneHref }) => phoneHref).map(phone => [phone.phoneHref, phone])).values()]
        .map(({ phoneHref, phoneDisplay }) => ({ name, href: phoneHref, number: phoneDisplay })));
    const callLink = ({ name, href, number }, label) => '<a class="trip-call" href="' + escapeHtml(href) + '" title="' + escapeHtml(number) + '" aria-label="Zadzwoń do kierowcy ' + escapeHtml(fullName(name) + ': ' + number) + '">' + callIcon + label + '</a>';
    /** Słuchawka przy nazwisku. Numer jest widoczny tylko wtedy, gdy trzeba wybrać jeden z kilku. */
    function callLinks(driver) {
        const phones = phonesOf([driver]);
        const links = phones.map(phone => callLink(phone, phones.length > 1 ? '<span>' + escapeHtml(phone.number) + '</span>' : '')).join(' ');
        return phones.length > 1 ? '<span class="trip-numbers">' + links + '</span>' : links;
    }
    /** Dzień albo dni i pod nimi placówki. Kierowca, godziny i półka tylko wtedy, gdy nie mówi ich już wiersz trasy. */
    function daySection(group, card, query, { repeats, showCrew, showHours, showShelf }) {
        const [day] = group;
        const date = shortDate(day.isoDate);
        const single = group.length === 1 && !repeats;
        // „Cz 31.12” already has its date.
        const when = day.day.endsWith(date) ? day.day : /^\p{Lu}/u.test(day.day) && !single ? date : day.day + ' ' + (single ? '<small>' + date + '</small>' : date);
        const heading = single ? when : (repeats ? repeats.replace(/(^|[–, ])\p{L}/gu, letter => letter.toUpperCase()) : weekdaySpan(group)) + ' <small>najbliżej ' + when + '</small>';
        const stops = new Map();
        for (const pickup of day.pickups) {
            const facility = facilityOf(pickup, card), key = normalize(facility) + '\n' + (pickup.shelf ?? '');
            if (!stops.has(key)) stops.set(key, { facility, shelf: pickup.shelf, pickups: [] });
            stops.get(key).pickups.push(pickup);
        }
        const people = !showCrew ? '' : day.drivers.map(driver => '<span class="trip-person">' + driverLink(driver.name, escapeHtml(fullName(driver.name))) + callLinks(driver) + plate(driver) + '</span>').join('') ||
            '<span class="trip-person is-missing">Brak kierowcy w grafiku</span>';
        return '<section class="trip-section"><h4>' + heading + '</h4> <div class="trip-stops">' + people +
            [...stops.values()].map(({ facility, shelf, pickups }) => {
                // The address stands above the routes, so a place with the same name is not repeated.
                const named = stops.size > 1 || normalize(facility) !== normalize(card.address.label);
                const label = (named ? '<span class="trip-pickup-place">' + highlightText(facility, query) + '</span>' : '') +
                    (showShelf && shelf != null ? ' <span class="trip-shelf">' + shelfLabel([shelf]) + '</span>' : '');
                const hours = !showHours ? '' : '<div class="trip-hours">' + pickups.map(pickup => {
                    const { tag, html } = pickupTime(pickup);
                    return '<button type="button" class="result-row trip-pickup" ' + pickupTarget(pickup.sources, day.isoDate) + '><span class="trip-pickup-time">' + tag + html + '</span>' +
                        spoken(', ' + facility) + '</button>';
                }).join(' ') + '</div>';
                return label || hours ? '<div class="trip-stop">' + (label ? '<div class="trip-stop-name">' + label + '</div> ' : '') + hours + '</div>' : '';
            }).join('') + '</div></section>';
    }

    /** Rozwinięta część karty: odbiory dniami, inne trasy pod tym adresem, a na końcu uwagi i przyciski. */
    function tripDetails(card, query, { others, repeats, mapUrl }) {
        const [first] = card.days;
        const groups = groupDays(card);
        // One day that stands for the whole week needs no note below: its heading says so.
        const weekly = repeats && groups.length === 1 && groups[0].length === 1;
        const shown = groups.map(([day]) => day);
        const differs = value => new Set(shown.map(value)).size > 1;
        // The row of the route already gives the driver, the plate, one hour and one shelf.
        const showCrew = differs(crew);
        const show = { repeats: weekly ? repeats : '', showCrew,
            showHours: shown.some(({ pickups }) => pickups.length > 1) || differs(({ pickups: [pickup] }) => pickupTime(pickup).text),
            showShelf: shown.some(({ shelves }) => shelves.length > 1) || differs(({ shelves }) => shelves.join()) };
        const notes = dataNote(cfg.getRouteData(cardFiles(card))) + (repeats && !weekly ? '<p class="trip-note">Odbiory powtarzają się: ' + escapeHtml(repeats) + '.</p>' : '');
        // One number is a small button in the row of actions. Several stand above it, each with its owner or number.
        const phones = showCrew ? [] : phonesOf(first.drivers);
        const single = phones.length === 1 && first.drivers.length === 1;
        const calls = single || !phones.length ? '' : '<div class="trip-calls">' + phones.map(phone =>
            callLink(phone, '<span>' + (first.drivers.length > 1 ? escapeHtml(splitName(phone.name).surname) + ' ' : '') + escapeHtml(phone.number) + '</span>')).join(' ') + '</div>';
        const actions = '<div class="trip-actions">' + (single ? callLink(phones[0], '<span>Zadzwoń</span>') : '') + (showCrew ? '' : first.drivers.map(({ name }) => driverLink(name, first.drivers.length > 1 ? escapeHtml(splitName(name).surname) : 'Kierowca')).join('')) +
            (mapUrl ? '<a class="trip-navigate" href="' + escapeHtml(mapUrl) + '" target="_blank" rel="noopener noreferrer">Nawiguj</a>' : '') +
            '<button type="button" class="trip-open" data-short="Trasa" ' + pickupTarget(first.pickups[first.lead].sources, first.isoDate) + '>Otwórz trasę</button></div>';
        return groups.map(group => daySection(group, card, query, show)).join('') +
            (others.length ? '<section class="trip-section is-others"><h4>Inne trasy pod tym adresem</h4><div class="trip-others">' + others.map(({ key, title, day, pickup }) =>
                '<button type="button" class="trip-other" data-card-key="' + escapeHtml(key) + '">' + escapeHtml(title) + ' <span>' + escapeHtml(day) + ' ' + pickupTime(pickup).tag + pickupTime(pickup).html + '</span></button>').join('') +
                '</div></section>' : '') +
            calls + '<div class="trip-foot">' + (notes ? '<div class="trip-notes">' + notes + '</div>' : '') + actions + '</div>';
    }

    let detailsId = 0;
    let addressId = 0;
    /** Karta adresu: adres i placówki raz, pod nimi trasy od najbliższego odbioru. */
    function createAddressCard(cards, query) {
        const [{ address }] = cards;
        const element = document.createElement('article');
        element.className = 'address-card';
        const head = document.createElement('div');
        head.className = 'address-head';
        const facilities = placeFacilities(cards);
        const id = 'address-' + (++addressId);
        setElementHtml(head, '<h3 class="trip-address' + (address.isLab ? ' is-lab' : '') + '" id="' + id + '">' + highlightText(address.label + townText(address.city), query) + '</h3>' +
            (facilities.length ? ' <p class="trip-facilities">' + facilityText(facilities, query, 2) + '</p>' : ''));
        element.setAttribute('aria-labelledby', id);
        element.append(head, ' ', ...cards.map(card => createTripRow(card, id)));
        return element;
    }
    /** Trasa na karcie adresu. Część rozwinięta powstaje dopiero przy otwarciu. */
    function createTripRow(card, labelId) {
        const element = document.createElement('section');
        element.className = 'trip-card';
        element.dataset.cardKey = card.key;
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'trip-toggle';
        toggle.setAttribute('aria-expanded', 'false');
        // The address stands above the route, so a screen reader hears it with each one.
        toggle.setAttribute('aria-describedby', labelId);
        setElementHtml(toggle, tripSummary(card));
        element.append(toggle);
        return element;
    }
    const folded = { height: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 };
    const unfolding = { duration: 220, easing: 'cubic-bezier(.2, .7, .3, 1)' };
    /**
     * Rozwija albo zwija kartę w miejscu, bez rysowania listy od nowa.
     * from: wysokość, od której część rozwinięta się zwija. Bez niej znika od razu.
     */
    function setTripOpen(element, details, { animate = false, from = 0 } = {}) {
        const toggle = element.querySelector('.trip-toggle');
        for (const panel of element.querySelectorAll('.trip-details')) {
            if (details || !animate || !from || panel.inert) { panel.remove(); continue; }
            panel.inert = true;
            panel.removeAttribute('id');
            panel.animate([{ height: from + 'px' }, folded], { ...unfolding, fill: 'forwards' }).onfinish = () => panel.remove();
        }
        element.classList.toggle('is-open', Boolean(details));
        toggle.setAttribute('aria-expanded', String(Boolean(details)));
        if (!details) {
            toggle.removeAttribute('aria-controls');
            return;
        }
        const panel = document.createElement('div');
        panel.className = 'trip-details';
        panel.id = 'trip-details-' + (++detailsId);
        setElementHtml(panel, tripDetails(details.card, details.query, details));
        toggle.setAttribute('aria-controls', panel.id);
        element.append(panel);
        if (animate) panel.animate([folded, { height: panel.offsetHeight + 'px' }], unfolding);
    }

    /** Kierowca znaleziony po nazwisku, z dzisiejszą trasą z grafiku i rejestracją. */
    function createDriverCard({ name, tokens, isoDate, ...registration }, query) {
        const element = document.createElement('article');
        element.className = 'trip-card driver-card';
        const today = tokens.map(({ kind, code, meaning, isAvailable }) => kind === 'route' && isAvailable
            ? '<button type="button" class="trip-other driver-route" data-route-code="' + escapeHtml(code) + '" data-iso-date="' + isoDate + '">Trasa ' + escapeHtml(code) + '</button>'
            : '<span class="driver-code">' + escapeHtml(kind === 'route' ? 'Trasa ' + code : meaning ? code + ' · ' + meaning : code) + '</span>').join('');
        setElementHtml(element, '<div class="trip-person"><button type="button" class="trip-driver-link" data-driver-name="' + escapeHtml(name) + '" aria-label="Otwórz kierowcę ' + escapeHtml(fullName(name)) + '">' +
            highlightText(fullName(name), query) + '</button>' + callLinks({ name }) + plate(registration) + '</div><div class="driver-today"><span>dziś</span>' + (today || '<span class="driver-code">brak trasy w grafiku</span>') + '</div>');
        return element;
    }

    /** Filtr dni nad listą. */
    function createDayFilter(days, selected) {
        const element = document.createElement('div');
        element.className = 'day-filter';
        element.setAttribute('role', 'group');
        element.setAttribute('aria-label', 'Dzień odbioru');
        setElementHtml(element, [{ isoDate: '', day: 'Najbliższe' }, ...days].map(({ isoDate, day }) => '<button type="button" data-day="' + isoDate + '" aria-pressed="' + (isoDate === selected) + '">' +
            escapeHtml(day[0].toUpperCase() + day.slice(1)) + '</button>').join(''));
        return element;
    }
    return { appendGroup, createAddressCard, setTripOpen, createDriverCard, createDayFilter };
}
