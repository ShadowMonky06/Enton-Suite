import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { dispatchTenantNotification } from '../src/lib/notifications-engine';
import { encryptWebPushPayload } from '../src/lib/web-push';
import { createTestD1, TEST_JWT_SECRET } from './helpers/d1-memory';

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

describe('Fase 26: Notificaciones Desktop/Móvil, Web Push (VAPID), Workflows notify_team e Instagram DM', () => {
  let db: D1Database;
  let close: () => void;
  let agencyToken = '';
  let tenantId = '';
  let tenantSlug = '';
  let ownerToken = '';
  let repAToken = '';
  let repAId = '';
  let repBToken = '';
  let repBId = '';

  const env = () => ({
    DB: db,
    JWT_SECRET: TEST_JWT_SECRET,
    APP_ENV: 'development',
    CORS_ORIGINS: 'https://entonsuite.monniagency.com,http://localhost:5173',
  });

  async function req(
    path: string,
    init: RequestInit = {},
    token?: string,
    extraTenantId?: string
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (extraTenantId) headers.set('X-Tenant-Id', extraTenantId);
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
        email: 'admin@entoncrm.com',
        password: 'EntonDemo2026!',
      }),
    });
    expect(loginRes.status).toBe(200);
    agencyToken = ((await loginRes.json()) as { access_token: string })
      .access_token;

    // Crear empresa de prueba con 1 Owner + 2 Asesores
    const createTenantRes = await req(
      '/api/v1/agency/tenants',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Lumina Moda Phase26',
          industry: 'Moda Ecommerce',
          currency: 'PEN',
          plan: 'Pro',
          business_model: 'B2C',
        }),
      },
      agencyToken
    );
    expect(createTenantRes.status).toBe(201);
    const createdTenant = (await createTenantRes.json()) as {
      id: string;
      slug: string;
    };
    tenantId = createdTenant.id;
    tenantSlug = createdTenant.slug;

    // Crear Owner + Rep A + Rep B
    const createOwner = await req(
      '/api/v1/team/members',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Dueño Lumina',
          email: 'owner26@lumina.test',
          password: 'Password2026!',
          role: 'CLIENT_OWNER',
          role_label: 'Fundador',
        }),
      },
      agencyToken,
      tenantId
    );
    expect(createOwner.status).toBe(201);

    const createRepA = await req(
      '/api/v1/team/members',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Asesora Ana',
          email: 'ana26@lumina.test',
          password: 'Password2026!',
          role: 'CLIENT_MEMBER',
          role_label: 'Asesora',
        }),
      },
      agencyToken,
      tenantId
    );
    expect(createRepA.status).toBe(201);
    repAId = ((await createRepA.json()) as { id: string }).id;

    const createRepB = await req(
      '/api/v1/team/members',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Asesor Bruno',
          email: 'bruno26@lumina.test',
          password: 'Password2026!',
          role: 'CLIENT_MEMBER',
          role_label: 'Asesor',
        }),
      },
      agencyToken,
      tenantId
    );
    expect(createRepB.status).toBe(201);
    repBId = ((await createRepB.json()) as { id: string }).id;

    const loginUser = async (email: string) => {
      const res = await req('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password: 'Password2026!' }),
      });
      expect(res.status).toBe(200);
      return ((await res.json()) as { access_token: string }).access_token;
    };

    ownerToken = await loginUser('owner26@lumina.test');
    repAToken = await loginUser('ana26@lumina.test');
    repBToken = await loginUser('bruno26@lumina.test');
  });

  afterAll(() => {
    close();
  });

  it('auto-genera llaves VAPID P-256 en D1, cifra RFC 8291 (aes128gcm) y gestiona suscripciones Push + notificación de prueba', async () => {
    const keyRes1 = await req(
      '/api/v1/notifications/push/vapid-key',
      {},
      ownerToken
    );
    expect(keyRes1.status).toBe(200);
    const { public_key: pub1 } = (await keyRes1.json()) as {
      public_key: string;
    };
    expect(pub1.length).toBeGreaterThan(80);

    // Idempotente en segunda lectura
    const keyRes2 = await req(
      '/api/v1/notifications/push/vapid-key',
      {},
      ownerToken
    );
    const { public_key: pub2 } = (await keyRes2.json()) as {
      public_key: string;
    };
    expect(pub2).toBe(pub1);

    // Generar par P-256 simulado de navegador para validar cifrado RFC 8291 real
    const uaKp = (await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    )) as CryptoKeyPair;
    const uaPubRaw = new Uint8Array(
      (await crypto.subtle.exportKey('raw', uaKp.publicKey)) as ArrayBuffer
    );
    const authBytes = crypto.getRandomValues(new Uint8Array(16));
    const p256dh = bytesToBase64Url(uaPubRaw);
    const auth = bytesToBase64Url(authBytes);

    const encrypted = await encryptWebPushPayload({
      payloadJson: JSON.stringify({
        title: 'Prueba Push',
        body: 'Lead nuevo en WhatsApp',
      }),
      p256dh,
      auth,
    });
    // Cabecera aes128gcm: 16 salt + 4 rs + 1 keyLen(65) + 65 pubkey = 86 bytes + ciphertext
    expect(encrypted.byteLength).toBeGreaterThan(100);
    expect(encrypted[20]).toBe(65);

    // Suscribir dispositivo
    const endpoint = 'https://fcm.googleapis.com/fcm/send/demo-device-26';
    const subRes = await req(
      '/api/v1/notifications/push/subscribe',
      {
        method: 'POST',
        body: JSON.stringify({
          endpoint,
          keys: { p256dh, auth },
          device_label: 'Chrome Escritorio Moises',
        }),
      },
      ownerToken
    );
    expect(subRes.status).toBe(201);

    const prefsRes = await req(
      '/api/v1/notifications/preferences',
      {},
      ownerToken
    );
    expect(prefsRes.status).toBe(200);
    const prefsJson = (await prefsRes.json()) as {
      subscriptions: Array<{ endpoint: string; device_label: string }>;
    };
    expect(prefsJson.subscriptions.length).toBe(1);
    expect(prefsJson.subscriptions[0].device_label).toBe(
      'Chrome Escritorio Moises'
    );

    // Desuscribir dispositivo
    const unsubRes = await req(
      '/api/v1/notifications/push/subscribe',
      {
        method: 'DELETE',
        body: JSON.stringify({ endpoint }),
      },
      ownerToken
    );
    expect(unsubRes.status).toBe(200);

    // Probar notificación de prueba como AGENCY_ADMIN dentro del tenant
    const testAgency = await req(
      '/api/v1/notifications/test',
      { method: 'POST' },
      agencyToken,
      tenantId
    );
    expect(testAgency.status).toBe(200);
    const agencyList = await req(
      '/api/v1/notifications',
      {},
      agencyToken,
      tenantId
    );
    const agencyListJson = (await agencyList.json()) as {
      unread_count: number;
      notifications: Array<{ category: string }>;
    };
    expect(agencyListJson.unread_count).toBeGreaterThanOrEqual(1);
    expect(agencyListJson.notifications[0].category).toBe('system');
  });

  it('filtra notificaciones por inbox_scope individual, respeta anti-fuga y despacha acción notify_team en Workflows', async () => {
    // Configurar preferencias distintas por usuario:
    // Owner -> all, Rep A -> assigned_only, Rep B -> none + automations=false
    expect(
      (
        await req(
          '/api/v1/notifications/preferences',
          {
            method: 'PATCH',
            body: JSON.stringify({
              inbox_scope: 'all',
              notify_automations: true,
            }),
          },
          ownerToken
        )
      ).status
    ).toBe(200);

    expect(
      (
        await req(
          '/api/v1/notifications/preferences',
          {
            method: 'PATCH',
            body: JSON.stringify({
              inbox_scope: 'assigned_only',
              notify_automations: true,
            }),
          },
          repAToken
        )
      ).status
    ).toBe(200);

    expect(
      (
        await req(
          '/api/v1/notifications/preferences',
          {
            method: 'PATCH',
            body: JSON.stringify({
              inbox_scope: 'none',
              notify_automations: false,
            }),
          },
          repBToken
        )
      ).status
    ).toBe(200);

    // 1. Mensaje asignado a Rep A
    await dispatchTenantNotification({
      env: env() as never,
      tenantId,
      category: 'inbox_message',
      title: 'Nuevo mensaje de Camila',
      body: 'Quiero el pack 3x100 en talla M',
      actionUrl: '/inbox',
      assignedToUserId: repAId,
    });

    const ownerList1 = (await (
      await req('/api/v1/notifications', {}, ownerToken)
    ).json()) as { unread_count: number; notifications: Array<{ id: string }> };
    const repAList1 = (await (
      await req('/api/v1/notifications', {}, repAToken)
    ).json()) as { unread_count: number };
    const repBList1 = (await (
      await req('/api/v1/notifications', {}, repBToken)
    ).json()) as { unread_count: number };

    expect(ownerList1.unread_count).toBe(1);
    expect(repAList1.unread_count).toBe(1);
    expect(repBList1.unread_count).toBe(0);

    // 2. Activar Anti-fuga y cambiar Rep B a inbox_scope='all': igual NO debe recibir chats de Rep A
    await db
      .prepare(
        `UPDATE tenant_settings SET restrict_reps_to_own_records = 1 WHERE tenant_id = ?`
      )
      .bind(tenantId)
      .run();

    await req(
      '/api/v1/notifications/preferences',
      {
        method: 'PATCH',
        body: JSON.stringify({ inbox_scope: 'all' }),
      },
      repBToken
    );

    await dispatchTenantNotification({
      env: env() as never,
      tenantId,
      category: 'inbox_message',
      title: 'Chat privado de Ana',
      body: 'Te paso mi yape',
      assignedToUserId: repAId,
    });

    const repBListAfterAntiFuga = (await (
      await req('/api/v1/notifications', {}, repBToken)
    ).json()) as { unread_count: number };
    expect(repBListAfterAntiFuga.unread_count).toBe(0);

    // 3. Crear Workflow con paso `notify_team` y probarlo
    const createWfRes = await req(
      '/api/v1/workflows',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Alerta Venta VIP',
          trigger_event: 'deal_won',
          action_type: 'whatsapp_message',
          steps: [
            {
              id: 'stp_notif_1',
              type: 'notify_team',
              label: 'Avisar al equipo',
              note_template: '🔥 Venta cerrada: {{cliente}} · {{oferta}}',
            },
          ],
          active: true,
        }),
      },
      ownerToken
    );
    expect(createWfRes.status).toBe(201);
    const { workflow } = (await createWfRes.json()) as {
      workflow: { id: string };
    };

    const testWfRes = await req(
      `/api/v1/workflows/${workflow.id}/test`,
      {
        method: 'POST',
        body: JSON.stringify({ contact_name: 'Valeria Soto' }),
      },
      ownerToken
    );
    expect(testWfRes.status).toBe(200);

    const ownerAfterWf = (await (
      await req('/api/v1/notifications', {}, ownerToken)
    ).json()) as {
      unread_count: number;
      notifications: Array<{ id: string; category: string; title: string }>;
    };
    const repBAfterWf = (await (
      await req('/api/v1/notifications', {}, repBToken)
    ).json()) as { unread_count: number };

    expect(
      ownerAfterWf.notifications.some(
        (n) =>
          n.category === 'automation' && n.title.includes('Alerta Venta VIP')
      )
    ).toBe(true);
    // Rep B tiene notify_automations=false, así que sigue en 0
    expect(repBAfterWf.unread_count).toBe(0);

    // 4. Marcar 1 leída y luego marcar todas leídas
    const firstNotifId = ownerAfterWf.notifications[0].id;
    const readOne = await req(
      `/api/v1/notifications/${firstNotifId}/read`,
      { method: 'PATCH' },
      ownerToken
    );
    expect(readOne.status).toBe(200);

    const readAll = await req(
      '/api/v1/notifications/read-all',
      { method: 'POST' },
      ownerToken
    );
    expect(readAll.status).toBe(200);

    const ownerAfterReadAll = (await (
      await req('/api/v1/notifications', {}, ownerToken)
    ).json()) as { unread_count: number };
    expect(ownerAfterReadAll.unread_count).toBe(0);
    expect(repBId).toBeTruthy();
  });

  it('verifica webhook real de Instagram DM, crea chat en Bandeja, deduplica y notifica al equipo', async () => {
    // Asegurar seed de canales del tenant (tal como hace la pantalla Configuración -> Canales)
    const chInit = await req('/api/v1/settings/channels', {}, ownerToken);
    expect(chInit.status).toBe(200);

    // Asegurar verify_token conocido en canal INSTAGRAM del tenant
    const verifyToken = 'verify_ig_phase26_secret';
    await db
      .prepare(
        `UPDATE tenant_channels
         SET provider = 'META_MESSAGING',
             status = 'connected',
             external_id = '17841405793187218',
             verify_token = ?
         WHERE tenant_id = ? AND channel = 'INSTAGRAM'`
      )
      .bind(verifyToken, tenantId)
      .run();

    // 1. Handshake GET hub.challenge
    const badVerify = await req(
      `/api/v1/webhooks/instagram/${tenantSlug}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345`
    );
    expect(badVerify.status).toBe(403);

    const okVerify = await req(
      `/api/v1/webhooks/instagram/${tenantSlug}?hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=CHALLENGE_IG_99`
    );
    expect(okVerify.status).toBe(200);
    expect(await okVerify.text()).toBe('CHALLENGE_IG_99');

    // 2. Mensaje entrante real de Instagram DM
    const igPayload = {
      object: 'instagram',
      entry: [
        {
          id: '17841405793187218',
          time: Date.now(),
          messaging: [
            {
              sender: { id: 'igsid_client_9001' },
              recipient: { id: '17841405793187218' },
              timestamp: Date.now(),
              message: {
                mid: 'm_ig_demo_001',
                text: 'Hola! Vi su reel del Pack 3x100, tienen talla M?',
              },
            },
          ],
        },
      ],
    };

    const postRes = await req(`/api/v1/webhooks/instagram/${tenantSlug}`, {
      method: 'POST',
      body: JSON.stringify(igPayload),
    });
    expect(postRes.status).toBe(200);
    const postJson = (await postRes.json()) as {
      ok: boolean;
      processed: number;
    };
    expect(postJson.ok).toBe(true);
    expect(postJson.processed).toBe(1);

    // Verificar conversación creada en la Bandeja con canal INSTAGRAM
    const convsRes = await req(
      '/api/v1/inbox/conversations?channel=INSTAGRAM',
      {},
      ownerToken
    );
    expect(convsRes.status).toBe(200);
    const convsJson = (await convsRes.json()) as {
      conversations: Array<{
        channel: string;
        last_message_preview: string;
      }>;
    };
    expect(convsJson.conversations.length).toBe(1);
    expect(convsJson.conversations[0].channel).toBe('INSTAGRAM');
    expect(convsJson.conversations[0].last_message_preview).toContain(
      'Pack 3x100'
    );

    // Verificar que generó notificación al Owner
    const ownerNotifs = (await (
      await req('/api/v1/notifications', {}, ownerToken)
    ).json()) as {
      unread_count: number;
      notifications: Array<{ title: string; body: string }>;
    };
    expect(ownerNotifs.unread_count).toBeGreaterThanOrEqual(1);
    expect(
      ownerNotifs.notifications.some((n) => n.body.includes('Pack 3x100'))
    ).toBe(true);

    // 3. Reenviar mismo mid -> deduplicado sin duplicar mensajes
    const dupRes = await req(`/api/v1/webhooks/instagram/${tenantSlug}`, {
      method: 'POST',
      body: JSON.stringify(igPayload),
    });
    expect(dupRes.status).toBe(200);
    const dupJson = (await dupRes.json()) as { processed: number };
    expect(dupJson.processed).toBe(0);

    // 4. Echo saliente (is_echo: true) -> ignorado
    const echoRes = await req(`/api/v1/webhooks/instagram/${tenantSlug}`, {
      method: 'POST',
      body: JSON.stringify({
        object: 'instagram',
        entry: [
          {
            id: '17841405793187218',
            messaging: [
              {
                sender: { id: '17841405793187218' },
                recipient: { id: 'igsid_client_9001' },
                message: {
                  mid: 'm_ig_echo_002',
                  is_echo: true,
                  text: 'Echo del negocio',
                },
              },
            ],
          },
        ],
      }),
    });
    expect(echoRes.status).toBe(200);
    const echoJson = (await echoRes.json()) as { processed: number };
    expect(echoJson.processed).toBe(0);
  });
});
