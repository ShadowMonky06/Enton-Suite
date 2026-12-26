/**
 * Generador QR ISO/IEC 18004 puro en TypeScript (cero dependencias externas).
 * - Modo Byte UTF-8, Corrección de Errores Nivel M (15% recuperación), Versiones 1..10 (hasta 213 bytes).
 * - Genera matriz booleana y SVG vectorial nítido (ideal para impresoras térmicas 203 DPI y A4).
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecLen: number): Uint8Array {
  let poly: number[] = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return Uint8Array.from(poly);
}

export function rsComputeRemainder(
  data: Uint8Array,
  ecLen: number
): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

interface QrVersionSpec {
  version: number;
  totalDataBytes: number;
  ecBytesPerBlock: number;
  blocks: Array<{ count: number; dataBytes: number }>;
  alignment: number[];
}

// ISO/IEC 18004 Table 9 + Annex E — Nivel M (Versiones 1..10)
const VERSION_SPECS_M: QrVersionSpec[] = [
  {
    version: 1,
    totalDataBytes: 16,
    ecBytesPerBlock: 10,
    blocks: [{ count: 1, dataBytes: 16 }],
    alignment: [],
  },
  {
    version: 2,
    totalDataBytes: 28,
    ecBytesPerBlock: 16,
    blocks: [{ count: 1, dataBytes: 28 }],
    alignment: [6, 18],
  },
  {
    version: 3,
    totalDataBytes: 44,
    ecBytesPerBlock: 26,
    blocks: [{ count: 1, dataBytes: 44 }],
    alignment: [6, 22],
  },
  {
    version: 4,
    totalDataBytes: 64,
    ecBytesPerBlock: 18,
    blocks: [{ count: 2, dataBytes: 32 }],
    alignment: [6, 26],
  },
  {
    version: 5,
    totalDataBytes: 86,
    ecBytesPerBlock: 24,
    blocks: [{ count: 2, dataBytes: 43 }],
    alignment: [6, 30],
  },
  {
    version: 6,
    totalDataBytes: 108,
    ecBytesPerBlock: 16,
    blocks: [{ count: 4, dataBytes: 27 }],
    alignment: [6, 34],
  },
  {
    version: 7,
    totalDataBytes: 124,
    ecBytesPerBlock: 18,
    blocks: [{ count: 4, dataBytes: 31 }],
    alignment: [6, 22, 38],
  },
  {
    version: 8,
    totalDataBytes: 154,
    ecBytesPerBlock: 22,
    blocks: [
      { count: 2, dataBytes: 38 },
      { count: 2, dataBytes: 39 },
    ],
    alignment: [6, 24, 42],
  },
  {
    version: 9,
    totalDataBytes: 182,
    ecBytesPerBlock: 22,
    blocks: [
      { count: 3, dataBytes: 36 },
      { count: 2, dataBytes: 37 },
    ],
    alignment: [6, 26, 46],
  },
  {
    version: 10,
    totalDataBytes: 216,
    ecBytesPerBlock: 26,
    blocks: [
      { count: 4, dataBytes: 43 },
      { count: 1, dataBytes: 44 },
    ],
    alignment: [6, 28, 50],
  },
];

function computeFormatBitsM(mask: number): number {
  // EC Level M = 0b00, mask = 0..7
  const data = (0b00 << 3) | (mask & 0x7);
  let rem = data << 10;
  for (let i = 4; i >= 0; i--) {
    if (rem & (1 << (i + 10))) {
      rem ^= 0x537 << i;
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  for (let i = 5; i >= 0; i--) {
    if (rem & (1 << (i + 12))) {
      rem ^= 0x1f25 << i;
    }
  }
  return (version << 12) | rem;
}

function maskCondition(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function applyFormatAndVersion(
  matrix: boolean[][],
  version: number,
  mask: number
): void {
  const size = matrix.length;
  const fmt = computeFormatBitsM(mask);

  const bit = (i: number) => ((fmt >>> i) & 1) === 1;

  // Copia 1 (alrededor del finder superior izquierdo, ISO 18004 Fig. 25)
  const copy1Coords: Array<[number, number]> = [
    [0, 8],
    [1, 8],
    [2, 8],
    [3, 8],
    [4, 8],
    [5, 8],
    [7, 8],
    [8, 8],
    [8, 7],
    [8, 5],
    [8, 4],
    [8, 3],
    [8, 2],
    [8, 1],
    [8, 0],
  ];
  for (let i = 0; i < 15; i++) {
    const [r, c] = copy1Coords[i];
    matrix[r][c] = bit(i);
  }

  // Copia 2 (dividida entre finder inferior izquierdo y superior derecho)
  for (let i = 0; i <= 7; i++) {
    matrix[8][size - 1 - i] = bit(i);
  }
  for (let i = 8; i <= 14; i++) {
    matrix[size - 15 + i][8] = bit(i);
  }

  // Información de versión para V7..V10 (ISO 18004 Fig. 26)
  if (version >= 7) {
    const vBits = computeVersionBits(version);
    for (let k = 0; k < 18; k++) {
      const dark = ((vBits >>> k) & 1) === 1;
      const a = Math.floor(k / 3);
      const b = size - 11 + (k % 3);
      matrix[b][a] = dark;
      matrix[a][b] = dark;
    }
  }
}

function evaluatePenalty(matrix: boolean[][]): number {
  const n = matrix.length;
  let penalty = 0;

  // Regla 1: corridas horizontales y verticales de >= 5 módulos iguales
  for (let r = 0; r < n; r++) {
    let runColor = matrix[r][0];
    let runLen = 1;
    for (let c = 1; c < n; c++) {
      if (matrix[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = matrix[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < n; c++) {
    let runColor = matrix[0][c];
    let runLen = 1;
    for (let r = 1; r < n; r++) {
      if (matrix[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = matrix[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // Regla 2: bloques 2×2 del mismo color
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = matrix[r][c];
      if (
        matrix[r][c + 1] === v &&
        matrix[r + 1][c] === v &&
        matrix[r + 1][c + 1] === v
      ) {
        penalty += 3;
      }
    }
  }

  // Regla 4: balance de módulos oscuros
  let darkCount = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) darkCount++;
    }
  }
  const ratio = (darkCount * 100) / (n * n);
  const diff = Math.floor(Math.abs(ratio - 50) / 5);
  penalty += diff * 10;

  return penalty;
}

/**
 * Genera la matriz booleana (true = módulo oscuro) del código QR para `text`.
 */
export function generateQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);

  const spec = VERSION_SPECS_M.find((v) => {
    const countBits = v.version <= 9 ? 8 : 16;
    const totalBitsNeeded = 4 + countBits + bytes.length * 8;
    return Math.ceil(totalBitsNeeded / 8) <= v.totalDataBytes;
  });

  if (!spec) {
    throw new Error('Texto demasiado largo para código QR (máximo 213 bytes).');
  }

  // 1. Empaquetar bits en modo Byte (0100) + longitud + datos + terminador + padding
  const bitBuf: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bitBuf.push((val >>> i) & 1);
    }
  };

  pushBits(0b0100, 4);
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  const maxDataBits = spec.totalDataBytes * 8;
  const termLen = Math.min(4, maxDataBits - bitBuf.length);
  pushBits(0, termLen);
  while (bitBuf.length % 8 !== 0) {
    bitBuf.push(0);
  }

  const dataBytes = new Uint8Array(spec.totalDataBytes);
  let byteIdx = 0;
  for (let i = 0; i < bitBuf.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) {
      b = (b << 1) | bitBuf[i + j];
    }
    dataBytes[byteIdx++] = b;
  }
  let padToggle = 0;
  while (byteIdx < spec.totalDataBytes) {
    dataBytes[byteIdx++] = padToggle === 0 ? 0xec : 0x11;
    padToggle ^= 1;
  }

  // 2. Dividir en bloques RS e intercalar datos + ECC
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (const grp of spec.blocks) {
    for (let k = 0; k < grp.count; k++) {
      const slice = dataBytes.subarray(offset, offset + grp.dataBytes);
      offset += grp.dataBytes;
      dataBlocks.push(slice);
      ecBlocks.push(rsComputeRemainder(slice, spec.ecBytesPerBlock));
    }
  }

  const maxBlockDataLen = Math.max(...dataBlocks.map((b) => b.length));
  const finalCodewords: number[] = [];
  for (let i = 0; i < maxBlockDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) finalCodewords.push(blk[i]);
    }
  }
  for (let i = 0; i < spec.ecBytesPerBlock; i++) {
    for (const ec of ecBlocks) {
      finalCodewords.push(ec[i]);
    }
  }

  // 3. Construir matriz base y patrones funcionales reservados
  const size = spec.version * 4 + 17;
  const baseMatrix: boolean[][] = Array.from({ length: size }, () =>
    new Array<boolean>(size).fill(false)
  );
  const reserved: boolean[][] = Array.from({ length: size }, () =>
    new Array<boolean>(size).fill(false)
  );

  const setFn = (r: number, c: number, dark: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      baseMatrix[r][c] = dark;
      reserved[r][c] = true;
    }
  };

  // Finders 7×7 + separadores blancos
  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const isBorder =
          inOuter && (dr === 0 || dr === 6 || dc === 0 || dc === 6);
        const isCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFn(r, c, isBorder || isCenter);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Patrones de alineamiento 5×5
  for (const ar of spec.alignment) {
    for (const ac of spec.alignment) {
      if (reserved[ar][ac]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFn(ar + dr, ac + dc, dist === 0 || dist === 2);
        }
      }
    }
  }

  // Patrones de temporización (fila 6 y columna 6)
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    if (!reserved[6][i]) setFn(6, i, dark);
    if (!reserved[i][6]) setFn(i, 6, dark);
  }

  // Módulo oscuro fijo
  setFn(size - 8, 8, true);

  // Reservar áreas de formato y versión antes de colocar datos
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
  }
  for (let i = size - 8; i < size; i++) {
    reserved[8][i] = true;
    reserved[i][8] = true;
  }
  if (spec.version >= 7) {
    for (let r = 0; r < 6; r++) {
      for (let c = size - 11; c < size - 8; c++) {
        reserved[r][c] = true;
        reserved[c][r] = true;
      }
    }
  }

  // 4. Colocar bits en zigzag vertical de derecha a izquierda (saltando col 6)
  const totalBits = finalCodewords.length * 8;
  let bitIdx = 0;
  let goingUp = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < size; step++) {
      const row = goingUp ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (reserved[row][c]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          const cw = finalCodewords[bitIdx >>> 3];
          dark = ((cw >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        baseMatrix[row][c] = dark;
      }
    }
    goingUp = !goingUp;
  }

  // 5. Evaluar las 8 máscaras oficiales y escoger la de menor penalización
  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestMatrix: boolean[][] = baseMatrix;

  for (let m = 0; m < 8; m++) {
    const candidate = baseMatrix.map((row, r) =>
      row.map((val, c) =>
        reserved[r][c] ? val : maskCondition(m, r, c) ? !val : val
      )
    );
    applyFormatAndVersion(candidate, spec.version, m);
    const score = evaluatePenalty(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMask = m;
      bestMatrix = candidate;
    }
  }

  // Asegurar que la máscara elegida queda aplicada consistentemente
  void bestMask;
  return bestMatrix;
}

/**
 * Renderiza el código QR como un string `<svg>` vectorial con zona silenciosa de 4 módulos.
 */
export function renderQrSvgString(text: string, sizePx = 112): string {
  const matrix = generateQrMatrix(text);
  const n = matrix.length;
  const quiet = 4;
  const total = n + quiet * 2;
  const paths: string[] = [];

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) {
        paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="Código QR de seguimiento"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${paths.join('')}" fill="#000000"/></svg>`;
}
