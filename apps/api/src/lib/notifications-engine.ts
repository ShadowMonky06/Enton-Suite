/**
 * Motor central de Notificaciones (Campana Desktop/Móvil + Web Push) respetando
 * las preferencias individuales de cada usuario y las reglas anti-fuga del tenant.
 */

import { createId } from './ids';
import { publishInboxRealtimeEvent } from './inbox-sync';
import { apiLogger } from './logger';
import {
  getOrCreateVapidKeys,
  PushSubscriptionRecord,
  sendWebPushToSubscription,
} from './web-push';
import { AppEnv } from '../types/env';

export type NotificationCategory =
  | 'inbox_message'
  | 'sla_breach'
  | 'order_confirmation'
  | 'automation'
  | 'deal_won'
  | 'system';

export type InboxNotificationScope =
  | 'assigned_only'
  | 'assigned_and_unassigned'
  | 'all'
  | 'none';

export interface UserNotificationPreferences {
  inbox_scope: InboxNotificationScope;
  notify_sla_breach: boolean;
  notify_order_confirmations: boolean;
  notify_automations: boolean;
  notify_deals_won: boolean;
  in_app_enabled: boolean;
  desktop_push_enabled: boolean;
  sound_enabled: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: UserNotificationPreferences = {
  inbox_scope: 'assigned_and_unassigned',
  notify_sla_breach: true,
  notify_order_confirmations: true,
  notify_automations: true,
  notify_deals_won: true,
  in_app_enabled: true,
  desktop_push_enabled: true,
  sound_enabled: true,
};

export function rowToNotificationPreferences(
  row: Record<string, unknown> | null | undefined
): UserNotificationPreferences {
  if (!row) return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  const rawScope = String(row.inbox_scope ?? 'assigned_and_unassigned');
  const inbox_scope: InboxNotificationScope =
    rawScope === 'assigned_only' ||
    rawScope === 'assigned_and_unassigned' ||
    rawScope === 'all' ||
    rawScope === 'none'
      ? rawScope
      : 'assigned_and_unassigned';
  return {
    inbox_scope,
    notify_sla_breach: Number(row.notify_sla_breach ?? 1) === 1,
    notify_order_confirmations:
      Number(row.notify_order_confirmations ?? 1) === 1,
    notify_automations: Number(row.notify_automations ?? 1) === 1,
    notify_deals_won: Number(row.notify_deals_won ?? 1) === 1,
    in_app_enabled: Number(row.in_app_enabled ?? 1) === 1,
    desktop_push_enabled: Number(row.desktop_push_enabled ?? 1) === 1,
    sound_enabled: Number(row.sound_enabled ?? 1) === 1,
  };
}

export async function loadUserNotificationPreferences(
  db: D1Database,
  userId: string
): Promise<UserNotificationPreferences> {
  const row = await db
    .prepare(`SELECT * FROM user_notification_preferences WHERE user_id = ?`)
    .bind(userId)
    .first<Record<string, unknown>>();
  return rowToNotificationPreferences(row);
}

export interface DispatchNotificationParams {
  env: AppEnv['Bindings'];
  ctx?: { waitUntil: (promise: Promise<unknown>) => void };
  tenantId: string;
  category: NotificationCategory;
  priority?: 'normal' | 'high';
  title: string;
  body: string;
  actionUrl?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  /** Dueño asignado del chat / negocio (para filtrar por `inbox_scope`) */
  assignedToUserId?: string | null;
  /** Lista explícita opcional de destinatarios */
  targetUserIds?: string[] | null;
  /** Usuario que disparó la acción para no auto-notificarlo */
  excludeUserId?: string | null;
}

/**
 * Envía notificaciones in-app (persistidas en D1 para la Campana Desktop/Móvil)
 * y Web Push (si los destinatarios tienen suscripción activa), filtrando cada usuario
 * según sus preferencias individuales y privacidad anti-fuga del tenant.
 */
export async function dispatchTenantNotification(
  params: DispatchNotificationParams
): Promise<{ in_app_count: number; push_targets: number }> {
  const explicitTargetIds =
    params.targetUserIds && params.targetUserIds.length > 0
      ? Array.from(new Set(params.targetUserIds))
      : null;

  const usersQuery = explicitTargetIds
    ? params.env.DB.prepare(
        `SELECT u.id, u.role,
                p.inbox_scope, p.notify_sla_breach, p.notify_order_confirmations,
                p.notify_automations, p.notify_deals_won,
                p.in_app_enabled, p.desktop_push_enabled, p.sound_enabled
         FROM users u
         LEFT JOIN user_notification_preferences p ON p.user_id = u.id
         WHERE u.id IN (${explicitTargetIds.map(() => '?').join(', ')}) AND u.active = 1`
      ).bind(...explicitTargetIds)
    : params.env.DB.prepare(
        `SELECT u.id, u.role,
                p.inbox_scope, p.notify_sla_breach, p.notify_order_confirmations,
                p.notify_automations, p.notify_deals_won,
                p.in_app_enabled, p.desktop_push_enabled, p.sound_enabled
         FROM users u
         LEFT JOIN user_notification_preferences p ON p.user_id = u.id
         WHERE u.tenant_id = ? AND u.active = 1`
      ).bind(params.tenantId);

  const [usersRes, settingsRow] = await Promise.all([
    usersQuery.all<Record<string, unknown>>(),
    params.env.DB.prepare(
      `SELECT restrict_reps_to_own_records FROM tenant_settings WHERE tenant_id = ?`
    )
      .bind(params.tenantId)
      .first<{ restrict_reps_to_own_records: number }>(),
  ]);

  const restrictReps = Number(settingsRow?.restrict_reps_to_own_records ?? 0) === 1;
  const targetSet = params.targetUserIds
    ? new Set(params.targetUserIds)
    : null;

  const inAppUserIds: string[] = [];
  const pushUserIds: string[] = [];

  for (const row of usersRes.results) {
    const uid = String(row.id);
    const role = String(row.role);
    if (params.excludeUserId && uid === params.excludeUserId) continue;
    if (targetSet && !targetSet.has(uid)) continue;

    // Respetar privacidad anti-fuga: un asesor restringido nunca recibe avisos de chats de otro asesor
    if (
      restrictReps &&
      role === 'CLIENT_MEMBER' &&
      params.assignedToUserId &&
      params.assignedToUserId !== uid
    ) {
      continue;
    }

    const prefs = rowToNotificationPreferences(row);
    let wantsCategory = true;

    if (params.category === 'inbox_message') {
      if (prefs.inbox_scope === 'none') {
        wantsCategory = false;
      } else if (prefs.inbox_scope === 'assigned_only') {
        wantsCategory = Boolean(
          params.assignedToUserId && params.assignedToUserId === uid
        );
      } else if (prefs.inbox_scope === 'assigned_and_unassigned') {
        wantsCategory =
          !params.assignedToUserId || params.assignedToUserId === uid;
      } else {
        wantsCategory = true;
      }
    } else if (params.category === 'sla_breach') {
      wantsCategory = prefs.notify_sla_breach;
    } else if (params.category === 'order_confirmation') {
      wantsCategory = prefs.notify_order_confirmations;
    } else if (params.category === 'automation') {
      wantsCategory = prefs.notify_automations;
    } else if (params.category === 'deal_won') {
      wantsCategory = prefs.notify_deals_won;
    }

    if (!wantsCategory) continue;

    if (prefs.in_app_enabled) {
      inAppUserIds.push(uid);
    }
    if (prefs.desktop_push_enabled) {
      pushUserIds.push(uid);
    }
  }

  const titleClean = params.title.trim().slice(0, 140);
  const bodyClean = params.body.trim().slice(0, 320);
  const priority = params.priority ?? 'normal';

  if (inAppUserIds.length > 0) {
    const stmts = inAppUserIds.slice(0, 25).map((uid) =>
      params.env.DB.prepare(
        `INSERT INTO user_notifications (
           id, tenant_id, user_id, category, priority, title, body,
           action_url, entity_type, entity_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        createId('ntf'),
        params.tenantId,
        uid,
        params.category,
        priority,
        titleClean,
        bodyClean,
        params.actionUrl ?? null,
        params.entityType ?? null,
        params.entityId ?? null
      )
    );
    await params.env.DB.batch(stmts);

    // Pulso en vivo por Durable Object para actualizar la Campana Desktop al instante
    publishInboxRealtimeEvent(params.env, params.ctx, params.tenantId, {
      type: 'conversation_updated',
      conversation_id: params.entityId || 'notifications',
      assigned_to_user_id: params.assignedToUserId ?? null,
      preview: titleClean,
      channel: 'NOTIFICATION',
    });
  }

  // Envío Web Push asíncrono en segundo plano (máx. 10 dispositivos por evento para respetar Plan Free)
  let pushTargets = 0;
  if (pushUserIds.length > 0) {
    const placeholders = pushUserIds.map(() => '?').join(', ');
    const subsRes = await params.env.DB.prepare(
      `SELECT id, user_id, endpoint, p256dh, auth
       FROM push_subscriptions
       WHERE user_id IN (${placeholders})
       ORDER BY updated_at DESC
       LIMIT 10`
    )
      .bind(...pushUserIds)
      .all<PushSubscriptionRecord>();

    pushTargets = subsRes.results.length;
    if (pushTargets > 0) {
      const dispatchJob = (async () => {
        try {
          const vapid = await getOrCreateVapidKeys(params.env);
          await Promise.allSettled(
            subsRes.results.map((sub) =>
              sendWebPushToSubscription({
                env: params.env,
                vapid,
                subscription: sub,
                payload: {
                  title: titleClean,
                  body: bodyClean,
                  url: params.actionUrl || '/inbox',
                  tag: `${params.category}:${params.entityId || params.tenantId}`,
                  category: params.category,
                  priority,
                },
              })
            )
          );
        } catch (err) {
          apiLogger.warn('NOTIFICATIONS', 'WEB_PUSH_BATCH_FAILED', {
            tenant_id: params.tenantId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      })();

      if (params.ctx) {
        params.ctx.waitUntil(dispatchJob);
      } else {
        await dispatchJob;
      }
    }
  }

  return {
    in_app_count: inAppUserIds.length,
    push_targets: pushTargets,
  };
}
