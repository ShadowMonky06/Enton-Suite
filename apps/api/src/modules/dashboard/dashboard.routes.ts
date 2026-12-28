import { Hono } from 'hono';
import { computeDaysUntilIsoDate } from '../../lib/saas-plans';
import {
  requireAuth,
  requireOwnerOrAgency,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

export const dashboardRoutes = new Hono<AppEnv>();

dashboardRoutes.use('*', requireAuth, requireTenantContext);

dashboardRoutes.get('/summary', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const now = new Date();
  const todayPrefix = now.toISOString().slice(0, 10);
  const monthPrefix = now.toISOString().slice(0, 7); // YYYY-MM

  // Checklist de Onboarding guiado (solo Dueño / Agencia) + estado de suscripción
  const isOwnerOrAgency =
    user.role === 'AGENCY_ADMIN' || user.role === 'CLIENT_OWNER';

  const batchStatements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `SELECT id, name, currency, business_model, plan, status, logo_url,
              billing_status, trial_ends_at, next_billing_at, max_users, onboarding_dismissed
       FROM tenants WHERE id = ?`
    ).bind(tenantId),
    c.env.DB.prepare(
      `SELECT
         COUNT(CASE WHEN d.status = 'open' THEN 1 END) AS open_deals_count,
         COALESCE(SUM(CASE WHEN d.status = 'open' THEN d.amount_cents ELSE 0 END), 0) AS open_pipeline_cents,
         COALESCE(SUM(CASE WHEN d.status = 'open' THEN CAST(ROUND(d.amount_cents * ps.probability_pct / 100.0) AS INTEGER) ELSE 0 END), 0) AS weighted_forecast_cents,
         COUNT(CASE WHEN d.status = 'won' THEN 1 END) AS total_won_count,
         COUNT(CASE WHEN d.status = 'lost' THEN 1 END) AS total_lost_count
       FROM deals d
       JOIN pipeline_stages ps ON ps.id = d.stage_id AND ps.tenant_id = d.tenant_id
       WHERE d.tenant_id = ? AND d.deleted_at IS NULL${
         repRestricted ? ' AND d.owner_id = ?' : ''
       }`
    ).bind(...(repRestricted ? [tenantId, user.userId] : [tenantId])),
    c.env.DB.prepare(
      `SELECT
         COUNT(*) AS won_month_count,
         COALESCE(SUM(amount_cents), 0) AS won_month_cents
       FROM deals
       WHERE tenant_id = ? AND deleted_at IS NULL AND status = 'won'
         AND substr(COALESCE(closed_at, updated_at), 1, 7) = ?${
           repRestricted ? ' AND owner_id = ?' : ''
         }`
    ).bind(
      ...(repRestricted
        ? [tenantId, monthPrefix, user.userId]
        : [tenantId, monthPrefix])
    ),
    c.env.DB.prepare(
      `SELECT
         COUNT(CASE WHEN completed_at IS NULL AND due_at IS NOT NULL AND substr(due_at, 1, 10) < ? THEN 1 END) AS overdue_tasks_count,
         COUNT(CASE WHEN completed_at IS NULL AND due_at IS NOT NULL AND substr(due_at, 1, 10) = ? THEN 1 END) AS today_tasks_count,
         COUNT(CASE WHEN completed_at IS NULL THEN 1 END) AS total_pending_tasks_count
       FROM activities
       WHERE tenant_id = ? AND type = 'task'${
         repRestricted ? ' AND assigned_to_user_id = ?' : ''
       }`
    ).bind(
      ...(repRestricted
        ? [todayPrefix, todayPrefix, tenantId, user.userId]
        : [todayPrefix, todayPrefix, tenantId])
    ),
    c.env.DB.prepare(
      repRestricted
        ? `SELECT
             (SELECT COUNT(*) FROM companies WHERE tenant_id = ? AND owner_id = ? AND deleted_at IS NULL) AS companies_count,
             (SELECT COUNT(*) FROM contacts WHERE tenant_id = ? AND owner_id = ? AND deleted_at IS NULL) AS contacts_count`
        : `SELECT
             (SELECT COUNT(*) FROM companies WHERE tenant_id = ? AND deleted_at IS NULL) AS companies_count,
             (SELECT COUNT(*) FROM contacts WHERE tenant_id = ? AND deleted_at IS NULL) AS contacts_count`
    ).bind(
      ...(repRestricted
        ? [tenantId, user.userId, tenantId, user.userId]
        : [tenantId, tenantId])
    ),
    c.env.DB.prepare(
      `SELECT ps.id AS stage_id,
              ps.name AS stage_name,
              ps.color,
              ps.position,
              ps.stage_type,
              ps.probability_pct,
              COUNT(d.id) AS deals_count,
              COALESCE(SUM(d.amount_cents), 0) AS amount_cents
       FROM pipeline_stages ps
       JOIN pipelines p ON p.id = ps.pipeline_id AND p.tenant_id = ps.tenant_id
       LEFT JOIN deals d ON d.stage_id = ps.id AND d.tenant_id = ps.tenant_id AND d.deleted_at IS NULL${
         repRestricted ? ' AND d.owner_id = ?' : ''
       }
       WHERE ps.tenant_id = ? AND p.is_default = 1
       GROUP BY ps.id, ps.name, ps.color, ps.position, ps.stage_type, ps.probability_pct
       ORDER BY ps.position ASC`
    ).bind(...(repRestricted ? [user.userId, tenantId] : [tenantId])),
    c.env.DB.prepare(
      `SELECT a.id, a.title, a.due_at, a.priority, a.company_id, a.contact_id, a.deal_id,
              cp.name AS company_name,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
              d.title AS deal_title, u.name AS assigned_to_name
       FROM activities a
       LEFT JOIN companies cp ON cp.id = a.company_id AND cp.tenant_id = a.tenant_id
       LEFT JOIN contacts ct ON ct.id = a.contact_id AND ct.tenant_id = a.tenant_id
       LEFT JOIN deals d ON d.id = a.deal_id AND d.tenant_id = a.tenant_id
       LEFT JOIN users u ON u.id = a.assigned_to_user_id
       WHERE a.tenant_id = ? AND a.type = 'task' AND a.completed_at IS NULL${
         repRestricted ? ' AND a.assigned_to_user_id = ?' : ''
       }
       ORDER BY COALESCE(a.due_at, '9999-12-31') ASC
       LIMIT 6`
    ).bind(...(repRestricted ? [tenantId, user.userId] : [tenantId])),
    c.env.DB.prepare(
      `SELECT d.id, d.title, d.amount_cents, d.currency, d.status, d.expected_close_date, d.updated_at,
              ps.name AS stage_name, ps.color AS stage_color,
              cp.name AS company_name,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS primary_contact_name,
              u.name AS owner_name
       FROM deals d
       JOIN pipeline_stages ps ON ps.id = d.stage_id AND ps.tenant_id = d.tenant_id
       LEFT JOIN companies cp ON cp.id = d.company_id AND cp.tenant_id = d.tenant_id
       LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
       LEFT JOIN users u ON u.id = d.owner_id
       WHERE d.tenant_id = ? AND d.deleted_at IS NULL${
         repRestricted ? ' AND d.owner_id = ?' : ''
       }
       ORDER BY d.updated_at DESC
       LIMIT 6`
    ).bind(...(repRestricted ? [tenantId, user.userId] : [tenantId])),
  ];

  if (isOwnerOrAgency) {
    batchStatements.push(
      c.env.DB.prepare(
        `SELECT
           (SELECT COALESCE(tax_configured, 0) FROM tenant_settings WHERE tenant_id = ?) AS tax_configured,
           (SELECT COUNT(*) FROM tenant_channels WHERE tenant_id = ? AND channel = 'WHATSAPP' AND status = 'connected') AS wa_connected,
           (SELECT COUNT(*) FROM products WHERE tenant_id = ? AND active = 1) AS products_count,
           (SELECT COUNT(*) FROM sales_offers WHERE tenant_id = ? AND active = 1) AS offers_count,
           (SELECT COUNT(*) FROM users WHERE tenant_id = ? AND active = 1 AND role != 'AGENCY_ADMIN') AS active_users_count`
      ).bind(tenantId, tenantId, tenantId, tenantId, tenantId)
    );
  }

  const batchRes = await c.env.DB.batch(batchStatements);
  const tenantRow = (batchRes[0]?.results?.[0] ?? null) as {
    id: string;
    name: string;
    currency: string;
    business_model: 'B2C' | 'B2B' | 'HYBRID';
    plan: string;
    status: string;
    logo_url: string | null;
    billing_status: string;
    trial_ends_at: string | null;
    next_billing_at: string | null;
    max_users: number;
    onboarding_dismissed: number;
  } | null;
  const kpisRow = (batchRes[1]?.results?.[0] ?? null) as {
    open_deals_count: number;
    open_pipeline_cents: number;
    weighted_forecast_cents: number;
    total_won_count: number;
    total_lost_count: number;
  } | null;
  const wonMonthRow = (batchRes[2]?.results?.[0] ?? null) as {
    won_month_count: number;
    won_month_cents: number;
  } | null;
  const tasksRow = (batchRes[3]?.results?.[0] ?? null) as {
    overdue_tasks_count: number;
    today_tasks_count: number;
    total_pending_tasks_count: number;
  } | null;
  const countsRow = (batchRes[4]?.results?.[0] ?? null) as {
    companies_count: number;
    contacts_count: number;
  } | null;
  const funnelRes = { results: batchRes[5]?.results ?? [] };
  const upcomingTasksRes = { results: batchRes[6]?.results ?? [] };
  const recentDealsRes = { results: batchRes[7]?.results ?? [] };
  const onbRow = isOwnerOrAgency
    ? ((batchRes[8]?.results?.[0] ?? null) as {
        tax_configured: number;
        wa_connected: number;
        products_count: number;
        offers_count: number;
        active_users_count: number;
      } | null)
    : null;

  const totalWon = Number(kpisRow?.total_won_count ?? 0);
  const totalLost = Number(kpisRow?.total_lost_count ?? 0);
  const totalClosed = totalWon + totalLost;
  const winRatePct =
    totalClosed > 0 ? Math.round((totalWon / totalClosed) * 1000) / 10 : 0;

  const onboardingSteps = isOwnerOrAgency
    ? [
        {
          id: 'brand_tax',
          title: 'Configura tu régimen fiscal (IGV) y marca',
          description:
            'Define RUS/RER/MYPE/General y sube tu logo para reportes y rótulos.',
          completed:
            Number(onbRow?.tax_configured ?? 0) === 1 ||
            Boolean(tenantRow?.logo_url),
          route: '/profitability',
          cta: 'Configurar',
        },
        {
          id: 'whatsapp',
          title: 'Conecta tu WhatsApp Cloud API',
          description:
            'Recibe mensajes en tiempo real, notas de voz y dispara plantillas Meta.',
          completed: Number(onbRow?.wa_connected ?? 0) > 0,
          route: '/settings/channels',
          cta: 'Conectar canal',
        },
        {
          id: 'catalog_offers',
          title: 'Carga tus productos y primera oferta',
          description:
            'Registra variantes SKU y tus packs/combos para medir margen real.',
          completed:
            Number(onbRow?.products_count ?? 0) > 0 &&
            Number(onbRow?.offers_count ?? 0) > 0,
          route: '/profitability/products',
          cta: 'Cargar catálogo',
        },
        {
          id: 'team',
          title: 'Invita a tu equipo de asesores',
          description:
            'Crea usuarios con permisos aislados para responder y cerrar pedidos.',
          completed: Number(onbRow?.active_users_count ?? 0) >= 2,
          route: '/settings/team',
          cta: 'Gestionar equipo',
        },
        {
          id: 'first_sale',
          title: 'Registra tu primera venta ganada',
          description:
            'Cierra un negocio con oferta para activar entregas, rótulos y rentabilidad.',
          completed: totalWon > 0,
          route: '/pipeline',
          cta: 'Ir al Embudo',
        },
      ]
    : [];

  const completedSteps = onboardingSteps.filter((s) => s.completed).length;
  const dueDate =
    tenantRow?.status === 'trial'
      ? tenantRow?.trial_ends_at
      : tenantRow?.next_billing_at;

  return c.json({
    currency: tenantRow?.currency ?? 'USD',
    business_model: tenantRow?.business_model ?? 'B2C',
    subscription: tenantRow
      ? {
          plan: tenantRow.plan,
          status: tenantRow.status,
          billing_status: tenantRow.billing_status ?? 'current',
          trial_ends_at: tenantRow.trial_ends_at ?? null,
          next_billing_at: tenantRow.next_billing_at ?? null,
          days_until_due: computeDaysUntilIsoDate(dueDate),
          active_users: Number(onbRow?.active_users_count ?? 0),
          max_users: Number(tenantRow.max_users ?? 5),
        }
      : null,
    onboarding: isOwnerOrAgency
      ? {
          dismissed: Number(tenantRow?.onboarding_dismissed ?? 0) === 1,
          completed_count: completedSteps,
          total_count: onboardingSteps.length,
          progress_pct: Math.round(
            (completedSteps / Math.max(1, onboardingSteps.length)) * 100
          ),
          steps: onboardingSteps,
        }
      : null,
    kpis: {
      open_deals_count: Number(kpisRow?.open_deals_count ?? 0),
      open_pipeline_cents: Number(kpisRow?.open_pipeline_cents ?? 0),
      weighted_forecast_cents: Number(kpisRow?.weighted_forecast_cents ?? 0),
      won_month_count: Number(wonMonthRow?.won_month_count ?? 0),
      won_month_cents: Number(wonMonthRow?.won_month_cents ?? 0),
      win_rate_pct: winRatePct,
      overdue_tasks_count: Number(tasksRow?.overdue_tasks_count ?? 0),
      today_tasks_count: Number(tasksRow?.today_tasks_count ?? 0),
      total_pending_tasks_count: Number(tasksRow?.total_pending_tasks_count ?? 0),
      companies_count: Number(countsRow?.companies_count ?? 0),
      contacts_count: Number(countsRow?.contacts_count ?? 0),
    },
    funnel: funnelRes.results,
    upcoming_tasks: upcomingTasksRes.results,
    recent_deals: recentDealsRes.results,
  });
});

dashboardRoutes.post(
  '/onboarding/dismiss',
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    await c.env.DB.prepare(
      `UPDATE tenants SET onboarding_dismissed = 1, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(tenantId)
      .run();
    return c.json({ ok: true });
  }
);
