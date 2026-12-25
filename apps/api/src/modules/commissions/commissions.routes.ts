import { Hono } from 'hono';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit';
import {
  computeTenantCommissions,
  resolveMonthWindow,
} from '../../lib/commissions-engine';
import { createId } from '../../lib/ids';
import { apiLogger } from '../../lib/logger';
import {
  requireAuth,
  requireOwnerOrAgency,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const upsertRuleSchema = z.object({
  commission_mode: z
    .enum(['offer_default', 'fixed_pct', 'per_order_fixed', 'hybrid'])
    .default('offer_default'),
  rate_pct: z.number().min(0).max(100).default(5),
  fixed_per_order_cents: z.number().int().min(0).default(0),
  eligibility_rule: z
    .enum(['delivered_and_paid', 'delivered_only', 'won_any'])
    .default('delivered_and_paid'),
  monthly_goal_cents: z.number().int().min(0).default(0),
  goal_bonus_cents: z.number().int().min(0).default(0),
  return_penalty_cents: z.number().int().min(0).default(0),
  active: z.boolean().default(true),
  notes: z.string().max(400).default(''),
});

const createSettlementSchema = z.object({
  period_month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'El periodo debe tener formato YYYY-MM.'),
  user_id: z.string().min(1).optional(),
  settle_all: z.boolean().default(false),
  manual_adjustment_cents: z.number().int().min(-100_000_000).max(100_000_000).default(0),
  notes: z.string().max(500).default(''),
  mark_as_paid: z.boolean().default(false),
  payment_method: z
    .enum(['TRANSFER', 'YAPE_PLIN', 'CASH', 'OTHER'])
    .nullable()
    .optional(),
  payment_reference: z.string().max(120).nullable().optional(),
});

const patchSettlementSchema = z.object({
  status: z.enum(['paid', 'voided']),
  payment_method: z
    .enum(['TRANSFER', 'YAPE_PLIN', 'CASH', 'OTHER'])
    .nullable()
    .optional(),
  payment_reference: z.string().max(120).nullable().optional(),
  notes: z.string().max(500).optional(),
});

export const commissionsRoutes = new Hono<AppEnv>();

commissionsRoutes.use('*', requireAuth, requireTenantContext);

/**
 * GET /api/v1/commissions/summary?month=YYYY-MM
 * - CLIENT_OWNER / AGENCY_ADMIN: panorama completo del equipo + KPIs + liquidaciones del mes.
 * - CLIENT_MEMBER: vista privada estricta ("Mis Comisiones") solo de sus propios pedidos y liquidaciones.
 */
commissionsRoutes.get('/summary', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const month = c.req.query('month');

  const isMember = user.role === 'CLIENT_MEMBER';
  const result = await computeTenantCommissions({
    db: c.env.DB,
    tenantId,
    month,
    onlyUserId: isMember ? user.userId : null,
    includeOrders: isMember,
  });

  const totals = result.reps.reduce(
    (acc, r) => {
      acc.eligible_orders_count += r.eligible_orders_count;
      acc.pending_delivery_count += r.pending_delivery_count;
      acc.pending_payment_count += r.pending_payment_count;
      acc.returned_orders_count += r.returned_orders_count;
      acc.settled_orders_count += r.settled_orders_count;
      acc.qualifying_sales_cents += r.qualifying_goal_sales_cents;
      acc.net_payable_now_cents += r.net_payable_now_cents;
      acc.blocked_commission_cents += r.blocked_commission_cents;
      acc.already_settled_payout_cents += r.already_settled_payout_cents;
      acc.already_paid_payout_cents += r.already_paid_payout_cents;
      if (r.eligible_orders_count > 0 || r.pending_bonus_cents > 0) {
        acc.reps_ready_to_settle++;
      }
      return acc;
    },
    {
      eligible_orders_count: 0,
      pending_delivery_count: 0,
      pending_payment_count: 0,
      returned_orders_count: 0,
      settled_orders_count: 0,
      qualifying_sales_cents: 0,
      net_payable_now_cents: 0,
      blocked_commission_cents: 0,
      already_settled_payout_cents: 0,
      already_paid_payout_cents: 0,
      reps_ready_to_settle: 0,
    }
  );

  return c.json({
    scope: isMember ? 'self' : 'team',
    currency: result.currency,
    period_month: result.period_month,
    period_from: result.period_from,
    period_to: result.period_to,
    totals,
    unassigned_orders_count: isMember ? 0 : result.unassigned_orders_count,
    unassigned_sales_cents: isMember ? 0 : result.unassigned_sales_cents,
    reps: result.reps,
    settlements: result.settlements,
  });
});

/**
 * GET /api/v1/commissions/rep/:userId?month=YYYY-MM
 * Detalle pedido por pedido de un asesor específico.
 * Bloquea con 403 si un CLIENT_MEMBER intenta consultar a otro compañero.
 */
commissionsRoutes.get('/rep/:userId', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const targetUserId = c.req.param('userId');
  const month = c.req.query('month');

  if (user.role === 'CLIENT_MEMBER' && targetUserId !== user.userId) {
    return c.json(
      { error: 'Solo puedes consultar el detalle de tus propias comisiones.' },
      403
    );
  }

  const result = await computeTenantCommissions({
    db: c.env.DB,
    tenantId,
    month,
    onlyUserId: targetUserId,
    includeOrders: true,
  });

  const rep = result.reps[0];
  if (!rep) {
    return c.json({ error: 'Asesor no encontrado en esta empresa.' }, 404);
  }

  return c.json({
    currency: result.currency,
    period_month: result.period_month,
    period_from: result.period_from,
    period_to: result.period_to,
    rep,
    settlements: result.settlements,
  });
});

/**
 * PUT /api/v1/commissions/rules/:userId
 * Configura la regla de comisión, elegibilidad COD, meta mensual, bono y penalidad del asesor.
 */
commissionsRoutes.put('/rules/:userId', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const actor = c.get('user');
  const targetUserId = c.req.param('userId');

  const body = await c.req.json().catch(() => null);
  const parsed = upsertRuleSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error:
          parsed.error.issues[0]?.message ||
          'Regla de comisión inválida.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const member = await c.env.DB.prepare(
    `SELECT id, name FROM users
     WHERE id = ? AND tenant_id = ? AND role != 'AGENCY_ADMIN'`
  )
    .bind(targetUserId, tenantId)
    .first<{ id: string; name: string }>();
  if (!member) {
    return c.json({ error: 'Asesor no encontrado en esta empresa.' }, 404);
  }

  const d = parsed.data;
  const id = createId('cmr');
  await c.env.DB.prepare(
    `INSERT INTO rep_commission_rules (
       id, tenant_id, user_id, commission_mode, rate_pct,
       fixed_per_order_cents, eligibility_rule, monthly_goal_cents,
       goal_bonus_cents, return_penalty_cents, active, notes, updated_by_user_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tenant_id, user_id) DO UPDATE SET
       commission_mode = excluded.commission_mode,
       rate_pct = excluded.rate_pct,
       fixed_per_order_cents = excluded.fixed_per_order_cents,
       eligibility_rule = excluded.eligibility_rule,
       monthly_goal_cents = excluded.monthly_goal_cents,
       goal_bonus_cents = excluded.goal_bonus_cents,
       return_penalty_cents = excluded.return_penalty_cents,
       active = excluded.active,
       notes = excluded.notes,
       updated_by_user_id = excluded.updated_by_user_id,
       updated_at = datetime('now')`
  )
    .bind(
      id,
      tenantId,
      targetUserId,
      d.commission_mode,
      d.rate_pct,
      d.fixed_per_order_cents,
      d.eligibility_rule,
      d.monthly_goal_cents,
      d.goal_bonus_cents,
      d.return_penalty_cents,
      d.active ? 1 : 0,
      d.notes.trim(),
      actor.userId
    )
    .run();

  await recordAuditLog(c.env.DB, {
    tenantId,
    actorUserId: actor.userId,
    category: 'CRM',
    event: 'COMMISSION_RULE_UPDATED',
    message: `${actor.name} actualizó la regla de comisiones de ${member.name} (${d.commission_mode}, ${d.eligibility_rule}).`,
    payload: {
      user_id: targetUserId,
      commission_mode: d.commission_mode,
      eligibility_rule: d.eligibility_rule,
    },
  });

  return c.json({
    ok: true,
    rule: {
      user_id: targetUserId,
      ...d,
      notes: d.notes.trim(),
      is_custom: true,
    },
  });
});

/**
 * POST /api/v1/commissions/settlements
 * Genera una liquidación inmutable (1 asesor o lote completo del mes) bloqueando los pedidos
 * incluidos con UNIQUE(tenant_id, deal_offer_sale_id) para evitar cualquier doble pago.
 */
commissionsRoutes.post('/settlements', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const actor = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = createSettlementSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error:
          parsed.error.issues[0]?.message ||
          'Datos inválidos para generar liquidación.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const d = parsed.data;
  if (!d.settle_all && !d.user_id) {
    return c.json(
      { error: 'Indica el asesor (user_id) o activa settle_all para liquidar al equipo.' },
      400
    );
  }

  const win = resolveMonthWindow(d.period_month);
  const computed = await computeTenantCommissions({
    db: c.env.DB,
    tenantId,
    month: win.period_month,
    onlyUserId: d.settle_all ? null : d.user_id!,
    includeOrders: true,
  });

  const targets = computed.reps.filter((r) => {
    const orders = r.orders ?? [];
    const hasEligible = orders.some((o) => o.state === 'eligible');
    const hasBonus = r.pending_bonus_cents > 0;
    return hasEligible || hasBonus;
  });

  if (targets.length === 0) {
    return c.json(
      {
        error: d.settle_all
          ? 'No hay asesores con pedidos elegibles pendientes de liquidar en este periodo.'
          : 'Este asesor no tiene pedidos elegibles pendientes de liquidar en este periodo.',
      },
      409
    );
  }

  const createdSettlements: Array<{
    id: string;
    user_id: string;
    rep_name: string;
    eligible_orders_count: number;
    total_payout_cents: number;
    status: string;
  }> = [];

  for (const rep of targets) {
    const orders = rep.orders ?? [];
    const eligibleOrders = orders.filter((o) => o.state === 'eligible');
    const penalizedReturns = orders.filter(
      (o) => o.state === 'returned' && o.penalty_cents > 0
    );

    const grossSalesCents = eligibleOrders.reduce(
      (sum, o) => sum + o.gross_revenue_cents,
      0
    );
    const baseCommissionCents = eligibleOrders.reduce(
      (sum, o) => sum + o.commission_cents,
      0
    );
    const bonusCents = rep.pending_bonus_cents;
    const penaltiesCents = penalizedReturns.reduce(
      (sum, o) => sum + o.penalty_cents,
      0
    );
    const manualAdj = d.settle_all ? 0 : d.manual_adjustment_cents;
    const totalPayoutCents = Math.max(
      0,
      baseCommissionCents + bonusCents + manualAdj - penaltiesCents
    );

    const settlementId = createId('cms');
    const initialStatus = d.mark_as_paid ? 'paid' : 'approved';
    const paidAtIso = d.mark_as_paid
      ? new Date().toISOString().replace('T', ' ').slice(0, 19)
      : null;

    const stmts: D1PreparedStatement[] = [
      c.env.DB.prepare(
        `INSERT INTO commission_settlements (
           id, tenant_id, user_id, rep_name_snapshot, rep_email_snapshot,
           period_month, period_from, period_to, currency, eligibility_rule_snapshot,
           eligible_orders_count, returned_orders_count, gross_sales_cents,
           base_commission_cents, bonus_cents, penalties_cents,
           manual_adjustment_cents, total_payout_cents, status,
           payment_method, payment_reference, paid_at, notes, created_by_user_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        settlementId,
        tenantId,
        rep.user_id,
        rep.name,
        rep.email,
        win.period_month,
        win.period_from,
        win.period_to,
        computed.currency,
        rep.rule.eligibility_rule,
        eligibleOrders.length,
        penalizedReturns.length,
        grossSalesCents,
        baseCommissionCents,
        bonusCents,
        penaltiesCents,
        manualAdj,
        totalPayoutCents,
        initialStatus,
        d.mark_as_paid ? d.payment_method ?? 'TRANSFER' : null,
        d.mark_as_paid ? d.payment_reference?.trim() || null : null,
        paidAtIso,
        d.notes.trim(),
        actor.userId
      ),
    ];

    for (const o of eligibleOrders) {
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO commission_settlement_items (
             id, tenant_id, settlement_id, deal_offer_sale_id, deal_id,
             offer_name_snapshot, gross_revenue_cents, commission_cents, item_kind
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'earned')`
        ).bind(
          createId('cmi'),
          tenantId,
          settlementId,
          o.sale_id,
          o.deal_id,
          o.offer_name,
          o.gross_revenue_cents,
          o.commission_cents
        )
      );
    }

    for (const r of penalizedReturns) {
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO commission_settlement_items (
             id, tenant_id, settlement_id, deal_offer_sale_id, deal_id,
             offer_name_snapshot, gross_revenue_cents, commission_cents, item_kind
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'return_penalty')`
        ).bind(
          createId('cmi'),
          tenantId,
          settlementId,
          r.sale_id,
          r.deal_id,
          r.offer_name,
          r.gross_revenue_cents,
          -Math.abs(r.penalty_cents)
        )
      );
    }

    try {
      await c.env.DB.batch(stmts);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('unique')) {
        return c.json(
          {
            error:
              'Uno o más pedidos de este asesor ya fueron incluidos en otra liquidación vigente.',
          },
          409
        );
      }
      throw err;
    }

    createdSettlements.push({
      id: settlementId,
      user_id: rep.user_id,
      rep_name: rep.name,
      eligible_orders_count: eligibleOrders.length,
      total_payout_cents: totalPayoutCents,
      status: initialStatus,
    });
  }

  const grandTotalCents = createdSettlements.reduce(
    (s, x) => s + x.total_payout_cents,
    0
  );

  await recordAuditLog(c.env.DB, {
    tenantId,
    actorUserId: actor.userId,
    category: 'CRM',
    event: 'COMMISSION_SETTLEMENT_CREATED',
    message: `${actor.name} generó ${createdSettlements.length} liquidación(es) de comisiones (${win.period_month}) por ${computed.currency} ${(grandTotalCents / 100).toFixed(2)}.`,
    payload: {
      period_month: win.period_month,
      settlement_ids: createdSettlements.map((s) => s.id),
      total_payout_cents: grandTotalCents,
    },
  });

  apiLogger.info('COMMISSIONS', 'SETTLEMENT_CREATED', {
    tenant_id: tenantId,
    period_month: win.period_month,
    count: createdSettlements.length,
    total_payout_cents: grandTotalCents,
  });

  return c.json(
    {
      ok: true,
      created_count: createdSettlements.length,
      total_payout_cents: grandTotalCents,
      settlements: createdSettlements,
    },
    201
  );
});

/**
 * GET /api/v1/commissions/settlements/:id
 * Comprobante detallado de liquidación (boleta) con cada pedido incluido.
 */
commissionsRoutes.get('/settlements/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const settlementId = c.req.param('id');

  const row = await c.env.DB.prepare(
    `SELECT * FROM commission_settlements WHERE id = ? AND tenant_id = ?`
  )
    .bind(settlementId, tenantId)
    .first<Record<string, unknown>>();

  if (!row) {
    return c.json({ error: 'Liquidación no encontrada.' }, 404);
  }

  if (user.role === 'CLIENT_MEMBER' && String(row.user_id) !== user.userId) {
    return c.json(
      { error: 'No tienes permiso para ver liquidaciones de otro asesor.' },
      403
    );
  }

  const [itemsRes, tenantRow] = await Promise.all([
    c.env.DB.prepare(
      `SELECT csi.*,
              d.title AS deal_title,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
              dos.sold_at,
              dos.delivered_at,
              dos.fulfillment_status
       FROM commission_settlement_items csi
       LEFT JOIN deals d ON d.id = csi.deal_id AND d.tenant_id = csi.tenant_id
       LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = csi.tenant_id
       LEFT JOIN deal_offer_sales dos ON dos.id = csi.deal_offer_sale_id AND dos.tenant_id = csi.tenant_id
       WHERE csi.settlement_id = ? AND csi.tenant_id = ?
       ORDER BY csi.item_kind ASC, dos.sold_at DESC`
    )
      .bind(settlementId, tenantId)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare('SELECT name FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ name: string }>(),
  ]);

  return c.json({
    tenant_name: tenantRow?.name ?? '',
    settlement: {
      id: String(row.id),
      user_id: String(row.user_id),
      rep_name: String(row.rep_name_snapshot),
      rep_email: String(row.rep_email_snapshot ?? ''),
      period_month: String(row.period_month),
      period_from: String(row.period_from),
      period_to: String(row.period_to),
      currency: String(row.currency ?? 'PEN'),
      eligibility_rule: String(row.eligibility_rule_snapshot ?? 'delivered_and_paid'),
      eligible_orders_count: Number(row.eligible_orders_count ?? 0),
      returned_orders_count: Number(row.returned_orders_count ?? 0),
      gross_sales_cents: Number(row.gross_sales_cents ?? 0),
      base_commission_cents: Number(row.base_commission_cents ?? 0),
      bonus_cents: Number(row.bonus_cents ?? 0),
      penalties_cents: Number(row.penalties_cents ?? 0),
      manual_adjustment_cents: Number(row.manual_adjustment_cents ?? 0),
      total_payout_cents: Number(row.total_payout_cents ?? 0),
      status: String(row.status),
      payment_method: row.payment_method ? String(row.payment_method) : null,
      payment_reference: row.payment_reference
        ? String(row.payment_reference)
        : null,
      paid_at: row.paid_at ? String(row.paid_at) : null,
      notes: String(row.notes ?? ''),
      created_at: String(row.created_at),
    },
    items: itemsRes.results.map((it) => ({
      id: String(it.id),
      deal_offer_sale_id: String(it.deal_offer_sale_id),
      deal_id: String(it.deal_id),
      deal_title: it.deal_title ? String(it.deal_title) : '',
      contact_name:
        it.contact_name && String(it.contact_name).trim()
          ? String(it.contact_name).trim()
          : null,
      offer_name: String(it.offer_name_snapshot),
      gross_revenue_cents: Number(it.gross_revenue_cents ?? 0),
      commission_cents: Number(it.commission_cents ?? 0),
      item_kind: String(it.item_kind) as 'earned' | 'return_penalty',
      sold_at: it.sold_at ? String(it.sold_at) : null,
      delivered_at: it.delivered_at ? String(it.delivered_at) : null,
    })),
  });
});

/**
 * PATCH /api/v1/commissions/settlements/:id
 * Marca una liquidación como PAGADA (con método y referencia) o ANULADA (liberando los pedidos).
 */
commissionsRoutes.patch('/settlements/:id', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const actor = c.get('user');
  const settlementId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchSettlementSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos inválidos para actualizar liquidación.' },
      400
    );
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, rep_name_snapshot, period_month, total_payout_cents, status, notes
     FROM commission_settlements
     WHERE id = ? AND tenant_id = ?`
  )
    .bind(settlementId, tenantId)
    .first<{
      id: string;
      rep_name_snapshot: string;
      period_month: string;
      total_payout_cents: number;
      status: string;
      notes: string;
    }>();

  if (!existing) {
    return c.json({ error: 'Liquidación no encontrada.' }, 404);
  }

  const d = parsed.data;
  if (existing.status === 'voided') {
    return c.json({ error: 'Esta liquidación ya fue anulada.' }, 409);
  }

  if (d.status === 'paid') {
    await c.env.DB.prepare(
      `UPDATE commission_settlements
       SET status = 'paid',
           payment_method = ?,
           payment_reference = ?,
           paid_at = COALESCE(paid_at, datetime('now')),
           notes = ?,
           updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    )
      .bind(
        d.payment_method ?? 'TRANSFER',
        d.payment_reference?.trim() || null,
        d.notes !== undefined ? d.notes.trim() : existing.notes,
        settlementId,
        tenantId
      )
      .run();

    await recordAuditLog(c.env.DB, {
      tenantId,
      actorUserId: actor.userId,
      category: 'CRM',
      event: 'COMMISSION_SETTLEMENT_PAID',
      message: `${actor.name} marcó como PAGADA la liquidación de ${existing.rep_name_snapshot} (${existing.period_month}).`,
      payload: {
        settlement_id: settlementId,
        payment_method: d.payment_method ?? 'TRANSFER',
      },
    });

    return c.json({ ok: true, id: settlementId, status: 'paid' });
  }

  // Anular liquidación y liberar los pedidos vinculados para futura reliquidación
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE commission_settlements
       SET status = 'voided',
           notes = ?,
           updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    ).bind(
      d.notes !== undefined ? d.notes.trim() : existing.notes,
      settlementId,
      tenantId
    ),
    c.env.DB.prepare(
      `DELETE FROM commission_settlement_items
       WHERE settlement_id = ? AND tenant_id = ?`
    ).bind(settlementId, tenantId),
  ]);

  await recordAuditLog(c.env.DB, {
    tenantId,
    actorUserId: actor.userId,
    category: 'CRM',
    event: 'COMMISSION_SETTLEMENT_VOIDED',
    message: `${actor.name} anuló la liquidación de ${existing.rep_name_snapshot} (${existing.period_month}) y liberó los pedidos asociados.`,
    payload: { settlement_id: settlementId },
  });

  return c.json({ ok: true, id: settlementId, status: 'voided', items_released: true });
});
