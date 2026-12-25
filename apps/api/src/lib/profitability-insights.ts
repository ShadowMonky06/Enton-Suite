/**
 * Puente Rentabilidad → EntonGrowth:
 * 1. Motor real de Recomendaciones P1–P4 alimentado por ventas entregadas,
 *    IGV, COGS por variante, stock real, devoluciones COD y cruce ctwa_ad_id.
 * 2. Cálculo real de Cohortes de Recompra (LTA 30/60/90/180d) desde el CRM.
 */

import { createId } from './ids';

function fmtMoney(cents: number, currency: string): string {
  const val = (cents / 100).toLocaleString('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${currency} ${val}`;
}

export interface GeneratedInsightSummary {
  generated_count: number;
  p1_cpa_alerts: number;
  p2_return_alerts: number;
  p3_stock_alerts: number;
  p4_scale_alerts: number;
}

/**
 * Analiza los últimos 30 días de datos reales de Rentabilidad + Meta Ads
 * y genera/actualiza alertas accionables P1 → P4 en `growth_recommendations`.
 * Respeta alertas ya `applied` o `dismissed` para no repetir avisos resueltos.
 */
export async function syncProfitabilityRecommendations(
  db: D1Database,
  tenantId: string
): Promise<GeneratedInsightSummary> {
  const sinceDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);

  const [tenantRow, salesRes, creativesRes, lowStockSoldRes] = await Promise.all([
    db
      .prepare('SELECT currency FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ currency: string }>(),
    db
      .prepare(
        `SELECT dos.id, dos.deal_id, dos.offer_id, dos.offer_code_snapshot,
                dos.offer_name_snapshot, dos.gross_revenue_cents,
                dos.net_revenue_cents, dos.contribution_margin_cents,
                dos.fulfillment_status, dos.return_shipping_loss_cents,
                dos.tax_regime_snapshot,
                COALESCE(dos.ctwa_ad_id_snapshot, ct.ctwa_ad_id) AS ad_id
         FROM deal_offer_sales dos
         JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
         LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
         WHERE dos.tenant_id = ?
           AND d.deleted_at IS NULL
           AND d.status = 'won'
           AND dos.fulfillment_status != 'cancelled'
           AND dos.sold_at >= ?`
      )
      .bind(tenantId, sinceDate)
      .all<{
        id: string;
        deal_id: string;
        offer_id: string | null;
        offer_code_snapshot: string;
        offer_name_snapshot: string;
        gross_revenue_cents: number;
        net_revenue_cents: number;
        contribution_margin_cents: number;
        fulfillment_status: 'pending' | 'shipped' | 'delivered' | 'returned';
        return_shipping_loss_cents: number;
        tax_regime_snapshot: string;
        ad_id: string | null;
      }>(),
    db
      .prepare(
        `SELECT external_ad_id, ad_name, campaign_name, spend
         FROM growth_ad_creatives
         WHERE tenant_id = ? AND external_ad_id IS NOT NULL`
      )
      .bind(tenantId)
      .all<{
        external_ad_id: string;
        ad_name: string;
        campaign_name: string;
        spend: number;
      }>(),
    db
      .prepare(
        `SELECT pv.id AS variant_id, pv.sku, pv.variant_label, pv.stock_qty,
                pv.low_stock_threshold, p.name AS product_name,
                SUM(dosv.quantity) AS sold_30d
         FROM deal_offer_sale_variants dosv
         JOIN deal_offer_sales dos ON dos.id = dosv.deal_offer_sale_id AND dos.tenant_id = dosv.tenant_id
         JOIN product_variants pv ON pv.id = dosv.variant_id AND pv.tenant_id = dosv.tenant_id
         JOIN products p ON p.id = pv.product_id AND p.tenant_id = pv.tenant_id
         WHERE dosv.tenant_id = ?
           AND dos.fulfillment_status IN ('pending', 'shipped', 'delivered')
           AND dos.sold_at >= ?
           AND p.track_inventory = 1
           AND pv.active = 1
           AND pv.stock_qty <= pv.low_stock_threshold
         GROUP BY pv.id
         ORDER BY sold_30d DESC
         LIMIT 3`
      )
      .bind(tenantId, sinceDate)
      .all<{
        variant_id: string;
        sku: string;
        variant_label: string;
        stock_qty: number;
        low_stock_threshold: number;
        product_name: string;
        sold_30d: number;
      }>(),
  ]);

  const currency = tenantRow?.currency ?? 'PEN';
  const creativeMap = new Map<
    string,
    { ad_name: string; campaign_name: string; spend_cents: number }
  >();
  for (const cr of creativesRes.results) {
    const id = cr.external_ad_id.trim();
    const prev = creativeMap.get(id);
    creativeMap.set(id, {
      ad_name: cr.ad_name,
      campaign_name: cr.campaign_name,
      spend_cents:
        (prev?.spend_cents ?? 0) + Math.round(Number(cr.spend ?? 0) * 100),
    });
  }

  // Agrupar desempeño por anuncio ctwa_ad_id
  const byAd = new Map<
    string,
    {
      delivered_deals: Set<string>;
      returned_deals: Set<string>;
      contribution_cents: number;
      return_loss_cents: number;
      regime: string;
    }
  >();

  // Agrupar desempeño por oferta
  const byOffer = new Map<
    string,
    {
      offer_name: string;
      offer_code: string;
      delivered_deals: Set<string>;
      returned_deals: Set<string>;
      net_revenue_cents: number;
      contribution_cents: number;
      attributed_spend_cents: number;
      return_loss_cents: number;
    }
  >();

  for (const s of salesRes.results) {
    const adId = s.ad_id?.trim() || null;
    if (adId) {
      const a = byAd.get(adId) ?? {
        delivered_deals: new Set<string>(),
        returned_deals: new Set<string>(),
        contribution_cents: 0,
        return_loss_cents: 0,
        regime: s.tax_regime_snapshot,
      };
      if (s.fulfillment_status === 'delivered') {
        a.delivered_deals.add(s.deal_id);
        a.contribution_cents += Number(s.contribution_margin_cents ?? 0);
      } else if (s.fulfillment_status === 'returned') {
        a.returned_deals.add(s.deal_id);
        a.return_loss_cents += Number(s.return_shipping_loss_cents ?? 0);
      }
      byAd.set(adId, a);
    }

    const oKey = s.offer_id || s.offer_code_snapshot;
    const o = byOffer.get(oKey) ?? {
      offer_name: s.offer_name_snapshot,
      offer_code: s.offer_code_snapshot,
      delivered_deals: new Set<string>(),
      returned_deals: new Set<string>(),
      net_revenue_cents: 0,
      contribution_cents: 0,
      attributed_spend_cents: 0,
      return_loss_cents: 0,
    };
    if (s.fulfillment_status === 'delivered') {
      o.delivered_deals.add(s.deal_id);
      o.net_revenue_cents += Number(s.net_revenue_cents ?? 0);
      o.contribution_cents += Number(s.contribution_margin_cents ?? 0);
    } else if (s.fulfillment_status === 'returned') {
      o.returned_deals.add(s.deal_id);
      o.return_loss_cents += Number(s.return_shipping_loss_cents ?? 0);
    }
    byOffer.set(oKey, o);
  }

  // Prorratear gasto del anuncio a las ofertas entregadas (siguiendo al lead)
  for (const s of salesRes.results) {
    if (s.fulfillment_status !== 'delivered') continue;
    const adId = s.ad_id?.trim() || null;
    if (!adId) continue;
    const cr = creativeMap.get(adId);
    const adStat = byAd.get(adId);
    if (!cr || !adStat || adStat.delivered_deals.size === 0) continue;
    const perDealSpend = Math.round(cr.spend_cents / adStat.delivered_deals.size);
    const oKey = s.offer_id || s.offer_code_snapshot;
    const o = byOffer.get(oKey);
    if (o) o.attributed_spend_cents += perDealSpend;
  }

  interface RecCandidate {
    rule_code: string;
    priority_tier: 1 | 2 | 3 | 4;
    tier_label: string;
    severity: 'critical' | 'high' | 'medium' | 'opportunity';
    title: string;
    summary: string;
    recommended_action: string;
    channel: string;
    entity_ref: string;
    current_sample: number;
    min_sample: number;
  }

  const candidates: RecCandidate[] = [];
  let p1Count = 0;
  let p2Count = 0;
  let p3Count = 0;
  let p4Count = 0;

  // P1: Anuncio con CPA Real > CPA Máximo Real (descontando IGV y COGS por variante)
  for (const [adId, adStat] of byAd.entries()) {
    const cr = creativeMap.get(adId);
    if (!cr || cr.spend_cents <= 0 || adStat.delivered_deals.size === 0) continue;
    const realCpa = Math.round(cr.spend_cents / adStat.delivered_deals.size);
    const maxCpa = Math.max(
      0,
      Math.round(adStat.contribution_cents / adStat.delivered_deals.size)
    );
    if (realCpa > maxCpa) {
      p1Count++;
      const lossPerSale = realCpa - maxCpa;
      candidates.push({
        rule_code: 'PROFIT_AD_CPA_EXCEEDS_MAX',
        priority_tier: 1,
        tier_label: 'Fuga de Margen',
        severity: 'critical',
        title: `Pérdida real en "${cr.ad_name}": CPA ${fmtMoney(realCpa, currency)} supera el máximo (${fmtMoney(maxCpa, currency)})`,
        summary: `Tras descontar IGV (${adStat.regime}) y costo exacto de las variantes vendidas en ${adStat.delivered_deals.size} entrega(s), cada venta de este anuncio deja una pérdida de ${fmtMoney(lossPerSale, currency)}.`,
        recommended_action:
          'Pausa o renueva el creativo de este anuncio, o entrena al equipo de WhatsApp para hacer upsell a una oferta con mayor CPA máximo.',
        channel: 'META',
        entity_ref: adId,
        current_sample: adStat.delivered_deals.size,
        min_sample: 2,
      });
    }
  }

  // P2: Anuncio con alta tasa de devolución contraentrega (>= 30%)
  for (const [adId, adStat] of byAd.entries()) {
    const resolved = adStat.delivered_deals.size + adStat.returned_deals.size;
    if (resolved < 2) continue;
    const returnRatePct = Math.round(
      (adStat.returned_deals.size / resolved) * 100
    );
    if (returnRatePct >= 30) {
      p2Count++;
      const cr = creativeMap.get(adId);
      const adName = cr?.ad_name ?? `Anuncio ${adId}`;
      candidates.push({
        rule_code: 'PROFIT_AD_HIGH_RETURN_RATE',
        priority_tier: 2,
        tier_label: 'Entregas y COD',
        severity: 'high',
        title: `Alta devolución (${returnRatePct}%) en "${adName}"`,
        summary: `${adStat.returned_deals.size} de ${resolved} pedidos de este anuncio fueron devueltos/rechazados, generando ${fmtMoney(adStat.return_loss_cents, currency)} en flete perdido.`,
        recommended_action:
          'Activa CAPI Purchase solo al confirmar entrega, pide adelanto de envío en zonas conflictivas y revisa el mensaje de calificación en WhatsApp.',
        channel: 'META',
        entity_ref: adId,
        current_sample: resolved,
        min_sample: 2,
      });
    }
  }

  // P3: Variante ganadora con stock bajo/agotado
  for (const v of lowStockSoldRes.results) {
    p3Count++;
    candidates.push({
      rule_code: 'PROFIT_WINNER_VARIANT_LOW_STOCK',
      priority_tier: 3,
      tier_label: 'Stock y Variantes',
      severity: v.stock_qty <= 0 ? 'high' : 'medium',
      title: `Stock crítico en variante ganadora: ${v.product_name} · ${v.variant_label} (${v.stock_qty} disp.)`,
      summary: `El SKU ${v.sku} vendió ${v.sold_30d} unidad(es) en los últimos 30 días y hoy le quedan ${v.stock_qty} (mínimo configurado: ${v.low_stock_threshold}).`,
      recommended_action:
        'Repón esta variante antes de seguir pautando o avisa a tus asesores para ofrecer colores/tallas alternativos en el Pack Libre.',
      channel: 'ALL',
      entity_ref: v.sku,
      current_sample: Number(v.sold_30d),
      min_sample: 1,
    });
  }

  // P4: Oferta lista para escalar (>= 2 entregas, >= 80% entrega, >= 25% margen neto real)
  for (const [, o] of byOffer.entries()) {
    const delivered = o.delivered_deals.size;
    if (delivered < 2) continue;
    const resolved = delivered + o.returned_deals.size;
    const delivRate = resolved > 0 ? (delivered / resolved) * 100 : 100;
    const netProfit =
      o.contribution_cents - o.attributed_spend_cents - o.return_loss_cents;
    const marginPct =
      o.net_revenue_cents > 0 ? (netProfit / o.net_revenue_cents) * 100 : 0;
    const maxCpa = Math.round(o.contribution_cents / delivered);
    const realCpa = Math.round(o.attributed_spend_cents / delivered);
    const cpaHealthy = o.attributed_spend_cents === 0 || realCpa <= maxCpa * 0.75;

    if (delivRate >= 80 && marginPct >= 25 && cpaHealthy) {
      p4Count++;
      candidates.push({
        rule_code: 'PROFIT_OFFER_SCALE_OPPORTUNITY',
        priority_tier: 4,
        tier_label: 'Crecimiento y Escala',
        severity: 'opportunity',
        title: `Oportunidad de escala en "${o.offer_name}" (${Math.round(marginPct)}% margen real)`,
        summary: `Tiene ${delivered} entrega(s) (${Math.round(delivRate)}% tasa de entrega), utilidad neta real de ${fmtMoney(netProfit, currency)} y CPA máximo aguantable de ${fmtMoney(maxCpa, currency)}.`,
        recommended_action:
          'Aumenta +20% presupuesto en los anuncios que traen compradores de esta oferta o utilízala como oferta principal de upsell en WhatsApp.',
        channel: 'ALL',
        entity_ref: o.offer_code,
        current_sample: delivered,
        min_sample: 2,
      });
    }
  }

  let generatedCount = 0;
  for (const cand of candidates) {
    const existing = await db
      .prepare(
        `SELECT id, status FROM growth_recommendations
         WHERE tenant_id = ? AND rule_code = ? AND entity_ref = ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .bind(tenantId, cand.rule_code, cand.entity_ref)
      .first<{ id: string; status: string }>();

    if (existing) {
      if (existing.status === 'pending') {
        await db
          .prepare(
            `UPDATE growth_recommendations
             SET title = ?, summary = ?, recommended_action = ?, severity = ?,
                 current_sample = ?, updated_at = datetime('now')
             WHERE id = ? AND tenant_id = ?`
          )
          .bind(
            cand.title,
            cand.summary,
            cand.recommended_action,
            cand.severity,
            cand.current_sample,
            existing.id,
            tenantId
          )
          .run();
      }
      continue;
    }

    await db
      .prepare(
        `INSERT INTO growth_recommendations (
           id, tenant_id, rule_code, priority_tier, tier_label, severity,
           title, summary, recommended_action, channel, entity_ref, status,
           current_sample, min_sample, cooldown_hours, is_blocked
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, 24, 0)`
      )
      .bind(
        createId('grec'),
        tenantId,
        cand.rule_code,
        cand.priority_tier,
        cand.tier_label,
        cand.severity,
        cand.title,
        cand.summary,
        cand.recommended_action,
        cand.channel,
        cand.entity_ref,
        cand.current_sample,
        cand.min_sample
      )
      .run();
    generatedCount++;
  }

  return {
    generated_count: generatedCount,
    p1_cpa_alerts: p1Count,
    p2_return_alerts: p2Count,
    p3_stock_alerts: p3Count,
    p4_scale_alerts: p4Count,
  };
}

export interface RealCohortRow {
  id: string;
  cohort_month: string;
  channel: string;
  customers_acquired: number;
  avg_cpa: number;
  lta_30d: number;
  lta_60d: number;
  lta_90d: number;
  lta_180d: number;
  repeat_rate_90d_pct: number;
  lta90_to_cpa_ratio: number;
}

/**
 * Calcula cohortes reales de adquisición y recompra (LTA 30/60/90/180 días)
 * a partir de las ventas entregadas (`deal_offer_sales`) del CRM.
 */
export async function computeRealCohortsLta(
  db: D1Database,
  tenantId: string,
  channel = 'ALL'
): Promise<RealCohortRow[]> {
  const { results: rows } = await db
    .prepare(
      `SELECT d.primary_contact_id AS contact_id,
              COALESCE(dos.source_snapshot, d.source, 'MANUAL') AS source_channel,
              dos.gross_revenue_cents,
              dos.sold_at
       FROM deal_offer_sales dos
       JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
       WHERE dos.tenant_id = ?
         AND d.deleted_at IS NULL
         AND d.status = 'won'
         AND dos.fulfillment_status = 'delivered'
         AND d.primary_contact_id IS NOT NULL
       ORDER BY dos.sold_at ASC`
    )
    .bind(tenantId)
    .all<{
      contact_id: string;
      source_channel: string;
      gross_revenue_cents: number;
      sold_at: string;
    }>();

  if (rows.length === 0) return [];

  const toMs = (s: string) =>
    Date.parse(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);

  // Agrupar compras por cliente
  const byCustomer = new Map<
    string,
    {
      firstMs: number;
      cohortMonth: string;
      channel: string;
      orders: Array<{ ms: number; rev: number }>;
    }
  >();

  for (const r of rows) {
    const ms = toMs(r.sold_at);
    if (!Number.isFinite(ms)) continue;
    const rev = Number(r.gross_revenue_cents ?? 0) / 100;
    const ch = String(r.source_channel || 'MANUAL').toUpperCase();
    const existing = byCustomer.get(r.contact_id);
    if (!existing) {
      byCustomer.set(r.contact_id, {
        firstMs: ms,
        cohortMonth: r.sold_at.slice(0, 7),
        channel: ch,
        orders: [{ ms, rev }],
      });
    } else {
      existing.orders.push({ ms, rev });
    }
  }

  const buckets = new Map<
    string,
    {
      cohortMonth: string;
      channel: string;
      customers: number;
      sum30: number;
      sum60: number;
      sum90: number;
      sum180: number;
      repeat90: number;
    }
  >();

  const DAY_MS = 24 * 60 * 60 * 1000;
  for (const cust of byCustomer.values()) {
    if (channel !== 'ALL' && cust.channel !== channel) continue;
    const key = `${cust.cohortMonth}::${cust.channel}`;
    const b = buckets.get(key) ?? {
      cohortMonth: cust.cohortMonth,
      channel: cust.channel,
      customers: 0,
      sum30: 0,
      sum60: 0,
      sum90: 0,
      sum180: 0,
      repeat90: 0,
    };
    b.customers++;
    let ordersWithin90 = 0;
    for (const o of cust.orders) {
      const diffDays = (o.ms - cust.firstMs) / DAY_MS;
      if (diffDays <= 30) b.sum30 += o.rev;
      if (diffDays <= 60) b.sum60 += o.rev;
      if (diffDays <= 90) {
        b.sum90 += o.rev;
        ordersWithin90++;
      }
      if (diffDays <= 180) b.sum180 += o.rev;
    }
    if (ordersWithin90 >= 2) b.repeat90++;
    buckets.set(key, b);
  }

  return Array.from(buckets.values())
    .map((b) => ({
      id: `real_coh_${b.cohortMonth}_${b.channel}`,
      cohort_month: b.cohortMonth,
      channel: b.channel,
      customers_acquired: b.customers,
      avg_cpa: 0,
      lta_30d: Math.round((b.sum30 / b.customers) * 100) / 100,
      lta_60d: Math.round((b.sum60 / b.customers) * 100) / 100,
      lta_90d: Math.round((b.sum90 / b.customers) * 100) / 100,
      lta_180d: Math.round((b.sum180 / b.customers) * 100) / 100,
      repeat_rate_90d_pct: Math.round((b.repeat90 / b.customers) * 1000) / 10,
      lta90_to_cpa_ratio: 0,
    }))
    .sort((a, b) => b.cohort_month.localeCompare(a.cohort_month))
    .slice(0, 12);
}
