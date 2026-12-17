function driverIndex(schedule) {
    const index = new Map();
    for (const row of schedule.driverRows) {
        const key = row.driverName.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pl');
        index.set(key, index.has(key) ? null : row);
    }
    return index;
}

function assignment(tokens = []) {
    return tokens.map(({ code, kind }) => {
        if (code === 'Z') return 'urlop';
        if (code === 'L') return 'zwolnienie';
        return kind === 'marker' ? code : 'trasa ' + code;
    }).sort().join(', ');
}

export function compareSchedules(before, after) {
    const changes = [];
    const notes = [];
    const result = { file: after.fileName, changes, notes };
    if (!before || before.key !== after.key) {
        notes.push('Brak porównywalnej wersji grafiku z tego miesiąca.');
        return result;
    }
    const oldRows = driverIndex(before);
    const newRows = driverIndex(after);
    const days = new Set(after.days);
    const common = before.days.filter(day => days.has(day));
    if (common.length !== before.days.length || common.length !== days.size) {
        notes.push('Układ dni się zmienił. Porównano tylko wspólne daty.');
    }
    for (const key of new Set([...oldRows.keys(), ...newRows.keys()])) {
        const oldRow = oldRows.get(key);
        const newRow = newRows.get(key);
        if (oldRow === null || newRow === null) {
            notes.push('Powtarzające się dane kierowcy — pominięto: ' + key);
            continue;
        }
        const name = (newRow || oldRow).driverName;
        if (!oldRow || !newRow) {
            notes.push((newRow ? 'Dodano do grafiku: ' : 'Usunięto z grafiku: ') + name);
            continue;
        }
        for (const date of common) {
            const from = assignment(oldRow.byIsoDate.get(date));
            const to = assignment(newRow.byIsoDate.get(date));
            if (from !== to) changes.push({ date, name, from, to });
        }
    }
    return result;
}

function warsawDay(now) {
    return new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(now);
}

export function renderScheduleChanges(reports, escape, now = new Date()) {
    const badge = value => escape(value.replace(/(^|, )trasa /g, '$1'));
    const today = warsawDay(now);
    const groups = new Map();
    const notes = [];
    let count = 0;
    for (const report of reports) {
        const prefix = reports.length > 1 ? escape(report.file) + ' · ' : '';
        for (const note of report.notes) notes.push('<p>' + prefix + escape(note) + '</p>');
        for (const { date, name, from, to } of report.changes) {
            if (!groups.has(date)) groups.set(date, []);
            const action = !from ? 'Przypisano: <strong>' + badge(to) + '</strong>'
                : !to ? 'Usunięto: <del>' + badge(from) + '</del>'
                : '<del>' + badge(from) + '</del> → <strong>' + badge(to) + '</strong>';
            const icon = !to ? '➖' : to === 'urlop' ? '🏖️' : to === 'zwolnienie' ? '🤒' : !from ? '➕' : '🔄';
            groups.get(date).push(`<div class="qe-assignment"><b>👤 ${prefix}${escape(name)}</b><div>${icon} ${action}</div></div>`);
            count++;
        }
    }
    const dates = [...groups.keys()].sort((a, b) => {
        if ((a < today) !== (b < today)) return a < today ? 1 : -1;
        return a < today ? b.localeCompare(a) : a.localeCompare(b);
    });
    const jump = dates.length > 1 ? '<select class="qe-day-jump" aria-label="Przejdź do dnia"><option value="">Przejdź do dnia</option>'
        + dates.map((date, index) => '<option value="' + index + '">' + escape(date.split('-').reverse().join('.'))
            + ' (' + groups.get(date).length + ')</option>').join('') + '</select>' : '';
    const blocks = dates.map((date) => {
        const delta = (Date.parse(date) - Date.parse(today)) / 86400000;
        const label = delta === 0 ? 'Dzisiaj' : delta === 1 ? 'Jutro'
            : delta === 2 ? 'Pojutrze' : delta === 7 ? 'Za tydzień' : delta > 0 ? 'Za ' + delta + ' dni' : 'Minione';
        const rows = groups.get(date);
        return '<details open class="qe-day"><summary><strong>📅 '
            + label + ' · ' + escape(date.split('-').reverse().join('.')) + ' (' + rows.length
            + ')</strong></summary>' + rows.join('') + '</details>';
    });
    return '<div class="qe-timeline"><div class="qe-drive-summary"><strong>Grafik · Zmiany przypisań: '
        + count + '</strong></div>' + jump + blocks.join('') + notes.join('') + '</div>';
}
