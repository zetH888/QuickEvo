import { groupVisits, routeVariant } from '../../core/formatters/route-variant.js';

export function createResultsRenderer(cfg) {
    const { extractRouteCodeFromFileName, getDriverForRouteOnDate, buildDriverBadgesHtml,
        escapeHtml, setElementHtml, rowMatchesKeyLab, toTitleCase, highlightText } = cfg;
    function createGroupElement(group, index, query) {
        const fileName = String(group.fileName);
        const info = routeVariant(fileName, cfg.getModel?.(fileName));
        const code = extractRouteCodeFromFileName(fileName);
        const drivers = code ? buildDriverBadgesHtml(getDriverForRouteOnDate(code, new Date())) : '';
        const category = cfg.category?.(fileName) || 'Standard';
        const subtitle = info.label === info.title ? category : info.label;
        const card = document.createElement('article');
        card.className = 'result-group';
        card.dataset.index = index;
        card.title = fileName;
        const parts = groupVisits(group.items);
        function chip({ item, time }) {
            const phone = !time || /^[-–—]$/.test(time);
            const label = phone ? 'Na telefon' : time;
            const source = Number(item.rowIndex) + 1;
            return '<button type="button" class="result-row' + (phone ? ' result-row--phonepoint' : '') +
                '" data-row-index="' + Number(item.rowIndex) + '" data-file-name="' + escapeHtml(fileName) +
                '" aria-label="' + escapeHtml(label) + ' · wiersz ' + source + '" title="Wiersz ' + source + '">' +
                highlightText(label, query) + '</button>';
        }
        const rows = parts.map(({ facility, address, visits }) => {
            const first = visits[0].item;
            const label = facility || (!address ? first.displayText : 'Bez nazwy') || 'Wizyta';
            const isLab = rowMatchesKeyLab(facility);
            const header = '<strong class="place-name' + (isLab ? ' is-lab' : '') + '">' +
                highlightText(isLab ? toTitleCase(label) : label, query) + '</strong>';
            const location = address ? '<span class="place-address">' + highlightText(address, query) + '</span>' : '';
            const extra = visits.length > 4 ? '<details class="other-visits"><summary>Pozostałe wizyty (' +
                (visits.length - 4) + ')</summary><div class="visit-chips">' + visits.slice(4).map(chip).join('') + '</div></details>' : '';
            return '<div class="result-place">' + header + location + '<div class="visit-chips">' +
                visits.slice(0,4).map(chip).join('') + '</div>' + extra + '</div>';
        }).join('');
        setElementHtml(card, '<div class="result-group-header"><button type="button" class="group-link">' +
            escapeHtml(info.title) + ' <span>· ' + escapeHtml(subtitle) + '</span></button>' +
            (drivers ? '<div class="result-driver">' + drivers + '</div>' : '') + '</div>' +
            '<div class="result-group-body">' + rows + '</div>');
        return card;
    }
    return { createGroupElement };
}
