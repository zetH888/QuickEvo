import { supportsMap } from '../core/formatters/visit-address.js';
import { routeDays } from "../core/route-days.js";
import { routeVariant, groupVariants } from '../core/formatters/route-variant.js';

import { renderEmptyStart } from './results/results-dom.js';

const byId = id => document.getElementById(id);
function add(parent, tag, text, cls = '') {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    parent.append(el);
    return el;
}

export function createDashboard({ getRoutes, getRouteName, getRouteFolder, resolveRouteKey, read, write, open, search, today, hasSchedule, sync }) {
    const picker = byId('route-picker');
    const home = byId('route-dashboard');
    const star = byId('route-star');
    const settings = byId('settings');
    const input = byId('search-input');
    let activeFile, generation = 0;
    function references(key) {
        try {
            const files = JSON.parse(read(key + 'ByDocument') ?? read(key) ?? '[]');
            return Array.isArray(files) ? files.filter(file => typeof file === 'string') : [];
        } catch { return []; }
    }
    function saved(key) {
        return [...new Set(references(key).map(resolveRouteKey).filter(Boolean))];
    }
    function save(key, files) {
        write(key + 'ByDocument', JSON.stringify([...new Set(files)]));
    }
    function replaceReference(previous, current, previousName) {
        for (const key of ['stars', 'recent']) {
            const files = references(key);
            if (files.includes(previous) || files.includes(previousName)) {
                save(key, files.map(file => file === previous || file === previousName ? current : file));
            }
        }
        if (activeFile === previous) activeFile = current;
    }
    function card(root, file, onClick, date, expanded = false, distinction = '') {
        const name = getRouteName(file);
        const info = routeVariant(name, getRoutes()[file], date);
        const b = add(root, 'button', '', 'route-card');
        b.type = 'button';
        const title = add(b, 'strong', expanded ? info.label : info.title);
        if (info.today) add(title, 'span', date ? 'Wybrany dzień' : 'Dzisiaj', 'day-match');
        if (expanded || info.label !== info.title) add(b, 'small', expanded ? name : info.label);
        if (distinction) add(b, 'small', distinction);
        b.title = distinction ? name + ' · ' + distinction : name;
        b.onclick = onClick;
        return b;
    }
    function choose(files, { map = false, contextIsoDate = null, title = 'Wybierz wariant' } = {}) {
        const items = byId('picker-items');
        items.replaceChildren();
        byId('picker-heading').textContent = title;
        const date = contextIsoDate ? new Date(contextIsoDate + 'T12:00:00') : undefined;
        const unavailable = [];
        if (map && title === 'Mapa trasy') {
            const routes = getRoutes();
            const available = new Set(files);
            for (const key of Object.keys(routes)) {
                if (available.has(key)) continue;
                const model = routes[key];
                const reason = model?.sourceSheets ? 'Tabela źródłowa'
                    : !model?.rows?.length ? 'Brak wierszy trasy'
                    : !supportsMap(model) ? 'Nie rozpoznano kolumny adresu ani adresów w nazwach'
                    : 'Nie rozpoznano podziału na dni';
                unavailable.push({ key, reason });
            }
            if (unavailable.length) {
                add(items, 'p', 'Mapa dostępna dla ' + files.length + ' z ' + Object.keys(routes).length + ' plików', 'v2-caption');
                const group = add(items, 'details', '', 'route-card-group no-map');
                add(group, 'summary', 'Bez mapy (' + unavailable.length + ') · otwórz listę');
                for (const { key, reason } of unavailable) {
                    const entry = card(group, key, () => {
                        picker.close();
                        open(key, { map: false, scrollToTop: true });
                    }, date, true);
                    add(entry, 'small', reason + ' → Otwórz trasę', 'map-reason');
                }
            }
        }
        if (!files.length && !unavailable.length) {
            renderEmptyStart(items, 'Nie ma tras do pokazania', 'Mapa pokaże trasy po wczytaniu plików z Dysku Google.', () => { picker.close(); sync(); });
        }
        const groups = new Map();
        for (const file of files) {
            const name = getRouteName(file);
            if (!groups.has(name)) groups.set(name, []);
            groups.get(name).push(file);
        }
        for (const file of files) {
            const duplicates = groups.get(getRouteName(file));
            const folder = getRouteFolder(file);
            const ambiguousFolder = duplicates.filter(key => getRouteFolder(key) === folder).length > 1;
            const distinction = duplicates.length > 1
                ? [folder, (!folder || ambiguousFolder) && `Wariant ${duplicates.indexOf(file) + 1}`].filter(Boolean).join(' · ')
                : '';
            card(items, file, () => {
                picker.close();
                open(file, { map, contextIsoDate, scrollToTop: true });
            }, date, !map, distinction);
        }
        picker.showModal();
    }
    function remember(file) {
        activeFile = file;
        byId('route-title').textContent = routeVariant(getRouteName(file), getRoutes()[file]).title;
        star.setAttribute('aria-pressed', String(saved('stars').includes(file)));
        save('recent', [file, ...references('recent').filter(f => resolveRouteKey(f) !== file)].slice(0, 5));
    }
    function refresh() {
        const version = ++generation;
        home.replaceChildren();
        const timestamp = Number(read('syncAt'));
        const when = timestamp ? new Date(timestamp) : null;
        byId('sync-state').textContent = when ? when.toLocaleTimeString('pl', { hour:'2-digit', minute:'2-digit' }) : 'Synchronizuj';
        const lastSuccess = when ? 'Ostatnia pełna synchronizacja · ' + when.toLocaleString('pl') : 'Brak pełnej synchronizacji';
        let attempt;
        try { attempt = JSON.parse(read('syncAttempt') || 'null'); } catch { }
        const label = {
            PARTIAL: 'częściowa', FAILED: 'błąd', CANCELLED: 'anulowana', ACCESS_DENIED: 'brak dostępu',
            IN_PROGRESS: 'rozpoczęta'
        }[attempt?.status];
        const lastAttempt = label && attempt.at ? ' · Ostatnia próba: ' + label + ' · ' + new Date(attempt.at).toLocaleString('pl') : '';
        byId('sync-date').textContent = lastSuccess + lastAttempt;
        if (input.value.trim()) return;
        const count = Object.keys(getRoutes()).length;
        const status = byId('status-indicator');
        status.dataset.homeStatus = count ? 'Pliki tras: ' + count : 'Brak wczytanych tras.';
        status.textContent = status.dataset.homeStatus;
        const summary = add(home, 'div', '', 'home-summary');
        const date = new Date();
        const stamp = add(summary, 'time', date.toLocaleDateString('pl-PL', {
            weekday:'long', day:'numeric', month:'long'
        }));
        stamp.dateTime = date.toLocaleDateString('sv-SE');
        if (when) add(summary, 'small', lastSuccess);
        if (lastAttempt) add(summary, 'small', lastAttempt.slice(3), 'home-attempt');
        const shortcut = add(home, 'div', '', 'today-link');
        hasSchedule().then(available => {
            if (version === generation && available) add(shortcut, 'button', 'Dzisiejsza obsada').onclick = today;
            // Not a word before the routes are here: the screen then has its own card.
            else if (version === generation && count) add(shortcut, 'p', 'Nie wczytano grafiku na ' + date.toLocaleDateString('pl-PL', { month:'long' })
                + '. Do tego czasu przy trasach nie ma kierowców.', 'home-no-schedule').setAttribute('role', 'note');
        }).catch(() => {});
        const starred = saved('stars');
        for (const [title, files] of [['Ulubione', starred], ['Ostatnie', saved('recent').filter(f => !starred.includes(f))]]) {
            if (!files.length) continue;
            const section = add(home, 'section', '');
            const heading = add(section, 'h2', title);
            const grid = add(section, 'div', '', 'route-cards');
            grid.id = 'home-' + title.toLowerCase();
            if (files.length > 2) {
                const toggle = add(heading, 'button', 'Wszystkie (' + files.length + ')', 'home-more');
                toggle.setAttribute('aria-controls', grid.id);
                toggle.setAttribute('aria-expanded', 'false');
                toggle.onclick = () => {
                    const expanded = grid.classList.toggle('expanded');
                    toggle.setAttribute('aria-expanded', String(expanded));
                    toggle.textContent = expanded ? 'Zwiń' : 'Wszystkie (' + files.length + ')';
                };
            }
            for (const f of files) card(grid, f, () => open(f, { scrollToTop:true }));
        }
        if (!count) {
            renderEmptyStart(home, 'Wczytaj trasy z Dysku', 'Wybierz konto Google, żeby wyszukiwać placówki i sprawdzać obsadę tras.', sync);
        }
    }
    byId('settings-open').onclick = () => settings.showModal();
    byId('settings-sync').onclick = () => { settings.close(); sync(); };
    byId('nav-search-button').onclick = search;
    byId('nav-map-button').onclick = () => {
        const routes = getRoutes();
        const files = Object.keys(routes).filter(f => supportsMap(routes[f]) &&
            (routes[f].headerMap.DZIEN == null || routeDays(routes[f])));
        files.sort((a, b) => getRouteName(a).localeCompare(getRouteName(b), 'pl', { numeric:true }) || a.localeCompare(b));
        choose(files, { map:true, title:'Mapa trasy' });
    };
    star.onclick = () => {
        if (!activeFile || !Object.hasOwn(getRoutes(), activeFile)) return;
        const previous = references('stars');
        const hadStar = saved('stars').includes(activeFile);
        const next = previous.filter(key => resolveRouteKey(key) !== activeFile);
        if (!hadStar) next.push(activeFile);
        save('stars', next);
        star.setAttribute('aria-pressed', String(!hadStar));
    };
    input.addEventListener('input', () => {
        if (input.value.trim()) home.replaceChildren();
        else refresh();
    });
    function tiles(grid, tiles, emptyText) {
        grid.replaceChildren();
        if (!tiles.length) add(grid, 'div', emptyText, 'status status--hint');
        for (const group of groupVariants(tiles)) {
            const { label, fileName, variant } = group[0];
            const tile = add(grid, 'button', label, 'qe-tile qe-tile--' + variant);
            tile.type = 'button';
            if (group.length === 1) {
                tile.dataset.fileName = fileName;
                tile.title = getRouteName(fileName);
            } else {
                const count = group.length;
                add(tile, 'small', String(count), 'variant-count');
                tile.setAttribute('aria-label', 'Trasa ' + label + ' · liczba wariantów ' + count);
                tile.setAttribute('aria-haspopup', 'dialog');
                tile.onclick = () => choose(group.map(t => t.fileName), { title:'Trasa ' + label + ' · warianty' });
            }
        }
    }
    return { refresh, remember, replaceReference, choose, tiles };
}
