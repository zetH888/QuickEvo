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
function renderValues({ from = '', to = '' }) {
    if (!from && !to) return '<span class="sync-values"><ins class="is-gone">usunięto</ins></span>';
    const long = Math.max(from.length, to.length) > LONG_VALUE;
    const tone = !to ? ' class="is-gone"' : /^(urlop|zwolnienie)/.test(to) ? ' class="is-away"' : '';
    return `<span class="sync-values${long ? ' is-long' : ''}">${from ? `<del>${escapeHtml(from)}</del>` : ''}<ins${tone}>${escapeHtml(to || 'usunięto')}</ins></span>`;
}

function renderEntry(entry, { showDate = false } = {}) {
    const range = entry.until && entry.until !== entry.date
        ? `do ${weekday(entry.until, 'short')} ${shortDate(entry.until)}, ${entry.count} dni` : '';
    const sub = [showDate && entry.date ? shortDate(entry.date) : '', entry.sub, range].filter(Boolean).join(' · ');
    return `<li class="sync-entry"><span class="sync-what"><b>${escapeHtml(entry.title)}</b>${sub ? `<small>${escapeHtml(sub)}</small>` : ''}</span>${renderValues(entry)}</li>`;
}

const list = (entries, options) => `<ul class="sync-group">${entries.map(entry => renderEntry(entry, options)).join('')}</ul>`;
const fold = (key, title, body, open = false) => `<details class="sync-fold" data-key="${key}"${open ? ' open' : ''}><summary>${title}</summary>${body}</details>`;

function renderDay(date, entries, today) {
    const ahead = Math.round((Date.parse(date) - Date.parse(today)) / DAY_MS);
    const name = ahead === 0 ? 'Dziś' : ahead === 1 ? 'Jutro' : weekday(date);
    const plates = entries.filter(entry => entry.plate);
    // Registrations come every day for everyone, so many of them must not cover the other changes.
    const folded = plates.length > FEW_PLATES;
    const shown = folded ? entries.filter(entry => !entry.plate) : entries;
    return `<section class="sync-day" data-date="${date}"><h3>${name} <small>${ahead < 2 ? weekday(date, 'short') + ' ' : ''}${shortDate(date)}</small></h3>
        ${shown.length ? list(shown) : ''}${folded ? fold('plates-' + date, `Rejestracje (${plates.length})`, list(plates)) : ''}</section>`;
}

/**
 * Podgląd zmian z Dysku przed zapisem: najpierw dzisiaj, potem kolejne dni, na końcu pliki.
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
                kind: file.qeKind === 'schedule' ? 'schedule' : file.qeKind === 'route' ? 'route' : 'person', title: nameOf(file), date: null, count: 1,
                sub: file.previous.name !== file.name ? 'wcześniej: ' + nameOf(file.previous) : 'folder na Dysku', to: file.previous.name !== file.name ? 'nowa nazwa' : 'zmieniono'
            });
        }

        const total = of => of.reduce((sum, entry) => sum + entry.count, 0);

        function renderHead() {
            const ready = done === updated.length, changes = total(entries), now = entries.filter(entry => entry.date === today).length;
            const names = [updated.length && (changes || !ready ? '' : files(updated.length) + ' bez zmian w treści'),
                added.length && countPl(added.length, 'nowy plik', 'nowe pliki', 'nowych plików'), removed.length && files(removed.length) + ' do usunięcia'].filter(Boolean);
            const headline = !ready ? 'Zmiany na Dysku' : changes ? countPl(changes, 'zmiana', 'zmiany', 'zmian') + ' na Dysku' : names.shift();
            title.textContent = headline;
            const progress = ready ? '' : `Porównuję pliki, ${done} z ${updated.length}`;
            const text = [progress, now && countPl(now, 'dotyczy', 'dotyczą', 'dotyczy') + ' dzisiaj', ...names].filter(Boolean).join(' · ') || 'Google Drive';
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
                `<button type="button" data-kind="${key}" aria-pressed="${key === kind}">${label}${key ? ' ' + total(entries.filter(entry => entry.kind === key)) : ''}</button>`).join(''));
            if (active != null) filter.querySelector(`[data-kind="${active}"]`)?.focus({ preventScroll: true });
        }

        /** Dni i zmiany bez daty, bez list plików. */
        function renderChanges(shown) {
            const days = new Map(), past = [], undated = [];
            for (const entry of shown) {
                if (!entry.date) undated.push(entry);
                else if (entry.date < today) past.push(entry);
                else if (days.has(entry.date)) days.get(entry.date).push(entry);
                else days.set(entry.date, [entry]);
            }
            const order = entry => KINDS.findIndex(([key]) => key === entry.kind);
            const sorted = group => group.sort((a, b) => order(a) - order(b));
            const parts = [...days.keys()].sort().map(date => renderDay(date, sorted(days.get(date)), today));
            if (undated.length) parts.push(`<section class="sync-day"><h3>Bez daty</h3>${list(sorted(undated))}</section>`);
            if (past.length) parts.push(fold('past', `Minione dni (${total(past)})`, list(past.sort((a, b) => b.date.localeCompare(a.date)), { showDate: true }), !parts.length));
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
            lastChanges = entries.length && done === updated.length && !failed.length ? { count: total(entries), html: renderChanges(entries).join('') } : null;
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
                entries.push(...found.entries);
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
