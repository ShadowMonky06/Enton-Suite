import type { Context } from 'hono';
import { signHmacSha256Hex, timingSafeEqualStrings } from './ids';
import type { ApiBindings, AppEnv, UserRole } from '../types/env';

export type InboxRealtimeEventType =
  | 'message_inbound'
  | 'message_outbound'
  | 'status_update'
  | 'conversation_updated'
  | 'conversation_read';

export interface InboxRealtimeEvent {
  type: InboxRealtimeEventType;
  conversation_id: string;
  assigned_to_user_id?: string | null;
  preview?: string | null;
  contact_name?: string | null;
  channel?: string | null;
  ts: string;
}

export interface InboxWsTicketClaims {
  tid: string;
  uid: string;
  role: UserRole;
  rr: 0 | 1;
  exp: number;
}

const WS_TICKET_TTL_SECONDS = 60;

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): string | null {
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const bin = atob(padded + '='.repeat(padLen));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Helper compartido para sincronización O(1) de la Bandeja de Alto Volumen
 * (300+ chats/día en campañas): cada mutación de conversación, mensaje o acuse
 * de lectura incrementa atómicamente `tenant_settings.inbox_version`, permitiendo
 * que `/api/v1/inbox/pulse` (fallback) detecte cambios leyendo 1 sola fila D1.
 */
export function buildBumpInboxVersionStmt(
  db: D1Database,
  tenantId: string
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE tenant_settings
       SET inbox_version = inbox_version + 1,
           inbox_last_event_at = datetime('now')
       WHERE tenant_id = ?`
    )
    .bind(tenantId);
}

/**
 * Emite un ticket efímero (60 s) firmado con HMAC-SHA256 para autenticar
 * la conexión WebSocket de la Bandeja sin exponer jamás el JWT en la URL.
 */
export async function issueInboxWsTicket(params: {
  tenantId: string;
  userId: string;
  role: UserRole;
  repRestricted: boolean;
  secret: string;
  ttlSeconds?: number;
}): Promise<{ ticket: string; expiresIn: number }> {
  const ttl = params.ttlSeconds ?? WS_TICKET_TTL_SECONDS;
  const claims: InboxWsTicketClaims = {
    tid: params.tenantId,
    uid: params.userId,
    role: params.role,
    rr: params.repRestricted ? 1 : 0,
    exp: Math.floor(Date.now() / 1000) + ttl,
  };
  const encoded = toBase64Url(JSON.stringify(claims));
  const sig = await signHmacSha256Hex(`inbox_ws:${encoded}`, params.secret);
  return {
    ticket: `${encoded}.${sig}`,
    expiresIn: ttl,
  };
}

/**
 * Verifica el ticket WebSocket en tiempo constante y valida su expiración.
 */
export async function verifyInboxWsTicket(
  ticket: string | null | undefined,
  secret: string | null | undefined
): Promise<InboxWsTicketClaims | null> {
  if (!ticket || !secret?.trim()) return null;
  const dotIdx = ticket.indexOf('.');
  if (dotIdx <= 0 || dotIdx === ticket.length - 1) return null;

  const encoded = ticket.slice(0, dotIdx);
  const sig = ticket.slice(dotIdx + 1);
  const expected = await signHmacSha256Hex(`inbox_ws:${encoded}`, secret.trim());
  const valid = await timingSafeEqualStrings(sig, expected);
  if (!valid) return null;

  const decoded = fromBase64Url(encoded);
  if (!decoded) return null;

  try {
    const parsed = JSON.parse(decoded) as Partial<InboxWsTicketClaims>;
    if (
      !parsed.tid ||
      !parsed.uid ||
      !parsed.role ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return {
      tid: String(parsed.tid),
      uid: String(parsed.uid),
      role: parsed.role,
      rr: parsed.rr === 1 ? 1 : 0,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export interface WaitUntilCtx {
  waitUntil(promise: Promise<unknown>): void;
}

/**
 * Obtiene `c.executionCtx` de forma segura (en pruebas unitarias sin ExecutionContext
 * de Workers, el getter de Hono lanza excepción).
 */
export function getSafeExecutionCtx(c: {
  executionCtx: WaitUntilCtx;
}): WaitUntilCtx | undefined {
  try {
    return c.executionCtx;
  } catch {
    return undefined;
  }
}

/**
 * Empuja un evento de Bandeja en tiempo real (<100 ms) al Durable Object del tenant
 * de forma no bloqueante (`ctx.waitUntil`), degradando a no-op seguro en tests/local sin DO.
 */
export function publishInboxRealtimeEvent(
  env: ApiBindings,
  executionCtx: WaitUntilCtx | undefined,
  tenantId: string,
  event: Omit<InboxRealtimeEvent, 'ts'> & { ts?: string }
): void {
  const hub = env.INBOX_HUB;
  if (!hub || !tenantId) return;

  const payload: InboxRealtimeEvent = {
    ...event,
    ts: event.ts ?? new Date().toISOString(),
  };

  const work = (async () => {
    try {
      const stub = hub.getByName(tenantId);
      await stub.broadcastEvent(payload);
    } catch {
      // Best-effort: nunca afectar webhooks ni respuestas HTTP por un fallo de push WS
    }
  })();

  try {
    executionCtx?.waitUntil(work);
  } catch {
    void work;
  }
}

/**
 * Handler del upgrade WebSocket `GET /api/v1/inbox/ws?ticket=...`.
 * Autentica el ticket firmado y delega el upgrade al Durable Object `TenantInboxHub` del tenant.
 */
export async function handleInboxWebSocketUpgrade(
  c: Context<AppEnv>
): Promise<Response> {
  if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
    return c.json(
      { error: 'Se requiere cabecera Upgrade: websocket.' },
      426
    );
  }

  if (!c.env.INBOX_HUB) {
    return c.json(
      { error: 'Tiempo real por WebSocket no configurado en este entorno.' },
      503
    );
  }

  const ticket = c.req.query('ticket')?.trim();
  const claims = await verifyInboxWsTicket(ticket, c.env.JWT_SECRET);
  if (!claims) {
    return c.json({ error: 'Ticket WebSocket inválido o expirado.' }, 401);
  }

  const stub = c.env.INBOX_HUB.getByName(claims.tid);
  const headers = new Headers(c.req.raw.headers);
  headers.set('X-Hub-Tenant-Id', claims.tid);
  headers.set('X-Hub-User-Id', claims.uid);
  headers.set('X-Hub-Role', claims.role);
  headers.set('X-Hub-Rep-Restricted', claims.rr === 1 ? '1' : '0');

  const upgradeReq = new Request(c.req.url, {
    method: 'GET',
    headers,
  });
  return stub.fetch(upgradeReq);
}
