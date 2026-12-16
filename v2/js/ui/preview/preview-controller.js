import { routeDays } from '../../core/route-days.js';
import { attachViews } from './route-views.js?v=days-2';
import { fuzzyNormalizeText } from '../../core/utils.js';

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

    function renderHeader(headers) {
        if (!tableHeader) return;
        const safeHeaders = Array.isArray(headers) ? headers : [];
        for (const h of safeHeaders) {
            const th = document.createElement('th');
            th.textContent = h || '';
            tableHeader.appendChild(th);
        }
    }

    function renderBody(tableModel, highlightRowIndex) {
        if (!tableBody) return null;
        const rows = Array.isArray(tableModel?.rows) ? tableModel.rows : [];
        const headers = Array.isArray(tableModel?.headers) ? tableModel.headers : [];
        const facilityIndex = tableModel?.headerMap?.NAZWA_PLACOWKI ??
            headers.findIndex(header => /^(?:nazwa(?: placowki)?|placowka)$/.test(fuzzyNormalizeText(header)));
        let highlightedRowEl = null;

        for (const rowObj of rows) {
            const tr = document.createElement('tr');
            if (rowObj?.originalRowIndex === highlightRowIndex) {
                highlightedRowEl = tr;
            }
            const cells = Array.isArray(rowObj?.cells) ? rowObj.cells : [];
            for (let cellIdx = 0; cellIdx < cells.length; cellIdx++) {
                const cell = cells[cellIdx];
                const td = document.createElement('td');
                td.textContent = (cell === null || cell === undefined) ? '' : String(cell);
                if (cellIdx === facilityIndex) td.classList.add('facility-column');
                tr.appendChild(td);
            }
            tableBody.appendChild(tr);
        }

        return highlightedRowEl;
    }

    let disposeMap;
    let sourceControls;

    function clearSourceControls() {
        sourceControls?.remove();
        sourceControls = null;
    }

    function showSourceTable(model, targetRow) {
        const controls = document.createElement('section');
        controls.className = 'qe-map-tabs';
        sourceControls = controls;
        const select = document.createElement('select');
        select.setAttribute('aria-label', 'Zakładka arkusza');
        select.style.display = 'inline-block';
        for (const [index, sheet] of model.sourceSheets.entries()) {
            select.add(new Option(sheet.name, String(index)));
        }
        const target = model.rows.find(row => row.originalRowIndex === targetRow);
        select.value = String(target?.sheetIndex ?? model.rows[0].sheetIndex);
        const previous = document.createElement('button');
        const next = document.createElement('button');
        previous.type = next.type = 'button';
        previous.textContent = 'Poprzednie wiersze';
        next.textContent = 'Następne wiersze';
        const status = document.createElement('span');
        status.setAttribute('role', 'status');
        controls.append(select, previous, next, status);
        tableBody.closest('.table-container').before(controls);
        const pageSize = 100;
        let offset = target ? Math.floor(model.sourceSheets[target.sheetIndex].rows.indexOf(target) / pageSize) * pageSize : 0;
        function render(highlight = null) {
            const sheet = model.sourceSheets[Number(select.value)];
            const end = Math.min(offset + pageSize, sheet.rows.length);
            previous.disabled = offset === 0;
            next.disabled = end >= sheet.rows.length;
            status.textContent = sheet.rows.length ? `${offset + 1}–${end} z ${sheet.rows.length}` : 'Pusta zakładka';
            const headers = ['Wiersz', ...sheet.headers];
            const rows = sheet.rows.slice(offset, end).map(row => ({
                ...row, cells: [row.sourceRowIndex + 1, ...row.cells]
            }));
            clearElement(tableHeader);
            clearElement(tableBody);
            renderHeader(headers);
            return renderBody({ headers, rows }, highlight);
        }
        select.onchange = () => { offset = 0; render(); };
        previous.onclick = () => { offset -= pageSize; render(); };
        next.onclick = () => { offset += pageSize; render(); };

        if (model.mapBackup) {
            const { model: previousModel, date } = model.mapBackup;
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = 'Mapa poprzedniej wersji · ' + new Date(date).toLocaleDateString('pl-PL');
            button.onclick = () => {
                const back = document.createElement('button');
                back.type = 'button';
                back.textContent = 'Wróć do tabeli źródłowej';
                back.onclick = () => {
                    disposeMap?.();
                    disposeMap = null;
                    controls.replaceChildren(select, previous, next, status, button);
                    updateMeta(['Tabela źródłowa']);
                    render();
                };
                controls.replaceChildren(back);
                updateMeta([button.textContent]);
                clearElement(tableHeader);
                clearElement(tableBody);
                renderHeader(previousModel.headers);
                const week = routeDays(previousModel);
                function showBackup(day, mode = 'map') {
                    disposeMap?.();
                    clearElement(tableBody);
                    const snapshot = day ? { ...previousModel, rows: day.rows } : previousModel;
                    renderBody(snapshot, null);
                    disposeMap = attachViews(filePreviewView, tableBody, snapshot, null, {
                        trackHistory: false, days: week?.days, day, onDayChange: showBackup,
                        mode, getRouteModels: cfg.getRouteModels
                    });
                    if (mode === 'map') filePreviewView.querySelector('.qe-map-tabs button[value="map"]')?.click();
                }
                showBackup(week?.selected, week ? 'split' : 'map');
            };
            controls.append(button);
        }
        return render(targetRow);
    }

    function showSearch() {
        disposeMap?.();
        disposeMap = null;
        clearSourceControls();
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

        const week = routeDays(tableModel, highlightRowIndex, coerceIsoDate(contextIsoDate));
        if (!week) renderFileName(fileName, { contextIsoDate });
        disposeMap?.();
        disposeMap = null;
        clearSourceControls();
        if (tableModel?.sourceSheets && tableBody?.closest('.table-container')) {
            updateMeta(['Tabela źródłowa']);
            return showSourceTable(tableModel, highlightRowIndex);
        }
        updateMeta(tableModel?.metaLines);

        clearElement(tableHeader);
        clearElement(tableBody);
        renderHeader(tableModel?.headers);
        function renderDay(day, mode = 'table') {
            const model = day ? { ...tableModel, rows: day.rows } : tableModel;
            if (day) renderFileName(fileName, { contextIsoDate: day.iso });
            const active = renderBody(model, highlightRowIndex);
            if (model?.headerMap && tableBody?.rows?.length && filePreviewView) {
                disposeMap = attachViews(filePreviewView, tableBody, model, active ? highlightRowIndex : null, {
                    days: week?.days, day, mode, getRouteModels: cfg.getRouteModels,
                    onDayChange(next, currentMode) {
                        disposeMap?.();
                        clearElement(tableBody);
                        renderDay(next, currentMode);
                        document.dispatchEvent(new CustomEvent('qe:preview-ready', { detail: { fileName } }));
                        window.scrollTo({ top: 0, behavior: 'instant' });
                        filePreviewView.querySelector('.route-days [aria-pressed="true"]')?.focus({ preventScroll: true });
                    }
                });
            }
            return active;
        }
        return renderDay(week?.selected);
    }

    previewFileName?.addEventListener?.('click', handlePreviewFileNameClick);

    return { showSearch, showPreview, updateMeta, renderFileName };
}

// Keep the default preview independent of Leaflet, storage and network access.
