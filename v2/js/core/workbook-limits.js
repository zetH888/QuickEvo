const maxExpandedBytes = 64 * 1024 * 1024;
const maxEntries = 2048;
const inputChunkBytes = 4096;

const invalidArchive = () => new Error('Nieprawidłowe archiwum XLSX');

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit++) {
        value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    }
    return value;
});

function updateCrc32(crc, bytes) {
    for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
    return crc;
}

// Validate the ranges selected by both central and local headers before SheetJS reads them.
function readEntries(buffer) {
    const data = new DataView(buffer);
    if (data.byteLength < 22 || data.getUint32(0, true) !== 0x04034b50) throw invalidArchive();

    let end = data.byteLength - 4;
    const earliest = Math.max(0, data.byteLength - 22 - 65535);
    while (end >= earliest && data.getUint32(end, true) !== 0x06054b50) end--;
    if (end < earliest || end + 22 > data.byteLength ||
        end + 22 + data.getUint16(end + 20, true) !== data.byteLength) throw invalidArchive();
    const count = data.getUint16(end + 10, true);
    const directorySize = data.getUint32(end + 12, true);
    const directoryStart = data.getUint32(end + 16, true);
    if (data.getUint16(end + 4, true) || data.getUint16(end + 6, true) ||
        data.getUint16(end + 8, true) !== count || !count || directoryStart + directorySize !== end) throw invalidArchive();
    if (count > maxEntries) throw new Error('XLSX zawiera zbyt wiele elementów');

    let declaredBytes = 0;
    let offset = directoryStart;
    const entries = [];
    for (let entry = 0; entry < count; entry++) {
        if (offset + 46 > end || data.getUint32(offset, true) !== 0x02014b50) throw invalidArchive();
        const checksum = data.getUint32(offset + 16, true);
        const compressedSize = data.getUint32(offset + 20, true);
        const size = data.getUint32(offset + 24, true);
        declaredBytes += size;
        if (declaredBytes > maxExpandedBytes) throw new Error('XLSX przekracza limit rozpakowanych danych');

        const local = data.getUint32(offset + 42, true);
        if (local + 30 > directoryStart || data.getUint32(local, true) !== 0x04034b50) throw invalidArchive();
        const flags = data.getUint16(offset + 8, true);
        const method = data.getUint16(offset + 10, true);
        const nameLength = data.getUint16(offset + 28, true);
        const localChecksum = data.getUint32(local + 14, true);
        const localCompressed = data.getUint32(local + 18, true);
        const localSize = data.getUint32(local + 22, true);
        const start = local + 30 + data.getUint16(local + 26, true) + data.getUint16(local + 28, true);
        const finish = start + compressedSize;
        const hasDescriptor = Boolean(flags & 8);
        if (data.getUint16(offset + 34, true) || flags & 0x2041 ||
            flags !== data.getUint16(local + 6, true) || method !== data.getUint16(local + 8, true) ||
            nameLength !== data.getUint16(local + 26, true) || finish > directoryStart ||
            ((!hasDescriptor || localChecksum) && localChecksum !== checksum) ||
            ((!hasDescriptor || localCompressed) && localCompressed !== compressedSize) ||
            ((!hasDescriptor || localSize) && localSize !== size) ||
            (method !== 0 && method !== 8) || (method === 0 && (compressedSize !== size || hasDescriptor))) {
            throw invalidArchive();
        }
        let localEnd = finish;
        if (hasDescriptor) {
            if (localEnd + 12 > directoryStart) throw invalidArchive();
            if (data.getUint32(localEnd, true) === 0x08074b50) localEnd += 4;
            if (localEnd + 12 > directoryStart || data.getUint32(localEnd, true) !== checksum ||
                data.getUint32(localEnd + 4, true) !== compressedSize ||
                data.getUint32(localEnd + 8, true) !== size) throw invalidArchive();
            localEnd += 12;
        }
        entries.push({ local, localEnd, method, start, finish, size, checksum });
        offset += 46 + nameLength + data.getUint16(offset + 30, true) + data.getUint16(offset + 32, true);
    }
    if (offset !== end) throw invalidArchive();
    entries.sort((a, b) => a.local - b.local);
    if (entries.some((entry, index) => index > 0 && entries[index - 1].localEnd > entry.local)) throw invalidArchive();
    return entries;
}

async function checkDeflatedEntry(buffer, { start, finish, size, checksum }, signal) {
    let inflate;
    try { inflate = new DecompressionStream('deflate-raw'); }
    catch { throw new Error('Przeglądarka nie obsługuje bezpiecznego odczytu skompresowanego XLSX'); }
    let offset = start;
    const input = new ReadableStream({
        pull(controller) {
            signal?.throwIfAborted();
            if (offset >= finish) return controller.close();
            const length = Math.min(inputChunkBytes, finish - offset);
            controller.enqueue(new Uint8Array(buffer, offset, length));
            offset += length;
        }
    });
    const reader = input.pipeThrough(inflate).getReader();
    let actual = 0;
    let crc = -1;
    try {
        for (;;) {
            signal?.throwIfAborted();
            const { value, done } = await reader.read();
            if (done) break;
            actual += value.byteLength;
            if (actual > size) throw invalidArchive();
            crc = updateCrc32(crc, value);
        }
        if (actual !== size || (~crc >>> 0) !== checksum) throw invalidArchive();
    } catch (error) {
        await reader.cancel().catch(() => {});
        signal?.throwIfAborted();
        throw invalidArchive();
    } finally {
        reader.releaseLock();
    }
}

export async function checkXlsxArchive(buffer, signal) {
    for (const entry of readEntries(buffer)) {
        signal?.throwIfAborted();
        if (entry.method === 8) {
            await checkDeflatedEntry(buffer, entry, signal);
        } else {
            const bytes = new Uint8Array(buffer, entry.start, entry.size);
            if ((~updateCrc32(-1, bytes) >>> 0) !== entry.checksum) throw invalidArchive();
        }
    }
}
