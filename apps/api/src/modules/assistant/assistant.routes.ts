import { Hono } from 'hono';
import { z } from 'zod';
import {
  buildAssistantBusinessSnapshot,
  consumeTenantAiQuota,
  getTenantAiQuotaStatus,
  runWorkersAiChat,
} from '../../lib/enton-ai';
import {
  computeSaleFinancials,
  loadTenantTaxConfig,
} from '../../lib/profitability-engine';
import {
  requireAuth,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const askSchema = z.object({
  question: z.string().min(1, 'Escribe una pregunta para Enton.').max(500),
  intent: z.string().max(60).optional(),
  repurchase_days: z.number().int().min(1).max(365).optional(),
});

function fmtMoney(cents: number, currency: string): string {
  const val = (cents / 100).toLocaleString('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${currency} ${val}`;
}

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

interface AssistantMetric {
  label: string;
  value: string;
  tone?: 'emerald' | 'amber' | 'rose' | 'indigo' | 'slate';
}

interface AssistantItem {
  title: string;
  subtitle?: string;
  badge?: string;
  badge_tone?: 'emerald' | 'amber' | 'rose' | 'indigo' | 'sky' | 'slate';
  route?: string;
  contact_id?: string | null;
  whatsapp_phone?: string | null;
  whatsapp_username?: string | null;
  whatsapp_bsuid?: string | null;
  whatsapp_text?: string | null;
}

interface QuickPrompt {
  label: string;
  intent: string;
  question: string;
}

const FINANCIAL_INTENTS = new Set([
  'top_offers',
  'breakeven_status',
  'ad_leaks',
]);

const FINANCIAL_KEYWORDS = [
  'margen',
  'utilidad',
  'ganancia',
  'costo',
  'cogs',
  'igv',
  'impuesto',
  'sunat',
  'gasto fijo',
  'gastos fijos',
  'punto de equilibrio',
  'equilibrio',
  'breakeven',
  'cpa',
  'roas',
  'poas',
  'pauta',
  'rentable',
  'rentabilidad',
  'perdiendo plata',
  'perdida',
];

function detectIntent(question: string, explicitIntent?: string): string {
  if (explicitIntent?.trim()) return explicitIntent.trim();
  const q = normalizeText(question);

  // Preguntas generativas / creativas / estratégicas abiertas van directo al Copiloto IA
  if (
    q.includes('guion') ||
    q.includes('script') ||
    q.includes('redacta') ||
    q.includes('escribe') ||
    q.includes('estrategia') ||
    q.includes('consejo') ||
    q.includes('idea') ||
    q.includes('recomiend') ||
    q.includes('ayudame a') ||
    q.includes('como puedo') ||
    q.includes('como mejorar') ||
    q.includes('objecion') ||
    q.includes('argumento') ||
    q.includes('copy')
  ) {
    return 'general_lookup';
  }

  if (
    q.includes('punto de equilibrio') ||
    q.includes('equilibrio') ||
    q.includes('gasto fijo') ||
    q.includes('gastos fijos') ||
    q.includes('breakeven') ||
    q.includes('cuantas ventas faltan') ||
    q.includes('cubrir costos')
  ) {
    return 'breakeven_status';
  }
  if (
    q.includes('oferta mas rentable') ||
    q.includes('mejor oferta') ||
    q.includes('rentabilidad') ||
    q.includes('mas rentable') ||
    q.includes('margen') ||
    q.includes('cpa maximo')
  ) {
    return 'top_offers';
  }
  if (
    q.includes('anuncio') ||
    q.includes('pauta') ||
    q.includes('meta ads') ||
    q.includes('perdiendo plata') ||
    q.includes('devolucion') ||
    q.includes('cpa alto') ||
    q.includes('cpa real')
  ) {
    return 'ad_leaks';
  }
  if (
    q.includes('recompr') ||
    q.includes('reactivar') ||
    q.includes('clientes antiguos') ||
    q.includes('volver a comprar') ||
    q.includes('radar')
  ) {
    return 'repurchase_radar';
  }
  if (
    q.includes('cod') ||
    q.includes('por rendir') ||
    q.includes('saldo pendiente') ||
    q.includes('sin cobrar') ||
    q.includes('pendiente de cobro')
  ) {
    return 'cod_unpaid';
  }
  if (
    q.includes('despachar') ||
    q.includes('en camino') ||
    q.includes('pedidos pendientes') ||
    q.includes('entregas')
  ) {
    return 'fulfillment_pending';
  }
  if (
    q.includes('stock bajo') ||
    q.includes('agotar') ||
    q.includes('agotado') ||
    q.includes('reponer') ||
    q.includes('inventario bajo')
  ) {
    return 'stock_low';
  }
  if (
    q.includes('stock') ||
    q.includes('talla') ||
    q.includes('disponible') ||
    q.includes('quedan') ||
    q.includes('sku')
  ) {
    return 'stock_lookup';
  }
  if (
    q.includes('chat') ||
    q.includes('sin leer') ||
    q.includes('sin responder') ||
    q.includes('bandeja') ||
    q.includes('mensajes')
  ) {
    return 'unread_chats';
  }
  if (
    q.includes('resumen') ||
    q.includes('como vamos') ||
    q.includes('corte del dia') ||
    q.includes('corte de hoy') ||
    q.includes('ventas de hoy') ||
    q.includes('reporte de hoy') ||
    q.includes('estado del negocio') ||
    q.includes('estado general')
  ) {
    return 'daily_brief';
  }
  return 'general_lookup';
}

function isFinancialQuestion(question: string, intent: string): boolean {
  if (FINANCIAL_INTENTS.has(intent)) return true;
  const q = normalizeText(question);
  return FINANCIAL_KEYWORDS.some((kw) => q.includes(kw));
}

function buildQuickPrompts(canSeeFinancials: boolean): QuickPrompt[] {
  if (canSeeFinancials) {
    return [
      {
        label: 'Resumen de hoy',
        intent: 'daily_brief',
        question: 'Dame el resumen ejecutivo de hoy',
      },
      {
        label: 'Oferta más rentable',
        intent: 'top_offers',
        question: '¿Cuál es mi oferta más rentable en los últimos 30 días?',
      },
      {
        label: 'Punto de equilibrio',
        intent: 'breakeven_status',
        question: '¿Cuántas entregas me faltan para el punto de equilibrio?',
      },
      {
        label: 'Radar de recompra',
        intent: 'repurchase_radar',
        question: '¿Qué clientes están listos para recomprar?',
      },
      {
        label: 'Caja COD por rendir',
        intent: 'cod_unpaid',
        question: '¿Cuánto COD tengo pendiente por rendir?',
      },
      {
        label: 'Stock por agotarse',
        intent: 'stock_low',
        question: '¿Qué variantes están con stock bajo o agotado?',
      },
      {
        label: 'Fugas en anuncios',
        intent: 'ad_leaks',
        question: '¿Qué anuncios tienen pérdida real o alta devolución?',
      },
    ];
  }

  return [
    {
      label: 'Stock bajo / agotado',
      intent: 'stock_low',
      question: '¿Qué variantes tienen stock bajo o agotado?',
    },
    {
      label: 'Pedidos por despachar',
      intent: 'fulfillment_pending',
      question: '¿Qué pedidos están por despachar o en camino?',
    },
    {
      label: 'Cobros COD pendientes',
      intent: 'cod_unpaid',
      question: '¿Qué pedidos tienen saldo COD por cobrar?',
    },
    {
      label: 'Clientes para recompra',
      intent: 'repurchase_radar',
      question: '¿Qué clientes están listos para recomprar?',
    },
    {
      label: 'Chats sin responder',
      intent: 'unread_chats',
      question: '¿Cuántos chats tengo sin responder?',
    },
    {
      label: 'Resumen de hoy',
      intent: 'daily_brief',
      question: '¿Cómo vamos hoy?',
    },
  ];
}

export const assistantRoutes = new Hono<AppEnv>();

assistantRoutes.use('*', requireAuth, requireTenantContext);

/**
 * 1. CONTEXTO DEL COPILOTO ENTON + BASELINE REAL PARA EL SIMULADOR «¿QUÉ PASA SI...?»
 *    Privacidad estricta: para CLIENT_MEMBER omite completamente `simulator` y cifras de costos/márgenes/IGV.
 */
assistantRoutes.get('/context', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const canSeeFinancials =
    user.role === 'AGENCY_ADMIN' || user.role === 'CLIENT_OWNER';

  const enabledMods = c.get('tenantEnabledModules') ?? [];
  const activeAddons = c.get('tenantActiveAddons') ?? [];
  const activeExts = c.get('tenantActiveExtensions') ?? [];
  const profitabilityEnabled =
    user.role === 'AGENCY_ADMIN' ||
    enabledMods.includes('profitability') ||
    activeAddons.includes('addon_profitability') ||
    activeExts.includes('ext_entongrowth');
  const growthActive =
    activeExts.includes('ext_entongrowth') || enabledMods.includes('growth');

  const since30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);
  const currentMonth = new Date().toISOString().slice(0, 7);
  const repurchaseDays = Math.min(
    365,
    Math.max(1, Number(c.req.query('repurchase_days') ?? 30) || 30)
  );

  const [
    tenantRow,
    lowStockCountRow,
    unpaidCodRow,
    unreadChatsRow,
    pendingRecsRow,
    repurchaseCountRow,
  ] = await Promise.all([
    c.env.DB.prepare('SELECT id, name, currency FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ id: string; name: string; currency: string }>(),
    profitabilityEnabled
      ? c.env.DB.prepare(
          `SELECT COUNT(*) AS cnt
           FROM product_variants pv
           JOIN products p ON p.id = pv.product_id AND p.tenant_id = pv.tenant_id
           WHERE pv.tenant_id = ? AND p.active = 1 AND pv.active = 1
             AND p.track_inventory = 1 AND pv.stock_qty <= pv.low_stock_threshold`
        )
          .bind(tenantId)
          .first<{ cnt: number }>()
      : Promise.resolve({ cnt: 0 }),
    profitabilityEnabled
      ? c.env.DB.prepare(
          `SELECT COUNT(*) AS cnt
           FROM deal_offer_sales dos
           JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
           WHERE dos.tenant_id = ? AND d.deleted_at IS NULL AND d.status = 'won'
             AND dos.fulfillment_status = 'delivered'${
               repRestricted ? ' AND d.owner_id = ?' : ''
             }
             AND dos.gross_revenue_cents > COALESCE(
               (SELECT SUM(dp.amount_cents) FROM deal_payments dp
                WHERE dp.deal_id = dos.deal_id AND dp.tenant_id = dos.tenant_id), 0
             )`
        )
          .bind(...(repRestricted ? [tenantId, user.userId] : [tenantId]))
          .first<{ cnt: number }>()
      : Promise.resolve({ cnt: 0 }),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM conversations
       WHERE tenant_id = ? AND status = 'open' AND unread_count > 0${
         repRestricted ? ' AND assigned_to_user_id = ?' : ''
       }`
    )
      .bind(...(repRestricted ? [tenantId, user.userId] : [tenantId]))
      .first<{ cnt: number }>(),
    canSeeFinancials && growthActive
      ? c.env.DB.prepare(
          `SELECT COUNT(*) AS cnt FROM growth_recommendations
           WHERE tenant_id = ? AND status = 'pending'`
        )
          .bind(tenantId)
          .first<{ cnt: number }>()
      : Promise.resolve({ cnt: 0 }),
    profitabilityEnabled
      ? c.env.DB.prepare(
          `SELECT COUNT(*) AS cnt FROM (
             SELECT d.primary_contact_id
             FROM deal_offer_sales dos
             JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
             WHERE dos.tenant_id = ? AND d.deleted_at IS NULL AND d.status = 'won'
               AND dos.fulfillment_status = 'delivered'
               AND d.primary_contact_id IS NOT NULL${
                 repRestricted ? ' AND d.owner_id = ?' : ''
               }
             GROUP BY d.primary_contact_id
             HAVING (julianday('now') - julianday(MAX(COALESCE(dos.delivered_at, dos.sold_at)))) >= ?
           )`
        )
          .bind(
            ...(repRestricted
              ? [tenantId, user.userId, repurchaseDays]
              : [tenantId, repurchaseDays])
          )
          .first<{ cnt: number }>()
      : Promise.resolve({ cnt: 0 }),
  ]);

  const currency = tenantRow?.currency ?? 'PEN';
  const lowStockCount = Number(lowStockCountRow?.cnt ?? 0);
  const deliveredUnpaidCount = Number(unpaidCodRow?.cnt ?? 0);
  const unreadChatsCount = Number(unreadChatsRow?.cnt ?? 0);
  const pendingRecsCount = Number(pendingRecsRow?.cnt ?? 0);
  const repurchaseCount = Number(repurchaseCountRow?.cnt ?? 0);

  let simulator: Record<string, unknown> | null = null;

  if (canSeeFinancials && profitabilityEnabled) {
    const [
      taxConfig,
      fixedExpRow,
      sales30dRes,
      offersRes,
      componentsRes,
      productsRes,
      creativesSpendRow,
    ] = await Promise.all([
      loadTenantTaxConfig(c.env.DB, tenantId),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(amount_cents), 0) AS total_cents
         FROM business_fixed_expenses
         WHERE tenant_id = ? AND period_month = ?`
      )
        .bind(tenantId, currentMonth)
        .first<{ total_cents: number }>(),
      c.env.DB.prepare(
        `SELECT dos.deal_id, dos.offer_id, dos.offer_code_snapshot,
                dos.offer_name_snapshot, dos.offer_type_snapshot,
                dos.gross_revenue_cents, dos.cogs_gross_cents,
                dos.shipping_cents, dos.commission_cents,
                dos.contribution_margin_cents, dos.fulfillment_status,
                dos.return_shipping_loss_cents
         FROM deal_offer_sales dos
         JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
         WHERE dos.tenant_id = ? AND d.deleted_at IS NULL
           AND d.status = 'won'
           AND dos.fulfillment_status IN ('delivered', 'returned')
           AND dos.sold_at >= ?`
      )
        .bind(tenantId, since30d)
        .all<{
          deal_id: string;
          offer_id: string | null;
          offer_code_snapshot: string;
          offer_name_snapshot: string;
          offer_type_snapshot: string;
          gross_revenue_cents: number;
          cogs_gross_cents: number;
          shipping_cents: number;
          commission_cents: number;
          contribution_margin_cents: number;
          fulfillment_status: 'delivered' | 'returned';
          return_shipping_loss_cents: number;
        }>(),
      c.env.DB.prepare(
        `SELECT id, code, name, offer_type, sale_price_cents, required_qty,
                estimated_shipping_cents, payment_fee_pct, sales_commission_pct,
                free_pack_scope, free_pack_categories_json, free_pack_product_ids_json
         FROM sales_offers
         WHERE tenant_id = ? AND active = 1
         ORDER BY name ASC`
      )
        .bind(tenantId)
        .all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT soc.offer_id, soc.quantity,
                COALESCE(pv.unit_cost_cents, p.unit_cost_cents, 0) AS unit_cost_cents,
                COALESCE(p.packaging_cost_cents, 0) AS packaging_cost_cents
         FROM sales_offer_components soc
         JOIN products p ON p.id = soc.product_id AND p.tenant_id = soc.tenant_id
         LEFT JOIN product_variants pv ON pv.id = soc.variant_id AND pv.tenant_id = soc.tenant_id
         WHERE soc.tenant_id = ?`
      )
        .bind(tenantId)
        .all<{
          offer_id: string;
          quantity: number;
          unit_cost_cents: number;
          packaging_cost_cents: number;
        }>(),
      c.env.DB.prepare(
        `SELECT id, category, unit_cost_cents, packaging_cost_cents
         FROM products WHERE tenant_id = ? AND active = 1`
      )
        .bind(tenantId)
        .all<{
          id: string;
          category: string;
          unit_cost_cents: number;
          packaging_cost_cents: number;
        }>(),
      growthActive
        ? c.env.DB.prepare(
            `SELECT COALESCE(SUM(spend), 0) AS total_spend
             FROM growth_ad_creatives WHERE tenant_id = ?`
          )
            .bind(tenantId)
            .first<{ total_spend: number }>()
        : Promise.resolve({ total_spend: 0 }),
    ]);

    const marketingSpend30dCents = growthActive
      ? Math.round(Number(creativesSpendRow?.total_spend ?? 0) * 100)
      : taxConfig.manual_ad_spend_cents;

    let delivCount = 0;
    let retCount = 0;
    let sumGross = 0;
    let sumCogsGross = 0;
    let sumShip = 0;
    let sumComm = 0;
    let sumContrib = 0;
    let sumRetLoss = 0;

    const offerRealMap = new Map<
      string,
      {
        delivered: number;
        returned: number;
        gross: number;
        cogsGross: number;
        ship: number;
        comm: number;
        contrib: number;
        retLoss: number;
      }
    >();

    for (const s of sales30dRes.results) {
      const key = s.offer_id || s.offer_code_snapshot;
      const o = offerRealMap.get(key) ?? {
        delivered: 0,
        returned: 0,
        gross: 0,
        cogsGross: 0,
        ship: 0,
        comm: 0,
        contrib: 0,
        retLoss: 0,
      };
      if (s.fulfillment_status === 'delivered') {
        delivCount++;
        sumGross += Number(s.gross_revenue_cents ?? 0);
        sumCogsGross += Number(s.cogs_gross_cents ?? 0);
        sumShip += Number(s.shipping_cents ?? 0);
        sumComm += Number(s.commission_cents ?? 0);
        sumContrib += Number(s.contribution_margin_cents ?? 0);

        o.delivered++;
        o.gross += Number(s.gross_revenue_cents ?? 0);
        o.cogsGross += Number(s.cogs_gross_cents ?? 0);
        o.ship += Number(s.shipping_cents ?? 0);
        o.comm += Number(s.commission_cents ?? 0);
        o.contrib += Number(s.contribution_margin_cents ?? 0);
      } else {
        retCount++;
        const loss = Number(s.return_shipping_loss_cents ?? 0);
        sumRetLoss += loss;
        o.returned++;
        o.retLoss += loss;
      }
      offerRealMap.set(key, o);
    }

    const avgProductUnitCost =
      productsRes.results.length > 0
        ? Math.round(
            productsRes.results.reduce(
              (s, p) =>
                s +
                Number(p.unit_cost_cents ?? 0) +
                Number(p.packaging_cost_cents ?? 0),
              0
            ) / productsRes.results.length
          )
        : 0;

    const compsByOffer = new Map<string, number>();
    for (const comp of componentsRes.results) {
      const prev = compsByOffer.get(comp.offer_id) ?? 0;
      compsByOffer.set(
        comp.offer_id,
        prev +
          Number(comp.quantity ?? 1) *
            (Number(comp.unit_cost_cents ?? 0) +
              Number(comp.packaging_cost_cents ?? 0))
      );
    }

    const offersForSim = offersRes.results.map((o) => {
      const id = String(o.id);
      const real = offerRealMap.get(id);
      const paymentFeePct = Number(o.payment_fee_pct ?? 0);
      const salesCommPct = Number(o.sales_commission_pct ?? 0);
      const estShip = Number(o.estimated_shipping_cents ?? 0);
      const salePrice = Number(o.sale_price_cents ?? 0);
      const reqQty = Number(o.required_qty ?? 1);

      let estCogsGross = compsByOffer.get(id) ?? 0;
      if (estCogsGross === 0 && o.offer_type === 'free_pack') {
        const scope = String(o.free_pack_scope ?? 'all');
        const cats = JSON.parse(
          String(o.free_pack_categories_json || '[]')
        ) as string[];
        const pids = JSON.parse(
          String(o.free_pack_product_ids_json || '[]')
        ) as string[];
        const eligible = productsRes.results.filter((p) => {
          if (scope === 'categories' && cats.length > 0) {
            return cats.includes(p.category);
          }
          if (scope === 'products' && pids.length > 0) {
            return pids.includes(p.id);
          }
          return true;
        });
        const avgEligible =
          eligible.length > 0
            ? Math.round(
                eligible.reduce(
                  (s, p) =>
                    s +
                    Number(p.unit_cost_cents ?? 0) +
                    Number(p.packaging_cost_cents ?? 0),
                  0
                ) / eligible.length
              )
            : avgProductUnitCost;
        estCogsGross = avgEligible * reqQty;
      }

      if (real && real.delivered > 0) {
        const avgGross = Math.round(real.gross / real.delivered);
        const avgCogs = Math.round(real.cogsGross / real.delivered);
        const avgShip = Math.round(real.ship / real.delivered);
        const avgComm = Math.round(real.comm / real.delivered);
        const avgMaxCpa = Math.max(0, Math.round(real.contrib / real.delivered));
        const resolved = real.delivered + real.returned;
        const retRate =
          resolved > 0
            ? Math.round((real.returned / resolved) * 1000) / 10
            : 0;
        return {
          id,
          code: String(o.code),
          name: String(o.name),
          offer_type: String(o.offer_type),
          has_real_sales: true,
          delivered_orders_30d: real.delivered,
          returned_orders_30d: real.returned,
          return_rate_pct: retRate,
          avg_gross_price_cents: avgGross,
          avg_cogs_gross_cents: avgCogs,
          avg_shipping_cents: avgShip,
          avg_commission_cents: avgComm,
          avg_max_cpa_cents: avgMaxCpa,
          payment_fee_pct: paymentFeePct,
          sales_commission_pct: salesCommPct,
        };
      }

      const preview = computeSaleFinancials({
        grossRevenueCents: salePrice,
        cogsGrossCents: estCogsGross,
        shippingCents: estShip,
        paymentFeePct,
        salesCommissionPct: salesCommPct,
        tax: taxConfig,
      });

      return {
        id,
        code: String(o.code),
        name: String(o.name),
        offer_type: String(o.offer_type),
        has_real_sales: false,
        delivered_orders_30d: 0,
        returned_orders_30d: 0,
        return_rate_pct: 0,
        avg_gross_price_cents: salePrice,
        avg_cogs_gross_cents: estCogsGross,
        avg_shipping_cents: estShip,
        avg_commission_cents: preview.commission_cents,
        avg_max_cpa_cents: preview.max_cpa_cents,
        payment_fee_pct: paymentFeePct,
        sales_commission_pct: salesCommPct,
      };
    });

    const resolvedGlobal = delivCount + retCount;
    const globalReturnRate =
      resolvedGlobal > 0
        ? Math.round((retCount / resolvedGlobal) * 1000) / 10
        : 0;
    const avgReturnLossCents =
      retCount > 0 ? Math.round(sumRetLoss / retCount) : 1200;

    // Si aún no hay ventas entregadas, usar primera oferta activa como baseline inicial del negocio
    const firstOffer = offersForSim[0];
    const avgGrossGlobal =
      delivCount > 0
        ? Math.round(sumGross / delivCount)
        : firstOffer?.avg_gross_price_cents ?? 10000;
    const avgCogsGlobal =
      delivCount > 0
        ? Math.round(sumCogsGross / delivCount)
        : firstOffer?.avg_cogs_gross_cents ?? 4500;
    const avgShipGlobal =
      delivCount > 0
        ? Math.round(sumShip / delivCount)
        : firstOffer?.avg_shipping_cents ?? 1000;
    const avgCommGlobal =
      delivCount > 0
        ? Math.round(sumComm / delivCount)
        : firstOffer?.avg_commission_cents ?? 0;
    const avgMaxCpaGlobal =
      delivCount > 0
        ? Math.max(0, Math.round(sumContrib / delivCount))
        : firstOffer?.avg_max_cpa_cents ?? 4500;
    const avgRealCpaGlobal =
      delivCount > 0 && marketingSpend30dCents > 0
        ? Math.round(marketingSpend30dCents / delivCount)
        : 0;

    simulator = {
      tax_config: {
        tax_regime: taxConfig.tax_regime,
        igv_rate_pct: taxConfig.igv_rate_pct,
        prices_include_igv: taxConfig.prices_include_igv,
        costs_include_igv: taxConfig.costs_include_igv,
      },
      period_days: 30,
      current_month: currentMonth,
      fixed_expenses_month_cents: Number(fixedExpRow?.total_cents ?? 0),
      business_baseline: {
        has_real_sales: delivCount > 0,
        delivered_orders_30d: delivCount,
        returned_orders_30d: retCount,
        return_rate_pct: globalReturnRate,
        avg_return_shipping_loss_cents: avgReturnLossCents,
        avg_gross_price_cents: avgGrossGlobal,
        avg_cogs_gross_cents: avgCogsGlobal,
        avg_shipping_cents: avgShipGlobal,
        avg_commission_cents: avgCommGlobal,
        marketing_spend_30d_cents: marketingSpend30dCents,
        avg_real_cpa_cents: avgRealCpaGlobal,
        avg_max_cpa_cents: avgMaxCpaGlobal,
      },
      offers: offersForSim,
    };
  }

  const aiQuota = await getTenantAiQuotaStatus(c.env.DB, tenantId);

  return c.json({
    assistant_name: 'Enton',
    ai_engine_mode: c.env.AI ? 'workers-ai-live' : 'live-crm-v1',
    ai_live: Boolean(c.env.AI),
    ai_daily_used: aiQuota.used,
    ai_daily_limit: aiQuota.limit,
    can_see_financials: canSeeFinancials,
    profitability_enabled: profitabilityEnabled,
    growth_active: growthActive,
    currency,
    tenant_name: tenantRow?.name ?? '',
    badges: {
      low_stock_count: lowStockCount,
      delivered_unpaid_count: deliveredUnpaidCount,
      pending_recommendations_count: pendingRecsCount,
      unread_chats_count: unreadChatsCount,
      repurchase_candidates_count: repurchaseCount,
      total_attention_count:
        lowStockCount +
        deliveredUnpaidCount +
        (canSeeFinancials ? pendingRecsCount : 0),
    },
    quick_prompts: buildQuickPrompts(canSeeFinancials),
    simulator,
  });
});

/**
 * 2. CONSULTAS INTELIGENTES A ENTON (Determinístico sobre D1 real, listo para enchufar IA/LLM a futuro)
 */
assistantRoutes.post('/ask', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const canSeeFinancials =
    user.role === 'AGENCY_ADMIN' || user.role === 'CLIENT_OWNER';

  const body = await c.req.json().catch(() => null);
  const parsed = askSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message || 'Consulta inválida.' },
      400
    );
  }

  const question = parsed.data.question.trim();
  const intent = detectIntent(question, parsed.data.intent);
  const tenantRow = await c.env.DB.prepare(
    'SELECT name, currency FROM tenants WHERE id = ?'
  )
    .bind(tenantId)
    .first<{ name: string; currency: string }>();
  const currency = tenantRow?.currency ?? 'PEN';

  // Barrera estricta de privacidad para asesores (CLIENT_MEMBER)
  if (!canSeeFinancials && isFinancialQuestion(question, intent)) {
    return c.json({
      reply:
        'Esa información financiera (costos por SKU, márgenes, IGV, CPA de anuncios y gastos fijos) está reservada para el dueño de la empresa o la agencia. Puedo ayudarte en segundos con stock por variante, pedidos por despachar, cobros COD, clientes listos para recomprar o tus chats pendientes.',
      intent: 'restricted_financial',
      metrics: [],
      items: [],
      actions: [
        { label: 'Ir a Bandeja', route: '/inbox' },
        { label: 'Ver Entregas', route: '/profitability/fulfillment' },
      ],
      follow_up_prompts: buildQuickPrompts(false).slice(0, 4),
      ai_ready: true,
    });
  }

  const since30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);
  const todayIso = new Date().toISOString().slice(0, 10);
  const currentMonth = todayIso.slice(0, 7);

  // --- INTENT 1: STOCK BAJO / AGOTADO ---
  if (intent === 'stock_low') {
    const { results } = await c.env.DB.prepare(
      `SELECT pv.id, pv.sku, pv.variant_label, pv.stock_qty, pv.low_stock_threshold,
              p.name AS product_name, COALESCE(pv.unit_price_cents, p.unit_price_cents) AS price_cents
       FROM product_variants pv
       JOIN products p ON p.id = pv.product_id AND p.tenant_id = pv.tenant_id
       WHERE pv.tenant_id = ? AND p.active = 1 AND pv.active = 1
         AND p.track_inventory = 1 AND pv.stock_qty <= pv.low_stock_threshold
       ORDER BY pv.stock_qty ASC, pv.sku ASC
       LIMIT 10`
    )
      .bind(tenantId)
      .all<{
        id: string;
        sku: string;
        variant_label: string;
        stock_qty: number;
        low_stock_threshold: number;
        product_name: string;
        price_cents: number;
      }>();

    const outOfStock = results.filter((r) => Number(r.stock_qty) <= 0).length;
    const metrics: AssistantMetric[] = [
      {
        label: 'Variantes críticas',
        value: String(results.length),
        tone: results.length > 0 ? 'amber' : 'emerald',
      },
      {
        label: 'Agotadas (0 uds)',
        value: String(outOfStock),
        tone: outOfStock > 0 ? 'rose' : 'emerald',
      },
    ];
    const items: AssistantItem[] = results.map((r) => ({
      title: `${r.product_name} · ${r.variant_label}`,
      subtitle: `SKU ${r.sku} · PVP ${fmtMoney(Number(r.price_cents ?? 0), currency)} · Mínimo: ${r.low_stock_threshold}`,
      badge: r.stock_qty <= 0 ? 'AGOTADO' : `${r.stock_qty} disp.`,
      badge_tone: r.stock_qty <= 0 ? 'rose' : 'amber',
      route: '/profitability/products',
    }));

    return c.json({
      reply:
        results.length === 0
          ? '¡Buenas noticias! Todas tus variantes con inventario controlado están por encima de su stock mínimo.'
          : `Detecté ${results.length} variante(s) con stock crítico (${outOfStock} agotada(s)). Conviene reponer antes de escalar pauta o avisar al equipo de WhatsApp.`,
      intent,
      metrics,
      items,
      actions: [
        { label: 'Ir a Productos y Variantes', route: '/profitability/products' },
      ],
      follow_up_prompts: buildQuickPrompts(canSeeFinancials).slice(0, 3),
      ai_ready: true,
    });
  }

  // --- INTENT 2: BÚSQUEDA DE STOCK POR PRODUCTO / SKU ---
  if (intent === 'stock_lookup' || intent === 'general_lookup') {
    const stopWords = new Set([
      'stock',
      'de',
      'del',
      'la',
      'el',
      'los',
      'las',
      'hay',
      'tienes',
      'tiene',
      'queda',
      'quedan',
      'disponible',
      'cuanto',
      'cuantos',
      'cuantas',
      'sku',
      'producto',
      'variante',
      'talla',
      'color',
      'por',
      'favor',
      'en',
      'un',
      'una',
    ]);
    const tokens = normalizeText(question)
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !stopWords.has(t));

    if (tokens.length > 0) {
      const { results: allVars } = await c.env.DB.prepare(
        `SELECT pv.id, pv.sku, pv.variant_label, pv.stock_qty, pv.low_stock_threshold,
                p.name AS product_name, p.category,
                COALESCE(pv.unit_price_cents, p.unit_price_cents) AS price_cents
         FROM product_variants pv
         JOIN products p ON p.id = pv.product_id AND p.tenant_id = pv.tenant_id
         WHERE pv.tenant_id = ? AND p.active = 1 AND pv.active = 1
         ORDER BY pv.stock_qty DESC
         LIMIT 200`
      )
        .bind(tenantId)
        .all<{
          id: string;
          sku: string;
          variant_label: string;
          stock_qty: number;
          low_stock_threshold: number;
          product_name: string;
          category: string;
          price_cents: number;
        }>();

      const matched = allVars
        .filter((v) => {
          const hay = normalizeText(
            `${v.sku} ${v.product_name} ${v.variant_label} ${v.category}`
          );
          return tokens.every((tok) => hay.includes(tok));
        })
        .slice(0, 8);

      if (matched.length > 0) {
        const totalUnits = matched.reduce(
          (s, v) => s + Math.max(0, Number(v.stock_qty ?? 0)),
          0
        );
        return c.json({
          reply: `Encontré ${matched.length} variante(s) coincidentes (${totalUnits} unidad(es) en total disponibles ahora):`,
          intent: 'stock_lookup',
          metrics: [
            { label: 'Coincidencias', value: String(matched.length), tone: 'indigo' },
            {
              label: 'Stock sumado',
              value: `${totalUnits} uds`,
              tone: totalUnits > 0 ? 'emerald' : 'rose',
            },
          ],
          items: matched.map((v) => ({
            title: `${v.product_name} · ${v.variant_label}`,
            subtitle: `SKU ${v.sku} · PVP ${fmtMoney(Number(v.price_cents ?? 0), currency)}`,
            badge: v.stock_qty <= 0 ? 'Agotado' : `${v.stock_qty} uds`,
            badge_tone:
              v.stock_qty <= 0
                ? 'rose'
                : v.stock_qty <= v.low_stock_threshold
                  ? 'amber'
                  : 'emerald',
            route: '/profitability/products',
          })),
          actions: [{ label: 'Ver catálogo completo', route: '/profitability/products' }],
          follow_up_prompts: buildQuickPrompts(canSeeFinancials).slice(0, 3),
          ai_ready: true,
        });
      }
    }

    if (intent === 'stock_lookup') {
      return c.json({
        reply:
          'No encontré variantes exactas con ese término. Prueba escribiendo el nombre del producto o el SKU (por ejemplo: "stock polo negro" o "SKU JG-NEG-M").',
        intent,
        metrics: [],
        items: [],
        actions: [{ label: 'Abrir Productos y Variantes', route: '/profitability/products' }],
        follow_up_prompts: buildQuickPrompts(canSeeFinancials).slice(0, 3),
        ai_ready: true,
      });
    }
  }

  // --- INTENT 3: PEDIDOS POR DESPACHAR / EN CAMINO ---
  if (intent === 'fulfillment_pending') {
    const { results } = await c.env.DB.prepare(
      `SELECT dos.id, dos.deal_id, dos.offer_name_snapshot, dos.gross_revenue_cents,
              dos.fulfillment_status, dos.sold_at,
              d.primary_contact_id AS contact_id,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
              ct.phone AS contact_phone,
              ct.whatsapp_username AS contact_whatsapp_username,
              ct.whatsapp_bsuid AS contact_whatsapp_bsuid,
              ct.city AS contact_city
       FROM deal_offer_sales dos
       JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
       LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
       WHERE dos.tenant_id = ? AND d.deleted_at IS NULL AND d.status = 'won'
         AND dos.fulfillment_status IN ('pending', 'shipped')${
           repRestricted ? ' AND d.owner_id = ?' : ''
         }
       ORDER BY CASE dos.fulfillment_status WHEN 'pending' THEN 0 ELSE 1 END, dos.sold_at DESC
       LIMIT 8`
    )
      .bind(...(repRestricted ? [tenantId, user.userId] : [tenantId]))
      .all<{
        id: string;
        deal_id: string;
        offer_name_snapshot: string;
        gross_revenue_cents: number;
        fulfillment_status: 'pending' | 'shipped';
        sold_at: string;
        contact_id: string | null;
        contact_name: string;
        contact_phone: string | null;
        contact_whatsapp_username: string | null;
        contact_whatsapp_bsuid: string | null;
        contact_city: string | null;
      }>();

    const pendingCnt = results.filter((r) => r.fulfillment_status === 'pending').length;
    const shippedCnt = results.filter((r) => r.fulfillment_status === 'shipped').length;
    const transitTotal = results.reduce(
      (s, r) => s + Number(r.gross_revenue_cents ?? 0),
      0
    );

    return c.json({
      reply:
        results.length === 0
          ? 'No tienes pedidos pendientes de despacho ni en camino ahora mismo.'
          : `Hay ${pendingCnt} pedido(s) por despachar y ${shippedCnt} en camino, sumando ${fmtMoney(transitTotal, currency)} en tránsito.`,
      intent,
      metrics: [
        { label: 'Por despachar', value: String(pendingCnt), tone: pendingCnt > 0 ? 'amber' : 'emerald' },
        { label: 'En camino', value: String(shippedCnt), tone: 'indigo' },
        { label: 'Monto en tránsito', value: fmtMoney(transitTotal, currency), tone: 'slate' },
      ],
      items: results.map((r) => ({
        title: `${r.contact_name.trim() || 'Cliente'} · ${r.offer_name_snapshot}`,
        subtitle: `${fmtMoney(Number(r.gross_revenue_cents ?? 0), currency)}${r.contact_city ? ` · ${r.contact_city}` : ''}`,
        badge: r.fulfillment_status === 'pending' ? 'Por despachar' : 'En camino',
        badge_tone: r.fulfillment_status === 'pending' ? 'amber' : 'sky',
        route: '/profitability/fulfillment',
        contact_id: r.contact_id,
        whatsapp_phone: r.contact_phone,
        whatsapp_username: r.contact_whatsapp_username,
        whatsapp_bsuid: r.contact_whatsapp_bsuid,
        whatsapp_text: `Hola ${r.contact_name.trim() || ''}, te escribimos para coordinar la entrega de tu pedido (${r.offer_name_snapshot}). ¿Confirmamos tu horario de recepción?`,
      })),
      actions: [{ label: 'Abrir Cola de Entregas', route: '/profitability/fulfillment' }],
      follow_up_prompts: buildQuickPrompts(canSeeFinancials).slice(0, 3),
      ai_ready: true,
    });
  }

  // --- INTENT 4: CAJA COD POR RENDIR ---
  if (intent === 'cod_unpaid') {
    const { results } = await c.env.DB.prepare(
      `SELECT dos.id, dos.deal_id, dos.offer_name_snapshot, dos.gross_revenue_cents,
              d.primary_contact_id AS contact_id,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
              ct.phone AS contact_phone,
              ct.whatsapp_username AS contact_whatsapp_username,
              ct.whatsapp_bsuid AS contact_whatsapp_bsuid,
              COALESCE(
                (SELECT SUM(dp.amount_cents) FROM deal_payments dp
                 WHERE dp.deal_id = dos.deal_id AND dp.tenant_id = dos.tenant_id), 0
              ) AS paid_cents
       FROM deal_offer_sales dos
       JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
       LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
       WHERE dos.tenant_id = ? AND d.deleted_at IS NULL AND d.status = 'won'
         AND dos.fulfillment_status = 'delivered'${
           repRestricted ? ' AND d.owner_id = ?' : ''
         }
       ORDER BY dos.sold_at DESC
       LIMIT 50`
    )
      .bind(...(repRestricted ? [tenantId, user.userId] : [tenantId]))
      .all<{
        id: string;
        deal_id: string;
        offer_name_snapshot: string;
        gross_revenue_cents: number;
        contact_id: string | null;
        contact_name: string;
        contact_phone: string | null;
        contact_whatsapp_username: string | null;
        contact_whatsapp_bsuid: string | null;
        paid_cents: number;
      }>();

    const unpaid = results
      .map((r) => ({
        ...r,
        balance: Math.max(
          0,
          Number(r.gross_revenue_cents ?? 0) - Number(r.paid_cents ?? 0)
        ),
      }))
      .filter((r) => r.balance > 0);

    const totalUnpaid = unpaid.reduce((s, r) => s + r.balance, 0);

    return c.json({
      reply:
        unpaid.length === 0
          ? '¡Caja cuadrada! Todos tus pedidos entregados ya tienen su cobro registrado.'
          : `Tienes ${unpaid.length} pedido(s) entregado(s) con ${fmtMoney(totalUnpaid, currency)} pendientes de rendir en caja COD.`,
      intent,
      metrics: [
        {
          label: 'Pedidos por rendir',
          value: String(unpaid.length),
          tone: unpaid.length > 0 ? 'amber' : 'emerald',
        },
        {
          label: 'Saldo COD pendiente',
          value: fmtMoney(totalUnpaid, currency),
          tone: totalUnpaid > 0 ? 'amber' : 'emerald',
        },
      ],
      items: unpaid.slice(0, 8).map((u) => ({
        title: `${u.contact_name.trim() || 'Cliente'} · ${u.offer_name_snapshot}`,
        subtitle: `Total ${fmtMoney(u.gross_revenue_cents, currency)} · Abonado ${fmtMoney(u.paid_cents, currency)}`,
        badge: `Por rendir ${fmtMoney(u.balance, currency)}`,
        badge_tone: 'amber',
        route: '/profitability/fulfillment',
        contact_id: u.contact_id,
        whatsapp_phone: u.contact_phone,
        whatsapp_username: u.contact_whatsapp_username,
        whatsapp_bsuid: u.contact_whatsapp_bsuid,
      })),
      actions: [
        { label: 'Conciliar en Entregas', route: '/profitability/fulfillment' },
      ],
      follow_up_prompts: buildQuickPrompts(canSeeFinancials).slice(0, 3),
      ai_ready: true,
    });
  }

  // --- INTENT 5: RADAR DE RECOMPRA (CLIENTES LISTOS PARA VOLVER A COMPRAR A CPA 0) ---
  if (intent === 'repurchase_radar') {
    const daysMatch = question.match(/(\d+)\s*d[ií]as?/i);
    const minDays = parsed.data.repurchase_days ?? (daysMatch ? Number(daysMatch[1]) : 30);

    const { results } = await c.env.DB.prepare(
      `SELECT d.primary_contact_id AS contact_id,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
              ct.phone AS contact_phone,
              ct.whatsapp_username AS contact_whatsapp_username,
              ct.whatsapp_bsuid AS contact_whatsapp_bsuid,
              COUNT(DISTINCT dos.deal_id) AS orders_count,
              COALESCE(SUM(dos.gross_revenue_cents), 0) AS lifetime_cents,
              MAX(COALESCE(dos.delivered_at, dos.sold_at)) AS last_order_at,
              CAST(ROUND(julianday('now') - julianday(MAX(COALESCE(dos.delivered_at, dos.sold_at)))) AS INTEGER) AS days_since
       FROM deal_offer_sales dos
       JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
       JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
       WHERE dos.tenant_id = ? AND d.deleted_at IS NULL AND d.status = 'won'
         AND dos.fulfillment_status = 'delivered'
         AND ct.deleted_at IS NULL${repRestricted ? ' AND d.owner_id = ?' : ''}
       GROUP BY d.primary_contact_id
       ORDER BY days_since DESC
       LIMIT 30`
    )
      .bind(...(repRestricted ? [tenantId, user.userId] : [tenantId]))
      .all<{
        contact_id: string;
        contact_name: string;
        contact_phone: string | null;
        contact_whatsapp_username: string | null;
        contact_whatsapp_bsuid: string | null;
        orders_count: number;
        lifetime_cents: number;
        last_order_at: string;
        days_since: number;
      }>();

    const ready = results.filter((r) => Number(r.days_since ?? 0) >= minDays);
    const showcase = ready.length > 0 ? ready.slice(0, 8) : results.slice(0, 5);
    const potentialRev = ready.reduce(
      (s, r) => s + Math.round(Number(r.lifetime_cents) / Math.max(1, Number(r.orders_count))),
      0
    );

    return c.json({
      reply:
        ready.length > 0
          ? `¡Oportunidad de venta a CPA S/ 0! Detecté ${ready.length} cliente(s) que compraron hace ${minDays}+ días y están en ventana ideal de recompra (potencial estimado: ${fmtMoney(potentialRev, currency)}). Toca WhatsApp para reactivarlos en 1 clic.`
          : results.length > 0
            ? `Aún no hay clientes con ${minDays}+ días desde su última entrega, pero ya tienes ${results.length} cliente(s) entregado(s) recientes. Te muestro los más antiguos para planificar tu seguimiento de recompra:`
            : 'Todavía no hay clientes con compras entregadas en el CRM para activar el radar de recompra.',
      intent,
      metrics: [
        {
          label: `En ventana (${minDays}d+)`,
          value: String(ready.length),
          tone: ready.length > 0 ? 'emerald' : 'slate',
        },
        {
          label: 'Total compradores',
          value: String(results.length),
          tone: 'indigo',
        },
        ...(ready.length > 0
          ? [
              {
                label: 'Potencial orgánico',
                value: fmtMoney(potentialRev, currency),
                tone: 'emerald' as const,
              },
            ]
          : []),
      ],
      items: showcase.map((r) => {
        const firstName = r.contact_name.trim().split(' ')[0] || 'hola';
        return {
          title: r.contact_name.trim() || 'Cliente sin nombre',
          subtitle: `${r.orders_count} compra(s) · Acumulado ${fmtMoney(Number(r.lifetime_cents ?? 0), currency)}`,
          badge: `Hace ${Math.max(0, Number(r.days_since ?? 0))}d`,
          badge_tone: Number(r.days_since ?? 0) >= minDays ? 'emerald' : 'slate',
          route: `/contacts/${r.contact_id}`,
          contact_id: r.contact_id,
          whatsapp_phone: r.contact_phone,
          whatsapp_username: r.contact_whatsapp_username,
          whatsapp_bsuid: r.contact_whatsapp_bsuid,
          whatsapp_text: `¡Hola ${firstName}! ¿Cómo te fue con tu último pedido en ${tenantRow?.name || 'nuestra tienda'}? Te escribo porque tenemos novedades y beneficios especiales para clientes frecuentes. ¿Te paso el catálogo actualizado?`,
        };
      }),
      actions: canSeeFinancials
        ? [
            {
              label: 'Lanzar Broadcast Recompra (CPA 0)',
              route: '/profitability/repurchase',
            },
            { label: 'Ver Contactos', route: '/contacts' },
          ]
        : [{ label: 'Ver Contactos', route: '/contacts' }],
      follow_up_prompts: buildQuickPrompts(canSeeFinancials).slice(0, 3),
      ai_ready: true,
    });
  }

  // --- INTENT 6: CHATS SIN RESPONDER ---
  if (intent === 'unread_chats') {
    const { results } = await c.env.DB.prepare(
      `SELECT cv.id, cv.channel, cv.unread_count, cv.last_message_preview,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
              CAST(ROUND((julianday('now') - julianday(COALESCE(cv.last_inbound_at, cv.last_message_at))) * 1440) AS INTEGER) AS wait_min
       FROM conversations cv
       JOIN contacts ct ON ct.id = cv.contact_id AND ct.tenant_id = cv.tenant_id
       WHERE cv.tenant_id = ? AND cv.status = 'open' AND cv.unread_count > 0${
         repRestricted ? ' AND cv.assigned_to_user_id = ?' : ''
       }
       ORDER BY wait_min DESC
       LIMIT 6`
    )
      .bind(...(repRestricted ? [tenantId, user.userId] : [tenantId]))
      .all<{
        id: string;
        channel: string;
        unread_count: number;
        last_message_preview: string;
        contact_name: string;
        wait_min: number;
      }>();

    return c.json({
      reply:
        results.length === 0
          ? '¡Excelente velocidad! No tienes conversaciones sin leer en la bandeja.'
          : `Tienes ${results.length} conversación(es) esperando respuesta ahora mismo. Responder en menos de 15 minutos dispara la tasa de cierre.`,
      intent,
      metrics: [
        {
          label: 'Chats sin leer',
          value: String(results.length),
          tone: results.length > 0 ? 'amber' : 'emerald',
        },
      ],
      items: results.map((cv) => ({
        title: cv.contact_name.trim() || 'Contacto',
        subtitle: cv.last_message_preview || 'Mensaje entrante',
        badge:
          cv.wait_min >= 60
            ? `${Math.floor(cv.wait_min / 60)}h espera`
            : `${Math.max(1, cv.wait_min)} min`,
        badge_tone: cv.wait_min >= 30 ? 'rose' : 'amber',
        route: `/inbox?conv=${cv.id}`,
      })),
      actions: [{ label: 'Abrir Bandeja', route: '/inbox' }],
      follow_up_prompts: buildQuickPrompts(canSeeFinancials).slice(0, 3),
      ai_ready: true,
    });
  }

  // --- INTENT 7: OFERTA MÁS RENTABLE (SOLO OWNER / AGENCY) ---
  if (intent === 'top_offers') {
    const { results } = await c.env.DB.prepare(
      `SELECT dos.offer_name_snapshot AS offer_name,
              dos.offer_code_snapshot AS offer_code,
              COUNT(DISTINCT dos.deal_id) AS deals_count,
              COALESCE(SUM(dos.gross_revenue_cents), 0) AS gross_cents,
              COALESCE(SUM(dos.net_revenue_cents), 0) AS net_cents,
              COALESCE(SUM(dos.contribution_margin_cents), 0) AS contrib_cents
       FROM deal_offer_sales dos
       JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
       WHERE dos.tenant_id = ? AND d.deleted_at IS NULL AND d.status = 'won'
         AND dos.fulfillment_status = 'delivered'
         AND dos.sold_at >= ?
       GROUP BY COALESCE(dos.offer_id, dos.offer_code_snapshot)
       ORDER BY contrib_cents DESC
       LIMIT 6`
    )
      .bind(tenantId, since30d)
      .all<{
        offer_name: string;
        offer_code: string;
        deals_count: number;
        gross_cents: number;
        net_cents: number;
        contrib_cents: number;
      }>();

    if (results.length === 0) {
      return c.json({
        reply:
          'Aún no hay ventas entregadas con oferta en los últimos 30 días. Puedes usar mi pestaña "Simulador" arriba para proyectar márgenes y CPA máximo sobre tus ofertas actuales.',
        intent,
        metrics: [],
        items: [],
        actions: [{ label: 'Ir a Rentabilidad', route: '/profitability' }],
        follow_up_prompts: buildQuickPrompts(true).slice(0, 3),
        ai_ready: true,
      });
    }

    const top = results[0];
    const topMaxCpa = Math.max(0, Math.round(top.contrib_cents / top.deals_count));
    const topMargin =
      top.net_cents > 0 ? Math.round((top.contrib_cents / top.net_cents) * 1000) / 10 : 0;

    return c.json({
      reply: `Tu oferta estrella en los últimos 30 días es "${top.offer_name}" con ${top.deals_count} venta(s) entregada(s), contribución real de ${fmtMoney(top.contrib_cents, currency)} (${topMargin}% post-IGV y COGS) y un CPA máximo aguantable de ${fmtMoney(topMaxCpa, currency)}.`,
      intent,
      metrics: [
        { label: 'Contribución Top', value: fmtMoney(top.contrib_cents, currency), tone: 'emerald' },
        { label: 'CPA Máximo Top', value: fmtMoney(topMaxCpa, currency), tone: 'indigo' },
        { label: 'Margen Contrib.', value: `${topMargin}%`, tone: topMargin >= 25 ? 'emerald' : 'amber' },
      ],
      items: results.map((r) => {
        const mCpa = Math.max(0, Math.round(r.contrib_cents / Math.max(1, r.deals_count)));
        const mg = r.net_cents > 0 ? Math.round((r.contrib_cents / r.net_cents) * 100) : 0;
        return {
          title: r.offer_name,
          subtitle: `${r.deals_count} entregas · CPA máx: ${fmtMoney(mCpa, currency)} · Ventas ${fmtMoney(r.gross_cents, currency)}`,
          badge: `${fmtMoney(r.contrib_cents, currency)} (${mg}%)`,
          badge_tone: r.contrib_cents < 0 ? 'rose' : mg >= 30 ? 'emerald' : 'indigo',
          route: '/profitability',
        };
      }),
      actions: [{ label: 'Ver tablero Rentabilidad', route: '/profitability' }],
      follow_up_prompts: buildQuickPrompts(true).slice(2, 5),
      ai_ready: true,
    });
  }

  // --- INTENT 8: PUNTO DE EQUILIBRIO Y GASTOS FIJOS (SOLO OWNER / AGENCY) ---
  if (intent === 'breakeven_status') {
    const [expRow, delivRow, retRow] = await Promise.all([
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(amount_cents), 0) AS total_cents, COUNT(*) AS cnt
         FROM business_fixed_expenses WHERE tenant_id = ? AND period_month = ?`
      )
        .bind(tenantId, currentMonth)
        .first<{ total_cents: number; cnt: number }>(),
      c.env.DB.prepare(
        `SELECT COUNT(DISTINCT dos.deal_id) AS orders,
                COALESCE(SUM(dos.contribution_margin_cents), 0) AS contrib_cents
         FROM deal_offer_sales dos
         JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
         WHERE dos.tenant_id = ? AND d.deleted_at IS NULL AND d.status = 'won'
           AND dos.fulfillment_status = 'delivered' AND substr(dos.sold_at, 1, 7) = ?`
      )
        .bind(tenantId, currentMonth)
        .first<{ orders: number; contrib_cents: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(return_shipping_loss_cents), 0) AS loss_cents
         FROM deal_offer_sales WHERE tenant_id = ? AND fulfillment_status = 'returned'
           AND substr(sold_at, 1, 7) = ?`
      )
        .bind(tenantId, currentMonth)
        .first<{ loss_cents: number }>(),
    ]);

    const fixedCents = Number(expRow?.total_cents ?? 0);
    const orders = Number(delivRow?.orders ?? 0);
    const operatingCents =
      Number(delivRow?.contrib_cents ?? 0) - Number(retRow?.loss_cents ?? 0);
    const companyNet = operatingCents - fixedCents;
    const unitOp = orders > 0 ? Math.round(operatingCents / orders) : 0;
    const needed =
      fixedCents > 0 && unitOp > 0 ? Math.ceil(fixedCents / unitOp) : null;
    const remaining = needed != null ? Math.max(0, needed - orders) : null;

    return c.json({
      reply:
        fixedCents === 0
          ? `Aún no registraste gastos fijos para ${currentMonth}. Cárgalos una sola vez desde Rentabilidad → Gastos Fijos (o duplica el mes anterior) para calcular tu punto de equilibrio exacto.`
          : remaining === 0 && needed != null
            ? `¡Felicidades! Ya superaste el punto de equilibrio de ${currentMonth} (${orders} de ${needed} entregas). Tu utilidad neta real de empresa va en ${fmtMoney(companyNet, currency)}.`
            : needed != null
              ? `En ${currentMonth} llevas ${orders} de ${needed} ventas entregadas para cubrir tus ${fmtMoney(fixedCents, currency)} de gastos fijos. Te faltan ${remaining} entrega(s) al margen actual (${fmtMoney(unitOp, currency)} por pedido).`
              : `Tienes ${fmtMoney(fixedCents, currency)} de gastos fijos cargados en ${currentMonth} y ${orders} entrega(s) registradas este mes.`,
      intent,
      metrics: [
        { label: `Gastos fijos (${currentMonth})`, value: fmtMoney(fixedCents, currency), tone: 'amber' },
        {
          label: 'Meta equilibrio',
          value: needed != null ? `${orders} / ${needed}` : `${orders} entregas`,
          tone: remaining === 0 && needed != null ? 'emerald' : 'indigo',
        },
        {
          label: 'Utilidad neta empresa',
          value: fmtMoney(companyNet, currency),
          tone: companyNet >= 0 ? 'emerald' : 'rose',
        },
      ],
      items: [],
      actions: [{ label: 'Abrir Rentabilidad y Gastos Fijos', route: '/profitability' }],
      follow_up_prompts: buildQuickPrompts(true).slice(0, 3),
      ai_ready: true,
    });
  }

  // --- INTENT 9: FUGAS EN ANUNCIOS / ALERTAS P1-P2 (SOLO OWNER / AGENCY) ---
  if (intent === 'ad_leaks') {
    const { results } = await c.env.DB.prepare(
      `SELECT id, priority_tier, tier_label, title, summary, severity
       FROM growth_recommendations
       WHERE tenant_id = ? AND status = 'pending'
       ORDER BY priority_tier ASC, created_at DESC
       LIMIT 6`
    )
      .bind(tenantId)
      .all<{
        id: string;
        priority_tier: number;
        tier_label: string;
        title: string;
        summary: string;
        severity: string;
      }>();

    return c.json({
      reply:
        results.length === 0
          ? 'No hay alertas P1–P4 pendientes ahora mismo. Puedes ejecutar "Analizar con datos reales" en EntonGrowth → Acciones Sugeridas para re-auditar anuncios, devoluciones y stock.'
          : `Detecté ${results.length} alerta(s) activa(s) priorizadas para proteger tu margen y escalar con seguridad:`,
      intent,
      metrics: [
        {
          label: 'Alertas pendientes',
          value: String(results.length),
          tone: results.length > 0 ? 'rose' : 'emerald',
        },
      ],
      items: results.map((r) => ({
        title: r.title,
        subtitle: r.summary,
        badge: `P${r.priority_tier} · ${r.tier_label}`,
        badge_tone:
          r.priority_tier === 1
            ? 'rose'
            : r.priority_tier === 2
              ? 'amber'
              : r.priority_tier === 4
                ? 'emerald'
                : 'indigo',
        route: '/growth/recommendations',
      })),
      actions: [
        { label: 'Ver Acciones Sugeridas', route: '/growth/recommendations' },
        { label: 'Ver Cruce Anuncio → Ofertas', route: '/profitability' },
      ],
      follow_up_prompts: buildQuickPrompts(true).slice(0, 3),
      ai_ready: true,
    });
  }

  // --- INTENT 10: RESUMEN EJECUTIVO DE HOY ---
  if (intent === 'daily_brief') {
    const [leadsRow, wonRow, payRow, unreadRow, profitTodayRow] =
      await Promise.all([
        c.env.DB.prepare(
          `SELECT COUNT(*) AS cnt FROM contacts
           WHERE tenant_id = ? AND deleted_at IS NULL AND substr(created_at, 1, 10) = ?${
             repRestricted ? ' AND owner_id = ?' : ''
           }`
        )
          .bind(...(repRestricted ? [tenantId, todayIso, user.userId] : [tenantId, todayIso]))
          .first<{ cnt: number }>(),
        c.env.DB.prepare(
          `SELECT COUNT(*) AS cnt, COALESCE(SUM(amount_cents), 0) AS cents FROM deals
           WHERE tenant_id = ? AND deleted_at IS NULL AND status = 'won'
             AND substr(COALESCE(closed_at, updated_at), 1, 10) = ?${
               repRestricted ? ' AND owner_id = ?' : ''
             }`
        )
          .bind(...(repRestricted ? [tenantId, todayIso, user.userId] : [tenantId, todayIso]))
          .first<{ cnt: number; cents: number }>(),
        c.env.DB.prepare(
          `SELECT COALESCE(SUM(dp.amount_cents), 0) AS cents FROM deal_payments dp
           JOIN deals d ON d.id = dp.deal_id AND d.tenant_id = dp.tenant_id
           WHERE dp.tenant_id = ? AND substr(dp.paid_at, 1, 10) = ?${
             repRestricted ? ' AND d.owner_id = ?' : ''
           }`
        )
          .bind(...(repRestricted ? [tenantId, todayIso, user.userId] : [tenantId, todayIso]))
          .first<{ cents: number }>(),
        c.env.DB.prepare(
          `SELECT COUNT(*) AS cnt FROM conversations
           WHERE tenant_id = ? AND status = 'open' AND unread_count > 0${
             repRestricted ? ' AND assigned_to_user_id = ?' : ''
           }`
        )
          .bind(...(repRestricted ? [tenantId, user.userId] : [tenantId]))
          .first<{ cnt: number }>(),
        canSeeFinancials
          ? c.env.DB.prepare(
              `SELECT COALESCE(SUM(CASE WHEN fulfillment_status = 'delivered' THEN contribution_margin_cents ELSE 0 END), 0)
                      - COALESCE(SUM(CASE WHEN fulfillment_status = 'returned' THEN return_shipping_loss_cents ELSE 0 END), 0) AS net_op_cents
               FROM deal_offer_sales
               WHERE tenant_id = ?
                 AND substr(COALESCE(delivered_at, returned_at, sold_at), 1, 10) = ?`
            )
              .bind(tenantId, todayIso)
              .first<{ net_op_cents: number }>()
          : Promise.resolve(null),
      ]);

    const leadsCnt = Number(leadsRow?.cnt ?? 0);
    const wonCnt = Number(wonRow?.cnt ?? 0);
    const wonCents = Number(wonRow?.cents ?? 0);
    const paidCents = Number(payRow?.cents ?? 0);
    const unreadCnt = Number(unreadRow?.cnt ?? 0);
    const netOpCents = Number(profitTodayRow?.net_op_cents ?? 0);

    const metrics: AssistantMetric[] = [
      { label: 'Leads hoy', value: String(leadsCnt), tone: 'indigo' },
      {
        label: 'Ventas ganadas',
        value: `${wonCnt} (${fmtMoney(wonCents, currency)})`,
        tone: wonCnt > 0 ? 'emerald' : 'slate',
      },
      { label: 'Caja cobrada', value: fmtMoney(paidCents, currency), tone: 'emerald' },
      {
        label: 'Chats sin leer',
        value: String(unreadCnt),
        tone: unreadCnt > 0 ? 'amber' : 'emerald',
      },
    ];
    if (canSeeFinancials) {
      metrics.push({
        label: 'Utilidad op. hoy',
        value: fmtMoney(netOpCents, currency),
        tone: netOpCents >= 0 ? 'emerald' : 'rose',
      });
    }

    return c.json({
      reply: canSeeFinancials
        ? `Corte de hoy (${todayIso}): ${leadsCnt} lead(s) nuevos, ${wonCnt} venta(s) ganada(s) por ${fmtMoney(wonCents, currency)}, ${fmtMoney(paidCents, currency)} cobrados en caja y utilidad operativa de ${fmtMoney(netOpCents, currency)}. Tienes ${unreadCnt} chat(s) sin leer.`
        : `Corte de hoy (${todayIso}): ${leadsCnt} lead(s) nuevos, ${wonCnt} venta(s) ganada(s) por ${fmtMoney(wonCents, currency)}, ${fmtMoney(paidCents, currency)} cobrados y ${unreadCnt} chat(s) esperando respuesta.`,
      intent,
      metrics,
      items: [],
      actions: [
        { label: 'Abrir Reporte Diario', route: '/reports' },
        { label: 'Ir a Bandeja', route: '/inbox' },
      ],
      follow_up_prompts: buildQuickPrompts(canSeeFinancials).slice(1, 4),
      ai_ready: true,
    });
  }

  // Consulta abierta con IA real (Cloudflare Workers AI) fundamentada en datos en vivo del tenant
  // respetando estrictamente los permisos del rol (CLIENT_MEMBER jamás recibe costos ni márgenes)
  // y la cuota diaria por empresa (blindaje Plan Cloudflare Free 10k Neurons/día).
  if (c.env.AI) {
    const quota = await consumeTenantAiQuota(c.env.DB, tenantId);
    if (!quota.allowed) {
      return c.json({
        reply: `Alcanzaste el límite diario de ${quota.limit} consultas generativas con IA de tu empresa (protección de cuota). Tus consultas directas sobre stock, pedidos, caja COD, rentabilidad y el Simulador siguen funcionando sin límite hoy.`,
        intent: 'ai_quota_reached',
        ai_powered: false,
        metrics: [],
        items: [],
        actions: [],
        follow_up_prompts: buildQuickPrompts(canSeeFinancials).slice(0, 4),
        ai_ready: true,
      });
    }

    const snapshot = await buildAssistantBusinessSnapshot({
      db: c.env.DB,
      tenantId,
      tenantName: tenantRow?.name || 'la empresa',
      currency,
      userId: user.userId,
      canSeeFinancials,
      repRestricted,
    });

    const systemPrompt = canSeeFinancials
      ? [
          'Eres Enton, el copiloto estratégico y operativo dentro de Enton Suite (CRM + Rentabilidad + WhatsApp + EntonGrowth).',
          'Responde SIEMPRE en español claro, directo y accionable (máximo 6-8 líneas o viñetas concretas).',
          'Usa ÚNICAMENTE los datos reales proporcionados abajo; nunca inventes cifras ni pedidos que no estén en el contexto.',
          'Si el usuario pide un guion de WhatsApp o estrategia comercial, entrégale una propuesta lista para usar adaptada a su negocio.',
          '',
          'DATOS EN VIVO DE LA EMPRESA:',
          snapshot,
        ].join('\n')
      : [
          'Eres Enton, el asistente operativo comercial dentro de Enton Suite.',
          'Responde SIEMPRE en español claro, amable y directo (máximo 5-7 líneas).',
          'Usa ÚNICAMENTE los datos operativos proporcionados abajo (stock, precios públicos de ofertas, pedidos y chats).',
          'REGLA ESTRICTA DE PRIVACIDAD: nunca menciones ni estimes costos unitarios, márgenes de ganancia, utilidad neta, gastos fijos, IGV ni gasto en anuncios.',
          '',
          'DATOS OPERATIVOS EN VIVO:',
          snapshot,
        ].join('\n');

    const aiRes = await runWorkersAiChat({
      ai: c.env.AI,
      systemPrompt,
      userPrompt: question,
      maxTokens: 420,
      temperature: 0.35,
    });

    if (aiRes.ok && aiRes.text) {
      return c.json({
        reply: aiRes.text,
        intent: 'ai_copilot',
        ai_powered: true,
        ai_model: aiRes.model,
        metrics: [],
        items: [],
        actions: canSeeFinancials
          ? [
              { label: 'Abrir Rentabilidad', route: '/profitability' },
              { label: 'Ir a Bandeja', route: '/inbox' },
            ]
          : [
              { label: 'Ir a Bandeja', route: '/inbox' },
              { label: 'Ver Entregas', route: '/profitability/fulfillment' },
            ],
        follow_up_prompts: buildQuickPrompts(canSeeFinancials).slice(0, 3),
        ai_ready: true,
      });
    }
  }

  // Fallback guía general si Workers AI no está disponible en el entorno
  return c.json({
    reply: canSeeFinancials
      ? '¡Hola! Soy Enton, tu asistente de cuenta. Ahora mismo puedo consultar tus datos reales en vivo (rentabilidad por oferta, punto de equilibrio, caja COD, alertas de anuncios, stock por variante y radar de recompra) y simular escenarios en la pestaña "Simulador". Prueba uno de los accesos rápidos o pregúntame por el stock de cualquier SKU.'
      : '¡Hola! Soy Enton, tu asistente operativo. Puedo consultar stock en vivo de cualquier producto o SKU, pedidos por despachar, cobros COD pendientes, clientes listos para recomprar y chats sin leer. Escribe el nombre de un producto o elige una acción rápida.',
    intent: 'help',
    ai_powered: false,
    metrics: [],
    items: [],
    actions: [],
    follow_up_prompts: buildQuickPrompts(canSeeFinancials).slice(0, 4),
    ai_ready: true,
  });
});
