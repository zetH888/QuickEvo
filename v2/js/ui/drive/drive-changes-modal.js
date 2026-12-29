import { getRouteCategoriesFromFileName } from '../../core/formatters/route-categories.js';
import { countPl, warsawDay } from '../../core/schedule-changes.js';
import { escapeHtml } from '../../core/utils.js';

const DAY_MS = 86400000;
const KINDS = [['schedule', 'Grafik'], ['route', 'Trasy'], ['person', 'Ludzie']];
const LONG_VALUE = 18;
const FEW_PLATES = 4;
const FEW_FILES = 8;

const isRemoved = file => Boolean(file?.isDeletedOnDrive) || file?.qeAction === 'delete_local';
const files = count => countPl(count, 'plik', 'pliki', 'plików');
const shortDate = iso => iso.slice(8) + '.' + iso.slice(5, 7);
const weekday = (iso, style = 'long') => new Date(iso + 'T12:00:00Z').toLocaleDateString('pl-PL', { weekday: style, timeZone: 'UTC' });

function formatTimestamp(value) {
    const time = Number(value);
    return time > 0 ? new Date(time).toLocaleString('pl-PL', { dateStyle: 'medium', timeStyle: 'short' }) : 'brak danych';
}

/** Stara i nowa wartość. Krótkie stoją po prawej, długie pod opisem w pełnej szerokości. */
const CATEGORY_NAMES = { STANDARD: 'poranek', WIECZOREK: 'wieczorek', SOBOTA: 'sobota', NIEDZIELA: 'niedziela' };
const categoryAttributes = category => CATEGORY_NAMES[category] ? ` data-category="${category}" title="${CATEGORY_NAMES[category]}"` : '';
const renderCodes = codes => codes.map(({ text, category }) => `<span class="sync-code"${categoryAttributes(category)}>${escapeHtml(text)}</span>`).join('');
// Only the strike-through tells a removed value from a new one, so a screen reader gets the word.
const gone = html => `<span class="sync-sr">usunięto </span><del>${html}</del>`;
const came = html => `<span class="sync-sr">dodano </span><ins>${html}</ins>`;
const isAbsence = codes => codes.length === 1 && /^(urlop|zwolnienie)$/.test(codes[0].text);

/** Tylko to, co się zmieniło, osobno w miejscu dziennym i wieczornym: nowe zwykłe, usunięte przekreślone. */
function renderCodeChanges(before, after) {
    const removed = before.filter(code => !after.some(other => other.text === code.text));
    const added = after.filter(code => !before.some(other => other.text === code.text));
    // A day off replaces the whole day, not only the place where it is written.
    const slotOf = isAbsence(before) || isAbsence(after) ? () => 0 : code => code.slot;
    const slots = [...new Set([...removed, ...added].map(slotOf))].sort((a, b) => a - b);
    return slots.map(slot => {
        const old = removed.filter(code => slotOf(code) === slot), now = added.filter(code => slotOf(code) === slot);
        return `<span class="sync-change">${old.length ? gone(renderCodes(old)) : ''}${now.length ? came(renderCodes(now)) : ''}</span>`;
    }).join('') || `<ins>${renderCodes(after)}</ins>`;
}

function renderValues({ from = '', to = '', fromCodes, toCodes }) {
    // Grafik: every route number has the colour of its category.
    if (fromCodes?.length || toCodes?.length) return `<span class="sync-values is-codes">${renderCodeChanges(fromCodes ?? [], toCodes ?? [])}</span>`;
    if (!from && !to) return '<span class="sync-values"><ins class="is-gone">usunięto</ins></span>';
    const long = Math.max(from.length, to.length) > LONG_VALUE;
    if (from && !to) return `<span class="sync-values${long ? ' is-long' : ''}">${gone(escapeHtml(from))}</span>`;
    const tone = /^(urlop|zwolnienie)/.test(to) ? ' class="is-away"' : '';
    return `<span class="sync-values${long ? ' is-long' : ''}">${from ? `<del>${escapeHtml(from)}</del>` : ''}<ins${tone}>${escapeHtml(to)}</ins></span>`;
}

const SHOWN_LINES = 3;
const fold = (key, title, body, open = false, extra = '') => `<details class="sync-fold${extra}" data-key="${key}"${open ? ' open' : ''}><summary>${title}</summary>${body}</details>`;

/** „dziś”, „jutro” albo dzień tygodnia z datą. */
function dayName(date, today) {
    if (!date) return '';
    const ahead = Math.round((Date.parse(date) - Date.parse(today)) / DAY_MS);
    return ahead === 0 ? 'dziś' : ahead === 1 ? 'jutro' : weekday(date, 'short') + ' ' + shortDate(date);
}

/** Jedna zmiana w obrębie trasy lub osoby. Adres powtórzony pod rząd nie stoi drugi raz. */
function renderLine(entry, previous, today) {
    const sameDay = previous && previous.date === entry.date;
    const samePlace = sameDay && entry.place && previous.place === entry.place;
    const range = entry.until && entry.until !== entry.date
        ? `do ${weekday(entry.until, 'short')} ${shortDate(entry.until)}, ${entry.count} dni` : '';
    // A person's item mixes the schedule with contacts and registrations, so each line says which it is.
    const what = samePlace ? entry.field : entry.sub ?? (entry.kind === 'schedule' ? 'grafik' : '');
    const text = [dayName(entry.date, today), what, range].filter(Boolean).join(' · ');
    return `<li class="sync-entry"><span class="sync-what">${escapeHtml(text)}</span>${renderValues(entry)}</li>`;
}

/** Od najstarszej: dzień, potem godzina odbioru. Zmiany jednego adresu stoją razem. */
function oldestFirst(entries) {
    const at = entry => String(entry.at || '');
    const earlier = (a, b) => a.localeCompare(b, 'pl', { numeric: true });
    const day = entry => entry.date || '9999';
    const places = new Map();
    for (const entry of entries) {
        const key = day(entry) + (entry.place || '');
        if (entry.place && (!places.has(key) || earlier(at(entry), places.get(key)) < 0)) places.set(key, at(entry));
    }
    const slot = entry => entry.place ? places.get(day(entry) + entry.place) : at(entry);
    return [...entries].sort((a, b) => day(a).localeCompare(day(b)) || earlier(slot(a), slot(b))
        || (a.place || '').localeCompare(b.place || '', 'pl') || earlier(at(a), at(b)));
}

const groupKind = entry => entry.file ? 'file' : entry.kind === 'route' ? 'route' : 'person';

/** Jedna trasa albo jedna osoba to jedna pozycja. Najpierw te, których zmiana jest najbliżej. */
function groupEntries(entries) {
    const groups = new Map();
    for (const entry of entries) {
        // „Trasa 6” in the morning and in the evening are two routes.
        const key = JSON.stringify([groupKind(entry), entry.title.toLocaleLowerCase('pl'), entry.category ?? '']);
        if (!groups.has(key)) groups.set(key, { key, title: entry.title, category: entry.category, entries: [] });
        groups.get(key).entries.push(entry);
    }
    const order = entry => KINDS.findIndex(([key]) => key === entry.kind);
    return [...groups.values()].map(group => ({ ...group, entries: oldestFirst(group.entries) }))
        .sort((a, b) => (a.entries[0].date || '9999').localeCompare(b.entries[0].date || '9999')
            || Math.min(...a.entries.map(order)) - Math.min(...b.entries.map(order))
            || a.title.localeCompare(b.title, 'pl', { numeric: true }));
}

/** „3 trasy, 9 osób”. */
function describeGroups(entries) {
    const found = { route: new Set(), person: new Set(), file: new Set() };
    for (const entry of entries) found[groupKind(entry)].add(entry.title.toLocaleLowerCase('pl') + (entry.category ?? ''));
    return [found.route.size && countPl(found.route.size, 'trasa', 'trasy', 'tras'),
        found.person.size && countPl(found.person.size, 'osoba', 'osoby', 'osób'),
        found.file.size && files(found.file.size)].filter(Boolean).join(', ');
}

function renderGroup({ key, title, category, entries }, scope, today) {
    const lines = entries.map((entry, index) => renderLine(entry, entries[index - 1], today));
    const rest = lines.slice(SHOWN_LINES);
    const name = `<p class="sync-name"><b${category ? ' class="sync-code"' : ''}${categoryAttributes(category)}>${escapeHtml(title)}</b>${lines.length > 1 ? `<small>${countPl(lines.length, 'zmiana', 'zmiany', 'zmian')}</small>` : ''}</p>`;
    const more = rest.length ? fold(escapeHtml(scope + key),
        `<span class="sync-closed">Pokaż jeszcze ${countPl(rest.length, 'zmianę', 'zmiany', 'zmian')}</span><span class="sync-opened">Zwiń</span>`,
        `<ul class="sync-lines">${rest.join('')}</ul>`, false, ' sync-more') : '';
    return `<li class="sync-item">${name}<ul class="sync-lines">${lines.slice(0, SHOWN_LINES).join('')}</ul>${more}</li>`;
}

const list = (groups, scope, today) => `<ul class="sync-group">${groups.map(group => renderGroup(group, scope, today)).join('')}</ul>`;

/**
 * Podgląd zmian z Dysku przed zapisem: po jednej pozycji na trasę i osobę, najbliższe najpierw, na końcu pliki.
 *
 * @param {{
 *   modalOverlay?: HTMLElement|null, modalContent?: HTMLElement|null,
 *   setElementHtml: (el: Element, html: string) => void,
 *   runWithConcurrency: (items: any[], limit: number, work: (item: any) => Promise<void>) => Promise<void>,
 *   formatFileName: (name: string) => string
 * }} cfg
 */
export function createDriveChangesModalController({ modalOverlay, modalContent, setElementHtml, runWithConcurrency, formatFileName }) {
    let lifetime = null, lastChanges = null;
    const nameOf = file => formatFileName(String(file?.name || '').trim());

    function buildChangesModalHtml(changed) {
        const removed = changed.filter(isRemoved);
        const removal = removed.length ? `<div class="sync-removed">
            <strong>${removed.length === 1 ? 'Ten plik usunięto z Dysku' : 'Te pliki usunięto z Dysku'}</strong>
            <ul>${removed.map(file => `<li>${escapeHtml(nameOf(file))}</li>`).join('')}</ul>
            <label><input type="checkbox" checked> Usuń także z aplikacji</label></div>` : '';
        return `<div class="sync-preview" data-qe-drive-changes="1"><p class="sync-status" role="status"></p>${removal}
            <div class="sync-filter" role="group" aria-label="Pokaż zmiany" hidden></div><div class="sync-changes"></div></div>`;
    }

    function teardown() {
        lifetime?.abort();
        lifetime = null;
        modalOverlay?.classList.remove('modal-overlay--drive');
    }

    /**
     * @param {{ files: any[], onRemovalChange?: (checked: boolean) => void,
     *   describe: (file: any, signal: AbortSignal) => Promise<{ entries: any[], notes: string[] }>,
     *   renderCells: (file: any, signal: AbortSignal) => Promise<string> }} opts
     */
    function init({ files: changed, onRemovalChange, describe, renderCells }) {
        const root = modalContent?.querySelector('[data-qe-drive-changes]');
        if (!root || !modalOverlay) return;
        teardown();
        lastChanges = null;
        lifetime = new AbortController();
        const { signal } = lifetime;
        modalOverlay.classList.add('modal-overlay--drive');

        const today = warsawDay(new Date());
        const removed = changed.filter(isRemoved), added = changed.filter(file => file.isNewInDb && !isRemoved(file));
        const updated = changed.filter(file => !file.isNewInDb && !isRemoved(file));
        const title = modalOverlay.querySelector('#modal-title'), approve = modalOverlay.querySelector('.modal-btn--primary');
        const status = root.querySelector('.sync-status'), filter = root.querySelector('.sync-filter'), body = root.querySelector('.sync-changes');
        const checkbox = root.querySelector('.sync-removed input');
        const entries = [], notes = [], failed = [];
        let done = 0, kind = '';

        for (const file of updated) {
            // A new name or folder is a change also when the sheet stays the same.
            if (/^Zmieniono (nazwę|folder)/.test(file.changeReason)) entries.push({
                file: true, kind: file.qeKind === 'schedule' ? 'schedule' : file.qeKind === 'route' ? 'route' : 'person', title: nameOf(file), date: null, count: 1,
                sub: file.previous.name !== file.name ? 'wcześniej: ' + nameOf(file.previous) : 'folder na Dysku', to: file.previous.name !== file.name ? 'nowa nazwa' : 'zmieniono'
            });
        }

        function renderHead() {
            const ready = done === updated.length, changes = describeGroups(entries), now = describeGroups(entries.filter(entry => entry.date === today));
            const names = [updated.length && (changes || !ready ? '' : files(updated.length) + ' bez zmian w treści'),
                added.length && countPl(added.length, 'nowy plik', 'nowe pliki', 'nowych plików'), removed.length && files(removed.length) + ' do usunięcia'].filter(Boolean);
            const headline = !ready ? 'Zmiany na Dysku' : changes ? 'Zmiany: ' + changes : names.shift();
            title.textContent = headline;
            const progress = ready ? '' : `Porównuję pliki, ${done} z ${updated.length}`;
            const text = [progress, now && 'dzisiaj: ' + now, ...names].filter(Boolean).join(' · ') || 'Google Drive';
            if (status.textContent !== text) status.textContent = text;
        }

        function renderAction() {
            const removing = checkbox?.checked ? removed.length : 0;
            const saving = added.length + updated.length;
            approve.textContent = [saving && (updated.length ? 'Zapisz zmiany' : 'Pobierz ' + files(added.length)),
                removing && (saving ? 'usuń ' : 'Usuń ') + files(removing)].filter(Boolean).join(' i ') || 'Zapisz zmiany';
            approve.disabled = !saving && !removing;
        }

        function renderFilter() {
            const present = KINDS.filter(([key]) => entries.some(entry => entry.kind === key));
            filter.hidden = present.length < 2;
            if (filter.hidden) return;
            const active = filter.contains(document.activeElement) ? document.activeElement.dataset.kind : null;
            setElementHtml(filter, [['', 'Wszystko'], ...present].map(([key, label]) =>
                `<button type="button" data-kind="${key}" aria-pressed="${key === kind}">${label}${key ? ' ' + groupEntries(entries.filter(entry => entry.kind === key)).length : ''}</button>`).join(''));
            if (active != null) filter.querySelector(`[data-kind="${active}"]`)?.focus({ preventScroll: true });
        }

        /** Trasy i osoby, bez list plików. */
        function renderChanges(shown) {
            const ahead = shown.filter(entry => !entry.date || entry.date >= today);
            const past = shown.filter(entry => entry.date && entry.date < today);
            const groups = groupEntries(ahead);
            // Registrations come every day for everyone, so many of them must not cover the other changes.
            const plates = groups.filter(group => group.entries.every(entry => entry.plate));
            const folded = plates.length > FEW_PLATES;
            const main = folded ? groups.filter(group => !plates.includes(group)) : groups;
            const parts = main.length ? [list(main, 'more-', today)] : [];
            if (folded) parts.push(fold('plates', `Rejestracje (${plates.length})`, list(plates, 'plates-', today)));
            if (past.length) {
                const groups = groupEntries(past);
                parts.push(fold('past', `Minione dni (${groups.length})`, list(groups, 'past-', today), !parts.length));
            }
            return parts;
        }

        function renderBody() {
            const parts = renderChanges(kind ? entries.filter(entry => entry.kind === kind) : entries);
            if (!kind || kind === 'schedule') parts.push(...notes.map(note => `<p class="sync-note">${escapeHtml(note)}</p>`));
            if (!kind) {
                parts.push(...failed.map(file => `<p class="sync-note is-error">Nie udało się porównać pliku: ${escapeHtml(nameOf(file))}. Zamknij okno i spróbuj ponownie.</p>`));
                if (added.length) parts.push(fold('new', `Nowe pliki (${added.length})`,
                    `<ul class="sync-group sync-names">${added.map(file => `<li>${escapeHtml(nameOf(file))}</li>`).join('')}</ul>`, added.length <= FEW_FILES || !updated.length));
                if (updated.length) parts.push(fold('files', `Zmienione pliki (${updated.length})`, `<div class="sync-group">${updated.map((file, index) =>
                    fold('file-' + index, `<span class="sync-what"><b>${escapeHtml(nameOf(file))}</b><small>${escapeHtml(file.changeReason || '')}</small></span>`,
                        `<p class="sync-times">W aplikacji: ${escapeHtml(formatTimestamp(file.previousDriveModifiedAt))}<br>Na Dysku: ${escapeHtml(formatTimestamp(file.driveModifiedAt))}</p>${
                            file.qeKind === 'schedule' ? '' : `<div class="sync-cells" data-file="${index}">Porównuję komórki…</div>`}`)).join('')}</div>`));
            }
            // What the person has opened or closed stays that way while the next files arrive.
            const state = new Map([...body.querySelectorAll('details[data-key]')].map(fold => [fold.dataset.key, fold.open]));
            const cells = new Map([...body.querySelectorAll('.sync-cells[data-ready]')].map(slot => [slot.dataset.file, slot]));
            const focused = body.contains(document.activeElement) ? document.activeElement.closest('details')?.dataset.key : null;
            setElementHtml(body, parts.join(''));
            for (const details of body.querySelectorAll('details[data-key]')) {
                if (state.has(details.dataset.key)) details.open = state.get(details.dataset.key);
                if (details.dataset.key === focused) details.querySelector('summary').focus({ preventScroll: true });
            }
            for (const slot of body.querySelectorAll('.sync-cells')) if (cells.has(slot.dataset.file)) slot.replaceWith(cells.get(slot.dataset.file));
        }

        function render() {
            if (signal.aborted) return;
            renderHead();
            renderFilter();
            renderBody();
            // The card shown after the import repeats this list only when it is complete.
            lastChanges = entries.length && done === updated.length && !failed.length ? { label: describeGroups(entries), html: renderChanges(entries).join('') } : null;
        }

        checkbox?.addEventListener('change', () => {
            onRemovalChange?.(checkbox.checked);
            renderAction();
        }, { signal });
        filter.addEventListener('click', event => {
            const button = event.target.closest('[data-kind]');
            if (!button) return;
            kind = button.dataset.kind;
            renderFilter();
            renderBody();
            modalContent.scrollTop = 0;
        }, { signal });
        // `toggle` does not bubble.
        body.addEventListener('toggle', async event => {
            const slot = event.target.open && event.target.querySelector(':scope > .sync-cells:not([data-ready])');
            if (!slot) return;
            slot.dataset.ready = '';
            let html = 'Nie udało się porównać komórek.';
            try { html = await renderCells(updated[Number(slot.dataset.file)], signal); } catch { }
            if (!signal.aborted) setElementHtml(slot, html);
        }, { signal, capture: true });

        renderAction();
        render();
        // The schedule comes first: it holds most of what matters today.
        const queue = [...updated].sort((a, b) => Number(b.qeKind === 'schedule') - Number(a.qeKind === 'schedule'));
        return runWithConcurrency(queue, 2, async file => {
            if (signal.aborted) return;
            try {
                const found = await describe(file, signal);
                const [category] = file.qeKind === 'route' ? getRouteCategoriesFromFileName(file.name) : [];
                entries.push(...found.entries.map(entry => category && entry.kind === 'route' ? { ...entry, category } : entry));
                notes.push(...found.notes);
            } catch {
                failed.push(file);
            }
            done++;
            render();
        });
    }

    /** Zmiany z ostatniego podglądu, raz: do karty po zapisie. */
    function takeChanges() {
        const changes = lastChanges;
        lastChanges = null;
        return changes;
    }

    return { buildChangesModalHtml, init, teardown, takeChanges };
}
