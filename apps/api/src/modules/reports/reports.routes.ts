import { Hono } from 'hono';
import {
  listAuditCandidates,
  listRecentAiCommercialAudits,
  runAiCommercialAudit,
} from '../../lib/ai-commercial-audit';
import { resolveTenantAiSuiteAccess } from '../../lib/ai-preseller';
import { getTenantAiQuotaStatus } from '../../lib/enton-ai';
import {
  computeConversationSlaState,
  loadTenantSlaConfig,
} from '../../lib/sla-business-hours';
import {
  requireAuth,
  requireModule,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

function formatMoneyPlain(cents: number, currency: string): string {
  const value = (cents / 100).toLocaleString('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${currency} ${value}`;
}

function isoDateDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function parseSqlTimestampMs(ts: string | null | undefined): number | null {
  if (!ts) return null;
  const normalized = ts.includes('T') ? ts : ts.replace(' ', 'T') + 'Z';
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Calcula tiempo promedio de primera respuesta (SLA en minutos) global y por asesor
 * a partir del primer mensaje entrante y el primer mensaje saliente posterior de cada conversación.
 */
async function computeFirstResponseSla(
  db: D1Database,
  tenantId: string,
  fromDate?: string,
  toDate?: string,
  restrictUserId?: string
): Promise<{
  globalAvgMinutes: number | null;
  measuredConversations: number;
  byRep: Map<string, { avgMinutes: number; count: number }>;
}> {
  const whereParts = ["tenant_id = ?", "direction IN ('inbound', 'outbound')"];
  const params: unknown[] = [tenantId];
  if (fromDate) {
    whereParts.push('substr(created_at, 1, 10) >= ?');
    params.push(fromDate);
  }
  if (toDate) {
    whereParts.push('substr(created_at, 1, 10) <= ?');
    params.push(toDate);
  }

  const { results } = await db
    .prepare(
      `SELECT conversation_id, direction, sender_user_id, created_at
       FROM messages
       WHERE ${whereParts.join(' AND ')}
       ORDER BY conversation_id ASC, created_at ASC`
    )
    .bind(...params)
    .all<{
      conversation_id: string;
      direction: string;
      sender_user_id: string | null;
      created_at: string;
    }>();

  const firstInbound = new Map<string, number>();
  const firstOutbound = new Map<
    string,
    { ms: number; userId: string | null }
  >();

  for (const row of results) {
    const ms = parseSqlTimestampMs(row.created_at);
    if (ms === null) continue;
    if (row.direction === 'inbound') {
      if (!firstInbound.has(row.conversation_id)) {
        firstInbound.set(row.conversation_id, ms);
      }
    } else if (row.direction === 'outbound') {
      const inMs = firstInbound.get(row.conversation_id);
      if (inMs !== undefined && ms >= inMs && !firstOutbound.has(row.conversation_id)) {
        firstOutbound.set(row.conversation_id, {
          ms,
          userId: row.sender_user_id,
        });
      }
    }
  }

  const allDiffs: number[] = [];
  const repBuckets = new Map<string, number[]>();

  for (const [convId, out] of firstOutbound.entries()) {
    if (restrictUserId && out.userId !== restrictUserId) continue;
    const inMs = firstInbound.get(convId);
    if (inMs === undefined) continue;
    const diffMin = Math.max(0, Math.round(((out.ms - inMs) / 60000) * 10) / 10);
    allDiffs.push(diffMin);
    if (out.userId) {
      const arr = repBuckets.get(out.userId) ?? [];
      arr.push(diffMin);
      repBuckets.set(out.userId, arr);
    }
  }

  const byRep = new Map<string, { avgMinutes: number; count: number }>();
  for (const [uid, arr] of repBuckets.entries()) {
    const avg =
      Math.round((arr.reduce((s, v) => s + v, 0) / arr.length) * 10) / 10;
    byRep.set(uid, { avgMinutes: avg, count: arr.length });
  }

  const globalAvgMinutes =
    allDiffs.length > 0
      ? Math.round(
          (allDiffs.reduce((s, v) => s + v, 0) / allDiffs.length) * 10
        ) / 10
      : null;

  return {
    globalAvgMinutes,
    measuredConversations: allDiffs.length,
    byRep,
  };
}

export const reportsRoutes = new Hono<AppEnv>();

reportsRoutes.use('*', requireAuth, requireTenantContext, requireModule('reports'));

/**
 * 1. REPORTE DIARIO (Corte del Día · Hoy / Ayer / Fecha específica)
 *    Incluye resumen formateado listo para copiar a WhatsApp gerencial.
 */
reportsRoutes.get('/daily', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const dateParam = c.req.query('date')?.trim();
  const targetDate =
    dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)
      ? dateParam
      : new Date().toISOString().slice(0, 10);

  const repFilterContacts = repRestricted ? ' AND owner_id = ?' : '';
  const repFilterDeals = repRestricted ? ' AND owner_id = ?' : '';
  const repFilterActivities = repRestricted ? ' AND assigned_to_user_id = ?' : '';
  const repFilterAppts = repRestricted ? ' AND assigned_to_user_id = ?' : '';
  const repFilterConv = repRestricted ? ' AND assigned_to_user_id = ?' : '';
  const repParam = repRestricted ? [user.userId] : [];

  const enabledMods = c.get('tenantEnabledModules') ?? [];
  const activeAddons = c.get('tenantActiveAddons') ?? [];
  const activeExts = c.get('tenantActiveExtensions') ?? [];
  const profitabilityEnabled =
    user.role === 'AGENCY_ADMIN' ||
    enabledMods.includes('profitability') ||
    activeAddons.includes('addon_profitability') ||
    activeExts.includes('ext_entongrowth');
  const canSeeProfit =
    user.role === 'AGENCY_ADMIN' || user.role === 'CLIENT_OWNER';

  const dailyBatch: D1PreparedStatement[] = [
    c.env.DB.prepare(
      'SELECT id, name, currency, logo_url, brand_primary, brand_secondary FROM tenants WHERE id = ?'
    ).bind(tenantId),
    c.env.DB.prepare(
      `SELECT source, COUNT(*) AS count
       FROM contacts
       WHERE tenant_id = ? AND deleted_at IS NULL AND substr(created_at, 1, 10) = ?${repFilterContacts}
       GROUP BY source
       ORDER BY count DESC`
    ).bind(tenantId, targetDate, ...repParam),
    c.env.DB.prepare(
      `SELECT
         COUNT(CASE WHEN m.direction = 'inbound' THEN 1 END) AS inbound_count,
         COUNT(CASE WHEN m.direction = 'outbound' THEN 1 END) AS outbound_count,
         COUNT(DISTINCT m.conversation_id) AS conversations_touched
       FROM messages m
       JOIN conversations cv ON cv.id = m.conversation_id AND cv.tenant_id = m.tenant_id
       WHERE m.tenant_id = ? AND substr(m.created_at, 1, 10) = ?${repRestricted ? ' AND cv.assigned_to_user_id = ?' : ''}`
    ).bind(tenantId, targetDate, ...repParam),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS open_unanswered_count
       FROM conversations
       WHERE tenant_id = ? AND status = 'open' AND unread_count > 0${repFilterConv}`
    ).bind(tenantId, ...repParam),
    c.env.DB.prepare(
      `SELECT
         COUNT(CASE WHEN type = 'task' AND substr(COALESCE(completed_at, ''), 1, 10) = ? THEN 1 END) AS tasks_completed_today,
         COUNT(CASE WHEN type = 'task' AND completed_at IS NULL AND substr(COALESCE(due_at, ''), 1, 10) = ? THEN 1 END) AS tasks_due_today_pending,
         COUNT(CASE WHEN type = 'task' AND completed_at IS NULL AND due_at IS NOT NULL AND substr(due_at, 1, 10) < ? THEN 1 END) AS tasks_overdue_count,
         COUNT(CASE WHEN type IN ('call','meeting','whatsapp','email','note') AND substr(created_at, 1, 10) = ? THEN 1 END) AS logged_activities_today
       FROM activities
       WHERE tenant_id = ?${repFilterActivities}`
    ).bind(targetDate, targetDate, targetDate, targetDate, tenantId, ...repParam),
    c.env.DB.prepare(
      `SELECT
         COUNT(*) AS total,
         COUNT(CASE WHEN status = 'completed' THEN 1 END) AS completed,
         COUNT(CASE WHEN status = 'no_show' THEN 1 END) AS no_show,
         COUNT(CASE WHEN status = 'confirmed' THEN 1 END) AS confirmed,
         COUNT(CASE WHEN status = 'scheduled' THEN 1 END) AS scheduled,
         COUNT(CASE WHEN status = 'cancelled' THEN 1 END) AS cancelled
       FROM appointments
       WHERE tenant_id = ? AND substr(starts_at, 1, 10) = ?${repFilterAppts}`
    ).bind(tenantId, targetDate, ...repParam),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS count, COALESCE(SUM(amount_cents), 0) AS amount_cents
       FROM deals
       WHERE tenant_id = ? AND deleted_at IS NULL AND substr(created_at, 1, 10) = ?${repFilterDeals}`
    ).bind(tenantId, targetDate, ...repParam),
    c.env.DB.prepare(
      `SELECT
         COUNT(CASE WHEN status = 'won' THEN 1 END) AS won_count,
         COALESCE(SUM(CASE WHEN status = 'won' THEN amount_cents ELSE 0 END), 0) AS won_cents,
         COUNT(CASE WHEN status = 'lost' THEN 1 END) AS lost_count,
         COALESCE(SUM(CASE WHEN status = 'lost' THEN amount_cents ELSE 0 END), 0) AS lost_cents
       FROM deals
       WHERE tenant_id = ? AND deleted_at IS NULL
         AND status IN ('won', 'lost')
         AND substr(COALESCE(closed_at, updated_at), 1, 10) = ?${repFilterDeals}`
    ).bind(tenantId, targetDate, ...repParam),
    c.env.DB.prepare(
      `SELECT COALESCE(NULLIF(TRIM(lost_reason), ''), 'Sin especificar') AS reason,
              COUNT(*) AS count,
              COALESCE(SUM(amount_cents), 0) AS lost_cents
       FROM deals
       WHERE tenant_id = ? AND deleted_at IS NULL AND status = 'lost'
         AND substr(COALESCE(closed_at, updated_at), 1, 10) = ?${repFilterDeals}
       GROUP BY reason
       ORDER BY count DESC`
    ).bind(tenantId, targetDate, ...repParam),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS count, COALESCE(SUM(dp.amount_cents), 0) AS amount_cents
       FROM deal_payments dp
       JOIN deals d ON d.id = dp.deal_id AND d.tenant_id = dp.tenant_id
       WHERE dp.tenant_id = ? AND substr(dp.paid_at, 1, 10) = ?${repRestricted ? ' AND d.owner_id = ?' : ''}`
    ).bind(tenantId, targetDate, ...repParam),
    c.env.DB.prepare(
      repRestricted
        ? `SELECT id, name, role_label FROM users WHERE tenant_id = ? AND id = ?`
        : `SELECT id, name, role_label FROM users WHERE tenant_id = ? AND active = 1 ORDER BY name ASC`
    ).bind(...(repRestricted ? [tenantId, user.userId] : [tenantId])),
    c.env.DB.prepare(
      `SELECT owner_id AS user_id, COUNT(*) AS count
       FROM contacts
       WHERE tenant_id = ? AND deleted_at IS NULL AND substr(created_at, 1, 10) = ? AND owner_id IS NOT NULL
       GROUP BY owner_id`
    ).bind(tenantId, targetDate),
    c.env.DB.prepare(
      `SELECT sender_user_id AS user_id, COUNT(*) AS count
       FROM messages
       WHERE tenant_id = ? AND direction = 'outbound' AND substr(created_at, 1, 10) = ? AND sender_user_id IS NOT NULL
       GROUP BY sender_user_id`
    ).bind(tenantId, targetDate),
    c.env.DB.prepare(
      `SELECT COALESCE(assigned_to_user_id, actor_user_id) AS user_id,
              COUNT(CASE WHEN type = 'task' AND substr(COALESCE(completed_at, ''), 1, 10) = ? THEN 1 END) AS tasks_done,
              COUNT(CASE WHEN type != 'task' AND type != 'system_event' AND substr(created_at, 1, 10) = ? THEN 1 END) AS activities_logged
       FROM activities
       WHERE tenant_id = ?
       GROUP BY COALESCE(assigned_to_user_id, actor_user_id)`
    ).bind(targetDate, targetDate, tenantId),
    c.env.DB.prepare(
      `SELECT assigned_to_user_id AS user_id, COUNT(*) AS count
       FROM appointments
       WHERE tenant_id = ? AND substr(starts_at, 1, 10) = ? AND assigned_to_user_id IS NOT NULL
       GROUP BY assigned_to_user_id`
    ).bind(tenantId, targetDate),
    c.env.DB.prepare(
      `SELECT owner_id AS user_id, COUNT(*) AS won_count, COALESCE(SUM(amount_cents), 0) AS won_cents
       FROM deals
       WHERE tenant_id = ? AND deleted_at IS NULL AND status = 'won'
         AND substr(COALESCE(closed_at, updated_at), 1, 10) = ? AND owner_id IS NOT NULL
       GROUP BY owner_id`
    ).bind(tenantId, targetDate),
    c.env.DB.prepare(
      `SELECT d.owner_id AS user_id, COALESCE(SUM(dp.amount_cents), 0) AS collected_cents
       FROM deal_payments dp
       JOIN deals d ON d.id = dp.deal_id AND d.tenant_id = dp.tenant_id
       WHERE dp.tenant_id = ? AND substr(dp.paid_at, 1, 10) = ? AND d.owner_id IS NOT NULL
       GROUP BY d.owner_id`
    ).bind(tenantId, targetDate),
    c.env.DB.prepare(
      `SELECT d.id, d.title, d.amount_cents, d.currency, d.source,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
              u.name AS owner_name
       FROM deals d
       LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
       LEFT JOIN users u ON u.id = d.owner_id
       WHERE d.tenant_id = ? AND d.deleted_at IS NULL AND d.status = 'won'
         AND substr(COALESCE(d.closed_at, d.updated_at), 1, 10) = ?${repFilterDeals}
       ORDER BY d.amount_cents DESC
       LIMIT 20`
    ).bind(tenantId, targetDate, ...repParam),
  ];

  if (profitabilityEnabled) {
    dailyBatch.push(
      c.env.DB.prepare(
        `SELECT COUNT(*) AS delivered_count,
                COALESCE(SUM(dos.gross_revenue_cents), 0) AS gross_revenue_cents,
                COALESCE(SUM(dos.net_revenue_cents), 0) AS net_revenue_cents,
                COALESCE(SUM(dos.igv_net_payable_cents), 0) AS igv_net_payable_cents,
                COALESCE(SUM(dos.cogs_net_cents), 0) AS cogs_net_cents,
                COALESCE(SUM(dos.shipping_cents), 0) AS shipping_cents,
                COALESCE(SUM(dos.commission_cents), 0) AS commission_cents,
                COALESCE(SUM(dos.contribution_margin_cents), 0) AS contribution_margin_cents
         FROM deal_offer_sales dos
         JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
         WHERE dos.tenant_id = ?
           AND d.deleted_at IS NULL
           AND d.status = 'won'
           AND dos.fulfillment_status = 'delivered'
           AND substr(COALESCE(dos.delivered_at, dos.sold_at), 1, 10) = ?${repRestricted ? ' AND d.owner_id = ?' : ''}`
      ).bind(tenantId, targetDate, ...repParam),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS returned_count,
                COALESCE(SUM(dos.return_shipping_loss_cents), 0) AS return_shipping_loss_cents
         FROM deal_offer_sales dos
         JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
         WHERE dos.tenant_id = ?
           AND d.deleted_at IS NULL
           AND dos.fulfillment_status = 'returned'
           AND substr(COALESCE(dos.returned_at, dos.sold_at), 1, 10) = ?${repRestricted ? ' AND d.owner_id = ?' : ''}`
      ).bind(tenantId, targetDate, ...repParam),
      c.env.DB.prepare(
        `SELECT pv.id, pv.sku, pv.variant_label, pv.stock_qty, pv.low_stock_threshold,
                p.name AS product_name
         FROM product_variants pv
         JOIN products p ON p.id = pv.product_id AND p.tenant_id = pv.tenant_id
         WHERE pv.tenant_id = ?
           AND p.active = 1
           AND pv.active = 1
           AND p.track_inventory = 1
           AND pv.stock_qty <= pv.low_stock_threshold
         ORDER BY pv.stock_qty ASC, pv.sku ASC
         LIMIT 5`
      ).bind(tenantId)
    );
  }

  const dailyBatchRes = await c.env.DB.batch(dailyBatch);
  const tenantRow = (dailyBatchRes[0]?.results?.[0] ?? null) as {
    id: string;
    name: string;
    currency: string;
    logo_url: string | null;
    brand_primary: string;
    brand_secondary: string;
  } | null;
  const leadsBySourceRes = {
    results: (dailyBatchRes[1]?.results ?? []) as Array<{
      source: string;
      count: number;
    }>,
  };
  const messagesRow = (dailyBatchRes[2]?.results?.[0] ?? null) as {
    inbound_count: number;
    outbound_count: number;
    conversations_touched: number;
  } | null;
  const unansweredRow = (dailyBatchRes[3]?.results?.[0] ?? null) as {
    open_unanswered_count: number;
  } | null;
  const tasksRow = (dailyBatchRes[4]?.results?.[0] ?? null) as {
    tasks_completed_today: number;
    tasks_due_today_pending: number;
    tasks_overdue_count: number;
    logged_activities_today: number;
  } | null;
  const apptsRow = (dailyBatchRes[5]?.results?.[0] ?? null) as {
    total: number;
    completed: number;
    no_show: number;
    confirmed: number;
    scheduled: number;
    cancelled: number;
  } | null;
  const dealsCreatedRow = (dailyBatchRes[6]?.results?.[0] ?? null) as {
    count: number;
    amount_cents: number;
  } | null;
  const dealsClosedRow = (dailyBatchRes[7]?.results?.[0] ?? null) as {
    won_count: number;
    won_cents: number;
    lost_count: number;
    lost_cents: number;
  } | null;
  const lostReasonsTodayRes = {
    results: (dailyBatchRes[8]?.results ?? []) as Array<{
      reason: string;
      count: number;
      lost_cents: number;
    }>,
  };
  const paymentsRow = (dailyBatchRes[9]?.results?.[0] ?? null) as {
    count: number;
    amount_cents: number;
  } | null;
  const usersRes = {
    results: (dailyBatchRes[10]?.results ?? []) as Array<{
      id: string;
      name: string;
      role_label: string;
    }>,
  };
  const repLeadsRes = {
    results: (dailyBatchRes[11]?.results ?? []) as Array<{
      user_id: string;
      count: number;
    }>,
  };
  const repMsgsRes = {
    results: (dailyBatchRes[12]?.results ?? []) as Array<{
      user_id: string;
      count: number;
    }>,
  };
  const repTasksRes = {
    results: (dailyBatchRes[13]?.results ?? []) as Array<{
      user_id: string | null;
      tasks_done: number;
      activities_logged: number;
    }>,
  };
  const repApptsRes = {
    results: (dailyBatchRes[14]?.results ?? []) as Array<{
      user_id: string;
      count: number;
    }>,
  };
  const repDealsWonRes = {
    results: (dailyBatchRes[15]?.results ?? []) as Array<{
      user_id: string;
      won_count: number;
      won_cents: number;
    }>,
  };
  const repPaymentsRes = {
    results: (dailyBatchRes[16]?.results ?? []) as Array<{
      user_id: string;
      collected_cents: number;
    }>,
  };
  const wonDealsListRes = {
    results: (dailyBatchRes[17]?.results ?? []) as Array<Record<string, unknown>>,
  };
  const profitDeliveredRow = profitabilityEnabled
    ? ((dailyBatchRes[18]?.results?.[0] ?? null) as {
        delivered_count: number;
        gross_revenue_cents: number;
        net_revenue_cents: number;
        igv_net_payable_cents: number;
        cogs_net_cents: number;
        shipping_cents: number;
        commission_cents: number;
        contribution_margin_cents: number;
      } | null)
    : null;
  const profitReturnedRow = profitabilityEnabled
    ? ((dailyBatchRes[19]?.results?.[0] ?? null) as {
        returned_count: number;
        return_shipping_loss_cents: number;
      } | null)
    : null;
  const lowStockVariantsRes = {
    results: profitabilityEnabled
      ? ((dailyBatchRes[20]?.results ?? []) as Array<{
          id: string;
          sku: string;
          variant_label: string;
          stock_qty: number;
          low_stock_threshold: number;
          product_name: string;
        }>)
      : [],
  };

  const leadsMap = new Map(repLeadsRes.results.map((r) => [r.user_id, Number(r.count)]));
  const msgsMap = new Map(repMsgsRes.results.map((r) => [r.user_id, Number(r.count)]));
  const tasksMap = new Map(
    repTasksRes.results
      .filter((r) => r.user_id)
      .map((r) => [
        String(r.user_id),
        {
          tasks_done: Number(r.tasks_done ?? 0),
          activities_logged: Number(r.activities_logged ?? 0),
        },
      ])
  );
  const apptsMap = new Map(repApptsRes.results.map((r) => [r.user_id, Number(r.count)]));
  const wonMap = new Map(
    repDealsWonRes.results.map((r) => [
      r.user_id,
      { won_count: Number(r.won_count), won_cents: Number(r.won_cents) },
    ])
  );
  const payMap = new Map(
    repPaymentsRes.results.map((r) => [r.user_id, Number(r.collected_cents)])
  );

  const byRep = usersRes.results.map((u) => {
    const tInfo = tasksMap.get(u.id);
    const wInfo = wonMap.get(u.id);
    return {
      user_id: u.id,
      name: u.name,
      role_label: u.role_label,
      leads_assigned: leadsMap.get(u.id) ?? 0,
      messages_sent: msgsMap.get(u.id) ?? 0,
      tasks_completed: tInfo?.tasks_done ?? 0,
      activities_logged: tInfo?.activities_logged ?? 0,
      appointments_today: apptsMap.get(u.id) ?? 0,
      deals_won: wInfo?.won_count ?? 0,
      won_cents: wInfo?.won_cents ?? 0,
      collected_cents: payMap.get(u.id) ?? 0,
    };
  });

  const currency = tenantRow?.currency ?? 'USD';
  const leadsTotal = leadsBySourceRes.results.reduce(
    (s, r) => s + Number(r.count ?? 0),
    0
  );
  const wonCents = Number(dealsClosedRow?.won_cents ?? 0);
  const collectedCents = Number(paymentsRow?.amount_cents ?? 0);

  const summaryLines = [
    `📊 *REPORTE DIARIO — ${tenantRow?.name ?? 'CRM'}* (${targetDate})`,
    `• Leads nuevos hoy: *${leadsTotal}*`,
    `• Mensajes recibidos / respondidos: *${Number(messagesRow?.inbound_count ?? 0)}* / *${Number(messagesRow?.outbound_count ?? 0)}* (pendientes sin leer: ${Number(unansweredRow?.open_unanswered_count ?? 0)})`,
    `• Ventas ganadas hoy: *${Number(dealsClosedRow?.won_count ?? 0)}* (${formatMoneyPlain(wonCents, currency)})`,
    `• Ventas perdidas hoy: *${Number(dealsClosedRow?.lost_count ?? 0)}*`,
    `• Caja cobrada hoy (abonos/pagos): *${formatMoneyPlain(collectedCents, currency)}* (${Number(paymentsRow?.count ?? 0)} pagos)`,
    `• Citas de hoy: *${Number(apptsRow?.total ?? 0)}* (Asistieron: ${Number(apptsRow?.completed ?? 0)} · No-Show: ${Number(apptsRow?.no_show ?? 0)})`,
    `• Tareas completadas hoy: *${Number(tasksRow?.tasks_completed_today ?? 0)}* (Vencidas acumuladas: ${Number(tasksRow?.tasks_overdue_count ?? 0)})`,
  ];

  const profDeliveredCount = Number(profitDeliveredRow?.delivered_count ?? 0);
  const profReturnedCount = Number(profitReturnedRow?.returned_count ?? 0);
  const profGrossCents = Number(profitDeliveredRow?.gross_revenue_cents ?? 0);
  const profNetRevCents = Number(profitDeliveredRow?.net_revenue_cents ?? 0);
  const profIgvNetCents = Number(profitDeliveredRow?.igv_net_payable_cents ?? 0);
  const profCogsNetCents = Number(profitDeliveredRow?.cogs_net_cents ?? 0);
  const profShippingCents = Number(profitDeliveredRow?.shipping_cents ?? 0);
  const profCommissionCents = Number(profitDeliveredRow?.commission_cents ?? 0);
  const profContribCents = Number(
    profitDeliveredRow?.contribution_margin_cents ?? 0
  );
  const profReturnLossCents = Number(
    profitReturnedRow?.return_shipping_loss_cents ?? 0
  );
  const profNetOperatingCents = profContribCents - profReturnLossCents;
  const lowStockVariants = (lowStockVariantsRes.results ?? []).map((v) => ({
    id: v.id,
    sku: v.sku,
    product_name: v.product_name,
    variant_label: v.variant_label,
    stock_qty: Number(v.stock_qty ?? 0),
    low_stock_threshold: Number(v.low_stock_threshold ?? 5),
  }));

  const profitabilityToday = profitabilityEnabled
    ? {
        enabled: true,
        can_see_financials: canSeeProfit,
        delivered_count: profDeliveredCount,
        returned_count: profReturnedCount,
        gross_revenue_cents: canSeeProfit ? profGrossCents : null,
        net_revenue_cents: canSeeProfit ? profNetRevCents : null,
        igv_net_payable_cents: canSeeProfit ? profIgvNetCents : null,
        cogs_net_cents: canSeeProfit ? profCogsNetCents : null,
        shipping_cents: canSeeProfit ? profShippingCents : null,
        commission_cents: canSeeProfit ? profCommissionCents : null,
        return_shipping_loss_cents: canSeeProfit ? profReturnLossCents : null,
        contribution_margin_cents: canSeeProfit ? profContribCents : null,
        net_operating_profit_cents: canSeeProfit ? profNetOperatingCents : null,
        low_stock_variants: lowStockVariants,
      }
    : null;

  if (
    profitabilityEnabled &&
    canSeeProfit &&
    (profDeliveredCount > 0 || profReturnedCount > 0)
  ) {
    summaryLines.push(
      '',
      '💰 *Rentabilidad operativa del día:*',
      `• Pedidos entregados: *${profDeliveredCount}* · Devueltos: *${profReturnedCount}*`,
      `• Utilidad operativa neta (post-IGV y costos): *${formatMoneyPlain(profNetOperatingCents, currency)}* (IGV neto: ${formatMoneyPlain(profIgvNetCents, currency)} · Costo SKU: ${formatMoneyPlain(profCogsNetCents, currency)}${profReturnLossCents > 0 ? ` · Flete perdido: ${formatMoneyPlain(profReturnLossCents, currency)}` : ''})`
    );
  }

  if (profitabilityEnabled && lowStockVariants.length > 0) {
    summaryLines.push(
      '',
      '⚠️ *Variantes con stock bajo:*',
      ...lowStockVariants.map(
        (v) =>
          `- ${v.product_name} · ${v.variant_label} (${v.sku}): *${v.stock_qty} disp.* (mín. ${v.low_stock_threshold})`
      )
    );
  }

  if (byRep.length > 0) {
    summaryLines.push('', '👥 *Resumen por asesor:*');
    for (const r of byRep) {
      summaryLines.push(
        `- ${r.name}: ${r.leads_assigned} leads · ${r.messages_sent} msgs · ${r.deals_won} ganadas (${formatMoneyPlain(r.won_cents, currency)}) · Cobrado ${formatMoneyPlain(r.collected_cents, currency)}`
      );
    }
  }

  return c.json({
    date: targetDate,
    currency,
    tenant_name: tenantRow?.name ?? '',
    kpis: {
      leads_new_count: leadsTotal,
      messages_inbound_count: Number(messagesRow?.inbound_count ?? 0),
      messages_outbound_count: Number(messagesRow?.outbound_count ?? 0),
      conversations_touched_count: Number(messagesRow?.conversations_touched ?? 0),
      open_unanswered_count: Number(unansweredRow?.open_unanswered_count ?? 0),
      tasks_completed_today: Number(tasksRow?.tasks_completed_today ?? 0),
      tasks_due_today_pending: Number(tasksRow?.tasks_due_today_pending ?? 0),
      tasks_overdue_count: Number(tasksRow?.tasks_overdue_count ?? 0),
      logged_activities_today: Number(tasksRow?.logged_activities_today ?? 0),
      appointments_total: Number(apptsRow?.total ?? 0),
      appointments_completed: Number(apptsRow?.completed ?? 0),
      appointments_no_show: Number(apptsRow?.no_show ?? 0),
      appointments_confirmed: Number(apptsRow?.confirmed ?? 0),
      appointments_scheduled: Number(apptsRow?.scheduled ?? 0),
      deals_created_count: Number(dealsCreatedRow?.count ?? 0),
      deals_created_cents: Number(dealsCreatedRow?.amount_cents ?? 0),
      deals_won_count: Number(dealsClosedRow?.won_count ?? 0),
      deals_won_cents: wonCents,
      deals_lost_count: Number(dealsClosedRow?.lost_count ?? 0),
      deals_lost_cents: Number(dealsClosedRow?.lost_cents ?? 0),
      payments_collected_count: Number(paymentsRow?.count ?? 0),
      payments_collected_cents: collectedCents,
    },
    profitability_today: profitabilityToday,
    leads_by_source: leadsBySourceRes.results,
    lost_reasons_today: lostReasonsTodayRes.results,
    won_deals_today: wonDealsListRes.results,
    by_rep: byRep,
    whatsapp_summary: summaryLines.join('\n'),
  });
});

/**
 * 2. REPORTE OPERACIONAL (Tiempo Real: SLA, Cuellos de Botella, Estancados, Sin Seguimiento y Carga por Asesor)
 */
reportsRoutes.get('/operational', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const todayPrefix = new Date().toISOString().slice(0, 10);
  const thirtyDaysAgo = isoDateDaysAgo(30);
  const repParam = repRestricted ? [user.userId] : [];

  const [
    tenantRow,
    sla,
    waitingConvRes,
    uncontactedLeadsRes,
    rottingDealsRes,
    dealsNoTaskRes,
    usersRes,
    workloadLeadsRes,
    workloadConvsRes,
    workloadDealsRes,
    workloadTasksRes,
    apptsStatsRow,
    apptsByRepRes,
  ] = await Promise.all([
    c.env.DB.prepare('SELECT id, name, currency FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ id: string; name: string; currency: string }>(),
    computeFirstResponseSla(
      c.env.DB,
      tenantId,
      thirtyDaysAgo,
      undefined,
      repRestricted ? user.userId : undefined
    ),
    c.env.DB.prepare(
      `SELECT cv.id, cv.channel, cv.unread_count, cv.last_message_preview,
              cv.last_inbound_at, cv.last_message_at, cv.assigned_to_user_id,
              TRIM(ct.first_name || ' ' || ct.last_name) AS contact_name,
              ct.phone AS contact_phone,
              ct.whatsapp_username AS contact_whatsapp_username,
              ct.whatsapp_bsuid AS contact_whatsapp_bsuid,
              u.name AS assigned_to_name,
              CAST(ROUND((julianday('now') - julianday(COALESCE(cv.last_inbound_at, cv.last_message_at))) * 1440) AS INTEGER) AS waiting_minutes
       FROM conversations cv
       JOIN contacts ct ON ct.id = cv.contact_id AND ct.tenant_id = cv.tenant_id
       LEFT JOIN users u ON u.id = cv.assigned_to_user_id
       WHERE cv.tenant_id = ? AND cv.status = 'open' AND cv.unread_count > 0${repRestricted ? ' AND cv.assigned_to_user_id = ?' : ''}
       ORDER BY waiting_minutes DESC
       LIMIT 25`
    )
      .bind(tenantId, ...repParam)
      .all(),
    c.env.DB.prepare(
      `SELECT ct.id,
              TRIM(ct.first_name || ' ' || ct.last_name) AS contact_name,
              ct.phone, ct.whatsapp_username, ct.whatsapp_bsuid, ct.email, ct.source, ct.utm_campaign, ct.created_at,
              u.name AS owner_name,
              CAST(ROUND((julianday('now') - julianday(ct.created_at)) * 24, 1) AS REAL) AS hours_waiting
       FROM contacts ct
       LEFT JOIN users u ON u.id = ct.owner_id
       WHERE ct.tenant_id = ? AND ct.deleted_at IS NULL
         AND ct.lifecycle_stage = 'lead'
         AND substr(ct.created_at, 1, 10) >= ?
         AND NOT EXISTS (
           SELECT 1 FROM activities a
           WHERE a.tenant_id = ct.tenant_id AND a.contact_id = ct.id AND a.type != 'system_event'
         )
         AND NOT EXISTS (
           SELECT 1 FROM messages m
           JOIN conversations cv ON cv.id = m.conversation_id AND cv.tenant_id = m.tenant_id
           WHERE m.tenant_id = ct.tenant_id AND cv.contact_id = ct.id AND m.direction = 'outbound'
         )${repRestricted ? ' AND ct.owner_id = ?' : ''}
       ORDER BY ct.created_at ASC
       LIMIT 25`
    )
      .bind(tenantId, thirtyDaysAgo, ...repParam)
      .all(),
    c.env.DB.prepare(
      `SELECT d.id, d.title, d.amount_cents, d.currency, d.owner_id,
              COALESCE(d.stage_entered_at, d.updated_at) AS stage_entered_at,
              ps.name AS stage_name, ps.color AS stage_color, ps.rotting_days,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
              u.name AS owner_name,
              CAST(julianday('now') - julianday(COALESCE(d.stage_entered_at, d.updated_at)) AS INTEGER) AS days_in_stage
       FROM deals d
       JOIN pipeline_stages ps ON ps.id = d.stage_id AND ps.tenant_id = d.tenant_id
       LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
       LEFT JOIN users u ON u.id = d.owner_id
       WHERE d.tenant_id = ? AND d.deleted_at IS NULL AND d.status = 'open'
         AND ps.rotting_days > 0
         AND (julianday('now') - julianday(COALESCE(d.stage_entered_at, d.updated_at))) >= ps.rotting_days${repRestricted ? ' AND d.owner_id = ?' : ''}
       ORDER BY days_in_stage DESC
       LIMIT 30`
    )
      .bind(tenantId, ...repParam)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT d.id, d.title, d.amount_cents, d.currency, d.updated_at,
              ps.name AS stage_name, ps.color AS stage_color,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
              u.name AS owner_name
       FROM deals d
       JOIN pipeline_stages ps ON ps.id = d.stage_id AND ps.tenant_id = d.tenant_id
       LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
       LEFT JOIN users u ON u.id = d.owner_id
       WHERE d.tenant_id = ? AND d.deleted_at IS NULL AND d.status = 'open'
         AND NOT EXISTS (
           SELECT 1 FROM activities a
           WHERE a.tenant_id = d.tenant_id AND a.deal_id = d.id
             AND a.type = 'task' AND a.completed_at IS NULL
         )${repRestricted ? ' AND d.owner_id = ?' : ''}
       ORDER BY d.amount_cents DESC
       LIMIT 25`
    )
      .bind(tenantId, ...repParam)
      .all(),
    c.env.DB.prepare(
      repRestricted
        ? `SELECT id, name, role_label FROM users WHERE tenant_id = ? AND id = ?`
        : `SELECT id, name, role_label FROM users WHERE tenant_id = ? AND active = 1 ORDER BY name ASC`
    )
      .bind(...(repRestricted ? [tenantId, user.userId] : [tenantId]))
      .all<{ id: string; name: string; role_label: string }>(),
    c.env.DB.prepare(
      `SELECT owner_id AS user_id, COUNT(*) AS count
       FROM contacts
       WHERE tenant_id = ? AND deleted_at IS NULL AND lifecycle_stage IN ('lead', 'qualified') AND owner_id IS NOT NULL
       GROUP BY owner_id`
    )
      .bind(tenantId)
      .all<{ user_id: string; count: number }>(),
    c.env.DB.prepare(
      `SELECT assigned_to_user_id AS user_id,
              COUNT(*) AS open_chats,
              COALESCE(SUM(unread_count), 0) AS unread_chats
       FROM conversations
       WHERE tenant_id = ? AND status = 'open' AND assigned_to_user_id IS NOT NULL
       GROUP BY assigned_to_user_id`
    )
      .bind(tenantId)
      .all<{ user_id: string; open_chats: number; unread_chats: number }>(),
    c.env.DB.prepare(
      `SELECT d.owner_id AS user_id,
              COUNT(*) AS open_deals,
              COALESCE(SUM(d.amount_cents), 0) AS open_pipeline_cents,
              COUNT(CASE WHEN ps.rotting_days > 0 AND (julianday('now') - julianday(COALESCE(d.stage_entered_at, d.updated_at))) >= ps.rotting_days THEN 1 END) AS rotting_deals
       FROM deals d
       JOIN pipeline_stages ps ON ps.id = d.stage_id AND ps.tenant_id = d.tenant_id
       WHERE d.tenant_id = ? AND d.deleted_at IS NULL AND d.status = 'open' AND d.owner_id IS NOT NULL
       GROUP BY d.owner_id`
    )
      .bind(tenantId)
      .all<{
        user_id: string;
        open_deals: number;
        open_pipeline_cents: number;
        rotting_deals: number;
      }>(),
    c.env.DB.prepare(
      `SELECT assigned_to_user_id AS user_id,
              COUNT(CASE WHEN completed_at IS NULL THEN 1 END) AS pending_tasks,
              COUNT(CASE WHEN completed_at IS NULL AND due_at IS NOT NULL AND substr(due_at, 1, 10) < ? THEN 1 END) AS overdue_tasks
       FROM activities
       WHERE tenant_id = ? AND type = 'task' AND assigned_to_user_id IS NOT NULL
       GROUP BY assigned_to_user_id`
    )
      .bind(todayPrefix, tenantId)
      .all<{ user_id: string; pending_tasks: number; overdue_tasks: number }>(),
    c.env.DB.prepare(
      `SELECT
         COUNT(*) AS total,
         COUNT(CASE WHEN status = 'completed' THEN 1 END) AS completed,
         COUNT(CASE WHEN status = 'no_show' THEN 1 END) AS no_show,
         COUNT(CASE WHEN status = 'cancelled' THEN 1 END) AS cancelled
       FROM appointments
       WHERE tenant_id = ? AND substr(starts_at, 1, 10) >= ?${repRestricted ? ' AND assigned_to_user_id = ?' : ''}`
    )
      .bind(tenantId, thirtyDaysAgo, ...repParam)
      .first<{
        total: number;
        completed: number;
        no_show: number;
        cancelled: number;
      }>(),
    c.env.DB.prepare(
      `SELECT a.assigned_to_user_id AS user_id, u.name,
              COUNT(*) AS total,
              COUNT(CASE WHEN a.status = 'completed' THEN 1 END) AS completed,
              COUNT(CASE WHEN a.status = 'no_show' THEN 1 END) AS no_show
       FROM appointments a
       LEFT JOIN users u ON u.id = a.assigned_to_user_id
       WHERE a.tenant_id = ? AND substr(a.starts_at, 1, 10) >= ?${repRestricted ? ' AND a.assigned_to_user_id = ?' : ''}
       GROUP BY a.assigned_to_user_id, u.name`
    )
      .bind(tenantId, thirtyDaysAgo, ...repParam)
      .all(),
  ]);

  const leadsMap = new Map(workloadLeadsRes.results.map((r) => [r.user_id, Number(r.count)]));
  const convMap = new Map(workloadConvsRes.results.map((r) => [r.user_id, r]));
  const dealMap = new Map(workloadDealsRes.results.map((r) => [r.user_id, r]));
  const taskMap = new Map(workloadTasksRes.results.map((r) => [r.user_id, r]));

  const workloadByRep = usersRes.results.map((u) => {
    const cv = convMap.get(u.id);
    const dl = dealMap.get(u.id);
    const tk = taskMap.get(u.id);
    const repSla = sla.byRep.get(u.id);
    return {
      user_id: u.id,
      name: u.name,
      role_label: u.role_label,
      active_leads_count: leadsMap.get(u.id) ?? 0,
      open_conversations_count: Number(cv?.open_chats ?? 0),
      unread_messages_count: Number(cv?.unread_chats ?? 0),
      open_deals_count: Number(dl?.open_deals ?? 0),
      open_pipeline_cents: Number(dl?.open_pipeline_cents ?? 0),
      rotting_deals_count: Number(dl?.rotting_deals ?? 0),
      pending_tasks_count: Number(tk?.pending_tasks ?? 0),
      overdue_tasks_count: Number(tk?.overdue_tasks ?? 0),
      avg_first_response_minutes: repSla?.avgMinutes ?? null,
    };
  });

  const apptCompleted = Number(apptsStatsRow?.completed ?? 0);
  const apptNoShow = Number(apptsStatsRow?.no_show ?? 0);
  const apptDecided = apptCompleted + apptNoShow;

  return c.json({
    currency: tenantRow?.currency ?? 'USD',
    summary: {
      avg_first_response_minutes: sla.globalAvgMinutes,
      measured_conversations: sla.measuredConversations,
      waiting_conversations_count: waitingConvRes.results.length,
      uncontacted_leads_count: uncontactedLeadsRes.results.length,
      rotting_deals_count: rottingDealsRes.results.length,
      deals_without_next_task_count: dealsNoTaskRes.results.length,
      total_overdue_tasks_count: workloadByRep.reduce(
        (s, r) => s + r.overdue_tasks_count,
        0
      ),
    },
    waiting_conversations: waitingConvRes.results,
    uncontacted_leads: uncontactedLeadsRes.results,
    rotting_deals: rottingDealsRes.results,
    deals_without_next_task: dealsNoTaskRes.results,
    workload_by_rep: workloadByRep,
    appointments_health: {
      total_last_30d: Number(apptsStatsRow?.total ?? 0),
      completed_count: apptCompleted,
      no_show_count: apptNoShow,
      cancelled_count: Number(apptsStatsRow?.cancelled ?? 0),
      attendance_rate_pct:
        apptDecided > 0
          ? Math.round((apptCompleted / apptDecided) * 1000) / 10
          : null,
      no_show_rate_pct:
        apptDecided > 0
          ? Math.round((apptNoShow / apptDecided) * 1000) / 10
          : null,
      by_rep: apptsByRepRes.results,
    },
  });
});

/**
 * 3. REPORTE COMERCIAL Y DE ATRIBUCIÓN (Gerencial · 7d / 30d / 90d / Mes / Todo / Personalizado)
 */
reportsRoutes.get('/commercial', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const range = c.req.query('range')?.trim() || '30d';
  const customFrom = c.req.query('from')?.trim();
  const customTo = c.req.query('to')?.trim();
  const today = new Date().toISOString().slice(0, 10);

  let fromDate = isoDateDaysAgo(29);
  let toDate = today;

  if (range === '7d') {
    fromDate = isoDateDaysAgo(6);
  } else if (range === '30d') {
    fromDate = isoDateDaysAgo(29);
  } else if (range === '90d') {
    fromDate = isoDateDaysAgo(89);
  } else if (range === 'month') {
    fromDate = `${today.slice(0, 7)}-01`;
  } else if (range === 'all') {
    fromDate = '2020-01-01';
  } else if (
    range === 'custom' &&
    customFrom &&
    /^\d{4}-\d{2}-\d{2}$/.test(customFrom)
  ) {
    fromDate = customFrom;
    if (customTo && /^\d{4}-\d{2}-\d{2}$/.test(customTo)) {
      toDate = customTo;
    }
  }

  const repFilterOwner = repRestricted ? ' AND owner_id = ?' : '';
  const repParam = repRestricted ? [user.userId] : [];

  const [
    tenantRow,
    sla,
    leadsCountRow,
    dealsSummaryRow,
    collectedRow,
    trendLeadsRes,
    trendWonRes,
    trendPaymentsRes,
    usersRes,
    repLeadsRes,
    repDealsRes,
    repCollectedRes,
    attributionLeadsRes,
    attributionWonRes,
    lostReasonsRes,
    funnelRes,
  ] = await Promise.all([
    c.env.DB.prepare('SELECT id, name, currency FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ id: string; name: string; currency: string }>(),
    computeFirstResponseSla(
      c.env.DB,
      tenantId,
      fromDate,
      toDate,
      repRestricted ? user.userId : undefined
    ),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS count
       FROM contacts
       WHERE tenant_id = ? AND deleted_at IS NULL
         AND substr(created_at, 1, 10) BETWEEN ? AND ?${repFilterOwner}`
    )
      .bind(tenantId, fromDate, toDate, ...repParam)
      .first<{ count: number }>(),
    c.env.DB.prepare(
      `SELECT
         COUNT(CASE WHEN substr(created_at, 1, 10) BETWEEN ? AND ? THEN 1 END) AS deals_created,
         COUNT(CASE WHEN status = 'won' AND substr(COALESCE(closed_at, updated_at), 1, 10) BETWEEN ? AND ? THEN 1 END) AS deals_won,
         COUNT(CASE WHEN status = 'lost' AND substr(COALESCE(closed_at, updated_at), 1, 10) BETWEEN ? AND ? THEN 1 END) AS deals_lost,
         COALESCE(SUM(CASE WHEN status = 'won' AND substr(COALESCE(closed_at, updated_at), 1, 10) BETWEEN ? AND ? THEN amount_cents ELSE 0 END), 0) AS won_cents,
         COALESCE(SUM(CASE WHEN status = 'lost' AND substr(COALESCE(closed_at, updated_at), 1, 10) BETWEEN ? AND ? THEN amount_cents ELSE 0 END), 0) AS lost_cents,
         AVG(CASE WHEN status = 'won' AND closed_at IS NOT NULL AND substr(closed_at, 1, 10) BETWEEN ? AND ? THEN MAX(0, julianday(closed_at) - julianday(created_at)) END) AS avg_cycle_days
       FROM deals
       WHERE tenant_id = ? AND deleted_at IS NULL${repFilterOwner}`
    )
      .bind(
        fromDate,
        toDate,
        fromDate,
        toDate,
        fromDate,
        toDate,
        fromDate,
        toDate,
        fromDate,
        toDate,
        fromDate,
        toDate,
        tenantId,
        ...repParam
      )
      .first<{
        deals_created: number;
        deals_won: number;
        deals_lost: number;
        won_cents: number;
        lost_cents: number;
        avg_cycle_days: number | null;
      }>(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(dp.amount_cents), 0) AS collected_cents
       FROM deal_payments dp
       JOIN deals d ON d.id = dp.deal_id AND d.tenant_id = dp.tenant_id
       WHERE dp.tenant_id = ? AND substr(dp.paid_at, 1, 10) BETWEEN ? AND ?${repRestricted ? ' AND d.owner_id = ?' : ''}`
    )
      .bind(tenantId, fromDate, toDate, ...repParam)
      .first<{ collected_cents: number }>(),
    c.env.DB.prepare(
      `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS count
       FROM contacts
       WHERE tenant_id = ? AND deleted_at IS NULL AND substr(created_at, 1, 10) BETWEEN ? AND ?${repFilterOwner}
       GROUP BY day
       ORDER BY day ASC`
    )
      .bind(tenantId, fromDate, toDate, ...repParam)
      .all<{ day: string; count: number }>(),
    c.env.DB.prepare(
      `SELECT substr(COALESCE(closed_at, updated_at), 1, 10) AS day,
              COUNT(*) AS count,
              COALESCE(SUM(amount_cents), 0) AS won_cents
       FROM deals
       WHERE tenant_id = ? AND deleted_at IS NULL AND status = 'won'
         AND substr(COALESCE(closed_at, updated_at), 1, 10) BETWEEN ? AND ?${repFilterOwner}
       GROUP BY day
       ORDER BY day ASC`
    )
      .bind(tenantId, fromDate, toDate, ...repParam)
      .all<{ day: string; count: number; won_cents: number }>(),
    c.env.DB.prepare(
      `SELECT substr(dp.paid_at, 1, 10) AS day, COALESCE(SUM(dp.amount_cents), 0) AS collected_cents
       FROM deal_payments dp
       JOIN deals d ON d.id = dp.deal_id AND d.tenant_id = dp.tenant_id
       WHERE dp.tenant_id = ? AND substr(dp.paid_at, 1, 10) BETWEEN ? AND ?${repRestricted ? ' AND d.owner_id = ?' : ''}
       GROUP BY day
       ORDER BY day ASC`
    )
      .bind(tenantId, fromDate, toDate, ...repParam)
      .all<{ day: string; collected_cents: number }>(),
    c.env.DB.prepare(
      repRestricted
        ? `SELECT id, name, role_label FROM users WHERE tenant_id = ? AND id = ?`
        : `SELECT id, name, role_label FROM users WHERE tenant_id = ? AND active = 1 ORDER BY name ASC`
    )
      .bind(...(repRestricted ? [tenantId, user.userId] : [tenantId]))
      .all<{ id: string; name: string; role_label: string }>(),
    c.env.DB.prepare(
      `SELECT owner_id AS user_id, COUNT(*) AS count
       FROM contacts
       WHERE tenant_id = ? AND deleted_at IS NULL AND owner_id IS NOT NULL
         AND substr(created_at, 1, 10) BETWEEN ? AND ?
       GROUP BY owner_id`
    )
      .bind(tenantId, fromDate, toDate)
      .all<{ user_id: string; count: number }>(),
    c.env.DB.prepare(
      `SELECT owner_id AS user_id,
              COUNT(CASE WHEN status = 'open' THEN 1 END) AS open_deals,
              COUNT(CASE WHEN status = 'won' AND substr(COALESCE(closed_at, updated_at), 1, 10) BETWEEN ? AND ? THEN 1 END) AS won_count,
              COUNT(CASE WHEN status = 'lost' AND substr(COALESCE(closed_at, updated_at), 1, 10) BETWEEN ? AND ? THEN 1 END) AS lost_count,
              COALESCE(SUM(CASE WHEN status = 'won' AND substr(COALESCE(closed_at, updated_at), 1, 10) BETWEEN ? AND ? THEN amount_cents ELSE 0 END), 0) AS won_cents
       FROM deals
       WHERE tenant_id = ? AND deleted_at IS NULL AND owner_id IS NOT NULL
       GROUP BY owner_id`
    )
      .bind(fromDate, toDate, fromDate, toDate, fromDate, toDate, tenantId)
      .all<{
        user_id: string;
        open_deals: number;
        won_count: number;
        lost_count: number;
        won_cents: number;
      }>(),
    c.env.DB.prepare(
      `SELECT d.owner_id AS user_id, COALESCE(SUM(dp.amount_cents), 0) AS collected_cents
       FROM deal_payments dp
       JOIN deals d ON d.id = dp.deal_id AND d.tenant_id = dp.tenant_id
       WHERE dp.tenant_id = ? AND d.owner_id IS NOT NULL
         AND substr(dp.paid_at, 1, 10) BETWEEN ? AND ?
       GROUP BY d.owner_id`
    )
      .bind(tenantId, fromDate, toDate)
      .all<{ user_id: string; collected_cents: number }>(),
    c.env.DB.prepare(
      `SELECT source, COALESCE(NULLIF(TRIM(utm_campaign), ''), '(Sin campaña)') AS utm_campaign,
              COUNT(*) AS leads_count
       FROM contacts
       WHERE tenant_id = ? AND deleted_at IS NULL
         AND substr(created_at, 1, 10) BETWEEN ? AND ?${repFilterOwner}
       GROUP BY source, utm_campaign`
    )
      .bind(tenantId, fromDate, toDate, ...repParam)
      .all<{ source: string; utm_campaign: string; leads_count: number }>(),
    c.env.DB.prepare(
      `SELECT d.source,
              COALESCE(NULLIF(TRIM(ct.utm_campaign), ''), '(Sin campaña)') AS utm_campaign,
              COUNT(*) AS won_count,
              COALESCE(SUM(d.amount_cents), 0) AS won_cents
       FROM deals d
       LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
       WHERE d.tenant_id = ? AND d.deleted_at IS NULL AND d.status = 'won'
         AND substr(COALESCE(d.closed_at, d.updated_at), 1, 10) BETWEEN ? AND ?${repRestricted ? ' AND d.owner_id = ?' : ''}
       GROUP BY d.source, utm_campaign`
    )
      .bind(tenantId, fromDate, toDate, ...repParam)
      .all<{
        source: string;
        utm_campaign: string;
        won_count: number;
        won_cents: number;
      }>(),
    c.env.DB.prepare(
      `SELECT COALESCE(NULLIF(TRIM(lost_reason), ''), 'Sin especificar') AS reason,
              COUNT(*) AS deals_count,
              COALESCE(SUM(amount_cents), 0) AS lost_cents
       FROM deals
       WHERE tenant_id = ? AND deleted_at IS NULL AND status = 'lost'
         AND substr(COALESCE(closed_at, updated_at), 1, 10) BETWEEN ? AND ?${repFilterOwner}
       GROUP BY reason
       ORDER BY deals_count DESC`
    )
      .bind(tenantId, fromDate, toDate, ...repParam)
      .all<{ reason: string; deals_count: number; lost_cents: number }>(),
    c.env.DB.prepare(
      `SELECT ps.id AS stage_id, ps.name AS stage_name, ps.color, ps.position, ps.stage_type, ps.rotting_days,
              COUNT(d.id) AS deals_count,
              COALESCE(SUM(d.amount_cents), 0) AS amount_cents,
              COUNT(CASE WHEN d.status = 'open' AND ps.rotting_days > 0 AND (julianday('now') - julianday(COALESCE(d.stage_entered_at, d.updated_at))) >= ps.rotting_days THEN 1 END) AS rotting_count
       FROM pipeline_stages ps
       JOIN pipelines p ON p.id = ps.pipeline_id AND p.tenant_id = ps.tenant_id
       LEFT JOIN deals d ON d.stage_id = ps.id AND d.tenant_id = ps.tenant_id AND d.deleted_at IS NULL${repRestricted ? ' AND d.owner_id = ?' : ''}
       WHERE ps.tenant_id = ? AND p.is_default = 1
       GROUP BY ps.id, ps.name, ps.color, ps.position, ps.stage_type, ps.rotting_days
       ORDER BY ps.position ASC`
    )
      .bind(...(repRestricted ? [user.userId, tenantId] : [tenantId]))
      .all(),
  ]);

  // Combinar tendencia diaria
  const trendMap = new Map<
    string,
    { date: string; leads_count: number; won_count: number; won_cents: number; collected_cents: number }
  >();
  for (const r of trendLeadsRes.results) {
    trendMap.set(r.day, {
      date: r.day,
      leads_count: Number(r.count),
      won_count: 0,
      won_cents: 0,
      collected_cents: 0,
    });
  }
  for (const r of trendWonRes.results) {
    const cur = trendMap.get(r.day) ?? {
      date: r.day,
      leads_count: 0,
      won_count: 0,
      won_cents: 0,
      collected_cents: 0,
    };
    cur.won_count = Number(r.count);
    cur.won_cents = Number(r.won_cents);
    trendMap.set(r.day, cur);
  }
  for (const r of trendPaymentsRes.results) {
    const cur = trendMap.get(r.day) ?? {
      date: r.day,
      leads_count: 0,
      won_count: 0,
      won_cents: 0,
      collected_cents: 0,
    };
    cur.collected_cents = Number(r.collected_cents);
    trendMap.set(r.day, cur);
  }
  const dailyTrend = Array.from(trendMap.values()).sort((a, b) =>
    a.date.localeCompare(b.date)
  );

  // Combinar atribución por fuente + campaña UTM
  const attrMap = new Map<
    string,
    { source: string; utm_campaign: string; leads_count: number; won_count: number; won_cents: number }
  >();
  for (const r of attributionLeadsRes.results) {
    const key = `${r.source}::${r.utm_campaign}`;
    attrMap.set(key, {
      source: r.source,
      utm_campaign: r.utm_campaign,
      leads_count: Number(r.leads_count),
      won_count: 0,
      won_cents: 0,
    });
  }
  for (const r of attributionWonRes.results) {
    const key = `${r.source}::${r.utm_campaign}`;
    const cur = attrMap.get(key) ?? {
      source: r.source,
      utm_campaign: r.utm_campaign,
      leads_count: 0,
      won_count: 0,
      won_cents: 0,
    };
    cur.won_count = Number(r.won_count);
    cur.won_cents = Number(r.won_cents);
    attrMap.set(key, cur);
  }
  const attribution = Array.from(attrMap.values())
    .map((a) => ({
      ...a,
      conversion_rate_pct:
        a.leads_count > 0
          ? Math.round((a.won_count / a.leads_count) * 1000) / 10
          : a.won_count > 0
            ? 100
            : 0,
    }))
    .sort((a, b) => b.won_cents - a.won_cents || b.leads_count - a.leads_count);

  // Ranking por asesor
  const repLeadsMap = new Map(repLeadsRes.results.map((r) => [r.user_id, Number(r.count)]));
  const repDealsMap = new Map(repDealsRes.results.map((r) => [r.user_id, r]));
  const repCollMap = new Map(
    repCollectedRes.results.map((r) => [r.user_id, Number(r.collected_cents)])
  );

  const byRep = usersRes.results.map((u) => {
    const d = repDealsMap.get(u.id);
    const wonCount = Number(d?.won_count ?? 0);
    const lostCount = Number(d?.lost_count ?? 0);
    const closedCount = wonCount + lostCount;
    const wonCents = Number(d?.won_cents ?? 0);
    const repSla = sla.byRep.get(u.id);
    return {
      user_id: u.id,
      name: u.name,
      role_label: u.role_label,
      leads_count: repLeadsMap.get(u.id) ?? 0,
      open_deals_count: Number(d?.open_deals ?? 0),
      won_count: wonCount,
      lost_count: lostCount,
      win_rate_pct:
        closedCount > 0 ? Math.round((wonCount / closedCount) * 1000) / 10 : 0,
      won_cents: wonCents,
      collected_cents: repCollMap.get(u.id) ?? 0,
      avg_ticket_cents: wonCount > 0 ? Math.round(wonCents / wonCount) : 0,
      avg_first_response_minutes: repSla?.avgMinutes ?? null,
    };
  });

  const wonTotal = Number(dealsSummaryRow?.deals_won ?? 0);
  const lostTotal = Number(dealsSummaryRow?.deals_lost ?? 0);
  const closedTotal = wonTotal + lostTotal;
  const wonCentsTotal = Number(dealsSummaryRow?.won_cents ?? 0);

  const lostTotalCount = lostReasonsRes.results.reduce(
    (s, r) => s + Number(r.deals_count ?? 0),
    0
  );
  const lostReasons = lostReasonsRes.results.map((r) => ({
    reason: r.reason,
    deals_count: Number(r.deals_count),
    lost_cents: Number(r.lost_cents),
    share_pct:
      lostTotalCount > 0
        ? Math.round((Number(r.deals_count) / lostTotalCount) * 1000) / 10
        : 0,
  }));

  return c.json({
    currency: tenantRow?.currency ?? 'USD',
    tenant_name: tenantRow?.name ?? '',
    period: { range, from: fromDate, to: toDate },
    summary: {
      leads_created: Number(leadsCountRow?.count ?? 0),
      deals_created: Number(dealsSummaryRow?.deals_created ?? 0),
      deals_won: wonTotal,
      deals_lost: lostTotal,
      won_cents: wonCentsTotal,
      lost_cents: Number(dealsSummaryRow?.lost_cents ?? 0),
      collected_cents: Number(collectedRow?.collected_cents ?? 0),
      avg_ticket_cents: wonTotal > 0 ? Math.round(wonCentsTotal / wonTotal) : 0,
      win_rate_pct:
        closedTotal > 0 ? Math.round((wonTotal / closedTotal) * 1000) / 10 : 0,
      avg_sales_cycle_days:
        dealsSummaryRow?.avg_cycle_days != null
          ? Math.round(Number(dealsSummaryRow.avg_cycle_days) * 10) / 10
          : null,
      avg_first_response_minutes: sla.globalAvgMinutes,
    },
    daily_trend: dailyTrend,
    by_rep: byRep,
    attribution,
    lost_reasons: lostReasons,
    funnel_stages: funnelRes.results,
  });
});

/**
 * 4. REPORTE DE SLA DE ATENCIÓN Y TIEMPO DE PRIMERA RESPUESTA (FRT) POR ASESOR
 */
reportsRoutes.get('/sla', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const rangeParam = c.req.query('range')?.trim() || '30d';
  const days =
    rangeParam === '7d' ? 7 : rangeParam === '90d' ? 90 : 30;
  const fromDate = isoDateDaysAgo(days - 1);
  const toDate = new Date().toISOString().slice(0, 10);

  const [slaBundle, usersRes, openConvsRes, convMetricsRes, reassignedRow] =
    await Promise.all([
      loadTenantSlaConfig(c.env.DB, tenantId),
      c.env.DB.prepare(
        `SELECT id, name, role_label
         FROM users
         WHERE tenant_id = ? AND active = 1 AND role IN ('CLIENT_OWNER', 'CLIENT_MEMBER')
         ORDER BY name ASC`
      )
        .bind(tenantId)
        .all<{ id: string; name: string; role_label: string }>(),
      c.env.DB.prepare(
        `SELECT id, assigned_to_user_id, status, waiting_since
         FROM conversations
         WHERE tenant_id = ? AND status != 'resolved' AND waiting_since IS NOT NULL
         ${repRestricted ? 'AND assigned_to_user_id = ?' : ''}`
      )
        .bind(...(repRestricted ? [tenantId, user.userId] : [tenantId]))
        .all<{
          id: string;
          assigned_to_user_id: string | null;
          status: string;
          waiting_since: string | null;
        }>(),
      c.env.DB.prepare(
        `SELECT id, assigned_to_user_id, first_response_seconds
         FROM conversations
         WHERE tenant_id = ?
           AND first_response_seconds IS NOT NULL
           AND substr(COALESCE(first_human_response_at, updated_at), 1, 10) >= ?
           AND substr(COALESCE(first_human_response_at, updated_at), 1, 10) <= ?
           ${repRestricted ? 'AND assigned_to_user_id = ?' : ''}`
      )
        .bind(
          ...(repRestricted
            ? [tenantId, fromDate, toDate, user.userId]
            : [tenantId, fromDate, toDate])
        )
        .all<{
          id: string;
          assigned_to_user_id: string | null;
          first_response_seconds: number;
        }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS cnt
         FROM messages
         WHERE tenant_id = ?
           AND direction = 'internal_note'
           AND metadata_json LIKE '%"sla_auto_reassign":true%'
           AND substr(created_at, 1, 10) >= ?`
      )
        .bind(tenantId, fromDate)
        .first<{ cnt: number }>(),
    ]);

  // También respaldarse con cálculo desde `messages` para chats históricos previos a Fase 24
  const historicalSla = await computeFirstResponseSla(
    c.env.DB,
    tenantId,
    fromDate,
    toDate,
    repRestricted ? user.userId : undefined
  );

  const nowMs = Date.now();
  const breachThresholdMin = slaBundle.config.sla_breach_minutes;
  let waitingOk = 0;
  let waitingWarning = 0;
  let waitingBreach = 0;
  const repWaiting = new Map<string, { waiting: number; breached: number }>();

  for (const cv of openConvsRes.results) {
    const state = computeConversationSlaState(
      cv.waiting_since,
      cv.status,
      slaBundle.config,
      nowMs
    );
    if (state.sla_state === 'breach') waitingBreach++;
    else if (state.sla_state === 'warning') waitingWarning++;
    else if (state.sla_state === 'ok') waitingOk++;

    if (cv.assigned_to_user_id) {
      const cur = repWaiting.get(cv.assigned_to_user_id) ?? {
        waiting: 0,
        breached: 0,
      };
      cur.waiting++;
      if (state.sla_state === 'breach') cur.breached++;
      repWaiting.set(cv.assigned_to_user_id, cur);
    }
  }

  // Combinar muestras exactas (`first_response_seconds`) con respaldo histórico
  const sampleMinutes: number[] = [];
  const repSamples = new Map<string, number[]>();

  if (convMetricsRes.results.length > 0) {
    for (const row of convMetricsRes.results) {
      const mins = Math.max(
        0,
        Math.round((Number(row.first_response_seconds ?? 0) / 60) * 10) / 10
      );
      sampleMinutes.push(mins);
      if (row.assigned_to_user_id) {
        const arr = repSamples.get(row.assigned_to_user_id) ?? [];
        arr.push(mins);
        repSamples.set(row.assigned_to_user_id, arr);
      }
    }
  } else {
    for (const [uid, entry] of historicalSla.byRep.entries()) {
      const arr = Array.from({ length: entry.count }, () => entry.avgMinutes);
      repSamples.set(uid, arr);
      sampleMinutes.push(...arr);
    }
  }

  const sorted = [...sampleMinutes].sort((a, b) => a - b);
  const avgFrt =
    sorted.length > 0
      ? Math.round(
          (sorted.reduce((s, v) => s + v, 0) / sorted.length) * 10
        ) / 10
      : historicalSla.globalAvgMinutes;
  const medianFrt =
    sorted.length > 0
      ? sorted[Math.floor(sorted.length / 2)]
      : null;
  const withinSlaCount = sorted.filter((m) => m <= breachThresholdMin).length;
  const slaCompliancePct =
    sorted.length > 0
      ? Math.round((withinSlaCount / sorted.length) * 1000) / 10
      : null;

  const visibleUsers = repRestricted
    ? usersRes.results.filter((u) => u.id === user.userId)
    : usersRes.results;

  const byRep = visibleUsers
    .map((u) => {
      const arr = repSamples.get(u.id) ?? [];
      const fallback = historicalSla.byRep.get(u.id);
      const count = arr.length || fallback?.count || 0;
      const avg =
        arr.length > 0
          ? Math.round((arr.reduce((s, v) => s + v, 0) / arr.length) * 10) / 10
          : (fallback?.avgMinutes ?? null);
      const okCount = arr.filter((m) => m <= breachThresholdMin).length;
      const compliance =
        arr.length > 0
          ? Math.round((okCount / arr.length) * 1000) / 10
          : avg !== null
            ? avg <= breachThresholdMin
              ? 100
              : 0
            : null;
      const liveWait = repWaiting.get(u.id) ?? { waiting: 0, breached: 0 };
      return {
        user_id: u.id,
        name: u.name,
        role_label: u.role_label,
        measured_chats: count,
        avg_frt_minutes: avg,
        sla_compliance_pct: compliance,
        currently_waiting: liveWait.waiting,
        currently_breached: liveWait.breached,
      };
    })
    .sort((a, b) => {
      if (a.avg_frt_minutes === null && b.avg_frt_minutes === null) return 0;
      if (a.avg_frt_minutes === null) return 1;
      if (b.avg_frt_minutes === null) return -1;
      return a.avg_frt_minutes - b.avg_frt_minutes;
    });

  return c.json({
    period: { range: rangeParam, from: fromDate, to: toDate },
    sla_config: slaBundle.config,
    business_hours_status: slaBundle.business_status,
    summary: {
      avg_first_response_minutes: avgFrt,
      median_first_response_minutes: medianFrt,
      sla_compliance_pct: slaCompliancePct,
      measured_conversations: sorted.length || historicalSla.measuredConversations,
      auto_reassigned_count: Number(reassignedRow?.cnt ?? 0),
      waiting_ok: waitingOk,
      waiting_warning: waitingWarning,
      waiting_breach: waitingBreach,
      waiting_total: waitingOk + waitingWarning + waitingBreach,
    },
    by_rep: byRep,
  });
});

// --- FASE 27 (PRIORIDAD 4): AUDITORÍA COMERCIAL IA DE CHATS (PLAN ESCALA) ---
reportsRoutes.get('/ai-audit', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  if (user.role === 'CLIENT_MEMBER') {
    return c.json(
      { error: 'Solo el propietario o la agencia pueden consultar la Auditoría Comercial IA.' },
      403
    );
  }

  const periodDaysRaw = Number(c.req.query('days') || 30);
  const periodDays = [7, 15, 30, 60].includes(periodDaysRaw)
    ? periodDaysRaw
    : 30;

  const [access, quota, candidates, audits] = await Promise.all([
    resolveTenantAiSuiteAccess(c.env.DB, tenantId),
    getTenantAiQuotaStatus(c.env.DB, tenantId),
    listAuditCandidates({
      db: c.env.DB,
      tenantId,
      periodDays,
      limit: 12,
    }),
    listRecentAiCommercialAudits(c.env.DB, tenantId, 8),
  ]);

  return c.json({
    access,
    quota,
    period_days: periodDays,
    candidate_count: candidates.length,
    audits: access.allowed ? audits : [],
  });
});

reportsRoutes.post('/ai-audit/run', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  if (user.role === 'CLIENT_MEMBER') {
    return c.json(
      { error: 'Solo el propietario o la agencia pueden ejecutar auditorías comerciales IA.' },
      403
    );
  }

  const access = await resolveTenantAiSuiteAccess(c.env.DB, tenantId);
  if (!access.allowed) {
    return c.json(
      {
        error:
          'La Auditoría Comercial IA de chats está disponible en el Plan Escala (o solicítala a tu agencia).',
        code: 'ESCALA_PLAN_REQUIRED',
        current_plan: access.plan,
      },
      403
    );
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    days?: number;
    conversation_id?: string | null;
  };
  const periodDays = [7, 15, 30, 60].includes(Number(body?.days))
    ? Number(body.days)
    : 30;
  const conversationId =
    typeof body?.conversation_id === 'string' && body.conversation_id.trim()
      ? body.conversation_id.trim()
      : null;

  const result = await runAiCommercialAudit({
    env: c.env,
    tenantId,
    userId: user.userId,
    periodDays,
    conversationId,
  });

  return c.json({ ok: true, audit: result.audit }, 201);
});
