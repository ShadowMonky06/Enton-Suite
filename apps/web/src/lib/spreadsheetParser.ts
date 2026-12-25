/**
 * Parser nativo y ligero (0 dependencias externas) para archivos .xlsx (Excel / Google Sheets),
 * .csv (coma, punto y coma ';' de Excel en español, o tabulador) y texto pegado directo desde Excel.
 */

export interface ParsedSpreadsheet {
  headers: string[];
  rows: string[][];
  sourceLabel: string;
}

/**
 * Convierte cualquier valor monetario de Excel/CSV a centavos enteros:
 * Soporta "S/ 45.50", "45,50", "1,250.00", "$120", "35" etc.
 */
export function parseMoneyToCents(raw: string | undefined | null): number | null {
  if (raw == null) return null;
  let cleaned = String(raw)
    .replace(/s\/\.?/gi, '')
    .replace(/[$\s€£PENUSD]/gi, '')
    .trim();
  if (!cleaned) return null;

  // Detectar formato decimal con coma ("45,50") vs separador de miles ("1,250.50")
  if (cleaned.includes(',') && cleaned.includes('.')) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      // Ej. 1.250,50 -> 1250.50
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // Ej. 1,250.50 -> 1250.50
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (cleaned.includes(',')) {
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      cleaned = `${parts[0]}.${parts[1]}`;
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  }

  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

export function parseIntegerValue(
  raw: string | undefined | null,
  fallback = 0
): number {
  if (raw == null) return fallback;
  const cleaned = String(raw).replace(/[^\d-]/g, '').trim();
  if (!cleaned) return fallback;
  const n = Number.parseInt(cleaned, 10);
  return Number.isFinite(n) ? n : fallback;
}

function detectDelimiter(sampleLine: string): string {
  const tabs = (sampleLine.match(/\t/g) ?? []).length;
  const semis = (sampleLine.match(/;/g) ?? []).length;
  const commas = (sampleLine.match(/,/g) ?? []).length;
  if (tabs >= 2 && tabs >= commas && tabs >= semis) return '\t';
  if (semis > commas) return ';';
  return ',';
}

export function parseDelimitedText(
  text: string,
  sourceLabel = 'CSV / Portapapeles'
): ParsedSpreadsheet {
  const stripped = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const firstNonEmpty =
    stripped.split('\n').find((line) => line.trim().length > 0) ?? '';
  const delim = detectDelimiter(firstNonEmpty);

  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (inQuotes) {
      if (ch === '"') {
        if (stripped[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) {
        matrix.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c.length > 0)) {
      matrix.push(row);
    }
  }

  if (matrix.length === 0) {
    return { headers: [], rows: [], sourceLabel };
  }

  const headers = matrix[0].map((h, idx) => h || `Columna ${idx + 1}`);
  const rows = matrix.slice(1).map((r) => {
    const padded = [...r];
    while (padded.length < headers.length) padded.push('');
    return padded;
  });

  return { headers, rows, sourceLabel };
}

function colLettersToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Za-z]/g, '').toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

async function inflateRawBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error(
      'Tu navegador no soporta lectura directa de .xlsx. Guarda tu archivo como CSV (UTF-8) o pega las celdas desde Excel.'
    );
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const stream = new Blob([copy]).stream().pipeThrough(
    new DecompressionStream('deflate-raw')
  );
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

async function extractZipEntries(
  buffer: ArrayBuffer
): Promise<Map<string, Uint8Array>> {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder('utf-8');

  // Localizar End of Central Directory (PK\x05\x06)
  let eocdOffset = -1;
  for (
    let i = bytes.length - 22;
    i >= Math.max(0, bytes.length - 65558);
    i--
  ) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Archivo .xlsx inválido o dañado.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const entries = new Map<string, Uint8Array>();

  let pos = cdOffset;
  for (let n = 0; n < totalEntries; n++) {
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) {
      break;
    }
    const compression = view.getUint16(pos + 10, true);
    const compSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    // Solo descomprimir los archivos XML que necesitamos del workbook
    if (
      name === 'xl/sharedStrings.xml' ||
      (name.startsWith('xl/worksheets/sheet') && name.endsWith('.xml'))
    ) {
      const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
      const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
      const slice = bytes.subarray(dataStart, dataStart + compSize);
      if (compression === 0) {
        entries.set(name, slice);
      } else if (compression === 8) {
        entries.set(name, await inflateRawBytes(slice));
      }
    }
  }

  return entries;
}

export async function parseXlsxFile(file: File): Promise<ParsedSpreadsheet> {
  const buffer = await file.arrayBuffer();
  const entries = await extractZipEntries(buffer);
  const decoder = new TextDecoder('utf-8');
  const parser = new DOMParser();

  // 1. Tabla de cadenas compartidas (sharedStrings.xml)
  const sharedStrings: string[] = [];
  const ssBytes = entries.get('xl/sharedStrings.xml');
  if (ssBytes) {
    const ssDoc = parser.parseFromString(decoder.decode(ssBytes), 'application/xml');
    const siNodes = Array.from(ssDoc.getElementsByTagName('si'));
    for (const si of siNodes) {
      const tNodes = Array.from(si.getElementsByTagName('t'));
      sharedStrings.push(tNodes.map((t) => t.textContent ?? '').join(''));
    }
  }

  // 2. Primera hoja de cálculo
  const sheetKey =
    entries.has('xl/worksheets/sheet1.xml')
      ? 'xl/worksheets/sheet1.xml'
      : Array.from(entries.keys()).find((k) =>
          k.startsWith('xl/worksheets/sheet')
        );
  if (!sheetKey) {
    throw new Error('No se encontró ninguna hoja de datos dentro del archivo .xlsx.');
  }

  const sheetDoc = parser.parseFromString(
    decoder.decode(entries.get(sheetKey)!),
    'application/xml'
  );
  const rowNodes = Array.from(sheetDoc.getElementsByTagName('row'));
  const matrix: string[][] = [];
  let maxCols = 0;

  for (const rNode of rowNodes) {
    const cells = Array.from(rNode.getElementsByTagName('c'));
    const rowArr: string[] = [];
    for (const cNode of cells) {
      const ref = cNode.getAttribute('r') || '';
      const colIdx = ref ? colLettersToIndex(ref) : rowArr.length;
      const type = cNode.getAttribute('t');
      let value = '';

      if (type === 'inlineStr') {
        const tNodes = Array.from(cNode.getElementsByTagName('t'));
        value = tNodes.map((t) => t.textContent ?? '').join('');
      } else {
        const vNode = cNode.getElementsByTagName('v')[0];
        const rawVal = vNode?.textContent ?? '';
        if (type === 's') {
          const sIdx = Number.parseInt(rawVal, 10);
          value = Number.isFinite(sIdx) ? sharedStrings[sIdx] ?? '' : '';
        } else {
          value = rawVal;
        }
      }

      rowArr[colIdx] = value.trim();
      if (colIdx + 1 > maxCols) maxCols = colIdx + 1;
    }

    if (rowArr.some((v) => v && v.length > 0)) {
      matrix.push(rowArr);
    }
  }

  if (matrix.length === 0) {
    return { headers: [], rows: [], sourceLabel: file.name };
  }

  const headers: string[] = [];
  for (let c = 0; c < maxCols; c++) {
    headers.push(matrix[0][c]?.trim() || `Columna ${c + 1}`);
  }

  const rows = matrix.slice(1).map((r) => {
    const out: string[] = [];
    for (let c = 0; c < maxCols; c++) {
      out.push((r[c] ?? '').trim());
    }
    return out;
  });

  return { headers, rows, sourceLabel: file.name };
}

export async function parseSpreadsheetFile(
  file: File
): Promise<ParsedSpreadsheet> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.xlsx')) {
    return parseXlsxFile(file);
  }
  const text = await file.text();
  return parseDelimitedText(text, file.name);
}

/**
 * Descarga plantilla CSV (UTF-8 BOM compatible con Excel en español) lista para llenar.
 */
export function downloadProductsTemplateCsv(currency = 'PEN') {
  const headers = [
    'Producto',
    'Categoria',
    'SKU',
    'Color',
    'Talla',
    `Precio Venta (${currency})`,
    `Costo Unitario (${currency})`,
    `Empaque (${currency})`,
    'Stock',
    'Stock Minimo',
  ];
  const sampleRows = [
    ['Track Pant Oversize', 'Pantalones', 'TP-NEG-S', 'Negro', 'S', '49.00', '21.00', '1.50', '15', '5'],
    ['Track Pant Oversize', 'Pantalones', 'TP-NEG-M', 'Negro', 'M', '49.00', '21.00', '1.50', '20', '5'],
    ['Track Pant Oversize', 'Pantalones', 'TP-GRI-L', 'Gris', 'L', '49.00', '22.00', '1.50', '12', '5'],
    ['Polo Boxy Heavy', 'Polos', 'PB-BLA-M', 'Blanco', 'M', '39.00', '16.50', '1.00', '25', '6'],
  ];
  const csv = [
    headers.join(','),
    ...sampleRows.map((r) => r.join(',')),
  ].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'plantilla-productos-variantes-enton.csv';
  a.click();
  URL.revokeObjectURL(url);
}
