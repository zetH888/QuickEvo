import { normalizeText } from '../../core/utils.js';

const routeColumns = [
    ['NR_POL', 'Nr pół', 'shelf'],
    ['GODZ', 'Godz.', 'time'],
    ['ADRES', 'Adres', 'address'],
    ['NAZWA_PLACOWKI', 'Nazwa placówki', 'facility'],
    ['UWAGI', 'Uwagi', 'notes']
];

export function getStandardRouteColumns(model) {
    const indexes = routeColumns.map(([key]) => model?.headerMap?.[key]);
    if (new Set(indexes).size !== indexes.length || indexes.some(index =>
        !Number.isInteger(index) || index < 0 || !model.headers?.[index])) return null;

    const used = new Set(indexes);
    if (model.rows?.some(({ cells }) => cells?.some((value, index) =>
        !used.has(index) && String(value ?? '').trim()))) return null;

    return routeColumns.map(([, label, field], i) => ({ index: indexes[i], label, field }));
}

export function createPreviewController(cfg) {
    const searchView = cfg?.searchView || null;
    const filePreviewView = cfg?.filePreviewView || null;
    const previewMeta = cfg?.previewMeta || null;
    const previewFileName = cfg?.previewFileName || null;
    const tableHeader = cfg?.tableHeader || null;
    const tableBody = cfg?.tableBody || null;

    const formatFileName = typeof cfg?.formatFileName === 'function' ? cfg.formatFileName : ((x) => String(x || ''));
    const getRouteCategoriesFromFileName = typeof cfg?.getRouteCategoriesFromFileName === 'function'
        ? cfg.getRouteCategoriesFromFileName
        : (() => []);
    const extractRouteCodeFromFileName = typeof cfg?.extractRouteCodeFromFileName === 'function'
        ? cfg.extractRouteCodeFromFileName
        : (() => '');
    const getDriverForRouteOnDate = typeof cfg?.getDriverForRouteOnDate === 'function'
        ? cfg.getDriverForRouteOnDate
        : (() => null);
    const getDriverForRouteOnIsoDate = typeof cfg?.getDriverForRouteOnIsoDate === 'function'
        ? cfg.getDriverForRouteOnIsoDate
        : (() => null);
    const buildDriverBadgesHtml = typeof cfg?.buildDriverBadgesHtml === 'function'
        ? cfg.buildDriverBadgesHtml
        : (() => '');
    const onDriverBadgeClick = typeof cfg?.onDriverBadgeClick === 'function'
        ? cfg.onDriverBadgeClick
        : null;

    /**
     * Sprawdza, czy wartość wygląda jak data ISO w formacie `YYYY-MM-DD`.
     * Walidacja jest celowo lekka (UI), bo twarda walidacja jest realizowana w `schedule-service`.
     *
     * @param {unknown} value
     * @returns {string} Poprawna data ISO albo pusty string.
     */
    function coerceIsoDate(value) {
        const raw = String(value ?? '').trim();
        if (!raw) return '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
        return raw;
    }

    function clearElement(el) {
        if (!el) return;
        el.replaceChildren();
    }

    /**
     * Obsługuje kliknięcia w badge'e kierowców osadzone w nagłówku podglądu trasy.
     *
     * @param {MouseEvent} event
     * @returns {void}
     */
    function handlePreviewFileNameClick(event) {
        if (!onDriverBadgeClick || !previewFileName) return;
        const target = event?.target;
        if (!(target instanceof Element)) return;

        const badgeEl = target.closest('.result-driver-badge[data-driver-name]');
        if (!(badgeEl instanceof HTMLElement)) return;

        const driverName = String(badgeEl.dataset.driverName || '').trim();
        if (!driverName) return;

        event.preventDefault();
        event.stopPropagation();
        onDriverBadgeClick(driverName);
    }

    function updateMeta(metaLines) {
        if (!previewMeta) return;
        const lines = Array.isArray(metaLines) ? metaLines : [];
        if (lines.length > 0) {
            previewMeta.textContent = lines.join('\n');
            previewMeta.classList.remove('hidden');
        } else {
            previewMeta.textContent = '';
            previewMeta.classList.add('hidden');
        }
    }

    /**
     * Renderuje nazwę pliku oraz metadane trasy (kategorie + kierowca dla danej daty kontekstowej).
     *
     * @param {string} fileName
     * @param {{ contextIsoDate?: string }} [opts]
     */
    function renderFileName(fileName, opts = {}) {
        if (!previewFileName) return;
        previewFileName.replaceChildren();

        const title = document.createElement('span');
        title.className = 'preview-filename-title';
        title.textContent = formatFileName(fileName);
        previewFileName.appendChild(title);

        const categories = getRouteCategoriesFromFileName(fileName);
        const uniqueCats = Array.from(new Set((Array.isArray(categories) ? categories : []).map(c => String(c || '').trim()).filter(Boolean)));
        for (const cat of uniqueCats) {
            const badge = document.createElement('span');
            badge.className = 'route-category-badge';
            badge.dataset.routeCategory = cat;
            badge.textContent = cat;
            previewFileName.appendChild(badge);
        }

        const routeCode = extractRouteCodeFromFileName(fileName);
        const contextIsoDate = coerceIsoDate(opts?.contextIsoDate);
        const driverNames = routeCode
            ? (contextIsoDate
                ? getDriverForRouteOnIsoDate(routeCode, contextIsoDate)
                : getDriverForRouteOnDate(routeCode, new Date()))
            : null;
        const driverBadgesHtml = buildDriverBadgesHtml(driverNames, { interactive: Boolean(onDriverBadgeClick) });
        if (driverBadgesHtml) {
            const driverEl = document.createElement('span');
            driverEl.className = 'result-driver';
            driverEl.setAttribute('aria-label', contextIsoDate ? `Kierowcy z grafiku dla dnia ${contextIsoDate}` : 'Kierowcy z grafiku');
            if (contextIsoDate) driverEl.title = `Grafik: ${contextIsoDate}`;
            driverEl.innerHTML = driverBadgesHtml;
            previewFileName.appendChild(driverEl);
        }
    }

    function renderHeader(headers, columns) {
        if (!tableHeader) return;
        const displayed = columns ?? (headers ?? []).map(label => ({ label }));
        for (const { label, field } of displayed) {
            const th = document.createElement('th');
            th.scope = 'col';
            th.textContent = label || '';
            if (field) th.dataset.routeField = field;
            tableHeader.appendChild(th);
        }
    }

    function renderBody(tableModel, highlightRowIndex, columns) {
        if (!tableBody) return null;
        const rows = Array.isArray(tableModel?.rows) ? tableModel.rows : [];
        const headers = Array.isArray(tableModel?.headers) ? tableModel.headers : [];
        let highlightedRowEl = null;

        for (const rowObj of rows) {
            const tr = document.createElement('tr');
            if (rowObj?.originalRowIndex === highlightRowIndex) {
                highlightedRowEl = tr;
            }
            const cells = Array.isArray(rowObj?.cells) ? rowObj.cells : [];
            const displayed = columns ?? Array.from(cells, (_, index) => ({ index }));
            for (const { index, field } of displayed) {
                const td = document.createElement('td');
                td.textContent = String(cells[index] ?? '');
                if (field) td.dataset.routeField = field;
                const header = normalizeText(String(headers[index] ?? ''));
                if (field === 'facility' || (!field && (index === tableModel?.headerMap?.NAZWA_PLACOWKI ||
                    header.includes('nazwa') || header.includes('placowk')))) td.classList.add('facility-column');
                tr.appendChild(td);
            }
            tableBody.appendChild(tr);
        }

        return highlightedRowEl;
    }

    let disposeMap, formatNotice;
    function showSearch() {
        disposeMap?.();
        if (filePreviewView) filePreviewView.classList.add('view-hidden');
        if (searchView) searchView.classList.remove('view-hidden');
    }

    /**
     * Pokazuje widok podglądu pliku.
     *
     * @param {{ fileName: string, tableModel: any, highlightRowIndex: (number|null), contextIsoDate?: string }} params
     * @returns {Element|null}
     */
    function showPreview({ fileName, tableModel, highlightRowIndex, contextIsoDate }) {
        if (searchView) searchView.classList.add('view-hidden');
        if (filePreviewView) filePreviewView.classList.remove('view-hidden');

        renderFileName(fileName, { contextIsoDate });
        updateMeta(tableModel?.metaLines);

        disposeMap?.();
        const columns = getStandardRouteColumns(tableModel);
        const tableContainer = tableBody?.closest('.table-container');
        tableContainer?.classList.toggle('qe-route-standard', Boolean(columns));
        if (tableContainer && !formatNotice) {
            formatNotice = document.createElement('p');
            formatNotice.className = 'qe-route-format-note';
            formatNotice.textContent = 'Niestandardowy format trasy';
            tableContainer.before(formatNotice);
        }
        if (formatNotice) formatNotice.hidden = Boolean(columns);

        clearElement(tableHeader);
        clearElement(tableBody);
        renderHeader(tableModel?.headers, columns);
        const active = renderBody(tableModel, highlightRowIndex, columns);
        if (tableModel?.headerMap?.ADRES != null && tableBody?.rows?.length && filePreviewView) {
            disposeMap = attachMaps(filePreviewView, tableBody, tableModel, highlightRowIndex);
        }
        return active;
    }

    previewFileName?.addEventListener?.('click', handlePreviewFileNameClick);

    return { showSearch, showPreview, updateMeta, renderFileName };
}

// Keep the default preview independent of Leaflet, storage and network access.
function attachMaps(view, body, model, selected) {
    const root = view.querySelector('#preview-container');
    const table = body.closest('.table-container');
    if (!root || !table) return;
    const tabs = document.createElement('div');
    tabs.className = 'qe-map-tabs';
    const panel = document.createElement('section');
    panel.className = 'qe-map-panel';
    table.before(tabs);
    table.after(panel);
    let current, pending, disposed;
    const observer = new MutationObserver(() => {
        if (view.classList.contains('view-hidden')) dispose();
    });
    observer.observe(view, { attributes: true, attributeFilter: ['class'] });
    function dispose() {
        if (disposed) return;
        disposed = true;
        observer.disconnect();
        current?.destroy();
        current = null;
        delete root.dataset.mapMode;
        tabs.remove();
        panel.remove();
    }
    function switchMode(mode) {
        root.dataset.mapMode = mode;
        for (const b of tabs.children) b.setAttribute('aria-pressed', String(mode === b.value));
        if (mode === 'table') {
            current?.destroy();
            current = null;
            panel.replaceChildren();
            return;
        }
        if (current) return current.resize();
        if (pending) return;
        pending = true;
        panel.textContent = 'Ładowanie mapy…';
        import('../../features/maps/map-controller.js?v=7').then(({ mount }) => {
            pending = false;
            if (disposed || root.dataset.mapMode === 'table') return;
            panel.replaceChildren();
            current = mount({ panel, body, model, selected, onSelect: row => { selected = row; } });
        }).catch(() => {
            pending = false;
            if (disposed || root.dataset.mapMode === 'table') return;
            const retry = document.createElement('button');
            retry.type = 'button';
            retry.className = 'btn-secondary';
            retry.textContent = 'Ponów ładowanie mapy';
            retry.onclick = () => switchMode(mode);
            panel.replaceChildren('Nie udało się załadować mapy. ', retry);
        });
    }
    for (const [mode, label] of [['table', 'Tabela'], ['map', 'Mapa'], ['split', 'Widok dzielony']]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.value = mode;
        button.textContent = label;
        button.onclick = () => switchMode(mode);
        tabs.append(button);
    }
    switchMode('table');
    return dispose;
}
