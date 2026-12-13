import { visits, navigation, filterVisits, routeStages, navigationParts } from './route-model.js?v=7';
import { compileKeyLabTokenSets, getLabLabel, KEY_LAB_TOKEN_SETS } from '../../core/search-engine.js';
import { confirmPoint, resolveRoute } from '../../services/maps-service.js?v=6';
import { renderMap } from './map-renderer.js?v=5';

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

function addFilters(panel, { hasTime, hasLabs, onApply, timedOnly }) {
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

    const timed = hasTime ? checkbox('Tylko z poprawną godziną', timedOnly) : null;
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
        onApply({ timed: timed?.checked, addressed: addressed.checked, kind: kind?.value });
    };
}

export function mount({ panel, body, model, selected, onSelect, updateSummary }, resolve = resolveRoute) {
    const rows = new Map(model.rows.map((r, i) => [r.originalRowIndex, body.rows[i]]));
    const allVisits = visits(model, facility => getLabLabel(facility, labTokens));
    const stages = routeStages(allVisits);
    const hasTime = model.headerMap.GODZ != null;
    const timedOnly = hasTime && !filterVisits(allVisits, { timed:true }).omitted.some(o => o.visit.row === selected);
    let { included: list, omitted } = filterVisits(allVisits, { timed: timedOnly });
    const sheet = node(panel, 'section', '', 'map-sheet');
    sheet.setAttribute('aria-label', 'Punkty, kółka i filtry');
    const handle = button(sheet, 'Punkty, kółka i filtry  ↓', () => setSheet(false));
    handle.className = 'sheet-handle';
    let expanded = false, brief = 'Punkty', dragStart;
    function setSheet(open) {
        expanded = open;
        sheet.classList.toggle('is-open',open);
        updateSummary?.(brief,open);
        if (open) handle.focus({ preventScroll:true });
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

    addFilters(toolbar, { hasTime, timedOnly, hasLabs: allVisits.some(visit => visit.lab), onApply: options => {
        const next = filterVisits(allVisits, options);
        const same = next.included.length === list.length && next.included.every((visit, index) => visit === list[index]);
        omitted = next.omitted;
        showOmitted();
        if (same) return;
        const previous = active;
        highlight(null);
        active = previous;
        list = next.included;
        updateRowFocus();
        map.draw([], [], false);
        showItems();
        refresh();
    } });
    if (!hasTime) node(sheet, 'small', 'Brak rozpoznanej kolumny z godziną. Filtr godzin jest niedostępny.', 'qe-map-note');
    const status = node(toolbar, 'div');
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
    node(empty,'p','Sprawdź adresy na liście punktów lub ponów wyszukiwanie.');
    button(empty,'Pokaż punkty', () => {
        drawer.open = true;
        if (panel.parentElement.dataset.mapMode === 'map') setSheet(true);
        drawer.scrollIntoView({ block:'nearest' });
    });
    const handles = button(frame, '⌃  Punkty', () => setSheet(true));
    handles.className = 'map-grip';
    swipe(handles,true);
    const fitButton = button(frame,'⛶', () => map.fit());
    fitButton.className = 'map-fit';
    fitButton.setAttribute('aria-label','Pokaż całą trasę');
    const retry = button(frame,'Ponów', () => { retry.hidden = true; map.reloadTiles(); refresh(); });
    retry.className = 'map-retry';
    retry.hidden = true;
    const notice = node(frame, 'div', '', 'map-notice');
    notice.setAttribute('role','status');
    const tools = node(sheet, 'div', '', 'qe-map-tools');
    const navigationStages = node(sheet, 'section', '', 'qe-map-stages');
    navigationStages.setAttribute('aria-label', 'Etapy nawigacji');
    const drawer = node(sheet, 'details', '', 'qe-map-stops');
    const summary = node(drawer, 'summary');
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
    const map = renderMap(canvas, select, () => {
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
    const lifetime = new AbortController();
    let focusOnShow = false;
    let job, active = list.find(v => v.row === selected);
    const label = v => v.number + ' – ' + (v.address || 'Brak adresu');
    const visitDetails = v => [v.time, v.lab ? 'LAB' : '', v.facility].filter(Boolean).join(' · ');
    const countLabel = () => list.length + ' z ' + allVisits.length;
    function highlight(v) {
        active = v;
        for (const item of list) {
            rows.get(item.row)?.classList.toggle('map-active', item === v);
            buttons.get(item)?.setAttribute('aria-current', String(item === v));
        }
    }
    function select(v, group = list.filter(item => item === v || v.point && String(item.point) === String(v.point))) {
        highlight(v);
        onSelect?.(v.row);
        const row = rows.get(v.row);
        const table = row?.closest('.table-container');
        if (row?.offsetWidth && table && panel.parentElement.dataset.mapMode === 'split') {
            table.scrollTop += row.getBoundingClientRect().top - table.getBoundingClientRect().top - 12;
        }
        const entry = buttons.get(v);
        if (drawer.open && entry) items.scrollTop += entry.getBoundingClientRect().top - items.getBoundingClientRect().top;
        if (!v.point) drawer.open = true;
        if (v.point && expanded) setSheet(false);
        const content = document.createElement('div');
        if (group.length > 1) {
            for (const visit of group) button(content, visit.number + ' · ' + (visit.time || '–'), () => select(visit, group));
        }
        node(content, 'strong', label(v));
        const details = visitDetails(v);
        if (details) node(content, 'div', details);
        if (v.notes) node(content, 'div', v.notes);
        if (v.point || v.address) link(content, 'Nawiguj ↗', [v]);
        map.focus(v, content);
    }
    function showOmitted() {
        excluded.hidden = !omitted.length;
        excludedSummary.textContent = 'Pominięte punkty (' + omitted.length + ')';
        excludedList.replaceChildren();
        for (const { visit, reason } of omitted) {
            node(excludedList, 'li', [label(visit), visitDetails(visit), reason].filter(Boolean).join(' · '));
        }
    }

    function showItems() {
        const scroll = items.scrollTop;
        items.replaceChildren();
        buttons.clear();
        drawer.hidden = !list.length;
        summary.textContent = 'Punkty (' + countLabel() + ')';
        for (const v of list) {
            const item = node(items, 'div');
            const entry = button(item, '', () => select(v));
            node(entry, 'span', label(v));
            const details = [visitDetails(v), v.point ? '' : 'Do sprawdzenia'].filter(Boolean).join(' · ');
            if (details) node(entry, 'small', details);
            buttons.set(v, entry);
            if (!v.point) {
                for (const c of v.candidates || []) {
                    button(item, 'Wybierz · ' + c.label, async () => {
                        await confirmPoint(v.key, c);
                        for (const other of list) if (other.key === v.key) other.point = c.point;
                        refresh();
                    });
                }
                if (v.address) link(item, 'Sprawdź adres ↗', [v]);
            }
        }
        if (active) highlight(active);
        items.scrollTop = scroll;
    }
    function controls(complete) {
        tools.replaceChildren();
        button(tools, 'Pokaż całą trasę', map.fit);
        if (!complete) button(tools, 'Ponów', refresh);
        navigationStages.replaceChildren();
        const shown = new Set(list);
        const labels = { approach: 'Dojazd', transfer: 'Przejazd między kółkami', onward: 'Dalsza trasa', whole: 'Cała trasa' };
        let lap = 0;
        for (const stage of stages) {
            const start = stage.visits[0], end = stage.visits.at(-1);
            let title = labels[stage.kind];
            if (stage.kind === 'lap') title = 'Kółko ' + ++lap + ' · ' + start.lab;
            if (stage.kind === 'transfer' && lap === 0) title = 'Dojazd do kółka';
            if (!stage.visits.some(v => shown.has(v))) continue;
            const stops = stage.visits.filter(v => shown.has(v) || (stage.kind !== 'whole' &&
                (v === start || v === end) && v.lab));
            const group = node(navigationStages, 'div', '', 'qe-map-stage');
            node(group, 'strong', title);
            const missing = stops.filter(v => !v.point && !v.address);
            if (missing.length) {
                node(group, 'small', 'Brak adresu · ' + missing.map(v => v.facility || 'punkt ' + v.number).join(', '));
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
        tools.replaceChildren();
        empty.hidden = true;
        notice.textContent = '';
        warning.textContent = '';
        retry.hidden = true;
        announce('Punkty · ' + list.length);
        navigationStages.replaceChildren();
        if (!list.length) {
            routeLoading = '';
            notice.textContent = 'Brak punktów · sprawdź filtry';
            updateLoading();
            status.textContent = 'Brak punktów spełniających filtry (' + countLabel() + ').';
            return;
        }
        const progress = message => {
            if (signal.aborted) return;
            routeLoading = message;
            status.textContent = message;
            updateLoading();
        };
        progress('Ładowanie mapy…');
        try {
            const result = await resolve(list, signal, progress);
            if (signal.aborted) return;
            const { complete, lines, failure } = result;
            showItems();
            map.draw(list, lines, resolve === resolveRoute);
            const km = lines.reduce((s, l) => s + l.distance, 0) / 1000;
            const min = Math.round(lines.reduce((s, l) => s + l.time, 0) / 60);
            const missing = list.filter(v => !v.point).length;
            const stats = km.toLocaleString('pl', { maximumFractionDigits: 1 }) + ' km · ' + min + ' min jazdy';
            status.textContent = [list.length + ' ' + ({one:'wizyta', few:'wizyty'}[new Intl.PluralRules('pl').select(list.length)] || 'wizyt'), complete ? stats : 'Trasa niepełna',
                missing ? 'Bez lokalizacji: ' + missing : '', failure].filter(Boolean).join(' · ');
            const addressCount = new Set(list.map(v => v.key).filter(Boolean)).size;
            status.textContent += ' · Adresy: ' + addressCount + ' · Wiersze tabeli: ' + model.rows.length;
            announce('Punkty · ' + list.length);
            retry.hidden = complete;
            empty.hidden = missing !== list.length;
            if (!complete) notice.textContent = 'Trasa niepełna' + (missing ? ' · Bez lokalizacji: ' + missing : '');
            if (active?.point && list.includes(active) && !expanded) {
                if (panel.offsetWidth) select(active);
                else focusOnShow = true;
            }
            else if (active && !list.includes(active)) notice.textContent += ' · Wizyta poza filtrem';
            controls(complete);
        } catch {
            if (signal.aborted) return;
            status.textContent = 'Błąd wyświetlania mapy. Tabela jest nadal dostępna.';
            notice.textContent = 'Błąd mapy';
            retry.hidden = false;
            controls(false);
        } finally {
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
            if (focusOnShow && active?.point && list.includes(active)) select(active);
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
                notice.textContent = 'Wybrana wizyta poza filtrem';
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
