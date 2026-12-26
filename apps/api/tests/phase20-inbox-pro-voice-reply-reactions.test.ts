import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeDurationSecondsFromOpusPackets,
  extractOpusPacketsFromOgg,
  muxOpusPacketsToOgg,
} from '../../web/src/lib/voice-recorder';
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

describe('Fase 20 — Bandeja WhatsApp Pro (Notas de voz OGG/Opus, Citas, Reacciones y Diagnóstico Webhook)', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    vi.restoreAllMocks();
    if (closeDb) {
      closeDb();
      closeDb = null;
    }
  });

  it('envía respuestas citadas (context.message_id), reacciones bidireccionales, notas de voz OGG (voice:true) y registra diagnóstico del último webhook', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const token = await loginAs(db, 'daniela@lumiaskincare.com');

    const metaPayloads: Array<Record<string, unknown>> = [];
    let metaMediaUploadsCount = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.includes('/media')) {
        metaMediaUploadsCount++;
        return new Response(
          JSON.stringify({ id: `meta_media_voice_${metaMediaUploadsCount}` }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/messages')) {
        metaPayloads.push(JSON.parse(String(init?.body || '{}')));
        return new Response(
          JSON.stringify({
            messages: [{ id: `wamid.out.${metaPayloads.length}` }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          id: '384910293847102',
          display_phone_number: '+51 987 654 321',
          verified_name: 'Lumia',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    // 1. Conectar WhatsApp Cloud API
    const verifyRes = await app.fetch(
      new Request('http://localhost/api/v1/settings/channels/whatsapp/verify', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          phone_number_id: '384910293847102',
          access_token: 'EAA_PHASE20_TOKEN',
        }),
      }),
      env
    );
    expect(verifyRes.status).toBe(200);

    // 2. Mensaje entrante Meta (solo BSUID sin wa_id -> debe quedar capturado en diagnóstico)
    const inboundRes = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/whatsapp/lumia-skincare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              id: 'waba_20',
              changes: [
                {
                  field: 'messages',
                  value: {
                    messaging_product: 'whatsapp',
                    contacts: [
                      {
                        profile: { name: 'Valeria Pro' },
                        user_id: 'PE.202030304040',
                      },
                    ],
                    messages: [
                      {
                        id: 'wamid.in.original.1',
                        from_user_id: 'PE.202030304040',
                        type: 'text',
                        text: { body: '¿Tienen Track Pant Negro en talla M?' },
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

    // Verificar visor diagnóstico sin secretos en GET /settings/channels
    const chRes = await app.fetch(
      new Request('http://localhost/api/v1/settings/channels', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    expect(chRes.status).toBe(200);
    const chJson = (await chRes.json()) as {
      channels: Array<{
        channel: string;
        last_webhook_diagnostic?: {
          raw_messages_count: number;
          contact_fields_seen?: {
            has_wa_id: boolean;
            has_from: boolean;
            has_from_user_id: boolean;
            has_username: boolean;
            sample_country_prefix: string | null;
          };
        } | null;
      }>;
    };
    const waCh = chJson.channels.find((c) => c.channel === 'WHATSAPP');
    expect(waCh?.last_webhook_diagnostic?.raw_messages_count).toBe(1);
    expect(waCh?.last_webhook_diagnostic?.contact_fields_seen?.has_wa_id).toBe(
      false
    );
    expect(
      waCh?.last_webhook_diagnostic?.contact_fields_seen?.has_from_user_id
    ).toBe(true);
    expect(
      waCh?.last_webhook_diagnostic?.contact_fields_seen?.sample_country_prefix
    ).toBe('PE');

    const inboundMsg = await db
      .prepare(
        `SELECT id, conversation_id FROM messages WHERE external_message_id = 'wamid.in.original.1'`
      )
      .first<{ id: string; conversation_id: string }>();
    expect(inboundMsg).toBeTruthy();

    // 3. Asesor responde CITANDO el mensaje original -> Meta recibe context.message_id
    const replyRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/inbox/conversations/${inboundMsg!.conversation_id}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            direction: 'outbound',
            body: 'Sí, nos quedan 4 unidades en talla M.',
            reply_to_message_id: inboundMsg!.id,
          }),
        }
      ),
      env
    );
    expect(replyRes.status).toBe(201);
    expect(metaPayloads[0].context).toEqual({
      message_id: 'wamid.in.original.1',
    });
    expect(metaPayloads[0].recipient).toBe('PE.202030304040');

    // 4. Asesor reacciona con 👍 al mensaje del cliente -> Meta recibe type:'reaction'
    const reactRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/inbox/conversations/${inboundMsg!.conversation_id}/messages/${inboundMsg!.id}/react`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ emoji: '👍' }),
        }
      ),
      env
    );
    expect(reactRes.status).toBe(200);
    expect(metaPayloads[1]).toMatchObject({
      type: 'reaction',
      recipient: 'PE.202030304040',
      reaction: {
        message_id: 'wamid.in.original.1',
        emoji: '👍',
      },
    });

    // 5. Cliente reacciona con ❤️ a la respuesta del asesor -> se agrega a metadata_json.reactions sin crear burbuja nueva
    const outMsgCountBefore = await db
      .prepare(
        `SELECT COUNT(*) AS c FROM messages WHERE conversation_id = ?`
      )
      .bind(inboundMsg!.conversation_id)
      .first<{ c: number }>();

    const inReactRes = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/whatsapp/lumia-skincare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              id: 'waba_20',
              changes: [
                {
                  field: 'messages',
                  value: {
                    messaging_product: 'whatsapp',
                    contacts: [
                      {
                        profile: { name: 'Valeria Pro' },
                        user_id: 'PE.202030304040',
                      },
                    ],
                    messages: [
                      {
                        id: 'wamid.in.react.1',
                        from_user_id: 'PE.202030304040',
                        type: 'reaction',
                        reaction: {
                          message_id: 'wamid.out.1',
                          emoji: '❤️',
                        },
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
    expect(inReactRes.status).toBe(200);

    const outMsgCountAfter = await db
      .prepare(
        `SELECT COUNT(*) AS c FROM messages WHERE conversation_id = ?`
      )
      .bind(inboundMsg!.conversation_id)
      .first<{ c: number }>();
    expect(outMsgCountAfter?.c).toBe(outMsgCountBefore?.c);

    const reactedOutMsg = await db
      .prepare(
        `SELECT metadata_json FROM messages WHERE external_message_id = 'wamid.out.1'`
      )
      .first<{ metadata_json: string }>();
    const parsedOutMeta = JSON.parse(reactedOutMsg!.metadata_json);
    expect(parsedOutMeta.reactions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ emoji: '❤️', actor: 'contact' }),
      ])
    );

    // 6. Subir nota de voz OGG/Opus y enviarla -> Meta recibe audio.voice = true
    await db
      .prepare(
        `INSERT INTO media_files (id, tenant_id, category, filename, content_type, size_bytes, storage_backend, data_b64, is_public)
         VALUES ('med_voice_ogg_1', 'ten_lumia_b2c', 'inbox_attachment', 'nota-voz.ogg', 'audio/ogg', 1200, 'd1', 'T2dnUw==', 0)`
      )
      .run();

    const voiceRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/inbox/conversations/${inboundMsg!.conversation_id}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            direction: 'outbound',
            body: '',
            attachment_media_id: 'med_voice_ogg_1',
          }),
        }
      ),
      env
    );
    expect(voiceRes.status).toBe(201);
    expect(metaMediaUploadsCount).toBe(1);
    expect(metaPayloads[2]).toMatchObject({
      type: 'audio',
      audio: {
        id: 'meta_media_voice_1',
        voice: true,
      },
    });
  });

  it('concatena múltiples segmentos Opus (Pausar -> Escuchar -> Seguir grabando) en un único OGG/Opus RFC 7845 válido', async () => {
    // 2 paquetes Opus sintéticos de 20 ms (TOC 0x78 -> 960 muestras a 48 kHz) en segmento 1 y 3 en segmento 2
    const seg1Packets = [
      Uint8Array.from([0x78, 0x01, 0x02, 0x03]),
      Uint8Array.from([0x78, 0x04, 0x05, 0x06]),
    ];
    const seg2Packets = [
      Uint8Array.from([0x78, 0x07, 0x08, 0x09]),
      Uint8Array.from([0x78, 0x0a, 0x0b, 0x0c]),
      Uint8Array.from([0x78, 0x0d, 0x0e, 0x0f]),
    ];

    const seg1Blob = muxOpusPacketsToOgg(seg1Packets);
    const seg2Blob = muxOpusPacketsToOgg(seg2Packets);
    expect(seg1Blob).not.toBeNull();
    expect(seg2Blob).not.toBeNull();

    // Extraer de ambos segmentos OGG y volver a ensamblar en un único archivo continuo
    const ex1 = extractOpusPacketsFromOgg(
      new Uint8Array(await seg1Blob!.arrayBuffer())
    );
    const ex2 = extractOpusPacketsFromOgg(
      new Uint8Array(await seg2Blob!.arrayBuffer())
    );
    expect(ex1.packets.length).toBe(2);
    expect(ex2.packets.length).toBe(3);

    const combinedPackets = [...ex1.packets, ...ex2.packets];
    const combinedBlob = muxOpusPacketsToOgg(combinedPackets, ex1.opusHead);
    expect(combinedBlob).not.toBeNull();
    expect(combinedBlob!.type).toBe('audio/ogg');

    const finalBytes = new Uint8Array(await combinedBlob!.arrayBuffer());
    // Empieza con firma OggS y conserva los 5 paquetes unidos (~0.10 s)
    expect(String.fromCharCode(...finalBytes.slice(0, 4))).toBe('OggS');
    const reParsed = extractOpusPacketsFromOgg(finalBytes);
    expect(reParsed.packets.length).toBe(5);
    expect(computeDurationSecondsFromOpusPackets(reParsed.packets)).toBeCloseTo(
      0.1,
      4
    );
  });
});
