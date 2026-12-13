import { visits } from '../js/features/maps/route-model.js';
import { docsListFiles, docsGetBlob, docsGetFileRecord } from '../js/storage/docs-db.js';
import { createScheduleService } from '../js/services/schedule-service.js';
import { fuzzyNormalizeText } from '../js/core/utils.js';
import { getLabLabel } from '../js/core/search-engine.js';
import { highlightLabsInPreviewTableDom } from '../js/ui/preview/preview-labs-highlight.js';

const { isScheduleFileName } = createScheduleService({ fuzzyNormalizeText });
const fold = value => fuzzyNormalizeText(value).toLowerCase().replace(/ł/g, 'l').replace(/[\s–—-]+/g, '');

export function routeNames(files, filter = '') {
    const term = fold(filter);
    return files.filter(({ name, sourceKind }) => name && /\.(xlsx?|csv)$/i.test(name)
        && (sourceKind === 'route' || (!sourceKind && /\btrasa\b/i.test(name)))
        && !isScheduleFileName(name) && fold(name).includes(term))
        .map(f => f.name).sort((a,b) => a.localeCompare(b, 'pl', { numeric:true, sensitivity:'base' }));
}

export async function readRoute(name) {
    const record = await docsGetFileRecord(name);
    if (!record || !routeNames([record]).length) throw Error('Odśwież listę i ponownie wybierz trasę.');
    const blob = await docsGetBlob(name);
    if (!blob) throw Error('Brak pliku. Zsynchronizuj QuickEvo i odśwież listę.');
    let model;
    try {
        const { parseTableModelFromSource } = await import('../js/core/excel-processor.js?v=5');
        model = await parseTableModelFromSource(blob, name);
    } catch { throw Error('Nie udało się odczytać arkusza. Sprawdź połączenie i plik trasy.'); }
    if (model.headerMap?.ADRES == null || !model.rows.some(r => String(r.cells[model.headerMap.ADRES] ?? '').trim())) {
        throw Error('W pierwszym arkuszu brakuje adresów do wyświetlenia.');
    }
    return model;
}

export function renderRows(body, model) {
    const h = model.headerMap;
    const numbers = new Map(visits(model, () => false).map(v => [v.row, v.number]));
    for (const { cells, originalRowIndex } of model.rows) {
        const row = body.insertRow();
        row.insertCell().textContent = String(numbers.get(originalRowIndex) ?? "");
        for (const field of ['GODZ', 'NAZWA_PLACOWKI', 'ADRES']) {
            if (h[field] == null) continue;
            const td = row.insertCell();
            td.textContent = cells[h[field]] ?? '';
            if (field === 'NAZWA_PLACOWKI') td.classList.add('facility-column');
        }
    }
    highlightLabsInPreviewTableDom({ tbody: body, getLabLabel });
}

export function initPicker(container, open, list = docsListFiles) {
    container.innerHTML = '<div class="route-tools"><input type="search" placeholder="Kod lub nazwa" aria-label="Filtr tras">' +
        '<select aria-label="Trasa z QuickEvo"></select><button class="btn-secondary">Pokaż na mapie</button>' +
        '<button class="btn-secondary">Odśwież listę</button></div><p role="status"></p>' +
        '<a href="../" target="_blank" rel="noopener">Otwórz QuickEvo i zsynchronizuj trasy ↗</a>';
    const filter = container.querySelector('input'), select = container.querySelector('select');
    const [show, reload] = container.querySelectorAll('button');
    const info = container.querySelector('p'), link = container.querySelector('a');
    let files = [], version = 0;
    function populate() {
        const old = select.value;
        const names = routeNames(files, filter.value);
        const total = routeNames(files).length;
        select.replaceChildren(new Option('Wybierz trasę (' + names.length + ')', ''));
        for (const name of names) select.add(new Option(name.replace(/\.(xlsx?|csv)$/i, ''), name));
        select.value = names.includes(old) ? old : names.length === 1 ? names[0] : '';
        show.disabled = !select.value;
        select.disabled = !names.length;
        filter.disabled = !total;
        link.hidden = Boolean(total);
        info.textContent = !total ? 'Brak tras w tej przeglądarce. Po synchronizacji wróć do tej karty.'
            : !names.length ? 'Brak pasujących tras.' : 'Trasy z tej przeglądarki · pierwszy arkusz. Na mapę trafią adresy wybranej trasy.';
    }
    async function refresh() {
        const id = ++version;
        reload.disabled = true;
        try {
            const result = await list();
            if (id !== version) return;
            files = result;
            populate();
        } catch {
            if (id !== version) return;
            files = [];
            populate();
            info.textContent = 'Nie udało się odczytać bazy QuickEvo. Sprawdź dostęp przeglądarki do IndexedDB.';
        } finally { if (id === version) reload.disabled = false; }
    }
    filter.oninput = populate;
    filter.onkeydown = e => { if (e.key === 'Enter' && select.options.length === 2) show.click(); };
    select.onchange = () => { show.disabled = !select.value; };
    show.onclick = () => { if (select.value) open(select.value); };
    reload.onclick = refresh;
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', event => { if (event.persisted) refresh(); });
    return refresh();
}

