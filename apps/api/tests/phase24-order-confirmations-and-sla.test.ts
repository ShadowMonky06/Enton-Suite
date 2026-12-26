import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { createTestD1, TEST_JWT_SECRET } from './helpers/d1-memory';

describe('Fase 24: Auto-Confirmación de Envío + Voucher (/confirm/:token), SLA en Bandeja y Horario Laboral', () => {
  let db: D1Database;
  let close: () => void;
  let ownerToken = '';

  const env = () => ({
    DB: db,
    JWT_SECRET: TEST_JWT_SECRET,
    APP_ENV: 'development',
    CORS_ORIGINS: 'https://entonsuite.monniagency.com,http://localhost:5173',
  });

  async function req(
    path: string,
    init: RequestInit = {},
    token?: string
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (
      init.body &&
      typeof init.body === 'string' &&
      !headers.has('Content-Type')
    ) {
      headers.set('Content-Type', 'application/json');
    }
    return app.request(
      `http://localhost${path}`,
      { ...init, headers },
      env() as never
    );
  }

  beforeAll(async () => {
    const ctx = createTestD1(true);
    db = ctx.db;
    close = ctx.close;

    const loginRes = await req('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'daniela@lumiaskincare.com',
        password: 'EntonDemo2026!',
      }),
    });
    expect(loginRes.status).toBe(200);
    const loginJson = (await loginRes.json()) as { access_token: string };
    ownerToken = loginJson.access_token;
  });

  afterAll(() => {
    close();
  });

  it('genera enlace /confirm/:token, permite al cliente subir voucher y confirmar envío auto-rellenando el pedido/rótulo y validando abono en Caja', async () => {
    // 1. Preparar un pedido (deal_offer_sales) vinculado a un deal existente de Lumia
    const dealRow = await db
      .prepare(
        `SELECT id, primary_contact_id FROM deals WHERE tenant_id = 'ten_lumia_b2c' LIMIT 1`
      )
      .first<{ id: string; primary_contact_id: string | null }>();
    expect(dealRow?.id).toBeTruthy();

    await db
      .prepare(
        `INSERT INTO deal_offer_sales (
           id, tenant_id, deal_id, offer_code_snapshot, offer_name_snapshot,
           offer_type_snapshot, quantity_packs, total_units,
           gross_revenue_cents, net_revenue_cents, igv_sales_cents,
           cogs_gross_cents, cogs_net_cents, shipping_cents,
           contribution_margin_cents, fulfillment_status, tracking_token
         ) VALUES (
           'dos_p24_test', 'ten_lumia_b2c', ?, '3X100', 'Pack 3×100 Moda',
           'free_pack', 1, 3,
           10000, 8475, 1525,
           4500, 3814, 1000,
           3661, 'pending', 'trk_p24test01'
         )`
      )
      .bind(dealRow!.id)
      .run();

    // 2. Generar link de auto-confirmación desde la Bandeja y enviarlo al chat en 1 clic
    const createRes = await req(
      '/api/v1/confirmations',
      {
        method: 'POST',
        body: JSON.stringify({
          conversation_id: 'cnv_lumia_1',
          deal_id: dealRow!.id,
          deal_offer_sale_id: 'dos_p24_test',
          send_to_conversation: true,
        }),
      },
      ownerToken
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      confirmation: { id: string; token: string };
      public_url: string;
      sent_message: { id: string; body: string } | null;
    };
    expect(created.confirmation.token).toMatch(/^cfmt_/);
    expect(created.public_url).toContain(`/confirm/${created.confirmation.token}`);
    expect(created.sent_message?.body).toContain(created.confirmation.token);

    // 3. Cliente abre enlace público white-label (sin auth, sin exponer COGS)
    const getPub = await req(
      `/api/v1/public/confirm/${created.confirmation.token}`
    );
    expect(getPub.status).toBe(200);
    const pubJson = (await getPub.json()) as {
      brand: { name: string };
      confirmation: {
        status: string;
        expected_amount_cents: number;
        tracking_token: string | null;
      };
    };
    expect(pubJson.brand.name).toBeTruthy();
    expect(pubJson.confirmation.status).toBe('pending');
    expect(pubJson.confirmation.expected_amount_cents).toBe(10000);
    expect(pubJson.confirmation.tracking_token).toBe('trk_p24test01');
    expect(JSON.stringify(pubJson)).not.toContain('cogs_cents');

    // 4. Cliente sube captura de voucher (PNG válido)
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const form = new FormData();
    form.append(
      'file',
      new File([pngBytes], 'yape-comprobante.png', { type: 'image/png' })
    );
    const uploadRes = await req(
      `/api/v1/public/confirm/${created.confirmation.token}/voucher`,
      { method: 'POST', body: form }
    );
    expect(uploadRes.status).toBe(201);
    const uploadJson = (await uploadRes.json()) as {
      voucher_media_id: string;
      filename: string;
    };
    expect(uploadJson.voucher_media_id).toMatch(/^med_/);

    // 5. Cliente confirma sus datos de envío + pago Yape
    const submitRes = await req(
      `/api/v1/public/confirm/${created.confirmation.token}`,
      {
        method: 'POST',
        body: JSON.stringify({
          customer_full_name: 'Camila Torres Pérez',
          customer_document_id: '74829103',
          customer_phone: '+51 987 654 321',
          shipping_type: 'provincia_shalom',
          city: 'Arequipa',
          district: 'Yanahuara',
          shipping_address: 'Agencia Shalom Av. Ejército 420',
          shipping_reference: 'Frente al mall',
          selected_variant_notes: 'Negro M, Beige M, Azul L',
          payment_mode: 'yape_plin',
          paid_amount_cents: 5000,
          payment_reference_code: 'YAPE-884120',
          voucher_media_id: uploadJson.voucher_media_id,
        }),
      }
    );
    expect(submitRes.status).toBe(200);
    const submitJson = (await submitRes.json()) as {
      ok: boolean;
      courier_name: string;
      shipping_address: string;
      has_voucher: boolean;
      tracking_token: string;
    };
    expect(submitJson.ok).toBe(true);
    expect(submitJson.courier_name).toBe('Shalom');
    expect(submitJson.shipping_address).toContain('Agencia Shalom Av. Ejército 420');
    expect(submitJson.has_voucher).toBe(true);
    expect(submitJson.tracking_token).toBe('trk_p24test01');

    // Reenvío duplicado rechazado con 409
    const dupRes = await req(
      `/api/v1/public/confirm/${created.confirmation.token}`,
      {
        method: 'POST',
        body: JSON.stringify({
          customer_full_name: 'Camila Torres Pérez',
          customer_document_id: '74829103',
          customer_phone: '+51 987 654 321',
          shipping_type: 'provincia_shalom',
          city: 'Arequipa',
          shipping_address: 'Agencia Shalom',
          payment_mode: 'cod',
        }),
      }
    );
    expect(dupRes.status).toBe(409);

    // 6. Verificar auto-sincronización al pedido (para Rótulo QR) y nota interna en Bandeja
    const saleAfter = await db
      .prepare(
        `SELECT courier_name, shipping_address, shipping_reference FROM deal_offer_sales WHERE id = 'dos_p24_test'`
      )
      .first<{
        courier_name: string;
        shipping_address: string;
        shipping_reference: string;
      }>();
    expect(saleAfter?.courier_name).toBe('Shalom');
    expect(saleAfter?.shipping_address).toContain('Yanahuara');
    expect(saleAfter?.shipping_reference).toBe('Frente al mall');

    const convDetailRes = await req(
      '/api/v1/inbox/conversations/cnv_lumia_1',
      {},
      ownerToken
    );
    expect(convDetailRes.status).toBe(200);
    const convDetail = (await convDetailRes.json()) as {
      order_confirmations: Array<{
        id: string;
        status: string;
        voucher: { signed_url: string } | null;
      }>;
      messages: Array<{ direction: string; body: string }>;
    };
    expect(convDetail.order_confirmations[0]?.status).toBe('confirmed');
    expect(convDetail.order_confirmations[0]?.voucher?.signed_url).toContain(
      '/api/v1/media/signed/'
    );
    expect(
      convDetail.messages.some(
        (m) =>
          m.direction === 'internal_note' &&
          m.body.includes('Camila Torres Pérez')
      )
    ).toBe(true);

    // 7. Asesor valida el voucher y aplica abono real en Caja (deal_payments) en 1 clic
    const applyRes = await req(
      `/api/v1/confirmations/${created.confirmation.id}/apply-payment`,
      { method: 'POST', body: JSON.stringify({}) },
      ownerToken
    );
    expect(applyRes.status).toBe(200);
    const applyJson = (await applyRes.json()) as {
      ok: boolean;
      payment_id: string;
      amount_cents: number;
      payment_method: string;
    };
    expect(applyJson.ok).toBe(true);
    expect(applyJson.amount_cents).toBe(5000);
    expect(applyJson.payment_method).toBe('YAPE_PLIN');

    // Doble aplicación bloqueada (409)
    const applyDup = await req(
      `/api/v1/confirmations/${created.confirmation.id}/apply-payment`,
      { method: 'POST', body: JSON.stringify({}) },
      ownerToken
    );
    expect(applyDup.status).toBe(409);
  });

  it('configura SLA y horario laboral, detecta semáforo vencido, envía auto-respuesta fuera de horario con cooldown, reasigna SLA y reporta FRT', async () => {
    // 1. Configurar SLA + Horario Laboral con días vacíos (forzar fuera de horario para probar auto-respuesta determinísticamente)
    const patchOffRes = await req(
      '/api/v1/settings/automation',
      {
        method: 'PATCH',
        body: JSON.stringify({
          sla_enabled: true,
          sla_warning_minutes: 5,
          sla_breach_minutes: 15,
          sla_auto_reassign_enabled: true,
          sla_auto_reassign_minutes: 20,
          business_hours_enabled: true,
          business_hours: { days: [], start: '09:00', end: '20:00' },
          off_hours_auto_reply_enabled: true,
          off_hours_auto_reply_text:
            'Hola, estamos cerrados por hoy. Te escribimos mañana a las 9am.',
        }),
      },
      ownerToken
    );
    expect(patchOffRes.status).toBe(200);
    const patchOffJson = (await patchOffRes.json()) as {
      business_hours_status: { is_open: boolean };
    };
    expect(patchOffJson.business_hours_status.is_open).toBe(false);

    // 2. Simular mensaje entrante fuera de horario -> debe disparar 1 sola auto-respuesta (y respetar cooldown al 2do)
    const sim1 = await req(
      '/api/v1/inbox/conversations/cnv_lumia_1/simulate-inbound',
      {
        method: 'POST',
        body: JSON.stringify({ body: 'Hola, tienen talla M disponible?' }),
      },
      ownerToken
    );
    expect(sim1.status).toBe(201);
    const sim1Json = (await sim1.json()) as { off_hours_auto_replied: boolean };
    expect(sim1Json.off_hours_auto_replied).toBe(true);

    const sim2 = await req(
      '/api/v1/inbox/conversations/cnv_lumia_1/simulate-inbound',
      {
        method: 'POST',
        body: JSON.stringify({ body: 'Sigo esperando info' }),
      },
      ownerToken
    );
    expect(sim2.status).toBe(201);
    const sim2Json = (await sim2.json()) as { off_hours_auto_replied: boolean };
    expect(sim2Json.off_hours_auto_replied).toBe(false); // cooldown 6 h activo

    // 3. Abrir horario laboral (todos los días 00:00–23:59) y envejecer `waiting_since` a hace 25 min para probar SLA breach + auto-reasignación
    await req(
      '/api/v1/settings/automation',
      {
        method: 'PATCH',
        body: JSON.stringify({
          business_hours_enabled: true,
          business_hours: {
            days: [0, 1, 2, 3, 4, 5, 6],
            start: '00:00',
            end: '23:59',
          },
        }),
      },
      ownerToken
    );

    await db
      .prepare(
        `UPDATE conversations
         SET status = 'open',
             assigned_to_user_id = 'usr_lumia_owner',
             waiting_since = datetime('now', '-25 minutes'),
             first_inbound_at = datetime('now', '-25 minutes'),
             first_human_response_at = NULL,
             first_response_seconds = NULL,
             sla_reassigned_at = NULL
         WHERE id = 'cnv_lumia_1'`
      )
      .run();

    // Verificar filtro `sla=breach` y semáforo rojo en lista de conversaciones
    const listBreachRes = await req(
      '/api/v1/inbox/conversations?status=open&sla=breach',
      {},
      ownerToken
    );
    expect(listBreachRes.status).toBe(200);
    const listBreach = (await listBreachRes.json()) as {
      conversations: Array<{
        id: string;
        sla_state: string;
        waiting_minutes: number;
      }>;
      sla_summary: { breach_count: number };
    };
    expect(listBreach.sla_summary.breach_count).toBeGreaterThanOrEqual(1);
    const targetConv = listBreach.conversations.find(
      (x) => x.id === 'cnv_lumia_1'
    );
    expect(targetConv?.sla_state).toBe('breach');
    expect(targetConv!.waiting_minutes).toBeGreaterThanOrEqual(24);

    // 4. Ejecutar reasignación inteligente por SLA vencido (>20 min)
    const reassignRes = await req(
      '/api/v1/inbox/sla/check-reassign',
      { method: 'POST' },
      ownerToken
    );
    expect(reassignRes.status).toBe(200);
    const reassignJson = (await reassignRes.json()) as {
      reassigned_count: number;
      reassigned_ids: string[];
    };
    expect(reassignJson.reassigned_count).toBeGreaterThanOrEqual(1);
    expect(reassignJson.reassigned_ids).toContain('cnv_lumia_1');

    const convAfterReassign = await db
      .prepare(`SELECT assigned_to_user_id FROM conversations WHERE id = 'cnv_lumia_1'`)
      .first<{ assigned_to_user_id: string }>();
    expect(convAfterReassign?.assigned_to_user_id).not.toBe('usr_lumia_owner');

    // 5. Responder como asesor humano -> limpia `waiting_since` y registra `first_response_seconds`
    const replyRes = await req(
      '/api/v1/inbox/conversations/cnv_lumia_1/messages',
      {
        method: 'POST',
        body: JSON.stringify({
          body: '¡Sí tenemos talla M en stock! ¿Te envío el enlace de confirmación?',
          direction: 'outbound',
        }),
      },
      ownerToken
    );
    expect(replyRes.status).toBe(201);

    const convAfterReply = await db
      .prepare(
        `SELECT waiting_since, first_response_seconds FROM conversations WHERE id = 'cnv_lumia_1'`
      )
      .first<{
        waiting_since: string | null;
        first_response_seconds: number | null;
      }>();
    expect(convAfterReply?.waiting_since).toBeNull();
    expect(convAfterReply!.first_response_seconds).toBeGreaterThan(0);

    // 6. Reporte de SLA y FRT por asesor
    const slaReportRes = await req('/api/v1/reports/sla?range=30d', {}, ownerToken);
    expect(slaReportRes.status).toBe(200);
    const slaReport = (await slaReportRes.json()) as {
      summary: {
        measured_conversations: number;
        avg_first_response_minutes: number | null;
        auto_reassigned_count: number;
      };
      by_rep: Array<{ user_id: string; name: string }>;
    };
    expect(slaReport.summary.measured_conversations).toBeGreaterThanOrEqual(1);
    expect(slaReport.summary.avg_first_response_minutes).not.toBeNull();
    expect(slaReport.summary.auto_reassigned_count).toBeGreaterThanOrEqual(1);
    expect(slaReport.by_rep.length).toBeGreaterThanOrEqual(1);
  });
});
