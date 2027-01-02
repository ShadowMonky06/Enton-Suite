import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/index';
import {
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
} from '../src/lib/crypto';
import { signHmacSha256Hex } from '../src/lib/ids';
import { renderWorkflowTemplate } from '../src/lib/workflows-engine';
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

describe('Fase 6: Meta WhatsApp Cloud API Real (Cifrado AES-GCM, Firma, Deduplicación, Ventana 24 h y Plantillas)', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    vi.restoreAllMocks();
    closeDb?.();
    closeDb = null;
  });

  it('cifra y descifra secretos por tenant con AES-256-GCM y nunca los expone en GET /settings/channels', async () => {
    const encrypted = await encryptSecret('EAA_META_SUPER_SECRET_TOKEN', TEST_JWT_SECRET);
    expect(isEncryptedSecret(encrypted)).toBe(true);
    expect(encrypted).not.toContain('EAA_META_SUPER_SECRET_TOKEN');
    expect(await decryptSecret(encrypted, TEST_JWT_SECRET)).toBe(
      'EAA_META_SUPER_SECRET_TOKEN'
    );

    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const token = await loginAs(db, 'daniela@lumiaskincare.com');

    const patchRes = await app.fetch(
      new Request('http://localhost/api/v1/settings/channels/WHATSAPP', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          provider: 'WHATSAPP_CLOUD',
          external_id: '384910293847102',
          config: {
            waba_id: '109482710055210',
            access_token: 'EAA_REAL_SYSTEM_USER_TOKEN_12345',
            app_secret: 'meta_app_secret_987654',
          },
        }),
      }),
      env
    );
    expect(patchRes.status).toBe(200);

    // En D1 el token debe persistirse cifrado, nunca en texto plano
    const rawRow = await db
      .prepare(
        `SELECT config_json FROM tenant_channels WHERE tenant_id = 'ten_lumia_b2c' AND channel = 'WHATSAPP'`
      )
      .first<{ config_json: string }>();
    expect(rawRow?.config_json).toContain('enc:v1:');
    expect(rawRow?.config_json).not.toContain('EAA_REAL_SYSTEM_USER_TOKEN_12345');
    expect(rawRow?.config_json).not.toContain('meta_app_secret_987654');

    // En GET /settings/channels nunca se devuelven los secretos, solo flags seguros
    const getRes = await app.fetch(
      new Request('http://localhost/api/v1/settings/channels', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    expect(getRes.status).toBe(200);
    const bodyText = await getRes.text();
    expect(bodyText).not.toContain('EAA_REAL_SYSTEM_USER_TOKEN_12345');
    expect(bodyText).not.toContain('meta_app_secret_987654');
    const json = JSON.parse(bodyText) as {
      channels: Array<{
        channel: string;
        has_access_token: boolean;
        has_app_secret: boolean;
        secrets_encrypted: boolean;
        waba_id: string;
      }>;
    };
    const wa = json.channels.find((c) => c.channel === 'WHATSAPP');
    expect(wa?.has_access_token).toBe(true);
    expect(wa?.has_app_secret).toBe(true);
    expect(wa?.secrets_encrypted).toBe(true);
    expect(wa?.waba_id).toBe('109482710055210');
  });

  it('valida X-Hub-Signature-256, deduplica reintentos por wamid y parsea mensajes multimedia/interactivos + errores de entrega', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const token = await loginAs(db, 'daniela@lumiaskincare.com');
    const appSecret = 'meta_webhook_hmac_secret_2026';

    // Configurar App Secret cifrado en Lumia
    await app.fetch(
      new Request('http://localhost/api/v1/settings/channels/WHATSAPP', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          config: { app_secret: appSecret },
        }),
      }),
      env
    );

    const webhookPayload = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                contacts: [
                  { profile: { name: 'Fernanda Ríos' }, wa_id: '51977001122' },
                ],
                messages: [
                  {
                    id: 'wamid.dedup.100',
                    from: '51977001122',
                    type: 'interactive',
                    interactive: {
                      type: 'button_reply',
                      button_reply: { id: 'btn_buy', title: 'Quiero el Kit Glow' },
                    },
                  },
                  {
                    id: 'wamid.img.101',
                    from: '51977001122',
                    type: 'image',
                    image: {
                      id: 'media_img_9',
                      caption: 'Adjunto comprobante Yape',
                      mime_type: 'image/jpeg',
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    // Sin firma o firma inválida -> 401
    const badSigRes = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/whatsapp/lumia-skincare', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': 'sha256=' + '0'.repeat(64),
        },
        body: webhookPayload,
      }),
      env
    );
    expect(badSigRes.status).toBe(401);

    // Con firma X-Hub-Signature-256 válida -> 200 y procesa ambos mensajes
    const validHex = await signHmacSha256Hex(webhookPayload, appSecret);
    const okRes = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/whatsapp/lumia-skincare', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': `sha256=${validHex}`,
        },
        body: webhookPayload,
      }),
      env
    );
    expect(okRes.status).toBe(200);
    const firstData = (await okRes.json()) as {
      processed_messages: number;
      deduplicated_messages: number;
    };
    expect(firstData.processed_messages).toBe(2);
    expect(firstData.deduplicated_messages).toBe(0);

    // Reintento duplicado de Meta con los mismos wamid -> deduplicado (0 nuevos)
    const retryRes = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/whatsapp/lumia-skincare', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': `sha256=${validHex}`,
        },
        body: webhookPayload,
      }),
      env
    );
    expect(retryRes.status).toBe(200);
    const retryData = (await retryRes.json()) as {
      processed_messages: number;
      deduplicated_messages: number;
    };
    expect(retryData.processed_messages).toBe(0);
    expect(retryData.deduplicated_messages).toBe(2);

    // Verificar cuerpos parseados en D1
    const saved = await db
      .prepare(
        `SELECT body, external_message_id FROM messages
         WHERE tenant_id = 'ten_lumia_b2c' AND external_message_id IN ('wamid.dedup.100', 'wamid.img.101')
         ORDER BY external_message_id ASC`
      )
      .all<{ body: string; external_message_id: string }>();
    expect(saved.results.length).toBe(2);
    expect(saved.results[0].body).toBe('Quiero el Kit Glow');
    expect(saved.results[1].body).toBe('[Imagen] Adjunto comprobante Yape');
  });

  it('verifica conexión contra Meta Graph API, sincroniza plantillas y exige plantilla fuera de ventana 24 h', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const token = await loginAs(db, 'daniela@lumiaskincare.com');

    const sentGraphPayloads: Array<{ url: string; body?: unknown }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('graph.facebook.com/v27.0/384910293847102?fields=')) {
        return new Response(
          JSON.stringify({
            id: '384910293847102',
            display_phone_number: '+51 987 654 321',
            verified_name: 'Lumia Skincare Oficial',
            quality_rating: 'GREEN',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('graph.facebook.com/v27.0/109482710055210/subscribed_apps')) {
        if ((init?.method || 'GET').toUpperCase() === 'POST') {
          return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('graph.facebook.com/v27.0/384910293847102/register')) {
        const parsed = init?.body ? JSON.parse(String(init.body)) : undefined;
        sentGraphPayloads.push({ url, body: parsed });
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('graph.facebook.com/v27.0/109482710055210/message_templates')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'tpl_meta_1',
                name: 'reactivacion_pedido',
                language: 'es',
                status: 'APPROVED',
                category: 'MARKETING',
                components: [
                  { type: 'BODY', text: 'Hola {{1}}, tu pedido {{2}} está listo.' },
                ],
              },
              {
                id: 'tpl_meta_2',
                name: 'pendiente_revision',
                language: 'es',
                status: 'PENDING',
                category: 'UTILITY',
                components: [{ type: 'BODY', text: 'No debería listarse' }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('graph.facebook.com/v27.0/384910293847102/messages')) {
        const parsed = init?.body ? JSON.parse(String(init.body)) : undefined;
        sentGraphPayloads.push({ url, body: parsed });
        return new Response(
          JSON.stringify({ messages: [{ id: 'wamid.live.sent.777' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    });

    // 1. Verificar y activar conexión real con Meta
    const verifyRes = await app.fetch(
      new Request('http://localhost/api/v1/settings/channels/whatsapp/verify', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          phone_number_id: '384910293847102',
          waba_id: '109482710055210',
          access_token: 'EAA_LIVE_TOKEN_META',
        }),
      }),
      env
    );
    expect(verifyRes.status).toBe(200);
    const verified = (await verifyRes.json()) as {
      ok: boolean;
      display_phone_number: string;
      verified_name: string;
      quality_rating: string;
    };
    expect(verified.ok).toBe(true);
    expect(verified.verified_name).toBe('Lumia Skincare Oficial');
    expect(verified.quality_rating).toBe('GREEN');

    // 1B. Suscribir la App al WABA (`POST /{waba_id}/subscribed_apps`) y registrar número con PIN
    const subRes = await app.fetch(
      new Request('http://localhost/api/v1/settings/channels/whatsapp/subscribe-app', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    expect(subRes.status).toBe(200);
    const subJson = (await subRes.json()) as { ok: boolean; waba_subscribed: boolean };
    expect(subJson.ok).toBe(true);
    expect(subJson.waba_subscribed).toBe(true);

    // PIN inválido (menos de 6 dígitos) -> 400
    const badPinRes = await app.fetch(
      new Request('http://localhost/api/v1/settings/channels/whatsapp/register-phone', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ pin: '123' }),
      }),
      env
    );
    expect(badPinRes.status).toBe(400);

    // PIN válido de 6 dígitos -> 200 y el PIN NUNCA se guarda en D1
    const regRes = await app.fetch(
      new Request('http://localhost/api/v1/settings/channels/whatsapp/register-phone', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ pin: '482910' }),
      }),
      env
    );
    expect(regRes.status).toBe(200);
    const regJson = (await regRes.json()) as { ok: boolean; phone_registered: boolean };
    expect(regJson.ok).toBe(true);
    expect(regJson.phone_registered).toBe(true);

    const waRow = await db
      .prepare(
        `SELECT config_json FROM tenant_channels WHERE tenant_id = 'ten_lumia_b2c' AND channel = 'WHATSAPP'`
      )
      .first<{ config_json: string }>();
    expect(waRow?.config_json).not.toContain('482910');
    expect(waRow?.config_json).toContain('"waba_subscribed":"true"');
    expect(waRow?.config_json).toContain('"phone_registered":"true"');

    // 2. Sincronizar plantillas aprobadas (filtra solo APPROVED)
    const tplRes = await app.fetch(
      new Request('http://localhost/api/v1/inbox/whatsapp-templates', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    expect(tplRes.status).toBe(200);
    const tplJson = (await tplRes.json()) as {
      templates: Array<{ name: string; variable_count: number }>;
    };
    expect(tplJson.templates.length).toBe(1);
    expect(tplJson.templates[0].name).toBe('reactivacion_pedido');
    expect(tplJson.templates[0].variable_count).toBe(2);

    // 3. Simular ventana de 24 h EXPIRADA en cnv_lumia_1 (hace 30 horas)
    await db
      .prepare(
        `UPDATE conversations SET last_inbound_at = datetime('now', '-30 hours') WHERE id = 'cnv_lumia_1'`
      )
      .run();

    // Intentar enviar texto libre -> bloqueado 422 WINDOW_EXPIRED
    const blockedText = await app.fetch(
      new Request('http://localhost/api/v1/inbox/conversations/cnv_lumia_1/messages', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          direction: 'outbound',
          body: 'Hola, ¿sigues interesada?',
        }),
      }),
      env
    );
    expect(blockedText.status).toBe(422);
    const blockedJson = (await blockedText.json()) as { code: string };
    expect(blockedJson.code).toBe('WINDOW_EXPIRED');

    // Enviar plantilla aprobada -> permitido (201) y despachado a Meta Graph API
    const okTemplate = await app.fetch(
      new Request('http://localhost/api/v1/inbox/conversations/cnv_lumia_1/messages', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          direction: 'outbound',
          message_type: 'template',
          template_name: 'reactivacion_pedido',
          template_language: 'es',
          template_params: ['Gabriela', '#1042'],
          body: 'Hola Gabriela, tu pedido #1042 está listo.',
        }),
      }),
      env
    );
    expect(okTemplate.status).toBe(201);
    const okTplJson = (await okTemplate.json()) as {
      mode: string;
      message: { delivery_status: string; external_message_id: string };
    };
    expect(okTplJson.mode).toBe('live');
    expect(okTplJson.message.delivery_status).toBe('sent');
    expect(okTplJson.message.external_message_id).toBe('wamid.live.sent.777');

    // Validar payload exacto enviado a graph.facebook.com
    const lastCall = sentGraphPayloads[sentGraphPayloads.length - 1]?.body as {
      type: string;
      template: { name: string; components: Array<{ parameters: Array<{ text: string }> }> };
    };
    expect(lastCall.type).toBe('template');
    expect(lastCall.template.name).toBe('reactivacion_pedido');
    expect(lastCall.template.components[0].parameters.map((p) => p.text)).toEqual([
      'Gabriela',
      '#1042',
    ]);
  });

  it('procesa mensajes entrantes con BSUID (from_user_id sin from) introducido por Meta 2026', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const res = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/whatsapp/lumia-skincare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              id: '1170967582364627',
              changes: [
                {
                  field: 'messages',
                  value: {
                    messaging_product: 'whatsapp',
                    contacts: [
                      {
                        profile: { name: 'Cliente Username' },
                        user_id: 'PE.9876543210ABCDEF',
                      },
                    ],
                    messages: [
                      {
                        id: 'wamid.bsuid.001',
                        from_user_id: 'PE.9876543210ABCDEF',
                        type: 'text',
                        text: { body: 'Hola desde username sin número' },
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
    expect(res.status).toBe(200);
    const json = (await res.json()) as { processed_messages: number };
    expect(json.processed_messages).toBe(1);

    const savedContact = await db
      .prepare(
        `SELECT id, first_name, phone, whatsapp_bsuid FROM contacts WHERE tenant_id = 'ten_lumia_b2c' AND whatsapp_bsuid = 'PE.9876543210ABCDEF'`
      )
      .first<{
        id: string;
        first_name: string;
        phone: string | null;
        whatsapp_bsuid: string | null;
      }>();
    expect(savedContact?.whatsapp_bsuid).toBe('PE.9876543210ABCDEF');
    expect(savedContact?.phone).toBeNull();

    // Al responder a un contacto BSUID, Meta Cloud API requiere el campo `recipient` (NO `to`)
    const convRow = await db
      .prepare(
        `SELECT id FROM conversations WHERE tenant_id = 'ten_lumia_b2c' AND contact_id = ?`
      )
      .bind(savedContact!.id)
      .first<{ id: string }>();

    const token = await loginAs(db, 'daniela@lumiaskincare.com');
    const capturedOutbound: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/messages')) {
        capturedOutbound.push(JSON.parse(String(init?.body || '{}')));
        return new Response(
          JSON.stringify({ messages: [{ id: 'wamid.bsuid.reply.1' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ id: '384910293847102', display_phone_number: '+51 987 654 321', verified_name: 'Lumia' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    await app.fetch(
      new Request('http://localhost/api/v1/settings/channels/whatsapp/verify', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          phone_number_id: '384910293847102',
          access_token: 'EAA_BSUID_TEST_TOKEN',
        }),
      }),
      env
    );

    const replyRes = await app.fetch(
      new Request(`http://localhost/api/v1/inbox/conversations/${convRow!.id}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          direction: 'outbound',
          body: 'Respuesta oficial vía BSUID',
        }),
      }),
      env
    );
    expect(replyRes.status).toBe(201);
    expect(capturedOutbound.length).toBe(1);
    expect(capturedOutbound[0].recipient).toBe('PE.9876543210ABCDEF');
    expect(capturedOutbound[0].to).toBeUndefined();
  });

  it('descarga stickers entrantes (image/webp) desde Meta y envía imágenes salientes sin caption forzado de nombre de archivo', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const token = await loginAs(db, 'daniela@lumiaskincare.com');

    const outboundPayloads: Array<Record<string, unknown>> = [];
    const fakeWebp = new Uint8Array([82, 73, 70, 70, 20, 0, 0, 0, 87, 69, 66, 80]);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/384910293847102?fields=')) {
        return new Response(
          JSON.stringify({ id: '384910293847102', display_phone_number: '+51 987 654 321', verified_name: 'Lumia' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/v27.0/sticker_media_99')) {
        return new Response(
          JSON.stringify({ url: 'https://lookaside.fbsbx.com/wa-media/sticker_99', mime_type: 'image/webp', file_size: fakeWebp.byteLength }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://lookaside.fbsbx.com/wa-media/sticker_99') {
        return new Response(fakeWebp, { status: 200, headers: { 'Content-Type': 'image/webp' } });
      }
      if (url.includes('/384910293847102/messages')) {
        outboundPayloads.push(JSON.parse(String(init?.body || '{}')));
        return new Response(
          JSON.stringify({ messages: [{ id: 'wamid.img.clean.1' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    });

    await app.fetch(
      new Request('http://localhost/api/v1/settings/channels/whatsapp/verify', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          phone_number_id: '384910293847102',
          access_token: 'EAA_MEDIA_DOWNLOAD_TOKEN',
        }),
      }),
      env
    );

    // 1. Llega un sticker entrante -> se descarga, guarda en media_files y se hidrata en GET /conversations/:id
    const whRes = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/whatsapp/lumia-skincare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entry: [
            {
              changes: [
                {
                  field: 'messages',
                  value: {
                    contacts: [{ profile: { name: 'Foca Sticker' }, wa_id: '51933445566' }],
                    messages: [
                      {
                        id: 'wamid.sticker.001',
                        from: '51933445566',
                        type: 'sticker',
                        sticker: { id: 'sticker_media_99', mime_type: 'image/webp' },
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
    expect(whRes.status).toBe(200);

    const convRow = await db
      .prepare(
        `SELECT id FROM conversations WHERE tenant_id = 'ten_lumia_b2c' AND external_thread_id = '+51933445566'`
      )
      .first<{ id: string }>();
    const detailRes = await app.fetch(
      new Request(`http://localhost/api/v1/inbox/conversations/${convRow!.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    const detailJson = (await detailRes.json()) as {
      messages: Array<{
        attachment?: { content_type: string; signed_url: string } | null;
      }>;
    };
    expect(detailJson.messages[0].attachment?.content_type).toBe('image/webp');
    expect(detailJson.messages[0].attachment?.signed_url).toContain('/api/v1/media/');

    // 2. Enviar una imagen SIN texto -> llega a Meta sin caption (no "[Adjunto: ...]")
    const imgForm = new FormData();
    imgForm.append(
      'file',
      new File([new Uint8Array([137, 80, 78, 71])], 'Captura_2026.png', { type: 'image/png' })
    );
    imgForm.append('category', 'inbox_attachment');
    const upRes = await app.fetch(
      new Request('http://localhost/api/v1/media/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: imgForm,
      }),
      env
    );
    const { file } = (await upRes.json()) as { file: { id: string } };

    const sendRes = await app.fetch(
      new Request(`http://localhost/api/v1/inbox/conversations/${convRow!.id}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          direction: 'outbound',
          body: '',
          attachment_media_id: file.id,
        }),
      }),
      env
    );
    expect(sendRes.status).toBe(201);
    const sentImg = outboundPayloads.find((p) => p.type === 'image') as
      | {
          type: string;
          image: { link: string; caption?: string };
        }
      | undefined;
    expect(sentImg).toBeDefined();
    expect(sentImg?.type).toBe('image');
    expect(sentImg?.image.caption).toBeUndefined();
  });

  it('permite listar todos los estados, crear, editar y eliminar plantillas WhatsApp vía Meta Graph API y protege con RBAC', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const ownerToken = await loginAs(db, 'daniela@lumiaskincare.com');
    const memberToken = await loginAs(db, 'sofia@lumiaskincare.com');

    // Configurar credenciales WABA cifradas
    const patchRes = await app.fetch(
      new Request('http://localhost/api/v1/settings/channels/WHATSAPP', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          provider: 'WHATSAPP_CLOUD',
          external_id: '384910293847102',
          config: {
            waba_id: '109482710055210',
            access_token: 'EAA_TEMPLATE_STUDIO_TOKEN',
          },
        }),
      }),
      env
    );
    expect(patchRes.status).toBe(200);

    const mockTemplates: Array<Record<string, unknown>> = [
      {
        id: 'tpl_101',
        name: 'bienvenida_lead',
        status: 'APPROVED',
        language: 'es',
        category: 'UTILITY',
        components: [
          { type: 'HEADER', format: 'TEXT', text: 'Hola {{1}}', example: { header_text: ['Camila'] } },
          { type: 'BODY', text: 'Gracias {{1}}, tu cita es el {{2}}.', example: { body_text: [['Camila', 'viernes 4pm']] } },
          { type: 'FOOTER', text: 'Lumia Skincare' },
          { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Confirmar' }] },
        ],
      },
      {
        id: 'tpl_102',
        name: 'promo_verano',
        status: 'REJECTED',
        language: 'es',
        category: 'MARKETING',
        rejected_reason: 'PROMOTIONAL_CONTENT',
        components: [{ type: 'BODY', text: 'Aprovecha 20% hoy.' }],
      },
    ];

    const metaRequests: Array<{ url: string; method: string; body?: unknown }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      const parsedBody =
        typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      metaRequests.push({ url, method, body: parsedBody });

      if (method === 'GET' && url.includes('/109482710055210/message_templates')) {
        return new Response(
          JSON.stringify({ data: mockTemplates }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (method === 'POST' && url.includes('/109482710055210/message_templates')) {
        const body = parsedBody as {
          name?: string;
          language?: string;
          category?: string;
          components?: unknown[];
        };
        mockTemplates.push({
          id: 'tpl_new_999',
          name: body?.name ?? 'recordatorio_cita_v2',
          status: 'PENDING',
          language: body?.language ?? 'es',
          category: body?.category ?? 'UTILITY',
          components: body?.components ?? [],
        });
        return new Response(
          JSON.stringify({
            id: 'tpl_new_999',
            status: 'PENDING',
            category: 'UTILITY',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (method === 'POST' && url.endsWith('/tpl_101')) {
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (method === 'DELETE' && url.includes('/109482710055210/message_templates')) {
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ error: { message: 'Unexpected URL' } }), {
        status: 404,
      });
    });

    // 1. Por defecto solo devuelve APPROVED
    const approvedOnlyRes = await app.fetch(
      new Request('http://localhost/api/v1/settings/channels/whatsapp/templates', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
      env
    );
    expect(approvedOnlyRes.status).toBe(200);
    const approvedJson = (await approvedOnlyRes.json()) as {
      templates: Array<{ id: string; status: string }>;
    };
    expect(approvedJson.templates).toHaveLength(1);
    expect(approvedJson.templates[0].id).toBe('tpl_101');

    // 2. Con ?include_all=1 devuelve todos los estados, botones y motivo de rechazo
    const allRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/settings/channels/whatsapp/templates?include_all=1',
        { headers: { Authorization: `Bearer ${ownerToken}` } }
      ),
      env
    );
    expect(allRes.status).toBe(200);
    const allJson = (await allRes.json()) as {
      templates: Array<{
        id: string;
        status: string;
        rejected_reason?: string | null;
        buttons?: Array<{ type: string; text: string }>;
      }>;
    };
    expect(allJson.templates).toHaveLength(2);
    expect(allJson.templates[0].buttons?.[0]?.text).toBe('Confirmar');
    expect(allJson.templates[1].status).toBe('REJECTED');
    expect(allJson.templates[1].rejected_reason).toBe('PROMOTIONAL_CONTENT');

    // 3. Crear plantilla con variables, ejemplos y variable_map
    const createRes = await app.fetch(
      new Request('http://localhost/api/v1/settings/channels/whatsapp/templates', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'recordatorio_cita_v2',
          language: 'es',
          category: 'UTILITY',
          header_text: 'Recordatorio',
          body_text: 'Hola {{1}}, te esperamos en {{2}}.',
          body_examples: ['Sofía', 'Miraflores'],
          footer_text: 'Enton Suite',
          buttons: [{ type: 'QUICK_REPLY', text: 'Sí, asistiré' }],
          variable_map: {
            header: null,
            body: ['nombre', 'cf_contact_sede'],
          },
        }),
      }),
      env
    );
    expect(createRes.status).toBe(201);
    const createJson = (await createRes.json()) as { id: string; status: string };
    expect(createJson.id).toBe('tpl_new_999');
    expect(createJson.status).toBe('PENDING');

    const createMetaCall = metaRequests.find(
      (r) => r.method === 'POST' && r.url.includes('/message_templates')
    );
    expect(createMetaCall).toBeDefined();
    expect(
      (createMetaCall?.body as { components: Array<{ type: string; example?: { body_text?: string[][] } }> })
        .components.find((c) => c.type === 'BODY')?.example?.body_text
    ).toEqual([['Sofía', 'Miraflores']]);

    // 3b. Verificar que GET ?include_all=1 devuelve el variable_map persistido
    const afterCreateRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/settings/channels/whatsapp/templates?include_all=1',
        { headers: { Authorization: `Bearer ${ownerToken}` } }
      ),
      env
    );
    expect(afterCreateRes.status).toBe(200);
    const afterCreateJson = (await afterCreateRes.json()) as {
      templates: Array<{
        name: string;
        variable_map?: { header: string | null; body: string[] } | null;
      }>;
    };
    const createdTpl = afterCreateJson.templates.find(
      (t) => t.name === 'recordatorio_cita_v2'
    );
    expect(createdTpl?.variable_map?.body).toEqual([
      'nombre',
      'cf_contact_sede',
    ]);

    // 4. Editar plantilla existente por ID
    const editRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/settings/channels/whatsapp/templates/tpl_101',
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            category: 'UTILITY',
            body_text: 'Hola {{1}}, confirmamos tu reserva.',
            body_examples: ['Camila'],
          }),
        }
      ),
      env
    );
    expect(editRes.status).toBe(200);

    // 5. Eliminar plantilla
    const deleteRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/settings/channels/whatsapp/templates/promo_verano?hsm_id=tpl_102',
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${ownerToken}` },
        }
      ),
      env
    );
    expect(deleteRes.status).toBe(200);

    // 6. RBAC: un asesor (CLIENT_MEMBER) no puede crear plantillas
    const forbiddenRes = await app.fetch(
      new Request('http://localhost/api/v1/settings/channels/whatsapp/templates', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${memberToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'no_autorizada',
          language: 'es',
          category: 'UTILITY',
          body_text: 'Intento sin permiso',
        }),
      }),
      env
    );
    expect(forbiddenRes.status).toBe(403);
  });

  it('renderWorkflowTemplate resuelve variables nativas y campos personalizados (cf_contact_*)', () => {
    const out = renderWorkflowTemplate(
      'Hola {{nombre}} de {{cf_contact_sede}}',
      {
        nombre: 'Ana',
        custom: { cf_contact_sede: 'Miraflores' },
      }
    );
    expect(out).toBe('Hola Ana de Miraflores');
  });

  it('ignora webhooks delivered/failed fuera de orden cuando el mensaje ya está en read (ahorro D1 writes)', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const existingConv = await db
      .prepare(
        `SELECT id FROM conversations WHERE tenant_id = 'ten_lumia_b2c' LIMIT 1`
      )
      .first<{ id: string }>();
    expect(existingConv?.id).toBeTruthy();

    await db
      .prepare(
        `INSERT INTO messages (
           id, tenant_id, conversation_id, direction, sender_type, body,
           delivery_status, external_message_id
         ) VALUES ('msg_mono_001', 'ten_lumia_b2c', ?, 'outbound', 'agent', 'Hola', 'read', 'wamid.mono.001')`
      )
      .bind(existingConv!.id)
      .run();

    const res = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/whatsapp/lumia-skincare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              id: '1170967582364627',
              changes: [
                {
                  field: 'messages',
                  value: {
                    messaging_product: 'whatsapp',
                    statuses: [
                      { id: 'wamid.mono.001', status: 'delivered' },
                      { id: 'wamid.mono.001', status: 'failed' },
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

    expect(res.status).toBe(200);
    const json = (await res.json()) as { updated_statuses: number };
    expect(json.updated_statuses).toBe(0);

    const after = await db
      .prepare(`SELECT delivery_status FROM messages WHERE id = 'msg_mono_001'`)
      .first<{ delivery_status: string }>();
    expect(after?.delivery_status).toBe('read');
  });

  it('soporta Embedded Signup v3 (config + exchange) y webhook global multi-tenant por phone_number_id', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = {
      DB: db,
      JWT_SECRET: TEST_JWT_SECRET,
      APP_ENV: 'production',
      META_APP_ID: '1904107570614578',
      META_APP_SECRET: 'meta_tech_provider_secret_test',
      META_EMBEDDED_SIGNUP_CONFIG_ID: '998877665544332',
      META_WEBHOOK_VERIFY_TOKEN: 'global_verify_tok_2027',
    };

    const ownerToken = await loginAs(db, 'daniela@lumiaskincare.com');

    // 1. Config de Embedded Signup
    const cfgRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/settings/channels/whatsapp/embedded-signup/config',
        { headers: { Authorization: `Bearer ${ownerToken}` } }
      ),
      env
    );
    expect(cfgRes.status).toBe(200);
    const cfgJson = (await cfgRes.json()) as {
      enabled: boolean;
      app_id: string;
      config_id: string;
      has_app_secret: boolean;
      has_verify_token: boolean;
    };
    expect(cfgJson.enabled).toBe(true);
    expect(cfgJson.app_id).toBe('1904107570614578');
    expect(cfgJson.config_id).toBe('998877665544332');

    // 2. Canje OAuth + verificación + suscripción automática del WABA
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/oauth/access_token')) {
        return new Response(
          JSON.stringify({ access_token: 'EAA_TECH_PROVIDER_TOKEN' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/subscribed_apps')) {
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          id: '777888999000111',
          display_phone_number: '+51 999 111 222',
          verified_name: 'Lumia Tech Provider',
          quality_rating: 'GREEN',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const exRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/settings/channels/whatsapp/embedded-signup/exchange',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            code: 'AQ_OAUTH_CODE_12345',
            phone_number_id: '777888999000111',
            waba_id: '555666777888999',
          }),
        }
      ),
      env
    );
    expect(exRes.status).toBe(200);
    const exJson = (await exRes.json()) as {
      ok: boolean;
      subscribed: boolean;
      verified_name: string;
    };
    expect(exJson.ok).toBe(true);
    expect(exJson.subscribed).toBe(true);
    expect(exJson.verified_name).toBe('Lumia Tech Provider');

    // 3. Verificación GET del webhook global
    const challengeRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=global_verify_tok_2027&hub.challenge=CHALLENGE_OK'
      ),
      env
    );
    expect(challengeRes.status).toBe(200);
    expect(await challengeRes.text()).toBe('CHALLENGE_OK');

    // 4. POST global firmado con META_APP_SECRET enruta al tenant por phone_number_id
    const bodyStr = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: '555666777888999',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { phone_number_id: '777888999000111' },
                contacts: [{ profile: { name: 'Cliente Global' }, wa_id: '51987000111' }],
                messages: [
                  {
                    id: 'wamid.global.001',
                    from: '51987000111',
                    type: 'text',
                    text: { body: 'Hola vía webhook global Tech Provider' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    const sigKey = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode('meta_tech_provider_secret_test'),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const sigBuf = await crypto.subtle.sign(
      'HMAC',
      sigKey,
      new TextEncoder().encode(bodyStr)
    );
    const sigHex = Array.from(new Uint8Array(sigBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    const postRes = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/whatsapp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': `sha256=${sigHex}`,
        },
        body: bodyStr,
      }),
      env
    );
    expect(postRes.status).toBe(200);
    const postJson = (await postRes.json()) as { processed_messages: number };
    expect(postJson.processed_messages).toBe(1);

    const savedMsg = await db
      .prepare(
        `SELECT body, tenant_id FROM messages WHERE external_message_id = 'wamid.global.001'`
      )
      .first<{ body: string; tenant_id: string }>();
    expect(savedMsg?.tenant_id).toBe('ten_lumia_b2c');
    expect(savedMsg?.body).toBe('Hola vía webhook global Tech Provider');
  });
});
