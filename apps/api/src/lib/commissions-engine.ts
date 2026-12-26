/**
 * Motor de Liquidación Automática de Comisiones de Asesores (Fase 16 — Enton Suite):
 * - Calcula comisiones reales por asesor según su regla configurada:
 *     offer_default (% de cada oferta o tasa respaldo del asesor)
 *     fixed_pct (% fijo por venta)
 *     per_order_fixed (monto fijo por pedido)
 *     hybrid (% + monto fijo por pedido)
 * - Valida elegibilidad estricta contra fraudes/rechazos COD:
 *     delivered_and_paid (Entregado + Cobrado 100%, saldo COD = 0)
 *     delivered_only (Entregado)
 *     won_any (Ganado, no devuelto)
 * - Evalúa meta mensual y bono automático (deduplicado por periodo YYYY-MM) +
 *   penalidad opcional por devoluciones COD.
 * - Privacidad financiera estricta: nunca expone COGS, márgenes ni IGV.
 */

export type CommissionMode =
  | 'offer_default'
  | 'fixed_pct'
  | 'per_order_fixed'
  | 'hybrid';

export type CommissionEligibilityRule =
  | 'delivered_and_paid'
  | 'delivered_only'
  | 'won_any';

export type CommissionOrderState =
  | 'eligible'
  | 'pending_delivery'
  | 'pending_payment'
  | 'returned'
  | 'settled';

export interface RepCommissionRule {
  user_id: string;
  commission_mode: CommissionMode;
  rate_pct: number;
  fixed_per_order_cents: number;
  eligibility_rule: CommissionEligibilityRule;
  monthly_goal_cents: number;
  goal_bonus_cents: number;
  return_penalty_cents: number;
  active: boolean;
  notes: string;
  is_custom: boolean;
}

export interface CommissionOrderLine {
  sale_id: string;
  deal_id: string;
  deal_title: string;
  contact_name: string | null;
  offer_code: string;
  offer_name: string;
  quantity_packs: number;
  total_units: number;
  gross_revenue_cents: number;
  paid_cents: number;
  balance_due_cents: number;
  fulfillment_status: 'pending' | 'shipped' | 'delivered' | 'returned';
  sold_at: string;
  delivered_at: string | null;
  state: CommissionOrderState;
  state_reason: string;
  rate_applied_label: string;
  commission_cents: number;
  potential_commission_cents: number;
  penalty_cents: number;
  settlement_id: string | null;
  settlement_status: 'approved' | 'paid' | null;
}

export interface RepCommissionSummary {
  user_id: string;
  name: string;
  email: string;
  role: string;
  role_label: string;
  active: boolean;
  rule: RepCommissionRule;
  total_orders_count: number;
  eligible_orders_count: number;
  pending_delivery_count: number;
  pending_payment_count: number;
  returned_orders_count: number;
  settled_orders_count: number;
  eligible_sales_cents: number;
  settled_sales_cents: number;
  qualifying_goal_sales_cents: number;
  pending_sales_cents: number;
  goal_progress_pct: number | null;
  goal_reached: boolean;
  goal_bonus_already_paid: boolean;
  eligible_base_commission_cents: number;
  pending_bonus_cents: number;
  unsettled_penalties_cents: number;
  net_payable_now_cents: number;
  blocked_commission_cents: number;
  already_settled_payout_cents: number;
  already_paid_payout_cents: number;
  unsettled_returned_count: number;
  orders?: CommissionOrderLine[];
}

export interface CommissionSettlementRow {
  id: string;
  user_id: string;
  rep_name: string;
  rep_email: string;
  period_month: string;
  period_from: string;
  period_to: string;
  currency: string;
  eligibility_rule: CommissionEligibilityRule;
  eligible_orders_count: number;
  returned_orders_count: number;
  gross_sales_cents: number;
  base_commission_cents: number;
  bonus_cents: number;
  penalties_cents: number;
  manual_adjustment_cents: number;
  total_payout_cents: number;
  status: 'approved' | 'paid' | 'voided';
  payment_method: string | null;
  payment_reference: string | null;
  paid_at: string | null;
  notes: string;
  created_at: string;
}

export function resolveMonthWindow(monthInput?: string | null): {
  period_month: string;
  period_from: string;
  period_to: string;
} {
  const fallback = new Date().toISOString().slice(0, 7);
  const valid =
    monthInput && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthInput.trim())
      ? monthInput.trim()
      : fallback;

  const [yStr, mStr] = valid.split('-');
  const year = Number(yStr);
  const monthNum = Number(mStr);
  const lastDay = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
  const dd = String(lastDay).padStart(2, '0');

  return {
    period_month: valid,
    period_from: `${valid}-01 00:00:00`,
    period_to: `${valid}-${dd} 23:59:59`,
  };
}

export function defaultRepCommissionRule(userId: string): RepCommissionRule {
  return {
    user_id: userId,
    commission_mode: 'offer_default',
    rate_pct: 5,
    fixed_per_order_cents: 0,
    eligibility_rule: 'delivered_and_paid',
    monthly_goal_cents: 0,
    goal_bonus_cents: 0,
    return_penalty_cents: 0,
    active: true,
    notes: '',
    is_custom: false,
  };
}

export function computeOrderCommissionCents(params: {
  grossRevenueCents: number;
  offerSalesCommissionPct: number;
  rule: RepCommissionRule;
  currency: string;
}): { cents: number; label: string } {
  const gross = Math.max(0, Math.round(params.grossRevenueCents || 0));
  const { rule, offerSalesCommissionPct, currency } = params;

  if (rule.commission_mode === 'fixed_pct') {
    const pct = Math.max(0, Number(rule.rate_pct || 0));
    return {
      cents: Math.round((gross * pct) / 100),
      label: `${pct}% (Fijo asesor)`,
    };
  }

  if (rule.commission_mode === 'per_order_fixed') {
    const fixed = Math.max(0, Math.round(rule.fixed_per_order_cents || 0));
    return {
      cents: fixed,
      label: `${currency} ${(fixed / 100).toFixed(2)} / pedido`,
    };
  }

  if (rule.commission_mode === 'hybrid') {
    const pct = Math.max(0, Number(rule.rate_pct || 0));
    const fixed = Math.max(0, Math.round(rule.fixed_per_order_cents || 0));
    const pctCents = Math.round((gross * pct) / 100);
    return {
      cents: pctCents + fixed,
      label: `${pct}% + ${currency} ${(fixed / 100).toFixed(2)}`,
    };
  }

  // offer_default: prioriza el % de comisión de la oferta; si la oferta tiene 0%, usa tasa respaldo del asesor
  const offerPct = Math.max(0, Number(offerSalesCommissionPct || 0));
  if (offerPct > 0) {
    return {
      cents: Math.round((gross * offerPct) / 100),
      label: `${offerPct}% (Oferta)`,
    };
  }
  const fallbackPct = Math.max(0, Number(rule.rate_pct || 0));
  return {
    cents: Math.round((gross * fallbackPct) / 100),
    label: `${fallbackPct}% (Base asesor)`,
  };
}

export async function computeTenantCommissions(params: {
  db: D1Database;
  tenantId: string;
  month?: string | null;
  onlyUserId?: string | null;
  includeOrders?: boolean;
}): Promise<{
  currency: string;
  period_month: string;
  period_from: string;
  period_to: string;
  reps: RepCommissionSummary[];
  unassigned_orders_count: number;
  unassigned_sales_cents: number;
  settlements: CommissionSettlementRow[];
}> {
  const { db, tenantId, onlyUserId, includeOrders = false } = params;
  const win = resolveMonthWindow(params.month);

  const [
    tenantRow,
    usersRes,
    rulesRes,
    salesRes,
    settlementsRes,
    paidBonusRes,
  ] = await Promise.all([
    db
      .prepare('SELECT currency FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ currency: string }>(),
    db
      .prepare(
        onlyUserId
          ? `SELECT id, name, email, role, role_label, active
             FROM users
             WHERE tenant_id = ? AND id = ?`
          : `SELECT id, name, email, role, role_label, active
             FROM users
             WHERE tenant_id = ? AND role != 'AGENCY_ADMIN'
             ORDER BY active DESC, name ASC`
      )
      .bind(...(onlyUserId ? [tenantId, onlyUserId] : [tenantId]))
      .all<{
        id: string;
        name: string;
        email: string;
        role: string;
        role_label: string;
        active: number;
      }>(),
    db
      .prepare(
        `SELECT * FROM rep_commission_rules WHERE tenant_id = ?`
      )
      .bind(tenantId)
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT dos.id AS sale_id,
                dos.deal_id,
                dos.offer_code_snapshot,
                dos.offer_name_snapshot,
                dos.quantity_packs,
                dos.total_units,
                dos.gross_revenue_cents,
                dos.fulfillment_status,
                dos.sold_at,
                dos.delivered_at,
                d.title AS deal_title,
                d.owner_id,
                TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
                COALESCE(so.sales_commission_pct, 0) AS offer_sales_commission_pct,
                COALESCE(
                  (SELECT SUM(dp.amount_cents)
                   FROM deal_payments dp
                   WHERE dp.deal_id = dos.deal_id AND dp.tenant_id = dos.tenant_id),
                  0
                ) AS deal_paid_cents,
                COALESCE(
                  (SELECT SUM(dos2.gross_revenue_cents)
                   FROM deal_offer_sales dos2
                   WHERE dos2.deal_id = dos.deal_id
                     AND dos2.tenant_id = dos.tenant_id
                     AND dos2.fulfillment_status != 'cancelled'),
                  dos.gross_revenue_cents
                ) AS deal_total_sales_cents,
                csi.settlement_id AS settled_id,
                csi.commission_cents AS settled_commission_cents,
                csi.item_kind AS settled_item_kind,
                cs.status AS settled_status
         FROM deal_offer_sales dos
         JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
         LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
         LEFT JOIN sales_offers so ON so.id = dos.offer_id AND so.tenant_id = dos.tenant_id
         LEFT JOIN commission_settlement_items csi
           ON csi.deal_offer_sale_id = dos.id AND csi.tenant_id = dos.tenant_id
         LEFT JOIN commission_settlements cs
           ON cs.id = csi.settlement_id AND cs.tenant_id = dos.tenant_id AND cs.status != 'voided'
         WHERE dos.tenant_id = ?
           AND d.deleted_at IS NULL
           AND d.status = 'won'
           AND dos.fulfillment_status != 'cancelled'
           AND (
             (dos.sold_at >= ? AND dos.sold_at <= ?)
             OR (dos.delivered_at IS NOT NULL AND dos.delivered_at >= ? AND dos.delivered_at <= ?)
             OR (cs.period_month = ?)
             OR EXISTS (
               SELECT 1 FROM deal_payments dp
               WHERE dp.deal_id = dos.deal_id
                 AND dp.tenant_id = dos.tenant_id
                 AND dp.paid_at >= ?
                 AND dp.paid_at <= ?
             )
           )
           AND (cs.id IS NULL OR cs.period_month = ?)
           ${onlyUserId ? 'AND d.owner_id = ?' : ''}
         ORDER BY dos.sold_at DESC`
      )
      .bind(
        ...(onlyUserId
          ? [
              tenantId,
              win.period_from,
              win.period_to,
              win.period_from,
              win.period_to,
              win.period_month,
              win.period_from,
              win.period_to,
              win.period_month,
              onlyUserId,
            ]
          : [
              tenantId,
              win.period_from,
              win.period_to,
              win.period_from,
              win.period_to,
              win.period_month,
              win.period_from,
              win.period_to,
              win.period_month,
            ])
      )
      .all<Record<string, unknown>>(),
    db
      .prepare(
        onlyUserId
          ? `SELECT * FROM commission_settlements
             WHERE tenant_id = ? AND period_month = ? AND user_id = ?
             ORDER BY created_at DESC`
          : `SELECT * FROM commission_settlements
             WHERE tenant_id = ? AND period_month = ?
             ORDER BY created_at DESC`
      )
      .bind(
        ...(onlyUserId
          ? [tenantId, win.period_month, onlyUserId]
          : [tenantId, win.period_month])
      )
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT user_id,
                SUM(CASE WHEN bonus_cents > 0 THEN 1 ELSE 0 END) AS bonus_count,
                SUM(total_payout_cents) AS settled_payout_cents,
                SUM(CASE WHEN status = 'paid' THEN total_payout_cents ELSE 0 END) AS paid_payout_cents
         FROM commission_settlements
         WHERE tenant_id = ? AND period_month = ? AND status != 'voided'
         GROUP BY user_id`
      )
      .bind(tenantId, win.period_month)
      .all<{
        user_id: string;
        bonus_count: number;
        settled_payout_cents: number;
        paid_payout_cents: number;
      }>(),
  ]);

  const currency = tenantRow?.currency ?? 'PEN';

  const ruleMap = new Map<string, RepCommissionRule>();
  for (const r of rulesRes.results) {
    const uid = String(r.user_id);
    ruleMap.set(uid, {
      user_id: uid,
      commission_mode: String(r.commission_mode) as CommissionMode,
      rate_pct: Number(r.rate_pct ?? 5),
      fixed_per_order_cents: Number(r.fixed_per_order_cents ?? 0),
      eligibility_rule: String(r.eligibility_rule) as CommissionEligibilityRule,
      monthly_goal_cents: Number(r.monthly_goal_cents ?? 0),
      goal_bonus_cents: Number(r.goal_bonus_cents ?? 0),
      return_penalty_cents: Number(r.return_penalty_cents ?? 0),
      active: Number(r.active ?? 1) === 1,
      notes: String(r.notes ?? ''),
      is_custom: true,
    });
  }

  const settledStatsByRep = new Map<
    string,
    { bonusPaid: boolean; settledPayoutCents: number; paidPayoutCents: number }
  >();
  for (const row of paidBonusRes.results) {
    settledStatsByRep.set(row.user_id, {
      bonusPaid: Number(row.bonus_count ?? 0) > 0,
      settledPayoutCents: Number(row.settled_payout_cents ?? 0),
      paidPayoutCents: Number(row.paid_payout_cents ?? 0),
    });
  }

  const repMap = new Map<
    string,
    {
      user: {
        id: string;
        name: string;
        email: string;
        role: string;
        role_label: string;
        active: boolean;
      };
      rule: RepCommissionRule;
      orders: CommissionOrderLine[];
    }
  >();

  for (const u of usersRes.results) {
    repMap.set(u.id, {
      user: {
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        role_label: u.role_label,
        active: Number(u.active ?? 1) === 1,
      },
      rule: ruleMap.get(u.id) ?? defaultRepCommissionRule(u.id),
      orders: [],
    });
  }

  let unassignedOrdersCount = 0;
  let unassignedSalesCents = 0;

  for (const row of salesRes.results) {
    const ownerId = row.owner_id ? String(row.owner_id) : null;
    const grossCents = Number(row.gross_revenue_cents ?? 0);

    if (!ownerId || !repMap.has(ownerId)) {
      if (!onlyUserId) {
        unassignedOrdersCount++;
        unassignedSalesCents += grossCents;
      }
      continue;
    }

    const bucket = repMap.get(ownerId)!;
    const rule = bucket.rule;

    const dealPaidCents = Number(row.deal_paid_cents ?? 0);
    const dealTotalSalesCents = Number(row.deal_total_sales_cents ?? grossCents);
    const paidCents =
      dealTotalSalesCents > 0 && dealPaidCents >= dealTotalSalesCents
        ? grossCents
        : Math.min(grossCents, dealPaidCents);
    const balanceDueCents = Math.max(0, grossCents - paidCents);

    const fStatus = String(row.fulfillment_status) as
      | 'pending'
      | 'shipped'
      | 'delivered'
      | 'returned';
    const offerCommPct = Number(row.offer_sales_commission_pct ?? 0);

    const calc = computeOrderCommissionCents({
      grossRevenueCents: grossCents,
      offerSalesCommissionPct: offerCommPct,
      rule,
      currency,
    });

    const settledId =
      row.settled_id && row.settled_status ? String(row.settled_id) : null;
    const settledStatus =
      row.settled_status === 'approved' || row.settled_status === 'paid'
        ? (row.settled_status as 'approved' | 'paid')
        : null;

    let state: CommissionOrderState;
    let stateReason: string;
    let commissionCents = 0;
    let potentialCommissionCents = 0;
    let penaltyCents = 0;

    if (settledId && settledStatus) {
      state = 'settled';
      stateReason =
        settledStatus === 'paid'
          ? 'Liquidado y pagado'
          : 'Incluido en liquidación aprobada';
      const settledComm = Number(row.settled_commission_cents ?? 0);
      if (row.settled_item_kind === 'return_penalty') {
        penaltyCents = Math.abs(settledComm);
      } else {
        commissionCents = settledComm;
      }
    } else if (fStatus === 'returned') {
      state = 'returned';
      penaltyCents = Math.max(0, rule.return_penalty_cents);
      stateReason =
        penaltyCents > 0
          ? 'Pedido devuelto (COD) · aplica penalidad configurada'
          : 'Pedido devuelto (COD) · no genera comisión';
    } else if (rule.eligibility_rule === 'won_any') {
      state = 'eligible';
      commissionCents = calc.cents;
      stateReason = 'Listo para liquidar (regla: al ganar venta)';
    } else if (fStatus !== 'delivered') {
      state = 'pending_delivery';
      potentialCommissionCents = calc.cents;
      stateReason =
        fStatus === 'shipped'
          ? 'En camino — se libera al confirmar entrega'
          : 'Pendiente de despacho — se libera al entregar';
    } else if (
      rule.eligibility_rule === 'delivered_and_paid' &&
      balanceDueCents > 0
    ) {
      state = 'pending_payment';
      potentialCommissionCents = calc.cents;
      stateReason = 'Entregado — pendiente de conciliar cobro COD al 100%';
    } else {
      state = 'eligible';
      commissionCents = calc.cents;
      stateReason =
        rule.eligibility_rule === 'delivered_and_paid'
          ? 'Entregado y cobrado al 100% · listo para liquidar'
          : 'Entregado · listo para liquidar';
    }

    bucket.orders.push({
      sale_id: String(row.sale_id),
      deal_id: String(row.deal_id),
      deal_title: String(row.deal_title ?? ''),
      contact_name:
        row.contact_name && String(row.contact_name).trim()
          ? String(row.contact_name).trim()
          : null,
      offer_code: String(row.offer_code_snapshot ?? ''),
      offer_name: String(row.offer_name_snapshot ?? ''),
      quantity_packs: Number(row.quantity_packs ?? 1),
      total_units: Number(row.total_units ?? 1),
      gross_revenue_cents: grossCents,
      paid_cents: paidCents,
      balance_due_cents: balanceDueCents,
      fulfillment_status: fStatus,
      sold_at: String(row.sold_at),
      delivered_at: row.delivered_at ? String(row.delivered_at) : null,
      state,
      state_reason: stateReason,
      rate_applied_label: calc.label,
      commission_cents: commissionCents,
      potential_commission_cents: potentialCommissionCents,
      penalty_cents: penaltyCents,
      settlement_id: settledId,
      settlement_status: settledStatus,
    });
  }

  const reps: RepCommissionSummary[] = [];
  for (const { user, rule, orders } of repMap.values()) {
    let eligibleCount = 0;
    let pendingDeliveryCount = 0;
    let pendingPaymentCount = 0;
    let returnedCount = 0;
    let unsettledReturnedCount = 0;
    let settledCount = 0;

    let eligibleSalesCents = 0;
    let settledSalesCents = 0;
    let pendingSalesCents = 0;
    let eligibleBaseCommCents = 0;
    let blockedCommCents = 0;
    let unsettledPenaltiesCents = 0;

    for (const o of orders) {
      if (o.state === 'eligible') {
        eligibleCount++;
        eligibleSalesCents += o.gross_revenue_cents;
        eligibleBaseCommCents += o.commission_cents;
      } else if (o.state === 'pending_delivery') {
        pendingDeliveryCount++;
        pendingSalesCents += o.gross_revenue_cents;
        blockedCommCents += o.potential_commission_cents;
      } else if (o.state === 'pending_payment') {
        pendingPaymentCount++;
        pendingSalesCents += o.gross_revenue_cents;
        blockedCommCents += o.potential_commission_cents;
      } else if (o.state === 'returned') {
        returnedCount++;
        unsettledReturnedCount++;
        unsettledPenaltiesCents += o.penalty_cents;
      } else if (o.state === 'settled') {
        settledCount++;
        if (o.fulfillment_status === 'returned') {
          returnedCount++;
        } else {
          settledSalesCents += o.gross_revenue_cents;
        }
      }
    }

    const qualifyingGoalSalesCents = eligibleSalesCents + settledSalesCents;
    const goalProgressPct =
      rule.monthly_goal_cents > 0
        ? Math.min(
            999,
            Math.round(
              (qualifyingGoalSalesCents / rule.monthly_goal_cents) * 1000
            ) / 10
          )
        : null;
    const goalReached =
      rule.monthly_goal_cents > 0 &&
      qualifyingGoalSalesCents >= rule.monthly_goal_cents;

    const stStats = settledStatsByRep.get(user.id);
    const goalBonusAlreadyPaid = Boolean(stStats?.bonusPaid);
    const pendingBonusCents =
      goalReached && rule.goal_bonus_cents > 0 && !goalBonusAlreadyPaid
        ? rule.goal_bonus_cents
        : 0;

    const netPayableNowCents = Math.max(
      0,
      eligibleBaseCommCents + pendingBonusCents - unsettledPenaltiesCents
    );

    reps.push({
      user_id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      role_label: user.role_label,
      active: user.active,
      rule,
      total_orders_count: orders.length,
      eligible_orders_count: eligibleCount,
      pending_delivery_count: pendingDeliveryCount,
      pending_payment_count: pendingPaymentCount,
      returned_orders_count: returnedCount,
      unsettled_returned_count: unsettledReturnedCount,
      settled_orders_count: settledCount,
      eligible_sales_cents: eligibleSalesCents,
      settled_sales_cents: settledSalesCents,
      qualifying_goal_sales_cents: qualifyingGoalSalesCents,
      pending_sales_cents: pendingSalesCents,
      goal_progress_pct: goalProgressPct,
      goal_reached: goalReached,
      goal_bonus_already_paid: goalBonusAlreadyPaid,
      eligible_base_commission_cents: eligibleBaseCommCents,
      pending_bonus_cents: pendingBonusCents,
      unsettled_penalties_cents: unsettledPenaltiesCents,
      net_payable_now_cents: netPayableNowCents,
      blocked_commission_cents: blockedCommCents,
      already_settled_payout_cents: stStats?.settledPayoutCents ?? 0,
      already_paid_payout_cents: stStats?.paidPayoutCents ?? 0,
      ...(includeOrders ? { orders } : {}),
    });
  }

  // Ordenar por monto listo a liquidar DESC, luego ventas calificadas DESC
  reps.sort(
    (a, b) =>
      b.net_payable_now_cents - a.net_payable_now_cents ||
      b.qualifying_goal_sales_cents - a.qualifying_goal_sales_cents ||
      a.name.localeCompare(b.name)
  );

  const settlements: CommissionSettlementRow[] = settlementsRes.results.map(
    (r) => ({
      id: String(r.id),
      user_id: String(r.user_id),
      rep_name: String(r.rep_name_snapshot),
      rep_email: String(r.rep_email_snapshot ?? ''),
      period_month: String(r.period_month),
      period_from: String(r.period_from),
      period_to: String(r.period_to),
      currency: String(r.currency || currency),
      eligibility_rule: String(
        r.eligibility_rule_snapshot || 'delivered_and_paid'
      ) as CommissionEligibilityRule,
      eligible_orders_count: Number(r.eligible_orders_count ?? 0),
      returned_orders_count: Number(r.returned_orders_count ?? 0),
      gross_sales_cents: Number(r.gross_sales_cents ?? 0),
      base_commission_cents: Number(r.base_commission_cents ?? 0),
      bonus_cents: Number(r.bonus_cents ?? 0),
      penalties_cents: Number(r.penalties_cents ?? 0),
      manual_adjustment_cents: Number(r.manual_adjustment_cents ?? 0),
      total_payout_cents: Number(r.total_payout_cents ?? 0),
      status: String(r.status) as 'approved' | 'paid' | 'voided',
      payment_method: r.payment_method ? String(r.payment_method) : null,
      payment_reference: r.payment_reference
        ? String(r.payment_reference)
        : null,
      paid_at: r.paid_at ? String(r.paid_at) : null,
      notes: String(r.notes ?? ''),
      created_at: String(r.created_at),
    })
  );

  return {
    currency,
    period_month: win.period_month,
    period_from: win.period_from,
    period_to: win.period_to,
    reps,
    unassigned_orders_count: unassignedOrdersCount,
    unassigned_sales_cents: unassignedSalesCents,
    settlements,
  };
}
