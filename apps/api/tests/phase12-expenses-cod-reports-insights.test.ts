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

function getPreviousMonthIso(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return m <= 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

describe('Fase 12: Gastos Fijos + Punto de Equilibrio, Caja COD en Entregas, Reporte Diario con Rentabilidad y Puente Rentabilidad -> EntonGrowth', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    closeDb?.();
    closeDb = null;
  });

  it('calcula Punto de Equilibrio con duplicación mensual, concilia caja COD, enriquece Reporte Diario y dispara alertas P1-P3 + cohortes LTA reales', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const lumiaToken = await loginAs(db, 'daniela@lumiaskincare.com');

    const currentMonth = new Date().toISOString().slice(0, 7);
    const prevMonth = getPreviousMonthIso(currentMonth);
    const todayDate = new Date().toISOString().slice(0, 10);

    // 1. Configurar NRUS (0% IGV) para aritmética limpia y sin pauta previa en growth_ad_creatives
    await db.batch([
      db.prepare(`DELETE FROM growth_ad_creatives WHERE tenant_id = 'ten_lumia_b2c'`),
      db.prepare(`DELETE FROM growth_recommendations WHERE tenant_id = 'ten_lumia_b2c'`),
    ]);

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
          auto_deliver_on_won: true,
          require_offer_on_won: true,
          manual_ad_spend_cents: 0,
        }),
      }),
      env
    );
    expect(cfgRes.status).toBe(200);

    // 2. Crear gastos fijos en el mes anterior (1 recurrente de S/ 250 + 1 no recurrente de S/ 90)
    const exp1Res = await app.fetch(
      new Request('http://localhost/api/v1/profitability/expenses', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          period_month: prevMonth,
          category: 'Alquiler / Local',
          name: 'Alquiler Taller Principal',
          amount_cents: 25000,
          recurring: true,
        }),
      }),
      env
    );
    expect(exp1Res.status).toBe(201);

    const exp2Res = await app.fetch(
      new Request('http://localhost/api/v1/profitability/expenses', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          period_month: prevMonth,
          category: 'Operativo',
          name: 'Reparación única luz',
          amount_cents: 9000,
          recurring: false,
        }),
      }),
      env
    );
    expect(exp2Res.status).toBe(201);

    // Duplicar mes anterior hacia currentMonth (solo copia recurrentes -> 1 gasto de S/ 250)
    const dupRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/expenses/duplicate-previous', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ target_month: currentMonth }),
      }),
      env
    );
    expect(dupRes.status).toBe(200);
    const dupJson = (await dupRes.json()) as { copied_count: number };
    expect(dupJson.copied_count).toBe(1);

    // Segunda duplicación es idempotente (0 duplicados)
    const dupRes2 = await app.fetch(
      new Request('http://localhost/api/v1/profitability/expenses/duplicate-previous', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ target_month: currentMonth }),
      }),
      env
    );
    const dupJson2 = (await dupRes2.json()) as { copied_count: number };
    expect(dupJson2.copied_count).toBe(0);

    // 3. Crear producto con stock bajo tras ventas (stock=5, threshold=4) y oferta S/ 100 (COGS S/ 50 -> contrib S/ 50)
    const prodRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/products', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sku: 'POL-BAS',
          name: 'Polo Oversize Heavy',
          category: 'Polos',
          unit_price_cents: 10000,
          unit_cost_cents: 5000,
          has_variants: true,
          variants: [
            {
              sku: 'POL-NEG-L',
              variant_label: 'Negro · L',
              unit_cost_cents: 5000,
              stock_qty: 5,
              low_stock_threshold: 4,
            },
          ],
        }),
      }),
      env
    );
    expect(prodRes.status).toBe(201);
    const { id: prodId, variant_ids } = (await prodRes.json()) as {
      id: string;
      variant_ids: string[];
    };
    const [varPolo] = variant_ids;

    const offerRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/offers', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          code: 'POLO_1X100',
          name: 'Polo Heavy Individual',
          offer_type: 'single',
          sale_price_cents: 10000,
          required_qty: 1,
          components: [{ product_id: prodId, quantity: 1 }],
        }),
      }),
      env
    );
    expect(offerRes.status).toBe(201);
    const { id: offerId } = (await offerRes.json()) as { id: string };

    // Crear contacto recurrente atribuido a anuncio AD_LEAK_P12
    await db
      .prepare(
        `INSERT INTO contacts (id, tenant_id, first_name, last_name, phone, source, ctwa_ad_id)
         VALUES ('con_p12_repeat', 'ten_lumia_b2c', 'Camila', 'Recompra', '+51944444441', 'META', 'AD_LEAK_P12')`
      )
      .run();

    // Cerrar 2 compras entregadas del mismo contacto (stock: 5 -> 4 -> 3 <= threshold 4!)
    const saleIds: string[] = [];
    for (let idx = 1; idx <= 2; idx++) {
      const dRes = await app.fetch(
        new Request('http://localhost/api/v1/deals', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${lumiaToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            title: `Pedido Polo #${idx}`,
            primary_contact_id: 'con_p12_repeat',
            source: 'META',
          }),
        }),
        env
      );
      const { deal } = (await dRes.json()) as { deal: { id: string } };
      const moveRes = await app.fetch(
        new Request(`http://localhost/api/v1/deals/${deal.id}/move`, {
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
                  variants: [{ variant_id: varPolo, quantity: 1 }],
                },
              ],
            },
          }),
        }),
        env
      );
      expect(moveRes.status).toBe(200);
      const mv = (await moveRes.json()) as { offer_sale_ids: string[] };
      saleIds.push(mv.offer_sale_ids[0]);
    }

    // 4. Verificar Gastos Fijos + Punto de Equilibrio (2 entregas x S/ 50 = S/ 100 contrib vs S/ 250 fijos)
    //    -> breakeven_orders_needed = 5, orders_remaining = 3, progress = 40%, company_net_profit = -15000
    const expGetRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/expenses?month=${currentMonth}`,
        { headers: { Authorization: `Bearer ${lumiaToken}` } }
      ),
      env
    );
    expect(expGetRes.status).toBe(200);
    const expData = (await expGetRes.json()) as {
      expenses: Array<{ name: string; amount_cents: number }>;
      summary: {
        total_fixed_expenses_cents: number;
        delivered_orders_month: number;
        breakeven_orders_needed: number;
        orders_remaining_for_breakeven: number;
        breakeven_progress_pct: number;
        company_net_profit_cents: number;
      };
    };
    expect(expData.expenses).toHaveLength(1);
    expect(expData.summary.total_fixed_expenses_cents).toBe(25000);
    expect(expData.summary.delivered_orders_month).toBe(2);
    expect(expData.summary.breakeven_orders_needed).toBe(5);
    expect(expData.summary.orders_remaining_for_breakeven).toBe(3);
    expect(expData.summary.breakeven_progress_pct).toBe(40);
    expect(expData.summary.company_net_profit_cents).toBe(-15000);

    // También debe aparecer en GET /profitability/overview?range=this_month
    const ovRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/profitability/overview?range=this_month',
        { headers: { Authorization: `Bearer ${lumiaToken}` } }
      ),
      env
    );
    expect(ovRes.status).toBe(200);
    const ovData = (await ovRes.json()) as {
      fixed_expenses_summary: {
        total_fixed_expenses_cents: number;
        company_net_profit_cents: number;
        breakeven_orders_needed: number;
      };
    };
    expect(ovData.fixed_expenses_summary.total_fixed_expenses_cents).toBe(25000);
    expect(ovData.fixed_expenses_summary.breakeven_orders_needed).toBe(5);
    expect(ovData.fixed_expenses_summary.company_net_profit_cents).toBe(-15000);

    // 5. Conciliación de Caja COD en /fulfillment: ambos pedidos entregados están por rendir (S/ 200)
    const fulRes1 = await app.fetch(
      new Request(
        'http://localhost/api/v1/profitability/fulfillment?status=delivered_unpaid',
        { headers: { Authorization: `Bearer ${lumiaToken}` } }
      ),
      env
    );
    expect(fulRes1.status).toBe(200);
    const fulData1 = (await fulRes1.json()) as {
      counts: { delivered_unpaid_count: number; delivered_unpaid_cents: number };
      items: Array<{ id: string; paid_cents: number; balance_due_cents: number }>;
    };
    expect(fulData1.counts.delivered_unpaid_count).toBe(2);
    expect(fulData1.counts.delivered_unpaid_cents).toBe(20000);

    // Registrar cobro COD en 1 clic del primer pedido
    const collectRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/fulfillment/${saleIds[0]}/collect`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${lumiaToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount_cents: 10000,
            payment_method: 'CASH',
            reference_code: 'LIQ-OLVA-101',
          }),
        }
      ),
      env
    );
    expect(collectRes.status).toBe(201);
    const collectJson = (await collectRes.json()) as {
      total_paid_cents: number;
      balance_due_cents: number;
    };
    expect(collectJson.total_paid_cents).toBe(10000);
    expect(collectJson.balance_due_cents).toBe(0);

    const fulRes2 = await app.fetch(
      new Request('http://localhost/api/v1/profitability/fulfillment?status=all', {
        headers: { Authorization: `Bearer ${lumiaToken}` },
      }),
      env
    );
    const fulData2 = (await fulRes2.json()) as {
      counts: { delivered_unpaid_count: number; delivered_unpaid_cents: number };
    };
    expect(fulData2.counts.delivered_unpaid_count).toBe(1);
    expect(fulData2.counts.delivered_unpaid_cents).toBe(10000);

    // 6. Reporte Diario enriquecido con Rentabilidad del Día + Stock bajo por variante
    const dailyRes = await app.fetch(
      new Request(`http://localhost/api/v1/reports/daily?date=${todayDate}`, {
        headers: { Authorization: `Bearer ${lumiaToken}` },
      }),
      env
    );
    expect(dailyRes.status).toBe(200);
    const dailyData = (await dailyRes.json()) as {
      profitability_today: {
        enabled: boolean;
        can_see_financials: boolean;
        delivered_count: number;
        net_operating_profit_cents: number;
        low_stock_variants: Array<{ sku: string; stock_qty: number }>;
      };
      whatsapp_summary: string;
    };
    expect(dailyData.profitability_today.enabled).toBe(true);
    expect(dailyData.profitability_today.can_see_financials).toBe(true);
    expect(dailyData.profitability_today.delivered_count).toBe(2);
    expect(dailyData.profitability_today.net_operating_profit_cents).toBe(10000);
    expect(
      dailyData.profitability_today.low_stock_variants.some(
        (v) => v.sku === 'POL-NEG-L' && v.stock_qty === 3
      )
    ).toBe(true);
    expect(dailyData.whatsapp_summary).toContain('Rentabilidad operativa del día');
    expect(dailyData.whatsapp_summary).toContain('POL-NEG-L');

    // 7. Puente Rentabilidad -> EntonGrowth:
    //    - Insertar gasto S/ 160 en AD_LEAK_P12 (CPA S/ 80 > CPA Máximo S/ 50 -> alerta P1!)
    //    - Crear 1 pedido devuelto de AD_LEAK_P12 (1 de 3 = 33% devolución -> alerta P2!)
    //    - Variante POL-NEG-L vendida con stock 3 <= 4 -> alerta P3!
    await db
      .prepare(
        `INSERT INTO growth_ad_creatives
           (id, tenant_id, external_ad_id, ad_name, campaign_name, channel, spend, impressions, clicks, purchases, attributed_revenue)
         VALUES ('gad_p12_leak', 'ten_lumia_b2c', 'AD_LEAK_P12', 'Reel Polo Caro', 'Campaña Polos', 'META', 160, 5000, 180, 2, 200)`
      )
      .run();

    const d3Res = await app.fetch(
      new Request('http://localhost/api/v1/deals', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Pedido Polo #3 Devuelto',
          primary_contact_id: 'con_p12_repeat',
          source: 'META',
        }),
      }),
      env
    );
    const { deal: deal3 } = (await d3Res.json()) as { deal: { id: string } };
    const mv3Res = await app.fetch(
      new Request(`http://localhost/api/v1/deals/${deal3.id}/move`, {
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
                variants: [{ variant_id: varPolo, quantity: 1 }],
              },
            ],
          },
        }),
      }),
      env
    );
    const mv3 = (await mv3Res.json()) as { offer_sale_ids: string[] };
    await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/fulfillment/${mv3.offer_sale_ids[0]}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${lumiaToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            status: 'returned',
            return_shipping_loss_cents: 1500,
            return_reason: 'No contestó al courier',
          }),
        }
      ),
      env
    );

    const refreshRes = await app.fetch(
      new Request('http://localhost/api/v1/addons/growth/recommendations/refresh', {
        method: 'POST',
        headers: { Authorization: `Bearer ${lumiaToken}` },
      }),
      env
    );
    expect(refreshRes.status).toBe(200);
    const refreshData = (await refreshRes.json()) as {
      ok: boolean;
      generated_count: number;
      p1_cpa_alerts: number;
      p2_return_alerts: number;
      p3_stock_alerts: number;
    };
    expect(refreshData.ok).toBe(true);
    expect(refreshData.p1_cpa_alerts).toBeGreaterThanOrEqual(1);
    expect(refreshData.p2_return_alerts).toBeGreaterThanOrEqual(1);
    expect(refreshData.p3_stock_alerts).toBeGreaterThanOrEqual(1);
    expect(refreshData.generated_count).toBeGreaterThanOrEqual(3);

    const recsRes = await app.fetch(
      new Request('http://localhost/api/v1/addons/growth/recommendations', {
        headers: { Authorization: `Bearer ${lumiaToken}` },
      }),
      env
    );
    const recsJson = (await recsRes.json()) as {
      recommendations: Array<{ rule_code: string; priority_tier: number }>;
    };
    const codes = recsJson.recommendations.map((r) => r.rule_code);
    expect(codes).toContain('PROFIT_AD_CPA_EXCEEDS_MAX');
    expect(codes).toContain('PROFIT_AD_HIGH_RETURN_RATE');
    expect(codes).toContain('PROFIT_WINNER_VARIANT_LOW_STOCK');

    // 8. Verificar Cohortes LTA reales desde el CRM en EntonGrowth overview (Camila compró 2 veces = 100% recompra, LTA 90d = 200)
    const growthOvRes = await app.fetch(
      new Request('http://localhost/api/v1/addons/growth/overview?channel=ALL', {
        headers: { Authorization: `Bearer ${lumiaToken}` },
      }),
      env
    );
    expect(growthOvRes.status).toBe(200);
    const growthOv = (await growthOvRes.json()) as {
      cohorts_source: string;
      cohorts: Array<{
        cohort_month: string;
        customers_acquired: number;
        lta_90d: number;
        repeat_rate_90d_pct: number;
      }>;
    };
    expect(growthOv.cohorts_source).toBe('crm-live');
    const liveCoh = growthOv.cohorts.find(
      (c) => c.cohort_month === currentMonth
    );
    expect(liveCoh).toBeDefined();
    expect(liveCoh?.customers_acquired).toBe(1);
    expect(liveCoh?.lta_90d).toBe(200);
    expect(liveCoh?.repeat_rate_90d_pct).toBe(100);
  });
});
