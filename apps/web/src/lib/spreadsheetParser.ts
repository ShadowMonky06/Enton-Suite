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

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function indexToColLetters(index: number): string {
  let col = index + 1;
  let letters = '';
  while (col > 0) {
    const rem = (col - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    col = Math.floor((col - 1) / 26);
  }
  return letters;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Empaqueta archivos en un archivo ZIP estándar (método Store, UTF-8) sin dependencias externas.
 */
function buildZipArchive(
  files: Array<{ name: string; content: string }>
): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const dataBytes = encoder.encode(file.content);
    const checksum = crc32(dataBytes);

    // Local file header (30 bytes + filename)
    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 flag
    lv.setUint16(8, 0, true); // compression: store
    lv.setUint16(10, 0, true); // mod time
    lv.setUint16(12, 0x5421, true); // mod date
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    // Central directory header (46 bytes + filename)
    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true); // signature
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // compression: store
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    localParts.push(lh, dataBytes);
    centralParts.push(cd);
    offset += lh.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let cursor = 0;
  for (const part of localParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  out.set(eocd, cursor);
  return out;
}

/**
 * Construye un libro Excel (.xlsx OOXML nativo) con celdas separadas, encabezados estilizados,
 * columnas con ancho legible y valores numéricos reales (100% compatible con Excel Windows/Mac,
 * Google Sheets, LibreOffice y nuestro propio parseXlsxFile).
 */
export function buildXlsxWorkbookBytes(params: {
  sheetName: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  colWidths?: number[];
  decimalCols?: number[];
}): Uint8Array {
  const sharedStrings: string[] = [];
  const sharedIndex = new Map<string, number>();
  const getSharedIdx = (str: string): number => {
    const existing = sharedIndex.get(str);
    if (existing !== undefined) return existing;
    const idx = sharedStrings.length;
    sharedStrings.push(str);
    sharedIndex.set(str, idx);
    return idx;
  };

  const decimalColSet = new Set(params.decimalCols ?? []);
  const allRowsXml: string[] = [];

  // Fila 1: encabezados con estilo negrita + fondo índigo suave (s="1")
  const headerCells = params.headers
    .map((h, cIdx) => {
      const ref = `${indexToColLetters(cIdx)}1`;
      const sIdx = getSharedIdx(h);
      return `<c r="${ref}" t="s" s="1"><v>${sIdx}</v></c>`;
    })
    .join('');
  allRowsXml.push(`<row r="1" ht="22" customHeight="1">${headerCells}</row>`);

  // Filas de datos
  params.rows.forEach((row, rOffset) => {
    const rowNum = rOffset + 2;
    const cellsXml = row
      .map((val, cIdx) => {
        const ref = `${indexToColLetters(cIdx)}${rowNum}`;
        if (typeof val === 'number' && Number.isFinite(val)) {
          const styleAttr = decimalColSet.has(cIdx) ? ' s="2"' : '';
          return `<c r="${ref}"${styleAttr}><v>${val}</v></c>`;
        }
        const sIdx = getSharedIdx(String(val ?? ''));
        return `<c r="${ref}" t="s"><v>${sIdx}</v></c>`;
      })
      .join('');
    allRowsXml.push(`<row r="${rowNum}">${cellsXml}</row>`);
  });

  const colsXml = params.headers
    .map((_, idx) => {
      const w = params.colWidths?.[idx] ?? 16;
      return `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`;
    })
    .join('');

  const lastCol = indexToColLetters(Math.max(0, params.headers.length - 1));
  const lastRow = params.rows.length + 1;

  const sheetXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<dimension ref="A1:${lastCol}${lastRow}"/>` +
    `<sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${allRowsXml.join('')}</sheetData>` +
    `</worksheet>`;

  const sharedStringsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">` +
    sharedStrings
      .map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`)
      .join('') +
    `</sst>`;

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="2">` +
    `<font><sz val="11"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="11"/><color rgb="FF1E1B4B"/><name val="Calibri"/></font>` +
    `</fonts>` +
    `<fills count="3">` +
    `<fill><patternFill patternType="none"/></fill>` +
    `<fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFE0E7FF"/><bgColor indexed="64"/></patternFill></fill>` +
    `</fills>` +
    `<borders count="2">` +
    `<border><left/><right/><top/><bottom/><diagonal/></border>` +
    `<border><left/><right/><top/><bottom style="thin"><color rgb="FF6366F1"/></bottom><diagonal/></border>` +
    `</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="3">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>` +
    `<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
    `</cellXfs>` +
    `</styleSheet>`;

  const safeSheetName = escapeXml(
    params.sheetName.replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Catalogo'
  );

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets><sheet name="${safeSheetName}" sheetId="1" r:id="rId1"/></sheets>` +
    `</workbook>`;

  const workbookRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>` +
    `</Relationships>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>` +
    `</Types>`;

  return buildZipArchive([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: rootRelsXml },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
    { name: 'xl/styles.xml', content: stylesXml },
    { name: 'xl/sharedStrings.xml', content: sharedStringsXml },
    { name: 'xl/worksheets/sheet1.xml', content: sheetXml },
  ]);
}

/**
 * Helper genérico para descargar un libro Excel nativo (.xlsx) con encabezados estilizados,
 * fila 1 congelada y columnas numéricas con formato decimal.
 */
export function downloadXlsxWorkbook(
  filename: string,
  params: {
    sheetName: string;
    headers: string[];
    rows: Array<Array<string | number>>;
    colWidths?: number[];
    decimalCols?: number[];
  }
) {
  const bytes = buildXlsxWorkbookBytes(params);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Descarga plantilla Excel nativa (.xlsx) con cada columna en su propia celda,
 * fila de títulos congelada y formato numérico listo para llenar y volver a subir.
 */
export function downloadProductsTemplateXlsx(currency = 'PEN') {
  downloadXlsxWorkbook('plantilla-productos-variantes-enton.xlsx', {
    sheetName: 'Productos y Variantes',
    headers: [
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
    ],
    rows: [
      ['Track Pant Oversize', 'Pantalones', 'TP-NEG-S', 'Negro', 'S', 49, 21, 1.5, 15, 5],
      ['Track Pant Oversize', 'Pantalones', 'TP-NEG-M', 'Negro', 'M', 49, 21, 1.5, 20, 5],
      ['Track Pant Oversize', 'Pantalones', 'TP-GRI-L', 'Gris', 'L', 49, 22, 1.5, 12, 5],
      ['Polo Boxy Heavy', 'Polos', 'PB-BLA-M', 'Blanco', 'M', 39, 16.5, 1, 25, 6],
    ],
    colWidths: [24, 15, 14, 13, 10, 18, 19, 15, 10, 14],
    decimalCols: [5, 6, 7],
  });
}
