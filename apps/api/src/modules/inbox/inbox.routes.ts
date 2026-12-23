import { Hono } from 'hono';
import { z } from 'zod';
import {
  dispatchOutboundMessage,
  TenantChannelRow,
} from '../../lib/channel-dispatcher';
import { createId } from '../../lib/ids';
import { apiLogger } from '../../lib/logger';
import {
  requireAuth,
  requireModule,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const channelEnum = z.enum(['WHATSAPP', 'EMAIL', 'INSTAGRAM', 'WEBCHAT']);

const openConversationSchema = z.object({
  contact_id: z.string().min(1),
  channel: channelEnum.default('WHATSAPP'),
  subject: z.string().nullable().optional(),
  deal_id: z.string().nullable().optional(),
});

const sendMessageSchema = z.object({
  body: z.string().min(1, 'El mensaje no puede estar vacío.').max(4000),
  direction: z.enum(['outbound', 'internal_note']).default('outbound'),
  subject: z.string().nullable().optional(),
});

const patchConversationSchema = z.object({
  status: z.enum(['open', 'pending', 'resolved']).optional(),
  assigned_to_user_id: z.string().nullable().optional(),
  deal_id: z.string().nullable().optional(),
  subject: z.string().nullable().optional(),
});

const simulateInboundSchema = z.object({
  body: z.string().min(1).max(2000),
});

const createQuickReplySchema = z.object({
  shortcut: z
    .string()
    .min(2)
    .max(30)
    .regex(/^[a-zA-Z0-9_-]+$/, 'El atajo solo admite letras, números, - y _.'),
  title: z.string().min(2).max(80),
  body: z.string().min(2).max(2000),
  channel: z
    .enum(['ALL', 'WHATSAPP', 'EMAIL', 'INSTAGRAM', 'WEBCHAT'])
    .default('ALL'),
});

export const inboxRoutes = new Hono<AppEnv>();

inboxRoutes.use('*', requireAuth, requireTenantContext, requireModule('inbox'));

// Contador liviano de no leídos para el badge del menú lateral
inboxRoutes.get('/unread-count', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const row = repRestricted
    ? await c.env.DB.prepare(
        `SELECT COALESCE(SUM(unread_count), 0) AS unread_total,
                COUNT(CASE WHEN status = 'open' THEN 1 END) AS open_count
         FROM conversations
         WHERE tenant_id = ? AND status != 'resolved' AND assigned_to_user_id = ?`
      )
        .bind(tenantId, user.userId)
        .first<{ unread_total: number; open_count: number }>()
    : await c.env.DB.prepare(
        `SELECT COALESCE(SUM(unread_count), 0) AS unread_total,
                COUNT(CASE WHEN status = 'open' THEN 1 END) AS open_count
         FROM conversations
         WHERE tenant_id = ? AND status != 'resolved'`
      )
        .bind(tenantId)
        .first<{ unread_total: number; open_count: number }>();

  return c.json({
    unread_total: Number(row?.unread_total ?? 0),
    open_count: Number(row?.open_count ?? 0),
  });
});

// Lista de conversaciones con filtros (Abiertas / Mías / Sin asignar / Resueltas / Canal / Búsqueda)
inboxRoutes.get('/conversations', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const status = c.req.query('status')?.trim() || 'open';
  const channel = c.req.query('channel')?.trim();
  const assigned = c.req.query('assigned')?.trim() || 'all';
  const q = c.req.query('q')?.trim();

  const whereParts = ['cv.tenant_id = ?'];
  const params: unknown[] = [tenantId];

  if (status !== 'all') {
    whereParts.push('cv.status = ?');
    params.push(status);
  }
  if (channel && channel !== 'ALL') {
    whereParts.push('cv.channel = ?');
    params.push(channel);
  }
  if (repRestricted) {
    whereParts.push('cv.assigned_to_user_id = ?');
    params.push(user.userId);
  } else if (assigned === 'me') {
    whereParts.push('cv.assigned_to_user_id = ?');
    params.push(user.userId);
  } else if (assigned === 'unassigned') {
    whereParts.push('cv.assigned_to_user_id IS NULL');
  }
  if (q) {
    const like = `%${q.toLowerCase()}%`;
    whereParts.push(
      `(lower(ct.first_name || ' ' || ct.last_name) LIKE ? OR lower(COALESCE(ct.phone, '')) LIKE ? OR lower(COALESCE(ct.email, '')) LIKE ? OR lower(COALESCE(cp.name, '')) LIKE ? OR lower(cv.last_message_preview) LIKE ? OR lower(COALESCE(cv.subject, '')) LIKE ?)`
    );
    params.push(like, like, like, like, like, like);
  }

  const [listRes, unreadRow] = await Promise.all([
    c.env.DB.prepare(
      `SELECT cv.*,
              TRIM(ct.first_name || ' ' || ct.last_name) AS contact_name,
              ct.phone AS contact_phone,
              ct.email AS contact_email,
              ct.source AS contact_source,
              ct.lifecycle_stage AS contact_lifecycle,
              cp.name AS company_name,
              d.title AS deal_title,
              d.amount_cents AS deal_amount_cents,
              u.name AS assigned_to_name
       FROM conversations cv
       JOIN contacts ct ON ct.id = cv.contact_id AND ct.tenant_id = cv.tenant_id
       LEFT JOIN companies cp ON cp.id = cv.company_id AND cp.tenant_id = cv.tenant_id
       LEFT JOIN deals d ON d.id = cv.deal_id AND d.tenant_id = cv.tenant_id
       LEFT JOIN users u ON u.id = cv.assigned_to_user_id
       WHERE ${whereParts.join(' AND ')}
       ORDER BY cv.last_message_at DESC
       LIMIT 100`
    )
      .bind(...params)
      .all(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(unread_count), 0) AS unread_total
       FROM conversations
       WHERE tenant_id = ? AND status != 'resolved'`
    )
      .bind(tenantId)
      .first<{ unread_total: number }>(),
  ]);

  return c.json({
    conversations: listRes.results,
    unread_total: Number(unreadRow?.unread_total ?? 0),
  });
});

// Iniciar o recuperar una conversación abierta para un contacto + canal
inboxRoutes.post('/conversations', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = openConversationSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos inválidos para abrir conversación.' },
      400
    );
  }

  const d = parsed.data;
  const contact = await c.env.DB.prepare(
    `SELECT id, company_id, phone, email, instagram_handle, owner_id
     FROM contacts
     WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`
  )
    .bind(d.contact_id, tenantId)
    .first<{
      id: string;
      company_id: string | null;
      phone: string | null;
      email: string | null;
      instagram_handle: string | null;
      owner_id: string | null;
    }>();

  if (!contact) {
    return c.json({ error: 'Contacto no encontrado.' }, 404);
  }

  // Reutilizar conversación abierta si ya existe para este contacto y canal
  const existing = await c.env.DB.prepare(
    `SELECT id FROM conversations
     WHERE tenant_id = ? AND contact_id = ? AND channel = ? AND status != 'resolved'
     ORDER BY last_message_at DESC LIMIT 1`
  )
    .bind(tenantId, contact.id, d.channel)
    .first<{ id: string }>();

  if (existing) {
    return c.json({ id: existing.id, reused: true }, 200);
  }

  const convId = createId('cnv');
  const externalThreadId =
    d.channel === 'WHATSAPP'
      ? contact.phone
      : d.channel === 'EMAIL'
        ? contact.email
        : d.channel === 'INSTAGRAM'
          ? contact.instagram_handle
          : null;

  const assignedTo =
    contact.owner_id ?? (user.role === 'AGENCY_ADMIN' ? null : user.userId);

  await c.env.DB.prepare(
    `INSERT INTO conversations (
       id, tenant_id, contact_id, company_id, deal_id, channel, external_thread_id,
       subject, status, assigned_to_user_id, unread_count, last_message_preview, last_message_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, 0, 'Conversación iniciada', datetime('now'))`
  )
    .bind(
      convId,
      tenantId,
      contact.id,
      contact.company_id,
      d.deal_id ?? null,
      d.channel,
      externalThreadId,
      d.subject?.trim() || null,
      assignedTo
    )
    .run();

  return c.json({ id: convId, reused: false }, 201);
});

// Detalle de conversación + mensajes + contexto CRM en vivo (Contacto, Empresa, Oportunidades y Etapas)
inboxRoutes.get('/conversations/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const convId = c.req.param('id');

  const conv = await c.env.DB.prepare(
    `SELECT cv.*, u.name AS assigned_to_name
     FROM conversations cv
     LEFT JOIN users u ON u.id = cv.assigned_to_user_id
     WHERE cv.id = ? AND cv.tenant_id = ?`
  )
    .bind(convId, tenantId)
    .first<Record<string, unknown>>();

  if (!conv) {
    return c.json({ error: 'Conversación no encontrada.' }, 404);
  }
  if (repRestricted && conv.assigned_to_user_id !== user.userId) {
    return c.json({ error: 'No tienes acceso a esta conversación.' }, 403);
  }

  // Marcar leída al abrir
  if (Number(conv.unread_count ?? 0) > 0) {
    await c.env.DB.prepare(
      `UPDATE conversations SET unread_count = 0 WHERE id = ? AND tenant_id = ?`
    )
      .bind(convId, tenantId)
      .run();
    conv.unread_count = 0;
  }

  const contactId = String(conv.contact_id);
  const companyId = conv.company_id ? String(conv.company_id) : null;

  const [messagesRes, contactRow, companyRow, dealsRes, stagesRes, channelRow] =
    await Promise.all([
      c.env.DB.prepare(
        `SELECT m.*, u.name AS sender_user_name
         FROM messages m
         LEFT JOIN users u ON u.id = m.sender_user_id
         WHERE m.tenant_id = ? AND m.conversation_id = ?
         ORDER BY m.created_at ASC, m.rowid ASC
         LIMIT 200`
      )
        .bind(tenantId, convId)
        .all(),
      c.env.DB.prepare(
        `SELECT ct.*, cp.name AS company_name, u.name AS owner_name
         FROM contacts ct
         LEFT JOIN companies cp ON cp.id = ct.company_id AND cp.tenant_id = ct.tenant_id
         LEFT JOIN users u ON u.id = ct.owner_id
         WHERE ct.id = ? AND ct.tenant_id = ?`
      )
        .bind(contactId, tenantId)
        .first(),
      companyId
        ? c.env.DB.prepare(
            `SELECT id, name, domain, industry, account_status, phone
             FROM companies WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`
          )
            .bind(companyId, tenantId)
            .first()
        : Promise.resolve(null),
      c.env.DB.prepare(
        `SELECT d.id, d.title, d.amount_cents, d.currency, d.status, d.stage_id, d.expected_close_date,
                ps.name AS stage_name, ps.color AS stage_color
         FROM deals d
         JOIN pipeline_stages ps ON ps.id = d.stage_id AND ps.tenant_id = d.tenant_id
         WHERE d.tenant_id = ? AND d.deleted_at IS NULL
           AND (d.primary_contact_id = ? OR (? IS NOT NULL AND d.company_id = ?))
         ORDER BY d.updated_at DESC
         LIMIT 10`
      )
        .bind(tenantId, contactId, companyId, companyId)
        .all(),
      c.env.DB.prepare(
        `SELECT ps.id, ps.name, ps.color, ps.stage_type, ps.probability_pct
         FROM pipeline_stages ps
         JOIN pipelines p ON p.id = ps.pipeline_id AND p.tenant_id = ps.tenant_id
         WHERE ps.tenant_id = ? AND p.is_default = 1
         ORDER BY ps.position ASC`
      )
        .bind(tenantId)
        .all(),
      c.env.DB.prepare(
        `SELECT id, channel, provider, status, display_name
         FROM tenant_channels
         WHERE tenant_id = ? AND channel = ?`
      )
        .bind(tenantId, String(conv.channel))
        .first(),
    ]);

  return c.json({
    conversation: conv,
    messages: messagesRes.results,
    channel_status: channelRow ?? {
      channel: conv.channel,
      provider: 'SANDBOX',
      status: 'sandbox',
      display_name: `${String(conv.channel)} (Sandbox)`,
    },
    crm_context: {
      contact: contactRow
        ? {
            ...contactRow,
            custom_fields: JSON.parse(
              String((contactRow as Record<string, unknown>).custom_fields_json ?? '{}')
            ),
          }
        : null,
      company: companyRow,
      deals: dealsRes.results,
      stages: stagesRes.results,
    },
  });
});

// Responder al lead o agregar Nota Interna
inboxRoutes.post('/conversations/:id/messages', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const convId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = sendMessageSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message || 'Mensaje inválido.' },
      400
    );
  }

  const conv = await c.env.DB.prepare(
    `SELECT cv.*, ct.phone AS contact_phone, ct.email AS contact_email
     FROM conversations cv
     JOIN contacts ct ON ct.id = cv.contact_id AND ct.tenant_id = cv.tenant_id
     WHERE cv.id = ? AND cv.tenant_id = ?`
  )
    .bind(convId, tenantId)
    .first<{
      id: string;
      contact_id: string;
      company_id: string | null;
      deal_id: string | null;
      channel: 'WHATSAPP' | 'EMAIL' | 'INSTAGRAM' | 'WEBCHAT';
      external_thread_id: string | null;
      subject: string | null;
      assigned_to_user_id: string | null;
      contact_phone: string | null;
      contact_email: string | null;
    }>();

  if (!conv) {
    return c.json({ error: 'Conversación no encontrada.' }, 404);
  }

  const d = parsed.data;
  const msgId = createId('msg');
  const textBody = d.body.trim();
  const effectiveSubject = d.subject?.trim() || conv.subject || null;

  let deliveryStatus: 'sent' | 'failed' = 'sent';
  let externalMessageId: string | null = null;
  let errorMessage: string | null = null;
  let dispatchMode: 'live' | 'sandbox' = 'sandbox';

  if (d.direction === 'outbound') {
    const channelRow = await c.env.DB.prepare(
      `SELECT * FROM tenant_channels WHERE tenant_id = ? AND channel = ?`
    )
      .bind(tenantId, conv.channel)
      .first<TenantChannelRow>();

    const result = await dispatchOutboundMessage({
      channelConfig: channelRow,
      recipientPhone: conv.contact_phone,
      recipientEmail: conv.contact_email,
      externalThreadId: conv.external_thread_id,
      subject: effectiveSubject,
      body: textBody,
      conversationId: conv.id,
      messageId: msgId,
    });

    deliveryStatus = result.deliveryStatus;
    externalMessageId = result.externalMessageId;
    errorMessage = result.errorMessage;
    dispatchMode = result.mode;
  }

  const preview = textBody.slice(0, 140);
  const autoAssign =
    conv.assigned_to_user_id ??
    (user.role === 'AGENCY_ADMIN' ? null : user.userId);

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO messages (
         id, tenant_id, conversation_id, direction, sender_type, sender_user_id,
         body, subject, delivery_status, external_message_id, error_message, metadata_json
       ) VALUES (?, ?, ?, ?, 'agent', ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      msgId,
      tenantId,
      conv.id,
      d.direction,
      user.userId,
      textBody,
      effectiveSubject,
      deliveryStatus,
      externalMessageId,
      errorMessage,
      JSON.stringify({ mode: dispatchMode })
    ),
  ];

  if (d.direction === 'outbound') {
    stmts.push(
      c.env.DB.prepare(
        `UPDATE conversations
         SET last_message_preview = ?, last_message_at = datetime('now'),
             unread_count = 0, assigned_to_user_id = ?, subject = COALESCE(?, subject),
             updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ?`
      ).bind(preview, autoAssign, effectiveSubject, conv.id, tenantId)
    );
  } else {
    stmts.push(
      c.env.DB.prepare(
        `UPDATE conversations SET updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`
      ).bind(conv.id, tenantId)
    );
  }

  await c.env.DB.batch(stmts);

  apiLogger.info('INBOX', 'MESSAGE_CREATED', {
    tenant_id: tenantId,
    conversation_id: conv.id,
    direction: d.direction,
    channel: conv.channel,
    delivery_status: deliveryStatus,
    mode: dispatchMode,
  });

  const created = await c.env.DB.prepare(
    `SELECT m.*, u.name AS sender_user_name
     FROM messages m
     LEFT JOIN users u ON u.id = m.sender_user_id
     WHERE m.id = ?`
  )
    .bind(msgId)
    .first();

  return c.json({ message: created, mode: dispatchMode }, 201);
});

// Actualizar estado, asesor asignado o negocio vinculado
inboxRoutes.patch('/conversations/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const convId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchConversationSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Payload inválido.' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT * FROM conversations WHERE id = ? AND tenant_id = ?'
  )
    .bind(convId, tenantId)
    .first<Record<string, unknown>>();

  if (!existing) {
    return c.json({ error: 'Conversación no encontrada.' }, 404);
  }

  const d = parsed.data;
  await c.env.DB.prepare(
    `UPDATE conversations
     SET status = ?, assigned_to_user_id = ?, deal_id = ?, subject = ?, updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ?`
  )
    .bind(
      d.status ?? existing.status,
      d.assigned_to_user_id !== undefined
        ? d.assigned_to_user_id
        : existing.assigned_to_user_id,
      d.deal_id !== undefined ? d.deal_id : existing.deal_id,
      d.subject !== undefined ? d.subject : existing.subject,
      convId,
      tenantId
    )
    .run();

  return c.json({ ok: true, id: convId });
});

// Simulador de respuesta entrante del lead (para pruebas locales / sandbox)
inboxRoutes.post('/conversations/:id/simulate-inbound', async (c) => {
  const tenantId = c.get('tenantId');
  const convId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = simulateInboundSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Texto del mensaje entrante requerido.' }, 400);
  }

  const conv = await c.env.DB.prepare(
    'SELECT id, subject FROM conversations WHERE id = ? AND tenant_id = ?'
  )
    .bind(convId, tenantId)
    .first<{ id: string; subject: string | null }>();

  if (!conv) {
    return c.json({ error: 'Conversación no encontrada.' }, 404);
  }

  const msgId = createId('msg');
  const textBody = parsed.data.body.trim();

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO messages (
         id, tenant_id, conversation_id, direction, sender_type, body, subject, delivery_status, metadata_json
       ) VALUES (?, ?, ?, 'inbound', 'contact', ?, ?, 'received', '{"simulated":true}')`
    ).bind(msgId, tenantId, conv.id, textBody, conv.subject),
    c.env.DB.prepare(
      `UPDATE conversations
       SET status = 'open',
           unread_count = unread_count + 1,
           last_message_preview = ?,
           last_message_at = datetime('now'),
           last_inbound_at = datetime('now'),
           updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    ).bind(textBody.slice(0, 140), conv.id, tenantId),
  ]);

  return c.json({ ok: true, message_id: msgId }, 201);
});

// --- Respuestas Rápidas (/) ---
inboxRoutes.get('/quick-replies', async (c) => {
  const tenantId = c.get('tenantId');
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM quick_replies WHERE tenant_id = ? ORDER BY shortcut ASC`
  )
    .bind(tenantId)
    .all();

  return c.json({ quick_replies: results });
});

inboxRoutes.post('/quick-replies', async (c) => {
  const tenantId = c.get('tenantId');
  const body = await c.req.json().catch(() => null);
  const parsed = createQuickReplySchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message || 'Datos inválidos.' },
      400
    );
  }

  const d = parsed.data;
  const shortcut = d.shortcut.trim().toLowerCase();
  const exists = await c.env.DB.prepare(
    'SELECT id FROM quick_replies WHERE tenant_id = ? AND lower(shortcut) = ?'
  )
    .bind(tenantId, shortcut)
    .first();

  if (exists) {
    return c.json({ error: `El atajo /${shortcut} ya existe.` }, 409);
  }

  const id = createId('qr');
  await c.env.DB.prepare(
    `INSERT INTO quick_replies (id, tenant_id, shortcut, title, body, channel)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(id, tenantId, shortcut, d.title.trim(), d.body.trim(), d.channel)
    .run();

  return c.json(
    { quick_reply: { id, shortcut, title: d.title.trim(), body: d.body.trim(), channel: d.channel } },
    201
  );
});

inboxRoutes.delete('/quick-replies/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const id = c.req.param('id');
  const res = await c.env.DB.prepare(
    'DELETE FROM quick_replies WHERE id = ? AND tenant_id = ?'
  )
    .bind(id, tenantId)
    .run();
  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: 'Respuesta rápida no encontrada.' }, 404);
  }
  return c.json({ ok: true });
});

