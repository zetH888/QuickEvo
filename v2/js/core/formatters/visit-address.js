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
