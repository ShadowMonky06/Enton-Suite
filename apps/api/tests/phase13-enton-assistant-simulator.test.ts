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

describe('Fase 13: Mascota Copiloto Enton (Simulador «¿Qué pasa si...?», Consultas en Vivo, Radar de Recompra y Privacidad por Rol)', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    closeDb?.();
    closeDb = null;
  });

  it('expone contexto completo + simulador + consultas financieras a CLIENT_OWNER y bloquea finanzas a CLIENT_MEMBER permitiendo consultas operativas', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const ownerToken = await loginAs(db, 'daniela@lumiaskincare.com');
    const memberToken = await loginAs(db, 'sofia@lumiaskincare.com');
    const currentMonth = new Date().toISOString().slice(0, 7);

    // 1. Preparar datos reales: régimen NRUS, gasto fijo mensual, producto con variante, oferta, venta reciente y cliente de recompra (hace 45 días)
    await app.fetch(
      new Request('http://localhost/api/v1/profitability/config', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          tax_regime: 'NRUS',
          igv_rate_pct: 0,
          auto_deliver_on_won: true,
          require_offer_on_won: true,
        }),
      }),
      env
    );

    await app.fetch(
      new Request('http://localhost/api/v1/profitability/expenses', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          period_month: currentMonth,
          category: 'Alquiler / Local',
          name: 'Showroom Principal',
          amount_cents: 30000,
          recurring: true,
        }),
      }),
      env
    );

    const prodRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/products', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sku: 'HOOD-URB',
          name: 'Hoodie Urbano',
          category: 'Poleras',
          unit_price_cents: 12000,
          unit_cost_cents: 5000,
          has_variants: true,
          variants: [
            {
              sku: 'HOOD-NEG-M',
              variant_label: 'Negro · M',
              unit_cost_cents: 5000,
              stock_qty: 6,
              low_stock_threshold: 5,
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
    const [varHood] = variant_ids;

    const offerRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/offers', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          code: 'HOOD_IND',
          name: 'Hoodie Urbano Individual',
          offer_type: 'single',
          sale_price_cents: 12000,
          required_qty: 1,
          components: [{ product_id: prodId, quantity: 1 }],
        }),
      }),
      env
    );
    const { id: offerId } = (await offerRes.json()) as { id: string };

    // Crear contacto antiguo para Radar de Recompra + cerrar 1 venta y envejecerla 45 días
    await db
      .prepare(
        `INSERT INTO contacts (id, tenant_id, first_name, last_name, phone, source)
         VALUES ('con_rep_p13', 'ten_lumia_b2c', 'Lucía', 'Frecuente', '+51955555513', 'META')`
      )
      .run();

    const dOldRes = await app.fetch(
      new Request('http://localhost/api/v1/deals', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Compra Lucía hace 45 días',
          primary_contact_id: 'con_rep_p13',
          source: 'META',
        }),
      }),
      env
    );
    const { deal: dealOld } = (await dOldRes.json()) as { deal: { id: string } };
    const mvOldRes = await app.fetch(
      new Request(`http://localhost/api/v1/deals/${dealOld.id}/move`, {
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
                variants: [{ variant_id: varHood, quantity: 1 }],
              },
            ],
          },
        }),
      }),
      env
    );
    const mvOld = (await mvOldRes.json()) as { offer_sale_ids: string[] };

    // Envejecer la compra de Lucía 45 días atrás para que dispare el Radar de Recompra (30d+)
    const fortyFiveDaysAgo = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000)
      .toISOString()
      .replace('T', ' ')
      .slice(0, 19);
    await db
      .prepare(
        `UPDATE deal_offer_sales SET sold_at = ?, delivered_at = ? WHERE id = ?`
      )
      .bind(fortyFiveDaysAgo, fortyFiveDaysAgo, mvOld.offer_sale_ids[0])
      .run();

    // Crear 1 venta reciente hoy (stock: 6 -> 5 -> 4 <= threshold 5 -> alerta stock bajo!)
    const dTodayRes = await app.fetch(
      new Request('http://localhost/api/v1/deals', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Compra Hoodie Hoy',
          source: 'WHATSAPP',
        }),
      }),
      env
    );
    const { deal: dealToday } = (await dTodayRes.json()) as {
      deal: { id: string };
    };
    await app.fetch(
      new Request(`http://localhost/api/v1/deals/${dealToday.id}/move`, {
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
                variants: [{ variant_id: varHood, quantity: 1 }],
              },
            ],
          },
        }),
      }),
      env
    );

    // 2. OWNER: GET /assistant/context debe incluir simulador completo + badges + ofertas
    const ownerCtxRes = await app.fetch(
      new Request('http://localhost/api/v1/assistant/context?repurchase_days=30', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
      env
    );
    expect(ownerCtxRes.status).toBe(200);
    const ownerCtx = (await ownerCtxRes.json()) as {
      assistant_name: string;
      can_see_financials: boolean;
      badges: {
        low_stock_count: number;
        delivered_unpaid_count: number;
        repurchase_candidates_count: number;
      };
      simulator: {
        fixed_expenses_month_cents: number;
        business_baseline: {
          delivered_orders_30d: number;
          avg_gross_price_cents: number;
          avg_cogs_gross_cents: number;
        };
        offers: Array<{ id: string; name: string }>;
      } | null;
    };
    expect(ownerCtx.assistant_name).toBe('Enton');
    expect(ownerCtx.can_see_financials).toBe(true);
    expect(ownerCtx.badges.low_stock_count).toBeGreaterThanOrEqual(1);
    expect(ownerCtx.badges.delivered_unpaid_count).toBeGreaterThanOrEqual(2);
    expect(ownerCtx.badges.repurchase_candidates_count).toBeGreaterThanOrEqual(1);
    expect(ownerCtx.simulator).not.toBeNull();
    expect(ownerCtx.simulator?.fixed_expenses_month_cents).toBe(30000);
    expect(ownerCtx.simulator?.business_baseline.delivered_orders_30d).toBe(1);
    expect(
      ownerCtx.simulator?.offers.some((o) => o.id === offerId)
    ).toBe(true);

    // 3. OWNER: consultas financieras + Radar de Recompra con WhatsApp prearmado
    const topOfferRes = await app.fetch(
      new Request('http://localhost/api/v1/assistant/ask', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          question: '¿Cuál es mi oferta más rentable?',
          intent: 'top_offers',
        }),
      }),
      env
    );
    expect(topOfferRes.status).toBe(200);
    const topOfferData = (await topOfferRes.json()) as {
      reply: string;
      intent: string;
      items: Array<{ title: string }>;
    };
    expect(topOfferData.intent).toBe('top_offers');
    expect(topOfferData.reply).toContain('Hoodie Urbano Individual');

    const breakevenRes = await app.fetch(
      new Request('http://localhost/api/v1/assistant/ask', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          question: '¿Cuántas ventas faltan para punto de equilibrio?',
        }),
      }),
      env
    );
    const breakevenData = (await breakevenRes.json()) as {
      intent: string;
      reply: string;
    };
    expect(breakevenData.intent).toBe('breakeven_status');
    expect(breakevenData.reply).toContain('5'); // 30000 / 7000 = ceil(4.28) = 5 entregas

    const repurchaseRes = await app.fetch(
      new Request('http://localhost/api/v1/assistant/ask', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          question: '¿Qué clientes están listos para recomprar?',
          repurchase_days: 30,
        }),
      }),
      env
    );
    const repurchaseData = (await repurchaseRes.json()) as {
      intent: string;
      items: Array<{
        title: string;
        whatsapp_phone: string | null;
        whatsapp_text: string | null;
      }>;
    };
    expect(repurchaseData.intent).toBe('repurchase_radar');
    const luciaItem = repurchaseData.items.find((i) =>
      i.title.includes('Lucía')
    );
    expect(luciaItem).toBeDefined();
    expect(luciaItem?.whatsapp_phone).toBe('+51955555513');
    expect(luciaItem?.whatsapp_text).toContain('Lucía');

    // 4. CLIENT_MEMBER (Asesor): CERO acceso al simulador ni a consultas financieras, SÍ stock en vivo
    const memberCtxRes = await app.fetch(
      new Request('http://localhost/api/v1/assistant/context', {
        headers: { Authorization: `Bearer ${memberToken}` },
      }),
      env
    );
    expect(memberCtxRes.status).toBe(200);
    const memberCtx = (await memberCtxRes.json()) as {
      can_see_financials: boolean;
      simulator: unknown;
    };
    expect(memberCtx.can_see_financials).toBe(false);
    expect(memberCtx.simulator).toBeNull();

    // Asesor intenta preguntar por margen / costos -> bloqueado educadamente
    const memberBlockedRes = await app.fetch(
      new Request('http://localhost/api/v1/assistant/ask', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${memberToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          question: '¿Cuál es el costo y margen del Hoodie Urbano?',
        }),
      }),
      env
    );
    expect(memberBlockedRes.status).toBe(200);
    const memberBlocked = (await memberBlockedRes.json()) as {
      intent: string;
      reply: string;
    };
    expect(memberBlocked.intent).toBe('restricted_financial');
    expect(memberBlocked.reply).not.toContain('50.00');

    // Asesor consulta stock por SKU / nombre -> permitido, muestra unidades y PVP sin costo COGS
    const memberStockRes = await app.fetch(
      new Request('http://localhost/api/v1/assistant/ask', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${memberToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          question: 'stock hoodie negro',
        }),
      }),
      env
    );
    expect(memberStockRes.status).toBe(200);
    const memberStock = (await memberStockRes.json()) as {
      intent: string;
      items: Array<{ title: string; subtitle: string; badge: string }>;
    };
    expect(memberStock.intent).toBe('stock_lookup');
    expect(memberStock.items[0]?.title).toContain('Hoodie Urbano');
    expect(memberStock.items[0]?.badge).toBe('4 uds');
    expect(memberStock.items[0]?.subtitle).not.toContain('COGS');
  });
});
