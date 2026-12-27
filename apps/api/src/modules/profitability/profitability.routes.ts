import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit';
import { dispatchDealPurchaseCapi } from '../../lib/deal-capi';
import { buildFulfillmentStockToggleStatements } from '../../lib/deal-offer-sales';
import { createId, slugify } from '../../lib/ids';
import { hydrateMediaSummary, MediaCategory } from '../../lib/media-storage';
import {
  computeSaleFinancials,
  loadTenantTaxConfig,
  OfferTierRule,
  OfferType,
  resolveTieredUnitPriceCents,
} from '../../lib/profitability-engine';
import {
  buildPublicTrackingUrl,
  formatMoneySimple,
  triggerTenantWorkflows,
} from '../../lib/workflows-engine';
import {
  requireAuth,
  requireOwnerOrAgency,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const taxConfigPatchSchema = z.object({
  tax_regime: z.enum(['NRUS', 'RER', 'MYPE', 'GENERAL', 'EXEMPT']).optional(),
  igv_rate_pct: z.number().min(0).max(35).optional(),
  prices_include_igv: z.boolean().optional(),
  costs_include_igv: z.boolean().optional(),
  require_offer_on_won: z.boolean().optional(),
  niche_preset: z
    .enum(['fashion', 'beauty', 'food', 'services', 'retail', 'custom'])
    .optional(),
  manual_ad_spend_cents: z.number().int().nonnegative().optional(),
  auto_deliver_on_won: z.boolean().optional(),
  capi_purchase_trigger: z.enum(['on_won', 'on_delivered']).optional(),
});

const patchFulfillmentSchema = z.object({
  status: z.enum(['pending', 'shipped', 'delivered', 'returned']),
  actual_shipping_cents: z.number().int().nonnegative().nullable().optional(),
  return_shipping_loss_cents: z.number().int().nonnegative().optional(),
  return_reason: z.string().max(200).nullable().optional(),
});

const collectPaymentSchema = z.object({
  amount_cents: z
    .number()
    .int()
    .positive('El monto del cobro debe ser mayor a 0.')
    .max(100_000_000, 'El monto excede el máximo permitido.'),
  payment_method: z
    .enum(['YAPE_PLIN', 'TRANSFER', 'CARD', 'CASH', 'LINK', 'OTHER'])
    .default('CASH'),
  reference_code: z.string().max(80).nullable().optional(),
  notes: z.string().max(400).default(''),
});

const createExpenseSchema = z.object({
  period_month: z
    .string()
    .regex(/^\d{4}-\d{2}$/, 'El periodo debe tener formato YYYY-MM.'),
  category: z.string().min(1).max(60).default('Operativo'),
  name: z.string().min(2, 'El nombre del gasto es obligatorio.').max(140),
  amount_cents: z.number().int().nonnegative(),
  recurring: z.boolean().default(true),
  notes: z.string().max(400).default(''),
});

const patchExpenseSchema = createExpenseSchema.partial();

const duplicateExpensesSchema = z.object({
  target_month: z
    .string()
    .regex(/^\d{4}-\d{2}$/, 'El mes destino debe tener formato YYYY-MM.'),
});

const restockVariantSchema = z.object({
  qty_delta: z
    .number()
    .int()
    .min(-100_000, 'El ajuste de stock es demasiado bajo.')
    .max(100_000, 'El ajuste de stock excede el máximo permitido.')
    .refine((v) => v !== 0, 'El ajuste de stock no puede ser 0.'),
  movement_type: z.enum(['restock', 'manual_adjustment']).default('restock'),
  new_unit_cost_cents: z
    .number()
    .int()
    .min(0)
    .max(100_000_000)
    .nullable()
    .optional(),
  notes: z.string().max(400).default(''),
});

const bulkImportRowSchema = z.object({
  row_number: z.number().int().positive().optional(),
  product_name: z.string().min(1).max(140),
  category: z.string().max(60).optional(),
  product_kind: z.enum(['physical', 'service']).optional(),
  sku: z.string().max(64).nullable().optional(),
  variant_label: z.string().max(120).optional(),
  axis1_name: z.string().max(40).optional(),
  axis1_value: z.string().max(60).optional(),
  axis2_name: z.string().max(40).optional(),
  axis2_value: z.string().max(60).optional(),
  unit_price_cents: z.number().int().min(0).max(100_000_000),
  unit_cost_cents: z.number().int().min(0).max(100_000_000).default(0),
  packaging_cost_cents: z.number().int().min(0).max(10_000_000).default(0),
  shipping_cost_cents: z.number().int().min(0).max(10_000_000).default(0),
  stock_qty: z.number().int().min(0).max(1_000_000).default(0),
  low_stock_threshold: z.number().int().min(0).max(100_000).default(5),
  track_inventory: z.boolean().optional(),
});

const bulkImportProductsSchema = z.object({
  mode: z.enum(['upsert', 'create_only']).default('upsert'),
  update_stock_mode: z.enum(['set', 'add']).default('set'),
  rows: z
    .array(bulkImportRowSchema)
    .min(1, 'El archivo no contiene filas válidas para importar.')
    .max(500, 'Máximo 500 filas por importación.'),
});

function getPreviousMonth(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (m <= 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

const variantInputSchema = z.object({
  sku: z.string().min(1, 'El SKU de variante es obligatorio.').max(64),
  variant_label: z.string().min(1).max(120),
  attributes: z.record(z.string()).default({}),
  unit_price_cents: z.number().int().min(0).max(100_000_000).nullable().optional(),
  unit_cost_cents: z.number().int().min(0).max(100_000_000).default(0),
  stock_qty: z.number().int().min(0).max(1_000_000).default(0),
  low_stock_threshold: z.number().int().min(0).max(100_000).default(5),
  active: z.boolean().default(true),
});

const createProductSchema = z.object({
  sku: z.string().max(48).nullable().optional(),
  name: z.string().min(2, 'El nombre del producto es obligatorio.').max(140),
  description: z.string().max(600).default(''),
  category: z.string().max(60).default('General'),
  product_kind: z.enum(['physical', 'service']).default('physical'),
  unit_price_cents: z.number().int().min(0).max(100_000_000),
  unit_cost_cents: z.number().int().min(0).max(100_000_000).default(0),
  packaging_cost_cents: z.number().int().min(0).max(10_000_000).default(0),
  shipping_cost_cents: z.number().int().min(0).max(10_000_000).default(0),
  has_variants: z.boolean().default(false),
  track_inventory: z.boolean().default(true),
  stock_qty: z.number().int().min(0).max(1_000_000).default(0),
  low_stock_threshold: z.number().int().min(0).max(100_000).default(5),
  variant_axes: z.array(z.string().min(1).max(40)).max(3).default([]),
  variants: z.array(variantInputSchema).default([]),
  currency: z.string().min(3).max(5).optional(),
  active: z.boolean().default(true),
});

const patchProductSchema = z.object({
  sku: z.string().max(48).nullable().optional(),
  name: z.string().min(2).max(140).optional(),
  description: z.string().max(600).optional(),
  category: z.string().max(60).optional(),
  product_kind: z.enum(['physical', 'service']).optional(),
  unit_price_cents: z.number().int().min(0).max(100_000_000).optional(),
  unit_cost_cents: z.number().int().min(0).max(100_000_000).optional(),
  packaging_cost_cents: z.number().int().min(0).max(10_000_000).optional(),
  shipping_cost_cents: z.number().int().min(0).max(10_000_000).optional(),
  has_variants: z.boolean().optional(),
  track_inventory: z.boolean().optional(),
  stock_qty: z.number().int().min(0).max(1_000_000).optional(),
  low_stock_threshold: z.number().int().min(0).max(100_000).optional(),
  variant_axes: z.array(z.string().min(1).max(40)).max(3).optional(),
  active: z.boolean().optional(),
});

const batchVariantsSchema = z.object({
  variants: z.array(variantInputSchema).min(1).max(100),
});

const patchVariantSchema = z.object({
  sku: z.string().min(1).max(64).optional(),
  variant_label: z.string().min(1).max(120).optional(),
  attributes: z.record(z.string()).optional(),
  unit_price_cents: z.number().int().min(0).max(100_000_000).nullable().optional(),
  unit_cost_cents: z.number().int().min(0).max(100_000_000).optional(),
  stock_qty: z.number().int().min(0).max(1_000_000).optional(),
  low_stock_threshold: z.number().int().min(0).max(100_000).optional(),
  active: z.boolean().optional(),
});

const offerComponentSchema = z.object({
  product_id: z.string().min(1),
  variant_id: z.string().nullable().optional(),
  quantity: z.number().int().min(1).max(10_000).default(1),
});

const offerTierSchema = z.object({
  min_qty: z.number().int().min(1).max(10_000),
  max_qty: z.number().int().min(1).max(10_000).nullable().optional(),
  unit_price_cents: z.number().int().min(0).max(100_000_000),
});

const createOfferSchema = z.object({
  code: z.string().min(2).max(48).optional(),
  name: z.string().min(2, 'El nombre de la oferta es obligatorio.').max(140),
  description: z.string().max(500).default(''),
  offer_type: z.enum([
    'single',
    'fixed_pack',
    'combo',
    'tiered_volume',
    'free_pack',
  ]),
  sale_price_cents: z.number().int().min(0).max(100_000_000).default(0),
  required_qty: z.number().int().min(1).max(10_000).default(1),
  free_pack_scope: z.enum(['all', 'categories', 'products']).default('all'),
  free_pack_categories: z.array(z.string().min(1)).default([]),
  free_pack_product_ids: z.array(z.string().min(1)).default([]),
  tiers: z.array(offerTierSchema).default([]),
  components: z.array(offerComponentSchema).default([]),
  allow_price_override: z.boolean().default(false),
  min_margin_pct: z.number().min(0).max(100).default(15),
  estimated_shipping_cents: z.number().int().nonnegative().default(0),
  payment_fee_pct: z.number().min(0).max(100).default(0),
  sales_commission_pct: z.number().min(0).max(100).default(0),
  active: z.boolean().default(true),
});

const patchOfferSchema = createOfferSchema.partial();

/**
 * Permite acceso si el tenant tiene activo el módulo Rentabilidad,
 * el add-on addon_profitability, la extensión EntonGrowth, o el catálogo legado.
 */
const requireProfitabilityAccess = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get('user');
  if (user.role === 'AGENCY_ADMIN') {
    await next();
    return;
  }
  const enabledMods = c.get('tenantEnabledModules') ?? [];
  const activeAddons = c.get('tenantActiveAddons') ?? [];
  const activeExts = c.get('tenantActiveExtensions') ?? [];
  const allowed =
    enabledMods.includes('profitability') ||
    enabledMods.includes('catalog') ||
    activeAddons.includes('addon_profitability') ||
    activeAddons.includes('addon_catalog') ||
    activeExts.includes('ext_entongrowth');

  if (!allowed) {
    return c.json(
      {
        error: 'El módulo de Rentabilidad no está habilitado para esta empresa.',
        code: 'MODULE_DISABLED',
        module: 'profitability',
      },
      403
    );
  }
  await next();
});

function buildDateWindow(
  range: string,
  fromParam?: string | null,
  toParam?: string | null
): { range: string; from: string | null; to: string | null } {
  const now = new Date();
  const toIsoDate = (d: Date) => d.toISOString().slice(0, 10);

  if (range === 'all') {
    return { range: 'all', from: null, to: null };
  }
  if (range === 'today') {
    const today = toIsoDate(now);
    return { range: 'today', from: `${today} 00:00:00`, to: `${today} 23:59:59` };
  }
  if (range === '7d') {
    const start = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
    return {
      range: '7d',
      from: `${toIsoDate(start)} 00:00:00`,
      to: `${toIsoDate(now)} 23:59:59`,
    };
  }
  if (range === 'this_month') {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    return {
      range: 'this_month',
      from: `${toIsoDate(start)} 00:00:00`,
      to: `${toIsoDate(now)} 23:59:59`,
    };
  }
  if (range === 'custom' && fromParam && toParam) {
    return {
      range: 'custom',
      from: `${fromParam.slice(0, 10)} 00:00:00`,
      to: `${toParam.slice(0, 10)} 23:59:59`,
    };
  }
  // default 30d
  const start = new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000);
  return {
    range: '30d',
    from: `${toIsoDate(start)} 00:00:00`,
    to: `${toIsoDate(now)} 23:59:59`,
  };
}

export const profitabilityRoutes = new Hono<AppEnv>();

profitabilityRoutes.use('*', requireAuth, requireTenantContext, requireProfitabilityAccess);

// ============================================================================
// 1. CONFIGURACIÓN FISCAL (IGV PERÚ) Y REGLAS DEL MÓDULO
// ============================================================================

profitabilityRoutes.get('/config', async (c) => {
  const tenantId = c.get('tenantId');
  const [taxConfig, tenantRow, offersCountRow] = await Promise.all([
    loadTenantTaxConfig(c.env.DB, tenantId),
    c.env.DB.prepare('SELECT currency, industry FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ currency: string; industry: string }>(),
    c.env.DB.prepare(
      'SELECT COUNT(*) AS cnt FROM sales_offers WHERE tenant_id = ? AND active = 1'
    )
      .bind(tenantId)
      .first<{ cnt: number }>(),
  ]);

  return c.json({
    currency: tenantRow?.currency ?? 'PEN',
    industry: tenantRow?.industry ?? '',
    active_offers_count: Number(offersCountRow?.cnt ?? 0),
    config: taxConfig,
  });
});

profitabilityRoutes.patch('/config', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = taxConfigPatchSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Configuración tributaria inválida.', details: parsed.error.flatten() },
      400
    );
  }

  const current = await loadTenantTaxConfig(c.env.DB, tenantId);
  const d = parsed.data;
  const nextRegime = d.tax_regime ?? current.tax_regime;
  const nextIgvRate =
    d.igv_rate_pct !== undefined
      ? d.igv_rate_pct
      : nextRegime === 'NRUS' || nextRegime === 'EXEMPT'
        ? 0
        : current.igv_rate_pct || 18;
  const nextPricesIncl =
    d.prices_include_igv !== undefined
      ? d.prices_include_igv
      : current.prices_include_igv;
  const nextCostsIncl =
    d.costs_include_igv !== undefined
      ? d.costs_include_igv
      : current.costs_include_igv;
  const nextRequireOffer =
    d.require_offer_on_won !== undefined
      ? d.require_offer_on_won
      : current.require_offer_on_won;
  const nextNiche = d.niche_preset ?? current.niche_preset;
  const nextManualSpend =
    d.manual_ad_spend_cents !== undefined
      ? d.manual_ad_spend_cents
      : current.manual_ad_spend_cents;
  const nextAutoDeliver =
    d.auto_deliver_on_won !== undefined
      ? d.auto_deliver_on_won
      : current.auto_deliver_on_won;
  const nextCapiTrigger =
    d.capi_purchase_trigger ?? current.capi_purchase_trigger;

  await c.env.DB.prepare(
    `UPDATE tenant_settings
     SET tax_regime = ?, igv_rate_pct = ?, prices_include_igv = ?,
         costs_include_igv = ?, tax_configured = 1,
         require_offer_on_won = ?, niche_preset = ?,
         manual_ad_spend_cents = ?, auto_deliver_on_won = ?,
         capi_purchase_trigger = ?, updated_at = datetime('now')
     WHERE tenant_id = ?`
  )
    .bind(
      nextRegime,
      nextIgvRate,
      nextPricesIncl ? 1 : 0,
      nextCostsIncl ? 1 : 0,
      nextRequireOffer ? 1 : 0,
      nextNiche,
      nextManualSpend,
      nextAutoDeliver ? 1 : 0,
      nextCapiTrigger,
      tenantId
    )
    .run();

  await recordAuditLog(c.env.DB, {
    tenantId,
    actorUserId: user.userId,
    category: 'CRM',
    event: 'PROFITABILITY_TAX_CONFIG_UPDATED',
    message: `${user.name} actualizó configuración fiscal (${nextRegime} · IGV ${nextIgvRate}% · compras ${nextCostsIncl ? 'con factura' : 'sin factura'}).`,
    payload: { tax_regime: nextRegime, igv_rate_pct: nextIgvRate },
  });

  const updated = await loadTenantTaxConfig(c.env.DB, tenantId);
  return c.json({ ok: true, config: updated });
});

// ============================================================================
// 2. PANTALLA 1: PRODUCTOS Y VARIANTES POR SKU (MULTI-NICHO)
// ============================================================================

profitabilityRoutes.get('/products', async (c) => {
  const tenantId = c.get('tenantId');
  const canSeeCosts = c.get('user').role !== 'CLIENT_MEMBER';
  const q = c.req.query('q')?.trim().toLowerCase();
  const category = c.req.query('category')?.trim();
  const includeInactive = c.req.query('include_inactive') === '1';

  const [productsRes, variantsRes, taxConfig, tenantRow] = await Promise.all([
    c.env.DB.prepare(
      `SELECT * FROM products
       WHERE tenant_id = ? ${includeInactive ? '' : 'AND active = 1'}
       ORDER BY active DESC, category ASC, name ASC`
    )
      .bind(tenantId)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT * FROM product_variants
       WHERE tenant_id = ? ${includeInactive ? '' : 'AND active = 1'}
       ORDER BY is_default DESC, variant_label ASC, sku ASC`
    )
      .bind(tenantId)
      .all<Record<string, unknown>>(),
    loadTenantTaxConfig(c.env.DB, tenantId),
    c.env.DB.prepare('SELECT currency FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ currency: string }>(),
  ]);

  const variantsByProduct = new Map<string, Array<Record<string, unknown>>>();
  for (const v of variantsRes.results) {
    const pid = String(v.product_id);
    const list = variantsByProduct.get(pid) ?? [];
    list.push({
      id: v.id,
      product_id: pid,
      sku: String(v.sku),
      variant_label: String(v.variant_label),
      attributes: JSON.parse(String(v.attributes_json || '{}')),
      unit_price_cents:
        v.unit_price_cents != null ? Number(v.unit_price_cents) : null,
      unit_cost_cents: canSeeCosts ? Number(v.unit_cost_cents ?? 0) : 0,
      stock_qty: Number(v.stock_qty ?? 0),
      low_stock_threshold: Number(v.low_stock_threshold ?? 5),
      is_default: Number(v.is_default ?? 0) === 1,
      active: Number(v.active ?? 1) === 1,
    });
    variantsByProduct.set(pid, list);
  }

  let items = productsRes.results.map((p) => {
    const pid = String(p.id);
    const variants = variantsByProduct.get(pid) ?? [];
    const activeVariants = variants.filter((v) => v.active);
    const costs = activeVariants.map((v) => Number(v.unit_cost_cents ?? 0));
    const minCost =
      costs.length > 0 ? Math.min(...costs) : Number(p.unit_cost_cents ?? 0);
    const maxCost =
      costs.length > 0 ? Math.max(...costs) : Number(p.unit_cost_cents ?? 0);
    const totalStock = activeVariants.reduce(
      (sum, v) => sum + Number(v.stock_qty ?? 0),
      0
    );
    const lowStockCount =
      Number(p.track_inventory ?? 1) === 1
        ? activeVariants.filter(
            (v) =>
              Number(v.stock_qty ?? 0) <= Number(v.low_stock_threshold ?? 5)
          ).length
        : 0;

    const unitPreview = computeSaleFinancials({
      grossRevenueCents: Number(p.unit_price_cents ?? 0),
      cogsGrossCents: minCost + Number(p.packaging_cost_cents ?? 0),
      shippingCents: Number(p.shipping_cost_cents ?? 0),
      paymentFeePct: 0,
      salesCommissionPct: 0,
      tax: taxConfig,
    });

    return {
      id: pid,
      sku: p.sku ? String(p.sku) : null,
      name: String(p.name),
      description: String(p.description ?? ''),
      category: String(p.category ?? 'General'),
      product_kind: (p.product_kind === 'service' ? 'service' : 'physical') as
        | 'physical'
        | 'service',
      unit_price_cents: Number(p.unit_price_cents ?? 0),
      unit_cost_cents: canSeeCosts ? Number(p.unit_cost_cents ?? 0) : 0,
      packaging_cost_cents: canSeeCosts
        ? Number(p.packaging_cost_cents ?? 0)
        : 0,
      shipping_cost_cents: canSeeCosts ? Number(p.shipping_cost_cents ?? 0) : 0,
      has_variants: Number(p.has_variants ?? 0) === 1 || variants.length > 1,
      track_inventory: Number(p.track_inventory ?? 1) === 1,
      stock_qty: totalStock,
      low_stock_threshold: Number(p.low_stock_threshold ?? 5),
      variant_axes: JSON.parse(String(p.variant_axes_json || '[]')) as string[],
      currency: String(p.currency ?? tenantRow?.currency ?? 'PEN'),
      active: Number(p.active ?? 1) === 1,
      variants,
      variants_count: activeVariants.length,
      min_cost_cents: canSeeCosts ? minCost : 0,
      max_cost_cents: canSeeCosts ? maxCost : 0,
      low_stock_variants_count: lowStockCount,
      unit_max_cpa_cents: canSeeCosts ? unitPreview.max_cpa_cents : 0,
      unit_margin_pct: canSeeCosts ? unitPreview.contribution_margin_pct : 0,
    };
  });

  if (category && category !== 'ALL') {
    items = items.filter((p) => p.category === category);
  }
  if (q) {
    items = items.filter((p) => {
      const matchParent =
        p.name.toLowerCase().includes(q) ||
        (p.sku ?? '').toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q);
      const matchVar = p.variants.some(
        (v) =>
          String(v.sku).toLowerCase().includes(q) ||
          String(v.variant_label).toLowerCase().includes(q)
      );
      return matchParent || matchVar;
    });
  }

  const categories = Array.from(
    new Set(productsRes.results.map((p) => String(p.category ?? 'General')))
  ).sort();

  return c.json({
    currency: tenantRow?.currency ?? 'PEN',
    categories,
    products: items,
  });
});

profitabilityRoutes.post('/products', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = createProductSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: parsed.error.issues[0]?.message || 'Datos de producto inválidos.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const tenantRow = await c.env.DB.prepare(
    'SELECT currency FROM tenants WHERE id = ?'
  )
    .bind(tenantId)
    .first<{ currency: string }>();

  const d = parsed.data;
  const productId = createId('prd');
  const currency = (d.currency || tenantRow?.currency || 'PEN').toUpperCase();
  const baseSku =
    d.sku?.trim().toUpperCase() ||
    slugify(d.name).replace(/-/g, '').toUpperCase().slice(0, 8) +
      '-' +
      productId.slice(-4).toUpperCase();

  const effectiveTrackInv = d.product_kind === 'service' ? false : d.track_inventory;
  const hasVariants = d.has_variants || d.variants.length > 0;

  const variantsToCreate =
    d.variants.length > 0
      ? d.variants.map((v, idx) => ({
          id: createId('var'),
          sku: v.sku.trim().toUpperCase(),
          variant_label: v.variant_label.trim(),
          attributes_json: JSON.stringify(v.attributes ?? {}),
          unit_price_cents:
            v.unit_price_cents !== undefined ? v.unit_price_cents : d.unit_price_cents,
          unit_cost_cents: v.unit_cost_cents ?? d.unit_cost_cents,
          stock_qty: effectiveTrackInv ? v.stock_qty : 0,
          low_stock_threshold: v.low_stock_threshold ?? d.low_stock_threshold,
          is_default: idx === 0 && !hasVariants ? 1 : 0,
          active: v.active ? 1 : 0,
        }))
      : [
          {
            id: createId('var'),
            sku: baseSku,
            variant_label: d.product_kind === 'service' ? 'Servicio estándar' : 'Estándar',
            attributes_json: '{}',
            unit_price_cents: d.unit_price_cents,
            unit_cost_cents: d.unit_cost_cents,
            stock_qty: effectiveTrackInv ? d.stock_qty : 0,
            low_stock_threshold: d.low_stock_threshold,
            is_default: 1,
            active: d.active ? 1 : 0,
          },
        ];

  // Validar SKUs únicos dentro del payload y contra la BD
  const skus = variantsToCreate.map((v) => v.sku);
  if (new Set(skus).size !== skus.length) {
    return c.json(
      { error: 'Hay SKUs duplicados dentro de las variantes del producto.' },
      400
    );
  }
  const ph = skus.map(() => '?').join(', ');
  const { results: existingSkus } = await c.env.DB.prepare(
    `SELECT sku FROM product_variants WHERE tenant_id = ? AND sku IN (${ph})`
  )
    .bind(tenantId, ...skus)
    .all<{ sku: string }>();
  if (existingSkus.length > 0) {
    return c.json(
      {
        error: `El SKU "${existingSkus[0].sku}" ya existe en otro producto o variante.`,
      },
      409
    );
  }

  const totalStock = variantsToCreate.reduce((s, v) => s + v.stock_qty, 0);

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO products (
         id, tenant_id, sku, name, description, category, product_kind,
         unit_price_cents, unit_cost_cents, packaging_cost_cents, shipping_cost_cents,
         has_variants, track_inventory, stock_qty, low_stock_threshold,
         variant_axes_json, currency, active
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      productId,
      tenantId,
      baseSku,
      d.name.trim(),
      d.description.trim(),
      d.category.trim() || 'General',
      d.product_kind,
      d.unit_price_cents,
      d.unit_cost_cents,
      d.packaging_cost_cents,
      d.shipping_cost_cents,
      hasVariants ? 1 : 0,
      effectiveTrackInv ? 1 : 0,
      totalStock,
      d.low_stock_threshold,
      JSON.stringify(d.variant_axes),
      currency,
      d.active ? 1 : 0
    ),
    ...variantsToCreate.map((v) =>
      c.env.DB.prepare(
        `INSERT INTO product_variants (
           id, tenant_id, product_id, sku, variant_label, attributes_json,
           unit_price_cents, unit_cost_cents, stock_qty, low_stock_threshold,
           is_default, active
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        v.id,
        tenantId,
        productId,
        v.sku,
        v.variant_label,
        v.attributes_json,
        v.unit_price_cents,
        v.unit_cost_cents,
        v.stock_qty,
        v.low_stock_threshold,
        v.is_default,
        v.active
      )
    ),
    ...(effectiveTrackInv
      ? variantsToCreate
          .filter((v) => v.stock_qty !== 0)
          .map((v) =>
            c.env.DB.prepare(
              `INSERT INTO inventory_stock_movements (
                 id, tenant_id, product_id, variant_id,
                 sku_snapshot, product_name_snapshot, variant_label_snapshot,
                 movement_type, qty_delta, qty_before, qty_after,
                 unit_cost_cents_snapshot, reference_type, reference_id, notes, actor_user_id
               ) VALUES (?, ?, ?, ?, ?, ?, ?, 'initial', ?, 0, ?, ?, 'manual', ?, ?, ?)`
            ).bind(
              createId('stk'),
              tenantId,
              productId,
              v.id,
              v.sku,
              d.name.trim(),
              v.variant_label,
              v.stock_qty,
              v.stock_qty,
              v.unit_cost_cents,
              productId,
              'Stock inicial al crear producto',
              user.userId
            )
          )
      : []),
  ];

  await c.env.DB.batch(stmts);

  return c.json(
    {
      id: productId,
      variants_created: variantsToCreate.length,
      variant_ids: variantsToCreate.map((v) => v.id),
    },
    201
  );
});

profitabilityRoutes.patch('/products/:id', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const productId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchProductSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Datos de producto inválidos.' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT * FROM products WHERE id = ? AND tenant_id = ?'
  )
    .bind(productId, tenantId)
    .first<Record<string, unknown>>();
  if (!existing) {
    return c.json({ error: 'Producto no encontrado.' }, 404);
  }

  const d = parsed.data;
  const nextKind = d.product_kind ?? (existing.product_kind as string) ?? 'physical';
  const nextTrackInv =
    nextKind === 'service'
      ? 0
      : d.track_inventory !== undefined
        ? d.track_inventory
          ? 1
          : 0
        : Number(existing.track_inventory ?? 1);

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE products
       SET sku = ?, name = ?, description = ?, category = ?, product_kind = ?,
           unit_price_cents = ?, unit_cost_cents = ?, packaging_cost_cents = ?,
           shipping_cost_cents = ?, has_variants = ?, track_inventory = ?,
           low_stock_threshold = ?, variant_axes_json = ?, active = ?,
           updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    ).bind(
      d.sku !== undefined ? d.sku?.trim().toUpperCase() || null : existing.sku,
      d.name?.trim() ?? existing.name,
      d.description !== undefined ? d.description.trim() : existing.description,
      d.category?.trim() ?? existing.category,
      nextKind,
      d.unit_price_cents ?? existing.unit_price_cents,
      d.unit_cost_cents ?? existing.unit_cost_cents,
      d.packaging_cost_cents ?? existing.packaging_cost_cents,
      d.shipping_cost_cents ?? existing.shipping_cost_cents,
      d.has_variants !== undefined ? (d.has_variants ? 1 : 0) : existing.has_variants,
      nextTrackInv,
      d.low_stock_threshold ?? existing.low_stock_threshold,
      d.variant_axes !== undefined
        ? JSON.stringify(d.variant_axes)
        : existing.variant_axes_json,
      d.active !== undefined ? (d.active ? 1 : 0) : existing.active,
      productId,
      tenantId
    ),
  ];

  // Si es producto simple (1 sola variante por defecto), sincronizar su costo/precio/stock
  if (Number(existing.has_variants ?? 0) === 0 && d.has_variants !== true) {
    stmts.push(
      c.env.DB.prepare(
        `UPDATE product_variants
         SET unit_price_cents = COALESCE(?, unit_price_cents),
             unit_cost_cents = COALESCE(?, unit_cost_cents),
             stock_qty = COALESCE(?, stock_qty),
             low_stock_threshold = COALESCE(?, low_stock_threshold),
             updated_at = datetime('now')
         WHERE product_id = ? AND tenant_id = ? AND is_default = 1`
      ).bind(
        d.unit_price_cents ?? null,
        d.unit_cost_cents ?? null,
        d.stock_qty ?? null,
        d.low_stock_threshold ?? null,
        productId,
        tenantId
      )
    );
  }

  await c.env.DB.batch(stmts);
  return c.json({ ok: true, id: productId });
});

profitabilityRoutes.delete('/products/:id', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const productId = c.req.param('id');
  const res = await c.env.DB.prepare(
    'DELETE FROM products WHERE id = ? AND tenant_id = ?'
  )
    .bind(productId, tenantId)
    .run();
  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: 'Producto no encontrado.' }, 404);
  }
  return c.json({ ok: true, id: productId });
});

profitabilityRoutes.post(
  '/products/:id/variants',
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const user = c.get('user');
    const productId = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const parsed = batchVariantsSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues[0]?.message || 'Variantes inválidas.',
          details: parsed.error.flatten(),
        },
        400
      );
    }

    const product = await c.env.DB.prepare(
      'SELECT id, name, unit_price_cents, unit_cost_cents, track_inventory FROM products WHERE id = ? AND tenant_id = ?'
    )
      .bind(productId, tenantId)
      .first<{
        id: string;
        name: string;
        unit_price_cents: number;
        unit_cost_cents: number;
        track_inventory: number;
      }>();
    if (!product) {
      return c.json({ error: 'Producto padre no encontrado.' }, 404);
    }

    const normalized = parsed.data.variants.map((v) => ({
      id: createId('var'),
      sku: v.sku.trim().toUpperCase(),
      variant_label: v.variant_label.trim(),
      attributes_json: JSON.stringify(v.attributes ?? {}),
      unit_price_cents:
        v.unit_price_cents !== undefined
          ? v.unit_price_cents
          : product.unit_price_cents,
      unit_cost_cents: v.unit_cost_cents ?? product.unit_cost_cents,
      stock_qty: Number(product.track_inventory) === 1 ? v.stock_qty : 0,
      low_stock_threshold: v.low_stock_threshold ?? 5,
      active: v.active ? 1 : 0,
    }));

    const skus = normalized.map((v) => v.sku);
    if (new Set(skus).size !== skus.length) {
      return c.json({ error: 'Hay SKUs duplicados en la matriz de variantes.' }, 400);
    }
    const ph = skus.map(() => '?').join(', ');
    const { results: dupes } = await c.env.DB.prepare(
      `SELECT sku FROM product_variants WHERE tenant_id = ? AND sku IN (${ph})`
    )
      .bind(tenantId, ...skus)
      .all<{ sku: string }>();
    if (dupes.length > 0) {
      return c.json(
        { error: `El SKU "${dupes[0].sku}" ya está registrado en esta empresa.` },
        409
      );
    }

    const stmts: D1PreparedStatement[] = [
      ...normalized.map((v) =>
        c.env.DB.prepare(
          `INSERT INTO product_variants (
             id, tenant_id, product_id, sku, variant_label, attributes_json,
             unit_price_cents, unit_cost_cents, stock_qty, low_stock_threshold,
             is_default, active
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
        ).bind(
          v.id,
          tenantId,
          productId,
          v.sku,
          v.variant_label,
          v.attributes_json,
          v.unit_price_cents,
          v.unit_cost_cents,
          v.stock_qty,
          v.low_stock_threshold,
          v.active
        )
      ),
      ...(Number(product.track_inventory) === 1
        ? normalized
            .filter((v) => v.stock_qty !== 0)
            .map((v) =>
              c.env.DB.prepare(
                `INSERT INTO inventory_stock_movements (
                   id, tenant_id, product_id, variant_id,
                   sku_snapshot, product_name_snapshot, variant_label_snapshot,
                   movement_type, qty_delta, qty_before, qty_after,
                   unit_cost_cents_snapshot, reference_type, reference_id, notes, actor_user_id
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, 'initial', ?, 0, ?, ?, 'manual', ?, ?, ?)`
              ).bind(
                createId('stk'),
                tenantId,
                productId,
                v.id,
                v.sku,
                product.name,
                v.variant_label,
                v.stock_qty,
                v.stock_qty,
                v.unit_cost_cents,
                productId,
                'Stock inicial de nueva variante',
                user.userId
              )
            )
        : []),
      c.env.DB.prepare(
        `UPDATE products
         SET has_variants = 1,
             stock_qty = COALESCE((
               SELECT SUM(stock_qty) FROM product_variants
               WHERE product_id = ? AND tenant_id = ? AND active = 1
             ), 0),
             updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ?`
      ).bind(productId, tenantId, productId, tenantId),
    ];

    await c.env.DB.batch(stmts);
    return c.json(
      { ok: true, created_count: normalized.length, variant_ids: normalized.map((v) => v.id) },
      201
    );
  }
);

profitabilityRoutes.patch('/variants/:id', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const variantId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchVariantSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Datos de variante inválidos.' }, 400);
  }

  const existing = await c.env.DB.prepare(
    `SELECT pv.*, p.name AS product_name, p.track_inventory
     FROM product_variants pv
     JOIN products p ON p.id = pv.product_id AND p.tenant_id = pv.tenant_id
     WHERE pv.id = ? AND pv.tenant_id = ?`
  )
    .bind(variantId, tenantId)
    .first<Record<string, unknown>>();
  if (!existing) {
    return c.json({ error: 'Variante no encontrada.' }, 404);
  }

  const d = parsed.data;
  const nextSku = d.sku ? d.sku.trim().toUpperCase() : String(existing.sku);
  if (nextSku !== String(existing.sku)) {
    const clash = await c.env.DB.prepare(
      'SELECT id FROM product_variants WHERE tenant_id = ? AND sku = ? AND id != ?'
    )
      .bind(tenantId, nextSku, variantId)
      .first();
    if (clash) {
      return c.json({ error: `El SKU "${nextSku}" ya está en uso.` }, 409);
    }
  }

  const productId = String(existing.product_id);
  const prevStock = Number(existing.stock_qty ?? 0);
  const nextStock = d.stock_qty !== undefined ? d.stock_qty : prevStock;
  const stockDelta = nextStock - prevStock;
  const nextLabel = d.variant_label?.trim() ?? String(existing.variant_label);
  const nextCost =
    d.unit_cost_cents !== undefined
      ? d.unit_cost_cents
      : Number(existing.unit_cost_cents ?? 0);

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE product_variants
       SET sku = ?, variant_label = ?, attributes_json = ?,
           unit_price_cents = ?, unit_cost_cents = ?,
           stock_qty = ?, low_stock_threshold = ?, active = ?,
           updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    ).bind(
      nextSku,
      nextLabel,
      d.attributes !== undefined
        ? JSON.stringify(d.attributes)
        : existing.attributes_json,
      d.unit_price_cents !== undefined
        ? d.unit_price_cents
        : existing.unit_price_cents,
      nextCost,
      nextStock,
      d.low_stock_threshold ?? existing.low_stock_threshold,
      d.active !== undefined ? (d.active ? 1 : 0) : existing.active,
      variantId,
      tenantId
    ),
    c.env.DB.prepare(
      `UPDATE products
       SET stock_qty = COALESCE((
             SELECT SUM(stock_qty) FROM product_variants
             WHERE product_id = ? AND tenant_id = ? AND active = 1
           ), 0),
           updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    ).bind(productId, tenantId, productId, tenantId),
  ];

  if (Number(existing.track_inventory ?? 1) === 1 && stockDelta !== 0) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO inventory_stock_movements (
           id, tenant_id, product_id, variant_id,
           sku_snapshot, product_name_snapshot, variant_label_snapshot,
           movement_type, qty_delta, qty_before, qty_after,
           unit_cost_cents_snapshot, reference_type, reference_id, notes, actor_user_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'manual_adjustment', ?, ?, ?, ?, 'manual', ?, ?, ?)`
      ).bind(
        createId('stk'),
        tenantId,
        productId,
        variantId,
        nextSku,
        String(existing.product_name ?? ''),
        nextLabel,
        stockDelta,
        prevStock,
        nextStock,
        nextCost,
        variantId,
        'Ajuste manual de stock',
        user.userId
      )
    );
  }

  await c.env.DB.batch(stmts);

  return c.json({ ok: true, id: variantId });
});

profitabilityRoutes.delete('/variants/:id', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const variantId = c.req.param('id');
  const existing = await c.env.DB.prepare(
    'SELECT id, product_id FROM product_variants WHERE id = ? AND tenant_id = ?'
  )
    .bind(variantId, tenantId)
    .first<{ id: string; product_id: string }>();
  if (!existing) {
    return c.json({ error: 'Variante no encontrada.' }, 404);
  }

  await c.env.DB.batch([
    c.env.DB.prepare(
      'DELETE FROM product_variants WHERE id = ? AND tenant_id = ?'
    ).bind(variantId, tenantId),
    c.env.DB.prepare(
      `UPDATE products
       SET stock_qty = COALESCE((
             SELECT SUM(stock_qty) FROM product_variants
             WHERE product_id = ? AND tenant_id = ? AND active = 1
           ), 0),
           updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    ).bind(existing.product_id, tenantId, existing.product_id, tenantId),
  ]);

  return c.json({ ok: true, id: variantId });
});

// ============================================================================
// 3. PANTALLA 2: OFERTAS (5 MODALIDADES INCL. PACK LIBRE + CPA MÁXIMO)
// ============================================================================

profitabilityRoutes.get('/offers', async (c) => {
  const tenantId = c.get('tenantId');
  const canSeeCosts = c.get('user').role !== 'CLIENT_MEMBER';
  const includeInactive = c.req.query('include_inactive') === '1';

  const [offersRes, compsRes, variantsRes, taxConfig, tenantRow] =
    await Promise.all([
      c.env.DB.prepare(
        `SELECT * FROM sales_offers
         WHERE tenant_id = ? ${includeInactive ? '' : 'AND active = 1'}
         ORDER BY active DESC, created_at DESC`
      )
        .bind(tenantId)
        .all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT soc.*, p.name AS product_name, p.category AS product_category,
                pv.sku AS variant_sku, pv.variant_label
         FROM sales_offer_components soc
         JOIN products p ON p.id = soc.product_id AND p.tenant_id = soc.tenant_id
         LEFT JOIN product_variants pv ON pv.id = soc.variant_id AND pv.tenant_id = soc.tenant_id
         WHERE soc.tenant_id = ?
         ORDER BY soc.position ASC`
      )
        .bind(tenantId)
        .all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT pv.id, pv.product_id, pv.unit_cost_cents, pv.active,
                p.category AS product_category, p.packaging_cost_cents
         FROM product_variants pv
         JOIN products p ON p.id = pv.product_id AND p.tenant_id = pv.tenant_id
         WHERE pv.tenant_id = ? AND pv.active = 1 AND p.active = 1`
      )
        .bind(tenantId)
        .all<{
          id: string;
          product_id: string;
          unit_cost_cents: number;
          active: number;
          product_category: string;
          packaging_cost_cents: number;
        }>(),
      loadTenantTaxConfig(c.env.DB, tenantId),
      c.env.DB.prepare('SELECT currency FROM tenants WHERE id = ?')
        .bind(tenantId)
        .first<{ currency: string }>(),
    ]);

  const compsByOffer = new Map<string, Array<Record<string, unknown>>>();
  for (const row of compsRes.results) {
    const oid = String(row.offer_id);
    const list = compsByOffer.get(oid) ?? [];
    list.push({
      id: row.id,
      product_id: row.product_id,
      variant_id: row.variant_id ?? null,
      quantity: Number(row.quantity ?? 1),
      product_name: row.product_name,
      product_category: row.product_category,
      variant_sku: row.variant_sku ?? null,
      variant_label: row.variant_label ?? null,
    });
    compsByOffer.set(oid, list);
  }

  const variantsByProduct = new Map<
    string,
    Array<{ id: string; cost: number }>
  >();
  const allEligibleCosts: Array<{
    product_id: string;
    category: string;
    cost: number;
  }> = [];

  for (const v of variantsRes.results) {
    const effCost =
      Number(v.unit_cost_cents ?? 0) + Number(v.packaging_cost_cents ?? 0);
    const list = variantsByProduct.get(v.product_id) ?? [];
    list.push({ id: v.id, cost: effCost });
    variantsByProduct.set(v.product_id, list);
    allEligibleCosts.push({
      product_id: v.product_id,
      category: v.product_category,
      cost: effCost,
    });
  }

  const offers = offersRes.results.map((o) => {
    const oid = String(o.id);
    const offerType = String(o.offer_type) as OfferType;
    const components = compsByOffer.get(oid) ?? [];
    const freePackCats = JSON.parse(
      String(o.free_pack_categories_json || '[]')
    ) as string[];
    const freePackProdIds = JSON.parse(
      String(o.free_pack_product_ids_json || '[]')
    ) as string[];
    const tiers = JSON.parse(String(o.tiers_json || '[]')) as OfferTierRule[];
    const requiredQty = Number(o.required_qty ?? 1);

    // Calcular rango de costo (mínimo y máximo) según variantes elegibles
    let cogsMin = 0;
    let cogsMax = 0;
    let referencePriceCents = Number(o.sale_price_cents ?? 0);

    if (offerType === 'free_pack') {
      const scope = String(o.free_pack_scope || 'all');
      const pool = allEligibleCosts.filter((item) => {
        if (scope === 'categories' && freePackCats.length > 0) {
          return freePackCats.includes(item.category);
        }
        if (scope === 'products' && freePackProdIds.length > 0) {
          return freePackProdIds.includes(item.product_id);
        }
        return true;
      });
      if (pool.length > 0) {
        const minUnit = Math.min(...pool.map((x) => x.cost));
        const maxUnit = Math.max(...pool.map((x) => x.cost));
        cogsMin = minUnit * requiredQty;
        cogsMax = maxUnit * requiredQty;
      }
    } else if (offerType === 'tiered_volume') {
      const sampleQty = tiers.length > 0 ? tiers[0].min_qty : requiredQty;
      referencePriceCents =
        resolveTieredUnitPriceCents(tiers, sampleQty, referencePriceCents) *
        sampleQty;
      const cmpProdId = components[0]?.product_id as string | undefined;
      const pool = cmpProdId
        ? variantsByProduct.get(cmpProdId) ?? []
        : allEligibleCosts.map((x) => ({ id: x.product_id, cost: x.cost }));
      if (pool.length > 0) {
        cogsMin = Math.min(...pool.map((x) => x.cost)) * sampleQty;
        cogsMax = Math.max(...pool.map((x) => x.cost)) * sampleQty;
      }
    } else if (components.length > 0) {
      for (const cmp of components) {
        const pid = String(cmp.product_id);
        const qty =
          offerType === 'fixed_pack' && components.length === 1
            ? requiredQty
            : Number(cmp.quantity ?? 1);
        const list = variantsByProduct.get(pid) ?? [];
        if (cmp.variant_id) {
          const exact = list.find((x) => x.id === cmp.variant_id);
          const cVal = exact ? exact.cost : list[0]?.cost ?? 0;
          cogsMin += cVal * qty;
          cogsMax += cVal * qty;
        } else if (list.length > 0) {
          cogsMin += Math.min(...list.map((x) => x.cost)) * qty;
          cogsMax += Math.max(...list.map((x) => x.cost)) * qty;
        }
      }
    }

    // Finanzas con peor caso (cogsMax → CPA máximo conservador) y mejor caso (cogsMin)
    const finBest = computeSaleFinancials({
      grossRevenueCents: referencePriceCents,
      cogsGrossCents: cogsMin,
      shippingCents: Number(o.estimated_shipping_cents ?? 0),
      paymentFeePct: Number(o.payment_fee_pct ?? 0),
      salesCommissionPct: Number(o.sales_commission_pct ?? 0),
      tax: taxConfig,
    });
    const finConservative = computeSaleFinancials({
      grossRevenueCents: referencePriceCents,
      cogsGrossCents: cogsMax,
      shippingCents: Number(o.estimated_shipping_cents ?? 0),
      paymentFeePct: Number(o.payment_fee_pct ?? 0),
      salesCommissionPct: Number(o.sales_commission_pct ?? 0),
      tax: taxConfig,
    });

    return {
      id: oid,
      code: String(o.code),
      name: String(o.name),
      description: String(o.description ?? ''),
      offer_type: offerType,
      sale_price_cents: Number(o.sale_price_cents ?? 0),
      currency: String(o.currency ?? tenantRow?.currency ?? 'PEN'),
      required_qty: requiredQty,
      free_pack_scope: String(o.free_pack_scope || 'all') as
        | 'all'
        | 'categories'
        | 'products',
      free_pack_categories: freePackCats,
      free_pack_product_ids: freePackProdIds,
      tiers,
      components,
      allow_price_override: Number(o.allow_price_override ?? 0) === 1,
      min_margin_pct: canSeeCosts ? Number(o.min_margin_pct ?? 15) : 0,
      estimated_shipping_cents: canSeeCosts
        ? Number(o.estimated_shipping_cents ?? 0)
        : 0,
      payment_fee_pct: canSeeCosts ? Number(o.payment_fee_pct ?? 0) : 0,
      sales_commission_pct: Number(o.sales_commission_pct ?? 0),
      active: Number(o.active ?? 1) === 1,
      economics_preview: canSeeCosts
        ? {
            reference_price_cents: referencePriceCents,
            net_revenue_cents: finConservative.net_revenue_cents,
            igv_net_min_cents: Math.min(
              finBest.igv_net_payable_cents,
              finConservative.igv_net_payable_cents
            ),
            igv_net_max_cents: Math.max(
              finBest.igv_net_payable_cents,
              finConservative.igv_net_payable_cents
            ),
            cogs_min_cents: cogsMin,
            cogs_max_cents: cogsMax,
            commission_cents: finConservative.commission_cents,
            max_cpa_min_cents: finConservative.max_cpa_cents,
            max_cpa_max_cents: finBest.max_cpa_cents,
            breakeven_roas: finConservative.breakeven_roas,
            margin_pct_min: finConservative.contribution_margin_pct,
            margin_pct_max: finBest.contribution_margin_pct,
          }
        : {
            reference_price_cents: referencePriceCents,
            net_revenue_cents: 0,
            igv_net_min_cents: 0,
            igv_net_max_cents: 0,
            cogs_min_cents: 0,
            cogs_max_cents: 0,
            commission_cents: 0,
            max_cpa_min_cents: 0,
            max_cpa_max_cents: 0,
            breakeven_roas: 0,
            margin_pct_min: 0,
            margin_pct_max: 0,
          },
    };
  });

  return c.json({
    currency: tenantRow?.currency ?? 'PEN',
    tax_config: taxConfig,
    offers,
  });
});

profitabilityRoutes.post('/offers', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const body = await c.req.json().catch(() => null);
  const parsed = createOfferSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: parsed.error.issues[0]?.message || 'Datos de oferta inválidos.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const d = parsed.data;
  if (
    (d.offer_type === 'combo' || d.offer_type === 'fixed_pack' || d.offer_type === 'single') &&
    d.components.length === 0
  ) {
    return c.json(
      { error: 'Selecciona al menos un producto para esta modalidad de oferta.' },
      400
    );
  }
  if (d.offer_type === 'tiered_volume' && d.tiers.length === 0) {
    return c.json(
      { error: 'Define al menos un tramo de cantidad y precio para la escala.' },
      400
    );
  }

  const tenantRow = await c.env.DB.prepare(
    'SELECT currency FROM tenants WHERE id = ?'
  )
    .bind(tenantId)
    .first<{ currency: string }>();

  const offerId = createId('ofr');
  const code = (
    d.code?.trim() ||
    slugify(d.name).replace(/-/g, '_').slice(0, 20) ||
    offerId.slice(-6)
  ).toUpperCase();

  const existingCode = await c.env.DB.prepare(
    'SELECT id FROM sales_offers WHERE tenant_id = ? AND code = ?'
  )
    .bind(tenantId, code)
    .first();
  const finalCode = existingCode ? `${code}_${offerId.slice(-4).toUpperCase()}` : code;

  const effectiveRequiredQty =
    d.offer_type === 'combo'
      ? d.components.reduce((sum, cmp) => sum + cmp.quantity, 0)
      : d.required_qty;

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO sales_offers (
         id, tenant_id, code, name, description, offer_type,
         sale_price_cents, currency, required_qty,
         free_pack_scope, free_pack_categories_json, free_pack_product_ids_json,
         tiers_json, allow_price_override, min_margin_pct,
         estimated_shipping_cents, payment_fee_pct, sales_commission_pct, active
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      offerId,
      tenantId,
      finalCode,
      d.name.trim(),
      d.description.trim(),
      d.offer_type,
      d.sale_price_cents,
      tenantRow?.currency ?? 'PEN',
      effectiveRequiredQty,
      d.free_pack_scope,
      JSON.stringify(d.free_pack_categories),
      JSON.stringify(d.free_pack_product_ids),
      JSON.stringify(d.tiers),
      d.allow_price_override ? 1 : 0,
      d.min_margin_pct,
      d.estimated_shipping_cents,
      d.payment_fee_pct,
      d.sales_commission_pct,
      d.active ? 1 : 0
    ),
    ...d.components.map((cmp, idx) =>
      c.env.DB.prepare(
        `INSERT INTO sales_offer_components (
           id, tenant_id, offer_id, product_id, variant_id, quantity, position
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        createId('soc'),
        tenantId,
        offerId,
        cmp.product_id,
        cmp.variant_id || null,
        cmp.quantity,
        idx
      )
    ),
  ];

  await c.env.DB.batch(stmts);
  return c.json({ id: offerId, code: finalCode }, 201);
});

profitabilityRoutes.patch('/offers/:id', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const offerId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchOfferSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Datos de oferta inválidos.' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT * FROM sales_offers WHERE id = ? AND tenant_id = ?'
  )
    .bind(offerId, tenantId)
    .first<Record<string, unknown>>();
  if (!existing) {
    return c.json({ error: 'Oferta no encontrada.' }, 404);
  }

  const d = parsed.data;
  const nextType = (d.offer_type ?? existing.offer_type) as OfferType;
  const nextRequiredQty =
    d.components !== undefined && nextType === 'combo'
      ? d.components.reduce((sum, cmp) => sum + cmp.quantity, 0)
      : d.required_qty ?? Number(existing.required_qty ?? 1);

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE sales_offers
       SET code = ?, name = ?, description = ?, offer_type = ?,
           sale_price_cents = ?, required_qty = ?,
           free_pack_scope = ?, free_pack_categories_json = ?, free_pack_product_ids_json = ?,
           tiers_json = ?, allow_price_override = ?, min_margin_pct = ?,
           estimated_shipping_cents = ?, payment_fee_pct = ?, sales_commission_pct = ?,
           active = ?, updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    ).bind(
      d.code ? d.code.trim().toUpperCase() : existing.code,
      d.name?.trim() ?? existing.name,
      d.description !== undefined ? d.description.trim() : existing.description,
      nextType,
      d.sale_price_cents ?? existing.sale_price_cents,
      nextRequiredQty,
      d.free_pack_scope ?? existing.free_pack_scope,
      d.free_pack_categories !== undefined
        ? JSON.stringify(d.free_pack_categories)
        : existing.free_pack_categories_json,
      d.free_pack_product_ids !== undefined
        ? JSON.stringify(d.free_pack_product_ids)
        : existing.free_pack_product_ids_json,
      d.tiers !== undefined ? JSON.stringify(d.tiers) : existing.tiers_json,
      d.allow_price_override !== undefined
        ? d.allow_price_override
          ? 1
          : 0
        : existing.allow_price_override,
      d.min_margin_pct ?? existing.min_margin_pct,
      d.estimated_shipping_cents ?? existing.estimated_shipping_cents,
      d.payment_fee_pct ?? existing.payment_fee_pct,
      d.sales_commission_pct ?? existing.sales_commission_pct,
      d.active !== undefined ? (d.active ? 1 : 0) : existing.active,
      offerId,
      tenantId
    ),
  ];

  if (d.components !== undefined) {
    stmts.push(
      c.env.DB.prepare(
        'DELETE FROM sales_offer_components WHERE offer_id = ? AND tenant_id = ?'
      ).bind(offerId, tenantId),
      ...d.components.map((cmp, idx) =>
        c.env.DB.prepare(
          `INSERT INTO sales_offer_components (
             id, tenant_id, offer_id, product_id, variant_id, quantity, position
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          createId('soc'),
          tenantId,
          offerId,
          cmp.product_id,
          cmp.variant_id || null,
          cmp.quantity,
          idx
        )
      )
    );
  }

  await c.env.DB.batch(stmts);
  return c.json({ ok: true, id: offerId });
});

profitabilityRoutes.delete('/offers/:id', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const offerId = c.req.param('id');
  const res = await c.env.DB.prepare(
    'DELETE FROM sales_offers WHERE id = ? AND tenant_id = ?'
  )
    .bind(offerId, tenantId)
    .run();
  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: 'Oferta no encontrada.' }, 404);
  }
  return c.json({ ok: true, id: offerId });
});

// ============================================================================
// 4. PANTALLA 3: RENTABILIDAD POR OFERTA + CRUCE ANUNCIO (ctwa_ad_id) -> OFERTA
// ============================================================================

profitabilityRoutes.get('/overview', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const range = c.req.query('range') || '30d';
  const fromParam = c.req.query('from');
  const toParam = c.req.query('to');
  const win = buildDateWindow(range, fromParam, toParam);

  const activeExtensions = c.get('tenantActiveExtensions') ?? [];
  const enabledModules = c.get('tenantEnabledModules') ?? [];
  const growthActive =
    activeExtensions.includes('ext_entongrowth') ||
    enabledModules.includes('growth');

  const dateFilterSales =
    win.from && win.to ? `AND dos.sold_at >= ? AND dos.sold_at <= ?` : '';
  const salesBinds: unknown[] =
    win.from && win.to ? [tenantId, win.from, win.to] : [tenantId];

  const dateFilterLeads =
    win.from && win.to ? `AND created_at >= ? AND created_at <= ?` : '';
  const leadsBinds: unknown[] =
    win.from && win.to ? [tenantId, win.from, win.to] : [tenantId];
  const expenseMonth = win.to
    ? win.to.slice(0, 7)
    : new Date().toISOString().slice(0, 7);

  const [
    tenantRow,
    taxConfig,
    salesRes,
    saleVariantsRes,
    growthReqRow,
    metaCfgRow,
    creativesRes,
    ctwaLeadsRes,
    totalLeadsRow,
    activeOffersCountRow,
    productsCountRow,
    allFulfillmentRes,
    fixedExpRow,
  ] = await Promise.all([
    c.env.DB.prepare('SELECT currency, name FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ currency: string; name: string }>(),
    loadTenantTaxConfig(c.env.DB, tenantId),
    c.env.DB.prepare(
      `SELECT dos.*,
              d.title AS deal_title,
              d.status AS deal_status,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
              COALESCE(dos.ctwa_ad_id_snapshot, ct.ctwa_ad_id) AS effective_ctwa_ad_id,
              ct.ctwa_headline
       FROM deal_offer_sales dos
       JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
       LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
       WHERE dos.tenant_id = ?
         AND d.deleted_at IS NULL
         AND d.status = 'won'
         AND dos.fulfillment_status = 'delivered'
         ${dateFilterSales}
       ORDER BY dos.sold_at DESC`
    )
      .bind(...salesBinds)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT dosv.*
       FROM deal_offer_sale_variants dosv
       JOIN deal_offer_sales dos ON dos.id = dosv.deal_offer_sale_id AND dos.tenant_id = dosv.tenant_id
       JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
       WHERE dosv.tenant_id = ?
         AND d.deleted_at IS NULL
         AND d.status = 'won'
         AND dos.fulfillment_status = 'delivered'
         ${dateFilterSales}`
    )
      .bind(...salesBinds)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT id, status, quoted_setup_cents, quoted_monthly_cents, currency, agency_notes, created_at, updated_at
       FROM extension_requests
       WHERE tenant_id = ? AND item_id = 'ext_entongrowth'
       ORDER BY created_at DESC LIMIT 1`
    )
      .bind(tenantId)
      .first<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT ad_account_id, ads_sync_enabled, ads_currency, ads_fx_rate_to_tenant,
              last_ads_sync_preset, last_ads_sync_at, last_ads_sync_status
       FROM growth_meta_integrations WHERE tenant_id = ?`
    )
      .bind(tenantId)
      .first<{
        ad_account_id: string | null;
        ads_sync_enabled: number;
        ads_currency: string | null;
        ads_fx_rate_to_tenant: number | null;
        last_ads_sync_preset: string | null;
        last_ads_sync_at: string | null;
        last_ads_sync_status: string | null;
      }>(),
    growthActive
      ? c.env.DB.prepare(
          `SELECT id, external_ad_id, ad_name, campaign_name, channel, spend, impressions, clicks, purchases, attributed_revenue
           FROM growth_ad_creatives
           WHERE tenant_id = ?`
        )
          .bind(tenantId)
          .all<{
            id: string;
            external_ad_id: string | null;
            ad_name: string;
            campaign_name: string;
            channel: string;
            spend: number;
            impressions: number;
            clicks: number;
            purchases: number;
            attributed_revenue: number;
          }>()
      : Promise.resolve({ results: [] }),
    c.env.DB.prepare(
      `SELECT ctwa_ad_id, COUNT(*) AS leads_count
       FROM contacts
       WHERE tenant_id = ? AND deleted_at IS NULL AND ctwa_ad_id IS NOT NULL ${dateFilterLeads}
       GROUP BY ctwa_ad_id`
    )
      .bind(...leadsBinds)
      .all<{ ctwa_ad_id: string; leads_count: number }>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM contacts
       WHERE tenant_id = ? AND deleted_at IS NULL ${dateFilterLeads}`
    )
      .bind(...leadsBinds)
      .first<{ cnt: number }>(),
    c.env.DB.prepare(
      'SELECT COUNT(*) AS cnt FROM sales_offers WHERE tenant_id = ? AND active = 1'
    )
      .bind(tenantId)
      .first<{ cnt: number }>(),
    c.env.DB.prepare(
      'SELECT COUNT(*) AS cnt FROM products WHERE tenant_id = ? AND active = 1'
    )
      .bind(tenantId)
      .first<{ cnt: number }>(),
    c.env.DB.prepare(
      `SELECT dos.id, dos.deal_id, dos.offer_id, dos.offer_code_snapshot,
              dos.fulfillment_status, dos.gross_revenue_cents,
              dos.return_shipping_loss_cents,
              COALESCE(dos.ctwa_ad_id_snapshot, ct.ctwa_ad_id) AS effective_ctwa_ad_id
       FROM deal_offer_sales dos
       JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
       LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
       WHERE dos.tenant_id = ?
         AND d.deleted_at IS NULL
         AND d.status = 'won'
         AND dos.fulfillment_status != 'cancelled'
         ${dateFilterSales}`
    )
      .bind(...salesBinds)
      .all<{
        id: string;
        deal_id: string;
        offer_id: string | null;
        offer_code_snapshot: string;
        fulfillment_status: 'pending' | 'shipped' | 'delivered' | 'returned';
        gross_revenue_cents: number;
        return_shipping_loss_cents: number;
        effective_ctwa_ad_id: string | null;
      }>(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(amount_cents), 0) AS total_cents, COUNT(*) AS cnt
       FROM business_fixed_expenses
       WHERE tenant_id = ? AND period_month = ?`
    )
      .bind(tenantId, expenseMonth)
      .first<{ total_cents: number; cnt: number }>(),
  ]);

  // Métricas de Entregas / Devoluciones globales, por oferta y por anuncio ctwa_ad_id
  let pendingCount = 0;
  let shippedCount = 0;
  let deliveredCount = 0;
  let returnedCount = 0;
  let inTransitRevenueCents = 0;
  let totalReturnShippingLossCents = 0;

  const fulfillmentByOffer = new Map<
    string,
    {
      delivered: number;
      returned: number;
      in_transit: number;
      return_loss_cents: number;
    }
  >();
  const fulfillmentByAd = new Map<
    string,
    {
      delivered_deals: Set<string>;
      returned_deals: Set<string>;
      in_transit_deals: Set<string>;
      return_loss_cents: number;
    }
  >();

  for (const r of allFulfillmentRes.results) {
    const oKey = String(r.offer_id || r.offer_code_snapshot);
    const oStat = fulfillmentByOffer.get(oKey) ?? {
      delivered: 0,
      returned: 0,
      in_transit: 0,
      return_loss_cents: 0,
    };

    const adId = r.effective_ctwa_ad_id?.trim() || null;
    const adStat = adId
      ? (fulfillmentByAd.get(adId) ?? {
          delivered_deals: new Set<string>(),
          returned_deals: new Set<string>(),
          in_transit_deals: new Set<string>(),
          return_loss_cents: 0,
        })
      : null;

    if (r.fulfillment_status === 'pending') {
      pendingCount++;
      inTransitRevenueCents += Number(r.gross_revenue_cents ?? 0);
      oStat.in_transit++;
      adStat?.in_transit_deals.add(r.deal_id);
    } else if (r.fulfillment_status === 'shipped') {
      shippedCount++;
      inTransitRevenueCents += Number(r.gross_revenue_cents ?? 0);
      oStat.in_transit++;
      adStat?.in_transit_deals.add(r.deal_id);
    } else if (r.fulfillment_status === 'delivered') {
      deliveredCount++;
      oStat.delivered++;
      adStat?.delivered_deals.add(r.deal_id);
    } else if (r.fulfillment_status === 'returned') {
      returnedCount++;
      const loss = Number(r.return_shipping_loss_cents ?? 0);
      totalReturnShippingLossCents += loss;
      oStat.returned++;
      oStat.return_loss_cents += loss;
      if (adStat) {
        adStat.returned_deals.add(r.deal_id);
        adStat.return_loss_cents += loss;
      }
    }

    fulfillmentByOffer.set(oKey, oStat);
    if (adId && adStat) fulfillmentByAd.set(adId, adStat);
  }

  const resolvedFulfillmentCount = deliveredCount + returnedCount;
  const globalDeliveryRatePct =
    resolvedFulfillmentCount > 0
      ? Math.round((deliveredCount / resolvedFulfillmentCount) * 1000) / 10
      : null;

  const growthState: 'active' | 'quoted' | 'requested' | 'inactive' = growthActive
    ? 'active'
    : growthReqRow?.status === 'quoted'
      ? 'quoted'
      : growthReqRow?.status === 'pending' || growthReqRow?.status === 'in_review'
        ? 'requested'
        : 'inactive';

  // Indexar variantes por venta
  const variantsBySaleId = new Map<string, Array<Record<string, unknown>>>();
  for (const v of saleVariantsRes.results) {
    const sid = String(v.deal_offer_sale_id);
    const arr = variantsBySaleId.get(sid) ?? [];
    arr.push(v);
    variantsBySaleId.set(sid, arr);
  }

  // ============================================================================
  // ATRIBUCIÓN: EL COSTO DE MARKETING SIGUE AL LEAD (ctwa_ad_id -> OFERTA REAL)
  // ============================================================================
  const leadsByAd = new Map<string, number>();
  for (const r of ctwaLeadsRes.results) {
    leadsByAd.set(r.ctwa_ad_id, Number(r.leads_count ?? 0));
  }

  // Agrupar ventas por deal_id para nunca duplicar el CPA cuando un negocio tiene múltiples líneas de oferta
  const salesByDeal = new Map<string, Array<Record<string, unknown>>>();
  const dealAdMap = new Map<string, string | null>();
  for (const s of salesRes.results) {
    const dealId = String(s.deal_id);
    const list = salesByDeal.get(dealId) ?? [];
    list.push(s);
    salesByDeal.set(dealId, list);
    const adId = s.effective_ctwa_ad_id
      ? String(s.effective_ctwa_ad_id).trim()
      : null;
    if (!dealAdMap.has(dealId) || adId) {
      dealAdMap.set(dealId, adId);
    }
  }

  // Agrupar deals cerrados por anuncio ctwa_ad_id
  const dealsByAd = new Map<string, string[]>();
  for (const [dealId, adId] of dealAdMap.entries()) {
    if (!adId) continue;
    const list = dealsByAd.get(adId) ?? [];
    list.push(dealId);
    dealsByAd.set(adId, list);
  }

  // Mapa de anuncios conocidos desde Meta Ads (growth_ad_creatives) + anuncios CTWA que trajeron ventas
  const creativeByAdId = new Map<
    string,
    {
      ad_id: string;
      ad_name: string;
      campaign_name: string;
      channel: string;
      spend_cents: number;
    }
  >();

  let totalMetaSpendCents = 0;
  let generalNonCtwaSpendCents = 0;

  // Conversión FX de moneda de Meta Ads -> moneda de la empresa + prorrateo cuando el rango filtrado es menor al preset sincronizado
  const tenantCurrency = (tenantRow?.currency || 'PEN').toUpperCase();
  const adsCurrency = (metaCfgRow?.ads_currency || tenantCurrency).toUpperCase();
  const configuredFx = Number(metaCfgRow?.ads_fx_rate_to_tenant ?? 1);
  let effectiveFxRate = 1;
  if (adsCurrency !== tenantCurrency) {
    if (configuredFx > 0 && configuredFx !== 1) {
      effectiveFxRate = configuredFx;
    } else if (adsCurrency === 'USD' && tenantCurrency === 'PEN') {
      effectiveFxRate = 3.75;
    } else if (adsCurrency === 'PEN' && tenantCurrency === 'USD') {
      effectiveFxRate = 1 / 3.75;
    }
  }

  const syncPreset = metaCfgRow?.last_ads_sync_preset || 'last_30d';
  const nowDayOfMonth = Math.max(1, new Date().getUTCDate());
  const syncedDays =
    syncPreset === 'last_7d'
      ? 7
      : syncPreset === 'this_month'
        ? nowDayOfMonth
        : 30;
  const windowDays =
    win.range === 'today'
      ? 1
      : win.range === '7d'
        ? 7
        : win.range === 'this_month'
          ? nowDayOfMonth
          : syncedDays;
  const spendRangeFactor =
    win.range === 'all' || win.range === '30d' || windowDays >= syncedDays
      ? 1
      : Math.max(1 / 30, windowDays / Math.max(1, syncedDays));

  for (const cr of creativesRes.results) {
    const rawSpendCents = Math.round(
      Number(cr.spend ?? 0) * effectiveFxRate * spendRangeFactor * 100
    );
    const spendCents = Math.max(0, rawSpendCents);
    totalMetaSpendCents += spendCents;
    const adId = cr.external_ad_id?.trim() || null;
    if (adId) {
      const prev = creativeByAdId.get(adId);
      creativeByAdId.set(adId, {
        ad_id: adId,
        ad_name: cr.ad_name,
        campaign_name: cr.campaign_name,
        channel: cr.channel,
        spend_cents: (prev?.spend_cents ?? 0) + spendCents,
      });
    } else {
      generalNonCtwaSpendCents += spendCents;
    }
  }

  // Incluir anuncios CTWA presentes en leads/ventas aunque aún no se hayan sincronizado en growth_ad_creatives
  for (const adId of new Set([...dealsByAd.keys(), ...leadsByAd.keys()])) {
    if (!creativeByAdId.has(adId)) {
      creativeByAdId.set(adId, {
        ad_id: adId,
        ad_name: `Anuncio ${adId}`,
        campaign_name: 'Click-to-WhatsApp',
        channel: 'META',
        spend_cents: 0,
      });
    }
  }

  // Calcular gasto atribuido a cada deal_offer_sale
  const spendAttributedBySaleId = new Map<string, number>();
  let attributedMarketingSpendCents = 0;
  let unattributedAdSpendCents = generalNonCtwaSpendCents;

  if (growthActive) {
    for (const [adId, adInfo] of creativeByAdId.entries()) {
      const wonDealIds = dealsByAd.get(adId) ?? [];
      if (wonDealIds.length === 0) {
        unattributedAdSpendCents += adInfo.spend_cents;
        continue;
      }
      const perDealSpend = adInfo.spend_cents / wonDealIds.length;
      attributedMarketingSpendCents += adInfo.spend_cents;

      for (const dealId of wonDealIds) {
        const dealLines = salesByDeal.get(dealId) ?? [];
        const dealGrossTotal = dealLines.reduce(
          (sum, l) => sum + Number(l.gross_revenue_cents ?? 0),
          0
        );
        for (const line of dealLines) {
          const share =
            dealGrossTotal > 0
              ? Number(line.gross_revenue_cents ?? 0) / dealGrossTotal
              : 1 / dealLines.length;
          spendAttributedBySaleId.set(
            String(line.id),
            Math.round(perDealSpend * share)
          );
        }
      }
    }
  } else if (taxConfig.manual_ad_spend_cents > 0) {
    // Sin EntonGrowth pero con gasto manual ingresado: prorrateo sobre deals entregados
    const totalDeals = salesByDeal.size;
    if (totalDeals > 0) {
      attributedMarketingSpendCents = taxConfig.manual_ad_spend_cents;
      const perDeal = taxConfig.manual_ad_spend_cents / totalDeals;
      for (const [, dealLines] of salesByDeal.entries()) {
        const dealGross = dealLines.reduce(
          (sum, l) => sum + Number(l.gross_revenue_cents ?? 0),
          0
        );
        for (const line of dealLines) {
          const share =
            dealGross > 0
              ? Number(line.gross_revenue_cents ?? 0) / dealGross
              : 1 / dealLines.length;
          spendAttributedBySaleId.set(String(line.id), Math.round(perDeal * share));
        }
      }
    } else {
      unattributedAdSpendCents = taxConfig.manual_ad_spend_cents;
    }
  }

  const totalMarketingSpendCents = growthActive
    ? totalMetaSpendCents
    : taxConfig.manual_ad_spend_cents;

  // ============================================================================
  // AGREGACIÓN 1: RENTABILIDAD POR OFERTA + VARIANTES ELEGIDAS + ANUNCIOS ORIGEN
  // ============================================================================
  interface OfferAgg {
    key: string;
    offer_id: string | null;
    offer_code: string;
    offer_name: string;
    offer_type: string;
    deal_ids: Set<string>;
    packs_sold: number;
    units_sold: number;
    gross_revenue_cents: number;
    net_revenue_cents: number;
    igv_sales_cents: number;
    igv_credit_cents: number;
    igv_net_payable_cents: number;
    cogs_gross_cents: number;
    cogs_net_cents: number;
    shipping_cents: number;
    commission_cents: number;
    contribution_margin_cents: number;
    attributed_marketing_spend_cents: number;
    variantsMap: Map<
      string,
      {
        sku: string;
        product_name: string;
        variant_label: string;
        units_sold: number;
        total_cost_cents: number;
      }
    >;
    adsMap: Map<
      string,
      {
        ad_id: string;
        ad_name: string;
        deals: Set<string>;
        attributed_spend_cents: number;
      }
    >;
  }

  const offerAggMap = new Map<string, OfferAgg>();

  let sumGrossRev = 0;
  let sumNetRev = 0;
  let sumIgvSales = 0;
  let sumIgvCredit = 0;
  let sumIgvNet = 0;
  let sumCogsGross = 0;
  let sumCogsNet = 0;
  let sumShipping = 0;
  let sumCommission = 0;
  let sumContribution = 0;
  let sumPacks = 0;
  let sumUnits = 0;

  for (const s of salesRes.results) {
    const saleId = String(s.id);
    const dealId = String(s.deal_id);
    const key = String(s.offer_id || s.offer_code_snapshot);
    const attrSpend = spendAttributedBySaleId.get(saleId) ?? 0;

    const gross = Number(s.gross_revenue_cents ?? 0);
    const net = Number(s.net_revenue_cents ?? 0);
    const igvSales = Number(s.igv_sales_cents ?? 0);
    const igvCredit = Number(s.igv_credit_cents ?? 0);
    const igvNet = Number(s.igv_net_payable_cents ?? 0);
    const cogsGross = Number(s.cogs_gross_cents ?? 0);
    const cogsNet = Number(s.cogs_net_cents ?? 0);
    const shipping = Number(s.shipping_cents ?? 0);
    const commission = Number(s.commission_cents ?? 0);
    const contrib = Number(s.contribution_margin_cents ?? 0);
    const packs = Number(s.quantity_packs ?? 1);
    const units = Number(s.total_units ?? 1);

    sumGrossRev += gross;
    sumNetRev += net;
    sumIgvSales += igvSales;
    sumIgvCredit += igvCredit;
    sumIgvNet += igvNet;
    sumCogsGross += cogsGross;
    sumCogsNet += cogsNet;
    sumShipping += shipping;
    sumCommission += commission;
    sumContribution += contrib;
    sumPacks += packs;
    sumUnits += units;

    const agg = offerAggMap.get(key) ?? {
      key,
      offer_id: s.offer_id ? String(s.offer_id) : null,
      offer_code: String(s.offer_code_snapshot),
      offer_name: String(s.offer_name_snapshot),
      offer_type: String(s.offer_type_snapshot),
      deal_ids: new Set<string>(),
      packs_sold: 0,
      units_sold: 0,
      gross_revenue_cents: 0,
      net_revenue_cents: 0,
      igv_sales_cents: 0,
      igv_credit_cents: 0,
      igv_net_payable_cents: 0,
      cogs_gross_cents: 0,
      cogs_net_cents: 0,
      shipping_cents: 0,
      commission_cents: 0,
      contribution_margin_cents: 0,
      attributed_marketing_spend_cents: 0,
      variantsMap: new Map(),
      adsMap: new Map(),
    };

    agg.deal_ids.add(dealId);
    agg.packs_sold += packs;
    agg.units_sold += units;
    agg.gross_revenue_cents += gross;
    agg.net_revenue_cents += net;
    agg.igv_sales_cents += igvSales;
    agg.igv_credit_cents += igvCredit;
    agg.igv_net_payable_cents += igvNet;
    agg.cogs_gross_cents += cogsGross;
    agg.cogs_net_cents += cogsNet;
    agg.shipping_cents += shipping;
    agg.commission_cents += commission;
    agg.contribution_margin_cents += contrib;
    agg.attributed_marketing_spend_cents += attrSpend;

    const lineVars = variantsBySaleId.get(saleId) ?? [];
    for (const v of lineVars) {
      const vSku = String(v.sku_snapshot);
      const prevV = agg.variantsMap.get(vSku) ?? {
        sku: vSku,
        product_name: String(v.product_name_snapshot),
        variant_label: String(v.variant_label_snapshot),
        units_sold: 0,
        total_cost_cents: 0,
      };
      prevV.units_sold += Number(v.quantity ?? 1);
      prevV.total_cost_cents += Number(v.line_cost_cents_snapshot ?? 0);
      agg.variantsMap.set(vSku, prevV);
    }

    const adId = s.effective_ctwa_ad_id
      ? String(s.effective_ctwa_ad_id).trim()
      : null;
    if (adId) {
      const cr = creativeByAdId.get(adId);
      const prevAd = agg.adsMap.get(adId) ?? {
        ad_id: adId,
        ad_name: cr?.ad_name ?? `Anuncio ${adId}`,
        deals: new Set<string>(),
        attributed_spend_cents: 0,
      };
      prevAd.deals.add(dealId);
      prevAd.attributed_spend_cents += attrSpend;
      agg.adsMap.set(adId, prevAd);
    }

    offerAggMap.set(key, agg);
  }

  const byOffer = Array.from(offerAggMap.values())
    .map((agg) => {
      const dealsCount = agg.deal_ids.size;
      const oFulfill = fulfillmentByOffer.get(agg.key);
      const returnLossCents = oFulfill?.return_loss_cents ?? 0;
      const resolvedOfferCnt =
        (oFulfill?.delivered ?? 0) + (oFulfill?.returned ?? 0);
      const offerDeliveryRatePct =
        resolvedOfferCnt > 0
          ? Math.round(((oFulfill?.delivered ?? 0) / resolvedOfferCnt) * 1000) /
            10
          : null;

      const netProfitCents =
        agg.contribution_margin_cents -
        agg.attributed_marketing_spend_cents -
        returnLossCents;
      const netMarginPct =
        agg.net_revenue_cents > 0
          ? Math.round((netProfitCents / agg.net_revenue_cents) * 1000) / 10
          : 0;
      const maxCpaCents =
        dealsCount > 0
          ? Math.max(0, Math.round(agg.contribution_margin_cents / dealsCount))
          : 0;
      const realCpaCents =
        dealsCount > 0
          ? Math.round(agg.attributed_marketing_spend_cents / dealsCount)
          : 0;
      const avgSalePriceCents =
        agg.packs_sold > 0
          ? Math.round(agg.gross_revenue_cents / agg.packs_sold)
          : 0;
      const avgUnitCogsCents =
        agg.units_sold > 0 ? Math.round(agg.cogs_gross_cents / agg.units_sold) : 0;

      const status: 'star' | 'profitable' | 'tight' | 'loss' =
        netProfitCents < 0
          ? 'loss'
          : netMarginPct >= 30
            ? 'star'
            : netMarginPct >= 18
              ? 'profitable'
              : 'tight';

      return {
        offer_id: agg.offer_id,
        offer_code: agg.offer_code,
        offer_name: agg.offer_name,
        offer_type: agg.offer_type,
        deals_count: dealsCount,
        packs_sold: agg.packs_sold,
        units_sold: agg.units_sold,
        avg_sale_price_cents: avgSalePriceCents,
        gross_revenue_cents: agg.gross_revenue_cents,
        net_revenue_cents: agg.net_revenue_cents,
        igv_sales_cents: agg.igv_sales_cents,
        igv_credit_cents: agg.igv_credit_cents,
        igv_net_payable_cents: agg.igv_net_payable_cents,
        cogs_gross_cents: agg.cogs_gross_cents,
        cogs_net_cents: agg.cogs_net_cents,
        avg_unit_cogs_cents: avgUnitCogsCents,
        shipping_cents: agg.shipping_cents,
        commission_cents: agg.commission_cents,
        contribution_margin_cents: agg.contribution_margin_cents,
        max_cpa_cents: maxCpaCents,
        attributed_marketing_spend_cents: agg.attributed_marketing_spend_cents,
        real_cpa_cents: realCpaCents,
        return_shipping_loss_cents: returnLossCents,
        returned_count: oFulfill?.returned ?? 0,
        in_transit_count: oFulfill?.in_transit ?? 0,
        delivery_rate_pct: offerDeliveryRatePct,
        net_profit_cents: netProfitCents,
        net_margin_pct: netMarginPct,
        status,
        top_variants: Array.from(agg.variantsMap.values()).sort(
          (a, b) => b.units_sold - a.units_sold
        ),
        source_ads: Array.from(agg.adsMap.values())
          .map((a) => ({
            ad_id: a.ad_id,
            ad_name: a.ad_name,
            deals_count: a.deals.size,
            attributed_spend_cents: a.attributed_spend_cents,
          }))
          .sort((a, b) => b.deals_count - a.deals_count),
      };
    })
    .sort((a, b) => b.net_profit_cents - a.net_profit_cents);

  // ============================================================================
  // AGREGACIÓN 2: TABLA ANUNCIO (ctwa_ad_id) -> OFERTAS VENDIDAS DE VERDAD
  // ============================================================================
  const adToOffers = Array.from(creativeByAdId.values())
    .map((ad) => {
      const wonDealIds = dealsByAd.get(ad.ad_id) ?? [];
      const leadsCount = leadsByAd.get(ad.ad_id) ?? 0;
      const cplCents =
        leadsCount > 0 ? Math.round(ad.spend_cents / leadsCount) : 0;
      const cpaCents =
        wonDealIds.length > 0 ? Math.round(ad.spend_cents / wonDealIds.length) : 0;
      const convPct =
        leadsCount > 0
          ? Math.round((wonDealIds.length / leadsCount) * 1000) / 10
          : 0;

      const offerBreakdownMap = new Map<
        string,
        {
          offer_id: string | null;
          offer_code: string;
          offer_name: string;
          deal_ids: Set<string>;
          packs_sold: number;
          gross_revenue_cents: number;
          contribution_margin_cents: number;
          attributed_spend_cents: number;
        }
      >();

      let adGrossRev = 0;
      let adContribution = 0;

      for (const dealId of wonDealIds) {
        const lines = salesByDeal.get(dealId) ?? [];
        for (const l of lines) {
          const oKey = String(l.offer_id || l.offer_code_snapshot);
          const lGross = Number(l.gross_revenue_cents ?? 0);
          const lContrib = Number(l.contribution_margin_cents ?? 0);
          const lSpend = spendAttributedBySaleId.get(String(l.id)) ?? 0;

          adGrossRev += lGross;
          adContribution += lContrib;

          const item = offerBreakdownMap.get(oKey) ?? {
            offer_id: l.offer_id ? String(l.offer_id) : null,
            offer_code: String(l.offer_code_snapshot),
            offer_name: String(l.offer_name_snapshot),
            deal_ids: new Set<string>(),
            packs_sold: 0,
            gross_revenue_cents: 0,
            contribution_margin_cents: 0,
            attributed_spend_cents: 0,
          };
          item.deal_ids.add(dealId);
          item.packs_sold += Number(l.quantity_packs ?? 1);
          item.gross_revenue_cents += lGross;
          item.contribution_margin_cents += lContrib;
          item.attributed_spend_cents += lSpend;
          offerBreakdownMap.set(oKey, item);
        }
      }

      const adFulfill = fulfillmentByAd.get(ad.ad_id);
      const adDeliveredCount = adFulfill?.delivered_deals.size ?? wonDealIds.length;
      const adReturnedCount = adFulfill?.returned_deals.size ?? 0;
      const adInTransitCount = adFulfill?.in_transit_deals.size ?? 0;
      const adResolvedCount = adDeliveredCount + adReturnedCount;
      const adDeliveryRatePct =
        adResolvedCount > 0
          ? Math.round((adDeliveredCount / adResolvedCount) * 1000) / 10
          : null;
      const adReturnLoss = adFulfill?.return_loss_cents ?? 0;
      const adNetProfit = adContribution - ad.spend_cents - adReturnLoss;
      const roas =
        ad.spend_cents > 0
          ? Math.round((adGrossRev / ad.spend_cents) * 100) / 100
          : 0;
      const poas =
        ad.spend_cents > 0
          ? Math.round((adNetProfit / ad.spend_cents) * 100) / 100
          : 0;

      return {
        ad_id: ad.ad_id,
        ad_name: ad.ad_name,
        campaign_name: ad.campaign_name,
        channel: ad.channel,
        spend_cents: ad.spend_cents,
        leads_count: leadsCount,
        cpl_cents: cplCents,
        won_deals_count: wonDealIds.length,
        returned_deals_count: adReturnedCount,
        in_transit_deals_count: adInTransitCount,
        delivery_rate_pct: adDeliveryRatePct,
        return_shipping_loss_cents: adReturnLoss,
        cpa_cents: cpaCents,
        conversion_rate_pct: convPct,
        gross_revenue_cents: adGrossRev,
        contribution_margin_cents: adContribution,
        net_profit_cents: adNetProfit,
        roas,
        poas,
        offers_sold: Array.from(offerBreakdownMap.values())
          .map((o) => ({
            offer_id: o.offer_id,
            offer_code: o.offer_code,
            offer_name: o.offer_name,
            deals_count: o.deal_ids.size,
            packs_sold: o.packs_sold,
            gross_revenue_cents: o.gross_revenue_cents,
            contribution_margin_cents: o.contribution_margin_cents,
            attributed_spend_cents: o.attributed_spend_cents,
            net_profit_cents: o.contribution_margin_cents - o.attributed_spend_cents,
          }))
          .sort((a, b) => b.deals_count - a.deals_count),
      };
    })
    .filter(
      (a) =>
        a.spend_cents > 0 ||
        a.won_deals_count > 0 ||
        a.returned_deals_count > 0 ||
        a.in_transit_deals_count > 0 ||
        a.leads_count > 0
    )
    .sort((a, b) => b.spend_cents - a.spend_cents || b.won_deals_count - a.won_deals_count);

  const totalDealsWon = salesByDeal.size;
  const totalLeads = Number(totalLeadsRow?.cnt ?? 0);
  const netProfitGlobalCents =
    sumContribution - totalMarketingSpendCents - totalReturnShippingLossCents;
  const netMarginGlobalPct =
    sumNetRev > 0
      ? Math.round((netProfitGlobalCents / sumNetRev) * 1000) / 10
      : 0;

  const totalFixedExpensesCents = Number(fixedExpRow?.total_cents ?? 0);
  const companyNetProfitCents = netProfitGlobalCents - totalFixedExpensesCents;
  const unitOperatingProfitCents =
    totalDealsWon > 0 ? Math.round(netProfitGlobalCents / totalDealsWon) : 0;
  const avgContributionPerOrderCents =
    totalDealsWon > 0 ? Math.round(sumContribution / totalDealsWon) : 0;
  const breakevenOrdersNeeded =
    totalFixedExpensesCents > 0 && unitOperatingProfitCents > 0
      ? Math.ceil(totalFixedExpensesCents / unitOperatingProfitCents)
      : null;
  const ordersRemainingForBreakeven =
    breakevenOrdersNeeded != null
      ? Math.max(0, breakevenOrdersNeeded - totalDealsWon)
      : null;
  const breakevenProgressPct =
    totalFixedExpensesCents > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round((netProfitGlobalCents / totalFixedExpensesCents) * 1000) / 10
          )
        )
      : null;

  const recentSales = salesRes.results.slice(0, 20).map((s) => {
    const sid = String(s.id);
    const adId = s.effective_ctwa_ad_id
      ? String(s.effective_ctwa_ad_id).trim()
      : null;
    const adInfo = adId ? creativeByAdId.get(adId) : null;
    return {
      id: sid,
      deal_id: String(s.deal_id),
      deal_title: String(s.deal_title ?? ''),
      contact_name: String(s.contact_name ?? '').trim() || null,
      offer_code: String(s.offer_code_snapshot),
      offer_name: String(s.offer_name_snapshot),
      offer_type: String(s.offer_type_snapshot),
      quantity_packs: Number(s.quantity_packs ?? 1),
      total_units: Number(s.total_units ?? 1),
      gross_revenue_cents: Number(s.gross_revenue_cents ?? 0),
      net_revenue_cents: Number(s.net_revenue_cents ?? 0),
      igv_net_payable_cents: Number(s.igv_net_payable_cents ?? 0),
      cogs_gross_cents: Number(s.cogs_gross_cents ?? 0),
      contribution_margin_cents: Number(s.contribution_margin_cents ?? 0),
      attributed_marketing_spend_cents: spendAttributedBySaleId.get(sid) ?? 0,
      tax_regime: String(s.tax_regime_snapshot),
      ctwa_ad_id: adId,
      ctwa_ad_name: adInfo?.ad_name ?? null,
      sold_at: String(s.sold_at),
      variants: (variantsBySaleId.get(sid) ?? []).map((v) => ({
        sku: String(v.sku_snapshot),
        product_name: String(v.product_name_snapshot),
        variant_label: String(v.variant_label_snapshot),
        quantity: Number(v.quantity ?? 1),
        unit_cost_cents: Number(v.unit_cost_cents_snapshot ?? 0),
      })),
    };
  });

  return c.json({
    currency: tenantRow?.currency ?? 'PEN',
    tenant_name: tenantRow?.name ?? '',
    period: win,
    tax_config: taxConfig,
    catalog_counts: {
      products_count: Number(productsCountRow?.cnt ?? 0),
      active_offers_count: Number(activeOffersCountRow?.cnt ?? 0),
    },
    growth_integration: {
      state: growthState,
      active: growthActive,
      latest_request: growthReqRow ?? null,
      meta_ads_connected: Boolean(
        metaCfgRow?.ad_account_id && Number(metaCfgRow?.ads_sync_enabled ?? 0) === 1
      ),
      last_ads_sync_at: metaCfgRow?.last_ads_sync_at ?? null,
    },
    summary: {
      deals_won_count: totalDealsWon,
      offers_sold_count: sumPacks,
      units_sold_count: sumUnits,
      gross_revenue_cents: sumGrossRev,
      net_revenue_cents: sumNetRev,
      igv_sales_cents: sumIgvSales,
      igv_credit_cents: sumIgvCredit,
      igv_net_payable_cents: sumIgvNet,
      cogs_gross_cents: sumCogsGross,
      cogs_net_cents: sumCogsNet,
      shipping_cents: sumShipping,
      return_shipping_loss_cents: totalReturnShippingLossCents,
      commission_cents: sumCommission,
      contribution_margin_cents: sumContribution,
      marketing_spend_cents: totalMarketingSpendCents,
      attributed_marketing_spend_cents: attributedMarketingSpendCents,
      unattributed_ad_spend_cents: unattributedAdSpendCents,
      leads_count: totalLeads,
      cpl_cents:
        totalLeads > 0 ? Math.round(totalMarketingSpendCents / totalLeads) : 0,
      real_cpa_cents:
        totalDealsWon > 0
          ? Math.round(totalMarketingSpendCents / totalDealsWon)
          : 0,
      avg_max_cpa_cents:
        totalDealsWon > 0
          ? Math.max(0, Math.round(sumContribution / totalDealsWon))
          : 0,
      net_profit_cents: netProfitGlobalCents,
      net_margin_pct: netMarginGlobalPct,
      roas:
        totalMarketingSpendCents > 0
          ? Math.round((sumGrossRev / totalMarketingSpendCents) * 100) / 100
          : 0,
      poas:
        totalMarketingSpendCents > 0
          ? Math.round((netProfitGlobalCents / totalMarketingSpendCents) * 100) / 100
          : 0,
    },
    fulfillment_summary: {
      pending_count: pendingCount,
      shipped_count: shippedCount,
      delivered_count: deliveredCount,
      returned_count: returnedCount,
      in_transit_revenue_cents: inTransitRevenueCents,
      return_shipping_loss_cents: totalReturnShippingLossCents,
      delivery_rate_pct: globalDeliveryRatePct,
    },
    fixed_expenses_summary: {
      period_month: expenseMonth,
      expenses_count: Number(fixedExpRow?.cnt ?? 0),
      total_fixed_expenses_cents: totalFixedExpensesCents,
      company_net_profit_cents: companyNetProfitCents,
      avg_contribution_per_order_cents: avgContributionPerOrderCents,
      unit_operating_profit_cents: unitOperatingProfitCents,
      delivered_orders_count: totalDealsWon,
      breakeven_orders_needed: breakevenOrdersNeeded,
      orders_remaining_for_breakeven: ordersRemainingForBreakeven,
      breakeven_progress_pct: breakevenProgressPct,
    },
    by_offer: byOffer,
    ad_to_offers: adToOffers,
    recent_sales: recentSales,
  });
});

// ============================================================================
// 5. FASE 2 LIVIANA: COLA DE ENTREGAS Y DEVOLUCIONES (1 CLIC) + CAPI AL ENTREGAR
// ============================================================================

profitabilityRoutes.get('/fulfillment', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const statusFilter = c.req.query('status') || 'all';
  const q = c.req.query('q')?.trim().toLowerCase();

  const [tenantRow, taxConfig, salesRes, varsRes, confirmationsRes] =
    await Promise.all([
    c.env.DB.prepare('SELECT name, currency FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ name: string; currency: string }>(),
    loadTenantTaxConfig(c.env.DB, tenantId),
    c.env.DB.prepare(
      `SELECT dos.*,
              d.title AS deal_title,
              d.currency AS deal_currency,
              d.primary_contact_id AS contact_id,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
              ct.phone AS contact_phone,
              ct.document_id AS contact_document_id,
              ct.whatsapp_username AS contact_whatsapp_username,
              ct.whatsapp_bsuid AS contact_whatsapp_bsuid,
              ct.city AS contact_city,
              COALESCE(dos.ctwa_ad_id_snapshot, ct.ctwa_ad_id) AS effective_ctwa_ad_id,
              u.name AS owner_name,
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
              ) AS deal_total_sales_cents
       FROM deal_offer_sales dos
       JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
       LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
       LEFT JOIN users u ON u.id = d.owner_id
       WHERE dos.tenant_id = ?
         AND d.deleted_at IS NULL
         AND d.status = 'won'
         AND dos.fulfillment_status != 'cancelled'
         ${repRestricted ? 'AND d.owner_id = ?' : ''}
       ORDER BY CASE dos.fulfillment_status
                  WHEN 'pending' THEN 0
                  WHEN 'shipped' THEN 1
                  WHEN 'delivered' THEN 2
                  ELSE 3
                END,
                dos.sold_at DESC
       LIMIT 200`
    )
      .bind(...(repRestricted ? [tenantId, user.userId] : [tenantId]))
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT * FROM deal_offer_sale_variants
       WHERE tenant_id = ?
       ORDER BY created_at ASC`
    )
      .bind(tenantId)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT oc.id, oc.token, oc.deal_offer_sale_id, oc.status, oc.confirmed_at,
              oc.payment_mode, oc.paid_amount_cents, oc.payment_reference_code,
              oc.payment_applied_id, oc.voucher_media_id,
              mf.id AS mf_id, mf.category AS mf_category, mf.filename AS mf_filename,
              mf.content_type AS mf_content_type, mf.size_bytes AS mf_size_bytes,
              mf.storage_backend AS mf_storage_backend, mf.is_public AS mf_is_public,
              mf.created_at AS mf_created_at
       FROM order_confirmations oc
       LEFT JOIN media_files mf ON mf.id = oc.voucher_media_id AND mf.tenant_id = oc.tenant_id
       WHERE oc.tenant_id = ? AND oc.deal_offer_sale_id IS NOT NULL
       ORDER BY oc.created_at DESC`
    )
      .bind(tenantId)
      .all<Record<string, unknown>>(),
  ]);

  const origin = new URL(c.req.url).origin;
  const latestConfBySale = new Map<
    string,
    {
      id: string;
      token: string;
      status: string;
      confirmed_at: string | null;
      payment_mode: string | null;
      paid_amount_cents: number;
      payment_reference_code: string | null;
      payment_applied_id: string | null;
      voucher_signed_url: string | null;
      voucher_filename: string | null;
    }
  >();
  for (const row of confirmationsRes.results) {
    const sid = String(row.deal_offer_sale_id);
    if (latestConfBySale.has(sid)) continue;
    let voucherUrl: string | null = null;
    let voucherFilename: string | null = null;
    if (row.mf_id) {
      const hydrated = await hydrateMediaSummary(
        {
          id: String(row.mf_id),
          tenant_id: tenantId,
          category: String(row.mf_category) as MediaCategory,
          filename: String(row.mf_filename),
          content_type: String(row.mf_content_type),
          size_bytes: Number(row.mf_size_bytes ?? 0),
          storage_backend: row.mf_storage_backend === 'r2' ? 'r2' : 'd1',
          is_public: Number(row.mf_is_public ?? 0),
          created_at: String(row.mf_created_at),
        },
        origin,
        c.env.JWT_SECRET
      );
      voucherUrl = hydrated.signed_url;
      voucherFilename = hydrated.filename;
    }
    latestConfBySale.set(sid, {
      id: String(row.id),
      token: String(row.token),
      status: String(row.status),
      confirmed_at: row.confirmed_at ? String(row.confirmed_at) : null,
      payment_mode: row.payment_mode ? String(row.payment_mode) : null,
      paid_amount_cents: Number(row.paid_amount_cents ?? 0),
      payment_reference_code: row.payment_reference_code
        ? String(row.payment_reference_code)
        : null,
      payment_applied_id: row.payment_applied_id
        ? String(row.payment_applied_id)
        : null,
      voucher_signed_url: voucherUrl,
      voucher_filename: voucherFilename,
    });
  }

  const varsBySale = new Map<string, Array<Record<string, unknown>>>();
  for (const v of varsRes.results) {
    const sid = String(v.deal_offer_sale_id);
    const list = varsBySale.get(sid) ?? [];
    list.push({
      id: v.id,
      sku: String(v.sku_snapshot),
      product_name: String(v.product_name_snapshot),
      variant_label: String(v.variant_label_snapshot),
      quantity: Number(v.quantity ?? 1),
      stock_deducted: Number(v.stock_deducted ?? 0) === 1,
    });
    varsBySale.set(sid, list);
  }

  const counts = {
    pending: 0,
    shipped: 0,
    delivered: 0,
    returned: 0,
    return_shipping_loss_cents: 0,
    in_transit_revenue_cents: 0,
    delivered_unpaid_count: 0,
    delivered_unpaid_cents: 0,
  };

  // Backfill perezoso de tracking_token para pedidos previos a Fase 15
  const missingTokenUpdates: D1PreparedStatement[] = [];
  const resolvedTokens = new Map<string, string>();
  for (const r of salesRes.results) {
    const sid = String(r.id);
    if (r.tracking_token) {
      resolvedTokens.set(sid, String(r.tracking_token));
    } else {
      const freshToken = createId('trk');
      resolvedTokens.set(sid, freshToken);
      missingTokenUpdates.push(
        c.env.DB.prepare(
          `UPDATE deal_offer_sales SET tracking_token = ? WHERE id = ? AND tenant_id = ? AND tracking_token IS NULL`
        ).bind(freshToken, sid, tenantId)
      );
    }
  }
  if (missingTokenUpdates.length > 0) {
    await c.env.DB.batch(missingTokenUpdates.slice(0, 40));
  }

  let items = salesRes.results.map((r) => {
    const grossCents = Number(r.gross_revenue_cents ?? 0);
    const dealPaidCents = Number(r.deal_paid_cents ?? 0);
    const dealTotalSalesCents = Number(r.deal_total_sales_cents ?? grossCents);
    const paidCents =
      dealTotalSalesCents > 0 && dealPaidCents >= dealTotalSalesCents
        ? grossCents
        : Math.min(grossCents, dealPaidCents);
    const balanceDueCents = Math.max(0, grossCents - paidCents);
    const st = String(r.fulfillment_status) as
      | 'pending'
      | 'shipped'
      | 'delivered'
      | 'returned';

    if (st === 'pending') {
      counts.pending++;
      counts.in_transit_revenue_cents += grossCents;
    } else if (st === 'shipped') {
      counts.shipped++;
      counts.in_transit_revenue_cents += grossCents;
    } else if (st === 'delivered') {
      counts.delivered++;
      if (balanceDueCents > 0) {
        counts.delivered_unpaid_count++;
        counts.delivered_unpaid_cents += balanceDueCents;
      }
    } else if (st === 'returned') {
      counts.returned++;
      counts.return_shipping_loss_cents += Number(
        r.return_shipping_loss_cents ?? 0
      );
    }

    return {
      id: String(r.id),
      deal_id: String(r.deal_id),
      deal_title: String(r.deal_title ?? ''),
      contact_id: r.contact_id ? String(r.contact_id) : null,
      contact_name: String(r.contact_name ?? '').trim() || null,
      contact_phone: r.contact_phone ? String(r.contact_phone) : null,
      contact_document_id: r.contact_document_id
        ? String(r.contact_document_id)
        : null,
      contact_whatsapp_username: r.contact_whatsapp_username
        ? String(r.contact_whatsapp_username)
        : null,
      contact_whatsapp_bsuid: r.contact_whatsapp_bsuid
        ? String(r.contact_whatsapp_bsuid)
        : null,
      contact_city: r.contact_city ? String(r.contact_city) : null,
      courier_name: r.courier_name ? String(r.courier_name) : null,
      shipping_address: r.shipping_address ? String(r.shipping_address) : null,
      shipping_reference: r.shipping_reference
        ? String(r.shipping_reference)
        : null,
      courier_tracking_code: r.courier_tracking_code
        ? String(r.courier_tracking_code)
        : null,
      label_printed_at: r.label_printed_at ? String(r.label_printed_at) : null,
      owner_name: r.owner_name ? String(r.owner_name) : null,
      offer_code: String(r.offer_code_snapshot),
      offer_name: String(r.offer_name_snapshot),
      offer_type: String(r.offer_type_snapshot),
      quantity_packs: Number(r.quantity_packs ?? 1),
      total_units: Number(r.total_units ?? 1),
      gross_revenue_cents: grossCents,
      paid_cents: paidCents,
      balance_due_cents: balanceDueCents,
      shipping_cents: Number(r.shipping_cents ?? 0),
      actual_shipping_cents:
        r.actual_shipping_cents != null ? Number(r.actual_shipping_cents) : null,
      return_shipping_loss_cents: Number(r.return_shipping_loss_cents ?? 0),
      return_reason: r.return_reason ? String(r.return_reason) : null,
      fulfillment_status: st,
      tracking_token: resolvedTokens.get(String(r.id)) ?? null,
      capi_dispatched: Number(r.capi_dispatched ?? 0) === 1,
      ctwa_ad_id: r.effective_ctwa_ad_id ? String(r.effective_ctwa_ad_id) : null,
      sold_at: String(r.sold_at),
      delivered_at: r.delivered_at ? String(r.delivered_at) : null,
      returned_at: r.returned_at ? String(r.returned_at) : null,
      variants: varsBySale.get(String(r.id)) ?? [],
      confirmation: latestConfBySale.get(String(r.id)) ?? null,
    };
  });

  if (statusFilter === 'delivered_unpaid') {
    items = items.filter(
      (i) => i.fulfillment_status === 'delivered' && i.balance_due_cents > 0
    );
  } else if (
    statusFilter === 'pending' ||
    statusFilter === 'shipped' ||
    statusFilter === 'delivered' ||
    statusFilter === 'returned'
  ) {
    items = items.filter((i) => i.fulfillment_status === statusFilter);
  }
  if (q) {
    items = items.filter((i) => {
      const hay = `${i.deal_title} ${i.contact_name ?? ''} ${i.contact_phone ?? ''} ${i.contact_whatsapp_username ?? ''} ${i.contact_whatsapp_bsuid ?? ''} ${i.offer_name} ${i.variants.map((v) => `${v.sku} ${v.variant_label}`).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }

  const resolved = counts.delivered + counts.returned;
  const deliveryRatePct =
    resolved > 0 ? Math.round((counts.delivered / resolved) * 1000) / 10 : null;

  return c.json({
    tenant_name: tenantRow?.name ?? '',
    currency: tenantRow?.currency ?? 'PEN',
    tax_config: taxConfig,
    counts: {
      ...counts,
      delivery_rate_pct: deliveryRatePct,
    },
    items,
  });
});

profitabilityRoutes.patch('/fulfillment/:saleId', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const saleId = c.req.param('saleId');
  const body = await c.req.json().catch(() => null);
  const parsed = patchFulfillmentSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos de estado de entrega inválidos.', details: parsed.error.flatten() },
      400
    );
  }

  const sale = await c.env.DB.prepare(
    `SELECT dos.*, d.owner_id AS deal_owner_id
     FROM deal_offer_sales dos
     JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
     WHERE dos.id = ? AND dos.tenant_id = ?`
  )
    .bind(saleId, tenantId)
    .first<Record<string, unknown>>();
  if (!sale) {
    return c.json({ error: 'Pedido de venta no encontrado.' }, 404);
  }
  if (repRestricted && sale.deal_owner_id !== user.userId) {
    return c.json(
      { error: 'Solo puedes actualizar entregas de tus propios pedidos.' },
      403
    );
  }

  const prevStatus = String(sale.fulfillment_status);
  const nextStatus = parsed.data.status;
  const taxConfig = await loadTenantTaxConfig(c.env.DB, tenantId);

  const nextActualShipping =
    parsed.data.actual_shipping_cents !== undefined
      ? parsed.data.actual_shipping_cents
      : sale.actual_shipping_cents != null
        ? Number(sale.actual_shipping_cents)
        : null;
  const effectiveShipping =
    nextActualShipping != null
      ? nextActualShipping
      : Number(sale.shipping_cents ?? 0);

  // Recalcular margen de contribución si cambió el costo real de envío
  const nextContribution =
    Number(sale.net_revenue_cents ?? 0) -
    Number(sale.cogs_net_cents ?? 0) -
    effectiveShipping -
    Number(sale.commission_cents ?? 0);

  const nextReturnLoss =
    nextStatus === 'returned'
      ? parsed.data.return_shipping_loss_cents ??
        Number(sale.return_shipping_loss_cents ?? 0)
      : 0;
  const nextReturnReason =
    nextStatus === 'returned'
      ? parsed.data.return_reason?.trim() ||
        (sale.return_reason ? String(sale.return_reason) : null)
      : null;

  const nowSql = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const nextDeliveredAt =
    nextStatus === 'delivered'
      ? (sale.delivered_at ? String(sale.delivered_at) : nowSql)
      : null;
  const nextReturnedAt =
    nextStatus === 'returned'
      ? (sale.returned_at ? String(sale.returned_at) : nowSql)
      : null;

  // Toggle automático de stock por variante al marcar Devuelto o al recuperar un devuelto
  let stockStmts: D1PreparedStatement[] = [];
  if (nextStatus === 'returned' && prevStatus !== 'returned') {
    stockStmts = await buildFulfillmentStockToggleStatements(
      c.env.DB,
      tenantId,
      saleId,
      'restore',
      user.userId
    );
  } else if (nextStatus !== 'returned' && prevStatus === 'returned') {
    stockStmts = await buildFulfillmentStockToggleStatements(
      c.env.DB,
      tenantId,
      saleId,
      'deduct',
      user.userId
    );
  }

  const nextStockDeducted = nextStatus === 'returned' ? 0 : 1;
  const trackingToken = sale.tracking_token
    ? String(sale.tracking_token)
    : createId('trk');

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE deal_offer_sales
       SET fulfillment_status = ?,
           shipping_cents = ?,
           actual_shipping_cents = ?,
           contribution_margin_cents = ?,
           return_shipping_loss_cents = ?,
           return_reason = ?,
           delivered_at = ?,
           returned_at = ?,
           stock_deducted = ?,
           tracking_token = COALESCE(tracking_token, ?)
       WHERE id = ? AND tenant_id = ?`
    ).bind(
      nextStatus,
      effectiveShipping,
      nextActualShipping,
      nextContribution,
      nextReturnLoss,
      nextReturnReason,
      nextDeliveredAt,
      nextReturnedAt,
      nextStockDeducted,
      trackingToken,
      saleId,
      tenantId
    ),
    ...stockStmts,
    c.env.DB.prepare(
      `INSERT INTO activities (
         id, tenant_id, type, title, body, completed_at, actor_user_id, deal_id
       ) VALUES (?, ?, 'system_event', ?, ?, datetime('now'), ?, ?)`
    ).bind(
      createId('act'),
      tenantId,
      `Entrega actualizada: ${nextStatus.toUpperCase()}`,
      `${user.name} cambió "${String(sale.offer_name_snapshot)}" de ${prevStatus} a ${nextStatus}${
        nextStatus === 'returned' && nextReturnReason
          ? ` (Motivo: ${nextReturnReason} · Stock devuelto automáticamente)`
          : nextStatus === 'returned'
            ? ' (Stock devuelto automáticamente a variantes)'
            : ''
      }.`,
      user.userId,
      String(sale.deal_id)
    ),
  ]);

  // Si pasó a Entregado y el tenant configuró CAPI Purchase al entregar (sin haberlo disparado antes)
  let capiDispatchedNow = false;
  if (
    nextStatus === 'delivered' &&
    Number(sale.capi_dispatched ?? 0) === 0 &&
    taxConfig.capi_purchase_trigger === 'on_delivered'
  ) {
    const capiAddonActive =
      (c.get('tenantActiveExtensions') ?? []).includes('ext_entongrowth') ||
      (c.get('tenantActiveAddons') ?? []).includes('addon_growth_capi') ||
      (c.get('tenantEnabledModules') ?? []).includes('growth');

    const res = await dispatchDealPurchaseCapi({
      env: c.env,
      tenantId,
      dealId: String(sale.deal_id),
      capiAddonActive,
      eventTimeIso: new Date().toISOString(),
      valueOverrideCents: Number(sale.gross_revenue_cents ?? 0),
      saleIdToMark: saleId,
    });
    capiDispatchedNow = res.dispatched;
  }

  // Disparar Flujos de Trabajo (Workflows) al cambiar estado de entrega
  if (
    nextStatus !== prevStatus &&
    (nextStatus === 'shipped' ||
      nextStatus === 'delivered' ||
      nextStatus === 'returned')
  ) {
    const triggerEvent =
      nextStatus === 'shipped'
        ? 'fulfillment_shipped'
        : nextStatus === 'delivered'
          ? 'fulfillment_delivered'
          : 'fulfillment_returned';

    const [tenantInfo, dealContact, saleVarsRes, paidRow] = await Promise.all([
      c.env.DB.prepare('SELECT name, currency FROM tenants WHERE id = ?')
        .bind(tenantId)
        .first<{ name: string; currency: string }>(),
      c.env.DB.prepare(
        `SELECT d.primary_contact_id, d.owner_id,
                TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
                ct.phone AS contact_phone,
                ct.whatsapp_bsuid AS contact_whatsapp_bsuid,
                ct.city AS contact_city
         FROM deals d
         LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
         WHERE d.id = ? AND d.tenant_id = ?`
      )
        .bind(String(sale.deal_id), tenantId)
        .first<{
          primary_contact_id: string | null;
          owner_id: string | null;
          contact_name: string | null;
          contact_phone: string | null;
          contact_whatsapp_bsuid: string | null;
          contact_city: string | null;
        }>(),
      c.env.DB.prepare(
        `SELECT product_name_snapshot, variant_label_snapshot, quantity
         FROM deal_offer_sale_variants
         WHERE deal_offer_sale_id = ? AND tenant_id = ?`
      )
        .bind(saleId, tenantId)
        .all<{
          product_name_snapshot: string;
          variant_label_snapshot: string;
          quantity: number;
        }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(amount_cents), 0) AS paid_cents
         FROM deal_payments WHERE tenant_id = ? AND deal_id = ?`
      )
        .bind(tenantId, String(sale.deal_id))
        .first<{ paid_cents: number }>(),
    ]);

    const wfCurrency = tenantInfo?.currency ?? 'PEN';
    const grossCents = Number(sale.gross_revenue_cents ?? 0);
    const balanceCents = Math.max(
      0,
      grossCents - Number(paidRow?.paid_cents ?? 0)
    );
    const variantsText = saleVarsRes.results
      .map(
        (v) =>
          `${v.quantity}× ${v.product_name_snapshot} (${v.variant_label_snapshot})`
      )
      .join(', ');
    const estadoLabel =
      nextStatus === 'shipped'
        ? 'En camino'
        : nextStatus === 'delivered'
          ? 'Entregado'
          : 'Devuelto';

    const wfWork = triggerTenantWorkflows({
      env: c.env,
      tenantId,
      triggerEvent,
      entityType: 'sale',
      entityId: saleId,
      contactId: dealContact?.primary_contact_id ?? null,
      contactName: dealContact?.contact_name?.trim() || null,
      contactPhone:
        dealContact?.contact_phone ??
        dealContact?.contact_whatsapp_bsuid ??
        null,
      dealId: String(sale.deal_id),
      assignedUserId: dealContact?.owner_id ?? user.userId,
      variables: {
        cliente: dealContact?.contact_name?.trim() || 'Cliente',
        empresa: tenantInfo?.name ?? '',
        oferta: String(sale.offer_name_snapshot),
        variantes: variantsText,
        total: formatMoneySimple(grossCents, wfCurrency),
        saldo_cod: formatMoneySimple(balanceCents, wfCurrency),
        gross_amount_cents: grossCents,
        balance_cod_cents: balanceCents,
        estado: estadoLabel,
        ciudad: dealContact?.contact_city ?? '',
        link_seguimiento: buildPublicTrackingUrl(trackingToken),
      },
    }).catch(() => undefined);

    try {
      c.executionCtx.waitUntil(wfWork);
    } catch {
      await wfWork;
    }
  }

  return c.json({
    ok: true,
    id: saleId,
    fulfillment_status: nextStatus,
    tracking_token: trackingToken,
    stock_restored: nextStatus === 'returned' && prevStatus !== 'returned',
    capi_dispatched_now: capiDispatchedNow,
  });
});

// Conciliación de caja COD en 1 clic desde la cola de Entregas (solo Propietario o Agencia)
profitabilityRoutes.post('/fulfillment/:saleId/collect', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const saleId = c.req.param('saleId');
  const body = await c.req.json().catch(() => null);
  const parsed = collectPaymentSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: parsed.error.issues[0]?.message || 'Datos de cobro inválidos.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const sale = await c.env.DB.prepare(
    `SELECT dos.id, dos.deal_id, dos.gross_revenue_cents, dos.offer_name_snapshot,
            d.currency, d.company_id, d.primary_contact_id, d.owner_id
     FROM deal_offer_sales dos
     JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
     WHERE dos.id = ? AND dos.tenant_id = ? AND d.deleted_at IS NULL`
  )
    .bind(saleId, tenantId)
    .first<{
      id: string;
      deal_id: string;
      gross_revenue_cents: number;
      offer_name_snapshot: string;
      currency: string;
      company_id: string | null;
      primary_contact_id: string | null;
      owner_id: string | null;
    }>();

  if (!sale) {
    return c.json({ error: 'Pedido no encontrado.' }, 404);
  }
  if (repRestricted && sale.owner_id !== user.userId) {
    return c.json(
      { error: 'Solo puedes registrar cobros de tus propios pedidos.' },
      403
    );
  }

  const d = parsed.data;
  const paymentId = createId('pay');
  const paidAt = new Date().toISOString().replace('T', ' ').slice(0, 19);

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO deal_payments
         (id, tenant_id, deal_id, amount_cents, currency, payment_method, reference_code, paid_at, notes, recorded_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      paymentId,
      tenantId,
      sale.deal_id,
      d.amount_cents,
      sale.currency || 'PEN',
      d.payment_method,
      d.reference_code?.trim() || null,
      paidAt,
      d.notes.trim() || `Cobro COD rendido (${sale.offer_name_snapshot})`,
      user.userId
    ),
    c.env.DB.prepare(
      `INSERT INTO activities
         (id, tenant_id, type, title, body, completed_at, actor_user_id, company_id, contact_id, deal_id)
       VALUES (?, ?, 'system_event', ?, ?, datetime('now'), ?, ?, ?, ?)`
    ).bind(
      createId('act'),
      tenantId,
      `Cobro rendido desde Entregas (${sale.currency || 'PEN'} ${(d.amount_cents / 100).toFixed(2)})`,
      `${user.name} registró cobro de "${sale.offer_name_snapshot}" vía ${d.payment_method}${d.reference_code ? ` · Ref: ${d.reference_code}` : ''}.`,
      user.userId,
      sale.company_id,
      sale.primary_contact_id,
      sale.deal_id
    ),
  ]);

  const paidRow = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(amount_cents), 0) AS total_paid_cents
     FROM deal_payments WHERE tenant_id = ? AND deal_id = ?`
  )
    .bind(tenantId, sale.deal_id)
    .first<{ total_paid_cents: number }>();

  const totalPaidCents = Number(paidRow?.total_paid_cents ?? 0);
  const balanceDueCents = Math.max(
    0,
    Number(sale.gross_revenue_cents ?? 0) - totalPaidCents
  );

  return c.json(
    {
      ok: true,
      payment_id: paymentId,
      deal_id: sale.deal_id,
      total_paid_cents: totalPaidCents,
      balance_due_cents: balanceDueCents,
    },
    201
  );
});

const patchShippingMetaSchema = z.object({
  courier_name: z.string().max(80).nullable().optional(),
  shipping_address: z.string().max(260).nullable().optional(),
  shipping_reference: z.string().max(200).nullable().optional(),
  courier_tracking_code: z.string().max(100).nullable().optional(),
  mark_printed: z.boolean().optional(),
});

profitabilityRoutes.patch('/fulfillment/:saleId/shipping', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const saleId = c.req.param('saleId');
  const body = await c.req.json().catch(() => null);
  const parsed = patchShippingMetaSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos de envío/rótulo inválidos.', details: parsed.error.flatten() },
      400
    );
  }

  const sale = await c.env.DB.prepare(
    `SELECT dos.id, dos.courier_name, dos.shipping_address, dos.shipping_reference,
            dos.courier_tracking_code, dos.label_printed_at, d.owner_id AS deal_owner_id
     FROM deal_offer_sales dos
     JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
     WHERE dos.id = ? AND dos.tenant_id = ?`
  )
    .bind(saleId, tenantId)
    .first<{
      id: string;
      courier_name: string | null;
      shipping_address: string | null;
      shipping_reference: string | null;
      courier_tracking_code: string | null;
      label_printed_at: string | null;
      deal_owner_id: string | null;
    }>();

  if (!sale) {
    return c.json({ error: 'Pedido no encontrado.' }, 404);
  }
  if (repRestricted && sale.deal_owner_id !== user.userId) {
    return c.json(
      { error: 'Solo puedes editar datos de despacho de tus propios pedidos.' },
      403
    );
  }

  const d = parsed.data;
  const nextCourier =
    d.courier_name !== undefined
      ? d.courier_name?.trim() || null
      : sale.courier_name;
  const nextAddress =
    d.shipping_address !== undefined
      ? d.shipping_address?.trim() || null
      : sale.shipping_address;
  const nextRef =
    d.shipping_reference !== undefined
      ? d.shipping_reference?.trim() || null
      : sale.shipping_reference;
  const nextCode =
    d.courier_tracking_code !== undefined
      ? d.courier_tracking_code?.trim() || null
      : sale.courier_tracking_code;
  const nextPrintedAt = d.mark_printed
    ? new Date().toISOString().replace('T', ' ').slice(0, 19)
    : sale.label_printed_at;

  await c.env.DB.prepare(
    `UPDATE deal_offer_sales
     SET courier_name = ?, shipping_address = ?, shipping_reference = ?,
         courier_tracking_code = ?, label_printed_at = ?
     WHERE id = ? AND tenant_id = ?`
  )
    .bind(
      nextCourier,
      nextAddress,
      nextRef,
      nextCode,
      nextPrintedAt,
      saleId,
      tenantId
    )
    .run();

  return c.json({
    ok: true,
    id: saleId,
    courier_name: nextCourier,
    shipping_address: nextAddress,
    shipping_reference: nextRef,
    courier_tracking_code: nextCode,
    label_printed_at: nextPrintedAt,
  });
});

const markPrintedBatchSchema = z.object({
  sale_ids: z.array(z.string().min(1)).min(1).max(100),
});

profitabilityRoutes.post('/fulfillment/mark-printed', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const body = await c.req.json().catch(() => null);
  const parsed = markPrintedBatchSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Lista de pedidos inválida.' }, 400);
  }

  const nowSql = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const uniqueIds = Array.from(new Set(parsed.data.sale_ids));
  const placeholders = uniqueIds.map(() => '?').join(',');

  if (repRestricted) {
    await c.env.DB.prepare(
      `UPDATE deal_offer_sales
       SET label_printed_at = ?
       WHERE tenant_id = ? AND id IN (${placeholders})
         AND deal_id IN (SELECT id FROM deals WHERE tenant_id = ? AND owner_id = ?)`
    )
      .bind(nowSql, tenantId, ...uniqueIds, tenantId, user.userId)
      .run();
  } else {
    await c.env.DB.prepare(
      `UPDATE deal_offer_sales
       SET label_printed_at = ?
       WHERE tenant_id = ? AND id IN (${placeholders})`
    )
      .bind(nowSql, tenantId, ...uniqueIds)
      .run();
  }

  return c.json({
    ok: true,
    marked_count: uniqueIds.length,
    label_printed_at: nowSql,
  });
});

// ============================================================================
// 6. GASTOS FIJOS MENSUALES Y PUNTO DE EQUILIBRIO (P&L DE EMPRESA)
// ============================================================================

profitabilityRoutes.get('/expenses', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const monthParam = c.req.query('month')?.trim();
  const periodMonth =
    monthParam && /^\d{4}-\d{2}$/.test(monthParam)
      ? monthParam
      : new Date().toISOString().slice(0, 7);
  const previousMonth = getPreviousMonth(periodMonth);
  const since30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);

  const [
    tenantRow,
    taxConfig,
    expensesRes,
    prevRecurringRow,
    monthDeliveredRow,
    monthReturnedRow,
    fallback30dRow,
    creativesSpendRow,
  ] = await Promise.all([
    c.env.DB.prepare('SELECT currency FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ currency: string }>(),
    loadTenantTaxConfig(c.env.DB, tenantId),
    c.env.DB.prepare(
      `SELECT * FROM business_fixed_expenses
       WHERE tenant_id = ? AND period_month = ?
       ORDER BY category ASC, name ASC`
    )
      .bind(tenantId, periodMonth)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM business_fixed_expenses
       WHERE tenant_id = ? AND period_month = ? AND recurring = 1`
    )
      .bind(tenantId, previousMonth)
      .first<{ cnt: number }>(),
    c.env.DB.prepare(
      `SELECT COUNT(DISTINCT dos.deal_id) AS delivered_orders,
              COALESCE(SUM(dos.contribution_margin_cents), 0) AS contribution_cents,
              COALESCE(SUM(dos.net_revenue_cents), 0) AS net_revenue_cents
       FROM deal_offer_sales dos
       JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
       WHERE dos.tenant_id = ?
         AND d.deleted_at IS NULL
         AND d.status = 'won'
         AND dos.fulfillment_status = 'delivered'
         AND substr(dos.sold_at, 1, 7) = ?`
    )
      .bind(tenantId, periodMonth)
      .first<{
        delivered_orders: number;
        contribution_cents: number;
        net_revenue_cents: number;
      }>(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(dos.return_shipping_loss_cents), 0) AS return_loss_cents
       FROM deal_offer_sales dos
       JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
       WHERE dos.tenant_id = ?
         AND d.deleted_at IS NULL
         AND dos.fulfillment_status = 'returned'
         AND substr(dos.sold_at, 1, 7) = ?`
    )
      .bind(tenantId, periodMonth)
      .first<{ return_loss_cents: number }>(),
    c.env.DB.prepare(
      `SELECT COUNT(DISTINCT dos.deal_id) AS delivered_orders,
              COALESCE(SUM(dos.contribution_margin_cents), 0) AS contribution_cents
       FROM deal_offer_sales dos
       JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
       WHERE dos.tenant_id = ?
         AND d.deleted_at IS NULL
         AND d.status = 'won'
         AND dos.fulfillment_status = 'delivered'
         AND dos.sold_at >= ?`
    )
      .bind(tenantId, since30d)
      .first<{ delivered_orders: number; contribution_cents: number }>(),
    (c.get('tenantActiveExtensions') ?? []).includes('ext_entongrowth') ||
    (c.get('tenantEnabledModules') ?? []).includes('growth')
      ? c.env.DB.prepare(
          `SELECT COALESCE(SUM(spend), 0) AS total_spend
           FROM growth_ad_creatives WHERE tenant_id = ?`
        )
          .bind(tenantId)
          .first<{ total_spend: number }>()
      : Promise.resolve({ total_spend: 0 }),
  ]);

  const growthActive =
    (c.get('tenantActiveExtensions') ?? []).includes('ext_entongrowth') ||
    (c.get('tenantEnabledModules') ?? []).includes('growth');

  const expenses = expensesRes.results.map((e) => ({
    id: String(e.id),
    period_month: String(e.period_month),
    category: String(e.category),
    name: String(e.name),
    amount_cents: Number(e.amount_cents ?? 0),
    recurring: Number(e.recurring ?? 1) === 1,
    notes: String(e.notes ?? ''),
    created_at: String(e.created_at),
  }));

  const totalFixedCents = expenses.reduce((s, e) => s + e.amount_cents, 0);
  const deliveredOrdersMonth = Number(monthDeliveredRow?.delivered_orders ?? 0);
  const contributionMonthCents = Number(
    monthDeliveredRow?.contribution_cents ?? 0
  );
  const returnLossMonthCents = Number(monthReturnedRow?.return_loss_cents ?? 0);
  const marketingSpendCents = growthActive
    ? Math.round(Number(creativesSpendRow?.total_spend ?? 0) * 100)
    : taxConfig.manual_ad_spend_cents;

  const operatingProfitMonthCents =
    contributionMonthCents - marketingSpendCents - returnLossMonthCents;
  const companyNetProfitCents = operatingProfitMonthCents - totalFixedCents;

  // Si aún no hay entregas este mes, usar la contribución promedio de los últimos 30 días para estimar el punto de equilibrio
  const fallbackOrders = Number(fallback30dRow?.delivered_orders ?? 0);
  const fallbackContrib = Number(fallback30dRow?.contribution_cents ?? 0);
  const avgContributionPerOrderCents =
    deliveredOrdersMonth > 0
      ? Math.round(contributionMonthCents / deliveredOrdersMonth)
      : fallbackOrders > 0
        ? Math.round(fallbackContrib / fallbackOrders)
        : 0;

  const unitOperatingProfitCents =
    deliveredOrdersMonth > 0
      ? Math.round(operatingProfitMonthCents / deliveredOrdersMonth)
      : avgContributionPerOrderCents;

  const breakevenOrdersNeeded =
    totalFixedCents > 0 && unitOperatingProfitCents > 0
      ? Math.ceil(totalFixedCents / unitOperatingProfitCents)
      : null;
  const ordersRemainingForBreakeven =
    breakevenOrdersNeeded != null
      ? Math.max(0, breakevenOrdersNeeded - deliveredOrdersMonth)
      : null;
  const breakevenProgressPct =
    totalFixedCents > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round((operatingProfitMonthCents / totalFixedCents) * 1000) / 10
          )
        )
      : null;

  return c.json({
    currency: tenantRow?.currency ?? 'PEN',
    period_month: periodMonth,
    previous_month: previousMonth,
    previous_month_recurring_count: Number(prevRecurringRow?.cnt ?? 0),
    expenses,
    summary: {
      total_fixed_expenses_cents: totalFixedCents,
      delivered_orders_month: deliveredOrdersMonth,
      contribution_margin_month_cents: contributionMonthCents,
      marketing_spend_cents: marketingSpendCents,
      return_shipping_loss_cents: returnLossMonthCents,
      operating_profit_month_cents: operatingProfitMonthCents,
      company_net_profit_cents: companyNetProfitCents,
      avg_contribution_per_order_cents: avgContributionPerOrderCents,
      unit_operating_profit_cents: unitOperatingProfitCents,
      breakeven_orders_needed: breakevenOrdersNeeded,
      orders_remaining_for_breakeven: ordersRemainingForBreakeven,
      breakeven_progress_pct: breakevenProgressPct,
    },
  });
});

profitabilityRoutes.post('/expenses', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = createExpenseSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: parsed.error.issues[0]?.message || 'Datos de gasto fijo inválidos.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const d = parsed.data;
  const id = createId('exp');
  await c.env.DB.prepare(
    `INSERT INTO business_fixed_expenses (
       id, tenant_id, period_month, category, name, amount_cents, recurring, notes, created_by_user_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      tenantId,
      d.period_month,
      d.category.trim(),
      d.name.trim(),
      d.amount_cents,
      d.recurring ? 1 : 0,
      d.notes.trim(),
      user.userId
    )
    .run();

  const created = await c.env.DB.prepare(
    'SELECT * FROM business_fixed_expenses WHERE id = ?'
  )
    .bind(id)
    .first<Record<string, unknown>>();

  return c.json(
    {
      expense: created
        ? {
            id: String(created.id),
            period_month: String(created.period_month),
            category: String(created.category),
            name: String(created.name),
            amount_cents: Number(created.amount_cents ?? 0),
            recurring: Number(created.recurring ?? 1) === 1,
            notes: String(created.notes ?? ''),
            created_at: String(created.created_at),
          }
        : null,
    },
    201
  );
});

profitabilityRoutes.patch('/expenses/:id', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchExpenseSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Datos de gasto fijo inválidos.' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT * FROM business_fixed_expenses WHERE id = ? AND tenant_id = ?'
  )
    .bind(id, tenantId)
    .first<Record<string, unknown>>();
  if (!existing) {
    return c.json({ error: 'Gasto fijo no encontrado.' }, 404);
  }

  const d = parsed.data;
  await c.env.DB.prepare(
    `UPDATE business_fixed_expenses
     SET period_month = ?, category = ?, name = ?, amount_cents = ?,
         recurring = ?, notes = ?, updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ?`
  )
    .bind(
      d.period_month ?? existing.period_month,
      d.category !== undefined ? d.category.trim() : existing.category,
      d.name !== undefined ? d.name.trim() : existing.name,
      d.amount_cents ?? existing.amount_cents,
      d.recurring !== undefined ? (d.recurring ? 1 : 0) : existing.recurring,
      d.notes !== undefined ? d.notes.trim() : existing.notes,
      id,
      tenantId
    )
    .run();

  return c.json({ ok: true, id });
});

profitabilityRoutes.delete('/expenses/:id', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const id = c.req.param('id');
  const res = await c.env.DB.prepare(
    'DELETE FROM business_fixed_expenses WHERE id = ? AND tenant_id = ?'
  )
    .bind(id, tenantId)
    .run();
  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: 'Gasto fijo no encontrado.' }, 404);
  }
  return c.json({ ok: true, id });
});

profitabilityRoutes.post(
  '/expenses/duplicate-previous',
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const user = c.get('user');
    const body = await c.req.json().catch(() => null);
    const parsed = duplicateExpensesSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message || 'Mes destino inválido.' },
        400
      );
    }

    const targetMonth = parsed.data.target_month;
    const sourceMonth = getPreviousMonth(targetMonth);

    const [prevRes, currentRes] = await Promise.all([
      c.env.DB.prepare(
        `SELECT category, name, amount_cents, notes
         FROM business_fixed_expenses
         WHERE tenant_id = ? AND period_month = ? AND recurring = 1`
      )
        .bind(tenantId, sourceMonth)
        .all<{
          category: string;
          name: string;
          amount_cents: number;
          notes: string;
        }>(),
      c.env.DB.prepare(
        `SELECT category, name
         FROM business_fixed_expenses
         WHERE tenant_id = ? AND period_month = ?`
      )
        .bind(tenantId, targetMonth)
        .all<{ category: string; name: string }>(),
    ]);

    const existingKeys = new Set(
      currentRes.results.map(
        (r) => `${r.category.trim().toLowerCase()}::${r.name.trim().toLowerCase()}`
      )
    );

    const toInsert = prevRes.results.filter(
      (r) =>
        !existingKeys.has(
          `${r.category.trim().toLowerCase()}::${r.name.trim().toLowerCase()}`
        )
    );

    if (toInsert.length > 0) {
      await c.env.DB.batch(
        toInsert.map((r) =>
          c.env.DB.prepare(
            `INSERT INTO business_fixed_expenses (
               id, tenant_id, period_month, category, name, amount_cents, recurring, notes, created_by_user_id
             ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
          ).bind(
            createId('exp'),
            tenantId,
            targetMonth,
            r.category,
            r.name,
            r.amount_cents,
            r.notes,
            user.userId
          )
        )
      );
    }

    return c.json({
      ok: true,
      source_month: sourceMonth,
      target_month: targetMonth,
      copied_count: toInsert.length,
    });
  }
);

// ============================================================================
// 7. FASE 14: IMPORTADOR MASIVO EXCEL/CSV + REPOSICIÓN + KÁRDEX DE STOCK
// ============================================================================

profitabilityRoutes.post(
  '/products/import',
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const user = c.get('user');
    const body = await c.req.json().catch(() => null);
    const parsed = bulkImportProductsSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            'Datos de importación masiva inválidos.',
          details: parsed.error.flatten(),
        },
        400
      );
    }

    const { mode, update_stock_mode: updateStockMode, rows } = parsed.data;

    const [tenantRow, existingProdsRes, existingVarsRes] = await Promise.all([
      c.env.DB.prepare('SELECT currency FROM tenants WHERE id = ?')
        .bind(tenantId)
        .first<{ currency: string }>(),
      c.env.DB.prepare(
        `SELECT id, name, category, product_kind, track_inventory, has_variants
         FROM products WHERE tenant_id = ?`
      )
        .bind(tenantId)
        .all<{
          id: string;
          name: string;
          category: string;
          product_kind: string;
          track_inventory: number;
          has_variants: number;
        }>(),
      c.env.DB.prepare(
        `SELECT id, product_id, sku, variant_label, stock_qty, unit_cost_cents
         FROM product_variants WHERE tenant_id = ?`
      )
        .bind(tenantId)
        .all<{
          id: string;
          product_id: string;
          sku: string;
          variant_label: string;
          stock_qty: number;
          unit_cost_cents: number;
        }>(),
    ]);

    const currency = (tenantRow?.currency || 'PEN').toUpperCase();
    const productByNormName = new Map<
      string,
      {
        id: string;
        name: string;
        track_inventory: number;
      }
    >();
    for (const p of existingProdsRes.results) {
      productByNormName.set(p.name.trim().toLowerCase(), {
        id: p.id,
        name: p.name,
        track_inventory: Number(p.track_inventory ?? 1),
      });
    }

    const variantBySku = new Map<
      string,
      {
        id: string;
        product_id: string;
        sku: string;
        variant_label: string;
        stock_qty: number;
        unit_cost_cents: number;
      }
    >();
    for (const v of existingVarsRes.results) {
      variantBySku.set(v.sku.trim().toUpperCase(), {
        ...v,
        sku: v.sku.trim().toUpperCase(),
        stock_qty: Number(v.stock_qty ?? 0),
        unit_cost_cents: Number(v.unit_cost_cents ?? 0),
      });
    }

    const stmts: D1PreparedStatement[] = [];
    const touchedProductIds = new Set<string>();
    const variantsPerProduct = new Map<string, number>();
    for (const v of existingVarsRes.results) {
      variantsPerProduct.set(
        v.product_id,
        (variantsPerProduct.get(v.product_id) ?? 0) + 1
      );
    }

    let productsCreated = 0;
    let variantsCreated = 0;
    let variantsUpdated = 0;
    let skippedCount = 0;
    const errors: Array<{ row_number: number; sku: string; reason: string }> =
      [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rowNum = row.row_number ?? i + 2;
      const productName = row.product_name.trim();
      const normName = productName.toLowerCase();
      const category = row.category?.trim() || 'General';
      const productKind = row.product_kind ?? 'physical';
      const trackInv =
        productKind === 'service'
          ? 0
          : row.track_inventory !== undefined
            ? row.track_inventory
              ? 1
              : 0
            : 1;

      // Construir etiqueta y atributos de variante
      const attrs: Record<string, string> = {};
      const labelParts: string[] = [];
      if (row.axis1_value?.trim()) {
        attrs[row.axis1_name?.trim() || 'Atributo 1'] = row.axis1_value.trim();
        labelParts.push(row.axis1_value.trim());
      }
      if (row.axis2_value?.trim()) {
        attrs[row.axis2_name?.trim() || 'Atributo 2'] = row.axis2_value.trim();
        labelParts.push(row.axis2_value.trim());
      }
      const variantLabel =
        row.variant_label?.trim() ||
        (labelParts.length > 0
          ? labelParts.join(' · ')
          : productKind === 'service'
            ? 'Servicio estándar'
            : 'Estándar');

      // Generar SKU único si no vino en el Excel
      let sku = row.sku?.trim().toUpperCase() || '';
      if (!sku) {
        const baseSlug =
          slugify(productName).replace(/-/g, '').toUpperCase().slice(0, 5) ||
          'SKU';
        const varSlug =
          slugify(variantLabel).replace(/-/g, '').toUpperCase().slice(0, 6) ||
          'STD';
        let candidate = `${baseSlug}-${varSlug}`;
        let suffix = 2;
        while (variantBySku.has(candidate)) {
          candidate = `${baseSlug}-${varSlug}-${suffix}`;
          suffix++;
        }
        sku = candidate;
      }

      const existingVar = variantBySku.get(sku);
      if (existingVar) {
        if (mode === 'create_only') {
          skippedCount++;
          errors.push({
            row_number: rowNum,
            sku,
            reason: `El SKU "${sku}" ya existe (omitido en modo solo crear).`,
          });
          continue;
        }

        const prevStock = existingVar.stock_qty;
        const nextStock =
          trackInv === 1
            ? updateStockMode === 'add'
              ? prevStock + row.stock_qty
              : row.stock_qty
            : 0;
        const delta = nextStock - prevStock;

        stmts.push(
          c.env.DB.prepare(
            `UPDATE product_variants
             SET variant_label = ?, attributes_json = ?,
                 unit_price_cents = ?, unit_cost_cents = ?,
                 stock_qty = ?, low_stock_threshold = ?, active = 1,
                 updated_at = datetime('now')
             WHERE id = ? AND tenant_id = ?`
          ).bind(
            variantLabel,
            JSON.stringify(attrs),
            row.unit_price_cents,
            row.unit_cost_cents,
            nextStock,
            row.low_stock_threshold,
            existingVar.id,
            tenantId
          )
        );

        if (trackInv === 1 && delta !== 0) {
          stmts.push(
            c.env.DB.prepare(
              `INSERT INTO inventory_stock_movements (
                 id, tenant_id, product_id, variant_id,
                 sku_snapshot, product_name_snapshot, variant_label_snapshot,
                 movement_type, qty_delta, qty_before, qty_after,
                 unit_cost_cents_snapshot, reference_type, reference_id, notes, actor_user_id
               ) VALUES (?, ?, ?, ?, ?, ?, ?, 'import', ?, ?, ?, ?, 'import', NULL, ?, ?)`
            ).bind(
              createId('stk'),
              tenantId,
              existingVar.product_id,
              existingVar.id,
              sku,
              productName,
              variantLabel,
              delta,
              prevStock,
              nextStock,
              row.unit_cost_cents,
              updateStockMode === 'add'
                ? 'Importación Excel/CSV (reposición sumada)'
                : 'Importación Excel/CSV (stock actualizado)',
              user.userId
            )
          );
        }

        existingVar.stock_qty = nextStock;
        existingVar.unit_cost_cents = row.unit_cost_cents;
        touchedProductIds.add(existingVar.product_id);
        variantsUpdated++;
        continue;
      }

      // Buscar o crear producto padre agrupado por nombre
      let parent = productByNormName.get(normName);
      if (!parent) {
        const newProdId = createId('prd');
        const parentBaseSku =
          slugify(productName).replace(/-/g, '').toUpperCase().slice(0, 8) +
          '-' +
          newProdId.slice(-4).toUpperCase();
        const axes = [row.axis1_name?.trim(), row.axis2_name?.trim()].filter(
          Boolean
        );

        stmts.push(
          c.env.DB.prepare(
            `INSERT INTO products (
               id, tenant_id, sku, name, description, category, product_kind,
               unit_price_cents, unit_cost_cents, packaging_cost_cents, shipping_cost_cents,
               has_variants, track_inventory, stock_qty, low_stock_threshold,
               variant_axes_json, currency, active
             ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 1)`
          ).bind(
            newProdId,
            tenantId,
            parentBaseSku,
            productName,
            category,
            productKind,
            row.unit_price_cents,
            row.unit_cost_cents,
            row.packaging_cost_cents,
            row.shipping_cost_cents,
            labelParts.length > 0 ? 1 : 0,
            trackInv,
            row.low_stock_threshold,
            JSON.stringify(axes),
            currency
          )
        );

        parent = {
          id: newProdId,
          name: productName,
          track_inventory: trackInv,
        };
        productByNormName.set(normName, parent);
        productsCreated++;
      }

      const newVarId = createId('var');
      const prevCountForProd = variantsPerProduct.get(parent.id) ?? 0;
      const isDefault = prevCountForProd === 0 ? 1 : 0;
      const effectiveStock = parent.track_inventory === 1 ? row.stock_qty : 0;

      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO product_variants (
             id, tenant_id, product_id, sku, variant_label, attributes_json,
             unit_price_cents, unit_cost_cents, stock_qty, low_stock_threshold,
             is_default, active
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
        ).bind(
          newVarId,
          tenantId,
          parent.id,
          sku,
          variantLabel,
          JSON.stringify(attrs),
          row.unit_price_cents,
          row.unit_cost_cents,
          effectiveStock,
          row.low_stock_threshold,
          isDefault
        )
      );

      if (parent.track_inventory === 1 && effectiveStock !== 0) {
        stmts.push(
          c.env.DB.prepare(
            `INSERT INTO inventory_stock_movements (
               id, tenant_id, product_id, variant_id,
               sku_snapshot, product_name_snapshot, variant_label_snapshot,
               movement_type, qty_delta, qty_before, qty_after,
               unit_cost_cents_snapshot, reference_type, reference_id, notes, actor_user_id
             ) VALUES (?, ?, ?, ?, ?, ?, ?, 'import', ?, 0, ?, ?, 'import', NULL, ?, ?)`
          ).bind(
            createId('stk'),
            tenantId,
            parent.id,
            newVarId,
            sku,
            parent.name,
            variantLabel,
            effectiveStock,
            effectiveStock,
            row.unit_cost_cents,
            'Importación masiva Excel/CSV',
            user.userId
          )
        );
      }

      variantBySku.set(sku, {
        id: newVarId,
        product_id: parent.id,
        sku,
        variant_label: variantLabel,
        stock_qty: effectiveStock,
        unit_cost_cents: row.unit_cost_cents,
      });
      variantsPerProduct.set(parent.id, prevCountForProd + 1);
      touchedProductIds.add(parent.id);
      variantsCreated++;
    }

    // Sincronizar stock total y flag has_variants en todos los productos tocados
    for (const prodId of touchedProductIds) {
      const countVars = variantsPerProduct.get(prodId) ?? 1;
      stmts.push(
        c.env.DB.prepare(
          `UPDATE products
           SET has_variants = CASE WHEN ? > 1 THEN 1 ELSE has_variants END,
               stock_qty = COALESCE((
                 SELECT SUM(stock_qty) FROM product_variants
                 WHERE product_id = ? AND tenant_id = ? AND active = 1
               ), 0),
               updated_at = datetime('now')
           WHERE id = ? AND tenant_id = ?`
        ).bind(countVars, prodId, tenantId, prodId, tenantId)
      );
    }

    // Ejecutar en lotes de 40 sentencias para respetar los límites de Cloudflare D1
    const CHUNK = 40;
    for (let offset = 0; offset < stmts.length; offset += CHUNK) {
      await c.env.DB.batch(stmts.slice(offset, offset + CHUNK));
    }

    await recordAuditLog(c.env.DB, {
      tenantId,
      actorUserId: user.userId,
      category: 'CRM',
      event: 'PRODUCTS_BULK_IMPORTED',
      message: `${user.name} importó catálogo masivo (${productsCreated} productos nuevos, ${variantsCreated} variantes nuevas, ${variantsUpdated} actualizadas).`,
      payload: {
        products_created: productsCreated,
        variants_created: variantsCreated,
        variants_updated: variantsUpdated,
        skipped_count: skippedCount,
      },
    });

    return c.json(
      {
        ok: true,
        products_created: productsCreated,
        variants_created: variantsCreated,
        variants_updated: variantsUpdated,
        skipped_count: skippedCount,
        errors,
      },
      201
    );
  }
);

profitabilityRoutes.post(
  '/variants/:id/restock',
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const user = c.get('user');
    const variantId = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const parsed = restockVariantSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error:
            parsed.error.issues[0]?.message || 'Datos de reposición inválidos.',
        },
        400
      );
    }

    const existing = await c.env.DB.prepare(
      `SELECT pv.id, pv.product_id, pv.sku, pv.variant_label, pv.stock_qty,
              pv.unit_cost_cents, p.name AS product_name
       FROM product_variants pv
       JOIN products p ON p.id = pv.product_id AND p.tenant_id = pv.tenant_id
       WHERE pv.id = ? AND pv.tenant_id = ?`
    )
      .bind(variantId, tenantId)
      .first<{
        id: string;
        product_id: string;
        sku: string;
        variant_label: string;
        stock_qty: number;
        unit_cost_cents: number;
        product_name: string;
      }>();

    if (!existing) {
      return c.json({ error: 'Variante no encontrada.' }, 404);
    }

    const d = parsed.data;
    const prevStock = Number(existing.stock_qty ?? 0);
    const nextStock = prevStock + d.qty_delta;
    const nextUnitCost =
      d.new_unit_cost_cents != null
        ? d.new_unit_cost_cents
        : Number(existing.unit_cost_cents ?? 0);
    const movementId = createId('stk');

    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE product_variants
         SET stock_qty = ?, unit_cost_cents = ?, updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ?`
      ).bind(nextStock, nextUnitCost, variantId, tenantId),
      c.env.DB.prepare(
        `UPDATE products
         SET stock_qty = COALESCE((
               SELECT SUM(stock_qty) FROM product_variants
               WHERE product_id = ? AND tenant_id = ? AND active = 1
             ), 0),
             updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ?`
      ).bind(existing.product_id, tenantId, existing.product_id, tenantId),
      c.env.DB.prepare(
        `INSERT INTO inventory_stock_movements (
           id, tenant_id, product_id, variant_id,
           sku_snapshot, product_name_snapshot, variant_label_snapshot,
           movement_type, qty_delta, qty_before, qty_after,
           unit_cost_cents_snapshot, reference_type, reference_id, notes, actor_user_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'restock', ?, ?, ?)`
      ).bind(
        movementId,
        tenantId,
        existing.product_id,
        variantId,
        existing.sku,
        existing.product_name,
        existing.variant_label,
        d.movement_type,
        d.qty_delta,
        prevStock,
        nextStock,
        nextUnitCost,
        variantId,
        d.notes.trim() ||
          (d.movement_type === 'restock'
            ? 'Reposición de inventario'
            : 'Ajuste manual de inventario'),
        user.userId
      ),
    ]);

    return c.json(
      {
        ok: true,
        movement_id: movementId,
        variant_id: variantId,
        qty_before: prevStock,
        qty_after: nextStock,
        unit_cost_cents: nextUnitCost,
      },
      201
    );
  }
);

profitabilityRoutes.get('/kardex', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const canSeeCosts =
    user.role === 'AGENCY_ADMIN' || user.role === 'CLIENT_OWNER';

  const variantId = c.req.query('variant_id')?.trim();
  const movementType = c.req.query('movement_type')?.trim();
  const q = c.req.query('q')?.trim().toLowerCase();
  const limit = Math.min(250, Math.max(10, Number(c.req.query('limit') ?? 120) || 120));

  const whereParts = ['m.tenant_id = ?'];
  const binds: unknown[] = [tenantId];

  if (variantId) {
    whereParts.push('m.variant_id = ?');
    binds.push(variantId);
  }
  if (movementType && movementType !== 'all') {
    whereParts.push('m.movement_type = ?');
    binds.push(movementType);
  }

  const [tenantRow, movesRes] = await Promise.all([
    c.env.DB.prepare('SELECT currency FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ currency: string }>(),
    c.env.DB.prepare(
      `SELECT m.*, u.name AS actor_name
       FROM inventory_stock_movements m
       LEFT JOIN users u ON u.id = m.actor_user_id
       WHERE ${whereParts.join(' AND ')}
       ORDER BY m.created_at DESC, m.rowid DESC
       LIMIT ?`
    )
      .bind(...binds, limit)
      .all<Record<string, unknown>>(),
  ]);

  let movements = movesRes.results.map((r) => ({
    id: String(r.id),
    product_id: String(r.product_id),
    variant_id: String(r.variant_id),
    sku: String(r.sku_snapshot),
    product_name: String(r.product_name_snapshot),
    variant_label: String(r.variant_label_snapshot),
    movement_type: String(r.movement_type),
    qty_delta: Number(r.qty_delta ?? 0),
    qty_before: Number(r.qty_before ?? 0),
    qty_after: Number(r.qty_after ?? 0),
    unit_cost_cents:
      canSeeCosts && r.unit_cost_cents_snapshot != null
        ? Number(r.unit_cost_cents_snapshot)
        : null,
    reference_type: r.reference_type ? String(r.reference_type) : null,
    reference_id: r.reference_id ? String(r.reference_id) : null,
    notes: String(r.notes ?? ''),
    actor_name: r.actor_name ? String(r.actor_name) : null,
    created_at: String(r.created_at),
  }));

  if (q) {
    movements = movements.filter((m) =>
      `${m.sku} ${m.product_name} ${m.variant_label} ${m.notes}`
        .toLowerCase()
        .includes(q)
    );
  }

  let totalIn = 0;
  let totalOut = 0;
  for (const m of movements) {
    if (m.qty_delta > 0) totalIn += m.qty_delta;
    else totalOut += Math.abs(m.qty_delta);
  }

  return c.json({
    currency: tenantRow?.currency ?? 'PEN',
    can_see_costs: canSeeCosts,
    summary: {
      movements_count: movements.length,
      total_in_qty: totalIn,
      total_out_qty: totalOut,
      net_delta_qty: totalIn - totalOut,
    },
    movements,
  });
});

profitabilityRoutes.get('/replenishment', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const canSeeCosts =
    user.role === 'AGENCY_ADMIN' || user.role === 'CLIENT_OWNER';
  const targetCoverDays = Math.min(
    90,
    Math.max(7, Number(c.req.query('cover_days') ?? 30) || 30)
  );
  const since30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);

  const [tenantRow, variantsRes, sales30dRes] = await Promise.all([
    c.env.DB.prepare('SELECT currency FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ currency: string }>(),
    c.env.DB.prepare(
      `SELECT pv.id, pv.product_id, pv.sku, pv.variant_label, pv.stock_qty,
              pv.low_stock_threshold, pv.unit_cost_cents,
              p.name AS product_name, p.category
       FROM product_variants pv
       JOIN products p ON p.id = pv.product_id AND p.tenant_id = pv.tenant_id
       WHERE pv.tenant_id = ? AND p.active = 1 AND pv.active = 1 AND p.track_inventory = 1
       ORDER BY pv.stock_qty ASC, pv.sku ASC`
    )
      .bind(tenantId)
      .all<{
        id: string;
        product_id: string;
        sku: string;
        variant_label: string;
        stock_qty: number;
        low_stock_threshold: number;
        unit_cost_cents: number;
        product_name: string;
        category: string;
      }>(),
    c.env.DB.prepare(
      `SELECT dosv.variant_id, COALESCE(SUM(dosv.quantity), 0) AS sold_30d
       FROM deal_offer_sale_variants dosv
       JOIN deal_offer_sales dos ON dos.id = dosv.deal_offer_sale_id AND dos.tenant_id = dosv.tenant_id
       JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
       WHERE dosv.tenant_id = ? AND d.deleted_at IS NULL AND d.status = 'won'
         AND dos.fulfillment_status IN ('pending', 'shipped', 'delivered')
         AND dos.sold_at >= ?
         AND dosv.variant_id IS NOT NULL
       GROUP BY dosv.variant_id`
    )
      .bind(tenantId, since30d)
      .all<{ variant_id: string; sold_30d: number }>(),
  ]);

  const soldMap = new Map(
    sales30dRes.results.map((r) => [r.variant_id, Number(r.sold_30d ?? 0)])
  );

  const suggestions = variantsRes.results
    .map((v) => {
      const stock = Number(v.stock_qty ?? 0);
      const threshold = Number(v.low_stock_threshold ?? 5);
      const sold30d = soldMap.get(v.id) ?? 0;
      const dailyVelocity = Math.round((sold30d / 30) * 100) / 100;
      const daysOfCover =
        dailyVelocity > 0 ? Math.max(0, Math.round(stock / dailyVelocity)) : null;

      const needsRestock =
        stock <= threshold || (daysOfCover !== null && daysOfCover <= 14);
      if (!needsRestock) return null;

      const targetByVelocity = Math.ceil(dailyVelocity * targetCoverDays);
      const targetByThreshold = Math.max(threshold * 2, 10);
      const targetQty = Math.max(targetByVelocity, targetByThreshold);
      const suggestedOrderQty = Math.max(1, targetQty - Math.max(0, stock));
      const unitCost = Number(v.unit_cost_cents ?? 0);
      const estCostCents = suggestedOrderQty * unitCost;
      const urgency: 'critical' | 'high' | 'medium' =
        stock <= 0 || (daysOfCover !== null && daysOfCover <= 5)
          ? 'critical'
          : stock <= threshold
            ? 'high'
            : 'medium';

      return {
        variant_id: v.id,
        product_id: v.product_id,
        sku: v.sku,
        product_name: v.product_name,
        variant_label: v.variant_label,
        category: v.category,
        stock_qty: stock,
        low_stock_threshold: threshold,
        sold_30d: sold30d,
        daily_velocity: dailyVelocity,
        days_of_cover: daysOfCover,
        suggested_order_qty: suggestedOrderQty,
        unit_cost_cents: canSeeCosts ? unitCost : null,
        estimated_restock_cost_cents: canSeeCosts ? estCostCents : null,
        urgency,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => {
      const rank = { critical: 0, high: 1, medium: 2 };
      return (
        rank[a.urgency] - rank[b.urgency] ||
        b.sold_30d - a.sold_30d ||
        a.stock_qty - b.stock_qty
      );
    });

  const totalUnitsToOrder = suggestions.reduce(
    (s, r) => s + r.suggested_order_qty,
    0
  );
  const totalCapitalCents = canSeeCosts
    ? suggestions.reduce(
        (s, r) => s + Number(r.estimated_restock_cost_cents ?? 0),
        0
      )
    : null;

  return c.json({
    currency: tenantRow?.currency ?? 'PEN',
    can_see_costs: canSeeCosts,
    cover_days: targetCoverDays,
    summary: {
      skus_to_restock: suggestions.length,
      critical_skus: suggestions.filter((s) => s.urgency === 'critical').length,
      total_units_to_order: totalUnitsToOrder,
      total_estimated_capital_cents: totalCapitalCents,
    },
    items: suggestions,
  });
});
