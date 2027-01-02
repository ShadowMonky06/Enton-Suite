import { Hono } from 'hono';
import { z } from 'zod';
import { maybeRunAiPresellerReply } from '../../lib/ai-preseller';
import { decryptSecret, resolveSecretKeyMaterial } from '../../lib/crypto';
import {
  createId,
  normalizePhoneDigits,
  sha256Hex,
  timingSafeEqualStrings,
} from '../../lib/ids';
import {
  dispatchMetaCapiEvent,
  GrowthMetaIntegrationRow,
} from '../../lib/meta-growth';
import {
  buildBumpInboxVersionStmt,
  getSafeExecutionCtx,
  publishInboxRealtimeEvent,
} from '../../lib/inbox-sync';
import {
  fetchInstagramSenderProfile,
  parseMetaInstagramWebhookPayload,
} from '../../lib/instagram-meta';
import { apiLogger } from '../../lib/logger';
import { storeInboundMediaBytes } from '../../lib/media-storage';
import { dispatchTenantNotification } from '../../lib/notifications-engine';
import { pickNextRoundRobinOwner } from '../../lib/round-robin';
import { maybeSendOffHoursAutoReply } from '../../lib/sla-business-hours';
import {
  downloadMetaWhatsAppMedia,
  isMetaBsuid,
  MetaRawInboundMessage,
  normalizeE164Phone,
  normalizeWhatsAppUsername,
  parseMetaInboundMessage,
  verifyMetaWebhookSignature,
} from '../../lib/whatsapp-meta';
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
  amount_cents: z.number().int().min(0).max(100_000_000).default(0),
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
  phone?: string | null,
  whatsappBsuid?: string | null,
  whatsappUsername?: string | null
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

  const rawBsuid =
    whatsappBsuid?.trim() || (phone && isMetaBsuid(phone) ? phone.trim() : null);
  if (rawBsuid) {
    const byBsuid = await db
      .prepare(
        `SELECT id, company_id, owner_id FROM contacts
         WHERE tenant_id = ? AND deleted_at IS NULL
           AND (whatsapp_bsuid = ? OR phone = ?)
         LIMIT 1`
      )
      .bind(tenantId, rawBsuid, rawBsuid)
      .first<{ id: string; company_id: string | null; owner_id: string | null }>();
    if (byBsuid) return byBsuid;
  }

  const digits = phone && !isMetaBsuid(phone) ? normalizePhoneDigits(phone) : null;
  if (digits) {
    const suffix = digits.slice(-9);
    const byPhone = await db
      .prepare(
        `SELECT id, company_id, owner_id FROM contacts
         WHERE tenant_id = ? AND deleted_at IS NULL
           AND phone IS NOT NULL
           AND NOT (phone GLOB '[A-Za-z][A-Za-z].*')
           AND replace(replace(replace(replace(COALESCE(phone, ''), '+', ''), ' ', ''), '-', ''), '(', '') LIKE ?
         LIMIT 1`
      )
      .bind(tenantId, `%${suffix}`)
      .first<{ id: string; company_id: string | null; owner_id: string | null }>();
    if (byPhone) return byPhone;
  }

  const normUsername = normalizeWhatsAppUsername(whatsappUsername);
  if (normUsername) {
    const byUsername = await db
      .prepare(
        `SELECT id, company_id, owner_id FROM contacts
         WHERE tenant_id = ? AND deleted_at IS NULL
           AND lower(whatsapp_username) = lower(?)
         LIMIT 1`
      )
      .bind(tenantId, normUsername)
      .first<{ id: string; company_id: string | null; owner_id: string | null }>();
    if (byUsername) return byUsername;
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
  metadataJson?: string;
  attachmentMediaId?: string | null;
}): Promise<{ conversationId: string; messageId: string; deduplicated?: boolean }> {
  if (params.externalMessageId?.trim()) {
    const dupMsg = await params.db
      .prepare(
        `SELECT id, conversation_id FROM messages
         WHERE tenant_id = ? AND external_message_id = ?
         LIMIT 1`
      )
      .bind(params.tenantId, params.externalMessageId.trim())
      .first<{ id: string; conversation_id: string }>();
    if (dupMsg) {
      return {
        conversationId: dupMsg.conversation_id,
        messageId: dupMsg.id,
        deduplicated: true,
      };
    }
  }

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
             last_message_at, last_inbound_at, waiting_since, first_inbound_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, 1, ?, datetime('now'), datetime('now'), datetime('now'), datetime('now'))`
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
               waiting_since = COALESCE(waiting_since, datetime('now')),
               first_inbound_at = COALESCE(first_inbound_at, datetime('now')),
               external_thread_id = COALESCE(?, external_thread_id),
               deal_id = COALESCE(deal_id, ?),
               subject = COALESCE(?, subject),
               updated_at = datetime('now')
           WHERE id = ? AND tenant_id = ?`
        )
        .bind(
          preview,
          params.externalThreadId,
          params.dealId,
          params.subject,
          convId,
          params.tenantId
        )
    );
  }

  stmts.push(
    params.db
      .prepare(
        `INSERT INTO messages (
           id, tenant_id, conversation_id, direction, sender_type, body, subject,
           delivery_status, external_message_id, metadata_json, attachment_media_id
         ) VALUES (?, ?, ?, 'inbound', 'contact', ?, ?, 'received', ?, ?, ?)`
      )
      .bind(
        msgId,
        params.tenantId,
        convId,
        params.body.trim(),
        params.subject,
        params.externalMessageId,
        params.metadataJson ?? '{}',
        params.attachmentMediaId ?? null
      ),
    buildBumpInboxVersionStmt(params.db, params.tenantId)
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

  const sigHeader = c.req.header('X-Enton-Signature-256')?.trim() || '';
  const providedSecret = c.req.header('X-Webhook-Secret')?.trim() || '';
  const rawBody = await c.req.text();
  const validHmac =
    sigHeader
      ? await verifyMetaWebhookSignature(
          rawBody,
          sigHeader,
          tenant.lead_webhook_secret
        )
      : false;
  const validHeaderSecret =
    providedSecret
      ? await timingSafeEqualStrings(providedSecret, tenant.lead_webhook_secret)
      : false;

  if (!validHmac && !validHeaderSecret) {
    apiLogger.warn('WEBHOOKS', 'INVALID_LEAD_WEBHOOK_SECRET', {
      tenant_id: tenant.id,
    });
    return c.json({ error: 'Firma o secreto de webhook inválido.' }, 401);
  }

  let body: unknown = null;
  try {
    body = JSON.parse(rawBody);
  } catch {
    body = null;
  }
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
webhooksRoutes.get('/whatsapp', async (c) => {
  const expectedToken = c.env.META_WEBHOOK_VERIFY_TOKEN?.trim() || '';
  const mode = c.req.query('hub.mode');
  const token = c.req.query('hub.verify_token') || '';
  const challenge = c.req.query('hub.challenge') || '';

  if (
    expectedToken &&
    mode === 'subscribe' &&
    token &&
    (await timingSafeEqualStrings(token, expectedToken))
  ) {
    return c.text(challenge, 200);
  }
  return c.text('Forbidden', 403);
});

async function resolveTenantByMetaWhatsAppIds(
  db: D1Database,
  phoneNumberId?: string | null,
  wabaId?: string | null
) {
  const pid = phoneNumberId?.trim() || '';
  const wid = wabaId?.trim() || '';
  if (!pid && !wid) return null;

  const row = await db
    .prepare(
      `SELECT t.id, t.slug, t.currency, t.status,
              ts.lead_webhook_secret, ts.round_robin_enabled
       FROM tenant_channels tc
       JOIN tenants t ON t.id = tc.tenant_id
       LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
       WHERE tc.channel = 'WHATSAPP'
         AND t.status != 'suspended'
         AND (
           (? != '' AND tc.external_id = ?)
           OR (? != '' AND json_extract(tc.config_json, '$.waba_id') = ?)
         )
       ORDER BY CASE WHEN (? != '' AND tc.external_id = ?) THEN 0 ELSE 1 END
       LIMIT 1`
    )
    .bind(pid, pid, wid, wid, pid, pid)
    .first<{
      id: string;
      slug: string;
      currency: string;
      status: string;
      lead_webhook_secret: string | null;
      round_robin_enabled: number | null;
    }>();

  return row ?? null;
}

webhooksRoutes.post('/whatsapp', async (c) => {
  const rawBody = await c.req.text();
  const isProd = (c.env.APP_ENV ?? 'development') === 'production';
  const appSecret = c.env.META_APP_SECRET?.trim() || '';

  if (isProd && !appSecret) {
    apiLogger.warn('WEBHOOKS', 'GLOBAL_WHATSAPP_APP_SECRET_MISSING', {});
    return c.json(
      { error: 'META_APP_SECRET no configurado en producción.' },
      401
    );
  }

  if (appSecret) {
    const sigHeader = c.req.header('X-Hub-Signature-256');
    const validSig = await verifyMetaWebhookSignature(rawBody, sigHeader, appSecret);
    if (!validSig) {
      apiLogger.warn('WEBHOOKS', 'GLOBAL_WHATSAPP_INVALID_SIGNATURE', {});
      return c.json({ error: 'Firma X-Hub-Signature-256 inválida.' }, 401);
    }
  }

  let probe: {
    entry?: Array<{
      id?: string;
      changes?: Array<{
        value?: {
          metadata?: { phone_number_id?: string };
        };
      }>;
    }>;
  } = {};
  try {
    probe = JSON.parse(rawBody);
  } catch {
    return c.json({ error: 'Payload JSON inválido.' }, 400);
  }

  let phoneNumberId: string | null = null;
  let wabaId: string | null = null;
  for (const entry of probe.entry ?? []) {
    if (!wabaId && entry.id) wabaId = entry.id;
    for (const ch of entry.changes ?? []) {
      const pid = ch.value?.metadata?.phone_number_id;
      if (pid) {
        phoneNumberId = pid;
        break;
      }
    }
    if (phoneNumberId) break;
  }

  const tenant = await resolveTenantByMetaWhatsAppIds(
    c.env.DB,
    phoneNumberId,
    wabaId
  );
  if (!tenant) {
    apiLogger.info('WEBHOOKS', 'GLOBAL_WHATSAPP_UNMATCHED_CHANNEL', {
      phone_number_id: phoneNumberId,
      waba_id: wabaId,
    });
    return c.json({ ok: true, ignored: 'unmatched_channel' }, 200);
  }

  return processWhatsAppWebhook(c, tenant, rawBody, true);
});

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
 * 2B. Recepción oficial de mensajes entrantes y acuses de lectura de WhatsApp Cloud API (POST).
 * - Valida firma HMAC-SHA256 `X-Hub-Signature-256` cuando el tenant configuró App Secret.
 * - Deduplica reintentos de Meta por `wamid` (`external_message_id`).
 * - Parsea texto, botones, respuestas interactivas, imágenes, documentos, audio y ubicación.
 * - Propaga estados `sent` / `delivered` / `read` / `failed` y motivos de error de Meta.
 */
webhooksRoutes.post('/whatsapp/:tenant_slug', async (c) => {
  const slug = c.req.param('tenant_slug');
  const tenant = await resolveTenantBySlug(c.env.DB, slug);
  if (!tenant) return c.json({ error: 'Tenant no encontrado.' }, 404);

  const rawBody = await c.req.text();
  return processWhatsAppWebhook(c, tenant, rawBody, false);
});

async function processWhatsAppWebhook(
  c: import('hono').Context<AppEnv>,
  tenant: NonNullable<Awaited<ReturnType<typeof resolveTenantBySlug>>>,
  rawBody: string,
  signatureAlreadyVerified: boolean
) {
  const waChannel = await c.env.DB.prepare(
    `SELECT id, config_json FROM tenant_channels WHERE tenant_id = ? AND channel = 'WHATSAPP'`
  )
    .bind(tenant.id)
    .first<{ id: string; config_json: string }>();

  let waCfg: Record<string, string> = {};
  if (waChannel?.config_json) {
    try {
      waCfg = JSON.parse(waChannel.config_json) as Record<string, string>;
    } catch {
      waCfg = {};
    }
  }

  const keyMaterial = resolveSecretKeyMaterial(c.env);
  const waAccessToken = waCfg.access_token
    ? await decryptSecret(waCfg.access_token, keyMaterial).catch(() => null)
    : null;

  if (!signatureAlreadyVerified) {
    const isProd = (c.env.APP_ENV ?? 'development') === 'production';
    // En producción la firma X-Hub-Signature-256 es obligatoria (fail-closed)
    if (isProd && !waCfg.app_secret) {
      apiLogger.warn('WEBHOOKS', 'WHATSAPP_APP_SECRET_MISSING_IN_PROD', {
        tenant_id: tenant.id,
      });
      return c.json(
        { error: 'App Secret de WhatsApp requerido en producción para validar firma.' },
        401
      );
    }
    // Si el tenant configuró App Secret de Meta, exigir firma X-Hub-Signature-256 válida
    if (waCfg.app_secret) {
      let decryptedAppSecret: string | null = null;
      try {
        decryptedAppSecret = await decryptSecret(waCfg.app_secret, keyMaterial);
      } catch {
        decryptedAppSecret = null;
      }

      if (!decryptedAppSecret) {
        return c.json({ error: 'App Secret de WhatsApp no descifrable.' }, 500);
      }

      const sigHeader = c.req.header('X-Hub-Signature-256');
      const validSig = await verifyMetaWebhookSignature(
        rawBody,
        sigHeader,
        decryptedAppSecret
      );
      if (!validSig) {
        apiLogger.warn('WEBHOOKS', 'WHATSAPP_INVALID_SIGNATURE', {
          tenant_id: tenant.id,
        });
        return c.json({ error: 'Firma X-Hub-Signature-256 inválida.' }, 401);
      }
    }
  }

  let payload: {
    object?: string;
    entry?: Array<{
      id?: string;
      changes?: Array<{
        field?: string;
        value?: {
          contacts?: Array<{
            profile?: { name?: string; username?: string };
            username?: string;
            wa_id?: string;
            user_id?: string;
            parent_user_id?: string;
          }>;
          messages?: MetaRawInboundMessage[];
          statuses?: Array<{
            id?: string;
            status?: string;
            errors?: Array<{
              code?: number;
              title?: string;
              message?: string;
              error_data?: { details?: string };
            }>;
          }>;
        };
      }>;
    }>;
  } | null = null;

  try {
    payload = JSON.parse(rawBody);
  } catch {
    return c.json({ error: 'JSON de webhook inválido.' }, 400);
  }

  if (!payload?.entry) {
    return c.json({ ok: true, processed_messages: 0, updated_statuses: 0 });
  }

  let processedMessages = 0;
  let deduplicatedMessages = 0;
  let updatedStatuses = 0;
  let rawMessagesCount = 0;
  let rawStatusesCount = 0;
  const entryIds: string[] = [];
  const fieldsSeen = new Set<string>();
  const valueKeysSeen = new Set<string>();
  const msgTypesSeen = new Set<string>();
  const skippedReasons: string[] = [];
  const touchedStatusConvs = new Map<string, string | null>();
  const inboundRealtimeEvents: Array<{
    conversation_id: string;
    assigned_to_user_id: string | null;
    preview: string;
    contact_name: string;
  }> = [];
  const contactDiag = {
    has_wa_id: false,
    has_from: false,
    has_user_id: false,
    has_from_user_id: false,
    has_username: false,
    sample_country_prefix: null as string | null,
  };

  for (const entry of payload.entry) {
    if (entry.id) entryIds.push(String(entry.id));
    for (const change of entry.changes ?? []) {
      if (change.field) fieldsSeen.add(String(change.field));
      const val = change.value;
      if (!val) continue;
      for (const k of Object.keys(val)) valueKeysSeen.add(k);
      rawMessagesCount += val.messages?.length ?? 0;
      rawStatusesCount += val.statuses?.length ?? 0;

      // Actualizar estados de entrega (delivered / read / failed) omitiendo `sent`
      // (los mensajes salientes ya nacen en `sent`, ahorrando lecturas D1 y ~30% de RPCs DO en Plan Free)
      for (const st of val.statuses ?? []) {
        if (!st.id || !st.status) continue;
        const mapped =
          st.status === 'delivered' ||
          st.status === 'read' ||
          st.status === 'failed'
            ? st.status
            : null;
        if (!mapped) continue;

        const firstErr = st.errors?.[0];
        const errDetail = firstErr?.error_data?.details?.trim();
        const metaErr =
          mapped === 'failed' && firstErr
            ? `[Meta ${firstErr.code ?? ''}] ${
                firstErr.title || firstErr.message || 'Error de entrega'
              }${errDetail ? ` — ${errDetail}` : ''}`.trim()
            : null;

        const targetMsg = await c.env.DB.prepare(
          `SELECT m.id, m.conversation_id, m.delivery_status, cv.assigned_to_user_id
           FROM messages m
           JOIN conversations cv ON cv.id = m.conversation_id AND cv.tenant_id = m.tenant_id
           WHERE m.tenant_id = ? AND m.external_message_id = ?
           LIMIT 1`
        )
          .bind(tenant.id, st.id)
          .first<{
            id: string;
            conversation_id: string;
            delivery_status: string;
            assigned_to_user_id: string | null;
          }>();

        if (!targetMsg) continue;
        // Guardia monotónica (sent < delivered < read) para ahorrar D1 writes y RPCs DO
        // cuando Meta entrega webhooks duplicados o fuera de orden.
        if (targetMsg.delivery_status === mapped && !metaErr) continue;
        if (targetMsg.delivery_status === 'read' && mapped === 'delivered') continue;
        if (targetMsg.delivery_status === 'read' && mapped === 'failed' && !metaErr) continue;

        const res = await c.env.DB.prepare(
          `UPDATE messages
           SET delivery_status = ?,
               error_message = COALESCE(?, error_message)
           WHERE id = ? AND tenant_id = ?`
        )
          .bind(mapped, metaErr, targetMsg.id, tenant.id)
          .run();
        if ((res.meta.changes ?? 0) > 0) {
          updatedStatuses++;
          touchedStatusConvs.set(
            targetMsg.conversation_id,
            targetMsg.assigned_to_user_id ?? null
          );
        }
      }

      // Mapa wa_id / user_id / parent_user_id -> perfil completo (nombre, teléfono E.164, @username y BSUID)
      type MetaContactEntry = {
        name?: string;
        username?: string;
        wa_id?: string;
        user_id?: string;
        parent_user_id?: string;
      };
      const contactMetaByKey = new Map<string, MetaContactEntry>();
      const contactEntries: MetaContactEntry[] = [];
      for (const ct of val.contacts ?? []) {
        const entry: MetaContactEntry = {
          name: ct.profile?.name?.trim() || undefined,
          username:
            normalizeWhatsAppUsername(ct.profile?.username || ct.username) ||
            undefined,
          wa_id: ct.wa_id?.trim() || undefined,
          user_id: ct.user_id?.trim() || undefined,
          parent_user_id: ct.parent_user_id?.trim() || undefined,
        };
        contactEntries.push(entry);
        if (entry.wa_id) contactMetaByKey.set(entry.wa_id, entry);
        if (entry.user_id) contactMetaByKey.set(entry.user_id, entry);
        if (entry.parent_user_id) contactMetaByKey.set(entry.parent_user_id, entry);
      }
      const singleContactFallback =
        contactEntries.length === 1 ? contactEntries[0] : undefined;
      const fallbackProfileName =
        contactEntries[0]?.name || 'Contacto WhatsApp';

      // Procesar mensajes entrantes con soporte E.164 + @username + BSUID (2026+), multimedia/interactivo, referral CTWA e idempotencia
      for (const msg of val.messages ?? []) {
        if (msg.type) msgTypesSeen.add(String(msg.type));

        // Manejar evento del sistema Meta `user_changed_user_id` (rotación de BSUID sin romper hilo)
        if (
          msg.type === 'system' &&
          msg.system?.type === 'user_changed_user_id' &&
          msg.system.previous_user_id?.trim() &&
          msg.system.user_id?.trim()
        ) {
          const prevBsuid = msg.system.previous_user_id.trim();
          const nextBsuid = msg.system.user_id.trim();
          await c.env.DB.batch([
            c.env.DB.prepare(
              `UPDATE contacts
               SET whatsapp_bsuid = ?, updated_at = datetime('now')
               WHERE tenant_id = ? AND (whatsapp_bsuid = ? OR phone = ?)`
            ).bind(nextBsuid, tenant.id, prevBsuid, prevBsuid),
            c.env.DB.prepare(
              `UPDATE conversations
               SET external_thread_id = ?, updated_at = datetime('now')
               WHERE tenant_id = ? AND channel = 'WHATSAPP' AND external_thread_id = ?`
            ).bind(nextBsuid, tenant.id, prevBsuid),
          ]);
          continue;
        }

        const msgFrom = msg.from?.trim() || '';
        const msgFromUserId = msg.from_user_id?.trim() || '';
        const msgFromParentUserId = msg.from_parent_user_id?.trim() || '';

        const matchedCt =
          (msgFrom && contactMetaByKey.get(msgFrom)) ||
          (msgFromUserId && contactMetaByKey.get(msgFromUserId)) ||
          (msgFromParentUserId && contactMetaByKey.get(msgFromParentUserId)) ||
          singleContactFallback;

        // Registrar diagnóstico sin secretos de los campos de identidad enviados por Meta
        if (matchedCt?.wa_id && !isMetaBsuid(matchedCt.wa_id)) {
          contactDiag.has_wa_id = true;
        }
        if (msgFrom && !isMetaBsuid(msgFrom)) {
          contactDiag.has_from = true;
        }
        if (matchedCt?.user_id || matchedCt?.parent_user_id) {
          contactDiag.has_user_id = true;
        }
        if (msgFromUserId || msgFromParentUserId) {
          contactDiag.has_from_user_id = true;
        }
        if (matchedCt?.username || msg.from_username) {
          contactDiag.has_username = true;
        }
        if (!contactDiag.sample_country_prefix) {
          const bsuidSample =
            msgFromUserId || matchedCt?.user_id || (isMetaBsuid(msgFrom) ? msgFrom : '');
          if (bsuidSample && bsuidSample.includes('.')) {
            contactDiag.sample_country_prefix = bsuidSample.split('.')[0].toUpperCase();
          }
        }

        // Reacción entrante de WhatsApp sobre un mensaje existente: anexarla en `metadata_json.reactions`
        if (msg.type === 'reaction' && msg.reaction?.message_id?.trim()) {
          const reactedTarget = await c.env.DB.prepare(
            `SELECT m.id, m.conversation_id, m.metadata_json, cv.assigned_to_user_id
             FROM messages m
             JOIN conversations cv ON cv.id = m.conversation_id AND cv.tenant_id = m.tenant_id
             WHERE m.tenant_id = ? AND m.external_message_id = ?
             LIMIT 1`
          )
            .bind(tenant.id, msg.reaction.message_id.trim())
            .first<{
              id: string;
              conversation_id: string;
              metadata_json: string | null;
              assigned_to_user_id: string | null;
            }>();

          if (reactedTarget) {
            let metaObj: Record<string, unknown> = {};
            try {
              metaObj = JSON.parse(reactedTarget.metadata_json || '{}') as Record<
                string,
                unknown
              >;
            } catch {
              metaObj = {};
            }
            const prevReactions = Array.isArray(metaObj.reactions)
              ? (metaObj.reactions as Array<{
                  emoji: string;
                  actor: 'agent' | 'contact';
                  actor_id: string;
                  actor_name?: string;
                  ts?: string;
                }>)
              : [];
            const actorKey =
              msgFrom || msgFromUserId || matchedCt?.user_id || 'contact';
            const nextEmoji = (msg.reaction.emoji || '').trim();
            const filtered = prevReactions.filter(
              (r) => !(r.actor === 'contact' && r.actor_id === actorKey)
            );
            const nextReactions = nextEmoji
              ? [
                  ...filtered,
                  {
                    emoji: nextEmoji,
                    actor: 'contact' as const,
                    actor_id: actorKey,
                    actor_name: matchedCt?.name || fallbackProfileName,
                    ts: new Date().toISOString(),
                  },
                ]
              : filtered;

            await c.env.DB.prepare(
              `UPDATE messages SET metadata_json = ? WHERE id = ? AND tenant_id = ?`
            )
              .bind(
                JSON.stringify({ ...metaObj, reactions: nextReactions }),
                reactedTarget.id,
                tenant.id
              )
              .run();

            updatedStatuses++;
            touchedStatusConvs.set(
              reactedTarget.conversation_id,
              reactedTarget.assigned_to_user_id ?? null
            );
            continue;
          }
        }

        // Separar limpiamente: 1) teléfono real E.164 con código de país, 2) @usuario WhatsApp, 3) BSUID Meta
        const rawPhoneCandidate =
          (msgFrom && !isMetaBsuid(msgFrom) ? msgFrom : null) ||
          (matchedCt?.wa_id && !isMetaBsuid(matchedCt.wa_id)
            ? matchedCt.wa_id
            : null);
        const normalizedPhone = normalizeE164Phone(rawPhoneCandidate);

        const waBsuid =
          (msgFromUserId && isMetaBsuid(msgFromUserId) ? msgFromUserId : null) ||
          (matchedCt?.user_id && isMetaBsuid(matchedCt.user_id)
            ? matchedCt.user_id
            : null) ||
          (msgFrom && isMetaBsuid(msgFrom) ? msgFrom : null) ||
          (matchedCt?.wa_id && isMetaBsuid(matchedCt.wa_id)
            ? matchedCt.wa_id
            : null) ||
          (msgFromParentUserId && isMetaBsuid(msgFromParentUserId)
            ? msgFromParentUserId
            : null) ||
          (matchedCt?.parent_user_id && isMetaBsuid(matchedCt.parent_user_id)
            ? matchedCt.parent_user_id
            : null) ||
          msgFromUserId ||
          matchedCt?.user_id ||
          null;

        const waUsername = normalizeWhatsAppUsername(
          matchedCt?.username || msg.from_username || null
        );

        const externalThreadId =
          normalizedPhone ||
          waBsuid ||
          (waUsername ? `@${waUsername}` : null);

        const parsedMsg = parseMetaInboundMessage(msg);
        if (!externalThreadId) {
          skippedReasons.push('missing_from');
          continue;
        }
        if (!parsedMsg) {
          skippedReasons.push(`null_parsed_${msg.type ?? 'unknown'}`);
          continue;
        }

        const ctwaClid = msg.referral?.ctwa_clid?.trim() || null;
        const ctwaAdId = msg.referral?.source_id?.trim() || null;
        const ctwaHeadline = msg.referral?.headline?.trim() || null;
        const ctwaSourceUrl = msg.referral?.source_url?.trim() || null;
        const hasReferral = Boolean(ctwaClid || ctwaAdId);

        const profileName = matchedCt?.name || fallbackProfileName;
        const existing = await findContactByEmailOrPhone(
          c.env.DB,
          tenant.id,
          null,
          normalizedPhone,
          waBsuid,
          waUsername
        );
        let contactId: string;
        const companyId: string | null = existing?.company_id ?? null;
        let ownerId: string | null = existing?.owner_id ?? null;

        if (existing) {
          contactId = existing.id;
          // Enriquecer siempre teléfono E.164, @usuario y BSUID (y capturar ctwa_clid si viene del anuncio)
          await c.env.DB.prepare(
            `UPDATE contacts
             SET phone = CASE
                   WHEN ? IS NOT NULL THEN ?
                   WHEN phone IS NOT NULL AND phone GLOB '[A-Za-z][A-Za-z].*' THEN NULL
                   ELSE phone
                 END,
                 whatsapp_username = COALESCE(?, whatsapp_username),
                 whatsapp_bsuid = COALESCE(?, whatsapp_bsuid),
                 ctwa_clid = COALESCE(?, ctwa_clid),
                 ctwa_ad_id = COALESCE(?, ctwa_ad_id),
                 ctwa_headline = COALESCE(?, ctwa_headline),
                 ctwa_source_url = COALESCE(?, ctwa_source_url),
                 ctwa_captured_at = CASE WHEN ? = 1 THEN datetime('now') ELSE ctwa_captured_at END,
                 source = CASE WHEN ? = 1 AND source IN ('WHATSAPP', 'MANUAL') THEN 'META' ELSE source END,
                 utm_campaign = CASE WHEN ? = 1 THEN COALESCE(?, utm_campaign) ELSE utm_campaign END,
                 external_lead_id = CASE WHEN ? = 1 THEN COALESCE(?, external_lead_id) ELSE external_lead_id END,
                 updated_at = datetime('now')
             WHERE id = ? AND tenant_id = ?`
          )
            .bind(
              normalizedPhone,
              normalizedPhone,
              waUsername,
              waBsuid,
              ctwaClid,
              ctwaAdId,
              ctwaHeadline,
              ctwaSourceUrl,
              hasReferral ? 1 : 0,
              hasReferral ? 1 : 0,
              hasReferral ? 1 : 0,
              ctwaHeadline,
              hasReferral ? 1 : 0,
              ctwaAdId,
              contactId,
              tenant.id
            )
            .run();
        } else {
          ownerId = await pickNextRoundRobinOwner(c.env.DB, tenant.id);
          contactId = createId('con');
          const [firstName, ...rest] = profileName.split(/\s+/);
          await c.env.DB.prepare(
            `INSERT INTO contacts (
               id, tenant_id, first_name, last_name, phone, whatsapp_username, whatsapp_bsuid,
               lifecycle_stage, source, utm_campaign, external_lead_id, ctwa_clid, ctwa_ad_id,
               ctwa_headline, ctwa_source_url, ctwa_captured_at, owner_id
             ) VALUES (?, ?, ?, ?, ?, ?, ?, 'lead', ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN datetime('now') ELSE NULL END, ?)`
          )
            .bind(
              contactId,
              tenant.id,
              firstName || 'WhatsApp',
              rest.join(' '),
              normalizedPhone,
              waUsername,
              waBsuid,
              hasReferral ? 'META' : 'WHATSAPP',
              ctwaHeadline,
              ctwaAdId,
              ctwaClid,
              ctwaAdId,
              ctwaHeadline,
              ctwaSourceUrl,
              hasReferral ? 1 : 0,
              ownerId
            )
            .run();
        }

        // Si el mensaje trae sticker, imagen, video, audio o documento, descargarlo desde Meta hacia R2/D1
        let inboundMediaId: string | null = null;
        const metaMediaId =
          typeof parsedMsg.metadata.media_id === 'string'
            ? parsedMsg.metadata.media_id
            : null;
        if (metaMediaId && waAccessToken) {
          const alreadyExists = msg.id?.trim()
            ? await c.env.DB.prepare(
                `SELECT id FROM messages WHERE tenant_id = ? AND external_message_id = ? LIMIT 1`
              )
                .bind(tenant.id, msg.id.trim())
                .first()
            : null;

          if (!alreadyExists) {
            const downloaded = await downloadMetaWhatsAppMedia({
              mediaId: metaMediaId,
              accessToken: waAccessToken,
            });
            if (downloaded.ok && downloaded.bytes && downloaded.contentType) {
              const waType = String(parsedMsg.metadata.wa_type || 'archivo');
              const suggestedName =
                typeof parsedMsg.metadata.filename === 'string' &&
                parsedMsg.metadata.filename.trim()
                  ? parsedMsg.metadata.filename.trim()
                  : waType === 'sticker'
                    ? 'sticker.webp'
                    : `${waType}-${metaMediaId.slice(-6)}`;
              inboundMediaId = await storeInboundMediaBytes({
                db: c.env.DB,
                mediaBucket: c.env.MEDIA,
                mediaId: createId('med'),
                tenantId: tenant.id,
                bytes: downloaded.bytes,
                contentType: downloaded.contentType,
                filename: suggestedName,
              }).catch(() => null);
            }
          }
        }

        // Hidratar mensaje citado si el contacto respondió citando un mensaje previo (`msg.context.id`)
        if (msg.context?.id?.trim()) {
          const quotedMsg = await c.env.DB.prepare(
            `SELECT id, body, sender_type
             FROM messages
             WHERE tenant_id = ? AND external_message_id = ?
             LIMIT 1`
          )
            .bind(tenant.id, msg.context.id.trim())
            .first<{ id: string; body: string; sender_type: string }>();
          if (quotedMsg) {
            parsedMsg.metadata.reply_to = {
              id: quotedMsg.id,
              body: (quotedMsg.body || '').trim().slice(0, 140),
              sender_type: quotedMsg.sender_type,
            };
          }
        }

        const upserted = await upsertConversationAndInboundMessage({
          db: c.env.DB,
          tenantId: tenant.id,
          contactId,
          companyId,
          dealId: null,
          assignedOwnerId: ownerId,
          channel: 'WHATSAPP',
          externalThreadId,
          subject: null,
          body: parsedMsg.body,
          externalMessageId: msg.id ?? null,
          metadataJson: JSON.stringify(parsedMsg.metadata),
          attachmentMediaId: inboundMediaId,
        });
        if (inboundMediaId && !upserted.deduplicated) {
          await c.env.DB.prepare(
            `UPDATE media_files SET entity_type = 'message', entity_id = ? WHERE id = ? AND tenant_id = ?`
          )
            .bind(upserted.messageId, inboundMediaId, tenant.id)
            .run();
        }
        if (upserted.deduplicated) {
          deduplicatedMessages++;
        } else {
          processedMessages++;
          inboundRealtimeEvents.push({
            conversation_id: upserted.conversationId,
            assigned_to_user_id: ownerId,
            preview: parsedMsg.body.trim().slice(0, 140),
            contact_name: profileName,
          });
          const aiPreReply = await maybeRunAiPresellerReply({
            env: c.env,
            ctx: getSafeExecutionCtx(c),
            tenantId: tenant.id,
            conversationId: upserted.conversationId,
            channel: 'WHATSAPP',
            incomingText: parsedMsg.body,
            contactName: profileName,
            recipientPhone: externalThreadId,
            externalThreadId,
          }).catch(() => ({ handled: false }));
          if (!aiPreReply.handled) {
            await maybeSendOffHoursAutoReply({
              env: c.env,
              ctx: getSafeExecutionCtx(c),
              tenantId: tenant.id,
              conversationId: upserted.conversationId,
              channel: 'WHATSAPP',
              recipientPhone: externalThreadId,
              externalThreadId,
            }).catch(() => undefined);
          }
          await dispatchTenantNotification({
            env: c.env,
            ctx: getSafeExecutionCtx(c),
            tenantId: tenant.id,
            category: 'inbox_message',
            title: `Nuevo WhatsApp de ${profileName || 'Lead'}`,
            body: parsedMsg.body.trim().slice(0, 180),
            actionUrl: `/inbox?conv=${upserted.conversationId}`,
            entityType: 'conversation',
            entityId: upserted.conversationId,
            assignedToUserId: ownerId,
          }).catch(() => undefined);
        }
      }
    }
  }

  // Optimización de escrituras D1: actualizar `last_webhook_at` + diagnóstico sin secretos
  // si llegó un mensaje real o han pasado >= 5 min desde la última marca (ahorra >95% de writes en campañas)
  const postStmts: D1PreparedStatement[] = [];
  if (waChannel) {
    const prevWebhookMs = waCfg.last_webhook_at
      ? Date.parse(waCfg.last_webhook_at)
      : NaN;
    const shouldRefreshStamp =
      rawMessagesCount > 0 ||
      processedMessages > 0 ||
      !Number.isFinite(prevWebhookMs) ||
      Date.now() - prevWebhookMs >= 5 * 60 * 1000;
    if (shouldRefreshStamp) {
      const nowIso = new Date().toISOString();
      const prevDiag =
        typeof (waCfg as Record<string, unknown>).last_webhook_diagnostic ===
        'object'
          ? ((waCfg as Record<string, unknown>).last_webhook_diagnostic as Record<
              string,
              unknown
            >)
          : null;
      const nextDiag =
        rawMessagesCount > 0 || !prevDiag
          ? {
              received_at: nowIso,
              fields: Array.from(fieldsSeen),
              raw_messages_count: rawMessagesCount,
              raw_statuses_count: rawStatusesCount,
              msg_types: Array.from(msgTypesSeen),
              contact_fields_seen: contactDiag,
              skipped_reasons: skippedReasons.slice(0, 10),
            }
          : {
              ...prevDiag,
              received_at: nowIso,
              raw_statuses_count: rawStatusesCount,
            };
      const nextCfg = {
        ...waCfg,
        last_webhook_at: nowIso,
        last_webhook_diagnostic: nextDiag,
      };
      postStmts.push(
        c.env.DB.prepare(
          `UPDATE tenant_channels SET config_json = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`
        ).bind(JSON.stringify(nextCfg), waChannel.id, tenant.id)
      );
    }
  }
  if (updatedStatuses > 0) {
    for (const touchedConvId of touchedStatusConvs.keys()) {
      postStmts.push(
        c.env.DB.prepare(
          `UPDATE conversations SET updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`
        ).bind(touchedConvId, tenant.id)
      );
    }
    postStmts.push(buildBumpInboxVersionStmt(c.env.DB, tenant.id));
  }
  if (postStmts.length > 0) {
    await c.env.DB.batch(postStmts);
  }

  // Push en tiempo real (<100 ms) al Durable Object del tenant
  const execCtx = getSafeExecutionCtx(c);
  for (const ev of inboundRealtimeEvents) {
    publishInboxRealtimeEvent(c.env, execCtx, tenant.id, {
      type: 'message_inbound',
      conversation_id: ev.conversation_id,
      assigned_to_user_id: ev.assigned_to_user_id,
      preview: ev.preview,
      contact_name: ev.contact_name,
      channel: 'WHATSAPP',
    });
  }
  for (const [touchedConvId, assignedUserId] of touchedStatusConvs.entries()) {
    publishInboxRealtimeEvent(c.env, execCtx, tenant.id, {
      type: 'status_update',
      conversation_id: touchedConvId,
      assigned_to_user_id: assignedUserId,
      channel: 'WHATSAPP',
    });
  }

  apiLogger.info('WEBHOOKS', 'WHATSAPP_WEBHOOK_PROCESSED', {
    tenant_id: tenant.id,
    object: payload.object ?? null,
    entry_ids: entryIds,
    fields: Array.from(fieldsSeen),
    value_keys: Array.from(valueKeysSeen),
    raw_messages_count: rawMessagesCount,
    raw_statuses_count: rawStatusesCount,
    msg_types: Array.from(msgTypesSeen),
    skipped_reasons: skippedReasons,
    processed_messages: processedMessages,
    deduplicated_messages: deduplicatedMessages,
    updated_statuses: updatedStatuses,
  });

  return c.json({
    ok: true,
    processed_messages: processedMessages,
    deduplicated_messages: deduplicatedMessages,
    updated_statuses: updatedStatuses,
  });
}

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

  if (!result.deduplicated) {
    publishInboxRealtimeEvent(c.env, getSafeExecutionCtx(c), tenant.id, {
      type: 'message_inbound',
      conversation_id: result.conversationId,
      assigned_to_user_id: ownerId,
      preview: d.body.trim().slice(0, 140),
      contact_name: d.from_name,
      channel: d.channel,
    });
    const aiPreReply = await maybeRunAiPresellerReply({
      env: c.env,
      ctx: getSafeExecutionCtx(c),
      tenantId: tenant.id,
      conversationId: result.conversationId,
      channel: d.channel,
      incomingText: d.body,
      contactName: d.from_name,
      recipientPhone: d.from_phone?.trim() || null,
      recipientEmail: d.from_email?.trim() || null,
      externalThreadId:
        d.from_phone?.trim() || d.from_email?.trim() || d.from_handle?.trim() || null,
      subject: d.subject?.trim() || null,
    }).catch(() => ({ handled: false }));
    if (!aiPreReply.handled) {
      await maybeSendOffHoursAutoReply({
        env: c.env,
        ctx: getSafeExecutionCtx(c),
        tenantId: tenant.id,
        conversationId: result.conversationId,
        channel: d.channel,
        recipientPhone: d.from_phone?.trim() || null,
        recipientEmail: d.from_email?.trim() || null,
        externalThreadId:
          d.from_phone?.trim() || d.from_email?.trim() || d.from_handle?.trim() || null,
        subject: d.subject?.trim() || null,
      }).catch(() => undefined);
    }
    await dispatchTenantNotification({
      env: c.env,
      ctx: getSafeExecutionCtx(c),
      tenantId: tenant.id,
      category: 'inbox_message',
      title: `Nuevo mensaje de ${d.from_name} (${d.channel})`,
      body: d.body.trim().slice(0, 180),
      actionUrl: `/inbox?conv=${result.conversationId}`,
      entityType: 'conversation',
      entityId: result.conversationId,
      assignedToUserId: ownerId,
    }).catch(() => undefined);
  }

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

const growthOrderWebhookSchema = z.object({
  order_id: z.string().min(1).max(120),
  channel: z
    .string()
    .min(2)
    .max(30)
    .default('WEB')
    .transform((v) => v.trim().toUpperCase()),
  total_amount: z.number().min(0).max(1_000_000),
  currency: z.string().min(3).max(5).optional(),
  event_time: z.string().optional(),
  customer_email: z.string().email().nullable().optional(),
  customer_phone: z.string().max(40).nullable().optional(),
  ad_id: z.string().max(100).nullable().optional(),
  items: z
    .array(
      z.object({
        sku: z.string().min(1).max(60),
        product_name: z.string().min(1).max(140),
        quantity: z.number().int().min(1).max(10_000).default(1),
        unit_price: z.number().min(0).max(1_000_000),
        unit_cost: z.number().min(0).max(1_000_000).optional().default(0),
        shipping_cost: z.number().min(0).max(100_000).optional().default(0),
        commission_cost: z.number().min(0).max(100_000).optional().default(0),
      })
    )
    .max(50)
    .optional()
    .default([]),
});

/**
 * 5. Webhook de Pedidos de Tienda Externa para EntonGrowth (Shopify / WooCommerce / Tiendanube / API propia).
 * Permite operar EntonGrowth 100% independiente sin CRM: deduplica pedidos, despacha Purchase a Meta CAPI
 * si está conectado y actualiza rentabilidad por SKU/canal automáticamente.
 */
webhooksRoutes.post('/growth-orders/:tenant_slug', async (c) => {
  const slug = c.req.param('tenant_slug');
  const tenant = await resolveTenantBySlug(c.env.DB, slug);
  if (!tenant || !tenant.lead_webhook_secret) {
    return c.json({ error: 'Empresa o webhook no encontrado.' }, 404);
  }

  const rawBody = await c.req.text();
  const sigHeader = c.req.header('X-Enton-Signature-256')?.trim() || '';
  const providedSecret = c.req.header('X-Webhook-Secret')?.trim() || '';
  const validHmac =
    sigHeader
      ? await verifyMetaWebhookSignature(
          rawBody,
          sigHeader,
          tenant.lead_webhook_secret
        )
      : false;
  const validHeaderSecret =
    providedSecret
      ? await timingSafeEqualStrings(providedSecret, tenant.lead_webhook_secret)
      : false;

  if (!validHmac && !validHeaderSecret) {
    apiLogger.warn('WEBHOOKS', 'INVALID_GROWTH_ORDER_WEBHOOK_SECRET', {
      tenant_id: tenant.id,
    });
    return c.json({ error: 'Firma o secreto de webhook inválido.' }, 401);
  }

  let body: unknown = null;
  try {
    body = JSON.parse(rawBody);
  } catch {
    body = null;
  }
  const parsed = growthOrderWebhookSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: 'Payload de pedido inválido.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const d = parsed.data;
  const eventId = `ext_order_${d.order_id.trim()}`;
  const dup = await c.env.DB.prepare(
    `SELECT id FROM growth_capi_events WHERE tenant_id = ? AND event_id = ? LIMIT 1`
  )
    .bind(tenant.id, eventId)
    .first<{ id: string }>();

  if (dup) {
    return c.json({
      ok: true,
      deduplicated: true,
      event_id: eventId,
    });
  }

  const eventTime = d.event_time?.trim() || new Date().toISOString();
  const periodLabel = eventTime.slice(0, 7);
  const currency = (d.currency || tenant.currency || 'PEN').toUpperCase();
  const emailHash = d.customer_email?.trim()
    ? await sha256Hex(d.customer_email.trim().toLowerCase())
    : null;
  const phoneDigits = d.customer_phone
    ? normalizePhoneDigits(d.customer_phone)
    : null;
  const phoneHash = phoneDigits ? await sha256Hex(phoneDigits) : null;

  // Calcular puntaje EMQ realista según parámetros del cliente recibidos
  let emq = 5.5;
  if (emailHash) emq += 1.8;
  if (phoneHash) emq += 1.6;
  if (d.ad_id?.trim()) emq += 0.6;
  emq = Math.min(9.8, Math.round(emq * 10) / 10);

  let deliveryStatus = 'pending';
  let fbtraceId: string | null = null;
  let metaError: string | null = null;

  const metaCfg = await c.env.DB.prepare(
    `SELECT * FROM growth_meta_integrations WHERE tenant_id = ?`
  )
    .bind(tenant.id)
    .first<GrowthMetaIntegrationRow>();

  if (
    metaCfg?.capi_enabled === 1 &&
    metaCfg.pixel_id &&
    metaCfg.capi_access_token_enc
  ) {
    const keyMaterial = resolveSecretKeyMaterial(c.env);
    const capiToken = await decryptSecret(
      metaCfg.capi_access_token_enc,
      keyMaterial
    ).catch(() => null);
    if (capiToken) {
      const metaRes = await dispatchMetaCapiEvent({
        pixelId: metaCfg.pixel_id,
        accessToken: capiToken,
        testEventCode: metaCfg.capi_test_event_code,
        eventName: 'Purchase',
        eventId,
        eventTimeIso: eventTime,
        value: d.total_amount,
        currency,
        actionSource: 'website',
        emailHash,
        phoneHash,
        orderId: d.order_id.trim(),
        contentName:
          d.items.map((i) => i.product_name).join(', ').slice(0, 120) ||
          `Pedido ${d.order_id.trim()}`,
      });
      deliveryStatus = metaRes.ok ? 'sent' : 'failed';
      fbtraceId = metaRes.fbtrace_id ?? null;
      metaError = metaRes.error ?? null;
    }
  }

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO growth_capi_events (
         id, tenant_id, event_id, event_name, channel, source, deduplicated,
         emq_score, value, event_time, raw_payload_json, meta_delivery_status,
         meta_fbtrace_id, meta_error, dispatched_at, action_source
       ) VALUES (?, ?, ?, 'Purchase', ?, 'CAPI_ONLY', 1, ?, ?, ?, ?, ?, ?, ?, datetime('now'), 'website')`
    ).bind(
      createId('gce'),
      tenant.id,
      eventId,
      d.channel,
      emq,
      d.total_amount,
      eventTime,
      JSON.stringify({
        order_id: d.order_id.trim(),
        ad_id: d.ad_id ?? null,
        items_count: d.items.length,
        has_email: Boolean(emailHash),
        has_phone: Boolean(phoneHash),
      }),
      deliveryStatus,
      fbtraceId,
      metaError
    ),
  ];

  // Actualizar o crear filas en `growth_product_economics` por SKU + canal + mes
  const itemsToRecord =
    d.items.length > 0
      ? d.items
      : [
          {
            sku: 'TIENDA-WEB',
            product_name: 'Pedidos Tienda Externa',
            quantity: 1,
            unit_price: d.total_amount,
            unit_cost: 0,
            shipping_cost: 0,
            commission_cost: 0,
          },
        ];

  for (const item of itemsToRecord) {
    const skuNorm = item.sku.trim().toUpperCase();
    const existingEcon = await c.env.DB.prepare(
      `SELECT id, units_sold, avg_sale_price, unit_cost, shipping_cost, commission_cost
       FROM growth_product_economics
       WHERE tenant_id = ? AND sku = ? AND channel = ? AND period_label = ?
       LIMIT 1`
    )
      .bind(tenant.id, skuNorm, d.channel, periodLabel)
      .first<{
        id: string;
        units_sold: number;
        avg_sale_price: number;
        unit_cost: number;
        shipping_cost: number;
        commission_cost: number;
      }>();

    if (existingEcon) {
      const prevUnits = Number(existingEcon.units_sold ?? 0);
      const nextUnits = prevUnits + item.quantity;
      const nextAvgPrice =
        nextUnits > 0
          ? Math.round(
              ((prevUnits * Number(existingEcon.avg_sale_price ?? 0) +
                item.quantity * item.unit_price) /
                nextUnits) *
                100
            ) / 100
          : item.unit_price;
      stmts.push(
        c.env.DB.prepare(
          `UPDATE growth_product_economics
           SET units_sold = ?,
               avg_sale_price = ?,
               unit_cost = CASE WHEN ? > 0 THEN ? ELSE unit_cost END,
               shipping_cost = CASE WHEN ? > 0 THEN ? ELSE shipping_cost END,
               commission_cost = CASE WHEN ? > 0 THEN ? ELSE commission_cost END
           WHERE id = ? AND tenant_id = ?`
        ).bind(
          nextUnits,
          nextAvgPrice,
          item.unit_cost,
          item.unit_cost,
          item.shipping_cost,
          item.shipping_cost,
          item.commission_cost,
          item.commission_cost,
          existingEcon.id,
          tenant.id
        )
      );
    } else {
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO growth_product_economics (
             id, tenant_id, sku, product_name, channel, units_sold,
             avg_sale_price, unit_cost, shipping_cost, commission_cost,
             ad_spend, refund_rate_pct, period_label
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
        ).bind(
          createId('gpe'),
          tenant.id,
          skuNorm,
          item.product_name.trim(),
          d.channel,
          item.quantity,
          item.unit_price,
          item.unit_cost,
          item.shipping_cost,
          item.commission_cost,
          periodLabel
        )
      );
    }
  }

  await c.env.DB.batch(stmts);

  return c.json(
    {
      ok: true,
      deduplicated: false,
      event_id: eventId,
      emq_score: emq,
      capi_status: deliveryStatus,
      items_recorded: itemsToRecord.length,
    },
    201
  );
});

/**
 * 6A. Verificación oficial de Webhook de Instagram DM (Meta Messaging API).
 */
webhooksRoutes.get('/instagram/:tenant_slug', async (c) => {
  const slug = c.req.param('tenant_slug');
  const mode = c.req.query('hub.mode');
  const token = c.req.query('hub.verify_token');
  const challenge = c.req.query('hub.challenge');

  if (mode !== 'subscribe' || !token || !challenge) {
    return c.text('Parámetros de verificación inválidos.', 400);
  }

  const tenant = await resolveTenantBySlug(c.env.DB, slug);
  if (!tenant) return c.text('Tenant no encontrado.', 404);

  const igChannel = await c.env.DB.prepare(
    `SELECT verify_token FROM tenant_channels WHERE tenant_id = ? AND channel = 'INSTAGRAM'`
  )
    .bind(tenant.id)
    .first<{ verify_token: string }>();

  if (
    !igChannel ||
    !(await timingSafeEqualStrings(token, igChannel.verify_token))
  ) {
    return c.text('Verify token inválido.', 403);
  }

  return c.text(challenge, 200);
});

/**
 * 6B. Recepción oficial de Instagram DM (`POST /api/v1/webhooks/instagram/:tenant_slug`).
 * Valida X-Hub-Signature-256 (si hay App Secret), deduplica por `mid`, crea/enlaza contacto por IGSID,
 * enruta por Round-Robin, dispara auto-respuesta fuera de horario y notifica Desktop/Push.
 */
webhooksRoutes.post('/instagram/:tenant_slug', async (c) => {
  const slug = c.req.param('tenant_slug');
  const tenant = await resolveTenantBySlug(c.env.DB, slug);
  if (!tenant) return c.json({ error: 'Tenant no encontrado.' }, 404);

  const rawBody = await c.req.text();
  const igChannel = await c.env.DB.prepare(
    `SELECT id, external_id, webhook_secret, config_json, status
     FROM tenant_channels
     WHERE tenant_id = ? AND channel = 'INSTAGRAM'`
  )
    .bind(tenant.id)
    .first<{
      id: string;
      external_id: string | null;
      webhook_secret: string;
      config_json: string;
      status: string;
    }>();

  let igCfg: Record<string, string> = {};
  if (igChannel?.config_json) {
    try {
      igCfg = JSON.parse(igChannel.config_json) as Record<string, string>;
    } catch {
      igCfg = {};
    }
  }

  const keyMaterial = resolveSecretKeyMaterial(c.env);
  const isProd = (c.env.APP_ENV ?? 'development') === 'production';
  if (isProd && !igCfg.app_secret) {
    apiLogger.warn('WEBHOOKS', 'INSTAGRAM_APP_SECRET_MISSING_IN_PROD', {
      tenant_id: tenant.id,
    });
    return c.json(
      { error: 'App Secret de Instagram requerido en producción para validar firma.' },
      401
    );
  }
  if (igCfg.app_secret) {
    const appSecret = await decryptSecret(igCfg.app_secret, keyMaterial).catch(
      () => null
    );
    if (!appSecret) {
      return c.json({ error: 'App Secret de Instagram no descifrable.' }, 500);
    }
    const sigHeader = c.req.header('X-Hub-Signature-256');
    const okSig = await verifyMetaWebhookSignature(
      rawBody,
      sigHeader,
      appSecret
    );
    if (!okSig) {
      apiLogger.warn('WEBHOOKS', 'INVALID_INSTAGRAM_SIGNATURE', {
        tenant_id: tenant.id,
      });
      return c.json({ error: 'Firma de Meta Instagram inválida.' }, 401);
    }
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return c.json({ error: 'JSON inválido.' }, 400);
  }

  const parsedMsgs = parseMetaInstagramWebhookPayload(payload);
  const accessToken = igCfg.access_token
    ? await decryptSecret(igCfg.access_token, keyMaterial).catch(() => null)
    : null;

  let processed = 0;
  let deduplicated = 0;

  for (const m of parsedMsgs) {
    if (m.isEcho) continue;
    if (igChannel?.external_id && m.senderIgsid === igChannel.external_id) {
      continue;
    }

    // Buscar contacto existente por IGSID (en external_lead_id o instagram_handle)
    const existingContact = await c.env.DB.prepare(
      `SELECT id, first_name, last_name, company_id, owner_id
       FROM contacts
       WHERE tenant_id = ? AND deleted_at IS NULL
         AND (external_lead_id = ? OR instagram_handle = ?)
       LIMIT 1`
    )
      .bind(tenant.id, m.senderIgsid, m.senderIgsid)
      .first<{
        id: string;
        first_name: string;
        last_name: string;
        company_id: string | null;
        owner_id: string | null;
      }>();

    let contactId = existingContact?.id ?? '';
    let companyId = existingContact?.company_id ?? null;
    let ownerId = existingContact?.owner_id ?? null;
    let contactDisplayName = existingContact
      ? `${existingContact.first_name} ${existingContact.last_name}`.trim()
      : '';

    if (!existingContact) {
      ownerId = await pickNextRoundRobinOwner(c.env.DB, tenant.id);
      const profile = accessToken
        ? await fetchInstagramSenderProfile({
            igsid: m.senderIgsid,
            accessToken,
          })
        : null;
      const fullName =
        profile?.name ||
        (profile?.username ? `@${profile.username}` : `Instagram ${m.senderIgsid.slice(-6)}`);
      const [firstName, ...rest] = fullName.split(/\s+/);
      contactDisplayName = fullName;
      contactId = createId('con');

      await c.env.DB.prepare(
        `INSERT INTO contacts (
           id, tenant_id, first_name, last_name, instagram_handle,
           external_lead_id, lifecycle_stage, source, owner_id
         ) VALUES (?, ?, ?, ?, ?, ?, 'lead', 'META', ?)`
      )
        .bind(
          contactId,
          tenant.id,
          firstName || 'Instagram',
          rest.join(' '),
          profile?.username ? `@${profile.username}` : m.senderIgsid,
          m.senderIgsid,
          ownerId
        )
        .run();
    }

    const upserted = await upsertConversationAndInboundMessage({
      db: c.env.DB,
      tenantId: tenant.id,
      contactId,
      companyId,
      dealId: null,
      assignedOwnerId: ownerId,
      channel: 'INSTAGRAM',
      externalThreadId: m.senderIgsid,
      subject: null,
      body: m.body,
      externalMessageId: m.externalMessageId,
      metadataJson: JSON.stringify(m.metadata),
    });

    if (upserted.deduplicated) {
      deduplicated++;
    } else {
      processed++;
      publishInboxRealtimeEvent(c.env, getSafeExecutionCtx(c), tenant.id, {
        type: 'message_inbound',
        conversation_id: upserted.conversationId,
        assigned_to_user_id: ownerId,
        preview: m.body.slice(0, 140),
        contact_name: contactDisplayName,
        channel: 'INSTAGRAM',
      });
      const aiPreReply = await maybeRunAiPresellerReply({
        env: c.env,
        ctx: getSafeExecutionCtx(c),
        tenantId: tenant.id,
        conversationId: upserted.conversationId,
        channel: 'INSTAGRAM',
        incomingText: m.body,
        contactName: contactDisplayName,
        externalThreadId: m.senderIgsid,
      }).catch(() => ({ handled: false }));
      if (!aiPreReply.handled) {
        await maybeSendOffHoursAutoReply({
          env: c.env,
          ctx: getSafeExecutionCtx(c),
          tenantId: tenant.id,
          conversationId: upserted.conversationId,
          channel: 'INSTAGRAM',
          externalThreadId: m.senderIgsid,
        }).catch(() => undefined);
      }
      await dispatchTenantNotification({
        env: c.env,
        ctx: getSafeExecutionCtx(c),
        tenantId: tenant.id,
        category: 'inbox_message',
        title: `Nuevo Instagram DM de ${contactDisplayName}`,
        body: m.body.slice(0, 180),
        actionUrl: `/inbox?conv=${upserted.conversationId}`,
        entityType: 'conversation',
        entityId: upserted.conversationId,
        assignedToUserId: ownerId,
      }).catch(() => undefined);
    }
  }

  return c.json({
    ok: true,
    processed,
    deduplicated,
  });
});

