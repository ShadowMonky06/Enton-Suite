/**
 * Presets y catálogo dinámico de planes SaaS de Enton Suite / EntonGrowth:
 * - Lee la fuente única editable desde D1 (`saas_plan_catalog`)
 * - Mantiene fallbacks seguros para tests y retrocompatibilidad con `'Pro'`
 * - Validación real de asientos activos (`max_users`) al crear o reactivar usuarios
 * - Cálculo de vencimientos y fechas de renovación según ciclo de facturación
 */

export type TenantPlanName = 'Prueba' | 'Crece' | 'Pro' | 'Escala' | 'Ascensión';
export type BillingCycle = 'monthly' | 'quarterly' | 'annual';
export type BillingStatus = 'trial' | 'current' | 'past_due' | 'suspended';

export interface SaasPlanPreset {
  plan: TenantPlanName;
  suggested_monthly_price_pen_cents: number;
  max_users: number;
  max_monthly_conversations: number;
  max_storage_mb: number;
  ai_daily_limit: number;
  media_retention_days: number;
  default_trial_days: number;
}

export interface SaasPlanCatalogItem {
  slug: string;
  name: string;
  sort_order: number;
  currency: string;
  monthly_price_cents: number;
  setup_fee_cents: number;
  extra_user_price_cents: number;
  max_users: number;
  max_monthly_conversations: number;
  max_storage_mb: number;
  ai_daily_limit: number;
  media_retention_days: number;
  default_trial_days: number;
  meta_ad_spend_limit_cents: number;
  ai_suite_included: boolean;
  is_featured: boolean;
  show_on_web: boolean;
  tax_note: string;
  objective: string;
  headline: string;
  target_audience: string;
  base_label: string;
  features: string[];
  updated_at: string;
}

export const SAAS_PLAN_PRESETS: Record<TenantPlanName, SaasPlanPreset> = {
  Prueba: {
    plan: 'Prueba',
    suggested_monthly_price_pen_cents: 0,
    max_users: 2,
    max_monthly_conversations: 300,
    max_storage_mb: 200,
    ai_daily_limit: 60,
    media_retention_days: 60,
    default_trial_days: 14,
  },
  Crece: {
    plan: 'Crece',
    suggested_monthly_price_pen_cents: 26900,
    max_users: 3,
    max_monthly_conversations: 1000,
    max_storage_mb: 1000,
    ai_daily_limit: 60,
    media_retention_days: 90,
    default_trial_days: 0,
  },
  Pro: {
    plan: 'Pro',
    suggested_monthly_price_pen_cents: 26900,
    max_users: 3,
    max_monthly_conversations: 1000,
    max_storage_mb: 1000,
    ai_daily_limit: 60,
    media_retention_days: 90,
    default_trial_days: 0,
  },
  Escala: {
    plan: 'Escala',
    suggested_monthly_price_pen_cents: 49900,
    max_users: 6,
    max_monthly_conversations: 3000,
    max_storage_mb: 2500,
    ai_daily_limit: 150,
    media_retention_days: 120,
    default_trial_days: 0,
  },
  Ascensión: {
    plan: 'Ascensión',
    suggested_monthly_price_pen_cents: 99900,
    max_users: 15,
    max_monthly_conversations: 10000,
    max_storage_mb: 5000,
    ai_daily_limit: 500,
    media_retention_days: 180,
    default_trial_days: 0,
  },
};

export const DEFAULT_META_SPEND_TIERS = [
  { label: 'Hasta S/ 10,000 / mes', addon_cents: 0, note: 'Incluido en el plan' },
  { label: 'S/ 10,000 – S/ 50,000 / mes', addon_cents: 30000, note: '+ S/ 300 / mes' },
  { label: 'Más de S/ 50,000 / mes', addon_cents: 80000, note: '+ S/ 800 / mes o 1% de inversión' },
];

export function normalizePlanSlug(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

/**
 * Mapea cualquier plan dinámico del catálogo al valor compatible con el CHECK histórico
 * `tenants.plan IN ('Prueba', 'Pro', 'Escala')`.
 */
export function toLegacyDbPlan(planOrSlug: string): 'Prueba' | 'Pro' | 'Escala' {
  const norm = normalizePlanSlug(planOrSlug);
  if (norm === 'prueba') return 'Prueba';
  if (norm === 'escala' || norm === 'ascension') return 'Escala';
  return 'Pro';
}

export function resolvePlanSlug(planOrName: string): string {
  const norm = normalizePlanSlug(planOrName);
  if (norm === 'pro' || norm === '') return 'crece';
  return norm;
}

export function resolveDisplayPlanName(
  plan: string,
  planSlug?: string | null,
  catalog?: SaasPlanCatalogItem[]
): string {
  const slug = planSlug ? normalizePlanSlug(planSlug) : '';
  if (slug && catalog && catalog.length > 0) {
    const found = catalog.find((p) => p.slug === slug);
    if (found) return found.name;
  }
  if (slug === 'prueba') return 'Prueba';
  if (slug === 'crece') return 'Crece';
  if (slug === 'escala') return 'Escala';
  if (slug === 'ascension') return 'Ascensión';
  return plan;
}

export function getPlanPreset(plan: string): SaasPlanPreset {
  const norm = normalizePlanSlug(plan);
  if (norm === 'prueba') return SAAS_PLAN_PRESETS.Prueba;
  if (norm === 'crece') return SAAS_PLAN_PRESETS.Crece;
  if (norm === 'escala') return SAAS_PLAN_PRESETS.Escala;
  if (norm === 'ascension') return SAAS_PLAN_PRESETS.Ascensión;
  return SAAS_PLAN_PRESETS.Pro;
}

function mapCatalogRow(row: Record<string, unknown>): SaasPlanCatalogItem {
  let features: string[] = [];
  try {
    const parsed = JSON.parse(String(row.features_json ?? '[]'));
    if (Array.isArray(parsed)) {
      features = parsed.map((item) => String(item)).filter(Boolean);
    }
  } catch {
    features = [];
  }

  return {
    slug: String(row.slug),
    name: String(row.name),
    sort_order: Number(row.sort_order ?? 0),
    currency: String(row.currency || 'PEN'),
    monthly_price_cents: Number(row.monthly_price_cents ?? 0),
    setup_fee_cents: Number(row.setup_fee_cents ?? 0),
    extra_user_price_cents: Number(row.extra_user_price_cents ?? 3900),
    max_users: Number(row.max_users ?? 3),
    max_monthly_conversations: Number(row.max_monthly_conversations ?? 1000),
    max_storage_mb: Number(row.max_storage_mb ?? 1000),
    ai_daily_limit: Number(row.ai_daily_limit ?? 60),
    media_retention_days: Number(row.media_retention_days ?? 90),
    default_trial_days: Number(row.default_trial_days ?? 0),
    meta_ad_spend_limit_cents: Number(row.meta_ad_spend_limit_cents ?? 1000000),
    ai_suite_included: Number(row.ai_suite_included ?? 0) === 1,
    is_featured: Number(row.is_featured ?? 0) === 1,
    show_on_web: Number(row.show_on_web ?? 1) === 1,
    tax_note: String(row.tax_note || 'Sin IGV'),
    objective: String(row.objective ?? ''),
    headline: String(row.headline ?? ''),
    target_audience: String(row.target_audience ?? ''),
    base_label: String(row.base_label ?? ''),
    features,
    updated_at: String(row.updated_at ?? ''),
  };
}

export async function loadPlanCatalog(db: D1Database): Promise<SaasPlanCatalogItem[]> {
  try {
    const { results } = await db
      .prepare(
        `SELECT * FROM saas_plan_catalog ORDER BY sort_order ASC, monthly_price_cents ASC`
      )
      .all<Record<string, unknown>>();
    if (results.length > 0) {
      return results.map(mapCatalogRow);
    }
  } catch {
    // Fallback si la tabla aún no existe en algún entorno local desactualizado
  }
  return [];
}

export function catalogToPresetsRecord(
  catalog: SaasPlanCatalogItem[]
): Record<string, SaasPlanPreset> {
  const presets: Record<string, SaasPlanPreset> = { ...SAAS_PLAN_PRESETS };
  for (const item of catalog) {
    presets[item.name] = {
      plan: (item.name as TenantPlanName) || 'Pro',
      suggested_monthly_price_pen_cents: item.monthly_price_cents,
      max_users: item.max_users,
      max_monthly_conversations: item.max_monthly_conversations,
      max_storage_mb: item.max_storage_mb,
      ai_daily_limit: item.ai_daily_limit,
      media_retention_days: item.media_retention_days,
      default_trial_days: item.default_trial_days,
    };
  }
  return presets;
}

export async function loadPlanPresetFromDb(
  db: D1Database,
  planName: string
): Promise<SaasPlanPreset> {
  const slug = normalizePlanSlug(planName);
  try {
    const row = await db
      .prepare(
        `SELECT * FROM saas_plan_catalog WHERE slug = ? OR lower(name) = lower(?) LIMIT 1`
      )
      .bind(slug === 'pro' ? 'crece' : slug, planName.trim())
      .first<Record<string, unknown>>();
    if (row) {
      const item = mapCatalogRow(row);
      return {
        plan: (item.name as TenantPlanName) || getPlanPreset(planName).plan,
        suggested_monthly_price_pen_cents: item.monthly_price_cents,
        max_users: item.max_users,
        max_monthly_conversations: item.max_monthly_conversations,
        max_storage_mb: item.max_storage_mb,
        ai_daily_limit: item.ai_daily_limit,
        media_retention_days: item.media_retention_days,
        default_trial_days: item.default_trial_days,
      };
    }
  } catch {
    // Fallback a presets en memoria
  }
  return getPlanPreset(planName);
}

export function addDaysIsoDate(days: number, from = new Date()): string {
  const d = new Date(from.getTime() + days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

/**
 * Avanza la próxima fecha de cobro en 1 mes, 3 meses o 1 año desde `baseDateIso`
 * (si la fecha base ya venció, calcula desde hoy para evitar fechas en el pasado).
 */
export function advanceNextBillingDate(
  cycle: BillingCycle,
  baseDateIso?: string | null
): string {
  const today = new Date();
  let anchor = today;
  if (baseDateIso && /^\d{4}-\d{2}-\d{2}/.test(baseDateIso)) {
    const parsed = new Date(`${baseDateIso.slice(0, 10)}T12:00:00Z`);
    if (Number.isFinite(parsed.getTime()) && parsed.getTime() > today.getTime()) {
      anchor = parsed;
    }
  }
  const next = new Date(anchor.getTime());
  const monthsToAdd = cycle === 'annual' ? 12 : cycle === 'quarterly' ? 3 : 1;
  next.setUTCMonth(next.getUTCMonth() + monthsToAdd);
  return next.toISOString().slice(0, 10);
}

export function computeDaysUntilIsoDate(
  dateIso?: string | null,
  nowMs = Date.now()
): number | null {
  if (!dateIso || !/^\d{4}-\d{2}-\d{2}/.test(dateIso)) return null;
  const targetMs = Date.parse(`${dateIso.slice(0, 10)}T23:59:59Z`);
  if (!Number.isFinite(targetMs)) return null;
  return Math.ceil((targetMs - nowMs) / (24 * 60 * 60 * 1000));
}

/**
 * Verifica que el tenant tenga cupo de asientos activos (`max_users`).
 * `max_users = 0` significa ilimitado.
 */
export async function checkTenantSeatCapacity(
  db: D1Database,
  tenantId: string
): Promise<{
  allowed: boolean;
  activeUsers: number;
  maxUsers: number;
  plan: string;
}> {
  const [tenantRow, countRow] = await Promise.all([
    db
      .prepare('SELECT plan, max_users FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ plan: string; max_users: number | null }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM users
         WHERE tenant_id = ? AND active = 1 AND role != 'AGENCY_ADMIN'`
      )
      .bind(tenantId)
      .first<{ cnt: number }>(),
  ]);

  const maxUsers = Number(tenantRow?.max_users ?? 5);
  const activeUsers = Number(countRow?.cnt ?? 0);
  const allowed = maxUsers <= 0 || activeUsers < maxUsers;
  return {
    allowed,
    activeUsers,
    maxUsers,
    plan: tenantRow?.plan ?? 'Crece',
  };
}
