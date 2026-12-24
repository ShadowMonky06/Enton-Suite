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

describe('Fase 8: Escalabilidad de Bandeja Alto Volumen (/inbox/pulse O(1), Delta incremental y Paginación)', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    closeDb?.();
    closeDb = null;
  });

  it('retorna changed:false en O(1) cuando no hay eventos nuevos y detecta mensajes entrantes + acuses de lectura vía delta', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const token = await loginAs(db, 'daniela@lumiaskincare.com');

    // 1. Pulso inicial -> devuelve versión actual y unread_total
    const p1Res = await app.fetch(
      new Request('http://localhost/api/v1/inbox/pulse?conv_id=cnv_lumia_1', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    expect(p1Res.status).toBe(200);
    const p1 = (await p1Res.json()) as {
      changed: boolean;
      version: number;
      conv_updated_at: string;
    };
    expect(p1.changed).toBe(true);
    expect(p1.version).toBeGreaterThanOrEqual(1);

    // 2. Pulso inmediato con la misma versión -> fast-path O(1) changed:false
    const p2Res = await app.fetch(
      new Request(
        `http://localhost/api/v1/inbox/pulse?since_version=${p1.version}&conv_id=cnv_lumia_1&since_conv_updated=${encodeURIComponent(p1.conv_updated_at)}`,
        { headers: { Authorization: `Bearer ${token}` } }
      ),
      env
    );
    expect(p2Res.status).toBe(200);
    const p2 = (await p2Res.json()) as { changed: boolean; version: number };
    expect(p2.changed).toBe(false);
    expect(p2.version).toBe(p1.version);

    // 3. Llega mensaje entrante por webhook de Meta -> incrementa inbox_version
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
                    contacts: [{ profile: { name: 'Gabriela Soto' }, wa_id: '51987412890' }],
                    messages: [
                      {
                        id: 'wamid.pulse.test.1',
                        from: '51987412890',
                        type: 'text',
                        text: { body: 'Confirmo pedido para hoy en la tarde!' },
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

    // 4. Siguiente pulso detecta el cambio inmediatamente (changed:true, conv_changed:true)
    const p3Res = await app.fetch(
      new Request(
        `http://localhost/api/v1/inbox/pulse?since_version=${p1.version}&conv_id=cnv_lumia_1&since_conv_updated=${encodeURIComponent(p1.conv_updated_at)}`,
        { headers: { Authorization: `Bearer ${token}` } }
      ),
      env
    );
    expect(p3Res.status).toBe(200);
    const p3 = (await p3Res.json()) as {
      changed: boolean;
      version: number;
      conv_changed: boolean;
    };
    expect(p3.changed).toBe(true);
    expect(p3.version).toBeGreaterThan(p1.version);
    expect(p3.conv_changed).toBe(true);

    // 5. Delta devuelve solo el nuevo mensaje y limpia unread_count
    const deltaRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/inbox/conversations/cnv_lumia_1/delta?after_created_at=2020-01-01%2000:00:00`,
        { headers: { Authorization: `Bearer ${token}` } }
      ),
      env
    );
    expect(deltaRes.status).toBe(200);
    const delta = (await deltaRes.json()) as {
      conversation: { unread_count: number };
      new_messages: Array<{ body: string }>;
      status_updates: unknown[];
    };
    expect(delta.conversation.unread_count).toBe(0);
    expect(
      delta.new_messages.some((m) =>
        m.body.includes('Confirmo pedido para hoy en la tarde!')
      )
    ).toBe(true);
  });

  it('pagina la lista de conversaciones con LIMIT+1 sin escaneo COUNT(*) completo', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const token = await loginAs(db, 'daniela@lumiaskincare.com');

    // Inyectar 12 conversaciones nuevas simulando ráfaga de campaña
    for (let i = 0; i < 12; i++) {
      await app.fetch(
        new Request('http://localhost/api/v1/webhooks/whatsapp/lumia-skincare', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            entry: [
              {
                changes: [
                  {
                    value: {
                      contacts: [
                        { profile: { name: `Lead Campaña ${i}` }, wa_id: `519600001${String(i).padStart(2, '0')}` },
                      ],
                      messages: [
                        {
                          id: `wamid.burst.${i}`,
                          from: `519600001${String(i).padStart(2, '0')}`,
                          type: 'text',
                          text: { body: `Info promo ${i}` },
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
    }

    const page1Res = await app.fetch(
      new Request(
        'http://localhost/api/v1/inbox/conversations?status=open&limit=10&offset=0',
        { headers: { Authorization: `Bearer ${token}` } }
      ),
      env
    );
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as {
      conversations: unknown[];
      has_more: boolean;
      next_offset: number | null;
      inbox_version: number;
    };
    expect(page1.conversations.length).toBe(10);
    expect(page1.has_more).toBe(true);
    expect(page1.next_offset).toBe(10);
    expect(page1.inbox_version).toBeGreaterThan(1);

    const page2Res = await app.fetch(
      new Request(
        'http://localhost/api/v1/inbox/conversations?status=open&limit=10&offset=10',
        { headers: { Authorization: `Bearer ${token}` } }
      ),
      env
    );
    expect(page2Res.status).toBe(200);
    const page2 = (await page2Res.json()) as {
      conversations: unknown[];
      has_more: boolean;
    };
    expect(page2.conversations.length).toBeGreaterThanOrEqual(2);
    expect(page2.has_more).toBe(false);
  });
});
