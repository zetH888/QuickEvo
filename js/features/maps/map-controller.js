import { visits, navigation, filterVisits } from './route-model.js?v=5';
import { confirmPoint, resolveRoute } from '../../services/maps-service.js?v=6';
import { renderMap } from './map-renderer.js?v=5';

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
}

function addFilters(panel, { hasTime, hasLabs, onApply }) {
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

    const timed = hasTime ? checkbox('Tylko z poprawną godziną', true) : null;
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

export function mount({ panel, body, model, selected }, resolve = resolveRoute) {
    const rows = new Map(model.rows.map((r, i) => [r.originalRowIndex, body.rows[i]]));
    const allVisits = visits(model, (_, row) => rows.get(row)?.classList.contains('highlight-lab'));
    const hasTime = model.headerMap.GODZ != null;
    let { included: list, omitted } = filterVisits(allVisits, { timed: hasTime });
    addFilters(panel, { hasTime, hasLabs: allVisits.some(visit => visit.lab), onApply: options => {
        const next = filterVisits(allVisits, options);
        const same = next.included.length === list.length && next.included.every((visit, index) => visit === list[index]);
        omitted = next.omitted;
        showOmitted();
        if (same) return;
        highlight(null);
        list = next.included;
        map.draw([], [], false);
        showItems();
        refresh();
    } });
    if (!hasTime) node(panel, 'small', 'Brak rozpoznanej kolumny z godziną. Filtr godzin jest niedostępny.', 'qe-map-note');
    const status = node(panel, 'div');
    status.setAttribute('role', 'status');
    const frame = node(panel, 'div', '', 'qe-map-frame');
    const canvas = node(frame, 'div', '', 'qe-map-canvas');
    const loading = node(frame, 'div', '', 'qe-map-loading');
    loading.setAttribute('aria-hidden', 'true');
    node(loading, 'span', '', 'qe-map-spinner');
    const phase = node(loading, 'span');
    const warning = node(panel, 'div');
    const drawer = node(panel, 'details', '', 'qe-map-stops');
    const summary = node(drawer, 'summary');
    const items = node(drawer, 'div', '', 'qe-map-list');
    const excluded = node(panel, 'details', '', 'qe-map-omitted');
    const excludedSummary = node(excluded, 'summary');
    const excludedList = node(excluded, 'ul');
    const tools = node(panel, 'div', '', 'qe-map-tools');
    let routeLoading = '', tilesLoading = false, tileDeadline;
    const tileWarning = 'Podkład mapy wczytuje się zbyt długo. Punkty i przebieg są dostępne, gdy trasa jest gotowa.';
    function updateLoading() {
        const message = routeLoading || (tilesLoading ? 'Wczytywanie podkładu…' : '');
        loading.hidden = !message;
        phase.textContent = message;
        frame.setAttribute('aria-busy', String(Boolean(message)));
    }
    const map = renderMap(canvas, select, () => {
        warning.textContent = 'Nie udało się pobrać części podkładu mapy.';
    }, busy => {
        clearTimeout(tileDeadline);
        tilesLoading = busy;
        if (!busy && warning.textContent === tileWarning) warning.textContent = '';
        if (busy) {
            tileDeadline = setTimeout(() => {
                tilesLoading = false;
                warning.textContent = tileWarning;
                updateLoading();
            }, 12000);
        }
        updateLoading();
    });
    const buttons = new Map();
    const lifetime = new AbortController();
    let job, active = list.find(v => v.row === selected);
    const mobile = () => matchMedia('(max-width:900px)').matches;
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
    function select(v, group = [v]) {
        highlight(v);
        const row = rows.get(v.row);
        const table = row?.closest('.table-container');
        if (row?.offsetWidth && table) table.scrollTop += row.getBoundingClientRect().top - table.getBoundingClientRect().top - 48;
        if (drawer.open) items.scrollTop = buttons.get(v).offsetTop - items.firstElementChild.offsetTop;
        if (!v.point) drawer.open = true;
        if (mobile() && v.point) drawer.open = false;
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
            node(excludedList, 'li', label(visit) + ' · ' + reason);
        }
    }

    function showItems() {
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
    }
    function controls(complete) {
        tools.replaceChildren();
        button(tools, 'Cała trasa', map.fit);
        if (!complete) button(tools, 'Ponów', refresh);
        if (list.length && list.every(v => v.point || v.address)) {
            // Mobile Google Maps URLs allow three intermediate waypoints.
            for (let i = 0; i < Math.max(1, list.length - 1); i += 4) {
                const part = list.slice(i, i + 5);
                link(tools, list.length <= 5 ? (complete ? 'Nawiguj ↗' : 'Sprawdź adresy w Google Maps ↗') : 'Nawiguj ' + part[0].number + '–' + part.at(-1).number + ' ↗', part);
            }
        }
    }
    async function refresh() {
        if (lifetime.signal.aborted) return;
        job?.abort();
        job = new AbortController();
        const signal = job.signal;
        tools.replaceChildren();
        if (!list.length) {
            routeLoading = '';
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
            warning.textContent = '';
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
            drawer.open = missing > 0 || (mobile() && panel.parentElement.dataset.mapMode === 'split');
            controls(complete);
        } catch {
            if (signal.aborted) return;
            status.textContent = 'Błąd wyświetlania mapy. Tabela jest nadal dostępna.';
            controls(false);
        } finally {
            if (!signal.aborted) {
                routeLoading = '';
                updateLoading();
            }
        }
    }
    body.addEventListener('click', e => {
        if (panel.parentElement.dataset.mapMode !== 'split' || e.target.closest('button,a')) return;
        const visit = list.find(v => rows.get(v.row) === e.target.closest('tr'));
        if (visit) select(visit);
    }, { signal: lifetime.signal });
    showOmitted();
    showItems();
    refresh();
    return {
        resize() {
            if (mobile()) drawer.open = panel.parentElement.dataset.mapMode === 'split';
            map.resize();
        },
        destroy() {
            if (lifetime.signal.aborted) return;
            clearTimeout(tileDeadline);
            lifetime.abort();
            job?.abort();
            highlight(null);
            map.destroy();
        }
    };
}
