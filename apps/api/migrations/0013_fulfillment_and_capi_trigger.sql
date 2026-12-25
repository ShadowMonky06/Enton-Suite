-- ============================================================================
-- Enton Suite — Migración 0013: Fase 2 Liviana de Rentabilidad
-- (Cola de Entregas y Devoluciones 1 clic, Flete perdido, Tasa de Entrega
-- por Oferta/Anuncio y Disparo configurable de Meta CAPI Purchase al entregar)
-- (Todas las sentencias ALTER TABLE usan defaults constantes 100% D1-safe)
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Switch por empresa: entregar al ganar (servicios/prepago) vs cola de despachos (físico/COD)
--    y momento exacto de disparo de Meta CAPI Purchase ('on_won' | 'on_delivered')
ALTER TABLE tenant_settings ADD COLUMN auto_deliver_on_won INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tenant_settings ADD COLUMN capi_purchase_trigger TEXT NOT NULL DEFAULT 'on_won';

-- 2. Trazabilidad de entrega, devolución, flete real/perdido y despacho CAPI en cada venta de oferta
ALTER TABLE deal_offer_sales ADD COLUMN actual_shipping_cents INTEGER;
ALTER TABLE deal_offer_sales ADD COLUMN return_shipping_loss_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE deal_offer_sales ADD COLUMN return_reason TEXT;
ALTER TABLE deal_offer_sales ADD COLUMN delivered_at TEXT;
ALTER TABLE deal_offer_sales ADD COLUMN returned_at TEXT;
ALTER TABLE deal_offer_sales ADD COLUMN capi_dispatched INTEGER NOT NULL DEFAULT 0;

UPDATE deal_offer_sales
SET delivered_at = COALESCE(delivered_at, sold_at)
WHERE fulfillment_status = 'delivered' AND delivered_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_deal_offer_sales_tenant_fulfillment_sold
  ON deal_offer_sales (tenant_id, fulfillment_status, sold_at DESC);
