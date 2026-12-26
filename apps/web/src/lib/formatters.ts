import {
  AccountStatus,
  ActivityType,
  BusinessModel,
  BuyingRole,
  LeadSource,
  LifecycleStage,
} from '../types/api';

export function formatMoneyFromCents(
  cents: number | null | undefined,
  currency = 'USD'
): string {
  const value = (cents ?? 0) / 100;
  try {
    return new Intl.NumberFormat('es-PE', {
      style: 'currency',
      currency,
      maximumFractionDigits: value % 1 === 0 ? 0 : 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toLocaleString('es-PE')}`;
  }
}

export function formatDateShort(iso?: string | null): string {
  if (!iso) return '—';
  const normalized = iso.includes('T') ? iso : iso.replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat('es-PE', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const normalized = iso.includes('T') ? iso : iso.replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('es-PE', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'EC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
}

export function isMetaBsuid(raw?: string | null): boolean {
  if (!raw) return false;
  return /^[A-Za-z]{2}\.[A-Za-z0-9_.-]{4,128}$/.test(raw.trim());
}

export function buildWhatsAppHref(
  phone?: string | null,
  text?: string | null
): string | null {
  if (!phone || isMetaBsuid(phone)) return null;
  const digits = phone.replace(/[^\d]/g, '');
  if (digits.length < 7) return null;
  return text?.trim()
    ? `https://wa.me/${digits}?text=${encodeURIComponent(text.trim())}`
    : `https://wa.me/${digits}`;
}

function groupDigits(rest: string, pattern: number[]): string {
  const parts: string[] = [];
  let cursor = 0;
  for (const len of pattern) {
    if (cursor >= rest.length) break;
    parts.push(rest.slice(cursor, cursor + len));
    cursor += len;
  }
  if (cursor < rest.length) {
    parts.push(rest.slice(cursor));
  }
  return parts.join(' ');
}

/**
 * Formatea un número de WhatsApp / teléfono en formato internacional legible con
 * su identificador de país (ej. "+51 987 654 321", "+52 55 1234 5678", "+1 650 555 1234").
 * Nunca formatea un BSUID de Meta como si fuera número telefónico.
 */
export function formatInternationalPhone(
  raw?: string | null,
  fallbackCurrency?: string | null
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || isMetaBsuid(trimmed)) return null;

  let digits = trimmed.replace(/[^\d]/g, '');
  if (digits.startsWith('00') && digits.length >= 9) {
    digits = digits.slice(2);
  }
  if (digits.length < 7) return null;

  // Celular local peruano de 9 dígitos sin código de país (ej. 987654321 en tenant PEN)
  if (
    !trimmed.startsWith('+') &&
    digits.length === 9 &&
    digits.startsWith('9') &&
    (fallbackCurrency || '').toUpperCase() === 'PEN'
  ) {
    digits = `51${digits}`;
  }

  // Códigos de 3 dígitos (LATAM)
  const cc3Rules: Array<{ cc: string; lens: number[]; pattern: number[] }> = [
    { cc: '593', lens: [12], pattern: [2, 3, 4] }, // Ecuador
    { cc: '591', lens: [11], pattern: [1, 3, 4] }, // Bolivia
    { cc: '595', lens: [12], pattern: [3, 3, 3] }, // Paraguay
    { cc: '598', lens: [11], pattern: [2, 3, 3] }, // Uruguay
    { cc: '507', lens: [11], pattern: [4, 4] },    // Panamá
    { cc: '506', lens: [11], pattern: [4, 4] },    // Costa Rica
    { cc: '502', lens: [11], pattern: [4, 4] },    // Guatemala
    { cc: '503', lens: [11], pattern: [4, 4] },    // El Salvador
    { cc: '504', lens: [11], pattern: [4, 4] },    // Honduras
    { cc: '505', lens: [11], pattern: [4, 4] },    // Nicaragua
  ];
  for (const r of cc3Rules) {
    if (digits.startsWith(r.cc) && r.lens.includes(digits.length)) {
      return `+${r.cc} ${groupDigits(digits.slice(r.cc.length), r.pattern)}`;
    }
  }

  // Códigos de 2 dígitos (Perú, México, Colombia, Chile, Argentina, España, Brasil, Venezuela...)
  if (digits.startsWith('51')) {
    if (digits.length === 11) {
      return `+51 ${groupDigits(digits.slice(2), [3, 3, 3])}`;
    }
    if (digits.length === 10) {
      return `+51 ${groupDigits(digits.slice(2), [1, 3, 4])}`;
    }
  }
  if (digits.startsWith('52')) {
    if (digits.length === 12) {
      return `+52 ${groupDigits(digits.slice(2), [2, 4, 4])}`;
    }
    if (digits.length === 13 && digits[2] === '1') {
      return `+52 1 ${groupDigits(digits.slice(3), [2, 4, 4])}`;
    }
  }
  if (digits.startsWith('57') && digits.length === 12) {
    return `+57 ${groupDigits(digits.slice(2), [3, 3, 4])}`;
  }
  if (digits.startsWith('56') && digits.length === 11) {
    return `+56 ${groupDigits(digits.slice(2), [1, 4, 4])}`;
  }
  if (digits.startsWith('54')) {
    if (digits.length === 13 && digits[2] === '9') {
      return `+54 9 ${groupDigits(digits.slice(3), [2, 4, 4])}`;
    }
    if (digits.length === 12) {
      return `+54 ${groupDigits(digits.slice(2), [2, 4, 4])}`;
    }
  }
  if (digits.startsWith('55')) {
    if (digits.length === 13) {
      return `+55 ${groupDigits(digits.slice(2), [2, 5, 4])}`;
    }
    if (digits.length === 12) {
      return `+55 ${groupDigits(digits.slice(2), [2, 4, 4])}`;
    }
  }
  if (digits.startsWith('58') && digits.length === 12) {
    return `+58 ${groupDigits(digits.slice(2), [3, 3, 4])}`;
  }
  if (digits.startsWith('34') && digits.length === 11) {
    return `+34 ${groupDigits(digits.slice(2), [3, 3, 3])}`;
  }

  // Código +1 (EE. UU. / Canadá / Caribe)
  if (digits.startsWith('1') && digits.length === 11) {
    return `+1 ${groupDigits(digits.slice(1), [3, 3, 4])}`;
  }

  // Otros números internacionales con código de país (10–15 dígitos)
  if (digits.length >= 10) {
    const ccLen = digits.length >= 12 ? 2 : digits.startsWith('1') ? 1 : 2;
    return `+${digits.slice(0, ccLen)} ${groupDigits(digits.slice(ccLen), [3, 3, 4])}`;
  }

  // Número corto/local sin código conocido
  return trimmed.startsWith('+')
    ? `+${groupDigits(digits, [3, 3, 3])}`
    : groupDigits(digits, [3, 3, 3]);
}

export interface ContactWhatsAppIdentity {
  phone?: string | null;
  whatsapp_username?: string | null;
  whatsapp_bsuid?: string | null;
}

export interface ContactWhatsAppDisplay {
  kind: 'phone' | 'username' | 'bsuid' | 'none';
  label: string;
  secondary?: string;
  fullBsuid?: string | null;
  title: string;
  canOpenWhatsApp: boolean;
}

function formatCompactBsuid(bsuid: string): string {
  const clean = bsuid.trim();
  const dotIdx = clean.indexOf('.');
  if (dotIdx > 0 && clean.length > 14) {
    const prefix = clean.slice(0, dotIdx + 5);
    const suffix = clean.slice(-4);
    return `WA · ${prefix}…${suffix}`;
  }
  return `WA · ${clean}`;
}

/**
 * Resuelve la identidad visual de WhatsApp de un contacto:
 * 1) Número real con código de país (+51 987 654 321)
 * 2) @usuario de WhatsApp (@alejandro_pe) cuando el contacto oculta su número
 * 3) BSUID Meta 2026+ (WA · PE.1544…9148) si aún no compartió número ni @usuario
 */
export function getContactWhatsAppDisplay(
  identity: ContactWhatsAppIdentity,
  fallbackCurrency?: string | null
): ContactWhatsAppDisplay {
  const rawPhone = identity.phone?.trim() || null;
  const cleanUsername = identity.whatsapp_username
    ? identity.whatsapp_username.trim().replace(/^@+/, '')
    : null;
  const rawBsuid =
    identity.whatsapp_bsuid?.trim() ||
    (rawPhone && isMetaBsuid(rawPhone) ? rawPhone : null);

  const formattedPhone = formatInternationalPhone(rawPhone, fallbackCurrency);
  if (formattedPhone) {
    return {
      kind: 'phone',
      label: formattedPhone,
      secondary: cleanUsername ? `@${cleanUsername}` : undefined,
      fullBsuid: rawBsuid,
      title: `Abrir conversación en Bandeja CRM · ${formattedPhone}${
        cleanUsername ? ` (@${cleanUsername})` : ''
      }`,
      canOpenWhatsApp: true,
    };
  }

  if (cleanUsername) {
    const handle = `@${cleanUsername}`;
    return {
      kind: 'username',
      label: handle,
      fullBsuid: rawBsuid,
      title: `Usuario de WhatsApp (${handle}) · Clic para abrir chat en Bandeja CRM`,
      canOpenWhatsApp: true,
    };
  }

  if (rawBsuid) {
    return {
      kind: 'bsuid',
      label: formatCompactBsuid(rawBsuid),
      fullBsuid: rawBsuid,
      title: `Usuario WhatsApp sin número compartido (${rawBsuid}) · Clic para abrir chat en Bandeja CRM`,
      canOpenWhatsApp: true,
    };
  }

  return {
    kind: 'none',
    label: '',
    fullBsuid: null,
    title: 'Sin WhatsApp registrado',
    canOpenWhatsApp: false,
  };
}

export const ACCOUNT_STATUS_META: Record<
  AccountStatus,
  { label: string; className: string }
> = {
  prospect: {
    label: 'Prospecto B2B',
    className: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  active_client: {
    label: 'Cliente Activo',
    className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  inactive: {
    label: 'Inactiva',
    className: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  },
  churned: {
    label: 'Ex-cliente',
    className: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
};

export const BUYING_ROLE_META: Record<
  BuyingRole,
  { label: string; className: string }
> = {
  decision_maker: {
    label: 'Decisor',
    className: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  },
  champion: {
    label: 'Campeón',
    className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  procurement: {
    label: 'Compras',
    className: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  influencer: {
    label: 'Influenciador',
    className: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  end_user: {
    label: 'Usuario Final',
    className: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  },
  other: {
    label: 'Contacto',
    className: 'bg-slate-500/15 text-slate-400 border-slate-700',
  },
};

export const LIFECYCLE_META: Record<
  LifecycleStage,
  { label: string; className: string }
> = {
  lead: {
    label: 'Lead',
    className: 'bg-slate-500/15 text-slate-300 border-slate-600/40',
  },
  qualified: {
    label: 'Calificado',
    className: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  },
  customer: {
    label: 'Cliente',
    className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  inactive: {
    label: 'Inactivo',
    className: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
};

export const BUSINESS_MODEL_META: Record<
  BusinessModel,
  { label: string; shortLabel: string; desc: string; className: string }
> = {
  B2C: {
    label: 'B2C · Consumidor Final',
    shortLabel: 'B2C',
    desc: 'Centrado en leads/clientes, WhatsApp y ventas directas (Empresas oculto)',
    className: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30',
  },
  HYBRID: {
    label: 'Híbrido · B2C + B2B',
    shortLabel: 'Híbrido',
    desc: 'Atiende tanto clientes finales como cuentas empresariales opcionales',
    className: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  },
  B2B: {
    label: 'B2B · Empresas / Cuentas',
    shortLabel: 'B2B',
    desc: 'Centrado en cuentas corporativas, múltiples contactos y roles de compra',
    className: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
};

export const SOURCE_LABELS: Record<LeadSource, string> = {
  META: 'Meta / Instagram Ads',
  TIKTOK: 'TikTok Ads',
  WHATSAPP: 'WhatsApp',
  GOOGLE: 'Google Ads',
  WEB: 'Sitio Web',
  REFERRAL: 'Referido',
  LINKEDIN: 'LinkedIn',
  OUTBOUND: 'Prospección Outbound',
  MANUAL: 'Manual',
};

export const ACTIVITY_TYPE_META: Record<
  ActivityType,
  { label: string; accent: string }
> = {
  note: { label: 'Nota', accent: 'text-slate-300 bg-slate-800 border-slate-700' },
  call: { label: 'Llamada', accent: 'text-sky-300 bg-sky-500/15 border-sky-500/30' },
  meeting: {
    label: 'Reunión',
    accent: 'text-indigo-300 bg-indigo-500/15 border-indigo-500/30',
  },
  email: {
    label: 'Correo',
    accent: 'text-amber-300 bg-amber-500/15 border-amber-500/30',
  },
  whatsapp: {
    label: 'WhatsApp',
    accent: 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30',
  },
  task: {
    label: 'Tarea',
    accent: 'text-fuchsia-300 bg-fuchsia-500/15 border-fuchsia-500/30',
  },
  system_event: {
    label: 'Sistema',
    accent: 'text-slate-400 bg-slate-900 border-slate-800',
  },
};
