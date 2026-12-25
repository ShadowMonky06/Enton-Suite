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

describe('Fase 14: Importador Masivo Excel/CSV con Agrupación de Variantes, Kárdex Automático de Stock y Lista Sugerida de Reposición', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    closeDb?.();
    closeDb = null;
  });

  it('importa productos/variantes en lote, actualiza stock en modo suma, audita Kárdex completo en venta/devolución/reposición y oculta costos a asesores', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const ownerToken = await loginAs(db, 'daniela@lumiaskincare.com');
    const memberToken = await loginAs(db, 'sofia@lumiaskincare.com');

    // 1. Importación masiva (4 filas -> 2 productos padre, 4 variantes SKU, una con SKU auto-generado)
    const imp1Res = await app.fetch(
      new Request('http://localhost/api/v1/profitability/products/import', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          mode: 'upsert',
          update_stock_mode: 'set',
          rows: [
            {
              row_number: 2,
              product_name: 'Track Pant Oversize',
              category: 'Pantalones',
              sku: 'TP-NEG-S',
              axis1_name: 'Color',
              axis1_value: 'Negro',
              axis2_name: 'Talla',
              axis2_value: 'S',
              unit_price_cents: 4900,
              unit_cost_cents: 2100,
              stock_qty: 4,
              low_stock_threshold: 5,
            },
            {
              row_number: 3,
              product_name: 'Track Pant Oversize',
              category: 'Pantalones',
              sku: 'TP-NEG-M',
              axis1_name: 'Color',
              axis1_value: 'Negro',
              axis2_name: 'Talla',
              axis2_value: 'M',
              unit_price_cents: 4900,
              unit_cost_cents: 2100,
              stock_qty: 20,
              low_stock_threshold: 5,
            },
            {
              row_number: 4,
              product_name: 'Track Pant Oversize',
              category: 'Pantalones',
              sku: 'TP-GRI-L',
              axis1_name: 'Color',
              axis1_value: 'Gris',
              axis2_name: 'Talla',
              axis2_value: 'L',
              unit_price_cents: 4900,
              unit_cost_cents: 2200,
              stock_qty: 12,
              low_stock_threshold: 5,
            },
            {
              row_number: 5,
              product_name: 'Polo Boxy Heavy',
              category: 'Polos',
              sku: null, // auto-generado
              axis1_name: 'Color',
              axis1_value: 'Blanco',
              unit_price_cents: 3900,
              unit_cost_cents: 1600,
              stock_qty: 15,
              low_stock_threshold: 6,
            },
          ],
        }),
      }),
      env
    );
    expect(imp1Res.status).toBe(201);
    const imp1 = (await imp1Res.json()) as {
      ok: boolean;
      products_created: number;
      variants_created: number;
      variants_updated: number;
    };
    expect(imp1.ok).toBe(true);
    expect(imp1.products_created).toBe(2);
    expect(imp1.variants_created).toBe(4);
    expect(imp1.variants_updated).toBe(0);

    // Verificar agrupación del producto padre (stock total = 4 + 20 + 12 = 36)
    const prodsRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/products', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
      env
    );
    const prodsData = (await prodsRes.json()) as {
      products: Array<{
        id: string;
        name: string;
        stock_qty: number;
        variants: Array<{ id: string; sku: string; stock_qty: number }>;
      }>;
    };
    const trackPant = prodsData.products.find(
      (p) => p.name === 'Track Pant Oversize'
    );
    expect(trackPant).toBeDefined();
    expect(trackPant?.stock_qty).toBe(36);
    expect(trackPant?.variants).toHaveLength(3);

    const varNegS = trackPant!.variants.find((v) => v.sku === 'TP-NEG-S')!;
    const varNegM = trackPant!.variants.find((v) => v.sku === 'TP-NEG-M')!;

    // 2. Re-importar TP-NEG-M en modo upsert + add (+10 unidades -> 20 pasa a 30)
    const imp2Res = await app.fetch(
      new Request('http://localhost/api/v1/profitability/products/import', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          mode: 'upsert',
          update_stock_mode: 'add',
          rows: [
            {
              row_number: 2,
              product_name: 'Track Pant Oversize',
              sku: 'TP-NEG-M',
              variant_label: 'Negro · M',
              unit_price_cents: 4900,
              unit_cost_cents: 2150,
              stock_qty: 10,
            },
          ],
        }),
      }),
      env
    );
    expect(imp2Res.status).toBe(201);
    const imp2 = (await imp2Res.json()) as { variants_updated: number };
    expect(imp2.variants_updated).toBe(1);

    // 3. Re-importar TP-NEG-M en modo create_only -> debe omitirse con aviso
    const imp3Res = await app.fetch(
      new Request('http://localhost/api/v1/profitability/products/import', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          mode: 'create_only',
          update_stock_mode: 'set',
          rows: [
            {
              row_number: 2,
              product_name: 'Track Pant Oversize',
              sku: 'TP-NEG-M',
              unit_price_cents: 4900,
              stock_qty: 5,
            },
          ],
        }),
      }),
      env
    );
    const imp3 = (await imp3Res.json()) as {
      skipped_count: number;
      errors: Array<{ sku: string }>;
    };
    expect(imp3.skipped_count).toBe(1);
    expect(imp3.errors[0]?.sku).toBe('TP-NEG-M');

    // 4. Crear oferta y cerrar 1 venta (descuenta TP-NEG-S de 4 -> 2, registrando 'sale_won')
    //    Luego marcarla Devuelto (devuelve TP-NEG-S de 2 -> 4, registrando 'return_restored')
    const offerRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/offers', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          code: 'TP_PACK2',
          name: 'Pack 2 Track Pants',
          offer_type: 'fixed_pack',
          sale_price_cents: 9000,
          required_qty: 2,
          components: [{ product_id: trackPant!.id, quantity: 2 }],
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
        body: JSON.stringify({ title: 'Pedido Kárdex Test', source: 'META' }),
      }),
      env
    );
    const { deal } = (await dealRes.json()) as { deal: { id: string } };

    const moveRes = await app.fetch(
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
                variants: [{ variant_id: varNegS.id, quantity: 2 }],
              },
            ],
          },
        }),
      }),
      env
    );
    expect(moveRes.status).toBe(200);
    const mv = (await moveRes.json()) as { offer_sale_ids: string[] };

    // Verificar lista sugerida de reposición cuando TP-NEG-S está en stock 2 (<= threshold 5)
    const repOwnerRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/profitability/replenishment?cover_days=30',
        { headers: { Authorization: `Bearer ${ownerToken}` } }
      ),
      env
    );
    expect(repOwnerRes.status).toBe(200);
    const repOwner = (await repOwnerRes.json()) as {
      can_see_costs: boolean;
      summary: { skus_to_restock: number; total_estimated_capital_cents: number };
      items: Array<{
        sku: string;
        stock_qty: number;
        sold_30d: number;
        suggested_order_qty: number;
        estimated_restock_cost_cents: number;
      }>;
    };
    expect(repOwner.can_see_costs).toBe(true);
    const negSRep = repOwner.items.find((i) => i.sku === 'TP-NEG-S');
    expect(negSRep).toBeDefined();
    expect(negSRep?.stock_qty).toBe(2);
    expect(negSRep?.sold_30d).toBe(2);
    expect(negSRep?.suggested_order_qty).toBeGreaterThanOrEqual(8);
    expect(negSRep?.estimated_restock_cost_cents).toBeGreaterThan(0);

    // Devolver el pedido -> debe restaurar stock y escribir 'return_restored' en Kárdex
    await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/fulfillment/${mv.offer_sale_ids[0]}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            status: 'returned',
            return_shipping_loss_cents: 1000,
            return_reason: 'Rechazó contraentrega',
          }),
        }
      ),
      env
    );

    // 5. Reposición directa con cambio de costo en TP-NEG-S (+15 uds, nuevo costo S/ 23.00)
    const restockRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/variants/${varNegS.id}/restock`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            qty_delta: 15,
            movement_type: 'restock',
            new_unit_cost_cents: 2300,
            notes: 'Reposición Taller Gamarra F001-99',
          }),
        }
      ),
      env
    );
    expect(restockRes.status).toBe(201);
    const restockData = (await restockRes.json()) as {
      qty_before: number;
      qty_after: number;
      unit_cost_cents: number;
    };
    expect(restockData.qty_before).toBe(4);
    expect(restockData.qty_after).toBe(19);
    expect(restockData.unit_cost_cents).toBe(2300);

    // 6. Verificar Kárdex completo de TP-NEG-S (import -> sale_won -> return_restored -> restock)
    const kardexRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/kardex?variant_id=${varNegS.id}`,
        { headers: { Authorization: `Bearer ${ownerToken}` } }
      ),
      env
    );
    expect(kardexRes.status).toBe(200);
    const kardex = (await kardexRes.json()) as {
      can_see_costs: boolean;
      movements: Array<{
        movement_type: string;
        qty_delta: number;
        qty_after: number;
        unit_cost_cents: number | null;
      }>;
    };
    expect(kardex.can_see_costs).toBe(true);
    const types = kardex.movements.map((m) => m.movement_type);
    expect(types).toContain('import');
    expect(types).toContain('sale_won');
    expect(types).toContain('return_restored');
    expect(types).toContain('restock');

    // Verificar Kárdex de TP-NEG-M (20 -> +10 = 30)
    const kardexMRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/kardex?variant_id=${varNegM.id}`,
        { headers: { Authorization: `Bearer ${ownerToken}` } }
      ),
      env
    );
    const kardexM = (await kardexMRes.json()) as {
      movements: Array<{ qty_before: number; qty_delta: number; qty_after: number }>;
    };
    expect(
      kardexM.movements.some(
        (m) => m.qty_before === 20 && m.qty_delta === 10 && m.qty_after === 30
      )
    ).toBe(true);

    // 7. Privacidad por rol: CLIENT_MEMBER puede ver movimientos de Kárdex y cantidades, pero NUNCA costos
    const memberKardexRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/kardex?variant_id=${varNegS.id}`,
        { headers: { Authorization: `Bearer ${memberToken}` } }
      ),
      env
    );
    expect(memberKardexRes.status).toBe(200);
    const memberKardex = (await memberKardexRes.json()) as {
      can_see_costs: boolean;
      movements: Array<{ unit_cost_cents: number | null }>;
    };
    expect(memberKardex.can_see_costs).toBe(false);
    expect(memberKardex.movements.every((m) => m.unit_cost_cents === null)).toBe(
      true
    );

    const memberRepRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/replenishment', {
        headers: { Authorization: `Bearer ${memberToken}` },
      }),
      env
    );
    expect(memberRepRes.status).toBe(200);
    const memberRep = (await memberRepRes.json()) as {
      can_see_costs: boolean;
      summary: { total_estimated_capital_cents: number | null };
    };
    expect(memberRep.can_see_costs).toBe(false);
    expect(memberRep.summary.total_estimated_capital_cents).toBeNull();
  });
});
