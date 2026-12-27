import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit';
import {
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
  resolveSecretKeyMaterial,
} from '../../lib/crypto';
import { createId, sha256Hex } from '../../lib/ids';
import { META_API_VERSION } from '../../lib/meta-constants';
import {
  dispatchMetaCapiEvent,
  GrowthMetaIntegrationRow,
  normalizeAdAccountId,
  syncTenantMetaAds,
  verifyMetaAdAccount,
  verifyMetaPixelConnection,
} from '../../lib/meta-growth';
import {
  computeRealCohortsLta,
  syncProfitabilityRecommendations,
} from '../../lib/profitability-insights';
import {
  requireAddonOrExtension,
  requireAuth,
  requireOwnerOrAgency,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AddonId, AppEnv } from '../../types/env';

const verifyMetaCapiSchema = z.object({
  pixel_id: z.string().min(4, 'Ingresa un Pixel / Dataset ID válido.').max(60),
  access_token: z.string().optional(),
  test_event_code: z.string().max(60).nullable().optional(),
});

const verifyMetaAdsSchema = z.object({
  ad_account_id: z.string().min(4, 'Ingresa un Ad Account ID válido (ej. act_123456).').max(60),
  access_token: z.string().optional(),
});

const patchMetaConfigSchema = z.object({
  capi_enabled: z.boolean().optional(),
  ads_sync_enabled: z.boolean().optional(),
  capi_test_event_code: z.string().max(60).nullable().optional(),
  ads_fx_rate_to_tenant: z.number().positive().max(1000).optional(),
});

const testCapiSchema = z.object({
  value: z.number().nonnegative().default(99),
  test_event_code: z.string().max(60).nullable().optional(),
  ctwa_clid: z.string().max(400).nullable().optional(),
});

const syncAdsSchema = z.object({
  date_preset: z.enum(['last_7d', 'last_30d', 'this_month']).default('last_30d'),
});

const patchRecSchema = z.object({
  status: z.enum(['pending', 'applied', 'dismissed']),
  impact_delta_pct: z.number().nullable().optional(),
});

const patchGoalSchema = z.object({
  period_label: z.string().regex(/^\d{4}-\d{2}$/).default('2026-12'),
  channel: z.string().default('ALL'),
  revenue_target: z.number().nonnegative(),
  net_profit_target: z.number().nonnegative(),
  roas_target: z.number().nonnegative(),
  max_cpa_target: z.number().nonnegative().default(0),
  min_emq_target: z.number().min(0).max(10).default(7.5),
});

const createCommissionSchema = z.object({
  name: z.string().min(2).max(120),
  scope_type: z.enum(['GLOBAL', 'CHANNEL', 'PAYMENT_GATEWAY', 'PRODUCT']),
  scope_value: z.string().min(1).max(80),
  rate_pct: z.number().min(0).max(100),
  fixed_fee: z.number().min(0).default(0),
  effective_from: z.string().min(8),
  effective_to: z.string().nullable().optional(),
  notes: z.string().max(400).default(''),
});

const createEconomicsSchema = z.object({
  sku: z.string().min(1).max(60),
  product_name: z.string().min(2).max(140),
  channel: z.string().default('META'),
  units_sold: z.number().int().nonnegative(),
  avg_sale_price: z.number().nonnegative(),
  unit_cost: z.number().nonnegative(),
  shipping_cost: z.number().nonnegative().default(0),
  commission_cost: z.number().nonnegative().default(0),
  ad_spend: z.number().nonnegative().default(0),
  refund_rate_pct: z.number().min(0).max(100).default(0),
  period_label: z.string().default('2026-12'),
});

const patchCreativeSchema = z.object({
  tag: z.enum(['winner', 'fatigue', 'pause', 'scale', 'testing']).optional(),
  notes: z.string().max(600).optional(),
});

interface ProductEconomicsRow {
  id: string;
  sku: string;
  product_name: string;
  channel: string;
  units_sold: number;
  avg_sale_price: number;
  unit_cost: number;
  shipping_cost: number;
  commission_cost: number;
  ad_spend: number;
  refund_rate_pct: number;
  period_label: string;
}

function computeProductEconomicsSummary(rows: ProductEconomicsRow[]) {
  const bySku = new Map<
    string,
    {
      sku: string;
      product_name: string;
      units_sold: number;
      gross_revenue: number;
      total_product_shipping_cost: number;
      total_commission_cost: number;
      total_ad_spend: number;
      net_profit: number;
      channels: Array<{
        id: string;
        channel: string;
        units_sold: number;
        avg_sale_price: number;
        unit_cost: number;
        shipping_cost: number;
        commission_cost: number;
        ad_spend: number;
        cpa: number;
        max_cpa: number;
        min_roas: number;
        roas: number;
        net_profit: number;
        margin_pct: number;
        refund_rate_pct: number;
        status: 'profitable' | 'tight' | 'loss';
      }>;
    }
  >();

  let totalRevenue = 0;
  let totalNetProfit = 0;
  let totalAdSpend = 0;
  let totalUnits = 0;

  for (const r of rows) {
    const units = Number(r.units_sold || 0);
    const price = Number(r.avg_sale_price || 0);
    const unitCost = Number(r.unit_cost || 0);
    const shipping = Number(r.shipping_cost || 0);
    const comm = Number(r.commission_cost || 0);
    const spend = Number(r.ad_spend || 0);

    const rev = units * price;
    const variableCosts = units * (unitCost + shipping + comm);
    const netProfit = rev - variableCosts - spend;
    const cpa = units > 0 ? spend / units : 0;
    const maxCpa = Math.max(0, price - unitCost - shipping - comm);
    const minRoas = maxCpa > 0 ? price / maxCpa : 0;
    const roas = spend > 0 ? rev / spend : 0;
    const marginPct = rev > 0 ? (netProfit / rev) * 100 : 0;
    const status: 'profitable' | 'tight' | 'loss' =
      netProfit < 0 ? 'loss' : marginPct >= 22 ? 'profitable' : 'tight';

    totalRevenue += rev;
    totalNetProfit += netProfit;
    totalAdSpend += spend;
    totalUnits += units;

    const existing = bySku.get(r.sku) ?? {
      sku: r.sku,
      product_name: r.product_name,
      units_sold: 0,
      gross_revenue: 0,
      total_product_shipping_cost: 0,
      total_commission_cost: 0,
      total_ad_spend: 0,
      net_profit: 0,
      channels: [],
    };

    existing.units_sold += units;
    existing.gross_revenue += rev;
    existing.total_product_shipping_cost += units * (unitCost + shipping);
    existing.total_commission_cost += units * comm;
    existing.total_ad_spend += spend;
    existing.net_profit += netProfit;
    existing.channels.push({
      id: r.id,
      channel: r.channel,
      units_sold: units,
      avg_sale_price: Math.round(price * 100) / 100,
      unit_cost: Math.round(unitCost * 100) / 100,
      shipping_cost: Math.round(shipping * 100) / 100,
      commission_cost: Math.round(comm * 100) / 100,
      ad_spend: Math.round(spend * 100) / 100,
      cpa: Math.round(cpa * 100) / 100,
      max_cpa: Math.round(maxCpa * 100) / 100,
      min_roas: Math.round(minRoas * 100) / 100,
      roas: Math.round(roas * 100) / 100,
      net_profit: Math.round(netProfit * 100) / 100,
      margin_pct: Math.round(marginPct * 10) / 10,
      refund_rate_pct: Number(r.refund_rate_pct || 0),
      status,
    });
    bySku.set(r.sku, existing);
  }

  const products = Array.from(bySku.values()).map((p) => {
    const avgPrice = p.units_sold > 0 ? p.gross_revenue / p.units_sold : 0;
    const avgCostShip =
      p.units_sold > 0 ? p.total_product_shipping_cost / p.units_sold : 0;
    const avgComm =
      p.units_sold > 0 ? p.total_commission_cost / p.units_sold : 0;
    const cpa = p.units_sold > 0 ? p.total_ad_spend / p.units_sold : 0;
    const maxCpa = Math.max(0, avgPrice - avgCostShip - avgComm);
    const minRoas = maxCpa > 0 ? avgPrice / maxCpa : 0;
    const marginPct =
      p.gross_revenue > 0 ? (p.net_profit / p.gross_revenue) * 100 : 0;
    const status: 'profitable' | 'tight' | 'loss' =
      p.net_profit < 0 ? 'loss' : marginPct >= 22 ? 'profitable' : 'tight';

    return {
      sku: p.sku,
      product_name: p.product_name,
      units_sold: p.units_sold,
      gross_revenue: Math.round(p.gross_revenue * 100) / 100,
      avg_sale_price: Math.round(avgPrice * 100) / 100,
      avg_cost_shipping: Math.round(avgCostShip * 100) / 100,
      avg_commission: Math.round(avgComm * 100) / 100,
      cpa: Math.round(cpa * 100) / 100,
      max_cpa: Math.round(maxCpa * 100) / 100,
      min_roas: Math.round(minRoas * 100) / 100,
      net_profit: Math.round(p.net_profit * 100) / 100,
      margin_pct: Math.round(marginPct * 10) / 10,
      status,
      channels: p.channels,
    };
  });

  return {
    totals: {
      total_revenue: Math.round(totalRevenue * 100) / 100,
      total_net_profit: Math.round(totalNetProfit * 100) / 100,
      total_spend: Math.round(totalAdSpend * 100) / 100,
      total_units: totalUnits,
      roas:
        totalAdSpend > 0
          ? Math.round((totalRevenue / totalAdSpend) * 100) / 100
          : 0,
      poas:
        totalAdSpend > 0
          ? Math.round((totalNetProfit / totalAdSpend) * 100) / 100
          : 0,
      net_margin_pct:
        totalRevenue > 0
          ? Math.round((totalNetProfit / totalRevenue) * 1000) / 10
          : 0,
      avg_cpa:
        totalUnits > 0
          ? Math.round((totalAdSpend / totalUnits) * 100) / 100
          : 0,
    },
    products: products.sort((a, b) => b.net_profit - a.net_profit),
  };
}

/**
 * Guardia flexible para secciones de EntonGrowth:
 * permite acceso si el tenant tiene la extensión `ext_entongrowth` activa
 * O (compatibilidad) el sub-add-on legado correspondiente.
 */
function requireGrowthAccess(legacyAddon?: AddonId) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('user');
    if (user.role === 'AGENCY_ADMIN') {
      await next();
      return;
    }
    if (user.role === 'CLIENT_MEMBER') {
      return c.json(
        {
          error:
            'EntonGrowth y la información financiera/pauta están reservados para dueños y administradores.',
          code: 'FORBIDDEN_FINANCIAL_ACCESS',
        },
        403
      );
    }
    const activeExts = c.get('tenantActiveExtensions') ?? [];
    const activeAddons = c.get('tenantActiveAddons') ?? [];
    const enabledMods = c.get('tenantEnabledModules') ?? [];

    const allowed =
      activeExts.includes('ext_entongrowth') ||
      (legacyAddon &&
        enabledMods.includes('growth') &&
        activeAddons.includes(legacyAddon));

    if (!allowed) {
      return c.json(
        {
          error:
            'La extensión EntonGrowth no está habilitada para esta empresa. Solicita su evaluación en el Catálogo de Extensiones.',
          code: 'ADDON_DISABLED',
          extension: 'ext_entongrowth',
        },
        403
      );
    }
    await next();
  });
}

export const addonsRoutes = new Hono<AppEnv>();

addonsRoutes.use('*', requireAuth, requireTenantContext);

// Catálogo de Add-Ons y Extensiones activos del tenant actual
addonsRoutes.get('/catalog', async (c) => {
  const tenantId = c.get('tenantId');
  const [addonsRes, extsRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT addon_id, status, billing_mode, trial_ends_at, updated_at
       FROM tenant_addons WHERE tenant_id = ?`
    )
      .bind(tenantId)
      .all(),
    c.env.DB.prepare(
      `SELECT extension_id, status, activated_at, notes, updated_at
       FROM tenant_extensions WHERE tenant_id = ?`
    )
      .bind(tenantId)
      .all(),
  ]);

  const activeExtensions = c.get('tenantActiveExtensions') ?? [];

  return c.json({
    workspace_mode: c.get('workspaceMode'),
    standalone_addon_id: c.get('standaloneAddonId'),
    active_addons: c.get('tenantActiveAddons'),
    active_extensions: activeExtensions,
    addons: addonsRes.results,
    extensions: extsRes.results,
    growth_connected: activeExtensions.includes('ext_entongrowth'),
  });
});

// ============================================================================
// ADD-ON INDEPENDIENTE: RENTABILIDAD Y MÁRGENES (sin requerir EntonGrowth!)
// ============================================================================
addonsRoutes.get(
  '/profitability',
  requireAddonOrExtension('addon_profitability', 'ext_entongrowth'),
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const channel = c.req.query('channel') || 'ALL';

    const [tenantRow, econRes, rulesRes] = await Promise.all([
      c.env.DB.prepare('SELECT currency FROM tenants WHERE id = ?')
        .bind(tenantId)
        .first<{ currency: string }>(),
      c.env.DB.prepare(
        `SELECT * FROM growth_product_economics
         WHERE tenant_id = ? AND (? = 'ALL' OR channel = ?)
         ORDER BY product_name ASC`
      )
        .bind(tenantId, channel, channel)
        .all<ProductEconomicsRow>(),
      c.env.DB.prepare(
        `SELECT * FROM growth_commission_rules
         WHERE tenant_id = ?
         ORDER BY effective_from DESC`
      )
        .bind(tenantId)
        .all(),
    ]);

    const computed = computeProductEconomicsSummary(econRes.results);

    return c.json({
      source: 'enton-suite-native',
      currency: tenantRow?.currency ?? 'USD',
      channel,
      summary: computed.totals,
      products: computed.products,
      commission_rules: rulesRes.results,
    });
  }
);

addonsRoutes.post(
  '/profitability/items',
  requireAddonOrExtension('addon_profitability', 'ext_entongrowth'),
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const body = await c.req.json().catch(() => null);
    const parsed = createEconomicsSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Datos de rentabilidad inválidos.', details: parsed.error.flatten() },
        400
      );
    }

    const d = parsed.data;
    const id = createId('gpe');
    await c.env.DB.prepare(
      `INSERT INTO growth_product_economics (
         id, tenant_id, sku, product_name, channel, units_sold,
         avg_sale_price, unit_cost, shipping_cost, commission_cost,
         ad_spend, refund_rate_pct, period_label
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        tenantId,
        d.sku.trim().toUpperCase(),
        d.product_name.trim(),
        d.channel.trim().toUpperCase(),
        d.units_sold,
        d.avg_sale_price,
        d.unit_cost,
        d.shipping_cost,
        d.commission_cost,
        d.ad_spend,
        d.refund_rate_pct,
        d.period_label
      )
      .run();

    const created = await c.env.DB.prepare(
      'SELECT * FROM growth_product_economics WHERE id = ?'
    )
      .bind(id)
      .first();

    return c.json({ item: created }, 201);
  }
);

addonsRoutes.delete(
  '/profitability/items/:id',
  requireAddonOrExtension('addon_profitability', 'ext_entongrowth'),
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const id = c.req.param('id');
    const res = await c.env.DB.prepare(
      'DELETE FROM growth_product_economics WHERE id = ? AND tenant_id = ?'
    )
      .bind(id, tenantId)
      .run();

    if ((res.meta.changes ?? 0) === 0) {
      return c.json({ error: 'Registro de rentabilidad no encontrado.' }, 404);
    }
    return c.json({ ok: true, id });
  }
);

// ============================================================================
// EXTENSIÓN ENTONGROWTH NATIVA (6 secciones dentro de Enton Suite)
// ============================================================================

// 1. Resumen y Metas + Cohortes LTA
addonsRoutes.get(
  '/growth/overview',
  requireGrowthAccess('addon_growth_profit'),
  async (c) => {
    const tenantId = c.get('tenantId');
    const channel = c.req.query('channel') || 'ALL';

    const [
      tenantRow,
      econRes,
      goalRow,
      cohortsRes,
      capiRow,
      recsCountRow,
      realCohorts,
      metaIntRow,
      adsAggRow,
      productsCountRow,
    ] = await Promise.all([
        c.env.DB.prepare('SELECT currency FROM tenants WHERE id = ?')
          .bind(tenantId)
          .first<{ currency: string }>(),
        c.env.DB.prepare(
          `SELECT * FROM growth_product_economics
           WHERE tenant_id = ? AND (? = 'ALL' OR channel = ?)`
        )
          .bind(tenantId, channel, channel)
          .all<ProductEconomicsRow>(),
        c.env.DB.prepare(
          `SELECT * FROM growth_goals
           WHERE tenant_id = ? AND channel IN (?, 'ALL')
           ORDER BY CASE WHEN channel = ? THEN 0 ELSE 1 END, period_label DESC
           LIMIT 1`
        )
          .bind(tenantId, channel, channel)
          .first<Record<string, unknown>>(),
        c.env.DB.prepare(
          `SELECT * FROM growth_cohorts_lta
           WHERE tenant_id = ? AND (? = 'ALL' OR channel = ?)
           ORDER BY cohort_month DESC
           LIMIT 12`
        )
          .bind(tenantId, channel, channel)
          .all<Record<string, unknown>>(),
        c.env.DB.prepare(
          `SELECT COUNT(*) AS cnt, COALESCE(AVG(emq_score), 0) AS avg_emq
           FROM growth_capi_events
           WHERE tenant_id = ? AND (? = 'ALL' OR channel = ?)`
        )
          .bind(tenantId, channel, channel)
          .first<{ cnt: number; avg_emq: number }>(),
        c.env.DB.prepare(
          `SELECT COUNT(*) AS cnt FROM growth_recommendations
           WHERE tenant_id = ? AND status = 'pending'`
        )
          .bind(tenantId)
          .first<{ cnt: number }>(),
        computeRealCohortsLta(c.env.DB, tenantId, channel),
        c.env.DB.prepare(
          `SELECT pixel_id, capi_access_token_enc, ad_account_id, ads_access_token_enc
           FROM growth_meta_integrations WHERE tenant_id = ?`
        )
          .bind(tenantId)
          .first<{
            pixel_id: string | null;
            capi_access_token_enc: string | null;
            ad_account_id: string | null;
            ads_access_token_enc: string | null;
          }>(),
        c.env.DB.prepare(
          `SELECT COALESCE(SUM(spend), 0) AS total_spend,
                  COALESCE(SUM(attributed_revenue), 0) AS total_revenue,
                  COALESCE(SUM(purchases), 0) AS total_purchases
           FROM growth_ad_creatives
           WHERE tenant_id = ? AND (? = 'ALL' OR channel = ?)`
        )
          .bind(tenantId, channel, channel)
          .first<{
            total_spend: number;
            total_revenue: number;
            total_purchases: number;
          }>(),
        c.env.DB.prepare(
          `SELECT COUNT(*) AS cnt FROM products WHERE tenant_id = ? AND active = 1`
        )
          .bind(tenantId)
          .first<{ cnt: number }>(),
      ]);

    const computed = computeProductEconomicsSummary(econRes.results);

    // Si aún no hay filas de economics cargadas, enriquecer automáticamente con ventas CRM
    let summary = {
      ...computed.totals,
      avg_emq: Math.round(Number(capiRow?.avg_emq ?? 0) * 10) / 10,
      capi_events_count: Number(capiRow?.cnt ?? 0),
      pending_recommendations_count: Number(recsCountRow?.cnt ?? 0),
    };

    if (econRes.results.length === 0) {
      const [dealsRow, collectedRow] = await Promise.all([
        c.env.DB.prepare(
          `SELECT COUNT(CASE WHEN status = 'won' THEN 1 END) AS won_units,
                  COALESCE(SUM(CASE WHEN status = 'won' THEN amount_cents ELSE 0 END), 0) AS won_cents
           FROM deals
           WHERE tenant_id = ? AND deleted_at IS NULL AND (? = 'ALL' OR source = ?)`
        )
          .bind(tenantId, channel, channel)
          .first<{ won_units: number; won_cents: number }>(),
        c.env.DB.prepare(
          `SELECT COALESCE(SUM(dp.amount_cents), 0) AS collected_cents
           FROM deal_payments dp
           JOIN deals d ON d.id = dp.deal_id AND d.tenant_id = dp.tenant_id
           WHERE dp.tenant_id = ? AND (? = 'ALL' OR d.source = ?)`
        )
          .bind(tenantId, channel, channel)
          .first<{ collected_cents: number }>(),
      ]);

      const revenue =
        Math.round((Number(dealsRow?.won_cents ?? 0) / 100) * 100) / 100;
      const collected =
        Math.round((Number(collectedRow?.collected_cents ?? 0) / 100) * 100) /
        100;
      const adsSpend = Math.round(Number(adsAggRow?.total_spend ?? 0) * 100) / 100;
      const adsRev = Math.round(Number(adsAggRow?.total_revenue ?? 0) * 100) / 100;
      const adsPurchases = Number(adsAggRow?.total_purchases ?? 0);

      if (revenue > 0 || Number(dealsRow?.won_units ?? 0) > 0) {
        const effSpend = adsSpend;
        const netProfit = Math.round((collected - effSpend) * 100) / 100;
        const units = Number(dealsRow?.won_units ?? 0);
        summary = {
          ...summary,
          total_revenue: revenue,
          total_net_profit: effSpend > 0 ? netProfit : collected,
          total_spend: effSpend,
          total_units: units,
          roas: effSpend > 0 ? Math.round((revenue / effSpend) * 100) / 100 : 0,
          poas:
            effSpend > 0 ? Math.round((netProfit / effSpend) * 100) / 100 : 0,
          avg_cpa:
            units > 0 && effSpend > 0
              ? Math.round((effSpend / units) * 100) / 100
              : 0,
          net_margin_pct:
            revenue > 0
              ? Math.round(((effSpend > 0 ? netProfit : collected) / revenue) * 1000) / 10
              : 0,
        };
      } else if (adsSpend > 0 || adsRev > 0) {
        const netEst = Math.round((adsRev - adsSpend) * 100) / 100;
        summary = {
          ...summary,
          total_revenue: adsRev,
          total_net_profit: netEst,
          total_spend: adsSpend,
          total_units: adsPurchases,
          roas: adsSpend > 0 ? Math.round((adsRev / adsSpend) * 100) / 100 : 0,
          poas: adsSpend > 0 ? Math.round((netEst / adsSpend) * 100) / 100 : 0,
          avg_cpa:
            adsPurchases > 0
              ? Math.round((adsSpend / adsPurchases) * 100) / 100
              : 0,
          net_margin_pct:
            adsRev > 0 ? Math.round((netEst / adsRev) * 1000) / 10 : 0,
        };
      }
    }

    const growthOnboardingSteps = [
      {
        id: 'meta_ads',
        label: 'Conectar Meta Ads (cuenta publicitaria)',
        done: Boolean(metaIntRow?.ad_account_id && metaIntRow?.ads_access_token_enc),
        route: '/settings/growth',
      },
      {
        id: 'meta_capi',
        label: 'Verificar Meta Pixel y Conversions API (CAPI)',
        done: Boolean(metaIntRow?.pixel_id && metaIntRow?.capi_access_token_enc),
        route: '/settings/growth',
      },
      {
        id: 'goals',
        label: 'Definir metas mensuales y comisiones',
        done: Boolean(goalRow && Number(goalRow.revenue_target ?? 0) > 0),
        route: '/growth/settings',
      },
      {
        id: 'products_sales',
        label: 'Cargar productos / ventas externas o conectar tienda',
        done:
          econRes.results.length > 0 ||
          Number(productsCountRow?.cnt ?? 0) > 0 ||
          Number(capiRow?.cnt ?? 0) > 0,
        route: '/growth/profitability',
      },
    ];
    const growthOnboardingDone = growthOnboardingSteps.filter((s) => s.done).length;

    const tableCohorts = cohortsRes.results.map((r) => {
      const avgCpa = Number(r.avg_cpa ?? 0);
      const lta90 = Number(r.lta_90d ?? 0);
      return {
        id: String(r.id),
        cohort_month: String(r.cohort_month),
        channel: String(r.channel),
        customers_acquired: Number(r.customers_acquired ?? 0),
        avg_cpa: avgCpa,
        lta_30d: Number(r.lta_30d ?? 0),
        lta_60d: Number(r.lta_60d ?? 0),
        lta_90d: lta90,
        lta_180d: Number(r.lta_180d ?? 0),
        repeat_rate_90d_pct: Number(r.repeat_rate_90d_pct ?? 0),
        lta90_to_cpa_ratio:
          avgCpa > 0 ? Math.round((lta90 / avgCpa) * 10) / 10 : 0,
      };
    });

    const useRealCohorts = realCohorts.length > 0;
    const cohorts = useRealCohorts ? realCohorts : tableCohorts;

    return c.json({
      source: 'enton-suite-native',
      workspace_mode: c.get('workspaceMode'),
      standalone_addon_id: c.get('standaloneAddonId'),
      cohorts_source: useRealCohorts ? 'crm-live' : 'table',
      currency: tenantRow?.currency ?? 'USD',
      channel,
      summary,
      goal: goalRow ?? null,
      products: computed.products,
      cohorts,
      growth_onboarding: {
        completed: growthOnboardingDone,
        total: growthOnboardingSteps.length,
        pct: Math.round((growthOnboardingDone / growthOnboardingSteps.length) * 100),
        steps: growthOnboardingSteps,
      },
    });
  }
);

// 2. Visitas y Medición CAPI & EMQ
addonsRoutes.get(
  '/growth/capi',
  requireGrowthAccess('addon_growth_capi'),
  async (c) => {
    const tenantId = c.get('tenantId');

    const [eventsRes, byChannelRes, metaRow] = await Promise.all([
      c.env.DB.prepare(
        `SELECT gce.*,
                gac.ad_name AS ctwa_ad_name,
                gac.campaign_name AS ctwa_campaign_name
         FROM growth_capi_events gce
         LEFT JOIN growth_ad_creatives gac
           ON gac.tenant_id = gce.tenant_id
          AND gac.external_ad_id = gce.ctwa_ad_id
          AND gce.ctwa_ad_id IS NOT NULL
         WHERE gce.tenant_id = ?
         ORDER BY gce.event_time DESC
         LIMIT 30`
      )
        .bind(tenantId)
        .all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT channel,
                COUNT(*) AS events_count,
                ROUND(AVG(emq_score), 1) AS avg_emq,
                SUM(CASE WHEN event_name = 'Purchase' THEN 1 ELSE 0 END) AS purchases_count,
                ROUND(SUM(CASE WHEN event_name = 'Purchase' THEN value ELSE 0 END), 2) AS purchase_value
         FROM growth_capi_events
         WHERE tenant_id = ?
         GROUP BY channel
         ORDER BY purchase_value DESC`
      )
        .bind(tenantId)
        .all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT pixel_id, capi_enabled, last_capi_sent_at, last_capi_error
         FROM growth_meta_integrations
         WHERE tenant_id = ?`
      )
        .bind(tenantId)
        .first<{
          pixel_id: string | null;
          capi_enabled: number;
          last_capi_sent_at: string | null;
          last_capi_error: string | null;
        }>(),
    ]);

    const events = eventsRes.results;
    const avgEmq =
      events.length > 0
        ? Math.round(
            (events.reduce((s, e) => s + Number(e.emq_score ?? 0), 0) /
              events.length) *
              10
          ) / 10
        : 0;
    const deduplicatedCount = events.filter(
      (e) => Number(e.deduplicated ?? 0) === 1
    ).length;
    const sentToMetaCount = events.filter(
      (e) => e.meta_delivery_status === 'sent'
    ).length;
    const failedMetaCount = events.filter(
      (e) => e.meta_delivery_status === 'failed'
    ).length;
    const ctwaAttributedCount = events.filter(
      (e) => e.action_source === 'business_messaging'
    ).length;
    const ctwaPurchaseValue =
      Math.round(
        events
          .filter(
            (e) =>
              e.action_source === 'business_messaging' &&
              e.event_name === 'Purchase'
          )
          .reduce((s, e) => s + Number(e.value ?? 0), 0) * 100
      ) / 100;
    const purchaseValue =
      Math.round(
        events
          .filter((e) => e.event_name === 'Purchase')
          .reduce((s, e) => s + Number(e.value ?? 0), 0) * 100
      ) / 100;

    return c.json({
      source: 'enton-suite-native',
      meta_capi: {
        connected: Boolean(metaRow?.capi_enabled === 1 && metaRow?.pixel_id),
        pixel_id: metaRow?.pixel_id ?? null,
        meta_api_version: META_API_VERSION,
        last_sent_at: metaRow?.last_capi_sent_at ?? null,
        last_error: metaRow?.last_capi_error ?? null,
      },
      summary: {
        avg_emq: avgEmq,
        total_events: events.length,
        deduplicated_count: deduplicatedCount,
        sent_to_meta_count: sentToMetaCount,
        failed_meta_count: failedMetaCount,
        ctwa_attributed_count: ctwaAttributedCount,
        ctwa_purchase_value: ctwaPurchaseValue,
        purchase_value: purchaseValue,
      },
      by_channel: byChannelRes.results,
      recent_events: events,
    });
  }
);

// Reintentar envío a Meta CAPI para un evento local o fallido
addonsRoutes.post(
  '/growth/capi/:id/retry',
  requireGrowthAccess('addon_growth_capi'),
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const id = c.req.param('id');

    const [ev, metaCfg, tenantRow, waChannelRow] = await Promise.all([
      c.env.DB.prepare(
        `SELECT * FROM growth_capi_events WHERE id = ? AND tenant_id = ?`
      )
        .bind(id, tenantId)
        .first<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT * FROM growth_meta_integrations WHERE tenant_id = ?`
      )
        .bind(tenantId)
        .first<GrowthMetaIntegrationRow>(),
      c.env.DB.prepare(`SELECT currency FROM tenants WHERE id = ?`)
        .bind(tenantId)
        .first<{ currency: string }>(),
      c.env.DB.prepare(
        `SELECT config_json FROM tenant_channels WHERE tenant_id = ? AND channel = 'WHATSAPP'`
      )
        .bind(tenantId)
        .first<{ config_json: string }>(),
    ]);

    if (!ev) {
      return c.json({ error: 'Evento CAPI no encontrado.' }, 404);
    }
    if (!metaCfg?.pixel_id || !metaCfg.capi_access_token_enc) {
      return c.json(
        { error: 'Configura primero tu Pixel ID y Access Token de Meta CAPI.' },
        400
      );
    }

    const keyMaterial = resolveSecretKeyMaterial(c.env);
    const token = await decryptSecret(
      metaCfg.capi_access_token_enc,
      keyMaterial
    ).catch(() => null);
    if (!token) {
      return c.json(
        { error: 'No se pudo descifrar el Access Token de Meta CAPI.' },
        400
      );
    }

    let rawPayload: Record<string, unknown> = {};
    try {
      rawPayload = JSON.parse(String(ev.raw_payload_json || '{}'));
    } catch {
      rawPayload = {};
    }

    let wabaId: string | null = null;
    if (waChannelRow?.config_json) {
      try {
        wabaId =
          (JSON.parse(waChannelRow.config_json) as { waba_id?: string }).waba_id?.trim() ||
          null;
      } catch {
        wabaId = null;
      }
    }

    const retryActionSource =
      ev.action_source === 'business_messaging'
        ? 'business_messaging'
        : ev.action_source === 'website'
          ? 'website'
          : 'chat';

    const metaRes = await dispatchMetaCapiEvent({
      pixelId: metaCfg.pixel_id,
      accessToken: token,
      testEventCode: metaCfg.capi_test_event_code,
      eventName: String(ev.event_name) as
        | 'Purchase'
        | 'InitiateCheckout'
        | 'AddToCart'
        | 'ViewContent',
      eventId: String(ev.event_id),
      eventTimeIso: String(ev.event_time),
      value: Number(ev.value ?? 0),
      currency: tenantRow?.currency || 'PEN',
      actionSource: retryActionSource,
      eventSourceUrl:
        typeof rawPayload.event_source_url === 'string'
          ? rawPayload.event_source_url
          : null,
      ctwaClid: typeof ev.ctwa_clid === 'string' ? ev.ctwa_clid : null,
      whatsappBusinessAccountId: wabaId,
      emailHash:
        typeof rawPayload.email_hash === 'string' ? rawPayload.email_hash : null,
      phoneHash:
        typeof rawPayload.phone_hash === 'string' ? rawPayload.phone_hash : null,
      orderId: typeof ev.deal_id === 'string' ? ev.deal_id : String(ev.id),
      contentName:
        typeof rawPayload.deal_title === 'string' ? rawPayload.deal_title : null,
      utmCampaign:
        typeof rawPayload.utm_campaign === 'string' ? rawPayload.utm_campaign : null,
    });

    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE growth_capi_events
         SET meta_delivery_status = ?, meta_fbtrace_id = ?, meta_error = ?, dispatched_at = datetime('now')
         WHERE id = ? AND tenant_id = ?`
      ).bind(
        metaRes.ok ? 'sent' : 'failed',
        metaRes.fbtrace_id ?? null,
        metaRes.error ?? null,
        id,
        tenantId
      ),
      c.env.DB.prepare(
        `UPDATE growth_meta_integrations
         SET last_capi_sent_at = CASE WHEN ? = 1 THEN datetime('now') ELSE last_capi_sent_at END,
             last_capi_error = ?,
             updated_at = datetime('now')
         WHERE tenant_id = ?`
      ).bind(metaRes.ok ? 1 : 0, metaRes.error ?? null, tenantId),
    ]);

    if (!metaRes.ok) {
      return c.json(
        {
          ok: false,
          error: metaRes.error || 'Meta rechazó el evento.',
          fbtrace_id: metaRes.fbtrace_id ?? null,
        },
        400
      );
    }

    return c.json({
      ok: true,
      fbtrace_id: metaRes.fbtrace_id ?? null,
      events_received: metaRes.events_received ?? 1,
    });
  }
);

// --- CONFIGURACIÓN REAL META CAPI + META MARKETING API (ADS) ---

addonsRoutes.get(
  '/growth/meta-config',
  requireGrowthAccess(),
  async (c) => {
    const tenantId = c.get('tenantId');
    const [row, waChannelRow] = await Promise.all([
      c.env.DB.prepare(
        `SELECT * FROM growth_meta_integrations WHERE tenant_id = ?`
      )
        .bind(tenantId)
        .first<GrowthMetaIntegrationRow>(),
      c.env.DB.prepare(
        `SELECT config_json FROM tenant_channels WHERE tenant_id = ? AND channel = 'WHATSAPP'`
      )
        .bind(tenantId)
        .first<{ config_json: string }>(),
    ]);

    let wabaId: string | null = null;
    if (waChannelRow?.config_json) {
      try {
        wabaId =
          (JSON.parse(waChannelRow.config_json) as { waba_id?: string }).waba_id?.trim() ||
          null;
      } catch {
        wabaId = null;
      }
    }

    return c.json({
      config: {
        meta_api_version: META_API_VERSION,
        whatsapp_waba_id: wabaId,
        pixel_id: row?.pixel_id ?? '',
        has_capi_token: Boolean(row?.capi_access_token_enc),
        capi_test_event_code: row?.capi_test_event_code ?? '',
        capi_enabled: row?.capi_enabled === 1,
        ad_account_id: row?.ad_account_id ?? '',
        has_ads_token: Boolean(
          row?.ads_access_token_enc || row?.capi_access_token_enc
        ),
        has_dedicated_ads_token: Boolean(row?.ads_access_token_enc),
        ads_account_name: row?.ads_account_name ?? null,
        ads_currency: row?.ads_currency ?? null,
        ads_fx_rate_to_tenant: Number(row?.ads_fx_rate_to_tenant ?? 1),
        last_ads_sync_preset: row?.last_ads_sync_preset ?? 'last_30d',
        ads_sync_enabled: row?.ads_sync_enabled === 1,
        secrets_encrypted: Boolean(
          isEncryptedSecret(row?.capi_access_token_enc) ||
            isEncryptedSecret(row?.ads_access_token_enc)
        ),
        last_capi_sent_at: row?.last_capi_sent_at ?? null,
        last_capi_error: row?.last_capi_error ?? null,
        last_ads_sync_at: row?.last_ads_sync_at ?? null,
        last_ads_sync_status: row?.last_ads_sync_status ?? null,
        last_ads_sync_summary: row?.last_ads_sync_summary ?? null,
      },
    });
  }
);

addonsRoutes.patch(
  '/growth/meta-config',
  requireGrowthAccess(),
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const body = await c.req.json().catch(() => null);
    const parsed = patchMetaConfigSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Configuración Meta inválida.' }, 400);
    }

    const d = parsed.data;
    const existing = await c.env.DB.prepare(
      `SELECT * FROM growth_meta_integrations WHERE tenant_id = ?`
    )
      .bind(tenantId)
      .first<GrowthMetaIntegrationRow>();

    if (!existing) {
      await c.env.DB.prepare(
        `INSERT INTO growth_meta_integrations (tenant_id, capi_enabled, ads_sync_enabled, capi_test_event_code, ads_fx_rate_to_tenant)
         VALUES (?, ?, ?, ?, ?)`
      )
        .bind(
          tenantId,
          d.capi_enabled ? 1 : 0,
          d.ads_sync_enabled ? 1 : 0,
          d.capi_test_event_code?.trim() || null,
          d.ads_fx_rate_to_tenant ?? 1
        )
        .run();
    } else {
      await c.env.DB.prepare(
        `UPDATE growth_meta_integrations
         SET capi_enabled = ?,
             ads_sync_enabled = ?,
             capi_test_event_code = ?,
             ads_fx_rate_to_tenant = ?,
             updated_at = datetime('now')
         WHERE tenant_id = ?`
      )
        .bind(
          d.capi_enabled !== undefined
            ? d.capi_enabled
              ? 1
              : 0
            : existing.capi_enabled,
          d.ads_sync_enabled !== undefined
            ? d.ads_sync_enabled
              ? 1
              : 0
            : existing.ads_sync_enabled,
          d.capi_test_event_code !== undefined
            ? d.capi_test_event_code?.trim() || null
            : existing.capi_test_event_code,
          d.ads_fx_rate_to_tenant !== undefined
            ? d.ads_fx_rate_to_tenant
            : Number(existing.ads_fx_rate_to_tenant ?? 1),
          tenantId
        )
        .run();
    }

    return c.json({ ok: true });
  }
);

addonsRoutes.post(
  '/growth/meta-config/verify-capi',
  requireGrowthAccess('addon_growth_capi'),
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const user = c.get('user');
    const body = await c.req.json().catch(() => null);
    const parsed = verifyMetaCapiSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message || 'Datos CAPI inválidos.' },
        400
      );
    }

    const existing = await c.env.DB.prepare(
      `SELECT * FROM growth_meta_integrations WHERE tenant_id = ?`
    )
      .bind(tenantId)
      .first<GrowthMetaIntegrationRow>();

    const keyMaterial = resolveSecretKeyMaterial(c.env);
    const rawToken =
      parsed.data.access_token?.trim() ||
      (await decryptSecret(existing?.capi_access_token_enc, keyMaterial).catch(
        () => null
      )) ||
      '';

    if (!rawToken) {
      return c.json(
        { error: 'Ingresa el Access Token permanente de Meta CAPI.' },
        400
      );
    }

    const check = await verifyMetaPixelConnection({
      pixelId: parsed.data.pixel_id,
      accessToken: rawToken,
    });
    if (!check.ok) {
      return c.json({ ok: false, error: check.error }, 400);
    }

    const encryptedToken = keyMaterial
      ? await encryptSecret(rawToken, keyMaterial)
      : rawToken;
    const testCode =
      parsed.data.test_event_code !== undefined
        ? parsed.data.test_event_code?.trim() || null
        : existing?.capi_test_event_code ?? null;

    if (existing) {
      await c.env.DB.prepare(
        `UPDATE growth_meta_integrations
         SET pixel_id = ?, capi_access_token_enc = ?, capi_test_event_code = ?,
             capi_enabled = 1, last_capi_error = NULL, updated_at = datetime('now')
         WHERE tenant_id = ?`
      )
        .bind(parsed.data.pixel_id.trim(), encryptedToken, testCode, tenantId)
        .run();
    } else {
      await c.env.DB.prepare(
        `INSERT INTO growth_meta_integrations (
           tenant_id, pixel_id, capi_access_token_enc, capi_test_event_code, capi_enabled
         ) VALUES (?, ?, ?, ?, 1)`
      )
        .bind(tenantId, parsed.data.pixel_id.trim(), encryptedToken, testCode)
        .run();
    }

    await recordAuditLog(c.env.DB, {
      tenantId,
      actorUserId: user.userId,
      category: 'TENANT',
      event: 'META_CAPI_CONNECTED',
      message: `Meta CAPI activado para Pixel ${parsed.data.pixel_id.trim()}${
        check.pixel_name ? ` (${check.pixel_name})` : ''
      }.`,
    });

    return c.json({
      ok: true,
      pixel_id: check.pixel_id ?? parsed.data.pixel_id.trim(),
      pixel_name: check.pixel_name ?? null,
    });
  }
);

addonsRoutes.post(
  '/growth/meta-config/test-capi',
  requireGrowthAccess('addon_growth_capi'),
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const user = c.get('user');
    const body = await c.req.json().catch(() => ({}));
    const parsed = testCapiSchema.safeParse(body ?? {});
    const val = parsed.success ? parsed.data.value : 99;
    const overrideTestCode = parsed.success
      ? parsed.data.test_event_code
      : undefined;
    const testCtwaClid = parsed.success
      ? parsed.data.ctwa_clid?.trim() || null
      : null;

    const [cfg, tenantRow, waChannelRow] = await Promise.all([
      c.env.DB.prepare(
        `SELECT * FROM growth_meta_integrations WHERE tenant_id = ?`
      )
        .bind(tenantId)
        .first<GrowthMetaIntegrationRow>(),
      c.env.DB.prepare(`SELECT currency FROM tenants WHERE id = ?`)
        .bind(tenantId)
        .first<{ currency: string }>(),
      c.env.DB.prepare(
        `SELECT config_json FROM tenant_channels WHERE tenant_id = ? AND channel = 'WHATSAPP'`
      )
        .bind(tenantId)
        .first<{ config_json: string }>(),
    ]);

    if (!cfg?.pixel_id || !cfg.capi_access_token_enc) {
      return c.json(
        { error: 'Primero verifica y guarda tu Pixel ID y Token de Meta CAPI.' },
        400
      );
    }

    // Seguridad de píxel: nunca permitir compra de prueba sin Test Event Code para no ensuciar campañas reales
    const effectiveTestCode =
      (overrideTestCode !== undefined
        ? overrideTestCode
        : cfg.capi_test_event_code
      )?.trim() || '';
    if (!effectiveTestCode) {
      return c.json(
        {
          error:
            'Ingresa un Test Event Code de Meta Events Manager antes de enviar una compra de prueba para no ensuciar tu píxel real.',
        },
        400
      );
    }

    const keyMaterial = resolveSecretKeyMaterial(c.env);
    const token = await decryptSecret(
      cfg.capi_access_token_enc,
      keyMaterial
    ).catch(() => null);
    if (!token) {
      return c.json({ error: 'Token CAPI no descifrable.' }, 400);
    }

    let wabaId: string | null = null;
    if (waChannelRow?.config_json) {
      try {
        wabaId =
          (JSON.parse(waChannelRow.config_json) as { waba_id?: string }).waba_id?.trim() ||
          null;
      } catch {
        wabaId = null;
      }
    }

    const eventId = `test_capi_${createId('gce')}`;
    const eventTime = new Date().toISOString();
    const emailHash = await sha256Hex(user.email.trim().toLowerCase());
    const metaRes = await dispatchMetaCapiEvent({
      pixelId: cfg.pixel_id,
      accessToken: token,
      testEventCode: effectiveTestCode,
      eventName: 'Purchase',
      eventId,
      eventTimeIso: eventTime,
      value: val,
      currency: tenantRow?.currency || 'PEN',
      actionSource: testCtwaClid ? 'business_messaging' : 'chat',
      ctwaClid: testCtwaClid,
      whatsappBusinessAccountId: wabaId,
      emailHash,
      orderId: eventId,
      contentName: 'Prueba EntonGrowth Meta CAPI',
    });

    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO growth_capi_events (
           id, tenant_id, event_id, event_name, channel, source, deduplicated,
           emq_score, value, event_time, raw_payload_json, meta_delivery_status,
           meta_fbtrace_id, meta_error, dispatched_at, action_source, messaging_channel, ctwa_clid
         ) VALUES (?, ?, ?, 'Purchase', 'META', 'CAPI_ONLY', 1, 8.5, ?, ?, ?, ?, ?, ?, datetime('now'), ?, ?, ?)`
      ).bind(
        createId('gce'),
        tenantId,
        eventId,
        val,
        eventTime,
        JSON.stringify({ test: true, email_hash: emailHash }),
        metaRes.ok ? 'sent' : 'failed',
        metaRes.fbtrace_id ?? null,
        metaRes.error ?? null,
        metaRes.action_source ?? (testCtwaClid ? 'business_messaging' : 'chat'),
        metaRes.messaging_channel ?? (testCtwaClid ? 'whatsapp' : null),
        testCtwaClid
      ),
      c.env.DB.prepare(
        `UPDATE growth_meta_integrations
         SET last_capi_sent_at = CASE WHEN ? = 1 THEN datetime('now') ELSE last_capi_sent_at END,
             last_capi_error = ?,
             updated_at = datetime('now')
         WHERE tenant_id = ?`
      ).bind(metaRes.ok ? 1 : 0, metaRes.error ?? null, tenantId),
    ]);

    if (!metaRes.ok) {
      return c.json(
        { ok: false, error: metaRes.error, fbtrace_id: metaRes.fbtrace_id ?? null },
        400
      );
    }

    return c.json({
      ok: true,
      event_id: eventId,
      action_source: metaRes.action_source ?? 'chat',
      fbtrace_id: metaRes.fbtrace_id ?? null,
      events_received: metaRes.events_received ?? 1,
    });
  }
);

addonsRoutes.post(
  '/growth/meta-config/verify-ads',
  requireGrowthAccess('addon_growth_profit'),
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const user = c.get('user');
    const body = await c.req.json().catch(() => null);
    const parsed = verifyMetaAdsSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message || 'Ad Account ID inválido.' },
        400
      );
    }

    const existing = await c.env.DB.prepare(
      `SELECT * FROM growth_meta_integrations WHERE tenant_id = ?`
    )
      .bind(tenantId)
      .first<GrowthMetaIntegrationRow>();

    const keyMaterial = resolveSecretKeyMaterial(c.env);
    const rawToken =
      parsed.data.access_token?.trim() ||
      (await decryptSecret(
        existing?.ads_access_token_enc || existing?.capi_access_token_enc,
        keyMaterial
      ).catch(() => null)) ||
      '';

    if (!rawToken) {
      return c.json(
        {
          error:
            'Ingresa un Access Token de Meta Marketing API (o configura primero el token de System User en CAPI).',
        },
        400
      );
    }

    const normalizedAct = normalizeAdAccountId(parsed.data.ad_account_id);
    const check = await verifyMetaAdAccount({
      adAccountId: normalizedAct,
      accessToken: rawToken,
    });
    if (!check.ok) {
      return c.json({ ok: false, error: check.error }, 400);
    }

    const encryptedDedicated = parsed.data.access_token?.trim()
      ? keyMaterial
        ? await encryptSecret(parsed.data.access_token.trim(), keyMaterial)
        : parsed.data.access_token.trim()
      : existing?.ads_access_token_enc ?? null;

    if (existing) {
      await c.env.DB.prepare(
        `UPDATE growth_meta_integrations
         SET ad_account_id = ?, ads_access_token_enc = ?,
             ads_account_name = ?, ads_currency = ?, ads_sync_enabled = 1,
             updated_at = datetime('now')
         WHERE tenant_id = ?`
      )
        .bind(
          check.ad_account_id ?? normalizedAct,
          encryptedDedicated,
          check.account_name ?? null,
          check.currency ?? 'USD',
          tenantId
        )
        .run();
    } else {
      await c.env.DB.prepare(
        `INSERT INTO growth_meta_integrations (
           tenant_id, ad_account_id, ads_access_token_enc,
           ads_account_name, ads_currency, ads_sync_enabled
         ) VALUES (?, ?, ?, ?, ?, 1)`
      )
        .bind(
          tenantId,
          check.ad_account_id ?? normalizedAct,
          encryptedDedicated,
          check.account_name ?? null,
          check.currency ?? 'USD'
        )
        .run();
    }

    await recordAuditLog(c.env.DB, {
      tenantId,
      actorUserId: user.userId,
      category: 'TENANT',
      event: 'META_ADS_CONNECTED',
      message: `Meta Ads conectado (${check.account_name || normalizedAct}).`,
    });

    return c.json({
      ok: true,
      ad_account_id: check.ad_account_id ?? normalizedAct,
      account_name: check.account_name ?? null,
      currency: check.currency ?? 'USD',
    });
  }
);

addonsRoutes.post(
  '/growth/meta-config/sync-ads',
  requireGrowthAccess('addon_growth_profit'),
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const body = await c.req.json().catch(() => ({}));
    const parsed = syncAdsSchema.safeParse(body ?? {});
    const datePreset = parsed.success ? parsed.data.date_preset : 'last_30d';

    const res = await syncTenantMetaAds({
      db: c.env.DB,
      tenantId,
      keyMaterial: resolveSecretKeyMaterial(c.env),
      datePreset,
    });

    if (!res.ok) {
      return c.json(res, 400);
    }

    return c.json(res);
  }
);

// 3. Anuncios y Videos (Creativos)
addonsRoutes.get(
  '/growth/creatives',
  requireGrowthAccess('addon_growth_profit'),
  async (c) => {
    const tenantId = c.get('tenantId');
    const channel = c.req.query('channel') || 'ALL';

    const { results } = await c.env.DB.prepare(
      `SELECT * FROM growth_ad_creatives
       WHERE tenant_id = ? AND (? = 'ALL' OR channel = ?)
       ORDER BY attributed_revenue DESC`
    )
      .bind(tenantId, channel, channel)
      .all<Record<string, unknown>>();

    const creatives = results.map((r) => {
      const spend = Number(r.spend ?? 0);
      const impressions = Number(r.impressions ?? 0);
      const clicks = Number(r.clicks ?? 0);
      const purchases = Number(r.purchases ?? 0);
      const rev = Number(r.attributed_revenue ?? 0);
      return {
        ...r,
        ctr_pct:
          impressions > 0
            ? Math.round((clicks / impressions) * 10000) / 100
            : 0,
        cpa: purchases > 0 ? Math.round((spend / purchases) * 100) / 100 : 0,
        roas: spend > 0 ? Math.round((rev / spend) * 100) / 100 : 0,
      };
    });

    return c.json({
      source: 'enton-suite-native',
      creatives,
    });
  }
);

addonsRoutes.patch(
  '/growth/creatives/:id',
  requireGrowthAccess('addon_growth_profit'),
  async (c) => {
    const tenantId = c.get('tenantId');
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const parsed = patchCreativeSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Datos inválidos para creativo.' }, 400);
    }

    const updates: string[] = [];
    const params: unknown[] = [];
    if (parsed.data.tag !== undefined) {
      updates.push('tag = ?');
      params.push(parsed.data.tag);
    }
    if (parsed.data.notes !== undefined) {
      updates.push('notes = ?');
      params.push(parsed.data.notes);
    }
    if (updates.length === 0) {
      return c.json({ error: 'Sin cambios para guardar.' }, 400);
    }

    updates.push("updated_at = datetime('now')");
    params.push(id, tenantId);

    const res = await c.env.DB.prepare(
      `UPDATE growth_ad_creatives SET ${updates.join(', ')} WHERE id = ? AND tenant_id = ?`
    )
      .bind(...params)
      .run();

    if ((res.meta.changes ?? 0) === 0) {
      return c.json({ error: 'Creativo no encontrado.' }, 404);
    }

    const updated = await c.env.DB.prepare(
      'SELECT * FROM growth_ad_creatives WHERE id = ? AND tenant_id = ?'
    )
      .bind(id, tenantId)
      .first();

    return c.json({ creative: updated });
  }
);

// 4. Comisiones y Reglas + Metas
addonsRoutes.get(
  '/growth/commissions',
  requireGrowthAccess('addon_growth_commissions'),
  async (c) => {
    const tenantId = c.get('tenantId');
    const [rulesRes, goalRow] = await Promise.all([
      c.env.DB.prepare(
        `SELECT * FROM growth_commission_rules
         WHERE tenant_id = ?
         ORDER BY effective_from DESC, created_at DESC`
      )
        .bind(tenantId)
        .all(),
      c.env.DB.prepare(
        `SELECT * FROM growth_goals
         WHERE tenant_id = ? AND channel = 'ALL'
         ORDER BY period_label DESC LIMIT 1`
      )
        .bind(tenantId)
        .first(),
    ]);

    return c.json({
      source: 'enton-suite-native',
      commission_rules: rulesRes.results,
      goal: goalRow ?? null,
    });
  }
);

addonsRoutes.post(
  '/growth/commissions',
  requireGrowthAccess('addon_growth_commissions'),
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const body = await c.req.json().catch(() => null);
    const parsed = createCommissionSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Regla de comisión inválida.', details: parsed.error.flatten() },
        400
      );
    }

    const d = parsed.data;
    const id = createId('gcr');
    await c.env.DB.prepare(
      `INSERT INTO growth_commission_rules (
         id, tenant_id, name, scope_type, scope_value, rate_pct, fixed_fee,
         effective_from, effective_to, notes
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        tenantId,
        d.name.trim(),
        d.scope_type,
        d.scope_value.trim().toUpperCase(),
        d.rate_pct,
        d.fixed_fee,
        d.effective_from,
        d.effective_to ?? null,
        d.notes
      )
      .run();

    const created = await c.env.DB.prepare(
      'SELECT * FROM growth_commission_rules WHERE id = ?'
    )
      .bind(id)
      .first();

    return c.json({ rule: created }, 201);
  }
);

addonsRoutes.patch(
  '/growth/goals',
  requireGrowthAccess('addon_growth_profit'),
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const body = await c.req.json().catch(() => null);
    const parsed = patchGoalSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Metas inválidas.' }, 400);
    }

    const d = parsed.data;
    const existing = await c.env.DB.prepare(
      `SELECT id FROM growth_goals
       WHERE tenant_id = ? AND period_label = ? AND channel = ?`
    )
      .bind(tenantId, d.period_label, d.channel)
      .first<{ id: string }>();

    if (existing) {
      await c.env.DB.prepare(
        `UPDATE growth_goals
         SET revenue_target = ?, net_profit_target = ?, roas_target = ?,
             max_cpa_target = ?, min_emq_target = ?, updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ?`
      )
        .bind(
          d.revenue_target,
          d.net_profit_target,
          d.roas_target,
          d.max_cpa_target,
          d.min_emq_target,
          existing.id,
          tenantId
        )
        .run();
    } else {
      await c.env.DB.prepare(
        `INSERT INTO growth_goals (
           id, tenant_id, period_label, channel,
           revenue_target, net_profit_target, roas_target, max_cpa_target, min_emq_target
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          createId('ggr'),
          tenantId,
          d.period_label,
          d.channel,
          d.revenue_target,
          d.net_profit_target,
          d.roas_target,
          d.max_cpa_target,
          d.min_emq_target
        )
        .run();
    }

    const updated = await c.env.DB.prepare(
      `SELECT * FROM growth_goals
       WHERE tenant_id = ? AND period_label = ? AND channel = ?`
    )
      .bind(tenantId, d.period_label, d.channel)
      .first();

    return c.json({ goal: updated });
  }
);

// 5. Motor de Recomendaciones Priorizadas P1 → P4
addonsRoutes.get(
  '/growth/recommendations',
  requireGrowthAccess('addon_growth_recommendations'),
  async (c) => {
    const tenantId = c.get('tenantId');

    const { results } = await c.env.DB.prepare(
      `SELECT * FROM growth_recommendations
       WHERE tenant_id = ?
       ORDER BY
         CASE status WHEN 'pending' THEN 0 WHEN 'applied' THEN 1 ELSE 2 END,
         priority_tier ASC,
         created_at DESC`
    )
      .bind(tenantId)
      .all<Record<string, unknown>>();

    if (results.length > 0) {
      return c.json({
        source: 'enton-suite-native',
        recommendations: results.map((r) => ({
          ...r,
          is_blocked: Number(r.is_blocked ?? 0) === 1,
          active_blockers: JSON.parse(String(r.blockers_json ?? '[]')),
        })),
      });
    }

    // Fallback operativo calculado desde el CRM si el tenant aún no tiene recomendaciones sembradas
    const [rottingRow, unreadRow] = await Promise.all([
      c.env.DB.prepare(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(d.amount_cents), 0) AS cents
         FROM deals d
         JOIN pipeline_stages ps ON ps.id = d.stage_id AND ps.tenant_id = d.tenant_id
         WHERE d.tenant_id = ? AND d.deleted_at IS NULL AND d.status = 'open'
           AND ps.rotting_days > 0
           AND (julianday('now') - julianday(COALESCE(d.stage_entered_at, d.updated_at))) >= ps.rotting_days`
      )
        .bind(tenantId)
        .first<{ cnt: number; cents: number }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM conversations WHERE tenant_id = ? AND status = 'open' AND unread_count > 0`
      )
        .bind(tenantId)
        .first<{ cnt: number }>(),
    ]);

    const recs: Array<Record<string, unknown>> = [];
    if (Number(unreadRow?.cnt ?? 0) > 0) {
      recs.push({
        id: 'native_rec_unread',
        rule_code: 'SUITE_SLA_INBOX',
        priority_tier: 1,
        tier_label: 'Velocidad de Atención',
        severity: 'critical',
        title: `${unreadRow?.cnt} conversación(es) esperando respuesta en Bandeja`,
        summary:
          'Responder leads B2C en menos de 15 minutos multiplica la tasa de cierre comercial.',
        recommended_action:
          'Abre la Bandeja de Conversaciones o revisa el Reporte Operacional para responder ahora.',
        channel: 'ALL',
        status: 'pending',
        is_blocked: false,
        active_blockers: [],
      });
    }
    if (Number(rottingRow?.cnt ?? 0) > 0) {
      recs.push({
        id: 'native_rec_rotting',
        rule_code: 'SUITE_DEAL_ROTTING',
        priority_tier: 2,
        tier_label: 'Higiene de Embudo',
        severity: 'high',
        title: `${rottingRow?.cnt} negocio(s) estancados superando el límite de su etapa`,
        summary: `Hay $${(Number(rottingRow?.cents ?? 0) / 100).toFixed(2)} en riesgo de enfriamiento.`,
        recommended_action:
          'Filtra por "Estancados" en el Embudo de Ventas y agenda un seguimiento.',
        channel: 'ALL',
        status: 'pending',
        is_blocked: false,
        active_blockers: [],
      });
    }

    return c.json({
      source: 'enton-suite-native',
      recommendations: recs,
    });
  }
);

addonsRoutes.post(
  '/growth/recommendations/refresh',
  requireGrowthAccess('addon_growth_recommendations'),
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const summary = await syncProfitabilityRecommendations(c.env.DB, tenantId);
    return c.json({
      ok: true,
      ...summary,
    });
  }
);

addonsRoutes.patch(
  '/growth/recommendations/:id',
  requireGrowthAccess('addon_growth_recommendations'),
  async (c) => {
    const tenantId = c.get('tenantId');
    const recId = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const parsed = patchRecSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Estado inválido.' }, 400);
    }

    const res = await c.env.DB.prepare(
      `UPDATE growth_recommendations
       SET status = ?, impact_delta_pct = COALESCE(?, impact_delta_pct), updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    )
      .bind(
        parsed.data.status,
        parsed.data.impact_delta_pct ?? null,
        recId,
        tenantId
      )
      .run();

    if ((res.meta.changes ?? 0) === 0) {
      return c.json({ error: 'Recomendación no encontrada.' }, 404);
    }

    const updated = await c.env.DB.prepare(
      'SELECT * FROM growth_recommendations WHERE id = ? AND tenant_id = ?'
    )
      .bind(recId, tenantId)
      .first();

    return c.json({ recommendation: updated });
  }
);
