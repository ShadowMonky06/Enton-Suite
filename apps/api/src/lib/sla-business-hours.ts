/**
 * Motor de SLA de Atención, Horario Laboral, Auto-Respuesta Fuera de Horario
 * y Reasignación Inteligente por SLA vencido (100% compatible con Cloudflare Workers Free).
 */

import {
  dispatchOutboundMessage,
  TenantChannelRow,
} from './channel-dispatcher';
import { resolveSecretKeyMaterial } from './crypto';
import { createId } from './ids';
import {
  buildBumpInboxVersionStmt,
  publishInboxRealtimeEvent,
} from './inbox-sync';
import { apiLogger } from './logger';
import { dispatchTenantNotification } from './notifications-engine';
import { AppEnv } from '../types/env';

export interface BusinessHoursConfig {
  /** Días de la semana activos: 0 = Dom, 1 = Lun, ..., 6 = Sáb */
  days: number[];
  /** Hora de apertura local HH:mm */
  start: string;
  /** Hora de cierre local HH:mm */
  end: string;
}

export interface TenantSlaConfig {
  sla_enabled: boolean;
  sla_warning_minutes: number;
  sla_breach_minutes: number;
  sla_auto_reassign_enabled: boolean;
  sla_auto_reassign_minutes: number;
  business_hours_enabled: boolean;
  business_hours: BusinessHoursConfig;
  off_hours_auto_reply_enabled: boolean;
  off_hours_auto_reply_text: string;
}

export interface BusinessHoursLiveStatus {
  enabled: boolean;
  is_open: boolean;
  timezone: string;
  local_time: string;
  local_day: number;
}

export type ConversationSlaState = 'none' | 'ok' | 'warning' | 'breach';

export const DEFAULT_BUSINESS_HOURS: BusinessHoursConfig = {
  days: [1, 2, 3, 4, 5, 6],
  start: '09:00',
  end: '20:00',
};

export const DEFAULT_OFF_HOURS_REPLY =
  '¡Hola! Gracias por escribirnos. En este momento estamos fuera de nuestro horario de atención, pero ya registramos tu mensaje y un asesor te responderá apenas abramos.';

export const OFF_HOURS_COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6 horas anti-spam

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function parseBusinessHoursJson(
  raw: string | null | undefined
): BusinessHoursConfig {
  if (!raw) return { ...DEFAULT_BUSINESS_HOURS };
  try {
    const parsed = JSON.parse(raw) as Partial<BusinessHoursConfig>;
    const days = Array.isArray(parsed.days)
      ? Array.from(
          new Set(
            parsed.days
              .map((d) => Number(d))
              .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
          )
        ).sort((a, b) => a - b)
      : [...DEFAULT_BUSINESS_HOURS.days];
    const start =
      typeof parsed.start === 'string' && TIME_RE.test(parsed.start.trim())
        ? parsed.start.trim()
        : DEFAULT_BUSINESS_HOURS.start;
    const end =
      typeof parsed.end === 'string' && TIME_RE.test(parsed.end.trim())
        ? parsed.end.trim()
        : DEFAULT_BUSINESS_HOURS.end;
    return {
      days,
      start,
      end,
    };
  } catch {
    return { ...DEFAULT_BUSINESS_HOURS };
  }
}

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((n) => Number(n));
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/**
 * Evalúa si `now` cae dentro del horario laboral configurado en la zona horaria del tenant.
 */
export function evaluateBusinessHoursStatus(
  now: Date,
  timezone: string,
  enabled: boolean,
  config: BusinessHoursConfig
): BusinessHoursLiveStatus {
  const safeTz = timezone?.trim() || 'America/Lima';
  let weekdayStr = 'Mon';
  let hourStr = '12';
  let minStr = '00';

  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: safeTz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = fmt.formatToParts(now);
    for (const p of parts) {
      if (p.type === 'weekday') weekdayStr = p.value;
      if (p.type === 'hour') hourStr = p.value;
      if (p.type === 'minute') minStr = p.value;
    }
  } catch {
    // Fallback UTC si la zona horaria guardada fuera inválida
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    weekdayStr = dayNames[now.getUTCDay()] ?? 'Mon';
    hourStr = String(now.getUTCHours()).padStart(2, '0');
    minStr = String(now.getUTCMinutes()).padStart(2, '0');
  }

  const normalizedHour = hourStr === '24' ? '00' : hourStr.padStart(2, '0');
  const normalizedMin = minStr.padStart(2, '0');
  const localTime = `${normalizedHour}:${normalizedMin}`;
  const localDay = WEEKDAY_MAP[weekdayStr] ?? 1;

  if (!enabled) {
    return {
      enabled: false,
      is_open: true,
      timezone: safeTz,
      local_time: localTime,
      local_day: localDay,
    };
  }

  const dayActive = config.days.includes(localDay);
  if (!dayActive) {
    return {
      enabled: true,
      is_open: false,
      timezone: safeTz,
      local_time: localTime,
      local_day: localDay,
    };
  }

  const nowMins = hhmmToMinutes(localTime);
  const startMins = hhmmToMinutes(config.start);
  const endMins = hhmmToMinutes(config.end);

  const isOpen =
    startMins <= endMins
      ? nowMins >= startMins && nowMins < endMins
      : nowMins >= startMins || nowMins < endMins;

  return {
    enabled: true,
    is_open: isOpen,
    timezone: safeTz,
    local_time: localTime,
    local_day: localDay,
  };
}

export function parseSqlTimestampMs(ts: string | null | undefined): number | null {
  if (!ts) return null;
  const trimmed = ts.trim();
  if (!trimmed) return null;
  const normalized = trimmed.includes('T')
    ? trimmed.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(trimmed)
      ? trimmed
      : `${trimmed}Z`
    : `${trimmed.replace(' ', 'T')}Z`;
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? null : ms;
}

export function computeConversationSlaState(
  waitingSince: string | null | undefined,
  status: string,
  config: Pick<
    TenantSlaConfig,
    'sla_enabled' | 'sla_warning_minutes' | 'sla_breach_minutes'
  >,
  nowMs = Date.now()
): { waiting_minutes: number | null; sla_state: ConversationSlaState } {
  if (status === 'resolved' || !waitingSince) {
    return { waiting_minutes: null, sla_state: 'none' };
  }
  const waitMs = parseSqlTimestampMs(waitingSince);
  if (waitMs === null) {
    return { waiting_minutes: null, sla_state: 'none' };
  }
  const diffMin = Math.max(0, Math.floor((nowMs - waitMs) / 60_000));
  if (!config.sla_enabled) {
    return { waiting_minutes: diffMin, sla_state: 'ok' };
  }
  if (diffMin >= config.sla_breach_minutes) {
    return { waiting_minutes: diffMin, sla_state: 'breach' };
  }
  if (diffMin >= config.sla_warning_minutes) {
    return { waiting_minutes: diffMin, sla_state: 'warning' };
  }
  return { waiting_minutes: diffMin, sla_state: 'ok' };
}

export async function loadTenantSlaConfig(
  db: D1Database,
  tenantId: string,
  now = new Date()
): Promise<{
  timezone: string;
  config: TenantSlaConfig;
  business_status: BusinessHoursLiveStatus;
}> {
  const row = await db
    .prepare(
      `SELECT t.timezone,
              ts.sla_enabled,
              ts.sla_warning_minutes,
              ts.sla_breach_minutes,
              ts.sla_auto_reassign_enabled,
              ts.sla_auto_reassign_minutes,
              ts.business_hours_enabled,
              ts.business_hours_json,
              ts.off_hours_auto_reply_enabled,
              ts.off_hours_auto_reply_text
       FROM tenants t
       LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
       WHERE t.id = ?`
    )
    .bind(tenantId)
    .first<{
      timezone: string | null;
      sla_enabled: number | null;
      sla_warning_minutes: number | null;
      sla_breach_minutes: number | null;
      sla_auto_reassign_enabled: number | null;
      sla_auto_reassign_minutes: number | null;
      business_hours_enabled: number | null;
      business_hours_json: string | null;
      off_hours_auto_reply_enabled: number | null;
      off_hours_auto_reply_text: string | null;
    }>();

  const timezone = row?.timezone?.trim() || 'America/Lima';
  const businessHours = parseBusinessHoursJson(row?.business_hours_json);
  const config: TenantSlaConfig = {
    sla_enabled: Number(row?.sla_enabled ?? 1) === 1,
    sla_warning_minutes: Math.max(1, Number(row?.sla_warning_minutes ?? 5)),
    sla_breach_minutes: Math.max(2, Number(row?.sla_breach_minutes ?? 15)),
    sla_auto_reassign_enabled:
      Number(row?.sla_auto_reassign_enabled ?? 0) === 1,
    sla_auto_reassign_minutes: Math.max(
      2,
      Number(row?.sla_auto_reassign_minutes ?? 20)
    ),
    business_hours_enabled: Number(row?.business_hours_enabled ?? 0) === 1,
    business_hours: businessHours,
    off_hours_auto_reply_enabled:
      Number(row?.off_hours_auto_reply_enabled ?? 0) === 1,
    off_hours_auto_reply_text:
      row?.off_hours_auto_reply_text?.trim() || DEFAULT_OFF_HOURS_REPLY,
  };

  if (config.sla_breach_minutes <= config.sla_warning_minutes) {
    config.sla_breach_minutes = config.sla_warning_minutes + 1;
  }

  const business_status = evaluateBusinessHoursStatus(
    now,
    timezone,
    config.business_hours_enabled,
    config.business_hours
  );

  return { timezone, config, business_status };
}

/**
 * Envía una auto-respuesta fuera de horario (con enfriamiento anti-spam de 6 h por chat).
 * NO limpia `waiting_since` para que el equipo igual vea el chat pendiente al abrir.
 */
export async function maybeSendOffHoursAutoReply(params: {
  env: AppEnv['Bindings'];
  ctx?: { waitUntil: (promise: Promise<unknown>) => void };
  tenantId: string;
  conversationId: string;
  channel: 'WHATSAPP' | 'EMAIL' | 'INSTAGRAM' | 'WEBCHAT';
  recipientPhone?: string | null;
  recipientEmail?: string | null;
  externalThreadId?: string | null;
  subject?: string | null;
  now?: Date;
}): Promise<{ sent: boolean; messageId?: string; reason?: string }> {
  const now = params.now ?? new Date();
  const { config, business_status } = await loadTenantSlaConfig(
    params.env.DB,
    params.tenantId,
    now
  );

  if (
    !config.business_hours_enabled ||
    !config.off_hours_auto_reply_enabled ||
    business_status.is_open
  ) {
    return { sent: false, reason: 'within_hours_or_disabled' };
  }

  const convRow = await params.env.DB.prepare(
    `SELECT id, assigned_to_user_id, off_hours_replied_at
     FROM conversations
     WHERE id = ? AND tenant_id = ?`
  )
    .bind(params.conversationId, params.tenantId)
    .first<{
      id: string;
      assigned_to_user_id: string | null;
      off_hours_replied_at: string | null;
    }>();

  if (!convRow) return { sent: false, reason: 'conversation_not_found' };

  const lastRepliedMs = parseSqlTimestampMs(convRow.off_hours_replied_at);
  if (
    lastRepliedMs !== null &&
    now.getTime() - lastRepliedMs < OFF_HOURS_COOLDOWN_MS
  ) {
    return { sent: false, reason: 'cooldown_active' };
  }

  const channelRow = await params.env.DB.prepare(
    `SELECT * FROM tenant_channels WHERE tenant_id = ? AND channel = ?`
  )
    .bind(params.tenantId, params.channel)
    .first<TenantChannelRow>();

  const msgId = createId('msg');
  const replyText = config.off_hours_auto_reply_text;

  const dispatchRes = await dispatchOutboundMessage({
    channelConfig: channelRow,
    secretKeyMaterial: resolveSecretKeyMaterial(params.env),
    recipientPhone: params.recipientPhone ?? params.externalThreadId ?? null,
    recipientEmail: params.recipientEmail ?? null,
    externalThreadId: params.externalThreadId ?? null,
    subject: params.subject ?? null,
    body: replyText,
    conversationId: params.conversationId,
    messageId: msgId,
  });

  await params.env.DB.batch([
    params.env.DB.prepare(
      `INSERT INTO messages (
         id, tenant_id, conversation_id, direction, sender_type, sender_user_id,
         body, subject, delivery_status, external_message_id, error_message, metadata_json
       ) VALUES (?, ?, ?, 'outbound', 'system', NULL, ?, ?, ?, ?, ?, ?)`
    ).bind(
      msgId,
      params.tenantId,
      params.conversationId,
      replyText,
      params.subject ?? null,
      dispatchRes.deliveryStatus,
      dispatchRes.externalMessageId,
      dispatchRes.errorMessage,
      JSON.stringify({
        auto_reply: true,
        reason: 'off_hours',
        mode: dispatchRes.mode,
      })
    ),
    params.env.DB.prepare(
      `UPDATE conversations
       SET off_hours_replied_at = datetime('now'),
           last_message_preview = ?,
           last_message_at = datetime('now'),
           updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    ).bind(replyText.slice(0, 140), params.conversationId, params.tenantId),
    buildBumpInboxVersionStmt(params.env.DB, params.tenantId),
  ]);

  publishInboxRealtimeEvent(params.env, params.ctx, params.tenantId, {
    type: 'message_outbound',
    conversation_id: params.conversationId,
    assigned_to_user_id: convRow.assigned_to_user_id,
    preview: replyText.slice(0, 140),
    channel: params.channel,
  });

  apiLogger.info('INBOX', 'OFF_HOURS_AUTO_REPLY_SENT', {
    tenant_id: params.tenantId,
    conversation_id: params.conversationId,
    channel: params.channel,
    mode: dispatchRes.mode,
  });

  return { sent: true, messageId: msgId };
}

/**
 * Reasigna automáticamente chats abiertos cuyo SLA excedió `sla_auto_reassign_minutes`
 * hacia el siguiente asesor comercial activo del equipo (máx. 15 por barrido para proteger cuota D1).
 */
export async function runTenantSlaAutoReassign(params: {
  env: AppEnv['Bindings'];
  ctx?: { waitUntil: (promise: Promise<unknown>) => void };
  tenantId: string;
  now?: Date;
}): Promise<{
  reassigned_count: number;
  reassigned_ids: string[];
  skipped_reason?: string;
}> {
  const now = params.now ?? new Date();
  const { config, business_status } = await loadTenantSlaConfig(
    params.env.DB,
    params.tenantId,
    now
  );

  if (!config.sla_enabled || !config.sla_auto_reassign_enabled) {
    return {
      reassigned_count: 0,
      reassigned_ids: [],
      skipped_reason: 'disabled',
    };
  }
  if (config.business_hours_enabled && !business_status.is_open) {
    return {
      reassigned_count: 0,
      reassigned_ids: [],
      skipped_reason: 'outside_business_hours',
    };
  }

  const { results: activeUsers } = await params.env.DB.prepare(
    `SELECT id, name
     FROM users
     WHERE tenant_id = ? AND active = 1 AND role IN ('CLIENT_OWNER', 'CLIENT_MEMBER')
     ORDER BY created_at ASC, id ASC`
  )
    .bind(params.tenantId)
    .all<{ id: string; name: string }>();

  if (activeUsers.length < 2) {
    return {
      reassigned_count: 0,
      reassigned_ids: [],
      skipped_reason: 'not_enough_agents',
    };
  }

  const thresholdMs = config.sla_auto_reassign_minutes * 60_000;
  const { results: candidates } = await params.env.DB.prepare(
    `SELECT cv.id, cv.channel, cv.assigned_to_user_id, cv.waiting_since,
            cv.sla_reassigned_at, u.name AS assigned_name
     FROM conversations cv
     LEFT JOIN users u ON u.id = cv.assigned_to_user_id
     WHERE cv.tenant_id = ?
       AND cv.status = 'open'
       AND cv.waiting_since IS NOT NULL
       AND cv.assigned_to_user_id IS NOT NULL
     ORDER BY cv.waiting_since ASC
     LIMIT 25`
  )
    .bind(params.tenantId)
    .all<{
      id: string;
      channel: string;
      assigned_to_user_id: string;
      waiting_since: string;
      sla_reassigned_at: string | null;
      assigned_name: string | null;
    }>();

  const reassignedIds: string[] = [];
  const stmts: D1PreparedStatement[] = [];
  const realtimeEvents: Array<{
    conversation_id: string;
    assigned_to_user_id: string;
    channel: string;
    preview: string;
  }> = [];

  for (const conv of candidates) {
    if (reassignedIds.length >= 15) break;
    const waitMs = parseSqlTimestampMs(conv.waiting_since);
    if (waitMs === null) continue;
    if (now.getTime() - waitMs < thresholdMs) continue;

    // Evitar reasignación repetida durante el mismo ciclo de espera
    const lastReassignMs = parseSqlTimestampMs(conv.sla_reassigned_at);
    if (lastReassignMs !== null && lastReassignMs >= waitMs) {
      continue;
    }

    const curIdx = activeUsers.findIndex(
      (u) => u.id === conv.assigned_to_user_id
    );
    const nextUser =
      activeUsers[(curIdx >= 0 ? curIdx + 1 : 0) % activeUsers.length];
    if (!nextUser || nextUser.id === conv.assigned_to_user_id) continue;

    const noteId = createId('msg');
    const waitedMins = Math.floor((now.getTime() - waitMs) / 60_000);
    const noteBody = `⚡ Reasignado automáticamente por SLA vencido (${waitedMins} min sin respuesta): de ${conv.assigned_name || 'Asesor anterior'} → ${nextUser.name}.`;

    stmts.push(
      params.env.DB.prepare(
        `UPDATE conversations
         SET assigned_to_user_id = ?,
             sla_reassigned_at = datetime('now'),
             updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ?`
      ).bind(nextUser.id, conv.id, params.tenantId),
      params.env.DB.prepare(
        `INSERT INTO messages (
           id, tenant_id, conversation_id, direction, sender_type, sender_user_id,
           body, delivery_status, metadata_json
         ) VALUES (?, ?, ?, 'internal_note', 'system', NULL, ?, 'sent', '{"sla_auto_reassign":true}')`
      ).bind(noteId, params.tenantId, conv.id, noteBody)
    );

    reassignedIds.push(conv.id);
    realtimeEvents.push({
      conversation_id: conv.id,
      assigned_to_user_id: nextUser.id,
      channel: conv.channel,
      preview: noteBody.slice(0, 140),
    });
  }

  if (stmts.length > 0) {
    stmts.push(buildBumpInboxVersionStmt(params.env.DB, params.tenantId));
    await params.env.DB.batch(stmts);
    for (const ev of realtimeEvents) {
      publishInboxRealtimeEvent(params.env, params.ctx, params.tenantId, {
        type: 'conversation_updated',
        conversation_id: ev.conversation_id,
        assigned_to_user_id: ev.assigned_to_user_id,
        channel: ev.channel,
        preview: ev.preview,
      });
      await dispatchTenantNotification({
        env: params.env,
        ctx: params.ctx,
        tenantId: params.tenantId,
        category: 'sla_breach',
        priority: 'high',
        title: '🔥 Alerta SLA · Chat reasignado automáticamente',
        body: ev.preview,
        actionUrl: `/inbox?conv=${ev.conversation_id}`,
        entityType: 'conversation',
        entityId: ev.conversation_id,
        assignedToUserId: ev.assigned_to_user_id,
      }).catch(() => undefined);
    }
  }

  return {
    reassigned_count: reassignedIds.length,
    reassigned_ids: reassignedIds,
  };
}
