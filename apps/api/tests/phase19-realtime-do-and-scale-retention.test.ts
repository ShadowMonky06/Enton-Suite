import { afterEach, describe, expect, it, vi } from 'vitest';
import { TenantInboxHub } from '../src/durable-objects/tenant-inbox-hub';
import app from '../src/index';
import {
  issueInboxWsTicket,
  verifyInboxWsTicket,
} from '../src/lib/inbox-sync';
import { runDailyMediaRetentionCron } from '../src/lib/media-storage';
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

describe('Fase 19 — Tiempo Real WebSocket (Durable Object Hibernation), Privacidad por Rol y Optimización D1/R2', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    vi.restoreAllMocks();
    if (closeDb) {
      closeDb();
      closeDb = null;
    }
  });

  it('emite y valida tickets efímeros HMAC-SHA256 para WebSocket y rechaza manipulación o expiración', async () => {
    const issued = await issueInboxWsTicket({
      tenantId: 'ten_lumia_b2c',
      userId: 'usr_lumia_owner',
      role: 'CLIENT_OWNER',
      repRestricted: false,
      secret: TEST_JWT_SECRET,
      ttlSeconds: 60,
    });

    const verified = await verifyInboxWsTicket(issued.ticket, TEST_JWT_SECRET);
    expect(verified).toMatchObject({
      tid: 'ten_lumia_b2c',
      uid: 'usr_lumia_owner',
      role: 'CLIENT_OWNER',
      rr: 0,
    });

    // Ticket alterado -> rechazado
    const tampered = `${issued.ticket.slice(0, -2)}ff`;
    expect(await verifyInboxWsTicket(tampered, TEST_JWT_SECRET)).toBeNull();

    // Ticket expirado -> rechazado
    const expired = await issueInboxWsTicket({
      tenantId: 'ten_lumia_b2c',
      userId: 'usr_lumia_owner',
      role: 'CLIENT_OWNER',
      repRestricted: false,
      secret: TEST_JWT_SECRET,
      ttlSeconds: -10,
    });
    expect(await verifyInboxWsTicket(expired.ticket, TEST_JWT_SECRET)).toBeNull();
  });

  it('TenantInboxHub hace broadcast en tiempo real respetando repRestricted (privacidad de cartera)', async () => {
    const ownerSent: string[] = [];
    const repASent: string[] = [];
    const repBSent: string[] = [];

    const makeFakeSocket = (
      attachment: Record<string, unknown>,
      sink: string[]
    ) =>
      ({
        deserializeAttachment: () => attachment,
        send: (msg: string) => sink.push(msg),
        close: vi.fn(),
      }) as unknown as WebSocket;

    const sockets = [
      makeFakeSocket(
        {
          tenantId: 'ten_lumia_b2c',
          userId: 'usr_lumia_owner',
          role: 'CLIENT_OWNER',
          repRestricted: false,
          connectedAt: '2026-12-25T00:00:00Z',
        },
        ownerSent
      ),
      makeFakeSocket(
        {
          tenantId: 'ten_lumia_b2c',
          userId: 'usr_rep_a',
          role: 'CLIENT_MEMBER',
          repRestricted: true,
          connectedAt: '2026-12-25T00:00:00Z',
        },
        repASent
      ),
      makeFakeSocket(
        {
          tenantId: 'ten_lumia_b2c',
          userId: 'usr_rep_b',
          role: 'CLIENT_MEMBER',
          repRestricted: true,
          connectedAt: '2026-12-25T00:00:00Z',
        },
        repBSent
      ),
    ];

    const fakeState = {
      setWebSocketAutoResponse: vi.fn(),
      getWebSockets: () => sockets,
    } as unknown as DurableObjectState;

    const hub = new TenantInboxHub(fakeState, {} as never);
    const result = await hub.broadcastEvent({
      type: 'message_inbound',
      conversation_id: 'cnv_lumia_1',
      assigned_to_user_id: 'usr_rep_a',
      preview: 'Hola, quiero 3x100',
      channel: 'WHATSAPP',
      ts: '2026-12-25T21:00:00Z',
    });

    expect(result.active_connections).toBe(3);
    expect(result.delivered).toBe(2);
    expect(ownerSent.length).toBe(1);
    expect(repASent.length).toBe(1);
    // Asesor B (restringido) NO debe recibir notificación ni preview de un chat que no es suyo
    expect(repBSent.length).toBe(0);
  });

  it('POST /inbox/realtime-ticket detecta disponibilidad de DO y /inbox/ws valida Upgrade y ticket', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const token = await loginAs(db, 'daniela@lumiaskincare.com');

    // Sin binding INBOX_HUB -> devuelve ws_enabled=false limpiamente (fallback automático)
    const ticketNoDo = await app.fetch(
      new Request('http://localhost/api/v1/inbox/realtime-ticket', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }),
      { DB: db, JWT_SECRET: TEST_JWT_SECRET }
    );
    expect(ticketNoDo.status).toBe(200);
    expect(await ticketNoDo.json()).toEqual({
      ws_enabled: false,
      ticket: null,
      expires_in: 0,
    });

    // Con binding INBOX_HUB -> emite ticket válido y el upgrade rechaza peticiones sin Upgrade o con ticket inválido
    const fakeStub = {
      broadcastEvent: vi.fn(async () => ({ delivered: 1, active_connections: 1 })),
      fetch: vi.fn(async () => new Response('ok', { status: 200 })),
    };
    const fakeNamespace = {
      getByName: vi.fn(() => fakeStub),
    };
    const envWithDo = {
      DB: db,
      JWT_SECRET: TEST_JWT_SECRET,
      INBOX_HUB: fakeNamespace as never,
    };

    const ticketWithDo = await app.fetch(
      new Request('http://localhost/api/v1/inbox/realtime-ticket', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }),
      envWithDo
    );
    expect(ticketWithDo.status).toBe(200);
    const issued = (await ticketWithDo.json()) as {
      ws_enabled: boolean;
      ticket: string;
    };
    expect(issued.ws_enabled).toBe(true);
    expect(issued.ticket).toBeTruthy();

    // Sin Upgrade -> 426
    const noUpgrade = await app.fetch(
      new Request(
        `http://localhost/api/v1/inbox/ws?ticket=${encodeURIComponent(issued.ticket)}`
      ),
      envWithDo
    );
    expect(noUpgrade.status).toBe(426);

    // Con Upgrade pero ticket inválido -> 401
    const badTicket = await app.fetch(
      new Request('http://localhost/api/v1/inbox/ws?ticket=fake.ticket', {
        headers: { Upgrade: 'websocket' },
      }),
      envWithDo
    );
    expect(badTicket.status).toBe(401);

    // Con Upgrade y ticket válido -> enruta al DO del tenant
    const okUpgrade = await app.fetch(
      new Request(
        `http://localhost/api/v1/inbox/ws?ticket=${encodeURIComponent(issued.ticket)}`,
        { headers: { Upgrade: 'websocket' } }
      ),
      envWithDo
    );
    expect(okUpgrade.status).toBe(200);
    expect(fakeNamespace.getByName).toHaveBeenCalledWith('ten_lumia_b2c');
  });

  it('cron diario de retención purga solo inbox_attachment vencidos en R2/D1 sin tocar vouchers ni logos', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const tokenOwner = await loginAs(db, 'daniela@lumiaskincare.com');
    const tokenRep = await loginAs(db, 'sofia@lumiaskincare.com');

    // Asesor (CLIENT_MEMBER) no puede cambiar retención
    const repPatch = await app.fetch(
      new Request('http://localhost/api/v1/media/retention', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${tokenRep}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ media_retention_days: 90 }),
      }),
      { DB: db, JWT_SECRET: TEST_JWT_SECRET }
    );
    expect(repPatch.status).toBe(403);

    // Propietario configura retención de 90 días
    const ownerPatch = await app.fetch(
      new Request('http://localhost/api/v1/media/retention', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${tokenOwner}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ media_retention_days: 90 }),
      }),
      { DB: db, JWT_SECRET: TEST_JWT_SECRET }
    );
    expect(ownerPatch.status).toBe(200);

    // Sembrar 3 archivos: 1 adjunto viejo (200d), 1 adjunto reciente (5d) y 1 voucher fiscal viejo (400d)
    await db.batch([
      db.prepare(
        `INSERT INTO media_files (id, tenant_id, category, filename, content_type, size_bytes, storage_backend, r2_key, is_public, created_at)
         VALUES ('med_old_chat', 'ten_lumia_b2c', 'inbox_attachment', 'sticker.webp', 'image/webp', 50000, 'r2', 'ten_lumia_b2c/inbox_attachment/med_old_chat.webp', 0, datetime('now', '-200 days'))`
      ),
      db.prepare(
        `INSERT INTO media_files (id, tenant_id, category, filename, content_type, size_bytes, storage_backend, r2_key, is_public, created_at)
         VALUES ('med_new_chat', 'ten_lumia_b2c', 'inbox_attachment', 'foto.jpg', 'image/jpeg', 80000, 'r2', 'ten_lumia_b2c/inbox_attachment/med_new_chat.jpg', 0, datetime('now', '-5 days'))`
      ),
      db.prepare(
        `INSERT INTO media_files (id, tenant_id, category, filename, content_type, size_bytes, storage_backend, r2_key, is_public, created_at)
         VALUES ('med_old_voucher', 'ten_lumia_b2c', 'voucher', 'yape.jpg', 'image/jpeg', 120000, 'r2', 'ten_lumia_b2c/voucher/med_old_voucher.jpg', 0, datetime('now', '-400 days'))`
      ),
    ]);

    const deletedR2Keys: string[] = [];
    const fakeR2 = {
      delete: vi.fn(async (keys: string | string[]) => {
        if (Array.isArray(keys)) deletedR2Keys.push(...keys);
        else deletedR2Keys.push(keys);
      }),
    } as unknown as R2Bucket;

    const cronRes = await runDailyMediaRetentionCron({ DB: db, MEDIA: fakeR2 });
    expect(cronRes.files_purged).toBe(1);
    expect(cronRes.bytes_freed).toBe(50000);
    expect(deletedR2Keys).toEqual([
      'ten_lumia_b2c/inbox_attachment/med_old_chat.webp',
    ]);

    // Verificar que el voucher fiscal de 400 días y el adjunto reciente siguen intactos
    const statsRes = await app.fetch(
      new Request('http://localhost/api/v1/media/storage-stats', {
        headers: { Authorization: `Bearer ${tokenOwner}` },
      }),
      { DB: db, JWT_SECRET: TEST_JWT_SECRET, MEDIA: fakeR2 }
    );
    expect(statsRes.status).toBe(200);
    const stats = (await statsRes.json()) as {
      media_retention_days: number;
      total_files: number;
      total_bytes: number;
    };
    expect(stats.media_retention_days).toBe(90);
    expect(stats.total_files).toBe(2);
    expect(stats.total_bytes).toBe(200000);
  });
});
