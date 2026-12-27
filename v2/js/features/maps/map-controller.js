import { logAction } from '../../devtools/log-action.js';
import { profileSignal } from '../../storage/profile.js';
import { mapVisits, numberOnMap, visitCount, visits, navigation, filterVisits, routeStages, navigationParts } from './route-model.js';
import { compileKeyLabTokenSets, getLabLabel, KEY_LAB_TOKEN_SETS } from '../../core/search-engine.js';
import { confirmPoint, placeKey, resolveRoute, signedIn, signInButton, SignInRequired } from '../../services/maps-service.js';
import { onIdentity } from '../../services/drive-service.js';
import { renderMap, flask } from './map-renderer.js';

const labTokens = compileKeyLabTokenSets(KEY_LAB_TOKEN_SETS);

function node(parent, tag, text = '', className = '') {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = className;
    parent.append(el);
    return el;
}
function button(parent, text, action) {
    const b = node(parent, 'button', text);
    b.type = 'button';
    b.onclick = action;
    return b;
}
function link(parent, text, list) {
    const a = node(parent, 'a', text);
    a.href = navigation(list);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
}

function addFilters(panel, { hasLabs, onApply }) {
    const details = node(panel, 'details', '', 'qe-map-filters');
    node(details, 'summary', 'Filtry punktów');
    const form = node(details, 'form', '', 'qe-map-filter-fields');
    function checkbox(text, checked) {
        const label = node(form, 'label');
        const input = node(label, 'input');
        input.type = 'checkbox';
        input.checked = checked;
        label.append(text);
        return input;
    }

    const addressed = checkbox('Tylko z wpisanym adresem', false);
    let kind;
    if (hasLabs) {
        const label = node(form, 'label', 'Placówki ');
        kind = node(label, 'select');
        kind.add(new Option('Wszystkie', 'all'));
        kind.add(new Option('Tylko laboratoria', 'labs'));
        kind.add(new Option('Bez laboratoriów', 'other'));
    }

    const apply = node(form, 'button', 'Zastosuj');
    apply.type = 'submit';
    form.onsubmit = event => {
        event.preventDefault();
        onApply({ addressed: addressed.checked, kind: kind?.value });
    };
}

export function mount({ panel, body, model, sourceVisits, selected, onSelect, updateSummary }, resolve = resolveRoute) {
    const accountSignal = profileSignal();
    const rows = new Map(model.rows.map((r, i) => [r.originalRowIndex, body.rows[i]]));
    // Map numbering, geocoding and manual choices must not mutate the preview.
    const source = sourceVisits ?? visits(model, facility => getLabLabel(facility, labTokens));
    const allVisits = mapVisits(source);
    const skipped = source.length - allVisits.length;
    const sourceNumbers = new Map(allVisits.map(v => [v, v.number]));
    const stages = routeStages(allVisits);
    const titles = { approach: 'Dojazd', transfer: 'Przejazd między kółkami', onward: 'Dalsza trasa', whole: 'Cała trasa' };
    let lap = 0;
    for (const stage of stages) {
        stage.title = stage.kind === 'lap' ? 'Kółko ' + ++lap + ' · ' + stage.visits[0].lab : titles[stage.kind];
        if (stage.kind === 'transfer' && lap === 0) stage.title = 'Dojazd do kółka';
    }
    let list = allVisits.slice(), omitted = [];
    const lifetime = new AbortController();
    const sheet = node(panel, 'section', '', 'map-sheet');
    sheet.setAttribute('aria-label', 'Punkty, kółka i filtry');
    const handle = button(sheet, 'Punkty, kółka i filtry', () => setSheet(false));
    handle.className = 'sheet-handle';
    let expanded = false, brief = 'Punkty', dragStart;
    function setSheet(open) {
        expanded = open;
        sheet.classList.toggle('is-open',open);
        updateSummary?.(brief,open);
        if (open) { sheet.scrollTop = 0; handle.focus({ preventScroll:true }); }
        else if (sheet.contains(document.activeElement)) panel.parentElement?.querySelector('.full-summary')?.focus();
    }
    function announce(text) {
        brief = text;
        updateSummary?.(brief,expanded);
    }
    function swipe(el, opening) {
        el.addEventListener('pointerdown', e => {
            dragStart = e.clientY;
            el.setPointerCapture(e.pointerId);
        });
        el.addEventListener('pointerup', e => {
            if ((e.clientY - dragStart) * (opening ? -1 : 1) > 24) setSheet(opening);
        });
    }
    swipe(handle, false);
    const toolbar = node(sheet, 'div', '', 'qe-map-toolbar');

    addFilters(toolbar, { hasLabs: allVisits.some(visit => visit.lab), onApply: options => {
        const next = filterVisits(allVisits, options);
        const same = next.included.length === list.length && next.included.every((visit, index) => visit === list[index]);
        omitted = next.omitted;
        showOmitted();
        if (same) return;
        const previous = active;
        highlight(null);
        active = previous;
        list = numberOnMap(next.included);
        updateRowFocus();
        map.draw([], [], false);
        showItems();
        refresh();
    } });
    const status = node(toolbar, 'div', '', 'qe-map-status');
    status.setAttribute('role', 'status');
    const frame = node(panel, 'div', '', 'qe-map-frame');
    panel.prepend(frame);
    const canvas = node(frame, 'div', '', 'qe-map-canvas');
    const loading = node(frame, 'div', '', 'qe-map-loading');
    loading.setAttribute('aria-hidden', 'true');
    node(loading, 'span', '', 'qe-map-spinner');
    const phase = node(loading, 'span');
    const warning = node(sheet, 'div');
    const empty = node(frame, 'div', '', 'map-empty');
    empty.hidden = true;
    node(empty,'strong','Brak lokalizacji na mapie');
    const emptyHint = node(empty, 'p');
    button(empty,'Pokaż punkty', () => {
        drawer.open = true;
        if (panel.parentElement.dataset.mapMode === 'map') setSheet(true);
        drawer.scrollIntoView({ block:'nearest' });
    });
    const rail = node(frame, 'div', '', 'visit-rail');
    const prev = button(rail, '‹', () => step(-1));
    prev.setAttribute('aria-label', 'Poprzedni punkt');
    const handles = button(rail, 'Punkty', () => openList(active));
    const next = button(rail, '›', () => step(1));
    next.setAttribute('aria-label', 'Następny punkt');
    function step(delta) {
        const index = list.indexOf(active);
        const visit = index < 0 && delta > 0
            ? groups.find(({ stage }) => stage === activeStage)?.visits[0] ?? list[0]
            : list[index + delta];
        if (visit) select(visit);
    }
    function syncRail() {
        const i = list.indexOf(active);
        prev.disabled = i <= 0;
        next.disabled = i >= list.length - 1;
        handles.replaceChildren();
        const visibleCount = groups.find(({ stage }) => stage === activeStage)?.visits.length ?? list.length;
        node(handles, 'strong', i < 0 ? 'Punkty · ' + visibleCount :
            [active.lab || '#' + active.number, active.time].filter(Boolean).join('  ·  '));
        node(handles, 'small', i < 0 ? activeStage?.title || 'Lista i filtry' :
            [activeStage?.title, active.lab ? '' : active.facility || active.address || 'Brak adresu'].filter(Boolean).join(' · '));
    }
    handles.className = 'map-grip';
    swipe(handles,true);
    const fitButton = button(frame, '⛶', showFullRoute);
    const names = button(frame, 'Aa', () => {
        const visible = names.getAttribute('aria-pressed') !== 'true';
        names.setAttribute('aria-pressed', String(visible));
        canvas.classList.toggle('hide-names', !visible);
    });
    names.className = 'map-names';
    names.title = 'Nazwy placówek';
    names.setAttribute('aria-label', names.title);
    names.setAttribute('aria-pressed', 'true');
    fitButton.className = 'map-fit';
    fitButton.setAttribute('aria-label','Pokaż całą trasę');
    const retry = button(frame,'Ponów', () => { retry.hidden = true; map.reloadTiles(); refresh(); });
    const retryEmpty = button(empty, 'Ponów', () => retry.click());
    const login = node(frame, 'section', '', 'map-login');
    login.hidden = true;
    login.setAttribute('aria-label', 'Logowanie do map');
    const loginText = node(login, 'p');
    loginText.setAttribute('role', 'status');
    const loginButton = node(login, 'div');
    retry.className = 'map-retry';
    retry.hidden = true;
    const reveal = button(frame, 'Pokaż punkt', () => {
        if (!active || list.includes(active)) return;
        const included = new Set([...list, active]);
        list = numberOnMap(allVisits.filter(v => included.has(v)));
        omitted = omitted.filter(o => o.visit !== active);
        reveal.hidden = true;
        updateRowFocus();
        showOmitted();
        showItems();
        refresh();
    });
    reveal.hidden = true;
    reveal.className = 'map-reveal';
    const notice = node(frame, 'div', '', 'map-notice');
    notice.setAttribute('role','status');
    const tools = node(sheet, 'div', '', 'qe-map-tools');
    const navigationStages = node(sheet, 'section', '', 'qe-map-stages');
    navigationStages.setAttribute('aria-label', 'Etapy nawigacji');
    const drawer = node(sheet, 'details', '', 'qe-map-stops');
    const summary = node(drawer, 'summary');
    const filters = node(drawer, 'div', '', 'point-filter');
    const query = node(filters, 'input');
    query.type = 'search';
    query.placeholder = 'Placówka, adres, godzina';
    query.setAttribute('aria-label', 'Szukaj na liście punktów');
    const missingOnly = button(filters, 'Braki', () => {
        missingOnly.setAttribute('aria-pressed', String(missingOnly.getAttribute('aria-pressed') !== 'true'));
        filterList();
    });
    missingOnly.setAttribute('aria-pressed', 'false');
    missingOnly.setAttribute('aria-label', 'Braki · tylko punkty bez lokalizacji');
    query.oninput = filterList;
    const none = node(drawer, 'p', 'Brak pasujących punktów', 'v2-caption');
    function filterList() {
        const fold = s => s.toLowerCase().replaceAll('ł','l').normalize('NFD').replace(/\p{M}/gu,'');
        const needle = fold(query.value.trim());
        let visible = 0;
        for (const [v, b] of buttons) {
            const hide = (missingOnly.getAttribute('aria-pressed') === 'true' && !!v.point) ||
                !fold([v.number,v.time,v.lab,v.facility,v.address].join(' ')).includes(needle);
            b.parentElement.hidden = hide;
            if (!hide) visible++;
        }
        none.hidden = visible > 0;
    }
    function openList(v) {
        drawer.open = true;
        if (panel.parentElement.dataset.mapMode === 'map') setSheet(true);
        const entry = buttons.get(v);
        if (entry?.parentElement.hidden) {
            query.value = '';
            missingOnly.setAttribute('aria-pressed','false');
            filterList();
        }
        if (expanded) sheet.scrollTop = drawer.offsetTop - handle.offsetHeight;
        if (entry && expanded) entry.scrollIntoView({ block: 'nearest' });
        else if (entry) items.scrollTop += entry.getBoundingClientRect().top - items.getBoundingClientRect().top;
    }
    const items = node(drawer, 'div', '', 'qe-map-list');
    const excluded = node(sheet, 'details', '', 'qe-map-omitted');
    const excludedSummary = node(excluded, 'summary');
    const excludedList = node(excluded, 'ul');
    drawer.open = true;
    let routeLoading = '', tilesLoading = false, tileDeadline;
    const tileWarning = 'Podkład mapy wczytuje się zbyt długo. Punkty i przebieg są dostępne, gdy trasa jest gotowa.';
    function updateLoading() {
        const message = routeLoading || (tilesLoading ? 'Wczytywanie podkładu…' : '');
        loading.hidden = !message;
        phase.textContent = message;
        frame.setAttribute('aria-busy', String(Boolean(message)));
    }
    function askSignIn() {
        if (lifetime.signal.aborted || !login.hidden) return;
        // The answer can arrive just after a request gave up waiting for it.
        if (signedIn()) { reload(); return; }
        login.hidden = false;
        empty.hidden = true;
        loginText.textContent = new SignInRequired().message;
        signInButton(loginButton, lifetime.signal).catch(() => {
            if (lifetime.signal.aborted) return;
            login.hidden = true;
            notice.textContent = 'Logowanie Google niedostępne';
            retry.hidden = false;
        });
    }
    function reload() {
        login.hidden = true;
        map.reloadTiles();
        refresh();
    }
    const map = renderMap(canvas, select, error => {
        if (error instanceof SignInRequired) { askSignIn(); return; }
        retry.hidden = false;
        notice.textContent = 'Błąd podkładu';
        warning.textContent = 'Nie udało się pobrać części podkładu mapy.';
    }, busy => {
        clearTimeout(tileDeadline);
        tilesLoading = busy;
        if (!busy && warning.textContent === tileWarning) warning.textContent = '';
        if (busy) {
            tileDeadline = setTimeout(() => {
                tilesLoading = false;
                warning.textContent = tileWarning;
                retry.hidden = false;
                notice.textContent = 'Brak podkładu';
                updateLoading();
            }, 12000);
        }
        updateLoading();
    });
    const buttons = new Map();
    onIdentity(() => { if (!login.hidden) reload(); }, lifetime.signal);
    let focusOnShow = false;
    let job, active = list.find(v => v.row === selected);
    let groups = [], activeStage, routeLines = [];
    function stageFor(visit) {
        if (!list.includes(visit)) return;
        // A shared lab stays in the current stage until a point beyond it is selected.
        if (activeStage?.visits.includes(visit)) return activeStage;
        return groups.find(({ stage, visits }) => stage.kind !== 'whole' && visits.includes(visit))?.stage;
    }
    function drawRoute() {
        const group = groups.find(({ stage }) => stage === activeStage);
        map.draw(group?.visits ?? list, group ? routeLines.filter(line => line.stage === activeStage) : routeLines, resolve === resolveRoute);
    }
    function setStage(stage) {
        if (activeStage === stage) return;
        activeStage = stage;
        drawRoute();
        syncRail();
        for (const choice of navigationStages.querySelectorAll('.qe-map-stage-choice')) {
            choice.setAttribute('aria-pressed', String(stages[Number(choice.dataset.stage)] === stage));
        }
    }
    function showFullRoute() {
        setStage(undefined);
        map.fit();
    }

    navigationStages.before(drawer);
    const label = v => (v.lab || v.number) + ' – ' + (v.address || (v.point ? v.facility : 'Brak adresu'));
    /** Czego arkusz nie podał w adresie odczytanym z nazwy. */
    const guessNote = v => !v.guess || !v.address ? ''
        : v.guess === 'town' ? 'Brak miejscowości w pliku, przyjęto Warszawę' : 'Adres niepewny, sprawdź zapis w pliku';
    const sourceLabel = v => v.lab || 'Trasa #' + sourceNumbers.get(v);
    const visitDetails = v => [v.time, v.lab ? '' : v.facility].filter(Boolean).join(' · ');
    const countLabel = () => list.length + ' z ' + allVisits.length;
    function highlight(v) {
        active = v;
        reveal.hidden = !v || list.includes(v);
        syncRail();
        for (const item of list) {
            rows.get(item.row)?.classList.toggle('map-active', item === v);
            buttons.get(item)?.setAttribute('aria-current', String(item === v));
        }
    }
    function select(v) {
        setStage(stageFor(v));
        highlight(v);
        onSelect?.(v.row);
        const row = rows.get(v.row);
        const table = row?.closest('.table-container');
        if (row?.offsetWidth && table && panel.parentElement.dataset.mapMode === 'split') {
            table.scrollTop += row.getBoundingClientRect().top - table.getBoundingClientRect().top - 12;
        }
        const entry = buttons.get(v);
        if (drawer.open && entry) items.scrollTop += entry.getBoundingClientRect().top - items.getBoundingClientRect().top;
        if (!v.point) openList(v);
        if (v.point && expanded) setSheet(false);
        const content = document.createElement('div');
        const visible = groups.find(({ stage }) => stage === activeStage)?.visits ?? list;
        const group = visible.filter(item => item === v || v.point && String(item.point) === String(v.point));
        if (group.length > 1) {
            const times = node(content, 'div', '', 'popup-times');
            for (const visit of group) {
                const b = button(times, [visit.lab || visit.number, visit.time].filter(Boolean).join(' · '), () => select(visit));
                b.setAttribute('aria-current', String(visit === v));
            }
        }
        node(content, 'strong', v.lab || label(v));
        if (v.lab && v.address) node(content, 'div', v.address);
        if (v.number !== sourceNumbers.get(v)) node(content, 'small', sourceLabel(v));
        const details = visitDetails(v);
        if (details) node(content, 'div', details);
        if (v.notes) node(content, 'div', v.notes);
        if (guessNote(v)) node(content, 'small', guessNote(v));
        if (v.point || v.address) link(content, 'Nawiguj ↗', [v]);
        map.focus(v, content);
        const times = content.querySelector('.popup-times');
        if (times) times.scrollLeft = times.querySelector('[aria-current=true]').offsetLeft - times.clientWidth / 3;
    }
    function showOmitted() {
        excluded.hidden = !omitted.length;
        excludedSummary.textContent = 'Pominięte punkty (' + omitted.length + ')';
        excludedList.replaceChildren();
        for (const { visit, reason } of omitted) {
            node(excludedList, 'li', [sourceLabel(visit), visit.address, visitDetails(visit), reason].filter(Boolean).join(' · '));
        }
    }

    function showItems() {
        const scroll = items.scrollTop;
        items.replaceChildren();
        buttons.clear();
        drawer.hidden = !list.length;
        summary.textContent = visitCount(list);
        for (const v of list) {
            const item = node(items, 'div');
            const entry = button(item, '', () => select(v));
            node(entry, 'strong', v.time);
            const copy = node(entry, 'span', v.lab || '');
            if (v.lab) node(entry, 'i', '', 'point-lab').append(flask());
            else {
                // The number stands in its circle, and the text stays „1 – address” for a screen reader.
                node(copy, 'b', String(v.number));
                node(copy, 'i', ' – ');
                copy.append(v.address || (v.point ? v.facility : 'Brak adresu'));
            }
            entry.classList.toggle('is-lab', !!v.lab);
            entry.classList.toggle('is-missing', !v.point);
            const issue = v.point ? '' : !v.address && !v.candidates?.length && !(v.place && v.lookupFailed) ? 'Uzupełnij adres w pliku'
                : v.lookupFailed ? 'Usługa niedostępna · ponów'
                : v.candidates?.length ? 'Wybierz lokalizację'
                : v.candidates ? 'Brak dopasowania' : 'Sprawdzanie adresu';
            // A laboratory is known by its name, so the address stands below it, as the facility does below a pickup.
            if (v.lab && v.address) node(entry, 'small', v.address);
            if (v.facility && !v.lab && (v.address || !v.point)) node(entry, 'small', v.facility);
            if (issue) node(entry, 'small', issue, 'point-issue');
            if (guessNote(v)) node(entry, 'small', guessNote(v), 'point-issue');
            buttons.set(v, entry);
            if (!v.point) {
                const candidates = v.candidates || [];
                const options = candidates.length ? node(item, 'details', '', 'map-address-options') : item;
                if (candidates.length) node(options, 'summary', 'Sprawdź lokalizację (' + candidates.length + ')');
                for (const c of candidates) {
                    button(options, c.label, async () => {
                        if (accountSignal.aborted) return;
                        // Without storage the choice still holds until the preview closes.
                        await confirmPoint(placeKey(v), c, accountSignal).catch(error => console.warn('Nie zapisano wybranej lokalizacji:', error));
                        if (accountSignal.aborted) return;
                        for (const other of list) if (placeKey(other) === placeKey(v)) other.point = c.point;
                        refresh();
                    });
                }
                if (v.address) {
                    const check = link(options, 'Sprawdź adres ↗', [v]);
                    // Beside the point there is room for the mark only.
                    if (options === item) {
                        item.classList.add('has-check');
                        check.textContent = '↗';
                        check.title = 'Sprawdź adres w Mapach Google';
                        check.setAttribute('aria-label', 'Sprawdź adres: ' + v.address);
                    }
                }
            }
        }
        filterList();
        syncRail();
        if (active) highlight(active);
        items.scrollTop = scroll;
    }
    function controls(complete) {
        tools.replaceChildren();
        button(tools, 'Pokaż całą trasę', showFullRoute);
        if (!complete) button(tools, 'Ponów', refresh);
        navigationStages.replaceChildren();
        const shown = new Set(list);
        for (const { stage } of groups) {
            const start = stage.visits[0], end = stage.visits.at(-1);
            const { title } = stage;
            const stops = stage.visits.filter(v => shown.has(v) || (stage.kind !== 'whole' &&
                (v === start || v === end) && v.lab));
            const group = node(navigationStages, 'div', '', 'qe-map-stage');
            node(group, 'strong', title);
            if (stage.kind !== 'whole') {
                const choice = button(group, 'Pokaż na mapie', () => {
                    if (stage !== activeStage && !stage.visits.includes(active)) highlight(null);
                    setStage(stage);
                    map.fit();
                    if (expanded) setSheet(false);
                });
                choice.className = 'qe-map-stage-choice';
                choice.dataset.stage = stages.indexOf(stage);
                choice.setAttribute('aria-label', 'Pokaż na mapie · ' + title);
                choice.setAttribute('aria-pressed', String(stage === activeStage));
            }
            const missing = stops.filter(v => !v.point && !v.address);
            if (missing.length) {
                node(group, 'small', 'Brak adresu · ' + missing.map(v => v.lab || v.facility || (shown.has(v) ? 'punkt ' + v.number : sourceLabel(v))).join(', '));
                continue;
            }
            const actions = node(group, 'div', '', 'qe-map-stage-links');
            const parts = navigationParts(stops);
            for (const [index, part] of parts.entries()) {
                const action = link(actions, parts.length === 1 ? 'Nawiguj ↗' : 'Część ' + (index + 1) + ' ↗', part);
                action.setAttribute('aria-label', title + ' · ' + action.textContent);
            }
            if (stops.some(v => !shown.has(v))) node(group, 'small', 'Nawigacja obejmuje też laboratorium na granicy etapu.');
        }
    }
    async function refresh() {
        if (lifetime.signal.aborted) return;
        job?.abort();
        job = new AbortController();
        const signal = job.signal;
        const shown = new Set(list);
        groups = stages.map(stage => ({ stage, visits: stage.visits.filter(v => shown.has(v)) }))
            .filter(group => group.visits.length);
        if (!groups.some(({ stage }) => stage === activeStage)) activeStage = undefined;
        routeLines = [];
        syncRail();
        tools.replaceChildren();
        empty.hidden = true;
        notice.textContent = '';
        warning.textContent = '';
        retry.hidden = true;
        announce(visitCount(list));
        navigationStages.replaceChildren();
        if (!list.length) {
            routeLoading = '';
            notice.textContent = 'Brak punktów · sprawdź filtry';
            updateLoading();
            status.textContent = 'Brak punktów spełniających filtry (' + countLabel() + ').';
            return;
        }
        let previewed = false;
        const progress = message => {
            if (signal.aborted) return;
            // Show resolved pins while waiting for the road geometry.
            if (!previewed && message.startsWith('Wyznaczanie') && list.some(v => v.point)) {
                previewed = true;
                drawRoute();
                showItems();
            }
            routeLoading = message;
            status.textContent = message;
            updateLoading();
        };
        const started = performance.now();
        const record = (phase, level) => logAction('map', {
            phase, durationMs: performance.now() - started
        }, level);
        progress('Ładowanie mapy…');
        try {
            const { complete, lines, failure, signIn } = await resolve(list, signal, progress, { groups });
            if (signal.aborted) return;
            routeLines = lines;
            showItems();
            drawRoute();
            const km = lines.reduce((s, l) => s + l.distance, 0) / 1000;
            const min = Math.round(lines.reduce((s, l) => s + l.time, 0) / 60);
            const missing = list.filter(v => !v.point).length;
            const stats = km.toLocaleString('pl', { maximumFractionDigits: 1 }) + ' km · ' + (min < 60 ? min + ' min' : Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + min % 60 + ' min' : '')) + ' jazdy';
            const coverage = 'Na mapie: ' + (list.length - missing) + ' z ' + list.length;
            status.textContent = [coverage, complete ? stats : 'Trasa niepełna', failure].filter(Boolean).join(' · ');
            const addressCount = new Set(list.map(v => v.key).filter(Boolean)).size;
            // The list of points has its own count of pickups and labs.
            node(status, 'small', [skipped || omitted.length ? 'Pominięte: ' + (skipped + omitted.length) : '',
                'Adresy: ' + addressCount, 'Wiersze tabeli: ' + model.rows.length].filter(Boolean).join(' · '));
            announce(visitCount(list));
            retry.hidden = complete || (!failure && missing > 0 && list.every(v => v.point || !v.address));
            empty.hidden = missing !== list.length;
            retryEmpty.hidden = retry.hidden;
            emptyHint.textContent = failure || (retry.hidden ? 'Brak adresów w pliku.' : 'Sprawdź adresy na liście punktów.');
            if (!complete) notice.textContent = missing ? coverage + ' · Braki: ' + missing : 'Trasa niepełna';
            if (active?.point && list.includes(active) && !expanded) {
                if (panel.offsetWidth) select(active);
                else focusOnShow = true;
            }
            else if (active && list.includes(active) && !active.point && !expanded && panel.offsetWidth) openList(active);
            else if (active && !list.includes(active)) notice.textContent += ' · Wizyta poza filtrem';
            controls(retry.hidden);
            if (signIn) askSignIn();
            if (!login.hidden) empty.hidden = retry.hidden = true;
            record(complete ? 'ready' : 'incomplete', complete ? 'INFO' : 'WARN');
        } catch {
            if (signal.aborted) return;
            status.textContent = 'Błąd wyświetlania mapy. Tabela jest nadal dostępna.';
            record('error', 'ERROR');
            notice.textContent = 'Błąd mapy';
            retry.hidden = false;
            controls(false);
        } finally {
            if (signal.aborted) record('cancelled');
            if (!signal.aborted) {
                routeLoading = '';
                updateLoading();
            }
        }
    }
    function selectTableRow(e) {
        if (panel.parentElement.dataset.mapMode !== 'split' || e.target.closest('button,a')) return;
        const visit = list.find(v => rows.get(v.row) === e.target.closest('tr'));
        if (!visit) return;
        if (e.type === 'keydown') e.preventDefault();
        select(visit);
    }
    function updateRowFocus() {
        const split = panel.parentElement.dataset.mapMode === 'split';
        const includedRows = new Set(list.map(v => v.row));
        for (const [index, row] of rows) {
            if (split && includedRows.has(index)) row?.setAttribute('tabindex', '0');
            else row?.removeAttribute('tabindex');
        }
    }
    body.addEventListener('click', selectTableRow, { signal: lifetime.signal });
    body.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') selectTableRow(e);
    }, { signal: lifetime.signal });
    showOmitted();
    showItems();
    updateRowFocus();
    refresh();
    return {
        resize() {
            setSheet(false);
            updateRowFocus();
            map.resize();
            if (focusOnShow && active && list.includes(active)) select(active);
            focusOnShow = false;
        },
        toggleSheet() { setSheet(!expanded); },
        closeSheet() { if (!expanded) return false; setSheet(false); return true; },
        suspend() { updateRowFocus(); },
        pick(row) {
            const visit = allVisits.find(v => v.row === row);
            if (!visit) return;
            if (list.includes(visit)) {
                highlight(visit);
                focusOnShow = true;
            }
            else {
                highlight(visit);
                notice.textContent = sourceLabel(visit) + ' poza filtrem';
                map.fit();
            }
        },
        destroy() {
            if (lifetime.signal.aborted) return;
            clearTimeout(tileDeadline);
            lifetime.abort();
            job?.abort();
            highlight(null);
            for (const row of rows.values()) row?.removeAttribute('tabindex');
            map.destroy();
        }
    };
}
