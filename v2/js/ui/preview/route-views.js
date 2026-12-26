import { displayVisit, supportsMap, mapAddress } from '../../core/formatters/visit-address.js';
import { visits, numberOnMap, visitTime, mapVisits, navigation } from '../../features/maps/route-model.js';
import { noteWeekdays } from '../../features/search/search-results-sort.js';
import { routeServiceDay } from '../../core/route-days.js';
import { compileKeyLabTokenSets, getLabLabel, KEY_LAB_TOKEN_SETS } from '../../core/search-engine.js';

const phoneIcon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M4 3h4l2 5-3 2c1 3 4 6 7 7l2-3 5 2v4c0 1-1 2-3 2C10 21 3 14 2 6c0-2 1-3 2-3Z"/></svg>';
const labs = compileKeyLabTokenSets(KEY_LAB_TOKEN_SETS);
function add(parent, tag, text = '', className = '') {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    parent.append(el);
    return el;
}
/** Etykieta odbioru na telefon, taka sama jak w wynikach. Wąski ekran pokazuje krótką formę. */
function phoneTag(parent) {
    add(parent, 'span', 'na telefon', 'trip-phone').dataset.short = 'tel.';
}
const same = text => String(text ?? '').toLowerCase().replace(/\s*[-–—]\s*/g, '-').replace(/\s+/g, ' ').trim();
function action(parent, label, fn) {
    const el = add(parent, 'button', label);
    el.type = 'button';
    el.onclick = fn;
    return el;
}

// A single instance owns the table, timeline and Leaflet map for one source file.
export function attachViews(view, body, model, selected, { trackHistory = true, days, day, onDayChange, mode: initialMode, service } = {}) {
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
        body.querySelectorAll('.also-match').forEach(el => el.classList.remove('highlighted-row', 'also-match'));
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
    const points = numberOnMap(sourceVisits.map(v => displayVisit({ ...v })));
    function prepareMapVisits() {
        return sourceVisits.map(v => ({ ...v, address: mapAddress(v) }));
    }
    /** Adres do nawigacji. Laboratorium bez adresu w arkuszu ma stały adres. */
    function target(row) {
        const source = sourceVisits.find(v => v.row === row);
        const visit = { ...source, address: mapAddress(source) };
        return mapVisits([visit])[0]?.address || visit.address;
    }
    /** „6 odbiorów · 2 na telefon · 3 lab.” i godziny od pierwszej do ostatniej. */
    function overview() {
        const timed = points.filter(v => v.number).length, lab = points.filter(v => v.lab).length;
        const form = (n, one, few, many) => n + ' ' + (n === 1 ? one : n % 10 > 1 && n % 10 < 5 && !(n % 100 > 11 && n % 100 < 15) ? few : many);
        const hours = points.filter(v => v.number || v.lab).flatMap(v => visitTime(v.time).match(/\d{1,2}[:.]\d{2}/g) ?? []);
        const line = document.createElement('p');
        line.className = 'stop-overview';
        add(line, 'span', [timed && form(timed, 'odbiór', 'odbiory', 'odbiorów'), points.length - timed - lab && points.length - timed - lab + ' na telefon',
            lab && lab + ' lab.'].filter(Boolean).join(' · '));
        if (hours.length > 1) add(line, 'strong', hours[0] + '–' + hours.at(-1));
        table.prepend(line);
        return line;
    }
    /** Dane z arkusza, których wiersz inaczej by nie pokazał, np. dodatkowa kolumna albo „tel. 9:00” w kolumnie godziny. */
    function extraCells(cells, v, times) {
        const words = text => same(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
        const h = model.headerMap;
        const shown = new Set([v.address, v.facility, v.notes, ...times].filter(Boolean).flatMap(words));
        return cells.map((value,i) => {
            const text = String(value ?? '').trim();
            // A recognised lab goes by its label. The timeline still gives its whole cells.
            const skip = same(text) === same(day?.name) || (v.lab && (i === h.NAZWA_PLACOWKI || i === h.ADRES));
            if (skip || words(text).every(word => shown.has(word))) return '';
            return (model.headers[i] || 'Kolumna ' + (i+1)) + ': ' + text;
        }).filter(Boolean).join(' · ');
    }
    let stopCount = 0, summaryLine;
    function showStops() {
        if (!points.length) return;
        const byRow = new Map(points.map(v => [v.row, v]));
        table.classList.add('stop-list');
        stopCount = points.length;
        summaryLine = overview();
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
            const face = add(card,'div','','stop-face');
            const clock = add(face,'span','','stop-clock');
            const onCall = !v.lab && !v.number;
            const time = visitTime(v.time) || (onCall ? '' : v.time);
            row.classList.toggle('on-call', onCall);
            // The sheet can give an hour also for a pickup on call.
            if (time) add(clock,'strong',time);
            if (onCall) phoneTag(clock);
            add(clock,'small',v.lab ? 'LAB' : onCall ? '' : String(v.number).padStart(2,'0'));
            const shelf = String(source.cells[model.headerMap.NR_POL] ?? '').trim();
            const shown = /^\d+$/.test(shelf);
            if (shown) {
                const chip = add(face,'span','','trip-shelf');
                add(chip,'small','Półka');
                chip.append(' ' + shelf);
            }
            const copy = add(face,'span','','stop-copy');
            const name = v.lab || v.facility || 'Bez nazwy';
            // The address is the heading and the facility the description below it.
            // A recognised lab is named next to its time. Its address stays in the details.
            add(copy,'strong',v.lab || v.address || name,v.lab ? 'lab-name' : '');
            if (v.address && !v.lab) add(copy,'span',name);
            if (v.notes && !(onCall && /^na telefon$/i.test(v.notes))) add(copy,'small',v.notes);
            const extra = extraCells(source.cells, v, [time, onCall ? 'na telefon tel' : v.time, shown && shelf]);
            if (extra) add(copy,'small',extra,'stop-extra');
            const address = target(v.row);
            if (address) {
                // The map of the route has its own button above the stops, so every stop leads to Google Maps.
                const link = add(card,'a','','stop-pin');
                link.href = navigation([{ address }]);
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.title = 'Nawiguj w Mapach Google';
                link.setAttribute('aria-label','Nawiguj: ' + (v.lab || v.facility || address));
                link.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="m3 11 18-8-8 18-2.5-7.5Z"/></svg>';
            }
        }
    }
    showStops();
    /** Przygasza punkty, których dni z uwag nie obejmują dnia trasy. Tabela podzielona na dni sama mówi, co jest kiedy. */
    function markOffDays() {
        if (!service || !stopCount || model.headerMap.DZIEN != null) return;
        const { weekday, label } = routeServiceDay(service.weekdays, service.isoDate);
        let off = 0;
        for (const { row, lab } of points) {
            const line = rows.get(row), card = line.querySelector('.stop-card');
            const days = lab ? null : noteWeekdays(model.rows.find(r => r.originalRowIndex === row).cells, model.headerMap);
            const isOff = Boolean(days && !days.includes(weekday));
            line.classList.toggle('is-off', isOff);
            card.querySelector('.stop-off')?.remove();
            if (!isOff) continue;
            off++;
            const tag = document.createElement('span');
            tag.className = 'stop-off';
            tag.textContent = 'nie ' + label;
            card.querySelector('.stop-face').after(tag);
        }
        // The label can name another day than today, so the line above says which run it is.
        summaryLine.querySelector('.stop-run')?.remove();
        if (off && label !== 'dziś') add(summaryLine.firstChild, 'span', ' · kurs ' + label, 'stop-run');
    }
    markOffDays();
    function makeTimeline() {
        for (const v of points) {
            const item = add(timeline, 'li');
            const details = add(item, 'details');
            const line = add(details, 'summary');
            entries.set(v.row, details);
            if (v.row === selected) details.setAttribute('aria-current','true');
            item.classList.toggle('is-lab', Boolean(v.lab));
            const time = visitTime(v.time) || (v.lab ? v.time : '');
            const badge = add(line,'span', v.lab ? 'LAB' : v.number ? String(v.number).padStart(2,'0') : '', 'visit-number');
            if (!v.lab && !v.number) badge.innerHTML = phoneIcon;
            const clock = add(line,'time',time);
            if (!v.lab && !v.number) phoneTag(clock);
            const copy = add(line,'span');
            const name = v.lab || v.facility || 'Bez nazwy';
            add(copy,'strong', v.lab || v.address || name);
            if (v.address && !v.lab) add(copy,'small',name);
            if (v.notes && !/^na telefon$/i.test(v.notes)) add(copy,'small',v.notes,'visit-note');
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
            if (canMap && (v.lab || v.number)) action(tools,'Na mapie',() => jump('map'));
        }
        if (!entries.size) add(timeline,'li','Brak wizyt do wyświetlenia.');
    }
    const observer = new MutationObserver(() => {
        if (view.classList.contains('view-hidden')) dispose();
    });
    // A route left open overnight belongs to a new day.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) markOffDays(); }, { signal:life.signal });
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
        for (const el of [full, tabs, hint, panel, timeline, summaryLine]) el?.remove();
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
        if (key === 'split') b.setAttribute('aria-label','Podziel ekran na trasę i mapę');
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
