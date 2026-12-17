import { getLabLabel } from '../search-engine.js';

// Display only. The original worksheet text remains available in the details.
export function displayVisit(visit) {
    if (visit.address || !visit.facility.includes(',')) return visit;
    const [line, ...extra] = visit.facility.split(/\r?\n/);
    const parts = line.split(',').map(s => s.trim());
    const index = parts.findIndex((part, i) => i > 0 &&
        !/^(?:pi[eę]tro|gab(?:inet)?|lok(?:al)?|wejście|pok(?:ój)?|tel(?:efon)?|recepcja|rejestracja|oddział|budynek|klatka|punkt|sala|brama|poziom|pawilon|odbiór|instrukcja|winda)(?=[\s.:]|$)/iu.test(part) &&
        /^(?:\p{L}|[0-9]+[ -]\p{L}).*\s\d+\p{L}?(?=$|[\s/–—-])/u.test(part));
    if (index < 1 || !parts[0]) return visit;
    const prefix = parts.slice(0, index);
    const [street, ...suffix] = parts[index].split(/\s+[-–—]\s+|(?<=\d)[-–—]\s*(?=\p{L})/u);
    const address = street.replace(/^(ul|al|pl)\.\s*/i, '$1. ');
    const trailing = parts.slice(index + 1);
    let facility = prefix[0];
    const location = prefix.slice(1);
    if (suffix.length && index === 1) {
        location.push(facility);
        facility = suffix.join(' - ');
    } else {
        trailing.unshift(...suffix);
    }
    const notes = [...trailing, ...extra, visit.notes].filter(Boolean).join('\n');
    return { ...visit, facility, address: [...location, address].join(', '), notes };
}

// Never send the full description to geocoding. Keep only a building address.
function building(value) {
    const street = value.trim().replace(/^ul\.\s*/iu, 'ul. ')
        .replace(/\s*(?:\/\s*)?(?:lok\.?\s*U?|\/\s*U)\d+$/iu, '').trim();
    if (/^(?:tel|telefon|lok|gabinet|kod|piętro|pokój|punkt|sala|oddział|wejście|recepcja|CMP|PP|LAB|laboratorium)\b/iu.test(street)) return '';
    return /^[\p{L}][\p{L} ."’'–-]*(?:\s\d{1,2}\s[\p{L} .-]+)?\s\d{1,4}\p{L}?(?:[/-]\d{1,4}\p{L}?)?$/u.test(street) ? street : '';
}

export function inlineAddress(facility) {
    const line = String(facility ?? '').split(/\r?\n/)[0].trim();
    const parts = line.split(',').map(p => p.trim());
    if (parts.length > 1) {
        const second = parts[1].split(/\s+[-–—]\s*/u);
        const street = building(second[0]);
        if (street) {
            const city = (/^(?:Warszawa|Piaseczno|Ząbki|Wołomin)$/iu.test(parts[0]) ||
                (second.length > 1 && /^[A-ZĄĆĘŁŃÓŚŹŻ][\p{L} -]*$/u.test(parts[0]) && !/^(?:CMP|PP|LAB|Punkt|Placówka)\b/iu.test(parts[0]))) ? parts[0]
                : /^CMP\s+Ząbki$/iu.test(parts[0]) ? 'Ząbki' : '';
            return city ? city + ', ' + street : street;
        }
        const third = parts[2] && building(parts[2]);
        return third && /^[\p{L} -]+$/u.test(parts[1]) ? parts[1] + ', ' + third : '';
    }
    const [left, right] = line.split(/\s+[-–—]\s*|(?<=Synevo)-/iu);
    const marked = left.match(/(?:^|\s)(ul\.\s*.+)$/iu);
    if (marked) return building(marked[1]);
    if (right && building(left)) return building(left);
    if (right && /^(?:CMP|PP\s+Synevo)$/iu.test(left)) return building(right);
    if (/^CMP\s+/iu.test(left)) return building(left.replace(/^CMP\s+(?:Wola\s+)?/iu, ''));
    return '';
}

export function supportsMap(model) {
    const h = model?.headerMap;
    if (!model?.rows?.length || !h) return false;
    return h.ADRES != null || (h.NAZWA_PLACOWKI != null &&
        model.rows.some(row => inlineAddress(row.cells[h.NAZWA_PLACOWKI]) || getLabLabel(row.cells[h.NAZWA_PLACOWKI])));
}

// Apply only to an isolated street and house number. Preserve qualified addresses.
export function mapAddress(visit) {
    const address = visit.address || inlineAddress(visit.facility);
    if (!address || !building(address)) return address;
    if (/^(?:Warszawa|Piaseczno|Wołomin|Ząbki|Pruszków|Łomianki|Legionowo|Otwock|Marki|Zielonka|Józefów)\s+/iu.test(address)) return address;
    const hint = visit.facility?.match(/\b(Piaseczno|Wołomin|Ząbki|Pruszków|Łomianki|Legionowo|Otwock|Marki|Zielonka|Józefów)(?=,|$)/iu);
    return (hint?.[1] || 'Warszawa') + ', ' + address;
}

// Restrict fallback to explicit address cells of the currently loaded profile.
export function labAddresses(models, labLabel, normalize) {
    const found = new Map();
    for (const model of models) {
        const h = model?.headerMap;
        if (h?.ADRES == null || h.NAZWA_PLACOWKI == null) continue;
        for (const { cells } of model.rows) {
            const facility = String(cells[h.NAZWA_PLACOWKI] ?? '');
            const address = String(cells[h.ADRES] ?? '').trim();
            if (!/\d/.test(address) || !/lab|szpital|\bLM\b/iu.test(facility)) continue;
            const label = labLabel(facility);
            if (!label) continue;
            const value = mapAddress({ address, facility });
            if (!found.has(label)) found.set(label, value);
            else if (normalize(found.get(label)) !== normalize(value)) found.set(label, '');
        }
    }
    return found;
}

export function visitFields(cells, headers) {
    const read = key => String(cells[headers[key]] ?? '').trim().replace(/^[-–—]$/, '');
    return { address: read('ADRES'), facility: read('NAZWA_PLACOWKI'),
        time: read('GODZ'), notes: read('UWAGI') };
}

// Search and autocomplete share the map's address rules without editing source cells.
export function searchVisit(cells, headers) {
    if (!headers || !Array.isArray(cells)) return { address: '', facility: '' };
    const visit = visitFields(cells, headers);
    const address = mapAddress(visit).replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ');
    const facility = displayVisit(visit).facility.split(/\r?\n/)[0].trim();
    return { address, facility };
}
