import { Hono } from 'hono';
import { AppEnv } from '../../types/env';

export const publicTrackingRoutes = new Hono<AppEnv>();

/**
 * Endpoint público white-label de seguimiento de pedido: GET /api/v1/public/track/:token
 * Privacidad estricta: NO expone costos COGS, IGV, márgenes ni datos privados de contacto.
 */
publicTrackingRoutes.get('/:token', async (c) => {
  const token = c.req.param('token')?.trim();
  if (!token || token.length < 8) {
    return c.json({ error: 'Enlace de seguimiento inválido.' }, 400);
  }

  const sale = await c.env.DB.prepare(
    `SELECT dos.id, dos.tenant_id, dos.deal_id, dos.offer_name_snapshot,
            dos.quantity_packs, dos.total_units, dos.gross_revenue_cents,
            dos.fulfillment_status, dos.sold_at, dos.delivered_at, dos.returned_at,
            dos.tracking_token, dos.courier_name, dos.courier_tracking_code,
            t.name AS tenant_name, t.logo_url, t.brand_primary, t.brand_secondary,
            t.currency, t.tagline,
            ct.first_name AS customer_first_name,
            ct.city AS customer_city,
            COALESCE(
              (SELECT SUM(dp.amount_cents) FROM deal_payments dp
               WHERE dp.deal_id = dos.deal_id AND dp.tenant_id = dos.tenant_id), 0
            ) AS paid_cents
     FROM deal_offer_sales dos
     JOIN tenants t ON t.id = dos.tenant_id
     JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
     LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
     WHERE dos.tracking_token = ?
       AND d.deleted_at IS NULL
       AND dos.fulfillment_status != 'cancelled'
     LIMIT 1`
  )
    .bind(token)
    .first<{
      id: string;
      tenant_id: string;
      deal_id: string;
      offer_name_snapshot: string;
      quantity_packs: number;
      total_units: number;
      gross_revenue_cents: number;
      fulfillment_status: 'pending' | 'shipped' | 'delivered' | 'returned';
      sold_at: string;
      delivered_at: string | null;
      returned_at: string | null;
      tracking_token: string;
      courier_name: string | null;
      courier_tracking_code: string | null;
      tenant_name: string;
      logo_url: string | null;
      brand_primary: string;
      brand_secondary: string;
      currency: string;
      tagline: string;
      customer_first_name: string | null;
      customer_city: string | null;
      paid_cents: number;
    }>();

  if (!sale) {
    return c.json({ error: 'Pedido no encontrado.' }, 404);
  }

  const [variantsRes, waChannelRow] = await Promise.all([
    c.env.DB.prepare(
      `SELECT product_name_snapshot, variant_label_snapshot, quantity
       FROM deal_offer_sale_variants
       WHERE deal_offer_sale_id = ? AND tenant_id = ?
       ORDER BY created_at ASC`
    )
      .bind(sale.id, sale.tenant_id)
      .all<{
        product_name_snapshot: string;
        variant_label_snapshot: string;
        quantity: number;
      }>(),
    c.env.DB.prepare(
      `SELECT config_json FROM tenant_channels
       WHERE tenant_id = ? AND channel = 'WHATSAPP'`
    )
      .bind(sale.tenant_id)
      .first<{ config_json: string }>(),
  ]);

  let supportWhatsapp: string | null = null;
  if (waChannelRow?.config_json) {
    try {
      const cfg = JSON.parse(waChannelRow.config_json) as {
        display_phone_number?: string;
      };
      supportWhatsapp = cfg.display_phone_number?.trim() || null;
    } catch {
      supportWhatsapp = null;
    }
  }

  const grossCents = Number(sale.gross_revenue_cents ?? 0);
  const paidCents = Math.min(grossCents, Number(sale.paid_cents ?? 0));
  const balanceDueCents = Math.max(0, grossCents - paidCents);

  return c.json({
    brand: {
      name: sale.tenant_name,
      logo_url: sale.logo_url,
      brand_primary: sale.brand_primary || '#6366f1',
      brand_secondary: sale.brand_secondary || '#0ea5e9',
      currency: sale.currency || 'PEN',
      tagline: sale.tagline || '',
      support_whatsapp: supportWhatsapp,
    },
    order: {
      code: sale.tracking_token.replace(/^trk_/, '').slice(0, 8).toUpperCase(),
      customer_first_name: sale.customer_first_name?.trim() || null,
      customer_city: sale.customer_city?.trim() || null,
      offer_name: sale.offer_name_snapshot,
      quantity_packs: Number(sale.quantity_packs ?? 1),
      total_units: Number(sale.total_units ?? 1),
      fulfillment_status: sale.fulfillment_status,
      gross_revenue_cents: grossCents,
      paid_cents: paidCents,
      balance_due_cents: balanceDueCents,
      sold_at: sale.sold_at,
      delivered_at: sale.delivered_at,
      returned_at: sale.returned_at,
      courier_name: sale.courier_name?.trim() || null,
      courier_tracking_code: sale.courier_tracking_code?.trim() || null,
      variants: variantsRes.results.map((v) => ({
        product_name: v.product_name_snapshot,
        variant_label: v.variant_label_snapshot,
        quantity: Number(v.quantity ?? 1),
      })),
    },
  });
});
