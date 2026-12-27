/**
 * Motor atómico de registro de Ofertas + Variantes al cerrar un negocio (Ganado):
 * - Valida las 5 modalidades de oferta (incluyendo Pack Libre Mix & Match).
 * - Congela snapshot inmutable de precio, régimen/IGV, COGS real por variante,
 *   envío, comisiones y atribución ctwa_ad_id del contacto.
 * - Descuenta stock por variante exacta en product_variants (cuando track_inventory = 1)
 *   y revierte stock automáticamente si el negocio sale de Ganado.
 */

import { z } from 'zod';
import { createId } from './ids';
import {
  computeSaleFinancials,
  loadTenantTaxConfig,
  OfferTierRule,
  OfferType,
  resolveTieredUnitPriceCents,
} from './profitability-engine';
import type { UserRole } from '../types/env';

export const wonSaleVariantSchema = z.object({
  variant_id: z.string().min(1),
  quantity: z.number().int().min(1).max(10_000),
});

export const wonSaleLineSchema = z.object({
  offer_id: z.string().min(1),
  quantity_packs: z.number().int().min(1).max(1_000).default(1),
  override_gross_revenue_cents: z
    .number()
    .int()
    .min(0)
    .max(100_000_000)
    .nullable()
    .optional(),
  shipping_cents: z
    .number()
    .int()
    .min(0)
    .max(10_000_000)
    .nullable()
    .optional(),
  variants: z.array(wonSaleVariantSchema).max(100).default([]),
});

export const wonSalePayloadSchema = z.object({
  items: z
    .array(wonSaleLineSchema)
    .min(1, 'Debes registrar al menos una oferta vendida.')
    .max(30, 'Máximo 30 líneas de oferta por cierre.'),
});

export type WonSalePayload = z.infer<typeof wonSalePayloadSchema>;

interface OfferRow {
  id: string;
  code: string;
  name: string;
  offer_type: OfferType;
  sale_price_cents: number;
  required_qty: number;
  free_pack_scope: 'all' | 'categories' | 'products';
  free_pack_categories_json: string;
  free_pack_product_ids_json: string;
  tiers_json: string;
  allow_price_override: number;
  min_margin_pct: number;
  estimated_shipping_cents: number;
  payment_fee_pct: number;
  sales_commission_pct: number;
  active: number;
}

interface OfferComponentRow {
  id: string;
  offer_id: string;
  product_id: string;
  variant_id: string | null;
  quantity: number;
}

interface VariantJoinedRow {
  id: string;
  product_id: string;
  sku: string;
  variant_label: string;
  unit_price_cents: number | null;
  unit_cost_cents: number;
  stock_qty: number;
  active: number;
  product_name: string;
  product_category: string;
  product_packaging_cost_cents: number;
  product_track_inventory: number;
  product_active: number;
}

export class OfferSaleValidationError extends Error {
  status: number;
  code: string;
  constructor(message: string, code = 'INVALID_OFFER_SALE', status = 400) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface PreparedWonSale {
  statements: D1PreparedStatement[];
  totalGrossRevenueCents: number;
  totalContributionMarginCents: number;
  totalUnits: number;
  summaryLines: string[];
  saleIds: string[];
  trackingTokens: string[];
}

export async function shouldRequireOfferOnWon(
  db: D1Database,
  tenantId: string,
  enabledModules: string[],
  activeAddons: string[],
  activeExtensions: string[]
): Promise<boolean> {
  const hasProfitability =
    enabledModules.includes('profitability') ||
    activeAddons.includes('addon_profitability') ||
    activeExtensions.includes('ext_entongrowth');
  if (!hasProfitability) return false;

  const [settingsRow, activeOffersRow] = await Promise.all([
    db
      .prepare(`SELECT require_offer_on_won FROM tenant_settings WHERE tenant_id = ?`)
      .bind(tenantId)
      .first<{ require_offer_on_won: number }>(),
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM sales_offers WHERE tenant_id = ? AND active = 1`)
      .bind(tenantId)
      .first<{ cnt: number }>(),
  ]);

  const requireFlag = Number(settingsRow?.require_offer_on_won ?? 1) === 1;
  return requireFlag && Number(activeOffersRow?.cnt ?? 0) > 0;
}

export async function prepareWonSaleStatements(params: {
  db: D1Database;
  tenantId: string;
  dealId: string;
  contactId: string | null;
  dealSource: string;
  payload: WonSalePayload;
  deductStock: boolean;
  soldAtIso?: string;
  actorRole?: UserRole;
}): Promise<PreparedWonSale> {
  const { db, tenantId, dealId, contactId, dealSource, payload, deductStock } = params;
  const soldAt =
    params.soldAtIso || new Date().toISOString().replace('T', ' ').slice(0, 19);

  const [taxConfig, contactAttr] = await Promise.all([
    loadTenantTaxConfig(db, tenantId),
    contactId
      ? db
          .prepare(
            `SELECT ctwa_ad_id, utm_campaign, source FROM contacts WHERE id = ? AND tenant_id = ?`
          )
          .bind(contactId, tenantId)
          .first<{
            ctwa_ad_id: string | null;
            utm_campaign: string | null;
            source: string | null;
          }>()
      : Promise.resolve(null),
  ]);

  const statements: D1PreparedStatement[] = [];
  const summaryLines: string[] = [];
  const saleIds: string[] = [];
  const trackingTokens: string[] = [];
  let totalGrossRevenueCents = 0;
  let totalContributionMarginCents = 0;
  let totalUnits = 0;

  // Acumulador de deducciones de stock para sincronizar producto padre y Kárdex exacto
  const productIdsTouched = new Set<string>();
  const runningStockMap = new Map<string, number>();

  for (const line of payload.items) {
    const offer = await db
      .prepare(`SELECT * FROM sales_offers WHERE id = ? AND tenant_id = ?`)
      .bind(line.offer_id, tenantId)
      .first<OfferRow>();

    if (!offer || Number(offer.active) !== 1) {
      throw new OfferSaleValidationError(
        `La oferta seleccionada no existe o está inactiva.`,
        'OFFER_NOT_FOUND',
        404
      );
    }

    const { results: components } = await db
      .prepare(
        `SELECT id, offer_id, product_id, variant_id, quantity
         FROM sales_offer_components
         WHERE tenant_id = ? AND offer_id = ?
         ORDER BY position ASC`
      )
      .bind(tenantId, offer.id)
      .all<OfferComponentRow>();

    // Resolver variantes solicitadas (si el componente tiene variante fija y no enviaron variantes, autocompletar)
    let requestedVariants = line.variants.filter((v) => v.quantity > 0);
    if (requestedVariants.length === 0 && components.length > 0) {
      const allPinned = components.every((cmp) => Boolean(cmp.variant_id));
      if (allPinned) {
        requestedVariants = components.map((cmp) => ({
          variant_id: cmp.variant_id!,
          quantity: cmp.quantity * line.quantity_packs,
        }));
      } else {
        // Si un producto solo tiene 1 variante activa, resolverla automáticamente
        const autoFilled: Array<{ variant_id: string; quantity: number }> = [];
        let canAuto = true;
        for (const cmp of components) {
          if (cmp.variant_id) {
            autoFilled.push({
              variant_id: cmp.variant_id,
              quantity: cmp.quantity * line.quantity_packs,
            });
          } else {
            const { results: prodVars } = await db
              .prepare(
                `SELECT id FROM product_variants
                 WHERE tenant_id = ? AND product_id = ? AND active = 1
                 LIMIT 2`
              )
              .bind(tenantId, cmp.product_id)
              .all<{ id: string }>();
            if (prodVars.length === 1) {
              autoFilled.push({
                variant_id: prodVars[0].id,
                quantity: cmp.quantity * line.quantity_packs,
              });
            } else {
              canAuto = false;
              break;
            }
          }
        }
        if (canAuto && autoFilled.length > 0) {
          requestedVariants = autoFilled;
        }
      }
    }

    if (requestedVariants.length === 0) {
      throw new OfferSaleValidationError(
        `Debes elegir las variantes exactas (ej. color/talla) para la oferta "${offer.name}".`,
        'VARIANTS_REQUIRED',
        422
      );
    }

    // Fusionar variantes repetidas en la misma línea
    const mergedVariantQty = new Map<string, number>();
    for (const v of requestedVariants) {
      mergedVariantQty.set(
        v.variant_id,
        (mergedVariantQty.get(v.variant_id) ?? 0) + v.quantity
      );
    }
    const uniqueVariantIds = Array.from(mergedVariantQty.keys());

    const placeholders = uniqueVariantIds.map(() => '?').join(', ');
    const { results: variantRows } = await db
      .prepare(
        `SELECT pv.id, pv.product_id, pv.sku, pv.variant_label,
                pv.unit_price_cents, pv.unit_cost_cents, pv.stock_qty, pv.active,
                p.name AS product_name, p.category AS product_category,
                p.packaging_cost_cents AS product_packaging_cost_cents,
                p.track_inventory AS product_track_inventory,
                p.active AS product_active
         FROM product_variants pv
         JOIN products p ON p.id = pv.product_id AND p.tenant_id = pv.tenant_id
         WHERE pv.tenant_id = ? AND pv.id IN (${placeholders})`
      )
      .bind(tenantId, ...uniqueVariantIds)
      .all<VariantJoinedRow>();

    if (variantRows.length !== uniqueVariantIds.length) {
      throw new OfferSaleValidationError(
        `Una o más variantes seleccionadas no pertenecen a esta empresa o no existen.`,
        'VARIANT_NOT_FOUND',
        400
      );
    }

    const variantMap = new Map(variantRows.map((r) => [r.id, r]));
    const selectedQtyTotal = Array.from(mergedVariantQty.values()).reduce(
      (sum, q) => sum + q,
      0
    );

    // Validación estricta por modalidad de oferta
    const allowedCats = JSON.parse(offer.free_pack_categories_json || '[]') as string[];
    const allowedProdIds = JSON.parse(
      offer.free_pack_product_ids_json || '[]'
    ) as string[];
    const tiers = JSON.parse(offer.tiers_json || '[]') as OfferTierRule[];

    if (offer.offer_type === 'free_pack') {
      const expectedUnits = offer.required_qty * line.quantity_packs;
      if (selectedQtyTotal !== expectedUnits) {
        throw new OfferSaleValidationError(
          `El Pack Libre "${offer.name}" exige elegir exactamente ${expectedUnits} unidad(es) (elegiste ${selectedQtyTotal}).`,
          'FREE_PACK_QTY_MISMATCH',
          422
        );
      }
      for (const vr of variantRows) {
        if (
          offer.free_pack_scope === 'categories' &&
          allowedCats.length > 0 &&
          !allowedCats.includes(vr.product_category)
        ) {
          throw new OfferSaleValidationError(
            `"${vr.product_name}" (${vr.product_category}) no pertenece a las categorías permitidas del Pack Libre "${offer.name}".`,
            'VARIANT_OUT_OF_SCOPE',
            422
          );
        }
        if (
          offer.free_pack_scope === 'products' &&
          allowedProdIds.length > 0 &&
          !allowedProdIds.includes(vr.product_id)
        ) {
          throw new OfferSaleValidationError(
            `"${vr.product_name}" no está incluido en los productos elegibles del Pack Libre "${offer.name}".`,
            'VARIANT_OUT_OF_SCOPE',
            422
          );
        }
      }
    } else if (offer.offer_type === 'combo') {
      for (const cmp of components) {
        const expectedForProd = cmp.quantity * line.quantity_packs;
        const actualForProd = variantRows
          .filter((vr) => vr.product_id === cmp.product_id)
          .reduce((sum, vr) => sum + (mergedVariantQty.get(vr.id) ?? 0), 0);
        if (actualForProd !== expectedForProd) {
          throw new OfferSaleValidationError(
            `El combo "${offer.name}" requiere ${expectedForProd} unidad(es) de cada producto componente (faltan o sobran unidades).`,
            'COMBO_QTY_MISMATCH',
            422
          );
        }
      }
    } else if (offer.offer_type === 'fixed_pack') {
      const expectedUnits = offer.required_qty * line.quantity_packs;
      if (selectedQtyTotal !== expectedUnits) {
        throw new OfferSaleValidationError(
          `El pack "${offer.name}" requiere ${expectedUnits} unidad(es) seleccionadas (elegiste ${selectedQtyTotal}).`,
          'FIXED_PACK_QTY_MISMATCH',
          422
        );
      }
      if (components.length > 0) {
        const allowedCmpProds = new Set(components.map((c) => c.product_id));
        for (const vr of variantRows) {
          if (!allowedCmpProds.has(vr.product_id)) {
            throw new OfferSaleValidationError(
              `"${vr.product_name}" no corresponde al producto del pack "${offer.name}".`,
              'VARIANT_OUT_OF_SCOPE',
              422
            );
          }
        }
      }
    } else if (offer.offer_type === 'single') {
      const expectedUnits =
        (components[0]?.quantity ?? offer.required_qty ?? 1) * line.quantity_packs;
      if (selectedQtyTotal !== expectedUnits) {
        throw new OfferSaleValidationError(
          `La oferta "${offer.name}" requiere ${expectedUnits} unidad(es) (elegiste ${selectedQtyTotal}).`,
          'SINGLE_QTY_MISMATCH',
          422
        );
      }
      if (components.length > 0) {
        const allowedCmpProds = new Set(components.map((c) => c.product_id));
        for (const vr of variantRows) {
          if (!allowedCmpProds.has(vr.product_id)) {
            throw new OfferSaleValidationError(
              `"${vr.product_name}" no corresponde a la oferta "${offer.name}".`,
              'VARIANT_OUT_OF_SCOPE',
              422
            );
          }
        }
      }
    } else if (offer.offer_type === 'tiered_volume') {
      if (components.length > 0) {
        const allowedCmpProds = new Set(components.map((c) => c.product_id));
        for (const vr of variantRows) {
          if (!allowedCmpProds.has(vr.product_id)) {
            throw new OfferSaleValidationError(
              `"${vr.product_name}" no corresponde a la oferta por volumen "${offer.name}".`,
              'VARIANT_OUT_OF_SCOPE',
              422
            );
          }
        }
      } else if (
        offer.free_pack_scope === 'products' &&
        allowedProdIds.length > 0
      ) {
        for (const vr of variantRows) {
          if (!allowedProdIds.includes(vr.product_id)) {
            throw new OfferSaleValidationError(
              `"${vr.product_name}" no está habilitado para "${offer.name}".`,
              'VARIANT_OUT_OF_SCOPE',
              422
            );
          }
        }
      }
    }

    // Cálculo de ingreso bruto congelado
    let computedGrossRevenueCents = offer.sale_price_cents * line.quantity_packs;
    if (offer.offer_type === 'tiered_volume') {
      const tierUnitPrice = resolveTieredUnitPriceCents(
        tiers,
        selectedQtyTotal,
        offer.sale_price_cents
      );
      computedGrossRevenueCents = tierUnitPrice * selectedQtyTotal;
    }

    const finalGrossRevenueCents =
      line.override_gross_revenue_cents != null &&
      Number(offer.allow_price_override) === 1
        ? line.override_gross_revenue_cents
        : computedGrossRevenueCents;

    // COGS exacto sumando cada variante elegida + empaque por unidad
    let cogsGrossCents = 0;
    const variantSnapshots: Array<{
      variant: VariantJoinedRow;
      qty: number;
      unitCostCents: number;
      lineCostCents: number;
    }> = [];

    for (const [variantId, qty] of mergedVariantQty.entries()) {
      const vr = variantMap.get(variantId)!;
      const effectiveUnitCost =
        Number(vr.unit_cost_cents || 0) +
        Number(vr.product_packaging_cost_cents || 0);
      const lineCost = effectiveUnitCost * qty;
      cogsGrossCents += lineCost;
      variantSnapshots.push({
        variant: vr,
        qty,
        unitCostCents: effectiveUnitCost,
        lineCostCents: lineCost,
      });
    }

    const shippingCents =
      line.shipping_cents != null && params.actorRole !== 'CLIENT_MEMBER'
        ? line.shipping_cents
        : Number(offer.estimated_shipping_cents || 0) * line.quantity_packs;

    const fin = computeSaleFinancials({
      grossRevenueCents: finalGrossRevenueCents,
      cogsGrossCents,
      shippingCents,
      paymentFeePct: Number(offer.payment_fee_pct || 0),
      salesCommissionPct: Number(offer.sales_commission_pct || 0),
      tax: taxConfig,
    });

    if (
      params.actorRole === 'CLIENT_MEMBER' &&
      line.override_gross_revenue_cents != null &&
      Number(offer.allow_price_override) === 1
    ) {
      if (finalGrossRevenueCents <= 0 && computedGrossRevenueCents > 0) {
        throw new OfferSaleValidationError(
          'Un asesor no puede dejar el precio final en 0.',
          'PRICE_OVERRIDE_FORBIDDEN',
          422
        );
      }
      if (
        Number(offer.min_margin_pct || 0) > 0 &&
        fin.contribution_margin_pct < Number(offer.min_margin_pct)
      ) {
        throw new OfferSaleValidationError(
          `El precio modificado está por debajo del margen mínimo permitido (${offer.min_margin_pct}%).`,
          'BELOW_MIN_MARGIN',
          422
        );
      }
    }

    const saleId = createId('dos');
    const trackingToken = createId('trk');
    saleIds.push(saleId);
    trackingTokens.push(trackingToken);
    totalGrossRevenueCents += fin.gross_revenue_cents;
    totalContributionMarginCents += fin.contribution_margin_cents;
    totalUnits += selectedQtyTotal;

    const variantSummary = variantSnapshots
      .map((vs) => `${vs.qty}× ${vs.variant.product_name} (${vs.variant.variant_label})`)
      .join(', ');
    summaryLines.push(`${line.quantity_packs}× ${offer.name}: ${variantSummary}`);

    const initialFulfillmentStatus = taxConfig.auto_deliver_on_won
      ? 'delivered'
      : 'pending';
    const initialDeliveredAt =
      initialFulfillmentStatus === 'delivered' ? soldAt : null;

    statements.push(
      db
        .prepare(
          `INSERT INTO deal_offer_sales (
             id, tenant_id, deal_id, offer_id,
             offer_code_snapshot, offer_name_snapshot, offer_type_snapshot,
             quantity_packs, total_units,
             gross_revenue_cents, net_revenue_cents,
             igv_sales_cents, igv_credit_cents, igv_net_payable_cents,
             cogs_gross_cents, cogs_net_cents,
             shipping_cents, commission_cents, contribution_margin_cents,
             tax_regime_snapshot, igv_rate_snapshot, costs_include_igv_snapshot,
             fulfillment_status, delivered_at, stock_deducted,
             ctwa_ad_id_snapshot, utm_campaign_snapshot, source_snapshot, sold_at, tracking_token
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          saleId,
          tenantId,
          dealId,
          offer.id,
          offer.code,
          offer.name,
          offer.offer_type,
          line.quantity_packs,
          selectedQtyTotal,
          fin.gross_revenue_cents,
          fin.net_revenue_cents,
          fin.igv_sales_cents,
          fin.igv_credit_cents,
          fin.igv_net_payable_cents,
          fin.cogs_gross_cents,
          fin.cogs_net_cents,
          fin.shipping_cents,
          fin.commission_cents,
          fin.contribution_margin_cents,
          taxConfig.tax_regime,
          taxConfig.igv_rate_pct,
          taxConfig.costs_include_igv ? 1 : 0,
          initialFulfillmentStatus,
          initialDeliveredAt,
          deductStock ? 1 : 0,
          contactAttr?.ctwa_ad_id?.trim() || null,
          contactAttr?.utm_campaign?.trim() || null,
          dealSource || contactAttr?.source || 'MANUAL',
          soldAt,
          trackingToken
        )
    );

    for (const vs of variantSnapshots) {
      const shouldDeductVariant =
        deductStock && Number(vs.variant.product_track_inventory) === 1;
      statements.push(
        db
          .prepare(
            `INSERT INTO deal_offer_sale_variants (
               id, tenant_id, deal_offer_sale_id, deal_id,
               product_id, variant_id, sku_snapshot,
               product_name_snapshot, variant_label_snapshot,
               quantity, unit_cost_cents_snapshot, line_cost_cents_snapshot, stock_deducted
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            createId('dosv'),
            tenantId,
            saleId,
            dealId,
            vs.variant.product_id,
            vs.variant.id,
            vs.variant.sku,
            vs.variant.product_name,
            vs.variant.variant_label,
            vs.qty,
            vs.unitCostCents,
            vs.lineCostCents,
            shouldDeductVariant ? 1 : 0
          )
      );

      if (shouldDeductVariant) {
        productIdsTouched.add(vs.variant.product_id);
        const qtyBefore =
          runningStockMap.get(vs.variant.id) ?? Number(vs.variant.stock_qty ?? 0);
        const qtyAfter = qtyBefore - vs.qty;
        runningStockMap.set(vs.variant.id, qtyAfter);

        statements.push(
          db
            .prepare(
              `UPDATE product_variants
               SET stock_qty = stock_qty - ?, updated_at = datetime('now')
               WHERE id = ? AND tenant_id = ?`
            )
            .bind(vs.qty, vs.variant.id, tenantId),
          db
            .prepare(
              `INSERT INTO inventory_stock_movements (
                 id, tenant_id, product_id, variant_id,
                 sku_snapshot, product_name_snapshot, variant_label_snapshot,
                 movement_type, qty_delta, qty_before, qty_after,
                 unit_cost_cents_snapshot, reference_type, reference_id, notes
               ) VALUES (?, ?, ?, ?, ?, ?, ?, 'sale_won', ?, ?, ?, ?, 'deal', ?, ?)`
            )
            .bind(
              createId('stk'),
              tenantId,
              vs.variant.product_id,
              vs.variant.id,
              vs.variant.sku,
              vs.variant.product_name,
              vs.variant.variant_label,
              -vs.qty,
              qtyBefore,
              qtyAfter,
              vs.unitCostCents,
              dealId,
              `Venta cerrada: ${offer.name}`
            )
        );
      }
    }
  }

  for (const prodId of productIdsTouched) {
    statements.push(
      db
        .prepare(
          `UPDATE products
           SET stock_qty = COALESCE((
                 SELECT SUM(stock_qty) FROM product_variants
                 WHERE product_id = ? AND tenant_id = ? AND active = 1
               ), 0),
               updated_at = datetime('now')
           WHERE id = ? AND tenant_id = ?`
        )
        .bind(prodId, tenantId, prodId, tenantId)
    );
  }

  return {
    statements,
    totalGrossRevenueCents,
    totalContributionMarginCents,
    totalUnits,
    summaryLines,
    saleIds,
    trackingTokens,
  };
}

/**
 * Revierte el stock de variantes cuando un negocio previamente Ganado vuelve a Abierto o Perdido.
 */
export async function buildRevertStockStatementsForDeal(
  db: D1Database,
  tenantId: string,
  dealId: string
): Promise<D1PreparedStatement[]> {
  const { results: deductedVariants } = await db
    .prepare(
      `SELECT dosv.id, dosv.product_id, dosv.variant_id, dosv.quantity,
              dosv.sku_snapshot, dosv.product_name_snapshot, dosv.variant_label_snapshot,
              dosv.unit_cost_cents_snapshot,
              pv.stock_qty AS current_stock_qty
       FROM deal_offer_sale_variants dosv
       LEFT JOIN product_variants pv ON pv.id = dosv.variant_id AND pv.tenant_id = dosv.tenant_id
       WHERE dosv.tenant_id = ? AND dosv.deal_id = ? AND dosv.stock_deducted = 1`
    )
    .bind(tenantId, dealId)
    .all<{
      id: string;
      product_id: string | null;
      variant_id: string | null;
      quantity: number;
      sku_snapshot: string;
      product_name_snapshot: string;
      variant_label_snapshot: string;
      unit_cost_cents_snapshot: number;
      current_stock_qty: number | null;
    }>();

  if (deductedVariants.length === 0) {
    return [
      db
        .prepare(
          `UPDATE deal_offer_sales
           SET fulfillment_status = 'cancelled', stock_deducted = 0
           WHERE tenant_id = ? AND deal_id = ? AND fulfillment_status != 'cancelled'`
        )
        .bind(tenantId, dealId),
    ];
  }

  const stmts: D1PreparedStatement[] = [];
  const touchedProducts = new Set<string>();
  const runningStock = new Map<string, number>();

  for (const v of deductedVariants) {
    if (v.variant_id && v.product_id && v.current_stock_qty != null) {
      const before = runningStock.get(v.variant_id) ?? Number(v.current_stock_qty);
      const after = before + v.quantity;
      runningStock.set(v.variant_id, after);
      stmts.push(
        db
          .prepare(
            `UPDATE product_variants
             SET stock_qty = stock_qty + ?, updated_at = datetime('now')
             WHERE id = ? AND tenant_id = ?`
          )
          .bind(v.quantity, v.variant_id, tenantId),
        db
          .prepare(
            `INSERT INTO inventory_stock_movements (
               id, tenant_id, product_id, variant_id,
               sku_snapshot, product_name_snapshot, variant_label_snapshot,
               movement_type, qty_delta, qty_before, qty_after,
               unit_cost_cents_snapshot, reference_type, reference_id, notes
             ) VALUES (?, ?, ?, ?, ?, ?, ?, 'sale_reverted', ?, ?, ?, ?, 'deal', ?, ?)`
          )
          .bind(
            createId('stk'),
            tenantId,
            v.product_id,
            v.variant_id,
            v.sku_snapshot,
            v.product_name_snapshot,
            v.variant_label_snapshot,
            v.quantity,
            before,
            after,
            Number(v.unit_cost_cents_snapshot ?? 0),
            dealId,
            'Venta ganada revertida (negocio reabierto o perdido)'
          )
      );
    } else if (v.variant_id) {
      stmts.push(
        db
          .prepare(
            `UPDATE product_variants
             SET stock_qty = stock_qty + ?, updated_at = datetime('now')
             WHERE id = ? AND tenant_id = ?`
          )
          .bind(v.quantity, v.variant_id, tenantId)
      );
    }
    if (v.product_id) {
      touchedProducts.add(v.product_id);
    }
  }

  stmts.push(
    db
      .prepare(
        `UPDATE deal_offer_sale_variants
         SET stock_deducted = 0
         WHERE tenant_id = ? AND deal_id = ? AND stock_deducted = 1`
      )
      .bind(tenantId, dealId),
    db
      .prepare(
        `UPDATE deal_offer_sales
         SET fulfillment_status = 'cancelled', stock_deducted = 0
         WHERE tenant_id = ? AND deal_id = ?`
      )
      .bind(tenantId, dealId)
  );

  for (const prodId of touchedProducts) {
    stmts.push(
      db
        .prepare(
          `UPDATE products
           SET stock_qty = COALESCE((
                 SELECT SUM(stock_qty) FROM product_variants
                 WHERE product_id = ? AND tenant_id = ? AND active = 1
               ), 0),
               updated_at = datetime('now')
           WHERE id = ? AND tenant_id = ?`
        )
        .bind(prodId, tenantId, prodId, tenantId)
    );
  }

  return stmts;
}

/**
 * Restaura o vuelve a descontar stock de las variantes exactas de una venta de oferta
 * al marcarla como `returned` (devuelve stock) o recuperarla de `returned` a `shipped/delivered`.
 */
export async function buildFulfillmentStockToggleStatements(
  db: D1Database,
  tenantId: string,
  saleId: string,
  mode: 'restore' | 'deduct',
  actorUserId?: string | null
): Promise<D1PreparedStatement[]> {
  const { results: rows } = await db
    .prepare(
      `SELECT dosv.id, dosv.product_id, dosv.variant_id, dosv.quantity, dosv.stock_deducted,
              dosv.sku_snapshot, dosv.product_name_snapshot, dosv.variant_label_snapshot,
              dosv.unit_cost_cents_snapshot,
              pv.stock_qty AS current_stock_qty,
              COALESCE(p.track_inventory, 1) AS track_inventory
       FROM deal_offer_sale_variants dosv
       LEFT JOIN product_variants pv ON pv.id = dosv.variant_id AND pv.tenant_id = dosv.tenant_id
       LEFT JOIN products p ON p.id = dosv.product_id AND p.tenant_id = dosv.tenant_id
       WHERE dosv.tenant_id = ? AND dosv.deal_offer_sale_id = ?`
    )
    .bind(tenantId, saleId)
    .all<{
      id: string;
      product_id: string | null;
      variant_id: string | null;
      quantity: number;
      stock_deducted: number;
      sku_snapshot: string;
      product_name_snapshot: string;
      variant_label_snapshot: string;
      unit_cost_cents_snapshot: number;
      current_stock_qty: number | null;
      track_inventory: number;
    }>();

  const stmts: D1PreparedStatement[] = [];
  const touchedProducts = new Set<string>();
  const runningStock = new Map<string, number>();

  for (const row of rows) {
    if (mode === 'restore' && Number(row.stock_deducted) === 1) {
      if (row.variant_id) {
        stmts.push(
          db
            .prepare(
              `UPDATE product_variants
               SET stock_qty = stock_qty + ?, updated_at = datetime('now')
               WHERE id = ? AND tenant_id = ?`
            )
            .bind(row.quantity, row.variant_id, tenantId)
        );
        if (row.product_id && row.current_stock_qty != null) {
          const before =
            runningStock.get(row.variant_id) ?? Number(row.current_stock_qty);
          const after = before + row.quantity;
          runningStock.set(row.variant_id, after);
          stmts.push(
            db
              .prepare(
                `INSERT INTO inventory_stock_movements (
                   id, tenant_id, product_id, variant_id,
                   sku_snapshot, product_name_snapshot, variant_label_snapshot,
                   movement_type, qty_delta, qty_before, qty_after,
                   unit_cost_cents_snapshot, reference_type, reference_id, notes, actor_user_id
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, 'return_restored', ?, ?, ?, ?, 'sale', ?, ?, ?)`
              )
              .bind(
                createId('stk'),
                tenantId,
                row.product_id,
                row.variant_id,
                row.sku_snapshot,
                row.product_name_snapshot,
                row.variant_label_snapshot,
                row.quantity,
                before,
                after,
                Number(row.unit_cost_cents_snapshot ?? 0),
                saleId,
                'Devolución COD: stock restaurado automáticamente',
                actorUserId ?? null
              )
          );
        }
      }
      stmts.push(
        db
          .prepare(
            `UPDATE deal_offer_sale_variants SET stock_deducted = 0 WHERE id = ? AND tenant_id = ?`
          )
          .bind(row.id, tenantId)
      );
      if (row.product_id) touchedProducts.add(row.product_id);
    } else if (
      mode === 'deduct' &&
      Number(row.stock_deducted) === 0 &&
      Number(row.track_inventory) === 1
    ) {
      if (row.variant_id) {
        stmts.push(
          db
            .prepare(
              `UPDATE product_variants
               SET stock_qty = stock_qty - ?, updated_at = datetime('now')
               WHERE id = ? AND tenant_id = ?`
            )
            .bind(row.quantity, row.variant_id, tenantId)
        );
        if (row.product_id && row.current_stock_qty != null) {
          const before =
            runningStock.get(row.variant_id) ?? Number(row.current_stock_qty);
          const after = before - row.quantity;
          runningStock.set(row.variant_id, after);
          stmts.push(
            db
              .prepare(
                `INSERT INTO inventory_stock_movements (
                   id, tenant_id, product_id, variant_id,
                   sku_snapshot, product_name_snapshot, variant_label_snapshot,
                   movement_type, qty_delta, qty_before, qty_after,
                   unit_cost_cents_snapshot, reference_type, reference_id, notes, actor_user_id
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, 'return_re_shipped', ?, ?, ?, ?, 'sale', ?, ?, ?)`
              )
              .bind(
                createId('stk'),
                tenantId,
                row.product_id,
                row.variant_id,
                row.sku_snapshot,
                row.product_name_snapshot,
                row.variant_label_snapshot,
                -row.quantity,
                before,
                after,
                Number(row.unit_cost_cents_snapshot ?? 0),
                saleId,
                'Pedido reenviado tras devolución: stock descontado',
                actorUserId ?? null
              )
          );
        }
      }
      stmts.push(
        db
          .prepare(
            `UPDATE deal_offer_sale_variants SET stock_deducted = 1 WHERE id = ? AND tenant_id = ?`
          )
          .bind(row.id, tenantId)
      );
      if (row.product_id) touchedProducts.add(row.product_id);
    }
  }

  for (const prodId of touchedProducts) {
    stmts.push(
      db
        .prepare(
          `UPDATE products
           SET stock_qty = COALESCE((
                 SELECT SUM(stock_qty) FROM product_variants
                 WHERE product_id = ? AND tenant_id = ? AND active = 1
               ), 0),
               updated_at = datetime('now')
           WHERE id = ? AND tenant_id = ?`
        )
        .bind(prodId, tenantId, prodId, tenantId)
    );
  }

  return stmts;
}
