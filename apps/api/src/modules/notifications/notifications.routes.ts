import { Hono } from 'hono';
import { z } from 'zod';
import { createId } from '../../lib/ids';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  dispatchTenantNotification,
  loadUserNotificationPreferences,
  rowToNotificationPreferences,
} from '../../lib/notifications-engine';
import {
  getOrCreateVapidKeys,
  sendWebPushToSubscription,
} from '../../lib/web-push';
import {
  requireAuth,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const patchPrefsSchema = z.object({
  inbox_scope: z
    .enum(['assigned_only', 'assigned_and_unassigned', 'all', 'none'])
    .optional(),
  notify_sla_breach: z.boolean().optional(),
  notify_order_confirmations: z.boolean().optional(),
  notify_automations: z.boolean().optional(),
  notify_deals_won: z.boolean().optional(),
  in_app_enabled: z.boolean().optional(),
  desktop_push_enabled: z.boolean().optional(),
  sound_enabled: z.boolean().optional(),
});

const subscribePushSchema = z.object({
  endpoint: z.string().url().max(1500),
  keys: z.object({
    p256dh: z.string().min(20).max(300),
    auth: z.string().min(10).max(120),
  }),
  device_label: z.string().max(120).optional().default(''),
});

const unsubscribePushSchema = z.object({
  endpoint: z.string().url().max(1500),
});

export const notificationsRoutes = new Hono<AppEnv>();

notificationsRoutes.use('*', requireAuth, requireTenantContext);

// 1. Listar notificaciones recientes del usuario (Campana Desktop/Móvil)
notificationsRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const unreadOnly = c.req.query('unread_only') === '1';
  const limitRaw = Number(c.req.query('limit') || 35);
  const limit = Number.isFinite(limitRaw)
    ? Math.min(80, Math.max(5, Math.floor(limitRaw)))
    : 35;

  const [listRes, unreadRow, prefs, subsCountRow] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, category, priority, title, body, action_url,
              entity_type, entity_id, is_read, read_at, created_at
       FROM user_notifications
       WHERE tenant_id = ? AND user_id = ?${unreadOnly ? ' AND is_read = 0' : ''}
       ORDER BY created_at DESC
       LIMIT ?`
    )
      .bind(tenantId, user.userId, limit)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt
       FROM user_notifications
       WHERE tenant_id = ? AND user_id = ? AND is_read = 0`
    )
      .bind(tenantId, user.userId)
      .first<{ cnt: number }>(),
    loadUserNotificationPreferences(c.env.DB, user.userId),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM push_subscriptions WHERE user_id = ?`
    )
      .bind(user.userId)
      .first<{ cnt: number }>(),
  ]);

  return c.json({
    notifications: listRes.results.map((r) => ({
      ...r,
      is_read: Number(r.is_read ?? 0) === 1,
    })),
    unread_count: Number(unreadRow?.cnt ?? 0),
    preferences: prefs,
    push_devices_count: Number(subsCountRow?.cnt ?? 0),
  });
});

// 2. Marcar una notificación como leída
notificationsRoutes.patch('/:id/read', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const id = c.req.param('id').trim();

  await c.env.DB.prepare(
    `UPDATE user_notifications
     SET is_read = 1, read_at = datetime('now')
     WHERE id = ? AND tenant_id = ? AND user_id = ?`
  )
    .bind(id, tenantId, user.userId)
    .run();

  return c.json({ ok: true, id });
});

// 3. Marcar todas como leídas
notificationsRoutes.post('/read-all', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');

  await c.env.DB.prepare(
    `UPDATE user_notifications
     SET is_read = 1, read_at = datetime('now')
     WHERE tenant_id = ? AND user_id = ? AND is_read = 0`
  )
    .bind(tenantId, user.userId)
    .run();

  return c.json({ ok: true });
});

// 4. Preferencias granulares por usuario (qué leads, automatizaciones, SLA y canales notificar)
notificationsRoutes.get('/preferences', async (c) => {
  const user = c.get('user');
  const [prefs, subsRes] = await Promise.all([
    loadUserNotificationPreferences(c.env.DB, user.userId),
    c.env.DB.prepare(
      `SELECT id, endpoint, device_label, last_sent_at, last_error, created_at
       FROM push_subscriptions
       WHERE user_id = ?
       ORDER BY updated_at DESC`
    )
      .bind(user.userId)
      .all(),
  ]);

  return c.json({
    preferences: prefs,
    subscriptions: subsRes.results,
  });
});

notificationsRoutes.patch('/preferences', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = patchPrefsSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Preferencias de notificaciones inválidas.' },
      400
    );
  }

  const current = await loadUserNotificationPreferences(c.env.DB, user.userId);
  const d = parsed.data;
  const next = {
    inbox_scope: d.inbox_scope ?? current.inbox_scope,
    notify_sla_breach: d.notify_sla_breach ?? current.notify_sla_breach,
    notify_order_confirmations:
      d.notify_order_confirmations ?? current.notify_order_confirmations,
    notify_automations: d.notify_automations ?? current.notify_automations,
    notify_deals_won: d.notify_deals_won ?? current.notify_deals_won,
    in_app_enabled: d.in_app_enabled ?? current.in_app_enabled,
    desktop_push_enabled:
      d.desktop_push_enabled ?? current.desktop_push_enabled,
    sound_enabled: d.sound_enabled ?? current.sound_enabled,
  };

  await c.env.DB.prepare(
    `INSERT INTO user_notification_preferences (
       user_id, tenant_id, inbox_scope, notify_sla_breach,
       notify_order_confirmations, notify_automations, notify_deals_won,
       in_app_enabled, desktop_push_enabled, sound_enabled, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET
       tenant_id = excluded.tenant_id,
       inbox_scope = excluded.inbox_scope,
       notify_sla_breach = excluded.notify_sla_breach,
       notify_order_confirmations = excluded.notify_order_confirmations,
       notify_automations = excluded.notify_automations,
       notify_deals_won = excluded.notify_deals_won,
       in_app_enabled = excluded.in_app_enabled,
       desktop_push_enabled = excluded.desktop_push_enabled,
       sound_enabled = excluded.sound_enabled,
       updated_at = datetime('now')`
  )
    .bind(
      user.userId,
      tenantId,
      next.inbox_scope,
      next.notify_sla_breach ? 1 : 0,
      next.notify_order_confirmations ? 1 : 0,
      next.notify_automations ? 1 : 0,
      next.notify_deals_won ? 1 : 0,
      next.in_app_enabled ? 1 : 0,
      next.desktop_push_enabled ? 1 : 0,
      next.sound_enabled ? 1 : 0
    )
    .run();

  const savedRow = await c.env.DB.prepare(
    `SELECT * FROM user_notification_preferences WHERE user_id = ?`
  )
    .bind(user.userId)
    .first<Record<string, unknown>>();

  return c.json({
    ok: true,
    preferences: savedRow
      ? rowToNotificationPreferences(savedRow)
      : DEFAULT_NOTIFICATION_PREFERENCES,
  });
});

// 5. Llave pública VAPID P-256 (auto-generada en D1 para Push $0 sin config manual)
notificationsRoutes.get('/push/vapid-key', async (c) => {
  const vapid = await getOrCreateVapidKeys(c.env);
  return c.json({
    public_key: vapid.publicKeyB64Url,
  });
});

// 6. Suscribir / desuscribir dispositivo Web Push
notificationsRoutes.post('/push/subscribe', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = subscribePushSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Suscripción push inválida.' }, 400);
  }

  const d = parsed.data;
  const ua = (c.req.header('User-Agent') || '').slice(0, 240);
  const label =
    d.device_label.trim() ||
    (/Android/i.test(ua)
      ? 'Android PWA / Chrome'
      : /iPhone|iPad/i.test(ua)
        ? 'iPhone / iPad PWA'
        : /Edg\//i.test(ua)
          ? 'Escritorio Edge'
          : /Firefox/i.test(ua)
            ? 'Escritorio Firefox'
            : 'Escritorio Chrome');

  const id = createId('psub');
  await c.env.DB.prepare(
    `INSERT INTO push_subscriptions (
       id, tenant_id, user_id, endpoint, p256dh, auth, device_label, user_agent, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(endpoint) DO UPDATE SET
       tenant_id = excluded.tenant_id,
       user_id = excluded.user_id,
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       device_label = excluded.device_label,
       user_agent = excluded.user_agent,
       last_error = NULL,
       updated_at = datetime('now')`
  )
    .bind(
      id,
      tenantId,
      user.userId,
      d.endpoint,
      d.keys.p256dh,
      d.keys.auth,
      label,
      ua
    )
    .run();

  return c.json({ ok: true, device_label: label }, 201);
});

notificationsRoutes.delete('/push/subscribe', async (c) => {
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = unsubscribePushSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Endpoint requerido.' }, 400);
  }

  await c.env.DB.prepare(
    `DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?`
  )
    .bind(user.userId, parsed.data.endpoint)
    .run();

  return c.json({ ok: true });
});

// 7. Enviar notificación de prueba (Campana Desktop + Push real a dispositivos del usuario)
notificationsRoutes.post('/test', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');

  await dispatchTenantNotification({
    env: c.env,
    tenantId,
    category: 'system',
    priority: 'high',
    title: '🔔 Notificaciones activas en Enton Suite',
    body: `Hola ${user.name.split(' ')[0]}, tus alertas de escritorio y push móvil están funcionando correctamente.`,
    actionUrl: '/settings/notifications',
    entityType: 'system',
    entityId: 'test',
    targetUserIds: [user.userId],
  });

  // Además devolver resumen de entrega push si hay suscripciones
  const subs = await c.env.DB.prepare(
    `SELECT id, user_id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ? LIMIT 3`
  )
    .bind(user.userId)
    .all<{
      id: string;
      user_id: string;
      endpoint: string;
      p256dh: string;
      auth: string;
    }>();

  let pushSent = 0;
  if (subs.results.length > 0) {
    const vapid = await getOrCreateVapidKeys(c.env);
    for (const sub of subs.results) {
      const r = await sendWebPushToSubscription({
        env: c.env,
        vapid,
        subscription: sub,
        payload: {
          title: '🔔 Prueba Push · Enton Suite',
          body: 'Así llegarán tus avisos importantes incluso con la app cerrada.',
          url: '/settings/notifications',
          tag: 'enton-test',
          category: 'system',
          priority: 'high',
        },
      });
      if (r.ok) pushSent++;
    }
  }

  return c.json({
    ok: true,
    in_app_created: true,
    push_devices: subs.results.length,
    push_sent: pushSent,
  });
});
