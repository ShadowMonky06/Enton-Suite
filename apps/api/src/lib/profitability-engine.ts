/**
 * Motor fiscal (IGV / Regímenes SUNAT Perú) y de Unit Economics para el módulo
 * Rentabilidad de Enton Suite:
 * - Cálculo exacto de Base Imponible, IGV Débito, Crédito Fiscal (compras con o sin factura)
 *   y Utilidad / CPA Máximo por Oferta.
 * - Soporte multi-nicho para las 5 modalidades de oferta (Unidad/Promo, Pack Fijo, Combo,
 *   Tramos por Cantidad y Pack Libre Mix & Match).
 */

export type TaxRegime = 'NRUS' | 'RER' | 'MYPE' | 'GENERAL' | 'EXEMPT';
export type OfferType =
  | 'single'
  | 'fixed_pack'
  | 'combo'
  | 'tiered_volume'
  | 'free_pack';
export type NichePreset =
  | 'fashion'
  | 'beauty'
  | 'food'
  | 'services'
  | 'retail'
  | 'custom';

export type CapiPurchaseTrigger = 'on_won' | 'on_delivered';

export interface TaxConfig {
  tax_regime: TaxRegime;
  igv_rate_pct: number;
  prices_include_igv: boolean;
  costs_include_igv: boolean;
  tax_configured: boolean;
  require_offer_on_won: boolean;
  niche_preset: NichePreset;
  manual_ad_spend_cents: number;
  auto_deliver_on_won: boolean;
  capi_purchase_trigger: CapiPurchaseTrigger;
}

export interface OfferTierRule {
  min_qty: number;
  max_qty: number | null;
  unit_price_cents: number;
}

export interface SaleFinancialBreakdown {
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
  max_cpa_cents: number;
  breakeven_roas: number;
  contribution_margin_pct: number;
}

export const TAX_REGIME_LABELS: Record<TaxRegime, string> = {
  NRUS: 'Nuevo RUS (sin IGV por venta)',
  RER: 'Régimen Especial (RER · IGV 18%)',
  MYPE: 'Régimen MYPE Tributario (IGV 18%)',
  GENERAL: 'Régimen General (IGV 18%)',
  EXEMPT: 'Exonerado / Sin IGV',
};

export function normalizeTaxRegime(raw: string | null | undefined): TaxRegime {
  const up = String(raw || 'MYPE').toUpperCase();
  if (
    up === 'NRUS' ||
    up === 'RER' ||
    up === 'MYPE' ||
    up === 'GENERAL' ||
    up === 'EXEMPT'
  ) {
    return up;
  }
  return 'MYPE';
}

export function normalizeNichePreset(
  raw: string | null | undefined
): NichePreset {
  const low = String(raw || 'fashion').toLowerCase();
  if (
    low === 'fashion' ||
    low === 'beauty' ||
    low === 'food' ||
    low === 'services' ||
    low === 'retail' ||
    low === 'custom'
  ) {
    return low;
  }
  return 'fashion';
}

export function regimeAppliesIgv(regime: TaxRegime, igvRatePct: number): boolean {
  if (igvRatePct <= 0) return false;
  return regime === 'RER' || regime === 'MYPE' || regime === 'GENERAL';
}

/**
 * Calcula los números fiscales y financieros exactos de una venta o de una oferta unitaria.
 * - En NRUS / EXEMPT: no descuenta IGV sobre ventas; utilidad = PVP - COGS - Envío - Comisiones.
 * - En RER / MYPE / GENERAL:
 *   - Si prices_include_igv=true: Base Venta = PVP / (1 + igv), IGV Venta = PVP - Base Venta.
 *   - Si costs_include_igv=true (compras con factura): COGS neto = COGS / (1 + igv),
 *     Crédito fiscal = COGS - COGS neto, IGV neto SUNAT = max(0, IGV Venta - Crédito fiscal).
 *   - Si costs_include_igv=false (compras sin factura): Crédito fiscal = 0,
 *     COGS neto = COGS completo e IGV neto SUNAT = IGV Venta completo.
 */
export function computeSaleFinancials(params: {
  grossRevenueCents: number;
  cogsGrossCents: number;
  shippingCents: number;
  paymentFeePct: number;
  salesCommissionPct: number;
  tax: Pick<
    TaxConfig,
    'tax_regime' | 'igv_rate_pct' | 'prices_include_igv' | 'costs_include_igv'
  >;
}): SaleFinancialBreakdown {
  const grossRevenue = Math.max(0, Math.round(params.grossRevenueCents || 0));
  const cogsGross = Math.max(0, Math.round(params.cogsGrossCents || 0));
  const shipping = Math.max(0, Math.round(params.shippingCents || 0));
  const totalCommPct =
    Math.max(0, Number(params.paymentFeePct || 0)) +
    Math.max(0, Number(params.salesCommissionPct || 0));
  const commission = Math.round((grossRevenue * totalCommPct) / 100);

  const appliesIgv = regimeAppliesIgv(
    params.tax.tax_regime,
    Number(params.tax.igv_rate_pct || 0)
  );
  const rate = Math.max(0, Number(params.tax.igv_rate_pct || 0)) / 100;

  let netRevenue = grossRevenue;
  let igvSales = 0;
  let cogsNet = cogsGross;
  let igvCredit = 0;
  let igvNetPayable = 0;

  if (appliesIgv && rate > 0) {
    if (params.tax.prices_include_igv) {
      netRevenue = Math.round(grossRevenue / (1 + rate));
      igvSales = grossRevenue - netRevenue;
    } else {
      netRevenue = grossRevenue;
      igvSales = Math.round(grossRevenue * rate);
    }

    if (params.tax.costs_include_igv) {
      cogsNet = Math.round(cogsGross / (1 + rate));
      igvCredit = cogsGross - cogsNet;
    } else {
      cogsNet = cogsGross;
      igvCredit = 0;
    }

    igvNetPayable = Math.max(0, igvSales - igvCredit);
  }

  // Margen de contribución real tras IGV, COGS, envío y comisiones (= CPA Máximo aguantable)
  const contributionMargin =
    netRevenue - cogsNet - shipping - commission;
  const maxCpa = Math.max(0, contributionMargin);
  const breakevenRoas =
    maxCpa > 0 ? Math.round((grossRevenue / maxCpa) * 100) / 100 : 0;
  const marginPct =
    netRevenue > 0
      ? Math.round((contributionMargin / netRevenue) * 1000) / 10
      : 0;

  return {
    gross_revenue_cents: grossRevenue,
    net_revenue_cents: netRevenue,
    igv_sales_cents: igvSales,
    igv_credit_cents: igvCredit,
    igv_net_payable_cents: igvNetPayable,
    cogs_gross_cents: cogsGross,
    cogs_net_cents: cogsNet,
    shipping_cents: shipping,
    commission_cents: commission,
    contribution_margin_cents: contributionMargin,
    max_cpa_cents: maxCpa,
    breakeven_roas: breakevenRoas,
    contribution_margin_pct: marginPct,
  };
}

/**
 * Resuelve el precio unitario de una oferta de precio variable por tramos (tiered_volume).
 */
export function resolveTieredUnitPriceCents(
  tiers: OfferTierRule[],
  totalUnits: number,
  fallbackPriceCents: number
): number {
  if (!Array.isArray(tiers) || tiers.length === 0) {
    return fallbackPriceCents;
  }
  const sorted = [...tiers].sort((a, b) => a.min_qty - b.min_qty);
  for (const tier of sorted) {
    const meetsMin = totalUnits >= tier.min_qty;
    const meetsMax = tier.max_qty == null || totalUnits <= tier.max_qty;
    if (meetsMin && meetsMax) {
      return Math.max(0, Math.round(tier.unit_price_cents));
    }
  }
  // Si supera el último tramo, aplica el último tramo más alto
  const last = sorted[sorted.length - 1];
  if (last && totalUnits >= last.min_qty) {
    return Math.max(0, Math.round(last.unit_price_cents));
  }
  return fallbackPriceCents;
}

export async function loadTenantTaxConfig(
  db: D1Database,
  tenantId: string
): Promise<TaxConfig> {
  const row = await db
    .prepare(
      `SELECT tax_regime, igv_rate_pct, prices_include_igv, costs_include_igv,
              tax_configured, require_offer_on_won, niche_preset, manual_ad_spend_cents,
              auto_deliver_on_won, capi_purchase_trigger
       FROM tenant_settings WHERE tenant_id = ?`
    )
    .bind(tenantId)
    .first<Record<string, unknown>>();

  const rawTrigger = String(row?.capi_purchase_trigger ?? 'on_won');
  return {
    tax_regime: normalizeTaxRegime(row?.tax_regime as string | undefined),
    igv_rate_pct: Number(row?.igv_rate_pct ?? 18),
    prices_include_igv: Number(row?.prices_include_igv ?? 1) === 1,
    costs_include_igv: Number(row?.costs_include_igv ?? 1) === 1,
    tax_configured: Number(row?.tax_configured ?? 0) === 1,
    require_offer_on_won: Number(row?.require_offer_on_won ?? 1) === 1,
    niche_preset: normalizeNichePreset(row?.niche_preset as string | undefined),
    manual_ad_spend_cents: Number(row?.manual_ad_spend_cents ?? 0),
    auto_deliver_on_won: Number(row?.auto_deliver_on_won ?? 1) === 1,
    capi_purchase_trigger:
      rawTrigger === 'on_delivered' ? 'on_delivered' : 'on_won',
  };
}
