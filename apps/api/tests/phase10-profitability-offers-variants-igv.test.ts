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

describe('Fase 10: Módulo Rentabilidad (Variantes SKU Multi-Nicho, 5 Modalidades incl. Pack Libre, IGV Perú, Oferta Obligatoria en Ganado y Cruce ctwa_ad_id → Oferta Vendida)', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    closeDb?.();
    closeDb = null;
  });

  it('valida SKU por variante, Pack Libre 3x100 con costo real por variante elegida, descuento/reversión de stock y candado obligatorio en Ganado (422)', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const auraToken = await loginAs(db, 'andrea@clinicaaura.pe');

    // 1. Configurar régimen tributario MYPE (IGV 18%, precio incluye IGV, compras SIN factura -> sin crédito fiscal)
    const cfgRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/config', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${auraToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          tax_regime: 'MYPE',
          igv_rate_pct: 18,
          prices_include_igv: true,
          costs_include_igv: false,
          require_offer_on_won: true,
          niche_preset: 'fashion',
        }),
      }),
      env
    );
    expect(cfgRes.status).toBe(200);
    const cfgJson = (await cfgRes.json()) as {
      config: { tax_regime: string; costs_include_igv: boolean; tax_configured: boolean };
    };
    expect(cfgJson.config.tax_regime).toBe('MYPE');
    expect(cfgJson.config.costs_include_igv).toBe(false);
    expect(cfgJson.config.tax_configured).toBe(true);

    // 2. Crear 2 productos de moda con variantes por Color y Talla (SKU único por variante)
    const p1Res = await app.fetch(
      new Request('http://localhost/api/v1/profitability/products', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auraToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sku: 'TP-OVS',
          name: 'Track Pant Oversize',
          category: 'Pantalones',
          product_kind: 'physical',
          unit_price_cents: 4500,
          unit_cost_cents: 2200,
          has_variants: true,
          track_inventory: true,
          variant_axes: ['Color', 'Talla'],
          variants: [
            {
              sku: 'TP-NEG-M',
              variant_label: 'Negro · M',
              attributes: { Color: 'Negro', Talla: 'M' },
              unit_cost_cents: 2200,
              stock_qty: 10,
            },
            {
              sku: 'TP-GRI-L',
              variant_label: 'Gris · L',
              attributes: { Color: 'Gris', Talla: 'L' },
              unit_cost_cents: 2400,
              stock_qty: 8,
            },
          ],
        }),
      }),
      env
    );
    expect(p1Res.status).toBe(201);
    const p1Json = (await p1Res.json()) as { id: string; variant_ids: string[] };
    const [varNegroM, varGrisL] = p1Json.variant_ids;

    const p2Res = await app.fetch(
      new Request('http://localhost/api/v1/profitability/products', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auraToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sku: 'SH-BAS',
          name: 'Short Deportivo',
          category: 'Shorts',
          product_kind: 'physical',
          unit_price_cents: 3500,
          unit_cost_cents: 1600,
          has_variants: true,
          track_inventory: true,
          variant_axes: ['Color', 'Talla'],
          variants: [
            {
              sku: 'SH-BLA-M',
              variant_label: 'Blanco · M',
              attributes: { Color: 'Blanco', Talla: 'M' },
              unit_cost_cents: 1600,
              stock_qty: 12,
            },
          ],
        }),
      }),
      env
    );
    expect(p2Res.status).toBe(201);
    const p2Json = (await p2Res.json()) as { id: string; variant_ids: string[] };
    const [varShortBlancoM] = p2Json.variant_ids;

    // 3. Crear Oferta 5.ª modalidad: Pack Libre "3 x S/ 100" (Mix & Match libre de talla/color)
    const offerRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/offers', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auraToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          code: 'PACK_3X100',
          name: 'Pack Libre 3 x S/ 100',
          offer_type: 'free_pack',
          sale_price_cents: 10000,
          required_qty: 3,
          free_pack_scope: 'products',
          free_pack_product_ids: [p1Json.id, p2Json.id],
          estimated_shipping_cents: 0,
          payment_fee_pct: 0,
          sales_commission_pct: 0,
        }),
      }),
      env
    );
    expect(offerRes.status).toBe(201);
    const offerJson = (await offerRes.json()) as { id: string };

    // Verificar preview de CPA máximo descontando IGV 18% sin factura:
    // Base = round(10000 / 1.18) = 8475.
    // COGS mín = 3 * 1600 = 4800 -> CPA máx mejor = 8475 - 4800 = 3675
    // COGS máx = 3 * 2400 = 7200 -> CPA máx conservador = 8475 - 7200 = 1275
    const listOffersRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/offers', {
        headers: { Authorization: `Bearer ${auraToken}` },
      }),
      env
    );
    expect(listOffersRes.status).toBe(200);
    const listOffers = (await listOffersRes.json()) as {
      offers: Array<{
        id: string;
        economics_preview: {
          net_revenue_cents: number;
          cogs_min_cents: number;
          cogs_max_cents: number;
          max_cpa_min_cents: number;
          max_cpa_max_cents: number;
        };
      }>;
    };
    const packOffer = listOffers.offers.find((o) => o.id === offerJson.id)!;
    expect(packOffer.economics_preview.net_revenue_cents).toBe(8475);
    expect(packOffer.economics_preview.cogs_min_cents).toBe(4800);
    expect(packOffer.economics_preview.cogs_max_cents).toBe(7200);
    expect(packOffer.economics_preview.max_cpa_min_cents).toBe(1275);
    expect(packOffer.economics_preview.max_cpa_max_cents).toBe(3675);

    // 4. Crear un deal y probar el CANDADO OBLIGATORIO al mover a Ganado sin oferta
    const createDealRes = await app.fetch(
      new Request('http://localhost/api/v1/deals', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auraToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Pedido Pack 3x100 Camila',
          amount_cents: 10000,
          source: 'META',
        }),
      }),
      env
    );
    expect(createDealRes.status).toBe(201);
    const { deal: createdDeal } = (await createDealRes.json()) as {
      deal: { id: string };
    };
    const dealId = createdDeal.id;

    // Intentar pasar a Ganado (stg_aura_5) SIN oferta -> 422 OFFER_REQUIRED_ON_WON
    const blockedWon = await app.fetch(
      new Request(`http://localhost/api/v1/deals/${dealId}/move`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${auraToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ stage_id: 'stg_aura_5' }),
      }),
      env
    );
    expect(blockedWon.status).toBe(422);
    const blockedBody = (await blockedWon.json()) as { code: string };
    expect(blockedBody.code).toBe('OFFER_REQUIRED_ON_WON');

    // Intentar cerrar Pack Libre 3x100 eligiendo solo 2 variantes -> 422 FREE_PACK_QTY_MISMATCH
    const wrongQtyWon = await app.fetch(
      new Request(`http://localhost/api/v1/deals/${dealId}/move`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${auraToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          stage_id: 'stg_aura_5',
          won_sale: {
            items: [
              {
                offer_id: offerJson.id,
                quantity_packs: 1,
                variants: [
                  { variant_id: varNegroM, quantity: 1 },
                  { variant_id: varGrisL, quantity: 1 },
                ],
              },
            ],
          },
        }),
      }),
      env
    );
    expect(wrongQtyWon.status).toBe(422);
    const wrongQtyBody = (await wrongQtyWon.json()) as { code: string };
    expect(wrongQtyBody.code).toBe('FREE_PACK_QTY_MISMATCH');

    // 5. Cerrar correctamente eligiendo las 3 variantes exactas:
    //    1× TP-NEG-M (2200) + 1× TP-GRI-L (2400) + 1× SH-BLA-M (1600) = 6200 COGS real!
    const validWon = await app.fetch(
      new Request(`http://localhost/api/v1/deals/${dealId}/move`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${auraToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          stage_id: 'stg_aura_5',
          won_sale: {
            items: [
              {
                offer_id: offerJson.id,
                quantity_packs: 1,
                variants: [
                  { variant_id: varNegroM, quantity: 1 },
                  { variant_id: varGrisL, quantity: 1 },
                  { variant_id: varShortBlancoM, quantity: 1 },
                ],
              },
            ],
          },
        }),
      }),
      env
    );
    expect(validWon.status).toBe(200);

    // Verificar descuento exacto de stock por variante
    const stockRows = await db
      .prepare(
        `SELECT id, stock_qty FROM product_variants WHERE id IN (?, ?, ?)`
      )
      .bind(varNegroM, varGrisL, varShortBlancoM)
      .all<{ id: string; stock_qty: number }>();
    const stockMap = new Map(stockRows.results.map((r) => [r.id, r.stock_qty]));
    expect(stockMap.get(varNegroM)).toBe(9);
    expect(stockMap.get(varGrisL)).toBe(7);
    expect(stockMap.get(varShortBlancoM)).toBe(11);

    // Verificar cálculo exacto en GET /profitability/overview:
    // Base = 8475, COGS exacto = 6200, IGV neto SUNAT = 1525, Utilidad / CPA máx = 8475 - 6200 = 2275
    const ovRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/overview?range=30d', {
        headers: { Authorization: `Bearer ${auraToken}` },
      }),
      env
    );
    expect(ovRes.status).toBe(200);
    const ov = (await ovRes.json()) as {
      growth_integration: { state: string; active: boolean };
      summary: {
        gross_revenue_cents: number;
        net_revenue_cents: number;
        igv_net_payable_cents: number;
        cogs_gross_cents: number;
        contribution_margin_cents: number;
      };
      by_offer: Array<{
        offer_code: string;
        cogs_gross_cents: number;
        max_cpa_cents: number;
        top_variants: Array<{ sku: string; units_sold: number }>;
      }>;
    };
    expect(ov.growth_integration.state).toBe('requested');
    expect(ov.summary.gross_revenue_cents).toBe(10000);
    expect(ov.summary.net_revenue_cents).toBe(8475);
    expect(ov.summary.igv_net_payable_cents).toBe(1525);
    expect(ov.summary.cogs_gross_cents).toBe(6200);
    expect(ov.summary.contribution_margin_cents).toBe(2275);
    expect(ov.by_offer[0].offer_code).toBe('PACK_3X100');
    expect(ov.by_offer[0].max_cpa_cents).toBe(2275);
    expect(ov.by_offer[0].top_variants.map((v) => v.sku).sort()).toEqual([
      'SH-BLA-M',
      'TP-GRI-L',
      'TP-NEG-M',
    ]);

    // 6. Mover el negocio de vuelta a Abierto (stg_aura_4) -> revierte stock automáticamente
    const reopenRes = await app.fetch(
      new Request(`http://localhost/api/v1/deals/${dealId}/move`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${auraToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ stage_id: 'stg_aura_4' }),
      }),
      env
    );
    expect(reopenRes.status).toBe(200);
    const restoredRows = await db
      .prepare(
        `SELECT id, stock_qty FROM product_variants WHERE id IN (?, ?, ?)`
      )
      .bind(varNegroM, varGrisL, varShortBlancoM)
      .all<{ id: string; stock_qty: number }>();
    const restoredMap = new Map(
      restoredRows.results.map((r) => [r.id, r.stock_qty])
    );
    expect(restoredMap.get(varNegroM)).toBe(10);
    expect(restoredMap.get(varGrisL)).toBe(8);
    expect(restoredMap.get(varShortBlancoM)).toBe(12);
  });

  it('el costo de marketing sigue al lead (ctwa_ad_id): clic en anuncio 3x100 pero compra 4x130 atribuye el CPA a 4x130 y refleja tabla Anuncio → Ofertas vendidas', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const lumiaToken = await loginAs(db, 'daniela@lumiaskincare.com'); // tiene ext_entongrowth activo

    // Configurar régimen NRUS para verificar también cálculo sin IGV
    await app.fetch(
      new Request('http://localhost/api/v1/profitability/config', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          tax_regime: 'NRUS',
          igv_rate_pct: 0,
          prices_include_igv: true,
          costs_include_igv: false,
        }),
      }),
      env
    );

    // Crear producto con variante
    const prodRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/products', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sku: 'POL-BAS',
          name: 'Polo Básico',
          category: 'Polos',
          unit_price_cents: 4000,
          unit_cost_cents: 1500,
          has_variants: true,
          variants: [
            {
              sku: 'POL-NEG-M',
              variant_label: 'Negro · M',
              unit_cost_cents: 1500,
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
    const [varPolNegM] = variant_ids;

    // Crear dos ofertas: Pack 3x100 y Pack 4x130
    const of3 = await app.fetch(
      new Request('http://localhost/api/v1/profitability/offers', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          code: 'OFR_3X100',
          name: 'Pack 3 x S/ 100',
          offer_type: 'free_pack',
          sale_price_cents: 10000,
          required_qty: 3,
          free_pack_scope: 'products',
          free_pack_product_ids: [prodId],
        }),
      }),
      env
    );
    const { id: offer3Id } = (await of3.json()) as { id: string };

    const of4 = await app.fetch(
      new Request('http://localhost/api/v1/profitability/offers', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          code: 'OFR_4X130',
          name: 'Pack 4 x S/ 130',
          offer_type: 'free_pack',
          sale_price_cents: 13000,
          required_qty: 4,
          free_pack_scope: 'products',
          free_pack_product_ids: [prodId],
        }),
      }),
      env
    );
    const { id: offer4Id } = (await of4.json()) as { id: string };

    // Limpiar creativos previos de Lumia e insertar anuncio Meta "AD_3X100" con S/ 60.00 de gasto
    await db
      .prepare(`DELETE FROM growth_ad_creatives WHERE tenant_id = 'ten_lumia_b2c'`)
      .run();
    await db
      .prepare(
        `INSERT INTO growth_ad_creatives
           (id, tenant_id, external_ad_id, ad_name, campaign_name, channel, spend, impressions, clicks, purchases, attributed_revenue)
         VALUES ('gad_ctwa_3x100', 'ten_lumia_b2c', 'AD_3X100', 'Video Reels · 3x100 Moda', 'Campaña CTWA Moda', 'META', 60, 4000, 180, 2, 230)`
      )
      .run();

    // Crear 2 leads que hicieron clic en el MISMO anuncio AD_3X100
    await db.batch([
      db.prepare(
        `INSERT INTO contacts (id, tenant_id, first_name, last_name, phone, source, ctwa_ad_id)
         VALUES ('con_lead_a', 'ten_lumia_b2c', 'Lucía', 'LeadA', '+51911111111', 'META', 'AD_3X100')`
      ),
      db.prepare(
        `INSERT INTO contacts (id, tenant_id, first_name, last_name, phone, source, ctwa_ad_id)
         VALUES ('con_lead_b', 'ten_lumia_b2c', 'Marco', 'LeadB', '+51922222222', 'META', 'AD_3X100')`
      ),
    ]);

    // Lead A compra 3x100; Lead B hace upsell y compra 4x130!
    const d1Res = await app.fetch(
      new Request('http://localhost/api/v1/deals', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Compra Lucía',
          primary_contact_id: 'con_lead_a',
          source: 'META',
        }),
      }),
      env
    );
    const { deal: dealAObj } = (await d1Res.json()) as { deal: { id: string } };
    const dealA = dealAObj.id;

    const d2Res = await app.fetch(
      new Request('http://localhost/api/v1/deals', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Upsell Marco 4x130',
          primary_contact_id: 'con_lead_b',
          source: 'META',
        }),
      }),
      env
    );
    const { deal: dealBObj } = (await d2Res.json()) as { deal: { id: string } };
    const dealB = dealBObj.id;

    await app.fetch(
      new Request(`http://localhost/api/v1/deals/${dealA}/move`, {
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
                offer_id: offer3Id,
                quantity_packs: 1,
                variants: [{ variant_id: varPolNegM, quantity: 3 }],
              },
            ],
          },
        }),
      }),
      env
    );

    await app.fetch(
      new Request(`http://localhost/api/v1/deals/${dealB}/move`, {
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
                offer_id: offer4Id,
                quantity_packs: 1,
                variants: [{ variant_id: varPolNegM, quantity: 4 }],
              },
            ],
          },
        }),
      }),
      env
    );

    // Consultar Rentabilidad:
    // Gasto AD_3X100 = 6000 centavos / 2 ventas cerradas = 3000 centavos de CPA por venta!
    // Oferta 3x100: rev 10000 - COGS 4500 = contrib 5500; CPA atribuido 3000 -> utilidad neta 2500
    // Oferta 4x130: rev 13000 - COGS 6000 = contrib 7000; CPA atribuido 3000 -> utilidad neta 4000
    const ovRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/overview?range=30d', {
        headers: { Authorization: `Bearer ${lumiaToken}` },
      }),
      env
    );
    expect(ovRes.status).toBe(200);
    const ov = (await ovRes.json()) as {
      growth_integration: { state: string; active: boolean };
      summary: {
        marketing_spend_cents: number;
        real_cpa_cents: number;
        net_profit_cents: number;
      };
      by_offer: Array<{
        offer_code: string;
        real_cpa_cents: number;
        max_cpa_cents: number;
        attributed_marketing_spend_cents: number;
        net_profit_cents: number;
      }>;
      ad_to_offers: Array<{
        ad_id: string;
        spend_cents: number;
        leads_count: number;
        cpl_cents: number;
        won_deals_count: number;
        cpa_cents: number;
        offers_sold: Array<{ offer_code: string; deals_count: number }>;
      }>;
    };

    expect(ov.growth_integration.state).toBe('active');
    expect(ov.summary.marketing_spend_cents).toBe(6000);
    expect(ov.summary.real_cpa_cents).toBe(3000);
    expect(ov.summary.net_profit_cents).toBe(6500);

    const row3 = ov.by_offer.find((o) => o.offer_code === 'OFR_3X100')!;
    const row4 = ov.by_offer.find((o) => o.offer_code === 'OFR_4X130')!;
    expect(row3.max_cpa_cents).toBe(5500);
    expect(row3.real_cpa_cents).toBe(3000);
    expect(row3.net_profit_cents).toBe(2500);
    expect(row4.max_cpa_cents).toBe(7000);
    expect(row4.real_cpa_cents).toBe(3000);
    expect(row4.net_profit_cents).toBe(4000);

    // Tabla Anuncio -> Ofertas vendidas de verdad muestra AMBAS ofertas bajo AD_3X100
    const adRow = ov.ad_to_offers.find((a) => a.ad_id === 'AD_3X100')!;
    expect(adRow.spend_cents).toBe(6000);
    expect(adRow.leads_count).toBe(2);
    expect(adRow.cpl_cents).toBe(3000);
    expect(adRow.won_deals_count).toBe(2);
    expect(adRow.cpa_cents).toBe(3000);
    expect(adRow.offers_sold.map((o) => o.offer_code).sort()).toEqual([
      'OFR_3X100',
      'OFR_4X130',
    ]);
  });

  it('refleja estado "quoted" cuando la empresa cotizó EntonGrowth en el Catálogo de Extensiones y soporta crédito fiscal IGV con factura', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const auraToken = await loginAs(db, 'andrea@clinicaaura.pe');
    const agencyToken = await loginAs(db, 'admin@entoncrm.com');

    // Cotizar la petición existente 'req_demo_1' de EntonGrowth para Clínica Aura (sin aprobarla aún)
    const quoteRes = await app.fetch(
      new Request(`http://localhost/api/v1/agency/requests/req_demo_1`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${agencyToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          status: 'quoted',
          quoted_setup_cents: 25000,
          quoted_monthly_cents: 12000,
          agency_notes: 'Incluye conexión CAPI y sincronización diaria Meta Ads.',
        }),
      }),
      env
    );
    expect(quoteRes.status).toBe(200);

    // Configurar régimen GENERAL CON factura de compras (crédito fiscal activo)
    await app.fetch(
      new Request('http://localhost/api/v1/profitability/config', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${auraToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          tax_regime: 'GENERAL',
          igv_rate_pct: 18,
          prices_include_igv: true,
          costs_include_igv: true,
          niche_preset: 'services',
        }),
      }),
      env
    );

    // Crear servicio (sin control de stock) + oferta por tramos
    const srvRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/products', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auraToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sku: 'SRV-FACIAL',
          name: 'Sesión Limpieza Facial',
          category: 'Tratamientos',
          product_kind: 'service',
          track_inventory: false,
          unit_price_cents: 11800,
          unit_cost_cents: 5900,
        }),
      }),
      env
    );
    expect(srvRes.status).toBe(201);
    const { id: srvId } = (await srvRes.json()) as { id: string };

    const offerRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/offers', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auraToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          code: 'FACIAL_1X',
          name: 'Sesión Individual S/ 118',
          offer_type: 'single',
          sale_price_cents: 11800,
          required_qty: 1,
          components: [{ product_id: srvId, quantity: 1 }],
        }),
      }),
      env
    );
    expect(offerRes.status).toBe(201);

    // Verificar cálculo con crédito fiscal IGV:
    // PVP 118 -> Base 100 (IGV venta 18); COGS 59 con factura -> Base COGS 50 (Crédito fiscal 9)
    // IGV neto a pagar = 18 - 9 = 9; CPA máx = 100 - 50 = 50 (5000 centavos)
    const offersRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/offers', {
        headers: { Authorization: `Bearer ${auraToken}` },
      }),
      env
    );
    const offersJson = (await offersRes.json()) as {
      offers: Array<{
        code: string;
        economics_preview: {
          net_revenue_cents: number;
          igv_net_max_cents: number;
          max_cpa_max_cents: number;
        };
      }>;
    };
    const facialOffer = offersJson.offers.find((o) => o.code === 'FACIAL_1X')!;
    expect(facialOffer.economics_preview.net_revenue_cents).toBe(10000);
    expect(facialOffer.economics_preview.igv_net_max_cents).toBe(900);
    expect(facialOffer.economics_preview.max_cpa_max_cents).toBe(5000);

    // Overview debe detectar estado 'quoted' con la cotización de EntonGrowth
    const ovRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/overview?range=30d', {
        headers: { Authorization: `Bearer ${auraToken}` },
      }),
      env
    );
    const ov = (await ovRes.json()) as {
      growth_integration: {
        state: string;
        active: boolean;
        latest_request: { quoted_monthly_cents: number } | null;
      };
    };
    expect(ov.growth_integration.state).toBe('quoted');
    expect(ov.growth_integration.active).toBe(false);
    expect(ov.growth_integration.latest_request?.quoted_monthly_cents).toBe(12000);
  });
});
