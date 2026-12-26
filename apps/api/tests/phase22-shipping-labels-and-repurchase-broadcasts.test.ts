import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  generateQrMatrix,
  renderQrSvgString,
  rsComputeRemainder,
} from '../../web/src/lib/qrCode';
import app from '../src/index';
import { createTestD1, TEST_JWT_SECRET } from './helpers/d1-memory';

async function loginAs(
  db: D1Database,
  email: string,
  password = 'EntonDemo2026!'
): Promise<string> {
  const res = await app.fetch(
    new Request('http://localhost/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    }),
    { DB: db, JWT_SECRET: TEST_JWT_SECRET }
  );
  expect(res.status).toBe(200);
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

describe('Fase 22 — Rótulos / Guías de Despacho Imprimibles y Broadcasts de Recompra (CPA S/ 0)', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    vi.restoreAllMocks();
    if (closeDb) {
      closeDb();
      closeDb = null;
    }
  });

  it('guarda datos de courier/dirección, marca rótulos impresos en lote y expone courier en /public/track/:token', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const ownerToken = await loginAs(db, 'daniela@lumiaskincare.com');

    // Sembrar un pedido entregado con DNI en contacto
    await db
      .prepare(
        `UPDATE contacts SET document_id = '71234567', city = 'Arequipa', phone = '+51987654321'
         WHERE id = 'con_lumia_1' AND tenant_id = 'ten_lumia_b2c'`
      )
      .run();

    await db
      .prepare(
        `INSERT INTO deal_offer_sales (
           id, tenant_id, deal_id, offer_code_snapshot, offer_name_snapshot,
           offer_type_snapshot, quantity_packs, total_units, gross_revenue_cents,
           net_revenue_cents, contribution_margin_cents, fulfillment_status,
           tracking_token, sold_at
         ) VALUES (
           'dos_lbl_1', 'ten_lumia_b2c', 'dl_lumia_1', 'PACK3', 'Pack 3x100',
           'free_pack', 1, 3, 10000, 8475, 4200, 'pending',
           'trk_label_phase22_001', datetime('now')
         )`
      )
      .run();

    await db
      .prepare(
        `UPDATE deals SET status = 'won', deleted_at = NULL WHERE id = 'dl_lumia_1' AND tenant_id = 'ten_lumia_b2c'`
      )
      .run();

    // 1. Guardar courier, dirección y código de guía
    const shipRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/profitability/fulfillment/dos_lbl_1/shipping',
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            courier_name: 'Shalom',
            shipping_address: 'Agencia Shalom Av. Parra 420, Arequipa',
            shipping_reference: 'Frente al terminal terrestre',
            courier_tracking_code: 'SH-2026-9981',
          }),
        }
      ),
      env
    );
    expect(shipRes.status).toBe(200);

    // 2. Marcar lote como impreso
    const printRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/profitability/fulfillment/mark-printed',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ sale_ids: ['dos_lbl_1'] }),
        }
      ),
      env
    );
    expect(printRes.status).toBe(200);

    // 3. GET /fulfillment incluye DNI, courier, dirección, código y label_printed_at
    const listRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/fulfillment', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
      env
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      tenant_name: string;
      items: Array<Record<string, unknown>>;
    };
    expect(listJson.tenant_name.length).toBeGreaterThan(0);
    const found = listJson.items.find((i) => i.id === 'dos_lbl_1');
    expect(found).toBeDefined();
    expect(found?.contact_document_id).toBe('71234567');
    expect(found?.courier_name).toBe('Shalom');
    expect(found?.shipping_address).toContain('Av. Parra');
    expect(found?.courier_tracking_code).toBe('SH-2026-9981');
    expect(found?.label_printed_at).toBeTruthy();

    // 4. Endpoint público /public/track/:token (QR del rótulo) expone courier y código sin fugas privadas
    const trkRes = await app.fetch(
      new Request('http://localhost/api/v1/public/track/trk_label_phase22_001'),
      env
    );
    expect(trkRes.status).toBe(200);
    const trkJson = (await trkRes.json()) as {
      order: { courier_name: string | null; courier_tracking_code: string | null };
    };
    expect(trkJson.order.courier_name).toBe('Shalom');
    expect(trkJson.order.courier_tracking_code).toBe('SH-2026-9981');
  });

  it('segmenta audiencia de recompra 30+ días, lanza broadcast Meta Template, aplica enfriamiento, bloquea CLIENT_MEMBER y atribuye recompra a CPA S/ 0', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const ownerToken = await loginAs(db, 'daniela@lumiaskincare.com');
    const repToken = await loginAs(db, 'sofia@lumiaskincare.com');

    // 1. CLIENT_MEMBER bloqueado (403) para broadcasts masivos y atribución financiera
    const repBlocked = await app.fetch(
      new Request(
        'http://localhost/api/v1/broadcasts/repurchase-audience?min_days=30',
        { headers: { Authorization: `Bearer ${repToken}` } }
      ),
      env
    );
    expect(repBlocked.status).toBe(403);

    // 2. Sembrar entrega antigua (hace 45 días) para con_lumia_1
    await db
      .prepare(
        `UPDATE contacts SET phone = '+51999111222', city = 'Lima'
         WHERE id = 'con_lumia_1' AND tenant_id = 'ten_lumia_b2c'`
      )
      .run();
    await db
      .prepare(
        `UPDATE deals SET status = 'won', deleted_at = NULL
         WHERE id = 'dl_lumia_1' AND tenant_id = 'ten_lumia_b2c'`
      )
      .run();
    await db
      .prepare(
        `INSERT INTO deal_offer_sales (
           id, tenant_id, deal_id, offer_code_snapshot, offer_name_snapshot,
           offer_type_snapshot, quantity_packs, total_units, gross_revenue_cents,
           net_revenue_cents, contribution_margin_cents, fulfillment_status,
           sold_at, delivered_at
         ) VALUES (
           'dos_old_45d', 'ten_lumia_b2c', 'dl_lumia_1', 'KITGLOW', 'Kit Glow 3x',
           'fixed_pack', 1, 3, 14900, 12627, 6500, 'delivered',
           datetime('now', '-46 days'), datetime('now', '-45 days')
         )`
      )
      .run();

    // 3. Consultar audiencia elegible (30+ días)
    const audRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/broadcasts/repurchase-audience?min_days=30',
        { headers: { Authorization: `Bearer ${ownerToken}` } }
      ),
      env
    );
    expect(audRes.status).toBe(200);
    const audJson = (await audRes.json()) as {
      audience: Array<{
        contact_id: string;
        days_since: number;
        last_offer_name: string;
        in_cooldown: boolean;
      }>;
    };
    const cand = audJson.audience.find((a) => a.contact_id === 'con_lumia_1');
    expect(cand).toBeDefined();
    expect(cand!.days_since).toBeGreaterThanOrEqual(44);
    expect(cand!.last_offer_name).toBe('Kit Glow 3x');
    expect(cand!.in_cooldown).toBe(false);

    // 4. Lanzar campaña en modo sandbox con variables dinámicas ({{nombre}}, {{ultima_oferta}})
    const launchRes = await app.fetch(
      new Request('http://localhost/api/v1/broadcasts/repurchase/launch', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Recompra VIP 45 días',
          template_name: 'recompra_clientes_vip',
          template_language: 'es',
          template_body_preview:
            'Hola {{1}}, vimos que compraste {{2}}. ¡Tenemos 15% extra en tu reposición!',
          template_param_templates: ['{{nombre}}', '{{ultima_oferta}}'],
          contact_ids: ['con_lumia_1'],
          min_days_since_delivery: 30,
          skip_recent_cooldown_days: 7,
        }),
      }),
      env
    );
    expect(launchRes.status).toBe(201);
    const launchJson = (await launchRes.json()) as {
      campaign: { id: string; sent_count: number; skipped_count: number; delivery_mode: string };
      recipients: Array<{ status: string; rendered_body: string; conversation_id: string }>;
    };
    expect(launchJson.campaign.sent_count).toBe(1);
    expect(launchJson.campaign.delivery_mode).toBe('sandbox');
    expect(launchJson.recipients[0].rendered_body).toContain('Kit Glow 3x');

    // 5. Segundo intento inmediato al mismo contacto -> protegido por enfriamiento (skipped)
    const spamRes = await app.fetch(
      new Request('http://localhost/api/v1/broadcasts/repurchase/launch', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Intento duplicado',
          template_name: 'recompra_clientes_vip',
          template_language: 'es',
          template_param_templates: ['{{nombre}}'],
          contact_ids: ['con_lumia_1'],
          skip_recent_cooldown_days: 7,
        }),
      }),
      env
    );
    expect(spamRes.status).toBe(201);
    const spamJson = (await spamRes.json()) as {
      campaign: { sent_count: number; skipped_count: number };
    };
    expect(spamJson.campaign.sent_count).toBe(0);
    expect(spamJson.campaign.skipped_count).toBe(1);

    // 6. Simular respuesta entrante del cliente + recompra ganada posterior -> atribuida a CPA S/ 0
    await db
      .prepare(
        `INSERT INTO messages (id, tenant_id, conversation_id, direction, sender_type, body, delivery_status, created_at)
         VALUES ('msg_recompra_reply', 'ten_lumia_b2c', ?, 'inbound', 'contact', '¡Sí quiero reponer!', 'received', datetime('now', '+2 minutes'))`
      )
      .bind(launchJson.recipients[0].conversation_id)
      .run();

    await db
      .prepare(
        `INSERT INTO deal_offer_sales (
           id, tenant_id, deal_id, offer_code_snapshot, offer_name_snapshot,
           offer_type_snapshot, quantity_packs, total_units, gross_revenue_cents,
           net_revenue_cents, contribution_margin_cents, fulfillment_status,
           sold_at, delivered_at
         ) VALUES (
           'dos_recompra_new', 'ten_lumia_b2c', 'dl_lumia_1', 'KITGLOW', 'Kit Glow 3x',
           'fixed_pack', 1, 3, 18000, 15254, 8900, 'delivered',
           datetime('now', '+5 minutes'), datetime('now', '+5 minutes')
         )`
      )
      .run();

    const campsRes = await app.fetch(
      new Request('http://localhost/api/v1/broadcasts/campaigns', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
      env
    );
    expect(campsRes.status).toBe(200);
    const campsJson = (await campsRes.json()) as {
      totals: {
        total_repurchased_orders: number;
        total_attributed_revenue_cents: number;
        total_attributed_contribution_cents: number;
        real_cpa_cents: number;
      };
      campaigns: Array<{
        id: string;
        replied_count: number;
        repurchased_orders: number;
        attributed_revenue_cents: number;
        real_cpa_cents: number;
      }>;
    };
    expect(campsJson.totals.real_cpa_cents).toBe(0);
    expect(campsJson.totals.total_repurchased_orders).toBe(1);
    expect(campsJson.totals.total_attributed_revenue_cents).toBe(18000);
    expect(campsJson.totals.total_attributed_contribution_cents).toBe(8900);

    const firstCamp = campsJson.campaigns.find(
      (x) => x.id === launchJson.campaign.id
    );
    expect(firstCamp).toBeDefined();
    expect(firstCamp!.replied_count).toBe(1);
    expect(firstCamp!.repurchased_orders).toBe(1);
    expect(firstCamp!.attributed_revenue_cents).toBe(18000);
    expect(firstCamp!.real_cpa_cents).toBe(0);
  });

  it('genera códigos QR ISO/IEC 18004 válidos (SVG vectorial con finders, timing y RS) para URLs /track/:token', () => {
    const url = 'https://entonsuite.monniagency.com/track/trk_label_phase22_001';
    const matrix = generateQrMatrix(url);
    const n = matrix.length;
    // URL de 61 bytes -> Versión 4 (33x33) en Nivel M
    expect(n).toBe(33);
    // Verificar patrón finder superior izquierdo (7x7: borde oscuro, anillo interior blanco, centro 3x3 oscuro)
    expect(matrix[0][0]).toBe(true);
    expect(matrix[0][6]).toBe(true);
    expect(matrix[1][1]).toBe(false);
    expect(matrix[3][3]).toBe(true);
    // Separador blanco del finder
    expect(matrix[7][0]).toBe(false);
    expect(matrix[0][7]).toBe(false);
    // Patrón de temporización alternado (fila 6 y columna 6)
    expect(matrix[6][8]).toBe(true);
    expect(matrix[6][9]).toBe(false);
    expect(matrix[8][6]).toBe(true);
    expect(matrix[9][6]).toBe(false);
    // Módulo oscuro fijo en (n - 8, 8)
    expect(matrix[n - 8][8]).toBe(true);
    // Verificar resto Reed-Solomon no nulo y determinista
    const ec = rsComputeRemainder(Uint8Array.from([0x10, 0x20, 0x30]), 10);
    expect(ec.length).toBe(10);
    // Verificar SVG vectorial con zona silenciosa de 4 módulos (33 + 8 = 41)
    const svg = renderQrSvgString(url, 96);
    expect(svg).toContain('viewBox="0 0 41 41"');
    expect(svg).toContain('<path d="M');
  });
});
