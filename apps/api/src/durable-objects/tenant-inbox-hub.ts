import { DurableObject } from 'cloudflare:workers';
import type { InboxRealtimeEvent } from '../lib/inbox-sync';
import type { ApiBindings, UserRole } from '../types/env';

export interface HubSocketAttachment {
  tenantId: string;
  userId: string;
  role: UserRole;
  repRestricted: boolean;
  connectedAt: string;
}

/**
 * Durable Object por empresa (`env.INBOX_HUB.getByName(tenantId)`) para
 * sincronización en tiempo real (<100 ms) de la Bandeja Omnicanal usando
 * Cloudflare WebSocket Hibernation API:
 * - Auto-respuesta edge `ping -> pong` sin despertar el DO ($0 de duración ociosa).
 * - Adjuntos serializados por socket que sobreviven a la hibernación.
 * - Aislamiento estricto por rol: asesores con `repRestricted=true` solo reciben
 *   eventos de sus propias conversaciones asignadas.
 */
export class TenantInboxHub extends DurableObject<ApiBindings> {
  constructor(ctx: DurableObjectState, env: ApiBindings) {
    super(ctx, env);
    if (typeof WebSocketRequestResponsePair !== 'undefined') {
      this.ctx.setWebSocketAutoResponse(
        new WebSocketRequestResponsePair('ping', 'pong')
      );
    }
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected Upgrade: websocket', { status: 426 });
    }

    const tenantId = request.headers.get('X-Hub-Tenant-Id')?.trim() || '';
    const userId = request.headers.get('X-Hub-User-Id')?.trim() || '';
    const role = (request.headers.get('X-Hub-Role')?.trim() ||
      'CLIENT_MEMBER') as UserRole;
    const repRestricted =
      request.headers.get('X-Hub-Rep-Restricted') === '1';

    if (!tenantId || !userId) {
      return new Response('Missing authenticated hub identity', {
        status: 400,
      });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    const tags = [
      `user:${userId}`,
      repRestricted ? 'scope:rep_restricted' : 'scope:full',
    ];
    this.ctx.acceptWebSocket(server, tags);

    const attachment: HubSocketAttachment = {
      tenantId,
      userId,
      role,
      repRestricted,
      connectedAt: new Date().toISOString(),
    };
    server.serializeAttachment(attachment);

    try {
      server.send(
        JSON.stringify({
          type: 'connected',
          ts: attachment.connectedAt,
        })
      );
    } catch {
      // Best-effort initial ack
    }

    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }

  /**
   * Método RPC invocado desde webhooks o rutas de Bandeja para empujar eventos
   * al instante a todos los asesores autorizados conectados a este tenant.
   */
  async broadcastEvent(
    event: InboxRealtimeEvent
  ): Promise<{ delivered: number; active_connections: number }> {
    const sockets = this.ctx.getWebSockets();
    if (sockets.length === 0) {
      return { delivered: 0, active_connections: 0 };
    }

    const payload = JSON.stringify(event);
    let delivered = 0;

    for (const ws of sockets) {
      let att: HubSocketAttachment | null = null;
      try {
        att = (ws.deserializeAttachment() as HubSocketAttachment | null) ?? null;
      } catch {
        att = null;
      }

      // Privacidad estricta: un asesor con cartera restringida jamás recibe eventos
      // de conversaciones que no le pertenezcan.
      if (att?.repRestricted) {
        if (
          !event.assigned_to_user_id ||
          event.assigned_to_user_id !== att.userId
        ) {
          continue;
        }
      }

      try {
        ws.send(payload);
        delivered++;
      } catch {
        try {
          ws.close(1011, 'send_failed');
        } catch {
          // ignore close errors on broken sockets
        }
      }
    }

    return { delivered, active_connections: sockets.length };
  }

  async getActiveCount(): Promise<number> {
    return this.ctx.getWebSockets().length;
  }

  async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer
  ): Promise<void> {
    if (typeof message === 'string' && message === 'ping') {
      try {
        ws.send('pong');
      } catch {
        // ignore
      }
    }
  }

  async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string
  ): Promise<void> {
    try {
      ws.close(code || 1000, reason || 'closed');
    } catch {
      // ignore already-closed sockets
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'ws_error');
    } catch {
      // ignore
    }
  }
}
