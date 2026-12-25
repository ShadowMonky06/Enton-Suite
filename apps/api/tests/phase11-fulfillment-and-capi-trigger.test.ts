import { afterEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { createTestD1, TEST_JWT_SECRET } from './helpers/d1-memory';

async function loginAs(db: D1Database, email: string): Promise<string> {
  const res = await app.fetch(
    new Request('http://localhost/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'EntonDemo2026!' }),
    }),
    { DB: db, JWT_SECRET: TEST_JWT_SECRET }
  );
  expect(res.status).toBe(200);
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

describe('Fase 11: Cola de Entregas/Devoluciones 1 clic, Reversión de Stock por Variante, Tasa de Entrega por Anuncio y CAPI Purchase solo al Entregar', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    closeDb?.();
    closeDb = null;
  });

  it('difiere CAPI Purchase hasta marcar Entregado, devuelve stock al marcar Devuelto con flete perdido y calcula % entrega por anuncio', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const lumiaToken = await loginAs(db, 'daniela@lumiaskincare.com');

    // 1. Activar modo despachos (auto_deliver_on_won = false) + CAPI solo al entregar
    const cfgRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/config', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          tax_regime: 'NRUS',
          igv_rate_pct: 0,
          auto_deliver_on_won: false,
          capi_purchase_trigger: 'on_delivered',
          require_offer_on_won: true,
        }),
      }),
      env
    );
    expect(cfgRes.status).toBe(200);

    // 2. Crear producto con variante + oferta 3x100
    const prodRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/products', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sku: 'JG-MOD',
          name: 'Jogger Urbano',
          category: 'Pantalones',
          unit_price_cents: 4500,
          unit_cost_cents: 2000,
          has_variants: true,
          variants: [
            {
              sku: 'JG-NEG-M',
              variant_label: 'Negro · M',
              unit_cost_cents: 2000,
              stock_qty: 20,
            },
          ],
        }),
      }),
      env
    );
    const { id: prodId, variant_ids } = (await prodRes.json()) as {
      id: string;
      variant_ids: string[];
    };
    const [varJogger] = variant_ids;

    const offerRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/offers', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          code: 'COD_3X100',
          name: 'Pack 3 x S/ 100 COD',
          offer_type: 'free_pack',
          sale_price_cents: 10000,
          required_qty: 3,
          free_pack_scope: 'products',
          free_pack_product_ids: [prodId],
        }),
      }),
      env
    );
    const { id: offerId } = (await offerRes.json()) as { id: string };

    // Preparar anuncio Meta AD_COD_TEST y limpiar eventos CAPI previos
    await db.batch([
      db.prepare(`DELETE FROM growth_ad_creatives WHERE tenant_id = 'ten_lumia_b2c'`),
      db.prepare(`DELETE FROM growth_capi_events WHERE tenant_id = 'ten_lumia_b2c'`),
      db.prepare(
        `INSERT INTO growth_ad_creatives
           (id, tenant_id, external_ad_id, ad_name, campaign_name, channel, spend, impressions, clicks, purchases, attributed_revenue)
         VALUES ('gad_cod_1', 'ten_lumia_b2c', 'AD_COD_TEST', 'Reel COD Contraentrega', 'Campaña COD', 'META', 30, 3000, 120, 2, 200)`
      ),
      db.prepare(
        `INSERT INTO contacts (id, tenant_id, first_name, last_name, phone, source, ctwa_ad_id)
         VALUES ('con_cod_1', 'ten_lumia_b2c', 'Cliente', 'Uno', '+51933333331', 'META', 'AD_COD_TEST')`
      ),
      db.prepare(
        `INSERT INTO contacts (id, tenant_id, first_name, last_name, phone, source, ctwa_ad_id)
         VALUES ('con_cod_2', 'ten_lumia_b2c', 'Cliente', 'Dos', '+51933333332', 'META', 'AD_COD_TEST')`
      ),
    ]);

    // 3. Crear y cerrar 2 negocios como Ganado (deben quedar en 'pending', reservar stock y DIFERIR CAPI)
    const d1 = await app.fetch(
      new Request('http://localhost/api/v1/deals', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Pedido COD 1',
          primary_contact_id: 'con_cod_1',
          source: 'META',
        }),
      }),
      env
    );
    const { deal: deal1 } = (await d1.json()) as { deal: { id: string } };

    const d2 = await app.fetch(
      new Request('http://localhost/api/v1/deals', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Pedido COD 2',
          primary_contact_id: 'con_cod_2',
          source: 'META',
        }),
      }),
      env
    );
    const { deal: deal2 } = (await d2.json()) as { deal: { id: string } };

    const won1Res = await app.fetch(
      new Request(`http://localhost/api/v1/deals/${deal1.id}/move`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          stage_id: 'stg_lumia_5',
          won_sale: {
            items: [
              {
                offer_id: offerId,
                quantity_packs: 1,
                variants: [{ variant_id: varJogger, quantity: 3 }],
              },
            ],
          },
        }),
      }),
      env
    );
    expect(won1Res.status).toBe(200);
    const won1Json = (await won1Res.json()) as {
      offer_sale_ids: string[];
      capi_deferred_until_delivery: boolean;
    };
    expect(won1Json.capi_deferred_until_delivery).toBe(true);
    const sale1Id = won1Json.offer_sale_ids[0];

    const won2Res = await app.fetch(
      new Request(`http://localhost/api/v1/deals/${deal2.id}/move`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          stage_id: 'stg_lumia_5',
          won_sale: {
            items: [
              {
                offer_id: offerId,
                quantity_packs: 1,
                variants: [{ variant_id: varJogger, quantity: 3 }],
              },
            ],
          },
        }),
      }),
      env
    );
    const won2Json = (await won2Res.json()) as { offer_sale_ids: string[] };
    const sale2Id = won2Json.offer_sale_ids[0];

    // Stock debe haberse reservado: 20 - 3 - 3 = 14
    const stockReserved = await db
      .prepare('SELECT stock_qty FROM product_variants WHERE id = ?')
      .bind(varJogger)
      .first<{ stock_qty: number }>();
    expect(stockReserved?.stock_qty).toBe(14);

    // Ningún CAPI Purchase disparado todavía (ambos en pending!)
    const capiBefore = await db
      .prepare(`SELECT COUNT(*) AS cnt FROM growth_capi_events WHERE tenant_id = 'ten_lumia_b2c'`)
      .first<{ cnt: number }>();
    expect(capiBefore?.cnt).toBe(0);

    // 4. Marcar Pedido 1 como ENTREGADO -> debe disparar CAPI Purchase
    const deliverRes = await app.fetch(
      new Request(`http://localhost/api/v1/profitability/fulfillment/${sale1Id}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status: 'delivered' }),
      }),
      env
    );
    expect(deliverRes.status).toBe(200);
    const deliverJson = (await deliverRes.json()) as {
      fulfillment_status: string;
      capi_dispatched_now: boolean;
    };
    expect(deliverJson.fulfillment_status).toBe('delivered');
    expect(deliverJson.capi_dispatched_now).toBe(true);

    const capiAfter = await db
      .prepare(`SELECT COUNT(*) AS cnt FROM growth_capi_events WHERE tenant_id = 'ten_lumia_b2c'`)
      .first<{ cnt: number }>();
    expect(capiAfter?.cnt).toBe(1);

    // 5. Marcar Pedido 2 como DEVUELTO con S/ 12 de flete perdido -> devuelve stock de 14 a 17!
    const returnRes = await app.fetch(
      new Request(`http://localhost/api/v1/profitability/fulfillment/${sale2Id}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          status: 'returned',
          return_shipping_loss_cents: 1200,
          return_reason: 'Rechazó contraentrega',
        }),
      }),
      env
    );
    expect(returnRes.status).toBe(200);
    const returnJson = (await returnRes.json()) as {
      fulfillment_status: string;
      stock_restored: boolean;
    };
    expect(returnJson.stock_restored).toBe(true);

    const stockRestored = await db
      .prepare('SELECT stock_qty FROM product_variants WHERE id = ?')
      .bind(varJogger)
      .first<{ stock_qty: number }>();
    expect(stockRestored?.stock_qty).toBe(17);

    // 6. Verificar rentabilidad real y Tasa de Entrega por anuncio en /overview:
    //    Solo Pedido 1 entregado: Rev 10000 - COGS 6000 = Contrib 4000
    //    Gasto Meta AD_COD_TEST = 3000, Flete perdido devolución = 1200
    //    Utilidad neta real = 4000 - 3000 - 1200 = -200 (en pérdida por la devolución!)
    //    Tasa de entrega global y del anuncio = 50%
    const ovRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/overview?range=30d', {
        headers: { Authorization: `Bearer ${lumiaToken}` },
      }),
      env
    );
    expect(ovRes.status).toBe(200);
    const ov = (await ovRes.json()) as {
      summary: {
        gross_revenue_cents: number;
        return_shipping_loss_cents: number;
        net_profit_cents: number;
      };
      fulfillment_summary: {
        delivered_count: number;
        returned_count: number;
        delivery_rate_pct: number;
        return_shipping_loss_cents: number;
      };
      ad_to_offers: Array<{
        ad_id: string;
        won_deals_count: number;
        returned_deals_count: number;
        delivery_rate_pct: number;
        net_profit_cents: number;
      }>;
    };

    expect(ov.summary.gross_revenue_cents).toBe(10000);
    expect(ov.summary.return_shipping_loss_cents).toBe(1200);
    expect(ov.summary.net_profit_cents).toBe(-200);
    expect(ov.fulfillment_summary.delivered_count).toBe(1);
    expect(ov.fulfillment_summary.returned_count).toBe(1);
    expect(ov.fulfillment_summary.delivery_rate_pct).toBe(50);

    const adRow = ov.ad_to_offers.find((a) => a.ad_id === 'AD_COD_TEST')!;
    expect(adRow.won_deals_count).toBe(1);
    expect(adRow.returned_deals_count).toBe(1);
    expect(adRow.delivery_rate_pct).toBe(50);
    expect(adRow.net_profit_cents).toBe(-200);
  });
});
