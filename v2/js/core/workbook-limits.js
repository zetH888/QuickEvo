const maxExpandedBytes = 64 * 1024 * 1024;
const maxEntries = 2048;

// XLSX is a ZIP. Check the directory before passing it to SheetJS.
export function checkXlsxArchive(buffer) {
    const data = new DataView(buffer);
    const invalid = () => new Error('Nieprawidłowe archiwum XLSX');
    if (data.byteLength < 22 || data.getUint32(0, true) !== 0x04034b50) throw invalid();

    let end = data.byteLength - 22;
    const earliest = Math.max(0, end - 65535);
    while (end >= earliest) {
        if (data.getUint32(end, true) === 0x06054b50 &&
            end + 22 + data.getUint16(end + 20, true) === data.byteLength) break;
        end--;
    }
    if (end < earliest) throw invalid();
    const count = data.getUint16(end + 10, true);
    const directorySize = data.getUint32(end + 12, true);
    let offset = data.getUint32(end + 16, true);
    if (data.getUint16(end + 4, true) || data.getUint16(end + 6, true) ||
        data.getUint16(end + 8, true) !== count || !count || offset + directorySize !== end) throw invalid();
    if (count > maxEntries) throw new Error('XLSX zawiera zbyt wiele elementów');

    let expanded = 0;
    for (let entry = 0; entry < count; entry++) {
        if (offset + 46 > end || data.getUint32(offset, true) !== 0x02014b50) throw invalid();
        expanded += data.getUint32(offset + 24, true);
        if (expanded > maxExpandedBytes) throw new Error('XLSX przekracza limit rozpakowanych danych');
        offset += 46 + data.getUint16(offset + 28, true) +
            data.getUint16(offset + 30, true) + data.getUint16(offset + 32, true);
    }
    if (offset !== end) throw invalid();
}
