import * as XLSX from 'https://esm.sh/xlsx@0.18.5';
import { readDriveWorkbook } from './excel-processor.js';
import { fuzzyNormalizeText } from './utils.js';

const DIFF_HEADER_ALIASES = {
    NR_POL: [
        'NR. PÓŁ',
        'NR PÓŁ',
        'NR. POL',
        'NR POL',
        'NR.PÓŁ',
        'NR.POL',
        'NUMER PÓŁKI',
        'NUMER POLKI',
        'NUMER PÓŁ',
        'NUMER POL',
        'PÓŁKA',
        'POLKA'
    ],
    GODZ: [
        'GODZ',
        'GODZ.',
        'GODZINA',
        'GODZINY',
        'CZAS'
    ],
    ADRES: [
        'ADRES',
        'ULICA',
        'LOKALIZACJA'
    ],
    NAZWA_PLACOWKI: [
        'NAZWA PLACÓWKI',
        'NAZWA PLACOWKI',
        'PLACÓWKA',
        'PLACOWKA',
        'NAZWA',
        'NAZWA PUNKTU',
        'PUNKT',
        'ODBIORCA'
    ],
    UWAGI: [
        'UWAGI',
        'UWAGA',
        'INFO',
        'INFORMACJE',
        'KOMENTARZ',
        'OPIS'
    ]
};

const DIFF_HEADER_LABELS = {
    NR_POL: 'NR PÓŁ',
    GODZ: 'GODZINA',
    ADRES: 'ADRES',
    NAZWA_PLACOWKI: 'NAZWA PLACÓWKI',
    UWAGI: 'UWAGI'
};

// Keep physical row numbers on both sides. Equal rows consume one occurrence,
// so repeated stops and returns to a laboratory are never deduplicated.
function* rowPairs(before, after, align) {
    if (!align) {
        for (let i = 0; i < Math.max(before.length, after.length); i++) yield [i, i];
        return;
    }
    function entries(matrix) {
        return matrix.map((row, index) => {
            const values = row.map(value => value.trim());
            while (values.length && !values.at(-1)) values.pop();
            return { index, values, key: JSON.stringify(values) };
        }).filter(item => item.values.length);
    }
    const a = entries(before);
    const b = entries(after);
    let start = 0;
    while (start < a.length && start < b.length && a[start].key === b[start].key) start++;
    let endA = a.length, endB = b.length;
    while (endA > start && endB > start && a[endA - 1].key === b[endB - 1].key) {
        endA--;
        endB--;
    }
    // Trim first, so even a deletion in a very long sheet has a tiny edit window.
    const n = endA - start, m = endB - start;
    if (n * m > 2000000) throw new Error('Zbyt duży zakres zmian do porównania tras.');
    const width = m + 1;
    const cost = new Uint32Array((n + 1) * width);
    const step = new Uint8Array(cost.length);
    for (let i = n; i >= 0; i--) {
        for (let j = m; j >= 0; j--) {
            const k = i * width + j;
            if (i === n) { cost[k] = (m - j) * 3; step[k] = 2; continue; }
            if (j === m) { cost[k] = (n - i) * 3; step[k] = 1; continue; }
            const left = a[start + i], right = b[start + j];
            const same = left.key === right.key;
            const related = !same && left.values.some((v, col) => v && v === right.values[col]);
            const pair = cost[k + width + 1] + (same ? 0 : related ? 2 : 4);
            const remove = cost[k + width] + 3;
            const insert = cost[k + 1] + 3;
            cost[k] = Math.min(pair, remove, insert);
            step[k] = cost[k] === pair ? 0 : cost[k] === remove ? 1 : 2;
        }
    }
    let i = 0, j = 0;
    while (i < n || j < m) {
        const action = step[i * width + j];
        yield [action === 2 ? null : a[start + i++].index,
            action === 1 ? null : b[start + j++].index];
    }
}

/**
 * Buduje prosty diff XLSX dla pierwszego arkusza, dopasowując punkty tras lub porównując po indeksach
 * wiersza i kolumny. Moduł celowo nie obsługuje wielu arkuszy, stylów ani formuł.
 *
 * @param {{
 *   fileName?: string,
 *   alignRoutes?: boolean,
 *   oldFileName?: string,
 *   signal?: AbortSignal,
 *   oldSource: Blob|ArrayBuffer|ArrayBufferView|{ arrayBuffer: Function },
 *   newSource: Blob|ArrayBuffer|ArrayBufferView|{ arrayBuffer: Function }
 * }} input
 * @returns {Promise<{
 *   fileName: string,
 *   hasChanges: boolean,
 *   message: string,
 *   summary: {
 *     cellsAdded: number,
 *     cellsRemoved: number,
 *     cellsModified: number
 *   },
 *   changes: Array<{
 *     address: string,
 *     rowIndex: number,
 *     colIndex: number,
 *     type: 'added'|'removed'|'modified',
 *     oldValue: string,
 *     newValue: string
 *   }>
 * }>}
 */
export async function buildSimpleXlsxDiff(input) {
    const fileName = String(input?.fileName || '').trim();
    const oldMatrix = await readFirstSheetMatrix(input?.oldSource, input?.oldFileName || fileName, input?.signal);
    const newMatrix = await readFirstSheetMatrix(input?.newSource, fileName, input?.signal);
    const oldColumnHeaders = detectDiffColumnHeaders(oldMatrix);
    const newColumnHeaders = detectDiffColumnHeaders(newMatrix);
    const summary = {
        cellsAdded: 0,
        cellsRemoved: 0,
        cellsModified: 0
    };
    const changes = [];

    for (const [oldIndex, newIndex] of rowPairs(oldMatrix, newMatrix, input.alignRoutes)) {
        const rowIndex = newIndex ?? oldIndex;
        const oldRow = oldMatrix[oldIndex] || [];
        const newRow = newMatrix[newIndex] || [];
        const rowChange = newIndex === null ? 'removed' : oldIndex === null ? 'added' : null;
        const maxCols = Math.max(oldRow.length, newRow.length);

        for (let colIndex = 0; colIndex < maxCols; colIndex += 1) {
            const oldValue = normalizeCellValue(oldRow[colIndex]);
            const newValue = normalizeCellValue(newRow[colIndex]);

            if (oldValue === '' && newValue === '') continue;
            if (oldValue === newValue) continue;

            let type = 'modified';
            if (oldValue === '' && newValue !== '') type = 'added';
            else if (oldValue !== '' && newValue === '') type = 'removed';

            if (type === 'added') summary.cellsAdded += 1;
            else if (type === 'removed') summary.cellsRemoved += 1;
            else summary.cellsModified += 1;

            changes.push({
                address: XLSX.utils.encode_cell({ r: rowIndex, c: colIndex }),
                rowIndex,
                rowChange,
                colIndex,
                columnHeader: String(newColumnHeaders[colIndex] || oldColumnHeaders[colIndex] || ''),
                type,
                oldValue,
                newValue
            });
        }
    }

    const hasChanges = changes.length > 0;
    return {
        fileName,
        hasChanges,
        message: hasChanges
            ? ''
            : 'Timestamp pliku zmienił się na Google Drive, ale nie wykryto zmian w zawartości arkusza.',
        summary,
        changes
    };
}

/**
 * Odczytuje pierwszy arkusz i normalizuje go do postaci macierzy 2D.
 *
 * @param {unknown} source
 * @param {string} fileName
 * @returns {Promise<string[][]>}
 */
async function readFirstSheetMatrix(source, fileName, signal) {
    const workbook = await readDriveWorkbook(source, fileName, { signal });
    const firstSheetName = Array.isArray(workbook?.SheetNames) ? workbook.SheetNames[0] : '';
    if (!firstSheetName) {
        throw new Error(`Plik "${fileName || 'bez nazwy'}" nie zawiera arkusza do porównania.`);
    }
    const sheet = workbook?.Sheets?.[firstSheetName];
    if (!sheet) {
        throw new Error(`Nie udało się odczytać pierwszego arkusza pliku "${fileName || 'bez nazwy'}".`);
    }
    const matrix = XLSX.utils.sheet_to_json(sheet, {
        header: 1,
        blankrows: true,
        defval: ''
    });
    return normalizeMatrix(matrix);
}

/**
 * Normalizuje wartości komórek do porównywalnej postaci tekstowej.
 *
 * @param {unknown} value
 * @returns {string}
 */
function normalizeCellValue(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return value;
    return String(value);
}

/**
 * Zapewnia prostokątną macierz, aby możliwe było porównanie po indeksach.
 *
 * @param {unknown[][]} matrix
 * @returns {string[][]}
 */
function normalizeMatrix(matrix) {
    const safeMatrix = Array.isArray(matrix) ? matrix : [];
    const maxCols = safeMatrix.reduce((acc, row) => Math.max(acc, Array.isArray(row) ? row.length : 0), 0);
    return safeMatrix.map((row) => {
        const normalizedRow = Array.isArray(row) ? row.map(normalizeCellValue) : [];
        while (normalizedRow.length < maxCols) normalizedRow.push('');
        return normalizedRow;
    });
}

/**
 * Wykrywa nagłówki kolumn na potrzeby widoku diff.
 * Zwraca tylko te etykiety, które odpowiadają znanym kolumnom tras,
 * a komórkę z nazwą trasy w pierwszej kolumnie celowo ignoruje.
 *
 * @param {string[][]} matrix
 * @returns {string[]}
 */
function detectDiffColumnHeaders(matrix) {
    const safeMatrix = Array.isArray(matrix) ? matrix : [];
    let bestRow = [];
    let bestScore = -1;

    for (let rowIndex = 0; rowIndex < safeMatrix.length; rowIndex += 1) {
        const row = Array.isArray(safeMatrix[rowIndex]) ? safeMatrix[rowIndex] : [];
        const nonEmptyCount = row.reduce((count, cell) => count + (normalizeCellValue(cell) ? 1 : 0), 0);
        if (nonEmptyCount < 2) continue;

        const headers = row.map((cell, colIndex) => normalizeHeaderCell(cell, colIndex));
        const score = headers.reduce((count, cell) => count + (cell ? 1 : 0), 0);
        if (score > bestScore) {
            bestRow = headers;
            bestScore = score;
        }
    }

    return bestScore > 0 ? bestRow : [];
}

/**
 * Normalizuje potencjalny nagłówek do etykiety używanej w diffie.
 *
 * @param {unknown} cell
 * @param {number} colIndex
 * @returns {string}
 */
function normalizeHeaderCell(cell, colIndex) {
    const raw = normalizeCellValue(cell);
    if (!raw) return '';

    const normalized = normalizeDiffHeaderToken(raw);
    const matchedKey = Object.entries(DIFF_HEADER_ALIASES)
        .find(([, aliases]) => aliases.some((alias) => normalizeDiffHeaderToken(alias) === normalized))
        ?. [0] || '';

    if (matchedKey) return DIFF_HEADER_LABELS[matchedKey] || raw;
    if (colIndex === 0) return '';
    return '';
}

/**
 * Normalizuje tekst nagłówka do porównania niezależnego od kropek,
 * spacji, polskich znaków i prostych separatorów.
 *
 * @param {unknown} value
 * @returns {string}
 */
function normalizeDiffHeaderToken(value) {
    return fuzzyNormalizeText(value)
        .replace(/[^a-z0-9]+/g, '')
        .trim()
        .toUpperCase();
}
