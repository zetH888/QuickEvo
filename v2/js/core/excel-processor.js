/**
 * @module excel-processor
 *
 * @description
 * Moduł odpowiedzialny za przetwarzanie plików Excel/CSV (SheetJS/XLSX) do ustandaryzowanego modelu tabeli QuickEvo.
 * Jest to logika bezstanowa: moduł nie manipuluje DOM, nie dotyka IndexedDB i nie modyfikuje stanu aplikacji.
 *
 * Moduł jest zaprojektowany tak, aby mógł być użyty zarówno w standardowym imporcie danych (lokalny/dysk/Drive),
 * jak i w mechanizmach podglądu oraz diff.
 *
 * @zaleznosci
 * - utils.js — normalizacja i formatowanie wartości komórek (czas Excela).
 *
 * @wymaganiaSrodowiskowe
 * - Wymaga dostępu do modułu ESM SheetJS/XLSX.
 *
 * @publicznyInterfejs
 * - readWorkbook — odczyt skoroszytu z ArrayBuffer/Blob/File/string (CSV).
 * - getArrayBufferFromSource — normalizacja wejścia do ArrayBuffer.
 * - parseTableModelFromSource — source -> workbook -> matrix -> tableModel.
 * - buildTableModel — matrix -> tableModel.
 * - normalizeMatrix — wyrównanie macierzy do prostokąta.
 */

import { fuzzyNormalizeText, formatCellValue, parseTimeString } from './utils.js';
import { checkXlsxArchive } from './workbook-limits.js';
import * as XLSX from 'https://esm.sh/xlsx@0.18.5';

/**
 * Odczytuje skoroszyt z różnych źródeł danych.
 * CSV jest czytany jako string, natomiast XLS/XLSX jako ArrayBuffer.
 *
 * @param {ArrayBuffer|ArrayBufferView|Blob|File|string|{arrayBuffer:Function,text?:Function}} source
 * @param {string} fileName
 * @returns {Promise<any>} Workbook SheetJS
 */
export async function readWorkbook(source, fileName) {
    const lower = String(fileName || '').toLowerCase();
    if (lower.endsWith('.csv')) {
        const csvContent = typeof source === 'string'
            ? source
            : (source && typeof source.text === 'function' ? await source.text() : '');
        return XLSX.read(csvContent, { type: 'string' });
    }
    const buffer = await getArrayBufferFromSource(source);
    return XLSX.read(buffer);
}

/**
 * Reads an incoming Drive document. Bounds spreadsheet dimensions before
 * building a dense matrix or changing the cached document.
 */
export async function readDriveWorkbook(source, fileName, { signal, registrations = false } = {}) {
    const lower = String(fileName || '').toLowerCase();
    const buffer = await getArrayBufferFromSource(source);
    if (!buffer.byteLength) throw new Error('Pusty plik z Google Drive');
    const xlsx = lower.endsWith('.xlsx');
    const xls = lower.endsWith('.xls');
    const csv = lower.endsWith('.csv');
    if (!xlsx && !xls && !csv) {
        throw new Error('Nieobsługiwany format pliku z Google Drive');
    }

    const zip = buffer.byteLength >= 2 && new DataView(buffer).getUint16(0, true) === 0x4b50;
    signal?.throwIfAborted();
    if (xlsx || (xls && zip)) await checkXlsxArchive(buffer, signal);
    signal?.throwIfAborted();
    const workbook = await readWorkbook(csv ? new Blob([buffer]) : buffer, fileName);
    if (!workbook.SheetNames.length || workbook.SheetNames.length > 120) {
        throw new Error('Nieprawidłowa liczba arkuszy');
    }
    let cells = 0;
    for (const name of workbook.SheetNames) {
        signal?.throwIfAborted();
        const sheet = workbook.Sheets[name];
        if (registrations && sheet) limitRegistrationRange(sheet);
        const reference = sheet?.['!ref'];
        if (!reference) continue;
        const { s, e } = XLSX.utils.decode_range(reference);
        const rows = e.r - s.r + 1;
        const columns = e.c - s.c + 1;
        cells += rows * columns;
        if (!Number.isSafeInteger(cells) || rows < 1 || columns < 1 ||
            e.r >= 25000 || e.c >= 256 || cells > 1000000) {
            throw new Error(`Skoroszyt przekracza limit wierszy, kolumn lub komórek (arkusz „${name}”, zakres ${reference})`);
        }
    }
    return workbook;
}

// Monthly registrations use column A and the top rows for names and day numbers.
function limitRegistrationRange(sheet) {
    let lastRow = -1;
    let lastColumn = -1;
    for (const address in sheet) {
        if (address.startsWith('!') || !Object.hasOwn(sheet, address)) continue;
        const cell = sheet[address];
        if (!cell || cell.t === 'z' || isEmptyCell(cell.v)) continue;
        const { r, c } = XLSX.utils.decode_cell(address);
        lastRow = Math.max(lastRow, r);
        lastColumn = Math.max(lastColumn, c);
    }
    if (lastRow < 0) delete sheet['!ref'];
    else sheet['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: lastRow, c: lastColumn } });
}

/**
 * Konwertuje różne typy wejścia na ArrayBuffer.
 *
 * @param {any} source
 * @returns {Promise<ArrayBuffer>}
 */
export async function getArrayBufferFromSource(source) {
    if (source instanceof ArrayBuffer) return source;
    if (ArrayBuffer.isView(source)) return source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength);
    if (source && typeof source.arrayBuffer === 'function') return await source.arrayBuffer();
    throw new Error('Nieprawidłowe dane wejściowe do parsowania');
}

/**
 * Zwraca model tabeli bezpośrednio ze źródła danych.
 *
 * @param {any} source
 * @param {string} fileName
 * @returns {Promise<ReturnType<typeof buildTableModel>>}
 */
export async function parseTableModelFromSource(source, fileName) {
    const workbook = await readWorkbook(source, fileName);
    return buildRouteTableFromWorkbook(workbook);
}

export function buildRouteTableFromWorkbook(workbook) {
    const [firstSheet] = workbook.SheetNames;
    const first = buildTableModel(sheetToMatrix(workbook.Sheets[firstSheet]));
    if (workbook.SheetNames.length < 2) return first;
    const pages = visiblePages(workbook, first);
    const days = daySheets(pages);
    const table = days ? mergeDaySheets(days) : first;
    const read = new Set(days?.map(({ name }) => name) ?? [firstSheet]);
    const skippedSheets = pages.filter(({ name, table }) => !read.has(name) && hasRecognizedVisits(table)).map(({ name }) => name);
    return skippedSheets.length ? { ...table, skippedSheets } : table;
}

/** Nazwy zakładek, z których powstaje trasa: zakładki dni albo tylko pierwsza. */
export function routeSheetNames(workbook) {
    const [firstSheet] = workbook.SheetNames;
    if (workbook.SheetNames.length < 2) return [firstSheet];
    return daySheets(visiblePages(workbook))?.map(({ name }) => name) ?? [firstSheet];
}

const dayNames = [['Poniedziałek', /^(?:pn|pon|poniedzialek)$/], ['Wtorek', /^(?:wt|wto|wtorek)$/], ['Środa', /^(?:sr|sro|sroda)$/],
    ['Czwartek', /^(?:cz|czw|czwartek)$/], ['Piątek', /^(?:pt|pia|piatek)$/], ['Sobota', /^(?:sb|sob|sobota)$/], ['Niedziela', /^(?:nd|niedz|niedziela)$/]];
const sheetDay = name => dayNames.find(([, pattern]) => pattern.test(fuzzyNormalizeText(name).replace(/\.$/, '')))?.[0];

function visiblePages(workbook, first) {
    return workbook.SheetNames.flatMap((name, index) => workbook.Workbook?.Sheets?.[index]?.Hidden ? [] :
        [{ name, day: sheetDay(name), table: index === 0 && first || buildTableModel(sheetToMatrix(workbook.Sheets[name])) }]);
}

const isPlaceText = value => !isEmptyCell(value) && !/^[-–—]$/.test(String(value).trim());
const visitRow = ({ headerMap }) => ({ cells }) => ['ADRES', 'NAZWA_PLACOWKI'].some(field => headerMap[field] != null && isPlaceText(cells[headerMap[field]]));
const hasRecognizedVisits = table => table.headerMap?.GODZ != null && table.rows.some(visitRow(table));

/** Zakładki nazwane dniami tygodnia, każda z odbiorami. Null, gdy skoroszyt nie jest tak podzielony. */
function daySheets(pages) {
    const days = pages.filter(({ day, table }) => day && hasRecognizedVisits(table) && table.headerMap.DZIEN == null);
    if (days.length < 2 || new Set(days.map(({ day }) => day)).size !== days.length) return null;
    // A first sheet with its own visits and another name is the route. The day sheets are then something else.
    return pages[0].day || !hasRecognizedVisits(pages[0].table) ? days : null;
}

function mergeDaySheets(days) {
    const fields = Object.keys(DAY_TABLE_LABELS).filter(field => days.some(({ table }) => table.headerMap[field] != null));
    const headerMap = { DZIEN: 0, ...Object.fromEntries(fields.map((field, index) => [field, index + 1])) };
    const rows = days.flatMap(({ name, day, table }) => table.rows.filter(visitRow(table)).map(row => ({
        sourceRowIndex: row.sourceRowIndex ?? row.originalRowIndex, sheetName: name,
        cells: [day, ...fields.map(field => row.cells[table.headerMap[field]] ?? '')]
    }))).map((row, originalRowIndex) => ({ originalRowIndex, ...row }));
    return {
        headers: ['DZIEŃ', ...fields.map(field => DAY_TABLE_LABELS[field])], rows, headerMap,
        metaLines: days[0].table.metaLines,
        isCompleteStructure: headerMap.ADRES != null && headerMap.NAZWA_PLACOWKI != null
    };
}

export function buildImportRouteModel(workbook) {
    const table = buildRouteTableFromWorkbook(workbook);
    const columns = [table.headerMap?.ADRES, table.headerMap?.NAZWA_PLACOWKI].filter(Number.isInteger);
    if (table.rows.some(row => columns.some(column => {
        const value = String(row.cells[column] ?? '').trim();
        return value && !/^[-–—]$/.test(value);
    }))) return table;

    const rows = [];
    const sourceSheets = workbook.SheetNames.map((name, sheetIndex) => {
        const sheet = workbook.Sheets[name];
        const page = { name, rows: [], headers: [] };
        if (!sheet?.['!ref']) return page;
        const { s, e } = XLSX.utils.decode_range(sheet['!ref']);
        page.headers = Array.from({ length: e.c - s.c + 1 }, (_, index) => XLSX.utils.encode_col(s.c + index));
        const values = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, blankrows: true, defval: '' });
        for (const [index, cells] of values.entries()) {
            if (cells.every(isEmptyCell)) continue;
            const row = { originalRowIndex: rows.length, sourceRowIndex: s.r + index, sheetIndex, sheetName: name, cells };
            rows.push(row);
            page.rows.push(row);
        }
        return page;
    });
    if (!rows.length) throw new Error('Skoroszyt trasy nie zawiera danych');
    return { sourceSheets, headers: sourceSheets[0].headers, rows, isCompleteStructure: false };
}

export function sheetToMatrix(worksheet) {
    return worksheet ? XLSX.utils.sheet_to_json(worksheet, { header: 1, blankrows: true, defval: '' }) : [];
}

/**
 * Buduje model tabeli z surowej macierzy danych.
 *
 * @param {any[][]} matrix
 * @returns {{ headers: string[], rows: Array<{ originalRowIndex: number, cells: any[] }>, metaLines: string[], isCompleteStructure: boolean, headerMap?: Record<string, number> }}
 */
export function buildTableModel(matrix) {
    const rect = normalizeMatrix(matrix);
    const bounds = computeNonEmptyBounds(rect);
    if (!bounds) return { headers: [], rows: [], metaLines: [], isCompleteStructure: false };
    const cropped = rect.slice(bounds.minRow, bounds.maxRow + 1).map(row => row.slice(bounds.minCol, bounds.maxCol + 1));
    const headerRowRel = findHeaderRowIndex(cropped);
    const rawHeaders = cropped[headerRowRel].map(cellToHeaderText);
    const headerMap = mapRequiredHeaders(rawHeaders);
    const blocks = findDayBlocks(cropped[headerRowRel - 1], rawHeaders);
    if (!blocks) return { headers: [], rows: [], metaLines: [], isCompleteStructure: false };
    if (headerMap.GODZ == null || (headerMap.ADRES == null && headerMap.NAZWA_PLACOWKI == null)) {
        const inferred = inferVisits(cropped, bounds.minRow);
        if (inferred) return inferred;
    }
    if (blocks.length) return buildDayBlockTable(cropped, headerRowRel, bounds.minRow, blocks);
    const isCompleteStructure = [headerMap.GODZ, headerMap.ADRES, headerMap.NAZWA_PLACOWKI]
        .every((idx) => Number.isInteger(idx) && idx >= 0);
    const metaLines = extractMetaLines(cropped, headerRowRel);
    const dataRelRows = cropped.slice(headerRowRel + 1);
    const rawDataRows = processDataRows(dataRelRows, headerMap, bounds.minRow + headerRowRel + 1);
    return { headers: rawHeaders, rows: rawDataRows, metaLines, isCompleteStructure, headerMap };
}

const DAY_TABLE_LABELS = { NR_POL: 'NR PÓŁ', GODZ: 'GODZ', ADRES: 'ADRES', NAZWA_PLACOWKI: 'PLACÓWKA', UWAGI: 'UWAGI' };
const weekdays = new Set(['poniedzialek', 'wtorek', 'sroda', 'czwartek', 'piatek', 'sobota', 'niedziela']);

function dayLabels(row = []) {
    return row.flatMap((cell, index) => weekdays.has(fuzzyNormalizeText(cell))
        ? [{ day: String(cell).trim(), index }] : []);
}

function findDayBlocks(dayRow, headers) {
    const days = dayLabels(dayRow);
    const starts = [];
    const exactOnly = mapRequiredHeaders(headers, { exactOnly: true }).GODZ != null;
    let shelf;
    headers.forEach((value, index) => {
        const field = mapRequiredHeaders([value], { exactOnly });
        if (field.NR_POL != null) shelf = index;
        if (field.GODZ != null) {
            starts.push(shelf ?? index);
            shelf = undefined;
        }
    });
    if (starts.length < 2) return [];
    if (starts.length !== days.length) return null;
    const blocks = starts.map((index, i) => {
        const end = starts[i + 1] ?? headers.length;
        const columns = mapRequiredHeaders(headers.slice(index, end));
        const label = days[i];
        if (label.index < index || label.index >= end ||
            (columns.ADRES == null && columns.NAZWA_PLACOWKI == null)) return null;
        return { day: label.day, index, columns };
    });
    return blocks.every(Boolean) ? blocks : null;
}

function clock(value) {
    if (typeof value === 'number' && value >= 0 && value < 1)
        return value === 0 ? '00:00' : formatCellValue(value);
    return parseTimeString(value);
}

function inferVisits(matrix, offset) {
    const heading = matrix.findIndex(row => dayLabels(row).length >= 2);
    const days = heading < 0 ? [] : dayLabels(matrix[heading]);
    const width = matrix[0].length;
    const single = !days.length;
    const inline = !single && width === days.length;
    if (single && width !== 2) return null;
    if (!single && !inline && width !== days.length * 2) return null;
    const stride = inline ? 1 : 2;
    if (days.some(({ index }, i) => Math.floor(index / stride) !== i)) return null;
    const start = single ? matrix.findIndex(row => clock(row[0]) || /^[-–—]$/.test(String(row[0]).trim())) : heading + 1;
    if (start < 0 || (single && matrix.slice(0, start).some(row => countNonEmpty(row) > 1))) return null;

    const rows = [];
    for (let col = 0; col < width; col += stride) {
        let timed = 0;
        let previous;
        for (let r = start; r < matrix.length; r++) {
            const value = matrix[r][col];
            let token = String(value).trim();
            let description = String(matrix[r][col + 1] ?? '').trim();
            if (inline) {
                if (!token) continue;
                if (token.startsWith('•') && previous) {
                    previous.cells[2] += '\n' + token;
                    continue;
                }
                const match = token.match(/^(\d{1,2}[:.]\d{2}|[-–—])(?:\s*•\s*|\s+)([\s\S]+)$/);
                if (!match) return null;
                [, token, description] = match;
            }
            if (!token && !description) continue;
            const time = clock(inline ? token : value);
            if ((!time && !/^[-–—]$/.test(token)) || !description || /^[-–—]$/.test(description)) return null;
            if (time) timed++;
            const cells = single ? [] : [days[col / stride].day];
            cells.push(time || '-', description);
            previous = { originalRowIndex: rows.length, sourceRowIndex: offset + r, cells };
            rows.push(previous);
        }
        if (timed < 2) return null;
    }
    return {
        headers: single ? ['GODZ', 'PLACÓWKA'] : ['DZIEŃ', 'GODZ', 'PLACÓWKA'],
        headerMap: single ? { GODZ: 0, NAZWA_PLACOWKI: 1 } : { DZIEN: 0, GODZ: 1, NAZWA_PLACOWKI: 2 },
        rows, metaLines: extractMetaLines(matrix, single ? start : heading), isCompleteStructure: false
    };
}

function buildDayBlockTable(matrix, headerRow, sourceOffset, blocks) {
    const fields = Object.keys(DAY_TABLE_LABELS).filter(field => blocks.some(block => block.columns[field] != null));
    const headerMap = Object.fromEntries(fields.map((field, index) => [field, index + 1]));
    headerMap.DZIEN = 0;
    const rows = [];
    for (const { day, index, columns } of blocks) {
        for (let r = headerRow + 1; r < matrix.length; r++) {
            const row = matrix[r];
            const hasVisit = ['ADRES', 'NAZWA_PLACOWKI'].some(field => {
                const value = row[index + columns[field]];
                return !isEmptyCell(value) && !/^[-–—]$/.test(String(value).trim());
            });
            if (!hasVisit) continue;
            const cells = fields.map(field => columns[field] == null ? '' :
                formatCellContent(row[index + columns[field]], headerMap[field], headerMap));
            rows.push({ originalRowIndex: rows.length, sourceRowIndex: sourceOffset + r, cells: [day, ...cells] });
        }
    }
    return {
        headers: ['DZIEŃ', ...fields.map(field => DAY_TABLE_LABELS[field])],
        rows,
        headerMap,
        metaLines: extractMetaLines(matrix, headerRow - 1),
        isCompleteStructure: headerMap.ADRES != null && headerMap.NAZWA_PLACOWKI != null
    };
}

/**
 * Normalizuje macierz danych do prostokąta.
 *
 * @param {any[][]} matrix
 * @returns {any[][]}
 */
export function normalizeMatrix(matrix) {
    const safe = Array.isArray(matrix) ? matrix : [];
    const maxCols = safe.reduce((m, row) => Math.max(m, Array.isArray(row) ? row.length : 0), 0);
    return safe.map((row) => {
        const r = Array.isArray(row) ? row.slice() : [];
        while (r.length < maxCols) r.push('');
        return r;
    });
}

/**
 * Konwertuje wartość komórki na tekst nagłówka.
 *
 * @param {any} cell
 * @returns {string}
 */
function cellToHeaderText(cell) {
    if (cell === null || cell === undefined) return '';
    if (typeof cell === 'string') return cell.trim();
    return parseTimeString(String(cell)) || String(cell).trim();
}

/**
 * Mapuje wymagane nagłówki na ich indeksy w tabeli.
 *
 * @param {string[]} rawHeaders
 * @returns {Record<string, number>}
 */
function mapRequiredHeaders(rawHeaders, { exactOnly = false } = {}) {
    const requiredHeaders = {
        'NR_POL': ['NR PÓŁ.', 'NR. PÓŁ', 'NR PÓŁ', 'NR. POL', 'NR POL', 'NR PÓŁ', 'PÓŁKA', 'POLKA', 'NR'],
        'GODZ': ['GODZ', 'GODZINA', 'GODZ.'],
        'ADRES': ['ADRES', 'ULICA', 'LOKALIZACJA'],
        'NAZWA_PLACOWKI': ['NAZWA PLACÓWKI', 'PLACÓWKA', 'PLACOWKA', 'NAZWA'],
        'UWAGI': ['UWAGI']
    };
    const headerMap = {};
    Object.entries(requiredHeaders).forEach(([key, aliases]) => {
        const index = rawHeaders.findIndex(h => {
            const normH = fuzzyNormalizeText(h).toUpperCase();
            return aliases.some(alias => fuzzyNormalizeText(alias).toUpperCase() === normH);
        });
        if (index >= 0) headerMap[key] = index;
    });
    if (exactOnly) return headerMap;
    // A longer header, such as „Godzina odbioru”, only where no column has the plain one.
    const used = new Set(Object.values(headerMap));
    const names = rawHeaders.map(header => fuzzyNormalizeText(header).replace(/\s+/g, ' '));
    for (const [key, pattern] of Object.entries(LONGER_HEADERS)) {
        if (headerMap[key] != null) continue;
        const index = names.findIndex((name, at) => !used.has(at) && pattern.test(name));
        if (index < 0) continue;
        headerMap[key] = index;
        used.add(index);
    }
    return headerMap;
}

/** Nagłówki z dopiskiem. Dwukropek i cyfry oznaczają treść komórki, a „godziny otwarcia” to nie godzina odbioru. */
const LONGER_HEADERS = {
    NR_POL: /^(?:nr|numer)\.? pol(?:ki|ka)?\.?$/,
    GODZ: /^godz(?:\.|ina|iny)? ?\(?(?:odbioru|odbiorow|odb\.?|wizyty|przyjazdu|podjazdu)\)?$/,
    ADRES: /^(?:adres|ulica|lokalizacja) ?\(?(?:placowki|odbioru|punktu|wizyty|i (?:nr|numer)(?: domu| budynku)?)\)?$/,
    NAZWA_PLACOWKI: /^(?:(?:nazwa )?(?:placowka|placowki|punktu|punkt)|miejsce) ?\(?(?:odbioru|medyczna|medycznej)?\)?$/,
    UWAGI: /^uwagi [\p{L} ]+$/u
};

/**
 * Wyodrębnia linie metadanych znajdujące się nad nagłówkiem.
 *
 * @param {any[][]} cropped
 * @param {number} headerRowRel
 * @returns {string[]}
 */
function extractMetaLines(cropped, headerRowRel) {
    const metaLines = [];
    for (let r = 0; r < headerRowRel; r++) {
        const parts = cropped[r].filter(v => !isEmptyCell(v)).map(v => String(formatCellValue(v)).trim()).filter(v => v.length > 0);
        if (parts.length > 0) metaLines.push(parts.join(' | '));
    }
    return metaLines;
}

/**
 * Przetwarza wiersze danych.
 *
 * @param {any[][]} dataRelRows
 * @param {Record<string, number>} headerMap
 * @param {number} startRowIndex
 * @returns {Array<{ originalRowIndex: number, cells: any[] }>}
 */
function processDataRows(dataRelRows, headerMap, startRowIndex) {
    const rawDataRows = [];
    for (let r = 0; r < dataRelRows.length; r++) {
        const row = dataRelRows[r];
        if (row.every(isEmptyCell)) continue;
        const cleanedCells = row.map((cell, idx) => formatCellContent(cell, idx, headerMap));
        rawDataRows.push({ originalRowIndex: startRowIndex + r, cells: cleanedCells });
    }
    return rawDataRows;
}

/**
 * Formatuje zawartość komórki zgodnie z jej typem i znaczeniem kolumny.
 *
 * @param {any} cell
 * @param {number} idx
 * @param {Record<string, number>} headerMap
 * @returns {any}
 */
function formatCellContent(cell, idx, headerMap) {
    if (idx === headerMap['NR_POL']) {
        const val = parseInt(cell);
        return isNaN(val) ? '' : val;
    }
    const formatted = formatCellValue(cell);
    if (idx === headerMap.GODZ) {
        if (cell === 0) return '00:00';
        return hourFromNumber(formatted) || hoursWithoutMinutes(formatted) || formatted || '-';
    }
    return formatted;
}

/** Godziny bez minut: „8-10” to 08:00-10:00, „po 14” to po 14:00. Inny tekst, także „10-8”, daje pusty wynik. */
function hoursWithoutMinutes(text) {
    const hour = part => parseTimeString(/^\d{1,2}$/.test(part) ? part + ':00' : part);
    const [, from, to] = text.match(/^(\d{1,2}(?:[:.]\d{2})?)\s*[-–—]\s*(\d{1,2}(?:[:.]\d{2})?)$/) ?? [];
    if (from) return hour(from) && hour(to) && hour(from) < hour(to) ? hour(from) + '-' + hour(to) : '';
    const [, word, single] = text.match(/^(od|do|po|przed|ok\.?|około)\s*(\d{1,2})$/i) ?? [];
    return single && hour(single) ? word + ' ' + hour(single) : '';
}

/** Godzina zapisana jako liczba: „10,3” to 10:30, „7” to 07:00. Inny tekst daje pusty wynik. */
function hourFromNumber(text) {
    if (!/^\d{1,2}(?:[.,]\d{1,2})?$/.test(text)) return '';
    return parseTimeString(Number(text.replace(',', '.')).toFixed(2)) || '';
}

/**
 * Oblicza granice niepustych komórek w macierzy.
 *
 * @param {any[][]} matrix
 * @returns {{ minRow: number, maxRow: number, minCol: number, maxCol: number } | null}
 */
function computeNonEmptyBounds(matrix) {
    let minRow = Infinity, maxRow = -1, minCol = Infinity, maxCol = -1;
    for (let r = 0; r < matrix.length; r++) {
        const row = matrix[r];
        for (let c = 0; c < row.length; c++) {
            if (!isEmptyCell(row[c])) {
                if (r < minRow) minRow = r;
                if (r > maxRow) maxRow = r;
                if (c < minCol) minCol = c;
                if (c > maxCol) maxCol = c;
            }
        }
    }
    return maxRow === -1 ? null : { minRow, maxRow, minCol, maxCol };
}

/**
 * Znajduje indeks wiersza nagłówkowego.
 *
 * @param {any[][]} cropped
 * @returns {number}
 */
function findHeaderRowIndex(cropped) {
    const recognized = cropped.findIndex((row, index) => {
        if (index >= cropped.length - 1) return false;
        const columns = mapRequiredHeaders(row.map(cellToHeaderText));
        return columns.GODZ != null && (columns.ADRES != null || columns.NAZWA_PLACOWKI != null);
    });
    if (recognized >= 0) return recognized;
    const counts = cropped.map(countNonEmpty);
    for (let i = 0; i < cropped.length; i++) {
        if (counts[i] < 2) continue;
        if (counts.slice(i + 1).some(c => c >= 2)) return i;
    }
    return 0;
}

/**
 * Liczy niepuste komórki w wierszu.
 *
 * @param {any[]} row
 * @returns {number}
 */
function countNonEmpty(row) {
    if (!Array.isArray(row)) return 0;
    let n = 0;
    for (const cell of row) if (!isEmptyCell(cell)) n += 1;
    return n;
}

/**
 * Sprawdza, czy komórka jest pusta.
 *
 * @param {any} cell
 * @returns {boolean}
 */
function isEmptyCell(cell) {
    return cell === null || cell === undefined || (typeof cell === 'string' && cell.trim() === '');
}
