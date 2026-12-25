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

export function buildWhatsAppHref(
  phone?: string | null,
  text?: string | null
): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d]/g, '');
  if (digits.length < 7) return null;
  return text?.trim()
    ? `https://wa.me/${digits}?text=${encodeURIComponent(text.trim())}`
    : `https://wa.me/${digits}`;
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
