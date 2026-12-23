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
  if (res.status !== 200) {
    throw new Error(`Login falló para ${email}: ${res.status}`);
  }
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

describe('Fase 2: Bandeja Omnicanal, Webhooks Round-Robin, WhatsApp, CSV y Equipo', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    closeDb?.();
    closeDb = null;
  });

  it('aisla conversaciones por tenant y permite responder, crear notas internas y simular entrantes', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const lumiaToken = await loginAs(db, 'daniela@lumiaskincare.com');

    // Intento de abrir conversación de NovaCloud desde Lumia -> 404
    const crossConv = await app.fetch(
      new Request('http://localhost/api/v1/inbox/conversations/cnv_nova_1', {
        headers: { Authorization: `Bearer ${lumiaToken}` },
      }),
      env
    );
    expect(crossConv.status).toBe(404);

    // Abrir conversación propia limpia unread_count y devuelve contexto CRM
    const openRes = await app.fetch(
      new Request('http://localhost/api/v1/inbox/conversations/cnv_lumia_1', {
        headers: { Authorization: `Bearer ${lumiaToken}` },
      }),
      env
    );
    expect(openRes.status).toBe(200);
    const opened = (await openRes.json()) as {
      conversation: { unread_count: number };
      messages: unknown[];
      crm_context: { contact: { id: string }; deals: unknown[]; stages: unknown[] };
    };
    expect(opened.conversation.unread_count).toBe(0);
    expect(opened.messages.length).toBeGreaterThanOrEqual(4);
    expect(opened.crm_context.contact.id).toBe('con_lumia_1');
    expect(opened.crm_context.stages.length).toBe(6);

    // Responder al lead (outbound) y dejar nota interna
    const replyRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/inbox/conversations/cnv_lumia_1/messages',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${lumiaToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            direction: 'outbound',
            body: '¡Hola Gabriela! Aquí tienes tu link de pago con envío gratis.',
          }),
        }
      ),
      env
    );
    expect(replyRes.status).toBe(201);

    const noteRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/inbox/conversations/cnv_lumia_1/messages',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${lumiaToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            direction: 'internal_note',
            body: 'Validar stock de Serum Vitamina C antes de despachar.',
          }),
        }
      ),
      env
    );
    expect(noteRes.status).toBe(201);

    // Simular respuesta del lead -> incrementa no leídos
    const simRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/inbox/conversations/cnv_lumia_1/simulate-inbound',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${lumiaToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ body: 'Listo, ya pagué! Envío comprobante.' }),
        }
      ),
      env
    );
    expect(simRes.status).toBe(201);

    const unreadRes = await app.fetch(
      new Request('http://localhost/api/v1/inbox/unread-count', {
        headers: { Authorization: `Bearer ${lumiaToken}` },
      }),
      env
    );
    const unread = (await unreadRes.json()) as { unread_total: number };
    expect(unread.unread_total).toBeGreaterThanOrEqual(3);
  });

  it('ingesta leads por webhook con validación de secreto, deduplicación y reparto Round-Robin', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    // Secreto inválido -> 401
    const badRes = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/leads/lumia-skincare', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Secret': 'wrong-secret',
        },
        body: JSON.stringify({ first_name: 'Ana', phone: '+51 911 222 333' }),
      }),
      env
    );
    expect(badRes.status).toBe(401);

    // Lead 1 -> asigna asesor 1 en Round-Robin + crea Deal + conversación Inbox
    const lead1Res = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/leads/lumia-skincare', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Secret': 'whsec_lumia_leads_demo_2026',
        },
        body: JSON.stringify({
          first_name: 'Camila',
          last_name: 'Paz',
          phone: '+51 912 345 678',
          interest: 'Kit Antiedad',
          source: 'META',
          utm_campaign: 'meta_dic_2026',
          initial_message: 'Hola, quiero info del Kit Antiedad por favor',
        }),
      }),
      env
    );
    expect(lead1Res.status).toBe(201);
    const l1 = (await lead1Res.json()) as {
      assigned_owner_id: string;
      deal_id: string;
      conversation_id: string;
      deduplicated: boolean;
    };
    expect(l1.deduplicated).toBe(false);
    expect(l1.deal_id).toBeTruthy();
    expect(l1.conversation_id).toBeTruthy();

    // Lead 2 distinto -> rota al siguiente asesor en Round-Robin
    const lead2Res = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/leads/lumia-skincare', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Secret': 'whsec_lumia_leads_demo_2026',
        },
        body: JSON.stringify({
          first_name: 'Valeria',
          phone: '+51 922 888 777',
          source: 'TIKTOK',
        }),
      }),
      env
    );
    expect(lead2Res.status).toBe(201);
    const l2 = (await lead2Res.json()) as { assigned_owner_id: string };
    expect(l2.assigned_owner_id).not.toBe(l1.assigned_owner_id);

    // Reenvío del Lead 1 mismo teléfono -> deduplica sin duplicar contacto
    const dupRes = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/leads/lumia-skincare', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Secret': 'whsec_lumia_leads_demo_2026',
        },
        body: JSON.stringify({
          first_name: 'Camila',
          phone: '51912345678',
          source: 'META',
        }),
      }),
      env
    );
    expect(dupRes.status).toBe(200);
    const dup = (await dupRes.json()) as { deduplicated: boolean };
    expect(dup.deduplicated).toBe(true);
  });

  it('verifica webhook de WhatsApp Cloud API y procesa mensajes entrantes + acuses de lectura', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const verifyRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/webhooks/whatsapp/lumia-skincare?hub.mode=subscribe&hub.verify_token=verify_lumia_wa&hub.challenge=challenge_ok_123'
      ),
      env
    );
    expect(verifyRes.status).toBe(200);
    expect(await verifyRes.text()).toBe('challenge_ok_123');

    const inboundRes = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/whatsapp/lumia-skincare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entry: [
            {
              changes: [
                {
                  value: {
                    contacts: [{ profile: { name: 'Luciana Vega' }, wa_id: '51955123456' }],
                    messages: [
                      {
                        id: 'wamid.test.001',
                        from: '51955123456',
                        type: 'text',
                        text: { body: 'Hola, vi su anuncio y quiero precio del serum' },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }),
      }),
      env
    );
    expect(inboundRes.status).toBe(200);
    const resJson = (await inboundRes.json()) as { processed_messages: number };
    expect(resJson.processed_messages).toBe(1);
  });

  it('importa CSV masivo con deduplicación y permite a CLIENT_OWNER gestionar su equipo', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const ownerToken = await loginAs(db, 'daniela@lumiaskincare.com');
    const repToken = await loginAs(db, 'sofia@lumiaskincare.com');

    // Importación CSV: 2 nuevos + 1 duplicado por teléfono (Gabriela)
    const importRes = await app.fetch(
      new Request('http://localhost/api/v1/contacts/import', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          use_round_robin: true,
          rows: [
            { first_name: 'Elena', last_name: 'Cruz', phone: '+51 944 100 200', source: 'META' },
            { first_name: 'Rosa', last_name: 'Díaz', email: 'rosa.diaz@gmail.com', source: 'TIKTOK' },
            { first_name: 'Gabriela', phone: '+51 987 412 890', source: 'META' },
          ],
        }),
      }),
      env
    );
    expect(importRes.status).toBe(201);
    const imp = (await importRes.json()) as { created: number; skipped: number };
    expect(imp.created).toBe(2);
    expect(imp.skipped).toBe(1);

    // CLIENT_MEMBER no puede crear miembros de equipo -> 403
    const forbiddenTeam = await app.fetch(
      new Request('http://localhost/api/v1/team/members', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${repToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Intento',
          email: 'x@lumiaskincare.com',
          password: 'Password123!',
        }),
      }),
      env
    );
    expect(forbiddenTeam.status).toBe(403);

    // CLIENT_OWNER sí puede crear un nuevo asesor en su propia empresa -> 201
    const okTeam = await app.fetch(
      new Request('http://localhost/api/v1/team/members', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Karla Núñez',
          email: 'karla@lumiaskincare.com',
          password: 'Password123!',
          role_label: 'Asesora WhatsApp',
        }),
      }),
      env
    );
    expect(okTeam.status).toBe(201);
  });
});

