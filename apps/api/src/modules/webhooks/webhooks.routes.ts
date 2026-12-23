import { Hono } from 'hono';
import { z } from 'zod';
import {
  createId,
  normalizePhoneDigits,
  timingSafeEqualStrings,
} from '../../lib/ids';
import { apiLogger } from '../../lib/logger';
import { pickNextRoundRobinOwner } from '../../lib/round-robin';
import { AppEnv } from '../../types/env';

const leadWebhookSchema = z.object({
  first_name: z.string().min(1),
  last_name: z.string().default(''),
  phone: z.string().nullable().optional(),
  email: z.string().email().nullable().optional(),
  interest: z.string().nullable().optional(),
  city: z.string().nullable().optional(),
  instagram_handle: z.string().nullable().optional(),
  company_name: z.string().nullable().optional(),
  source: z
    .enum([
      'META',
      'GOOGLE',
      'TIKTOK',
      'WEB',
      'WHATSAPP',
      'LINKEDIN',
      'REFERRAL',
      'OUTBOUND',
      'MANUAL',
    ])
    .default('META'),
  utm_campaign: z.string().nullable().optional(),
  external_lead_id: z.string().nullable().optional(),
  deal_title: z.string().nullable().optional(),
  amount_cents: z.number().int().nonnegative().default(0),
  channel: z.enum(['WHATSAPP', 'EMAIL', 'INSTAGRAM', 'WEBCHAT']).default('WHATSAPP'),
  initial_message: z.string().nullable().optional(),
});

const genericInboundSchema = z.object({
  channel: z.enum(['WHATSAPP', 'EMAIL', 'INSTAGRAM', 'WEBCHAT']).default('WHATSAPP'),
  from_name: z.string().min(1).default('Lead Entrante'),
  from_phone: z.string().nullable().optional(),
  from_email: z.string().email().nullable().optional(),
  from_handle: z.string().nullable().optional(),
  subject: z.string().nullable().optional(),
  body: z.string().min(1),
  external_message_id: z.string().nullable().optional(),
  source: z
    .enum([
      'META',
      'GOOGLE',
      'TIKTOK',
      'WEB',
      'WHATSAPP',
      'LINKEDIN',
      'REFERRAL',
      'OUTBOUND',
      'MANUAL',
    ])
    .optional(),
});

export const webhooksRoutes = new Hono<AppEnv>();

async function resolveTenantBySlug(db: D1Database, slug: string) {
  return db
    .prepare(
      `SELECT t.id, t.slug, t.currency, t.status,
              ts.lead_webhook_secret, ts.round_robin_enabled
       FROM tenants t
       LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
       WHERE lower(t.slug) = lower(?) AND t.status != 'suspended'`
    )
    .bind(slug.trim())
    .first<{
      id: string;
      slug: string;
      currency: string;
      status: string;
      lead_webhook_secret: string | null;
      round_robin_enabled: number | null;
    }>();
}

async function findContactByEmailOrPhone(
  db: D1Database,
  tenantId: string,
  email?: string | null,
  phone?: string | null
) {
  if (email?.trim()) {
    const byEmail = await db
      .prepare(
        `SELECT id, company_id, owner_id FROM contacts
         WHERE tenant_id = ? AND lower(email) = lower(?) AND deleted_at IS NULL LIMIT 1`
      )
      .bind(tenantId, email.trim())
      .first<{ id: string; company_id: string | null; owner_id: string | null }>();
    if (byEmail) return byEmail;
  }

  const digits = normalizePhoneDigits(phone);
  if (digits) {
    const suffix = digits.slice(-9);
    const byPhone = await db
      .prepare(
        `SELECT id, company_id, owner_id FROM contacts
         WHERE tenant_id = ? AND deleted_at IS NULL
           AND replace(replace(replace(replace(COALESCE(phone, ''), '+', ''), ' ', ''), '-', ''), '(', '') LIKE ?
         LIMIT 1`
      )
      .bind(tenantId, `%${suffix}`)
      .first<{ id: string; company_id: string | null; owner_id: string | null }>();
    if (byPhone) return byPhone;
  }

  return null;
}

async function upsertConversationAndInboundMessage(params: {
  db: D1Database;
  tenantId: string;
  contactId: string;
  companyId: string | null;
  dealId: string | null;
  assignedOwnerId: string | null;
  channel: 'WHATSAPP' | 'EMAIL' | 'INSTAGRAM' | 'WEBCHAT';
  externalThreadId: string | null;
  subject: string | null;
  body: string;
  externalMessageId: string | null;
}): Promise<{ conversationId: string; messageId: string }> {
  const existingConv = await params.db
    .prepare(
      `SELECT id FROM conversations
       WHERE tenant_id = ? AND contact_id = ? AND channel = ?
       ORDER BY last_message_at DESC LIMIT 1`
    )
    .bind(params.tenantId, params.contactId, params.channel)
    .first<{ id: string }>();

  const convId = existingConv?.id ?? createId('cnv');
  const msgId = createId('msg');
  const preview = params.body.trim().slice(0, 140);

  const stmts: D1PreparedStatement[] = [];
  if (!existingConv) {
    stmts.push(
      params.db
        .prepare(
          `INSERT INTO conversations (
             id, tenant_id, contact_id, company_id, deal_id, channel, external_thread_id,
             subject, status, assigned_to_user_id, unread_count, last_message_preview,
             last_message_at, last_inbound_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, 1, ?, datetime('now'), datetime('now'))`
        )
        .bind(
          convId,
          params.tenantId,
          params.contactId,
          params.companyId,
          params.dealId,
          params.channel,
          params.externalThreadId,
          params.subject,
          params.assignedOwnerId,
          preview
        )
    );
  } else {
    stmts.push(
      params.db
        .prepare(
          `UPDATE conversations
           SET status = 'open',
               unread_count = unread_count + 1,
               last_message_preview = ?,
               last_message_at = datetime('now'),
               last_inbound_at = datetime('now'),
               deal_id = COALESCE(deal_id, ?),
               subject = COALESCE(?, subject),
               updated_at = datetime('now')
           WHERE id = ? AND tenant_id = ?`
        )
        .bind(preview, params.dealId, params.subject, convId, params.tenantId)
    );
  }

  stmts.push(
    params.db
      .prepare(
        `INSERT INTO messages (
           id, tenant_id, conversation_id, direction, sender_type, body, subject,
           delivery_status, external_message_id
         ) VALUES (?, ?, ?, 'inbound', 'contact', ?, ?, 'received', ?)`
      )
      .bind(
        msgId,
        params.tenantId,
        convId,
        params.body.trim(),
        params.subject,
        params.externalMessageId
      )
  );

  await params.db.batch(stmts);
  return { conversationId: convId, messageId: msgId };
}

/**
 * 1. Webhook de captura automática de leads (Meta Lead Ads, TikTok, n8n, Make, Web Forms).
 * Autenticado por header X-Webhook-Secret en tiempo constante.
 */
webhooksRoutes.post('/leads/:tenant_slug', async (c) => {
  const slug = c.req.param('tenant_slug');
  const tenant = await resolveTenantBySlug(c.env.DB, slug);
  if (!tenant || !tenant.lead_webhook_secret) {
    return c.json({ error: 'Tenant o webhook no encontrado.' }, 404);
  }

  const providedSecret =
    c.req.header('X-Webhook-Secret')?.trim() || c.req.query('secret')?.trim() || '';
  if (
    !providedSecret ||
    !(await timingSafeEqualStrings(providedSecret, tenant.lead_webhook_secret))
  ) {
    apiLogger.warn('WEBHOOKS', 'INVALID_LEAD_WEBHOOK_SECRET', {
      tenant_id: tenant.id,
    });
    return c.json({ error: 'Secreto de webhook inválido.' }, 401);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = leadWebhookSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Payload de lead inválido.', details: parsed.error.flatten() },
      400
    );
  }

  const d = parsed.data;
  const existingContact = await findContactByEmailOrPhone(
    c.env.DB,
    tenant.id,
    d.email,
    d.phone
  );

  let contactId: string;
  let companyId: string | null = existingContact?.company_id ?? null;
  let ownerId: string | null = existingContact?.owner_id ?? null;
  let deduplicated = false;

  if (existingContact) {
    contactId = existingContact.id;
    deduplicated = true;
    await c.env.DB.prepare(
      `UPDATE contacts
       SET interest = COALESCE(?, interest),
           utm_campaign = COALESCE(?, utm_campaign),
           updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    )
      .bind(d.interest ?? null, d.utm_campaign ?? null, contactId, tenant.id)
      .run();
  } else {
    ownerId = await pickNextRoundRobinOwner(c.env.DB, tenant.id);

    if (d.company_name?.trim()) {
      const existingCmp = await c.env.DB.prepare(
        `SELECT id FROM companies WHERE tenant_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL LIMIT 1`
      )
        .bind(tenant.id, d.company_name.trim())
        .first<{ id: string }>();

      if (existingCmp) {
        companyId = existingCmp.id;
      } else {
        companyId = createId('cmp');
        await c.env.DB.prepare(
          `INSERT INTO companies (id, tenant_id, name, owner_id) VALUES (?, ?, ?, ?)`
        )
          .bind(companyId, tenant.id, d.company_name.trim(), ownerId)
          .run();
      }
    }

    contactId = createId('con');
    await c.env.DB.prepare(
      `INSERT INTO contacts (
         id, tenant_id, company_id, first_name, last_name, email, phone,
         instagram_handle, city, interest, lifecycle_stage, source, utm_campaign,
         external_lead_id, owner_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'lead', ?, ?, ?, ?)`
    )
      .bind(
        contactId,
        tenant.id,
        companyId,
        d.first_name.trim(),
        d.last_name.trim(),
        d.email?.trim().toLowerCase() || null,
        d.phone?.trim() || null,
        d.instagram_handle?.trim() || null,
        d.city?.trim() || null,
        d.interest?.trim() || null,
        d.source,
        d.utm_campaign?.trim() || null,
        d.external_lead_id?.trim() || null,
        ownerId
      )
      .run();
  }

  // Crear oportunidad automáticamente en la primera etapa del embudo por defecto
  let dealId: string | null = null;
  const firstStage = await c.env.DB.prepare(
    `SELECT ps.id AS stage_id, ps.pipeline_id
     FROM pipeline_stages ps
     JOIN pipelines p ON p.id = ps.pipeline_id AND p.tenant_id = ps.tenant_id
     WHERE ps.tenant_id = ? AND p.is_default = 1
     ORDER BY ps.position ASC
     LIMIT 1`
  )
    .bind(tenant.id)
    .first<{ stage_id: string; pipeline_id: string }>();

  if (firstStage && !deduplicated) {
    dealId = createId('dl');
    const title =
      d.deal_title?.trim() ||
      (d.interest?.trim()
        ? `${d.interest.trim()} · ${d.first_name.trim()}`
        : `Lead ${d.source} · ${d.first_name.trim()} ${d.last_name.trim()}`.trim());

    await c.env.DB.prepare(
      `INSERT INTO deals (
         id, tenant_id, pipeline_id, stage_id, company_id, primary_contact_id, owner_id,
         title, amount_cents, currency, position, status, source
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'open', ?)`
    )
      .bind(
        dealId,
        tenant.id,
        firstStage.pipeline_id,
        firstStage.stage_id,
        companyId,
        contactId,
        ownerId,
        title,
        d.amount_cents,
        tenant.currency,
        d.source
      )
      .run();
  }

  let conversationId: string | null = null;
  if (d.initial_message?.trim()) {
    const res = await upsertConversationAndInboundMessage({
      db: c.env.DB,
      tenantId: tenant.id,
      contactId,
      companyId,
      dealId,
      assignedOwnerId: ownerId,
      channel: d.channel,
      externalThreadId: d.phone?.trim() || d.email?.trim() || null,
      subject: d.channel === 'EMAIL' ? d.interest?.trim() || 'Consulta web' : null,
      body: d.initial_message.trim(),
      externalMessageId: null,
    });
    conversationId = res.conversationId;
  }

  apiLogger.info('WEBHOOKS', 'LEAD_INGESTED', {
    tenant_id: tenant.id,
    contact_id: contactId,
    deal_id: dealId,
    conversation_id: conversationId,
    assigned_owner_id: ownerId,
    deduplicated,
  });

  return c.json(
    {
      ok: true,
      deduplicated,
      contact_id: contactId,
      deal_id: dealId,
      conversation_id: conversationId,
      assigned_owner_id: ownerId,
    },
    deduplicated ? 200 : 201
  );
});

/**
 * 2A. Verificación oficial de Webhook Meta / WhatsApp Cloud API (GET).
 */
webhooksRoutes.get('/whatsapp/:tenant_slug', async (c) => {
  const slug = c.req.param('tenant_slug');
  const tenant = await resolveTenantBySlug(c.env.DB, slug);
  if (!tenant) return c.text('Tenant not found', 404);

  const mode = c.req.query('hub.mode');
  const token = c.req.query('hub.verify_token') || '';
  const challenge = c.req.query('hub.challenge') || '';

  const waChannel = await c.env.DB.prepare(
    `SELECT verify_token FROM tenant_channels WHERE tenant_id = ? AND channel = 'WHATSAPP'`
  )
    .bind(tenant.id)
    .first<{ verify_token: string }>();

  if (
    mode === 'subscribe' &&
    waChannel &&
    token &&
    (await timingSafeEqualStrings(token, waChannel.verify_token))
  ) {
    return c.text(challenge, 200);
  }
  return c.text('Forbidden', 403);
});

/**
 * 2B. Recepción de mensajes entrantes y acuses de lectura de WhatsApp Cloud API (POST).
 */
webhooksRoutes.post('/whatsapp/:tenant_slug', async (c) => {
  const slug = c.req.param('tenant_slug');
  const tenant = await resolveTenantBySlug(c.env.DB, slug);
  if (!tenant) return c.json({ error: 'Tenant no encontrado.' }, 404);

  const payload = (await c.req.json().catch(() => null)) as {
    entry?: Array<{
      changes?: Array<{
        value?: {
          contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
          messages?: Array<{
            id?: string;
            from?: string;
            type?: string;
            text?: { body?: string };
          }>;
          statuses?: Array<{
            id?: string;
            status?: string;
          }>;
        };
      }>;
    }>;
  } | null;

  if (!payload?.entry) {
    return c.json({ ok: true, processed: 0 });
  }

  let processedMessages = 0;
  let updatedStatuses = 0;

  for (const entry of payload.entry) {
    for (const change of entry.changes ?? []) {
      const val = change.value;
      if (!val) continue;

      // Actualizar estados de entrega (sent / delivered / read / failed)
      for (const st of val.statuses ?? []) {
        if (!st.id || !st.status) continue;
        const mapped =
          st.status === 'delivered' ||
          st.status === 'read' ||
          st.status === 'failed' ||
          st.status === 'sent'
            ? st.status
            : null;
        if (!mapped) continue;

        const res = await c.env.DB.prepare(
          `UPDATE messages SET delivery_status = ?
           WHERE tenant_id = ? AND external_message_id = ?`
        )
          .bind(mapped, tenant.id, st.id)
          .run();
        if ((res.meta.changes ?? 0) > 0) updatedStatuses++;
      }

      // Procesar mensajes entrantes
      const profileName = val.contacts?.[0]?.profile?.name?.trim() || 'Contacto WhatsApp';
      for (const msg of val.messages ?? []) {
        const from = msg.from?.trim();
        const text =
          msg.text?.body?.trim() ||
          (msg.type ? `[Mensaje ${msg.type}]` : '');
        if (!from || !text) continue;

        const formattedPhone = from.startsWith('+') ? from : `+${from}`;
        let existing = await findContactByEmailOrPhone(
          c.env.DB,
          tenant.id,
          null,
          formattedPhone
        );
        let contactId: string;
        let companyId: string | null = existing?.company_id ?? null;
        let ownerId: string | null = existing?.owner_id ?? null;

        if (existing) {
          contactId = existing.id;
        } else {
          ownerId = await pickNextRoundRobinOwner(c.env.DB, tenant.id);
          contactId = createId('con');
          const [firstName, ...rest] = profileName.split(/\s+/);
          await c.env.DB.prepare(
            `INSERT INTO contacts (
               id, tenant_id, first_name, last_name, phone, lifecycle_stage, source, owner_id
             ) VALUES (?, ?, ?, ?, ?, 'lead', 'WHATSAPP', ?)`
          )
            .bind(
              contactId,
              tenant.id,
              firstName || 'WhatsApp',
              rest.join(' '),
              formattedPhone,
              ownerId
            )
            .run();
        }

        await upsertConversationAndInboundMessage({
          db: c.env.DB,
          tenantId: tenant.id,
          contactId,
          companyId,
          dealId: null,
          assignedOwnerId: ownerId,
          channel: 'WHATSAPP',
          externalThreadId: formattedPhone,
          subject: null,
          body: text,
          externalMessageId: msg.id ?? null,
        });
        processedMessages++;
      }
    }
  }

  apiLogger.info('WEBHOOKS', 'WHATSAPP_WEBHOOK_PROCESSED', {
    tenant_id: tenant.id,
    processed_messages: processedMessages,
    updated_statuses: updatedStatuses,
  });

  return c.json({
    ok: true,
    processed_messages: processedMessages,
    updated_statuses: updatedStatuses,
  });
});

/**
 * 3. Webhook genérico entrante (Email, Instagram DM, Webchat, n8n/Make).
 */
webhooksRoutes.post('/inbound/:tenant_slug', async (c) => {
  const slug = c.req.param('tenant_slug');
  const tenant = await resolveTenantBySlug(c.env.DB, slug);
  if (!tenant) return c.json({ error: 'Tenant no encontrado.' }, 404);

  const body = await c.req.json().catch(() => null);
  const parsed = genericInboundSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Payload entrante inválido.', details: parsed.error.flatten() },
      400
    );
  }

  const d = parsed.data;
  const providedSecret = c.req.header('X-Webhook-Secret')?.trim() || '';

  const channelRow = await c.env.DB.prepare(
    `SELECT webhook_secret FROM tenant_channels WHERE tenant_id = ? AND channel = ?`
  )
    .bind(tenant.id, d.channel)
    .first<{ webhook_secret: string }>();

  const validChannelSecret =
    channelRow?.webhook_secret &&
    providedSecret &&
    (await timingSafeEqualStrings(providedSecret, channelRow.webhook_secret));
  const validLeadSecret =
    tenant.lead_webhook_secret &&
    providedSecret &&
    (await timingSafeEqualStrings(providedSecret, tenant.lead_webhook_secret));

  if (!validChannelSecret && !validLeadSecret) {
    return c.json({ error: 'Secreto de webhook inválido.' }, 401);
  }

  const existing = await findContactByEmailOrPhone(
    c.env.DB,
    tenant.id,
    d.from_email,
    d.from_phone
  );

  let contactId: string;
  let companyId: string | null = existing?.company_id ?? null;
  let ownerId: string | null = existing?.owner_id ?? null;

  if (existing) {
    contactId = existing.id;
  } else {
    ownerId = await pickNextRoundRobinOwner(c.env.DB, tenant.id);
    contactId = createId('con');
    const [firstName, ...rest] = d.from_name.trim().split(/\s+/);
    const inferredSource =
      d.source ??
      (d.channel === 'INSTAGRAM'
        ? 'META'
        : d.channel === 'WHATSAPP'
          ? 'WHATSAPP'
          : 'WEB');

    await c.env.DB.prepare(
      `INSERT INTO contacts (
         id, tenant_id, first_name, last_name, email, phone, instagram_handle,
         lifecycle_stage, source, owner_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'lead', ?, ?)`
    )
      .bind(
        contactId,
        tenant.id,
        firstName || 'Contacto',
        rest.join(' '),
        d.from_email?.trim().toLowerCase() || null,
        d.from_phone?.trim() || null,
        d.from_handle?.trim() || null,
        inferredSource,
        ownerId
      )
      .run();
  }

  const result = await upsertConversationAndInboundMessage({
    db: c.env.DB,
    tenantId: tenant.id,
    contactId,
    companyId,
    dealId: null,
    assignedOwnerId: ownerId,
    channel: d.channel,
    externalThreadId:
      d.from_phone?.trim() || d.from_email?.trim() || d.from_handle?.trim() || null,
    subject: d.subject?.trim() || null,
    body: d.body,
    externalMessageId: d.external_message_id ?? null,
  });

  return c.json(
    {
      ok: true,
      contact_id: contactId,
      conversation_id: result.conversationId,
      message_id: result.messageId,
    },
    201
  );
});

