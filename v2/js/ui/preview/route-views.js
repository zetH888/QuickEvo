import { displayVisit, supportsMap, mapAddress, labAddresses } from '../../core/formatters/visit-address.js';
import { visits, normalize } from '../../features/maps/route-model.js';
import { compileKeyLabTokenSets, getLabLabel, KEY_LAB_TOKEN_SETS } from '../../core/search-engine.js';

const labs = compileKeyLabTokenSets(KEY_LAB_TOKEN_SETS);
function add(parent, tag, text = '', className = '') {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    parent.append(el);
    return el;
}
function action(parent, label, fn) {
    const el = add(parent, 'button', label);
    el.type = 'button';
    el.onclick = fn;
    return el;
}

// A single instance owns the table, timeline and Leaflet map for one source file.
export function attachViews(view, body, model, selected, { trackHistory = true, getRouteModels, days, day, onDayChange, mode: initialMode } = {}) {
    const root = view.querySelector('#preview-container');
    const table = body.closest('.table-container');
    if (!root || !table) return;
    // Only a resolved day may be mapped. Never route across weekday boundaries.
    const canMap = supportsMap(model) &&
        (model.headerMap.DZIEN == null || (day != null && model.rows === day.rows));
    const tabs = add(root, 'div', '', 'qe-map-tabs');
    tabs.setAttribute('role','group');
    tabs.setAttribute('aria-label','Widok trasy');
    const hint = add(root, 'div', 'Przewiń tabelę w bok  ↔', 'table-hint');
    table.before(tabs, hint);
    const panel = add(root, 'section', '', 'qe-map-panel');
    const timeline = add(root, 'ol', '', 'route-timeline');
    const full = add(root, 'dialog', '', 'full-map');
    full.dataset.mapMode = 'map';
    full.setAttribute('aria-label','Mapa trasy');
    const bar = add(full,'div','','full-bar');
    const close = action(bar, '←', exitFull);
    close.setAttribute('aria-label','Wróć do trasy');
    const title = document.getElementById('route-title')?.textContent || 'Mapa';
    add(bar, 'strong', day ? day.name + ' · ' + title : title);
    const summary = action(bar, 'Punkty', () => current?.toggleSheet());
    summary.className = 'full-summary';
    summary.setAttribute('aria-label','Punkty, kółka i filtry');
    summary.setAttribute('aria-expanded','false');
    summary.disabled = true;

    const fileName = history.state?.fileName;
    const positions = new Map(), life = new AbortController();
    const rows = new Map(model.rows.map((r,i) => [r.originalRowIndex,body.rows[i]]));
    const entries = new Map();
    let current, pending = false, disposed = false, mode, previous = 'table', selectionChanged = false;

    function select(row) {
        if (row === selected) return;
        const old = rows.get(selected);
        old?.classList.remove('highlighted-row','map-active');
        entries.get(selected)?.removeAttribute('aria-current');
        selected = row;
        entries.get(row)?.setAttribute('aria-current','true');
        rows.get(row)?.classList.add('highlighted-row');
        selectionChanged = true;
        if (trackHistory && history.state?.view === 'preview') history.replaceState({ ...history.state, rowIndex:row }, '');
    }
    // Preserve each source row as the shared scroll and selection anchor.
    const sourceVisits = visits(model, facility => getLabLabel(facility, labs));
    const points = sourceVisits.map(displayVisit);
    function prepareMapVisits() {
        let knownLabs;
        return sourceVisits.map(visit => {
            let address = mapAddress(visit);
            if (!address && visit.lab && getRouteModels) {
                knownLabs ??= labAddresses(getRouteModels(), name => getLabLabel(name, labs), normalize);
                address = knownLabs.get(visit.lab);
            }
            if (!address || address === visit.address) return visit;
            return { ...visit, address, key: normalize(address) };
        });
    }
    let stopCount = 0;
    function showStops() {
        if (!points.length) return;
        const byRow = new Map(points.map(v => [v.row, v]));
        table.classList.add('stop-list');
        stopCount = points.length;
        hint.hidden = true;
        for (const source of model.rows) {
            const row = rows.get(source.originalRowIndex);
            const v = byRow.get(source.originalRowIndex);
            const card = add(row, 'td', '', 'stop-card');
            if (!v) {
                card.classList.add('stop-info');
                card.textContent = source.cells.filter(x => x != null && String(x).trim()).join(' · ');
                continue;
            }
            row.classList.toggle('highlight-lab', Boolean(v.lab));
            const details = add(card,'details');
            const face = add(details,'summary');
            face.addEventListener('keydown', e => e.stopPropagation());
            const clock = add(face,'span','','stop-clock');
            clock.setAttribute('aria-label', 'Punkt ' + v.number + ', ' + (v.time || 'bez godziny'));
            if (v.time) add(clock,'strong',v.time);
            else {
                row.classList.add('on-call');
                clock.title = 'Na telefon';
                clock.setAttribute('aria-label','Punkt ' + v.number + ', na telefon');
                clock.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M4 3h4l2 5-3 2c1 3 4 6 7 7l2-3 5 2v4c0 1-1 2-3 2C10 21 3 14 2 6c0-2 1-3 2-3Z"/></svg>';
            }
            add(clock,'small',String(v.number).padStart(2,'0'));
            const copy = add(face,'span','','stop-copy');
            add(copy,'strong',v.lab || v.facility || 'Bez nazwy');
            if (v.address) add(copy,'span',v.address);
            if (v.notes && (v.time || !/^na telefon$/i.test(v.notes))) add(copy,'small',v.notes);
            const fields = add(details,'dl');
            if (!v.time) {
                add(fields,'dt','Rodzaj wizyty');
                add(fields,'dd','Na telefon');
            }
            source.cells.forEach((value,i) => {
                if (value == null || !String(value).trim()) return;
                add(fields,'dt',model.headers[i] || 'Kolumna ' + (i+1));
                add(fields,'dd',String(value));
            });
            if (canMap) {
                const pin = action(card,'',() => {
                    select(v.row);
                    current?.pick(v.row);
                    switchMode('map');
                });
                pin.className = 'stop-pin';
                pin.setAttribute('aria-label','Pokaż punkt ' + v.number + ' na mapie');
                pin.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.8"/></svg>';
            }
        }
    }
    showStops();
    function makeTimeline() {
        for (const v of points) {
            const item = add(timeline, 'li');
            const details = add(item, 'details');
            const line = add(details, 'summary');
            entries.set(v.row, details);
            if (v.row === selected) details.setAttribute('aria-current','true');
            add(line,'span', String(v.number), 'visit-number');
            add(line,'time',v.time || 'Tel.');
            const copy = add(line,'span');
            add(copy,'strong', v.lab || v.facility || 'Bez nazwy');
            if (v.address) add(copy,'small',v.address);
            if (v.notes) add(copy,'small',v.notes);
            const info = add(details,'dl');
            const src = model.rows.find(r => r.originalRowIndex === v.row);
            src.cells.forEach((value,i) => {
                if (value == null || !String(value).trim()) return;
                add(info,'dt',model.headers[i] || 'Kolumna ' + (i+1));
                add(info,'dd',String(value));
            });
            const tools = add(details,'div','','visit-tools');
            const jump = next => {
                select(v.row);
                current?.pick(v.row);
                selectionChanged = true;
                switchMode(next);
            };
            action(tools,'Na trasie',() => jump('table'));
            if (canMap) action(tools,'Na mapie',() => jump('map'));
        }
        if (!entries.size) add(timeline,'li','Brak wizyt do wyświetlenia.');
    }
    const observer = new MutationObserver(() => {
        if (view.classList.contains('view-hidden')) dispose();
    });
    observer.observe(view, { attributes:true, attributeFilter:['class'] });
    const resize = new ResizeObserver(() => {
        hint.hidden = stopCount > 0 || table.scrollWidth <= table.clientWidth + 1;
    });
    resize.observe(table);
    resize.observe(body);
    function dispose() {
        if (disposed) return;
        disposed = true;
        life.abort();
        resize.disconnect();
        table.classList.remove("stop-list");
        observer.disconnect();
        if (full.open) full.close();
        current?.destroy();
        delete root.dataset.mapMode;
        for (const el of [full, tabs, hint, panel, timeline]) el.remove();
    }
    function exitFull() {
        if (current?.closeSheet()) return;
        if (trackHistory && history.state?.fullMap) history.back();
        else switchMode(previous);
    }
    full.oncancel = e => { e.preventDefault(); exitFull(); };
    window.addEventListener('qe:preview-history', e => {
        if (!trackHistory || e.detail.fileName !== fileName || view.classList.contains('view-hidden')) return;
        if (mode === 'map' && !e.detail.fullMap) {
            e.preventDefault();
            history.replaceState({ ...e.detail, rowIndex:selected }, '');
            switchMode(previous);
        } else if (mode !== 'map' && e.detail.fullMap) {
            e.preventDefault();
            switchMode('map');
        }
    }, { signal:life.signal });
    function updateSummary(text, expanded) {
        summary.textContent = text;
        summary.setAttribute('aria-expanded', String(expanded));
        summary.setAttribute('aria-label', text + ' · Punkty, kółka i filtry');
        summary.disabled = false;
    }
    async function startMap() {
        if (pending || current || !canMap) return;
        pending = true;
        panel.textContent = 'Ładowanie mapy…';
        try {
            const module = await import('../../features/maps/map-controller.js');
            if (disposed || !['map','split'].includes(mode)) return;
            panel.replaceChildren();
            current = module.mount({ panel, body, model, sourceVisits: prepareMapVisits(), selected, onSelect:select, updateSummary });
        } catch {
            if (disposed) return;
            window.dispatchEvent(new Event('qe:module-error'));
            panel.replaceChildren('Nie udało się załadować mapy. ');
            action(panel, 'Ponów ładowanie mapy', startMap);
        } finally { pending = false; }
    }
    function switchMode(next) {
        if (disposed || mode === next) return;
        const from = mode;
        if (from && from !== 'map') positions.set(from, [window.scrollY,table.scrollLeft,table.scrollTop]);
        if (from === 'map') {
            full.close();
            timeline.before(panel);
        }
        mode = next;
        root.dataset.mapMode = mode;
        for (const b of tabs.querySelectorAll(':scope > button')) b.setAttribute('aria-pressed', String(mode === b.value));
        switcher.value = mode === 'split' ? 'split' : mode === 'timeline' ? 'timeline' : '';
        if (mode === 'timeline' && !timeline.children.length) makeTimeline();
        if (mode === 'map') {
            previous = from || 'table';
            full.append(panel);
            full.showModal();
            if (trackHistory && !history.state?.fullMap && history.state?.view === 'preview') {
                history.pushState({ ...history.state, fullMap:true, rowIndex:selected }, '');
            }
        }
        if (mode === 'map' || mode === 'split') {
            if (current) current.resize();
            else startMap();
        } else current?.suspend();
        if (!from || mode === 'map') return;
        const [y, x, top] = positions.get(mode) || [0,0,0];
        if (mode === 'table' || mode === 'split') {
            table.scrollLeft = x;
            table.scrollTop = top;
        }
        window.scrollTo({ top:y, behavior:'instant' });
        if ((selectionChanged || !positions.has(mode)) && selected != null) {
            const target = mode === 'timeline' ? entries.get(selected) : rows.get(selected);
            if (target) {
                if (mode === 'split') table.scrollTop += target.getBoundingClientRect().top - table.getBoundingClientRect().top - 12;
                else window.scrollBy({ top:target.getBoundingClientRect().top - innerHeight / 2, behavior:'instant' });
            }
        }
        selectionChanged = false;
    }
    for (const [key,label] of [['table',stopCount ? 'Trasa · ' + stopCount : 'Tabela'],['map','Mapa'],['timeline','Oś czasu'],['split','Podziel']]) {
        if (!canMap && ['map','split'].includes(key)) continue;
        const b = action(tabs,label,() => switchMode(key));
        b.value = key;
        if (key === 'split') b.setAttribute('aria-label','Widok dzielony');
    }
    const switcher = add(tabs,'select');
    switcher.setAttribute('aria-label','Pozostałe widoki');
    switcher.add(new Option('Więcej',''));
    switcher.add(new Option('Oś czasu','timeline'));
    if (canMap) switcher.add(new Option('Podziel','split'));
    switcher.onchange = () => switchMode(switcher.value || 'table');
    if (days?.length) {
        const picker = add(tabs, 'div', '', 'route-days');
        picker.setAttribute('role', 'group');
        picker.setAttribute('aria-label', 'Dzień trasy');
        for (const item of days) {
            const button = action(picker, item.label, () => {
                if (item !== day) onDayChange(item, mode);
            });
            button.title = item.name;
            button.setAttribute('aria-label', item.name);
            button.setAttribute('aria-pressed', String(item === day));
        }
    }
    switchMode(initialMode === 'timeline' || (canMap && initialMode === 'split') ? initialMode : 'table');
    return dispose;
}
