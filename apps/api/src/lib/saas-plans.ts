/**
 * Presets y reglas de negocio SaaS de Enton Suite:
 * - Límites por plan (Prueba / Pro / Escala) aplicables en creación o upgrade
 * - Validación real de asientos activos (`max_users`) al crear o reactivar usuarios
 * - Cálculo de vencimientos y fechas de renovación según ciclo de facturación
 */

export type TenantPlanName = 'Prueba' | 'Pro' | 'Escala';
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
  Pro: {
    plan: 'Pro',
    suggested_monthly_price_pen_cents: 19900,
    max_users: 5,
    max_monthly_conversations: 1500,
    max_storage_mb: 1000,
    ai_daily_limit: 150,
    media_retention_days: 90,
    default_trial_days: 0,
  },
  Escala: {
    plan: 'Escala',
    suggested_monthly_price_pen_cents: 44900,
    max_users: 15,
    max_monthly_conversations: 6000,
    max_storage_mb: 4000,
    ai_daily_limit: 500,
    media_retention_days: 180,
    default_trial_days: 0,
  },
};

export function getPlanPreset(plan: string): SaasPlanPreset {
  if (plan === 'Prueba') return SAAS_PLAN_PRESETS.Prueba;
  if (plan === 'Escala') return SAAS_PLAN_PRESETS.Escala;
  return SAAS_PLAN_PRESETS.Pro;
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
    plan: tenantRow?.plan ?? 'Pro',
  };
}
