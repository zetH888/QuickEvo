import { routeVariant, groupVariants } from '../core/formatters/route-variant.js';

const byId = id => document.getElementById(id);
function add(parent, tag, text, cls = '') {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    parent.append(el);
    return el;
}

export function createDashboard({ getRoutes, read, write, open, search, today, hasSchedule, sync }) {
    const picker = byId('route-picker');
    const home = byId('route-dashboard');
    const star = byId('route-star');
    const settings = byId('settings');
    const input = byId('search-input');
    let activeFile, generation = 0;
    function saved(key) {
        try {
            const files = JSON.parse(read(key) || '[]');
            return Array.isArray(files) ? files.filter(f => Object.hasOwn(getRoutes(), f)) : [];
        } catch { return []; }
    }
    function card(root, file, onClick, date, expanded = false) {
        const info = routeVariant(file, getRoutes()[file], date);
        const b = add(root, 'button', '', 'route-card');
        b.type = 'button';
        const title = add(b, 'strong', expanded ? info.label : info.title);
        if (info.today) add(title, 'span', date ? 'Wybrany dzień' : 'Dzisiaj', 'day-match');
        if (expanded || info.label !== info.title) add(b, 'small', expanded ? file : info.label);
        b.title = file;
        b.onclick = onClick;
        return b;
    }
    function choose(files, { map = false, contextIsoDate = null, title = 'Wybierz wariant' } = {}) {
        const items = byId('picker-items');
        items.replaceChildren();
        byId('picker-heading').textContent = title;
        const date = contextIsoDate ? new Date(contextIsoDate + 'T12:00:00') : undefined;
        if (!files.length) {
            add(items, 'p', 'Brak tras do wyświetlenia na mapie. Zsynchronizuj pliki z Dysku Google.');
            add(items, 'button', 'Synchronizuj').onclick = () => { picker.close(); sync(); };
        }
        for (const file of files) {
            card(items, file, () => {
                picker.close();
                open(file, { map, contextIsoDate, scrollToTop: true });
            }, date, !map);
        }
        picker.showModal();
    }
    function remember(file) {
        activeFile = file;
        byId('route-title').textContent = routeVariant(file, getRoutes()[file]).title;
        star.setAttribute('aria-pressed', String(saved('stars').includes(file)));
        write('recent', JSON.stringify([file, ...saved('recent').filter(f => f !== file)].slice(0, 5)));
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
            PARTIAL: 'częściowa', FAILED: 'błąd', CANCELLED: 'anulowana', ACCESS_DENIED: 'brak dostępu'
        }[attempt?.status];
        const lastAttempt = label && attempt.at ? ' · Ostatnia próba: ' + label + ' · ' + new Date(attempt.at).toLocaleString('pl') : '';
        byId('sync-date').textContent = lastSuccess + lastAttempt;
        if (input.value.trim()) return;
        if (when) add(home, 'p', lastSuccess, 'v2-caption');
        const shortcut = add(home, 'div', '', 'today-link');
        hasSchedule().then(available => {
            if (version === generation && available) add(shortcut, 'button', 'Dzisiejsza obsada  →').onclick = today;
        }).catch(() => {});
        const starred = saved('stars');
        for (const [title, files] of [['Ulubione', starred], ['Ostatnie', saved('recent').filter(f => !starred.includes(f))]]) {
            if (!files.length) continue;
            const section = add(home, 'section', '');
            add(section, 'h2', title);
            const grid = add(section, 'div', '', 'route-cards');
            for (const f of files) card(grid, f, () => open(f, { scrollToTop:true }));
        }
        if (!Object.keys(getRoutes()).length) {
            byId('status-indicator').textContent = 'Brak wczytanych tras.';
            const empty = add(home, 'section', '', 'empty-start');
            add(empty, 'h2', 'Wczytaj trasy z Dysku');
            add(empty, 'p', 'Wybierz konto Google, żeby wyszukiwać placówki i sprawdzać obsadę tras.');
            add(empty, 'button', 'Synchronizuj z Dyskiem').onclick = sync;
        }
    }
    byId('settings-open').onclick = () => settings.showModal();
    byId('settings-sync').onclick = () => { settings.close(); sync(); };
    byId('nav-search-button').onclick = search;
    byId('nav-map-button').onclick = () => {
        const routes = getRoutes();
        const files = Object.keys(routes).filter(f => routes[f]?.headerMap?.ADRES != null && routes[f].rows.length);
        files.sort((a,b) => a.localeCompare(b, 'pl', { numeric:true }));
        choose(files, { map:true, title:'Mapa trasy' });
    };
    star.onclick = () => {
        const next = new Set(saved('stars'));
        if (next.has(activeFile)) next.delete(activeFile);
        else next.add(activeFile);
        write('stars', JSON.stringify([...next]));
        star.setAttribute('aria-pressed', String(next.has(activeFile)));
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
                tile.title = fileName;
            } else {
                const count = group.length;
                add(tile, 'small', String(count), 'variant-count');
                tile.setAttribute('aria-label', 'Trasa ' + label + ' · liczba wariantów ' + count);
                tile.setAttribute('aria-haspopup', 'dialog');
                tile.onclick = () => choose(group.map(t => t.fileName), { title:'Trasa ' + label + ' · warianty' });
            }
        }
    }
    return { refresh, remember, choose, tiles };
}
