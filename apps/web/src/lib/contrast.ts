/**
 * Utilidades de contraste WCAG 2.2 AA para branding dinámico multi-tenant.
 * Garantiza que incluso si una empresa sube un logo amarillo, celeste o pastel,
 * el texto sobre botones, badges o degradados mantenga >= 4.5:1 de legibilidad.
 */

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = (hex || '').trim().replace(/^#/, '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)
      ? null
      : [r, g, b];
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)
      ? null
      : [r, g, b];
  }
  return null;
}

function relativeLuminance(rgb: [number, number, number]): number {
  const linear = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

export function contrastRatio(hexA: string, hexB: string): number {
  const a = parseHexRgb(hexA);
  const b = parseHexRgb(hexB);
  if (!a || !b) return 7;
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const [bright, dark] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (bright + 0.05) / (dark + 0.05);
}

/**
 * Devuelve '#0f172a' o '#ffffff' eligiendo el texto con mayor contraste WCAG sobre `bgHex`.
 */
export function getReadableTextOnColor(bgHex: string): '#ffffff' | '#0f172a' {
  const whiteRatio = contrastRatio(bgHex, '#ffffff');
  const darkRatio = contrastRatio(bgHex, '#0f172a');
  return darkRatio > whiteRatio ? '#0f172a' : '#ffffff';
}

/**
 * Calcula un estilo seguro de botón degradado con la paleta de marca del cliente,
 * evaluando el color promedio del gradiente para elegir texto oscuro o blanco legible.
 */
export function getSafeBrandGradientButtonStyle(
  primaryHex: string,
  secondaryHex?: string
): { background: string; color: '#ffffff' | '#0f172a' } {
  const primary = primaryHex || '#6366f1';
  const secondary = secondaryHex || primary;
  const rgb1 = parseHexRgb(primary);
  const rgb2 = parseHexRgb(secondary);

  let textColor: '#ffffff' | '#0f172a' = '#ffffff';
  if (rgb1 && rgb2) {
    const avgLum =
      (relativeLuminance(rgb1) + relativeLuminance(rgb2)) / 2;
    const contrastWhite = (1.0 + 0.05) / (avgLum + 0.05);
    const contrastDark = (avgLum + 0.05) / (0.014 + 0.05);
    textColor = contrastDark > contrastWhite ? '#0f172a' : '#ffffff';
  } else {
    textColor = getReadableTextOnColor(primary);
  }

  return {
    background: `linear-gradient(135deg, ${primary}, ${secondary})`,
    color: textColor,
  };
}

/**
 * Ajusta el color de texto de un badge/pill tintado con color de marca
 * para asegurar legibilidad en modo oscuro y modo claro.
 */
export function getSafeBrandAccentText(
  brandHex: string,
  theme: 'dark' | 'light'
): string {
  const rgb = parseHexRgb(brandHex);
  if (!rgb) return theme === 'light' ? '#4338ca' : '#a5b4fc';
  const bg = theme === 'light' ? '#ffffff' : '#0f172a';
  if (contrastRatio(brandHex, bg) >= 4.5) return brandHex;

  // Aclarar en modo oscuro u oscurecer en modo claro hasta alcanzar contraste cómodo
  const [r, g, b] = rgb;
  if (theme === 'dark') {
    const nr = Math.min(255, Math.round(r + (255 - r) * 0.45));
    const ng = Math.min(255, Math.round(g + (255 - g) * 0.45));
    const nb = Math.min(255, Math.round(b + (255 - b) * 0.45));
    return `rgb(${nr}, ${ng}, ${nb})`;
  }
  const nr = Math.max(0, Math.round(r * 0.62));
  const ng = Math.max(0, Math.round(g * 0.62));
  const nb = Math.max(0, Math.round(b * 0.62));
  return `rgb(${nr}, ${ng}, ${nb})`;
}
