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

describe('Fase 17: Hardening Seguridad/Privacidad CLIENT_MEMBER, repRestricted, Workflows WHATSAPP_CLOUD, Meta Ads FX y Comisiones COD entre meses', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    closeDb?.();
    closeDb = null;
  });

  it('blinda privacidad financiera CLIENT_MEMBER, secretos de webhooks, repRestricted y corrige proveedor WHATSAPP_CLOUD en Workflows', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const ownerToken = await loginAs(db, 'daniela@lumiaskincare.com');
    const repToken = await loginAs(db, 'sofia@lumiaskincare.com');

    // 1. Conectar canal WhatsApp como WHATSAPP_CLOUD -> Workflows debe reportar whatsapp_meta_connected = true
    await db
      .prepare(
        `UPDATE tenant_channels
         SET provider = 'WHATSAPP_CLOUD', status = 'connected', external_id = '1020304050'
         WHERE tenant_id = 'ten_lumia_b2c' AND channel = 'WHATSAPP'`
      )
      .run();

    const wfOwnerRes = await app.fetch(
      new Request('http://localhost/api/v1/workflows', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
      env
    );
    expect(wfOwnerRes.status).toBe(200);
    const wfOwner = (await wfOwnerRes.json()) as {
      whatsapp_meta_connected: boolean;
    };
    expect(wfOwner.whatsapp_meta_connected).toBe(true);

    // 2. CLIENT_MEMBER bloqueado con 403 en rutas financieras, EntonGrowth, Workflows, secretos y simulate-inbound
    const forbiddenUrls: Array<{ method: string; url: string; body?: unknown }> = [
      { method: 'GET', url: 'http://localhost/api/v1/profitability/overview' },
      { method: 'GET', url: 'http://localhost/api/v1/profitability/expenses' },
      { method: 'GET', url: 'http://localhost/api/v1/addons/profitability' },
      { method: 'GET', url: 'http://localhost/api/v1/addons/growth/overview' },
      {
        method: 'PATCH',
        url: 'http://localhost/api/v1/addons/growth/recommendations/rec_1',
        body: { status: 'applied' },
      },
      { method: 'GET', url: 'http://localhost/api/v1/settings/channels' },
      { method: 'GET', url: 'http://localhost/api/v1/settings/automation' },
      { method: 'GET', url: 'http://localhost/api/v1/workflows' },
      {
        method: 'POST',
        url: 'http://localhost/api/v1/inbox/conversations/cnv_lumia_1/simulate-inbound',
        body: { body: 'fake' },
      },
    ];

    for (const check of forbiddenUrls) {
      const res = await app.fetch(
        new Request(check.url, {
          method: check.method,
          headers: {
            Authorization: `Bearer ${repToken}`,
            ...(check.body ? { 'Content-Type': 'application/json' } : {}),
          },
          body: check.body ? JSON.stringify(check.body) : undefined,
        }),
        env
      );
      expect(res.status, `Esperado 403 en ${check.method} ${check.url}`).toBe(403);
    }

    // 3. Crear producto (COGS 4500) y oferta -> CLIENT_MEMBER recibe 200 (puede vender), pero costos/márgenes redactados a 0
    const prodRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/products', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sku: 'SEC-P17',
          name: 'Serum Secreto',
          category: 'Skincare',
          unit_price_cents: 12000,
          unit_cost_cents: 4500,
          packaging_cost_cents: 300,
          has_variants: true,
          variants: [
            {
              sku: 'SEC-P17-V1',
              variant_label: '30ml',
              unit_cost_cents: 4500,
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

    const offerRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/offers', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          code: 'OFF_SEC17',
          name: 'Oferta Serum 120',
          offer_type: 'single',
          sale_price_cents: 12000,
          required_qty: 1,
          components: [{ product_id: prodId, quantity: 1 }],
        }),
      }),
      env
    );
    const { id: offerId } = (await offerRes.json()) as { id: string };

    const repProdsRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/products', {
        headers: { Authorization: `Bearer ${repToken}` },
      }),
      env
    );
    expect(repProdsRes.status).toBe(200);
    const repProds = (await repProdsRes.json()) as {
      products: Array<{
        id: string;
        unit_price_cents: number;
        unit_cost_cents: number;
        min_cost_cents: number;
        unit_max_cpa_cents: number;
        variants: Array<{ unit_cost_cents: number; stock_qty: number }>;
      }>;
    };
    const p17 = repProds.products.find((p) => p.id === prodId)!;
    expect(p17.unit_price_cents).toBe(12000);
    expect(p17.unit_cost_cents).toBe(0);
    expect(p17.min_cost_cents).toBe(0);
    expect(p17.unit_max_cpa_cents).toBe(0);
    expect(p17.variants[0].unit_cost_cents).toBe(0);
    expect(p17.variants[0].stock_qty).toBe(20);

    const repOffersRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/offers', {
        headers: { Authorization: `Bearer ${repToken}` },
      }),
      env
    );
    const repOffers = (await repOffersRes.json()) as {
      offers: Array<{
        id: string;
        sale_price_cents: number;
        economics_preview: { cogs_min_cents: number; max_cpa_min_cents: number };
      }>;
    };
    const o17 = repOffers.offers.find((o) => o.id === offerId)!;
    expect(o17.sale_price_cents).toBe(12000);
    expect(o17.economics_preview.cogs_min_cents).toBe(0);
    expect(o17.economics_preview.max_cpa_min_cents).toBe(0);

    // 4. Activar modo anti-fuga (restrict_reps_to_own_records = 1) y verificar aislamiento en Fulfillment e Inbox
    await app.fetch(
      new Request('http://localhost/api/v1/settings/automation', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ restrict_reps_to_own_records: true }),
      }),
      env
    );

    // Crear venta propiedad de Daniela (owner)
    const ownerDealRes = await app.fetch(
      new Request('http://localhost/api/v1/deals', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Pedido Privado Daniela',
          owner_id: 'usr_lumia_owner',
          source: 'WHATSAPP',
        }),
      }),
      env
    );
    const { deal: ownerDeal } = (await ownerDealRes.json()) as {
      deal: { id: string };
    };

    const wonOwnerRes = await app.fetch(
      new Request(`http://localhost/api/v1/deals/${ownerDeal.id}/move`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          stage_id: 'stg_lumia_5',
          won_sale: {
            items: [
              {
                offer_id: offerId,
                quantity_packs: 1,
                variants: [{ variant_id: variant_ids[0], quantity: 1 }],
              },
            ],
          },
        }),
      }),
      env
    );
    const { offer_sale_ids } = (await wonOwnerRes.json()) as {
      offer_sale_ids: string[];
    };
    const ownerSaleId = offer_sale_ids[0];

    // Sofía (restringida) NO ve el pedido de Daniela en fulfillment y recibe 403 al intentar modificarlo o cobrarlo
    const repFulRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/fulfillment', {
        headers: { Authorization: `Bearer ${repToken}` },
      }),
      env
    );
    const repFul = (await repFulRes.json()) as { items: Array<{ id: string }> };
    expect(repFul.items.some((i) => i.id === ownerSaleId)).toBe(false);

    const forbidFulPatch = await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/fulfillment/${ownerSaleId}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${repToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ status: 'shipped' }),
        }
      ),
      env
    );
    expect(forbidFulPatch.status).toBe(403);

    const forbidFulCollect = await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/fulfillment/${ownerSaleId}/collect`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${repToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ amount_cents: 12000, payment_method: 'CASH' }),
        }
      ),
      env
    );
    expect(forbidFulCollect.status).toBe(403);

    // En Inbox: conversación asignada a Daniela -> Sofía recibe 403 al intentar enviar mensaje o reasignar
    await db
      .prepare(
        `UPDATE conversations SET assigned_to_user_id = 'usr_lumia_owner' WHERE id = 'cnv_lumia_1'`
      )
      .run();

    const forbidMsg = await app.fetch(
      new Request(
        'http://localhost/api/v1/inbox/conversations/cnv_lumia_1/messages',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${repToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ direction: 'outbound', body: 'Intruso' }),
        }
      ),
      env
    );
    expect(forbidMsg.status).toBe(403);

    // 5. Link del Copiloto para chats sin leer usa `?conv=`
    await db
      .prepare(
        `UPDATE conversations SET assigned_to_user_id = 'usr_lumia_rep', unread_count = 2 WHERE id = 'cnv_lumia_1'`
      )
      .run();
    const askRes = await app.fetch(
      new Request('http://localhost/api/v1/assistant/ask', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${repToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ question: 'chats sin leer', intent: 'unread_chats' }),
      }),
      env
    );
    const askJson = (await askRes.json()) as {
      items: Array<{ route?: string }>;
    };
    expect(askJson.items.length).toBeGreaterThan(0);
    expect(askJson.items.every((i) => i.route?.startsWith('/inbox?conv='))).toBe(
      true
    );
    expect(
      askJson.items.some((i) => i.route === '/inbox?conv=cnv_lumia_1')
    ).toBe(true);
  });

  it('recupera pedidos COD que cruzan cambio de mes en Comisiones y aplica tipo de cambio FX + prorrateo de rango en Meta Ads', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const ownerToken = await loginAs(db, 'daniela@lumiaskincare.com');

    // Cambiar moneda del tenant a PEN y simular Meta Ads en USD ($100) con FX = 3.80 -> S/ 380.00
    await db
      .prepare(`UPDATE tenants SET currency = 'PEN' WHERE id = 'ten_lumia_b2c'`)
      .run();
    await db
      .prepare(
        `INSERT OR REPLACE INTO growth_meta_integrations
           (tenant_id, ad_account_id, ads_currency, ads_fx_rate_to_tenant, last_ads_sync_preset, ads_sync_enabled)
         VALUES ('ten_lumia_b2c', 'act_999', 'USD', 3.80, 'last_30d', 1)`
      )
      .run();
    await db
      .prepare(`DELETE FROM growth_ad_creatives WHERE tenant_id = 'ten_lumia_b2c'`)
      .run();
    await db
      .prepare(
        `INSERT INTO growth_ad_creatives
           (id, tenant_id, external_ad_id, ad_name, campaign_name, channel, spend, impressions, clicks, purchases, attributed_revenue)
         VALUES ('gad_fx_1', 'ten_lumia_b2c', 'ad_fx_999', 'Reel FX Test', 'Campaña PEN', 'META', 100, 5000, 200, 10, 400)`
      )
      .run();

    // En rango 30d: $100 * 3.80 = S/ 380.00 (38000 cents)
    const ov30Res = await app.fetch(
      new Request(
        'http://localhost/api/v1/profitability/overview?range=30d',
        { headers: { Authorization: `Bearer ${ownerToken}` } }
      ),
      env
    );
    expect(ov30Res.status).toBe(200);
    const ov30 = (await ov30Res.json()) as {
      summary: { marketing_spend_cents: number };
    };
    expect(ov30.summary.marketing_spend_cents).toBe(38000);

    // En rango today: prorrateado 1/30 -> ~1267 cents (ya NO resta los S/ 380 del mes contra 1 solo día!)
    const ovTodayRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/profitability/overview?range=today',
        { headers: { Authorization: `Bearer ${ownerToken}` } }
      ),
      env
    );
    const ovToday = (await ovTodayRes.json()) as {
      summary: { marketing_spend_cents: number };
    };
    expect(ovToday.summary.marketing_spend_cents).toBeLessThan(2000);
    expect(ovToday.summary.marketing_spend_cents).toBeGreaterThan(1000);

    // Comisiones COD que cruzan de mes: vendido 2026-01-30, entregado y cobrado 2026-02-03
    const prodRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/products', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sku: 'CROSS-M',
          name: 'Pack Cambio de Mes',
          unit_price_cents: 10000,
          unit_cost_cents: 3000,
          has_variants: true,
          variants: [
            { sku: 'CROSS-M-1', variant_label: 'Única', unit_cost_cents: 3000, stock_qty: 10 },
          ],
        }),
      }),
      env
    );
    const { id: prodId, variant_ids } = (await prodRes.json()) as {
      id: string;
      variant_ids: string[];
    };
    const offerRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/offers', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          code: 'OFF_CROSS_M',
          name: 'Pack Cruce Mes',
          offer_type: 'single',
          sale_price_cents: 10000,
          required_qty: 1,
          sales_commission_pct: 10,
          components: [{ product_id: prodId, quantity: 1 }],
        }),
      }),
      env
    );
    const { id: offerId } = (await offerRes.json()) as { id: string };

    const dealRes = await app.fetch(
      new Request('http://localhost/api/v1/deals', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Venta 30 Enero Cobrada 3 Febrero',
          owner_id: 'usr_lumia_rep',
          source: 'WHATSAPP',
        }),
      }),
      env
    );
    const { deal } = (await dealRes.json()) as { deal: { id: string } };

    const wonRes = await app.fetch(
      new Request(`http://localhost/api/v1/deals/${deal.id}/move`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          stage_id: 'stg_lumia_5',
          won_sale: {
            items: [
              {
                offer_id: offerId,
                quantity_packs: 1,
                variants: [{ variant_id: variant_ids[0], quantity: 1 }],
              },
            ],
          },
        }),
      }),
      env
    );
    const { offer_sale_ids } = (await wonRes.json()) as {
      offer_sale_ids: string[];
    };
    const saleId = offer_sale_ids[0];

    // Simular venta el 30 de enero, entrega y cobro el 3 de febrero
    await db
      .prepare(
        `UPDATE deal_offer_sales
         SET sold_at = '2026-01-30 22:00:00',
             fulfillment_status = 'delivered',
             delivered_at = '2026-02-03 14:00:00'
         WHERE id = ?`
      )
      .bind(saleId)
      .run();

    await db
      .prepare(
        `INSERT INTO deal_payments
           (id, tenant_id, deal_id, amount_cents, currency, payment_method, paid_at)
         VALUES ('pay_cross_feb', 'ten_lumia_b2c', ?, 10000, 'PEN', 'CASH', '2026-02-03 15:00:00')`
      )
      .bind(deal.id)
      .run();

    // Al consultar febrero 2026-02: el pedido aparece automáticamente listo para liquidar!
    const febRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/commissions/rep/usr_lumia_rep?month=2026-02',
        { headers: { Authorization: `Bearer ${ownerToken}` } }
      ),
      env
    );
    expect(febRes.status).toBe(200);
    const febJson = (await febRes.json()) as {
      rep: { eligible_orders_count: number; net_payable_now_cents: number };
    };
    expect(febJson.rep.eligible_orders_count).toBe(1);
    expect(febJson.rep.net_payable_now_cents).toBe(1000);
  });
});
