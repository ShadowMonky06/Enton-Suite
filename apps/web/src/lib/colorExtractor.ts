export interface ProcessedLogoResult {
  processedDataUrl: string;
  primary: string;
  secondary: string;
  backgroundRemoved: boolean;
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

function shiftSecondaryHex(r: number, g: number, b: number): string {
  const nr = Math.min(255, Math.round(r * 0.78 + 52));
  const ng = Math.min(255, Math.round(g * 0.88 + 30));
  const nb = Math.min(255, Math.round(b * 0.92 + 65));
  return rgbToHex(nr, ng, nb);
}

function colorDist(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number
): number {
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
}

function removeUniformBorderBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number
): boolean {
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  const sampleAt = (x: number, y: number) => {
    const idx = (y * w + x) * 4;
    return { r: d[idx], g: d[idx + 1], b: d[idx + 2], a: d[idx + 3] };
  };

  const corners = [
    sampleAt(1, 1),
    sampleAt(w - 2, 1),
    sampleAt(1, h - 2),
    sampleAt(w - 2, h - 2),
  ];
  if (corners.some((c) => c.a < 220)) return false;

  const ref = corners[0];
  const isUniform = corners.every(
    (c) => colorDist(c.r, c.g, c.b, ref.r, ref.g, ref.b) < 28
  );
  const brightness = (ref.r + ref.g + ref.b) / 3;
  if (!isUniform || brightness < 200) return false;

  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const enqueue = (x: number, y: number) => {
    if (x < 0 || x >= w || y < 0 || y >= h) return;
    const pos = y * w + x;
    if (visited[pos]) return;
    const idx = pos * 4;
    const dist = colorDist(d[idx], d[idx + 1], d[idx + 2], ref.r, ref.g, ref.b);
    if (dist <= 56) {
      visited[pos] = 1;
      queue[tail++] = pos;
    }
  };

  for (let x = 0; x < w; x++) {
    enqueue(x, 0);
    enqueue(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    enqueue(0, y);
    enqueue(w - 1, y);
  }

  let removedPixels = 0;
  while (head < tail) {
    const pos = queue[head++];
    const idx = pos * 4;
    const dist = colorDist(d[idx], d[idx + 1], d[idx + 2], ref.r, ref.g, ref.b);
    if (dist <= 30) {
      d[idx + 3] = 0;
      removedPixels++;
    } else {
      const alphaFactor = (dist - 30) / (56 - 30);
      d[idx + 3] = Math.round(d[idx + 3] * alphaFactor);
    }

    const x = pos % w;
    const y = (pos - x) / w;
    enqueue(x + 1, y);
    enqueue(x - 1, y);
    enqueue(x, y + 1);
    enqueue(x, y - 1);
  }

  if (removedPixels < w * h * 0.04) return false;
  ctx.putImageData(imgData, 0, 0);
  return true;
}

function extractPaletteFromImageData(
  data: Uint8ClampedArray
): { primary: string; secondary: string } | null {
  const buckets = new Map<
    string,
    { r: number; g: number; b: number; weight: number }
  >();

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    if (a < 130) continue;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
    const saturation = max === 0 ? 0 : (max - min) / max;
    if (luminance > 235 || luminance < 52 || max < 72) continue;

    const key = `${Math.round(r / 24) * 24},${Math.round(g / 24) * 24},${Math.round(b / 24) * 24}`;
    const vibrancyBoost = 1 + saturation * 5.0 + (luminance > 95 ? 1.5 : 0);
    const prev = buckets.get(key);
    if (prev) {
      prev.r = (prev.r * prev.weight + r * vibrancyBoost) / (prev.weight + vibrancyBoost);
      prev.g = (prev.g * prev.weight + g * vibrancyBoost) / (prev.weight + vibrancyBoost);
      prev.b = (prev.b * prev.weight + b * vibrancyBoost) / (prev.weight + vibrancyBoost);
      prev.weight += vibrancyBoost;
    } else {
      buckets.set(key, { r, g, b, weight: vibrancyBoost });
    }
  }

  const sorted = Array.from(buckets.values()).sort((a, b) => b.weight - a.weight);
  if (sorted.length === 0) return null;
  const primary = sorted[0];
  const secondary = sorted.find(
    (c) => colorDist(primary.r, primary.g, primary.b, c.r, c.g, c.b) > 55
  );

  return {
    primary: rgbToHex(primary.r, primary.g, primary.b),
    secondary: secondary
      ? rgbToHex(secondary.r, secondary.g, secondary.b)
      : shiftSecondaryHex(primary.r, primary.g, primary.b),
  };
}

export function processUploadedLogo(
  dataUrl: string
): Promise<ProcessedLogoResult | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve(null);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const maxDim = 256;
        const scale = Math.min(1, maxDim / Math.max(img.width || 256, img.height || 256));
        const w = Math.max(16, Math.round((img.width || 256) * scale));
        const h = Math.max(16, Math.round((img.height || 256) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }

        ctx.drawImage(img, 0, 0, w, h);
        const bgRemoved = removeUniformBorderBackground(ctx, w, h);
        const { data } = ctx.getImageData(0, 0, w, h);
        const palette = extractPaletteFromImageData(data);

        resolve({
          processedDataUrl: bgRemoved ? canvas.toDataURL('image/png') : dataUrl,
          primary: palette?.primary ?? '#6366f1',
          secondary: palette?.secondary ?? '#8b5cf6',
          backgroundRemoved: bgRemoved,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}
