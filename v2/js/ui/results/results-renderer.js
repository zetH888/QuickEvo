import { groupVisits, routeVariant } from '../../core/formatters/route-variant.js';

export function createResultsRenderer(cfg) {
    const { extractRouteCodeFromFileName, getDriverForRouteOnDate, buildDriverBadgesHtml,
        escapeHtml, setElementHtml, rowMatchesKeyLab, toTitleCase, highlightText } = cfg;
    // Each category owns its own index, including during incremental rendering.
    const indexes = new WeakMap();
    const normalize = value => value.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pl');
    function appendGroup(container, group, index, query) {
        if (!indexes.has(container) || !container.childElementCount) indexes.set(container, new Map());
        const places = indexes.get(container);
        const fileName = String(group.fileName);
        const name = cfg.getRouteName?.(fileName) ?? fileName;
        const info = routeVariant(name, cfg.getModel?.(fileName));
        const code = extractRouteCodeFromFileName(fileName);
        const drivers = code ? buildDriverBadgesHtml(getDriverForRouteOnDate(code, new Date())) : '';
        const subtitle = normalize(info.label) === normalize(info.title) ? '' : info.label;
        const parts = groupVisits(group.items);
        function chip({ item, time }) {
            const untimed = !time || /^[-–—]$/.test(time);
            const phone = untimed && !rowMatchesKeyLab(item.cells?.[item.headerMap?.NAZWA_PLACOWKI] || '');
            const day = item.cells?.[item.headerMap?.DZIEN];
            const label = item.sheetName || [day, phone ? 'Na telefon' : untimed ? 'LAB' : time].filter(Boolean).join(' · ');
            const source = Number(item.sourceRowIndex ?? item.rowIndex) + 1;
            return '<button type="button" class="result-row' + (phone && !item.sheetName ? ' result-row--phonepoint' : '') +
                '" data-row-index="' + Number(item.rowIndex) + '" data-file-name="' + escapeHtml(fileName) +
                '" aria-label="' + escapeHtml(label) + ' · wiersz ' + source + '" title="Wiersz ' + source + '">' +
                highlightText(label, query) + '</button>';
        }
        parts.forEach(({ facility, address, visits }) => {
            const first = visits[0].item;
            const label = facility || (!address ? first.displayText : 'Bez nazwy') || 'Wizyta';
            const complete = [facility, address].every(v => v && !/^[-–—]+$/.test(v));
            const key = complete ? JSON.stringify([normalize(facility), normalize(address)]) : Symbol();
            let card = places.get(key);
            if (!card) {
                card = document.createElement('article');
                card.className = 'place-card';
                const isLab = rowMatchesKeyLab(facility);
                const header = '<strong class="place-name' + (isLab ? ' is-lab' : '') + '">' +
                    highlightText(isLab ? toTitleCase(label) : label, query) + '</strong>';
                const location = address ? '<span class="place-address">' + highlightText(address, query) + '</span>' : '';
                setElementHtml(card, '<div class="result-place">' + header + location + '</div>');
                places.set(key, card);
                container.appendChild(card);
            }
            const route = document.createElement('div');
            route.className = 'result-group';
            route.dataset.index = index;
            route.title = name;
            const limit = visits.length > 4 ? 3 : 4;
            const extra = visits.length > limit ? '<details class="other-visits"><summary aria-label="Pozostałe wizyty: ' +
                (visits.length - limit) + '">+' + (visits.length - limit) + '</summary><div class="visit-chips">' + visits.slice(limit).map(chip).join('') + '</div></details>' : '';
            setElementHtml(route, '<div class="route-label"><button type="button" class="group-link">' +
                escapeHtml(info.title) + (subtitle ? '<span>' + escapeHtml(subtitle) + '</span>' : '') + '</button>' +
                (drivers ? '<div class="result-driver">' + drivers + '</div>' : '') + '</div>' +
                '<div class="route-times"><div class="visit-chips">' + visits.slice(0,limit).map(chip).join('') +
                '</div>' + extra + '</div>');
            card.appendChild(route);
        });
    }
    return { appendGroup };
}
