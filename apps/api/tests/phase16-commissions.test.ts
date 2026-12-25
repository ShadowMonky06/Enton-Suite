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

describe('Fase 16: Liquidación Automática de Comisiones de Asesores (COD, Metas, Bonos, Candado Anti Doble Pago y RBAC)', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    closeDb?.();
    closeDb = null;
  });

  it('calcula elegibilidad Entregado+Cobrado COD, bono mensual deduplicado, penalidad devolución, bloqueo anti doble pago, anulación y privacidad CLIENT_MEMBER', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const ownerToken = await loginAs(db, 'daniela@lumiaskincare.com');
    const repToken = await loginAs(db, 'sofia@lumiaskincare.com');
    const currentMonth = new Date().toISOString().slice(0, 7);

    // 1. Configurar despachos manuales (COD) + producto con costo secreto 4200 + oferta 10% comisión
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
          auto_deliver_on_won: false,
          require_offer_on_won: true,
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
          sku: 'COM-SET-01',
          name: 'Kit Glow Serum',
          category: 'Skincare',
          unit_price_cents: 10000,
          unit_cost_cents: 4200,
          has_variants: true,
          variants: [
            {
              sku: 'COM-SET-STD',
              variant_label: 'Estándar 50ml',
              unit_cost_cents: 4200,
              stock_qty: 50,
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
    const [varId] = variant_ids;

    const offerRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/offers', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          code: 'KIT_GLOW_100',
          name: 'Kit Glow 100',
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

    // 2. Configurar regla para Sofía (usr_lumia_rep): % oferta (10%), Entregado+Cobrado COD,
    //    meta $150 -> bono $25, penalidad por devolución $5
    const ruleRes = await app.fetch(
      new Request('http://localhost/api/v1/commissions/rules/usr_lumia_rep', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          commission_mode: 'offer_default',
          rate_pct: 5,
          fixed_per_order_cents: 0,
          eligibility_rule: 'delivered_and_paid',
          monthly_goal_cents: 15000,
          goal_bonus_cents: 2500,
          return_penalty_cents: 500,
          notes: 'Regla comercial Sofía',
        }),
      }),
      env
    );
    expect(ruleRes.status).toBe(200);

    // Helper para crear un negocio ganado de $100 asignado a un ownerId
    async function createWonSaleFor(ownerId: string, label: string) {
      const cRes = await app.fetch(
        new Request('http://localhost/api/v1/contacts', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            first_name: label,
            last_name: 'Cliente',
            phone: '+51911223344',
            source: 'WHATSAPP',
            owner_id: ownerId,
          }),
        }),
        env
      );
      const { contact } = (await cRes.json()) as { contact: { id: string } };

      const dRes = await app.fetch(
        new Request('http://localhost/api/v1/deals', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            title: `Pedido ${label}`,
            primary_contact_id: contact.id,
            owner_id: ownerId,
            source: 'WHATSAPP',
          }),
        }),
        env
      );
      const { deal } = (await dRes.json()) as { deal: { id: string } };

      const wRes = await app.fetch(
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
                  variants: [{ variant_id: varId, quantity: 1 }],
                },
              ],
            },
          }),
        }),
        env
      );
      expect(wRes.status).toBe(200);
      const wJson = (await wRes.json()) as { offer_sale_ids: string[] };
      return { dealId: deal.id, saleId: wJson.offer_sale_ids[0] };
    }

    // 3. Venta A (Sofía): aún en 'pending' -> comisión bloqueada (no elegible todavía)
    const saleA = await createWonSaleFor('usr_lumia_rep', 'VentaA');

    const sumPendingRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/commissions/rep/usr_lumia_rep?month=${currentMonth}`,
        { headers: { Authorization: `Bearer ${ownerToken}` } }
      ),
      env
    );
    const sumPending = (await sumPendingRes.json()) as {
      rep: {
        eligible_orders_count: number;
        pending_delivery_count: number;
        net_payable_now_cents: number;
        blocked_commission_cents: number;
      };
    };
    expect(sumPending.rep.eligible_orders_count).toBe(0);
    expect(sumPending.rep.pending_delivery_count).toBe(1);
    expect(sumPending.rep.net_payable_now_cents).toBe(0);
    expect(sumPending.rep.blocked_commission_cents).toBe(1000);

    // Marcar Venta A como 'delivered' SIN cobrar COD -> sigue bloqueada en pending_payment
    await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/fulfillment/${saleA.saleId}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ status: 'delivered' }),
        }
      ),
      env
    );

    const sumUnpaidRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/commissions/rep/usr_lumia_rep?month=${currentMonth}`,
        { headers: { Authorization: `Bearer ${ownerToken}` } }
      ),
      env
    );
    const sumUnpaid = (await sumUnpaidRes.json()) as {
      rep: {
        eligible_orders_count: number;
        pending_payment_count: number;
        blocked_commission_cents: number;
      };
    };
    expect(sumUnpaid.rep.eligible_orders_count).toBe(0);
    expect(sumUnpaid.rep.pending_payment_count).toBe(1);
    expect(sumUnpaid.rep.blocked_commission_cents).toBe(1000);

    // Cobrar Venta A 100% -> se desbloquea comisión base $10 (1000 cents)
    await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/fulfillment/${saleA.saleId}/collect`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount_cents: 10000,
            payment_method: 'CASH',
          }),
        }
      ),
      env
    );

    // 4. Venta B (Sofía): Entregada + Cobrada -> alcanza meta $150 ($200 total) y desbloquea bono $25!
    const saleB = await createWonSaleFor('usr_lumia_rep', 'VentaB');
    await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/fulfillment/${saleB.saleId}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ status: 'delivered' }),
        }
      ),
      env
    );
    await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/fulfillment/${saleB.saleId}/collect`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount_cents: 10000,
            payment_method: 'YAPE_PLIN',
          }),
        }
      ),
      env
    );

    // 5. Venta C (Sofía): Devuelta COD -> 0 comisión + penalidad $5 (500 cents)
    const saleC = await createWonSaleFor('usr_lumia_rep', 'VentaC');
    await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/fulfillment/${saleC.saleId}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            status: 'returned',
            return_shipping_loss_cents: 800,
          }),
        }
      ),
      env
    );

    // También creamos una venta para Daniela (owner) para verificar privacidad RBAC de Sofía después
    const saleOwner = await createWonSaleFor('usr_lumia_owner', 'VentaDaniela');
    await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/fulfillment/${saleOwner.saleId}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ status: 'delivered' }),
        }
      ),
      env
    );
    await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/fulfillment/${saleOwner.saleId}/collect`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ amount_cents: 10000, payment_method: 'CASH' }),
        }
      ),
      env
    );

    // Verificar cálculo en vivo de Sofía: Base 2000 + Bono 2500 - Penalidad 500 = 4000
    const beforeSettleRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/commissions/rep/usr_lumia_rep?month=${currentMonth}`,
        { headers: { Authorization: `Bearer ${ownerToken}` } }
      ),
      env
    );
    const beforeSettle = (await beforeSettleRes.json()) as {
      rep: {
        eligible_orders_count: number;
        returned_orders_count: number;
        goal_reached: boolean;
        eligible_base_commission_cents: number;
        pending_bonus_cents: number;
        unsettled_penalties_cents: number;
        net_payable_now_cents: number;
      };
    };
    expect(beforeSettle.rep.eligible_orders_count).toBe(2);
    expect(beforeSettle.rep.returned_orders_count).toBe(1);
    expect(beforeSettle.rep.goal_reached).toBe(true);
    expect(beforeSettle.rep.eligible_base_commission_cents).toBe(2000);
    expect(beforeSettle.rep.pending_bonus_cents).toBe(2500);
    expect(beforeSettle.rep.unsettled_penalties_cents).toBe(500);
    expect(beforeSettle.rep.net_payable_now_cents).toBe(4000);

    // 6. Generar Liquidación #1 para Sofía (+300 ajuste manual = 4300)
    const settle1Res = await app.fetch(
      new Request('http://localhost/api/v1/commissions/settlements', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          period_month: currentMonth,
          user_id: 'usr_lumia_rep',
          manual_adjustment_cents: 300,
          notes: 'Cierre quincena 1',
        }),
      }),
      env
    );
    expect(settle1Res.status).toBe(201);
    const settle1Json = (await settle1Res.json()) as {
      settlements: Array<{ id: string; total_payout_cents: number }>;
    };
    const settlement1Id = settle1Json.settlements[0].id;
    expect(settle1Json.settlements[0].total_payout_cents).toBe(4300);

    // Candado anti doble pago: intentar volver a liquidar mismos pedidos -> 409
    const dupSettleRes = await app.fetch(
      new Request('http://localhost/api/v1/commissions/settlements', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          period_month: currentMonth,
          user_id: 'usr_lumia_rep',
        }),
      }),
      env
    );
    expect(dupSettleRes.status).toBe(409);

    // Marcar Liquidación #1 como PAGADA
    const payRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/commissions/settlements/${settlement1Id}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            status: 'paid',
            payment_method: 'YAPE_PLIN',
            payment_reference: 'YP-9001',
          }),
        }
      ),
      env
    );
    expect(payRes.status).toBe(200);

    // 7. Nueva Venta D (Sofía) en el mismo mes: el bono mensual YA fue pagado -> pending_bonus_cents = 0!
    const saleD = await createWonSaleFor('usr_lumia_rep', 'VentaD');
    await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/fulfillment/${saleD.saleId}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ status: 'delivered' }),
        }
      ),
      env
    );
    await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/fulfillment/${saleD.saleId}/collect`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ amount_cents: 10000, payment_method: 'CASH' }),
        }
      ),
      env
    );

    const afterDRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/commissions/rep/usr_lumia_rep?month=${currentMonth}`,
        { headers: { Authorization: `Bearer ${ownerToken}` } }
      ),
      env
    );
    const afterD = (await afterDRes.json()) as {
      rep: {
        eligible_orders_count: number;
        goal_bonus_already_paid: boolean;
        pending_bonus_cents: number;
        net_payable_now_cents: number;
        already_paid_payout_cents: number;
      };
    };
    expect(afterD.rep.eligible_orders_count).toBe(1);
    expect(afterD.rep.goal_bonus_already_paid).toBe(true);
    expect(afterD.rep.pending_bonus_cents).toBe(0);
    expect(afterD.rep.net_payable_now_cents).toBe(1000);
    expect(afterD.rep.already_paid_payout_cents).toBe(4300);

    // Liquidar Venta D y luego ANULAR -> debe liberar Venta D nuevamente a elegible!
    const settle2Res = await app.fetch(
      new Request('http://localhost/api/v1/commissions/settlements', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          period_month: currentMonth,
          user_id: 'usr_lumia_rep',
        }),
      }),
      env
    );
    expect(settle2Res.status).toBe(201);
    const settlement2Id = (
      (await settle2Res.json()) as { settlements: Array<{ id: string }> }
    ).settlements[0].id;

    const voidRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/commissions/settlements/${settlement2Id}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            status: 'voided',
            notes: 'Corrección de periodo',
          }),
        }
      ),
      env
    );
    expect(voidRes.status).toBe(200);

    const afterVoidRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/commissions/rep/usr_lumia_rep?month=${currentMonth}`,
        { headers: { Authorization: `Bearer ${ownerToken}` } }
      ),
      env
    );
    const afterVoid = (await afterVoidRes.json()) as {
      rep: { eligible_orders_count: number; net_payable_now_cents: number };
    };
    expect(afterVoid.rep.eligible_orders_count).toBe(1);
    expect(afterVoid.rep.net_payable_now_cents).toBe(1000);

    // 8. RBAC ESTRICTO Y PRIVACIDAD FINANCIERA PARA CLIENT_MEMBER (Sofía)
    const memberSumRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/commissions/summary?month=${currentMonth}`,
        { headers: { Authorization: `Bearer ${repToken}` } }
      ),
      env
    );
    expect(memberSumRes.status).toBe(200);
    const memberSumText = await memberSumRes.text();
    const memberSum = JSON.parse(memberSumText) as {
      scope: string;
      reps: Array<{ user_id: string }>;
    };
    expect(memberSum.scope).toBe('self');
    expect(memberSum.reps).toHaveLength(1);
    expect(memberSum.reps[0].user_id).toBe('usr_lumia_rep');
    // Nunca filtra ventas de Daniela ni el costo interno (4200)
    expect(memberSumText).not.toContain('VentaDaniela');
    expect(memberSumText).not.toContain('4200');
    expect(memberSumText).not.toContain('cogs');

    // Sofía NO puede consultar detalle de Daniela -> 403
    const forbidOtherRep = await app.fetch(
      new Request(
        `http://localhost/api/v1/commissions/rep/usr_lumia_owner?month=${currentMonth}`,
        { headers: { Authorization: `Bearer ${repToken}` } }
      ),
      env
    );
    expect(forbidOtherRep.status).toBe(403);

    // Sofía NO puede editar reglas ni generar liquidaciones -> 403
    const forbidRule = await app.fetch(
      new Request('http://localhost/api/v1/commissions/rules/usr_lumia_rep', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${repToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ commission_mode: 'fixed_pct', rate_pct: 50 }),
      }),
      env
    );
    expect(forbidRule.status).toBe(403);

    const forbidSettle = await app.fetch(
      new Request('http://localhost/api/v1/commissions/settlements', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${repToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          period_month: currentMonth,
          user_id: 'usr_lumia_rep',
        }),
      }),
      env
    );
    expect(forbidSettle.status).toBe(403);

    // Sofía SÍ puede ver su propia boleta, pero NO una boleta de Daniela
    const ownReceipt = await app.fetch(
      new Request(
        `http://localhost/api/v1/commissions/settlements/${settlement1Id}`,
        { headers: { Authorization: `Bearer ${repToken}` } }
      ),
      env
    );
    expect(ownReceipt.status).toBe(200);
    const ownReceiptJson = (await ownReceipt.json()) as {
      items: Array<{ item_kind: string }>;
    };
    // 2 pedidos ganados + 1 penalidad devolución = 3 ítems congelados
    expect(ownReceiptJson.items).toHaveLength(3);

    // Liquidar a Daniela y verificar que Sofía recibe 403 al intentar abrir su boleta
    const ownerSettleRes = await app.fetch(
      new Request('http://localhost/api/v1/commissions/settlements', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          period_month: currentMonth,
          user_id: 'usr_lumia_owner',
        }),
      }),
      env
    );
    expect(ownerSettleRes.status).toBe(201);
    const ownerSettlementId = (
      (await ownerSettleRes.json()) as { settlements: Array<{ id: string }> }
    ).settlements[0].id;

    const forbidOtherReceipt = await app.fetch(
      new Request(
        `http://localhost/api/v1/commissions/settlements/${ownerSettlementId}`,
        { headers: { Authorization: `Bearer ${repToken}` } }
      ),
      env
    );
    expect(forbidOtherReceipt.status).toBe(403);
  });
});
