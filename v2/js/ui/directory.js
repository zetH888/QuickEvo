// Filter existing controls in place to preserve their event handlers and focus.
const fold = value => value.toLocaleLowerCase('pl').replaceAll('ł', 'l')
    .normalize('NFD').replace(/\p{M}/gu, '').trim();

function directory(id, selector, label, describe, groups) {
    const view = document.getElementById(id);
    const picker = id === 'route-picker';
    const bar = document.createElement('div');
    bar.className = 'directory-filter';
    const field = document.createElement('input');
    field.type = 'search';
    field.autocomplete = 'off';
    field.placeholder = label;
    field.setAttribute('aria-label', label);
    const count = document.createElement('output');
    count.setAttribute('aria-live', 'polite');
    bar.append(field, count);
    // The same text all the time, only shown or hidden: a new text would wake the observer below.
    const note = document.createElement('p');
    note.className = 'empty-note';
    note.textContent = 'Nic nie pasuje do wpisanego tekstu.';
    note.hidden = true;
    if (picker) view.querySelector('#picker-items').before(bar);
    else view.prepend(bar);
    bar.after(note);

    function refresh() {
        const words = fold(field.value).split(/\s+/);
        const items = view.querySelectorAll(selector);
        bar.hidden = !items.length || (picker && items.length < 5 && !view.querySelector('.no-map'));
        let matches = 0;
        for (const item of items) {
            const key = fold(describe(item));
            item.classList.toggle('filtered-out', !words.every(word => key.includes(word)));
            if (!item.classList.contains('filtered-out')) matches++;
        }
        for (const group of view.querySelectorAll(groups)) {
            if (group.classList.contains('no-map') && field.value.trim()) {
                group.open = !!group.querySelector('.route-card:not(.filtered-out)');
            }
            group.classList.toggle('filtered-out', !!field.value.trim() &&
                !group.querySelector(selector + ':not(.filtered-out)'));
        }
        note.hidden = bar.hidden || matches > 0;
        count.textContent = matches ? matches + ' / ' + items.length : 'Brak wyników';
    }
    field.oninput = refresh;
    const observer = new MutationObserver(changes => {
        if (changes.some(change => !bar.contains(change.target))) refresh();
    });
    observer.observe(view, { childList:true, subtree:true });
    function reset() {
        field.value = '';
        refresh();
    }
    if (picker) view.addEventListener('close', reset);
    else new MutationObserver(() => {
        if (view.classList.contains('view-hidden') && field.value) reset();
    }).observe(view, { attributes:true, attributeFilter:['class'] });
    refresh();
}

directory('routes-view', '.qe-tile', 'Numer lub symbol trasy',
    tile => tile.firstChild.textContent, '.routes-section');
directory('drivers-view', '.qe-driver-tile', 'Imię lub nazwisko',
    tile => [...tile.querySelectorAll('.qe-driver-tile__line')].map(line => line.textContent).join(' '),
    '.qe-driver-section, .qe-role-segment');
directory('route-picker', '.route-card', 'Trasa lub wariant',
    card => card.textContent + ' ' + card.title, '.route-card-group');
