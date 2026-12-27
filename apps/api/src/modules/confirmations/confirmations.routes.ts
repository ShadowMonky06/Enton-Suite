import { Hono } from 'hono';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit';
import {
  dispatchOutboundMessage,
  TenantChannelRow,
} from '../../lib/channel-dispatcher';
import { resolveSecretKeyMaterial } from '../../lib/crypto';
import { createId } from '../../lib/ids';
import {
  buildBumpInboxVersionStmt,
  getSafeExecutionCtx,
  publishInboxRealtimeEvent,
} from '../../lib/inbox-sync';
import { apiLogger } from '../../lib/logger';
import {
  hydrateMediaSummary,
  HydratedMediaSummary,
  MediaCategory,
} from '../../lib/media-storage';
import { computeWhatsAppWindow } from '../../lib/whatsapp-meta';
import {
  requireAuth,
  requireOwnerOrAgency,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const createConfirmationSchema = z.object({
  conversation_id: z.string().min(1).nullable().optional(),
  contact_id: z.string().min(1).nullable().optional(),
  deal_id: z.string().min(1).nullable().optional(),
  deal_offer_sale_id: z.string().min(1).nullable().optional(),
  order_summary_text: z.string().max(600).optional(),
  expected_amount_cents: z.number().int().min(0).max(100_000_000).optional(),
  expires_in_days: z.number().int().min(1).max(30).optional().default(7),
  send_to_conversation: z.boolean().optional().default(false),
  custom_message: z.string().max(1000).optional(),
  public_base_url: z.string().url().optional(),
});

const applyPaymentSchema = z.object({
  deal_id: z.string().min(1).optional(),
  amount_cents: z.number().int().positive().max(100_000_000).optional(),
  payment_method: z
    .enum(['YAPE_PLIN', 'TRANSFER', 'CARD', 'CASH', 'LINK', 'OTHER'])
    .optional(),
  reference_code: z.string().max(120).nullable().optional(),
  notes: z.string().max(400).optional(),
});

function resolvePublicFrontendBase(
  reqOrigin: string | undefined,
  explicitBase: string | undefined,
  corsOrigins: string | undefined
): string {
  if (explicitBase) return explicitBase.replace(/\/$/, '');
  if (reqOrigin && /^https?:\/\//i.test(reqOrigin)) {
    return reqOrigin.replace(/\/$/, '');
  }
  const firstCors = corsOrigins
    ?.split(',')
    .map((s) => s.trim())
    .find((s) => /^https?:\/\//i.test(s));
  return (firstCors || 'https://entonsuite.monniagency.com').replace(/\/$/, '');
}

function mapPaymentModeToDealMethod(
  mode: string | null | undefined
): 'YAPE_PLIN' | 'TRANSFER' | 'CARD' | 'CASH' | 'OTHER' {
  if (mode === 'yape_plin') return 'YAPE_PLIN';
  if (mode === 'transfer') return 'TRANSFER';
  if (mode === 'card') return 'CARD';
  if (mode === 'cod') return 'CASH';
  return 'OTHER';
}

export const confirmationsRoutes = new Hono<AppEnv>();

confirmationsRoutes.use('*', requireAuth, requireTenantContext);

// 1. Listar confirmaciones de pedido del tenant (con filtro por conversación, deal, venta o estado)
confirmationsRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const conversationId = c.req.query('conversation_id')?.trim();
  const dealId = c.req.query('deal_id')?.trim();
  const saleId = c.req.query('deal_offer_sale_id')?.trim();
  const status = c.req.query('status')?.trim();
  const limitRaw = Number(c.req.query('limit') || 30);
  const limit = Number.isFinite(limitRaw)
    ? Math.min(100, Math.max(1, Math.floor(limitRaw)))
    : 30;

  const whereParts = ['oc.tenant_id = ?'];
  const params: unknown[] = [tenantId];

  if (repRestricted) {
    whereParts.push(
      `(oc.created_by_user_id = ?
        OR oc.deal_id IN (SELECT id FROM deals WHERE tenant_id = ? AND owner_id = ?)
        OR oc.conversation_id IN (SELECT id FROM conversations WHERE tenant_id = ? AND assigned_to_user_id = ?))`
    );
    params.push(user.userId, tenantId, user.userId, tenantId, user.userId);
  }

  if (conversationId) {
    whereParts.push('oc.conversation_id = ?');
    params.push(conversationId);
  }
  if (dealId) {
    whereParts.push('oc.deal_id = ?');
    params.push(dealId);
  }
  if (saleId) {
    whereParts.push('oc.deal_offer_sale_id = ?');
    params.push(saleId);
  }
  if (status && ['pending', 'confirmed', 'expired', 'cancelled'].includes(status)) {
    whereParts.push('oc.status = ?');
    params.push(status);
  }

  const rowsRes = await c.env.DB.prepare(
    `SELECT oc.*,
            TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
            dos.offer_name_snapshot AS sale_offer_name,
            dos.tracking_token AS sale_tracking_token,
            mf.id AS mf_id, mf.category AS mf_category, mf.filename AS mf_filename,
            mf.content_type AS mf_content_type, mf.size_bytes AS mf_size_bytes,
            mf.storage_backend AS mf_storage_backend, mf.is_public AS mf_is_public,
            mf.created_at AS mf_created_at
     FROM order_confirmations oc
     LEFT JOIN contacts ct ON ct.id = oc.contact_id AND ct.tenant_id = oc.tenant_id
     LEFT JOIN deal_offer_sales dos ON dos.id = oc.deal_offer_sale_id AND dos.tenant_id = oc.tenant_id
     LEFT JOIN media_files mf ON mf.id = oc.voucher_media_id AND mf.tenant_id = oc.tenant_id
     WHERE ${whereParts.join(' AND ')}
     ORDER BY oc.created_at DESC
     LIMIT ?`
  )
    .bind(...params, limit)
    .all<Record<string, unknown>>();

  const origin = new URL(c.req.url).origin;
  const confirmations = await Promise.all(
    rowsRes.results.map(async (row) => {
      const {
        mf_id,
        mf_category,
        mf_filename,
        mf_content_type,
        mf_size_bytes,
        mf_storage_backend,
        mf_is_public,
        mf_created_at,
        ...rest
      } = row;

      let voucher: HydratedMediaSummary | null = null;
      if (mf_id) {
        voucher = await hydrateMediaSummary(
          {
            id: String(mf_id),
            tenant_id: tenantId,
            category: String(mf_category) as MediaCategory,
            filename: String(mf_filename),
            content_type: String(mf_content_type),
            size_bytes: Number(mf_size_bytes ?? 0),
            storage_backend:
              mf_storage_backend === 'r2' ? 'r2' : 'd1',
            is_public: Number(mf_is_public ?? 0),
            created_at: String(mf_created_at),
          },
          origin,
          c.env.JWT_SECRET
        );
      }

      return {
        ...rest,
        expected_amount_cents: Number(rest.expected_amount_cents ?? 0),
        paid_amount_cents: Number(rest.paid_amount_cents ?? 0),
        confirm_path: `/confirm/${String(rest.token)}`,
        voucher,
      };
    })
  );

  return c.json({ confirmations });
});

// 2. Generar nuevo enlace mágico de Auto-Confirmación de Envío + Voucher (/confirm/:token)
confirmationsRoutes.post('/', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');

  const body = await c.req.json().catch(() => null);
  const parsed = createConfirmationSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: 'Datos inválidos para generar el enlace de confirmación.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const d = parsed.data;
  const tenantRow = await c.env.DB.prepare(
    `SELECT currency FROM tenants WHERE id = ?`
  )
    .bind(tenantId)
    .first<{ currency: string }>();

  let conversationId = d.conversation_id ?? null;
  let contactId = d.contact_id ?? null;
  let dealId = d.deal_id ?? null;
  let saleId = d.deal_offer_sale_id ?? null;
  let orderSummary = d.order_summary_text?.trim() || '';
  let expectedAmountCents = d.expected_amount_cents ?? 0;

  let convRow: {
    id: string;
    contact_id: string;
    deal_id: string | null;
    channel: 'WHATSAPP' | 'EMAIL' | 'INSTAGRAM' | 'WEBCHAT';
    external_thread_id: string | null;
    subject: string | null;
    assigned_to_user_id: string | null;
    last_inbound_at: string | null;
    first_inbound_at: string | null;
    first_human_response_at: string | null;
    contact_first_name: string | null;
    contact_phone: string | null;
    contact_whatsapp_bsuid: string | null;
    contact_email: string | null;
  } | null = null;

  if (conversationId) {
    convRow = await c.env.DB.prepare(
      `SELECT cv.id, cv.contact_id, cv.deal_id, cv.channel, cv.external_thread_id,
              cv.subject, cv.assigned_to_user_id, cv.last_inbound_at,
              cv.first_inbound_at, cv.first_human_response_at,
              ct.first_name AS contact_first_name, ct.phone AS contact_phone,
              ct.whatsapp_bsuid AS contact_whatsapp_bsuid, ct.email AS contact_email
       FROM conversations cv
       JOIN contacts ct ON ct.id = cv.contact_id AND ct.tenant_id = cv.tenant_id
       WHERE cv.id = ? AND cv.tenant_id = ?`
    )
      .bind(conversationId, tenantId)
      .first();

    if (!convRow) {
      return c.json({ error: 'Conversación no encontrada.' }, 404);
    }
    if (repRestricted && convRow.assigned_to_user_id !== user.userId) {
      return c.json({ error: 'No tienes acceso a esta conversación.' }, 403);
    }
    contactId = contactId ?? convRow.contact_id;
    dealId = dealId ?? convRow.deal_id;
  }

  if (saleId) {
    const saleRow = await c.env.DB.prepare(
      `SELECT dos.id, dos.deal_id, dos.offer_name_snapshot, dos.quantity_packs,
              dos.gross_revenue_cents, d.primary_contact_id
       FROM deal_offer_sales dos
       JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
       WHERE dos.id = ? AND dos.tenant_id = ? AND d.deleted_at IS NULL`
    )
      .bind(saleId, tenantId)
      .first<{
        id: string;
        deal_id: string;
        offer_name_snapshot: string;
        quantity_packs: number;
        gross_revenue_cents: number;
        primary_contact_id: string | null;
      }>();
    if (!saleRow) {
      return c.json({ error: 'Pedido / venta no encontrada.' }, 404);
    }
    dealId = dealId ?? saleRow.deal_id;
    contactId = contactId ?? saleRow.primary_contact_id;
    if (!orderSummary) {
      orderSummary =
        saleRow.quantity_packs > 1
          ? `${saleRow.quantity_packs}× ${saleRow.offer_name_snapshot}`
          : saleRow.offer_name_snapshot;
    }
    if (!expectedAmountCents) {
      expectedAmountCents = Number(saleRow.gross_revenue_cents ?? 0);
    }
  } else if (dealId) {
    const dealRow = await c.env.DB.prepare(
      `SELECT id, title, amount_cents, primary_contact_id
       FROM deals
       WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`
    )
      .bind(dealId, tenantId)
      .first<{
        id: string;
        title: string;
        amount_cents: number;
        primary_contact_id: string | null;
      }>();
    if (dealRow) {
      contactId = contactId ?? dealRow.primary_contact_id;
      if (!orderSummary) orderSummary = dealRow.title;
      if (!expectedAmountCents) expectedAmountCents = Number(dealRow.amount_cents ?? 0);
      // Buscar última venta activa del deal si existe
      const latestSale = await c.env.DB.prepare(
        `SELECT id FROM deal_offer_sales
         WHERE tenant_id = ? AND deal_id = ? AND fulfillment_status != 'cancelled'
         ORDER BY created_at DESC LIMIT 1`
      )
        .bind(tenantId, dealId)
        .first<{ id: string }>();
      if (latestSale) saleId = latestSale.id;
    }
  }

  // Si llegó desde Entregas sin conversation_id pero conocemos el contact_id, intentar enlazar su último chat
  if (!conversationId && contactId) {
    const latestConv = await c.env.DB.prepare(
      `SELECT cv.id, cv.contact_id, cv.deal_id, cv.channel, cv.external_thread_id,
              cv.subject, cv.assigned_to_user_id, cv.last_inbound_at,
              cv.first_inbound_at, cv.first_human_response_at,
              ct.first_name AS contact_first_name, ct.phone AS contact_phone,
              ct.whatsapp_bsuid AS contact_whatsapp_bsuid, ct.email AS contact_email
       FROM conversations cv
       JOIN contacts ct ON ct.id = cv.contact_id AND ct.tenant_id = cv.tenant_id
       WHERE cv.tenant_id = ? AND cv.contact_id = ?
       ORDER BY cv.last_message_at DESC LIMIT 1`
    )
      .bind(tenantId, contactId)
      .first<NonNullable<typeof convRow>>();
    if (latestConv) {
      conversationId = latestConv.id;
      convRow = latestConv;
    }
  }

  const id = createId('cnf');
  const token = createId('cfmt');
  const expiresAt = new Date(
    Date.now() + d.expires_in_days * 24 * 60 * 60 * 1000
  )
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);
  const currency = tenantRow?.currency || 'PEN';

  await c.env.DB.prepare(
    `INSERT INTO order_confirmations (
       id, tenant_id, token, conversation_id, contact_id, deal_id,
       deal_offer_sale_id, status, order_summary_text, expected_amount_cents,
       currency, created_by_user_id, expires_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      tenantId,
      token,
      conversationId,
      contactId,
      dealId,
      saleId,
      orderSummary,
      expectedAmountCents,
      currency,
      user.userId,
      expiresAt
    )
    .run();

  const frontendBase = resolvePublicFrontendBase(
    c.req.header('Origin'),
    d.public_base_url,
    c.env.CORS_ORIGINS
  );
  const confirmPath = `/confirm/${token}`;
  const publicUrl = `${frontendBase}${confirmPath}`;

  let sentMessage: Record<string, unknown> | null = null;
  let messageSkippedReason: string | null = null;

  if (d.send_to_conversation && convRow) {
    const channelRow = await c.env.DB.prepare(
      `SELECT * FROM tenant_channels WHERE tenant_id = ? AND channel = ?`
    )
      .bind(tenantId, convRow.channel)
      .first<TenantChannelRow>();

    const isLiveWhatsApp =
      convRow.channel === 'WHATSAPP' &&
      channelRow?.provider === 'WHATSAPP_CLOUD' &&
      channelRow?.status === 'connected';

    let blockedByWindow = false;
    if (isLiveWhatsApp) {
      const win = computeWhatsAppWindow(convRow.last_inbound_at, true);
      if (win.requires_template) {
        blockedByWindow = true;
        messageSkippedReason = 'WINDOW_EXPIRED';
      }
    }

    if (!blockedByWindow) {
      const greetingName = convRow.contact_first_name?.trim()
        ? ` ${convRow.contact_first_name.trim()}`
        : '';
      const msgText =
        d.custom_message?.trim() ||
        `¡Hola${greetingName}! Por favor confirma tus datos de envío (DNI, dirección o agencia) y adjunta tu comprobante si corresponde en este enlace seguro:\n${publicUrl}`;
      const msgId = createId('msg');

      const dispatchRes = await dispatchOutboundMessage({
        channelConfig: channelRow,
        secretKeyMaterial: resolveSecretKeyMaterial(c.env),
        recipientPhone:
          convRow.contact_phone ||
          convRow.contact_whatsapp_bsuid ||
          convRow.external_thread_id,
        recipientEmail: convRow.contact_email,
        externalThreadId: convRow.external_thread_id,
        subject: convRow.subject,
        body: msgText,
        conversationId: convRow.id,
        messageId: msgId,
      });

      const autoAssign =
        convRow.assigned_to_user_id ??
        (user.role === 'AGENCY_ADMIN' ? null : user.userId);
      const preview = msgText.slice(0, 140);

      await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO messages (
             id, tenant_id, conversation_id, direction, sender_type, sender_user_id,
             body, subject, delivery_status, external_message_id, error_message, metadata_json
           ) VALUES (?, ?, ?, 'outbound', 'agent', ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          msgId,
          tenantId,
          convRow.id,
          user.userId,
          msgText,
          convRow.subject,
          dispatchRes.deliveryStatus,
          dispatchRes.externalMessageId,
          dispatchRes.errorMessage,
          JSON.stringify({
            mode: dispatchRes.mode,
            message_type: 'order_confirmation_link',
            confirmation_id: id,
            confirm_url: publicUrl,
          })
        ),
        c.env.DB.prepare(
          `UPDATE conversations
           SET last_message_preview = ?,
               last_message_at = datetime('now'),
               last_outbound_at = datetime('now'),
               waiting_since = NULL,
               first_human_response_at = CASE
                 WHEN first_human_response_at IS NULL AND first_inbound_at IS NOT NULL THEN datetime('now')
                 ELSE first_human_response_at
               END,
               first_response_seconds = CASE
                 WHEN first_human_response_at IS NULL AND first_inbound_at IS NOT NULL
                   THEN MAX(0, CAST(ROUND((julianday('now') - julianday(first_inbound_at)) * 86400) AS INTEGER))
                 ELSE first_response_seconds
               END,
               unread_count = 0,
               assigned_to_user_id = ?,
               updated_at = datetime('now')
           WHERE id = ? AND tenant_id = ?`
        ).bind(preview, autoAssign, convRow.id, tenantId),
        buildBumpInboxVersionStmt(c.env.DB, tenantId),
      ]);

      publishInboxRealtimeEvent(c.env, getSafeExecutionCtx(c), tenantId, {
        type: 'message_outbound',
        conversation_id: convRow.id,
        assigned_to_user_id: autoAssign,
        preview,
        channel: convRow.channel,
      });

      sentMessage = {
        id: msgId,
        body: msgText,
        delivery_status: dispatchRes.deliveryStatus,
        mode: dispatchRes.mode,
      };
    }
  }

  apiLogger.info('CONFIRMATIONS', 'CONFIRMATION_LINK_CREATED', {
    tenant_id: tenantId,
    confirmation_id: id,
    conversation_id: conversationId,
    deal_offer_sale_id: saleId,
    sent_to_conversation: Boolean(sentMessage),
  });

  const created = await c.env.DB.prepare(
    `SELECT * FROM order_confirmations WHERE id = ? AND tenant_id = ?`
  )
    .bind(id, tenantId)
    .first<Record<string, unknown>>();

  return c.json(
    {
      confirmation: {
        ...created,
        confirm_path: confirmPath,
        public_url: publicUrl,
        voucher: null,
      },
      public_url: publicUrl,
      confirm_path: confirmPath,
      sent_message: sentMessage,
      message_skipped_reason: messageSkippedReason,
    },
    201
  );
});

// 3. Validar voucher confirmado por cliente y registrar abono real en Caja (deal_payments) en 1 clic
confirmationsRoutes.post('/:id/apply-payment', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const id = c.req.param('id').trim();

  const body = await c.req.json().catch(() => ({}));
  const parsed = applyPaymentSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos inválidos para registrar el abono.' },
      400
    );
  }

  const conf = await c.env.DB.prepare(
    `SELECT * FROM order_confirmations WHERE id = ? AND tenant_id = ?`
  )
    .bind(id, tenantId)
    .first<{
      id: string;
      status: string;
      deal_id: string | null;
      currency: string;
      payment_mode: string | null;
      paid_amount_cents: number;
      payment_reference_code: string | null;
      payment_applied_id: string | null;
    }>();

  if (!conf) {
    return c.json({ error: 'Confirmación no encontrada.' }, 404);
  }
  if (conf.status !== 'confirmed') {
    return c.json(
      { error: 'El cliente aún no ha confirmado este enlace.' },
      409
    );
  }
  if (conf.payment_applied_id) {
    return c.json(
      { error: 'Este comprobante ya fue aplicado en Caja anteriormente.' },
      409
    );
  }

  const targetDealId = parsed.data.deal_id ?? conf.deal_id;
  if (!targetDealId) {
    return c.json(
      {
        error:
          'Esta confirmación no está vinculada a un negocio/pedido todavía. Selecciónalo primero.',
      },
      400
    );
  }

  const dealExists = await c.env.DB.prepare(
    `SELECT id, currency FROM deals WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`
  )
    .bind(targetDealId, tenantId)
    .first<{ id: string; currency: string }>();
  if (!dealExists) {
    return c.json({ error: 'Negocio / pedido no encontrado.' }, 404);
  }

  const amountCents = parsed.data.amount_cents ?? Number(conf.paid_amount_cents ?? 0);
  if (amountCents <= 0) {
    return c.json(
      { error: 'Ingresa un monto válido mayor a 0 para registrar el abono.' },
      400
    );
  }

  const payId = createId('pay');
  const method =
    parsed.data.payment_method ?? mapPaymentModeToDealMethod(conf.payment_mode);
  const refCode =
    parsed.data.reference_code !== undefined
      ? parsed.data.reference_code
      : conf.payment_reference_code;
  const notes =
    parsed.data.notes?.trim() ||
    'Abono validado desde Auto-Confirmación + Voucher del cliente.';

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO deal_payments (
         id, tenant_id, deal_id, amount_cents, currency, payment_method,
         reference_code, notes, recorded_by_user_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      payId,
      tenantId,
      targetDealId,
      amountCents,
      dealExists.currency || conf.currency || 'PEN',
      method,
      refCode ?? null,
      notes,
      user.userId
    ),
    c.env.DB.prepare(
      `UPDATE order_confirmations
       SET deal_id = ?, payment_applied_id = ?, updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    ).bind(targetDealId, payId, conf.id, tenantId),
  ]);

  await recordAuditLog(c.env.DB, {
    tenantId,
    actorUserId: user.userId,
    category: 'CRM',
    event: 'CONFIRMATION_PAYMENT_APPLIED',
    message: `Validó voucher de confirmación (${conf.id}) y registró abono (${payId}) en negocio ${targetDealId}.`,
  });

  return c.json({
    ok: true,
    payment_id: payId,
    deal_id: targetDealId,
    amount_cents: amountCents,
    payment_method: method,
  });
});
