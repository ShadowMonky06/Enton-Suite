import { Hono } from 'hono';
import { z } from 'zod';
import { createId } from '../../lib/ids';
import {
  buildBumpInboxVersionStmt,
  getSafeExecutionCtx,
  publishInboxRealtimeEvent,
} from '../../lib/inbox-sync';
import { apiLogger } from '../../lib/logger';
import { dispatchTenantNotification } from '../../lib/notifications-engine';
import {
  bytesToBase64,
  extensionForMime,
  matchesMagicBytes,
  MAX_BYTES_D1_FALLBACK,
  sanitizeFilename,
} from '../../lib/media-storage';
import { getClientIp, recordRateLimitAttempt } from '../../lib/rate-limit';
import { AppEnv } from '../../types/env';

const ALLOWED_VOUCHER_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const MAX_VOUCHER_BYTES_R2 = 5 * 1024 * 1024; // 5 MB para capturas de Yape/Plin/voucher

const submitConfirmationSchema = z.object({
  customer_full_name: z
    .string()
    .min(2, 'Ingresa tu nombre y apellido completo.')
    .max(120),
  customer_document_id: z
    .string()
    .min(6, 'Ingresa un número de DNI / documento válido.')
    .max(30),
  customer_phone: z
    .string()
    .min(7, 'Ingresa un teléfono de contacto válido.')
    .max(30),
  shipping_type: z
    .enum([
      'lima_delivery',
      'provincia_shalom',
      'provincia_olva',
      'pickup',
      'other',
    ])
    .default('lima_delivery'),
  courier_name: z.string().max(80).nullable().optional(),
  city: z.string().min(2, 'Indica tu ciudad o departamento.').max(80),
  district: z.string().max(80).nullable().optional(),
  shipping_address: z
    .string()
    .min(4, 'Ingresa tu dirección exacta o agencia de recojo.')
    .max(240),
  shipping_reference: z.string().max(240).nullable().optional(),
  selected_variant_notes: z.string().max(300).nullable().optional(),
  payment_mode: z
    .enum(['cod', 'yape_plin', 'transfer', 'card', 'other'])
    .default('cod'),
  paid_amount_cents: z.number().int().min(0).max(50_000_000).optional().default(0),
  payment_reference_code: z.string().max(120).nullable().optional(),
  voucher_media_id: z.string().max(80).nullable().optional(),
  customer_notes: z.string().max(400).nullable().optional(),
});

function defaultCourierLabel(
  shippingType:
    | 'lima_delivery'
    | 'provincia_shalom'
    | 'provincia_olva'
    | 'pickup'
    | 'other',
  customCourier?: string | null
): string {
  if (customCourier?.trim()) return customCourier.trim();
  switch (shippingType) {
    case 'provincia_shalom':
      return 'Shalom';
    case 'provincia_olva':
      return 'Olva Courier';
    case 'lima_delivery':
      return 'Motorizado Lima';
    case 'pickup':
      return 'Recojo en tienda';
    default:
      return 'Courier';
  }
}

function isExpired(expiresAt: string): boolean {
  const normalized = expiresAt.includes('T')
    ? expiresAt
    : `${expiresAt.replace(' ', 'T')}Z`;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) && ms < Date.now();
}

export const publicConfirmRoutes = new Hono<AppEnv>();

/**
 * 1. GET /api/v1/public/confirm/:token
 * Vista pública white-label para que el cliente confirme sus datos de envío y suba su voucher.
 * Privacidad estricta: NO expone costos COGS, márgenes ni datos internos del CRM.
 */
publicConfirmRoutes.get('/:token', async (c) => {
  const token = c.req.param('token')?.trim();
  if (!token || token.length < 8) {
    return c.json({ error: 'Enlace de confirmación inválido.' }, 400);
  }

  const row = await c.env.DB.prepare(
    `SELECT oc.*,
            t.name AS tenant_name, t.logo_url, t.brand_primary, t.brand_secondary,
            t.currency AS tenant_currency, t.tagline,
            ct.first_name AS ct_first_name, ct.last_name AS ct_last_name,
            ct.phone AS ct_phone, ct.document_id AS ct_document_id, ct.city AS ct_city,
            dos.offer_name_snapshot, dos.quantity_packs, dos.total_units,
            dos.gross_revenue_cents, dos.tracking_token,
            dos.courier_name AS sale_courier_name,
            dos.shipping_address AS sale_shipping_address,
            dos.shipping_reference AS sale_shipping_reference,
            mf.filename AS voucher_filename
     FROM order_confirmations oc
     JOIN tenants t ON t.id = oc.tenant_id
     LEFT JOIN contacts ct ON ct.id = oc.contact_id AND ct.tenant_id = oc.tenant_id
     LEFT JOIN deal_offer_sales dos ON dos.id = oc.deal_offer_sale_id AND dos.tenant_id = oc.tenant_id
     LEFT JOIN media_files mf ON mf.id = oc.voucher_media_id AND mf.tenant_id = oc.tenant_id
     WHERE oc.token = ?
     LIMIT 1`
  )
    .bind(token)
    .first<Record<string, unknown>>();

  if (!row) {
    return c.json({ error: 'Enlace de confirmación no encontrado.' }, 404);
  }

  const tenantId = String(row.tenant_id);
  const saleId = row.deal_offer_sale_id ? String(row.deal_offer_sale_id) : null;

  const [variantsRes, waChannelRow] = await Promise.all([
    saleId
      ? c.env.DB.prepare(
          `SELECT product_name_snapshot, variant_label_snapshot, quantity
           FROM deal_offer_sale_variants
           WHERE deal_offer_sale_id = ? AND tenant_id = ?
           ORDER BY created_at ASC`
        )
          .bind(saleId, tenantId)
          .all<{
            product_name_snapshot: string;
            variant_label_snapshot: string;
            quantity: number;
          }>()
      : Promise.resolve({ results: [] }),
    c.env.DB.prepare(
      `SELECT config_json FROM tenant_channels
       WHERE tenant_id = ? AND channel = 'WHATSAPP'`
    )
      .bind(tenantId)
      .first<{ config_json: string }>(),
  ]);

  let supportWhatsapp: string | null = null;
  if (waChannelRow?.config_json) {
    try {
      const cfg = JSON.parse(waChannelRow.config_json) as {
        display_phone_number?: string;
      };
      supportWhatsapp = cfg.display_phone_number?.trim() || null;
    } catch {
      supportWhatsapp = null;
    }
  }

  const expired =
    String(row.status) === 'pending' && isExpired(String(row.expires_at));
  const effectiveStatus = expired ? 'expired' : String(row.status);
  const prefillFullName =
    String(row.customer_full_name ?? '').trim() ||
    `${String(row.ct_first_name ?? '')} ${String(row.ct_last_name ?? '')}`.trim();

  return c.json({
    brand: {
      name: String(row.tenant_name),
      logo_url: row.logo_url ? String(row.logo_url) : null,
      brand_primary: String(row.brand_primary || '#6366f1'),
      brand_secondary: String(row.brand_secondary || '#0ea5e9'),
      currency: String(row.currency || row.tenant_currency || 'PEN'),
      tagline: String(row.tagline || ''),
      support_whatsapp: supportWhatsapp,
    },
    confirmation: {
      id: String(row.id),
      token: String(row.token),
      status: effectiveStatus,
      expires_at: String(row.expires_at),
      confirmed_at: row.confirmed_at ? String(row.confirmed_at) : null,
      order_summary_text:
        String(row.order_summary_text ?? '').trim() ||
        String(row.offer_name_snapshot ?? '').trim(),
      expected_amount_cents:
        Number(row.expected_amount_cents ?? 0) ||
        Number(row.gross_revenue_cents ?? 0),
      tracking_token: row.tracking_token ? String(row.tracking_token) : null,
      variants: variantsRes.results.map((v) => ({
        product_name: v.product_name_snapshot,
        variant_label: v.variant_label_snapshot,
        quantity: Number(v.quantity ?? 1),
      })),
      prefill: {
        customer_full_name: prefillFullName,
        customer_document_id:
          String(row.customer_document_id ?? '').trim() ||
          String(row.ct_document_id ?? '').trim(),
        customer_phone:
          String(row.customer_phone ?? '').trim() ||
          String(row.ct_phone ?? '').trim(),
        shipping_type: row.shipping_type ? String(row.shipping_type) : 'lima_delivery',
        courier_name:
          String(row.courier_name ?? '').trim() ||
          String(row.sale_courier_name ?? '').trim(),
        city:
          String(row.city ?? '').trim() || String(row.ct_city ?? '').trim(),
        district: String(row.district ?? '').trim(),
        shipping_address:
          String(row.shipping_address ?? '').trim() ||
          String(row.sale_shipping_address ?? '').trim(),
        shipping_reference:
          String(row.shipping_reference ?? '').trim() ||
          String(row.sale_shipping_reference ?? '').trim(),
        selected_variant_notes: String(row.selected_variant_notes ?? '').trim(),
        payment_mode: row.payment_mode ? String(row.payment_mode) : 'cod',
        paid_amount_cents: Number(row.paid_amount_cents ?? 0),
        payment_reference_code: String(row.payment_reference_code ?? '').trim(),
        voucher_media_id: row.voucher_media_id
          ? String(row.voucher_media_id)
          : null,
        voucher_filename: row.voucher_filename
          ? String(row.voucher_filename)
          : null,
        customer_notes: String(row.customer_notes ?? '').trim(),
      },
    },
  });
});

/**
 * 2. POST /api/v1/public/confirm/:token/voucher
 * Sube la captura de Yape/Plin/Transferencia a Cloudflare R2 (o respaldo D1) validando el token activo.
 */
publicConfirmRoutes.post('/:token/voucher', async (c) => {
  const token = c.req.param('token')?.trim();
  if (!token || token.length < 8) {
    return c.json({ error: 'Enlace inválido.' }, 400);
  }

  const clientIp = getClientIp(c.req);
  const [ipLimit, tokenLimit] = await Promise.all([
    recordRateLimitAttempt({
      db: c.env.DB,
      key: `pub_voucher:ip:${clientIp}`,
      maxAttempts: 20,
      windowSeconds: 900,
      blockSeconds: 900,
    }),
    recordRateLimitAttempt({
      db: c.env.DB,
      key: `pub_voucher:tok:${token}`,
      maxAttempts: 10,
      windowSeconds: 900,
      blockSeconds: 900,
    }),
  ]);
  if (!ipLimit.allowed || !tokenLimit.allowed) {
    const wait = Math.max(ipLimit.retryAfterSec, tokenLimit.retryAfterSec);
    c.header('Retry-After', String(wait));
    return c.json(
      { error: 'Demasiadas subidas de comprobante. Espera unos minutos.' },
      429
    );
  }

  const conf = await c.env.DB.prepare(
    `SELECT id, tenant_id, status, expires_at, voucher_media_id
     FROM order_confirmations
     WHERE token = ?
     LIMIT 1`
  )
    .bind(token)
    .first<{
      id: string;
      tenant_id: string;
      status: string;
      expires_at: string;
      voucher_media_id: string | null;
    }>();

  if (!conf) {
    return c.json({ error: 'Enlace de confirmación no encontrado.' }, 404);
  }
  if (conf.status !== 'pending' || isExpired(conf.expires_at)) {
    return c.json(
      { error: 'Este enlace ya fue completado o expiró.' },
      410
    );
  }

  const form = await c.req.formData().catch(() => null);
  const file = form?.get('file');
  if (!file || typeof file === 'string') {
    return c.json({ error: 'Debes adjuntar una imagen o PDF del comprobante.' }, 400);
  }

  const normalizedType = (file.type || 'application/octet-stream')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (!ALLOWED_VOUCHER_TYPES.has(normalizedType)) {
    return c.json(
      {
        error:
          'Solo se permiten imágenes JPG, PNG, WebP o PDF para el comprobante.',
      },
      400
    );
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const hasR2 = Boolean(c.env.MEDIA);
  const maxBytes = hasR2 ? MAX_VOUCHER_BYTES_R2 : MAX_BYTES_D1_FALLBACK;
  if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) {
    return c.json(
      {
        error: `El comprobante excede el límite permitido (${Math.round(
          maxBytes / (1024 * 1024)
        )} MB).`,
      },
      400
    );
  }

  if (!matchesMagicBytes(bytes, normalizedType)) {
    return c.json(
      {
        error:
          'El archivo no corresponde a una imagen JPG, PNG, WebP o PDF válida.',
      },
      400
    );
  }

  // Si ya había un comprobante previo en esta confirmación pendiente, limpiarlo para no acumular huérfanos
  if (conf.voucher_media_id) {
    const prevMedia = await c.env.DB.prepare(
      `SELECT id, storage_backend, r2_key FROM media_files
       WHERE id = ? AND tenant_id = ? AND entity_type = 'order_confirmation' AND entity_id = ?`
    )
      .bind(conf.voucher_media_id, conf.tenant_id, conf.id)
      .first<{ id: string; storage_backend: string; r2_key: string | null }>();
    if (prevMedia) {
      if (prevMedia.storage_backend === 'r2' && prevMedia.r2_key && c.env.MEDIA) {
        await c.env.MEDIA.delete(prevMedia.r2_key).catch(() => undefined);
      }
      await c.env.DB.prepare(
        `DELETE FROM media_files WHERE id = ? AND tenant_id = ?`
      )
        .bind(prevMedia.id, conf.tenant_id)
        .run();
    }
  }

  const mediaId = createId('med');
  const safeName = sanitizeFilename(file.name || 'voucher', normalizedType);
  const ext = extensionForMime(normalizedType);

  let storageBackend: 'r2' | 'd1' = 'd1';
  let r2Key: string | null = null;
  let dataB64: string | null = null;

  if (c.env.MEDIA) {
    storageBackend = 'r2';
    r2Key = `${conf.tenant_id}/voucher/${mediaId}.${ext}`;
    await c.env.MEDIA.put(r2Key, bytes, {
      httpMetadata: { contentType: normalizedType },
      customMetadata: {
        tenantId: conf.tenant_id,
        category: 'voucher',
        confirmationId: conf.id,
        filename: safeName,
      },
    });
  } else {
    dataB64 = bytesToBase64(bytes);
  }

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO media_files (
         id, tenant_id, category, entity_type, entity_id, filename,
         content_type, size_bytes, storage_backend, r2_key, data_b64,
         is_public, uploaded_by_user_id
       ) VALUES (?, ?, 'voucher', 'order_confirmation', ?, ?, ?, ?, ?, ?, ?, 0, NULL)`
    ).bind(
      mediaId,
      conf.tenant_id,
      conf.id,
      safeName,
      normalizedType,
      bytes.byteLength,
      storageBackend,
      r2Key,
      dataB64
    ),
    c.env.DB.prepare(
      `UPDATE order_confirmations
       SET voucher_media_id = ?, updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    ).bind(mediaId, conf.id, conf.tenant_id),
  ]);

  return c.json(
    {
      voucher_media_id: mediaId,
      filename: safeName,
      size_bytes: bytes.byteLength,
      storage_backend: storageBackend,
    },
    201
  );
});

/**
 * 3. POST /api/v1/public/confirm/:token
 * Guarda los datos de envío + pago confirmados por el cliente, auto-rellena el pedido
 * (para que el Rótulo QR quede listo sin errores) y notifica en tiempo real a la Bandeja.
 */
publicConfirmRoutes.post('/:token', async (c) => {
  const token = c.req.param('token')?.trim();
  if (!token || token.length < 8) {
    return c.json({ error: 'Enlace inválido.' }, 400);
  }

  const clientIp = getClientIp(c.req);
  const submitLimit = await recordRateLimitAttempt({
    db: c.env.DB,
    key: `pub_confirm:ip:${clientIp}`,
    maxAttempts: 20,
    windowSeconds: 900,
    blockSeconds: 900,
  });
  if (!submitLimit.allowed) {
    c.header('Retry-After', String(submitLimit.retryAfterSec));
    return c.json(
      { error: 'Demasiados envíos desde esta conexión. Intenta más tarde.' },
      429
    );
  }

  const body = await c.req.json().catch(() => null);
  const parsed = submitConfirmationSchema.safeParse(body);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message;
    return c.json(
      {
        error: firstIssue || 'Revisa los datos obligatorios de envío.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const conf = await c.env.DB.prepare(
    `SELECT oc.*, dos.tracking_token, cv.assigned_to_user_id, cv.channel AS conv_channel
     FROM order_confirmations oc
     LEFT JOIN deal_offer_sales dos ON dos.id = oc.deal_offer_sale_id AND dos.tenant_id = oc.tenant_id
     LEFT JOIN conversations cv ON cv.id = oc.conversation_id AND cv.tenant_id = oc.tenant_id
     WHERE oc.token = ?
     LIMIT 1`
  )
    .bind(token)
    .first<{
      id: string;
      tenant_id: string;
      status: string;
      expires_at: string;
      currency: string;
      conversation_id: string | null;
      contact_id: string | null;
      deal_id: string | null;
      deal_offer_sale_id: string | null;
      voucher_media_id: string | null;
      tracking_token: string | null;
      assigned_to_user_id: string | null;
      conv_channel: string | null;
    }>();

  if (!conf) {
    return c.json({ error: 'Enlace de confirmación no encontrado.' }, 404);
  }
  if (conf.status === 'confirmed') {
    return c.json(
      { error: 'Tus datos de pedido ya fueron confirmados anteriormente.' },
      409
    );
  }
  if (conf.status !== 'pending' || isExpired(conf.expires_at)) {
    return c.json(
      { error: 'Este enlace de confirmación ha expirado. Solicita uno nuevo.' },
      410
    );
  }

  const d = parsed.data;
  const courierLabel = defaultCourierLabel(d.shipping_type, d.courier_name);
  const cityClean = d.city.trim();
  const districtClean = d.district?.trim() || null;
  const addressClean = d.shipping_address.trim();
  const referenceClean = d.shipping_reference?.trim() || null;

  // Dirección lista para el Rótulo QR sin errores de tipeo
  const fullLabelAddress = [addressClean, districtClean, cityClean]
    .filter(Boolean)
    .join(', ');

  // Verificar que voucher_media_id (si fue enviado) pertenezca al mismo tenant
  let finalVoucherId = conf.voucher_media_id;
  if (d.voucher_media_id) {
    const ownedMedia = await c.env.DB.prepare(
      `SELECT id FROM media_files
       WHERE id = ? AND tenant_id = ? AND category = 'voucher'`
    )
      .bind(d.voucher_media_id, conf.tenant_id)
      .first<{ id: string }>();
    if (ownedMedia) {
      finalVoucherId = ownedMedia.id;
    }
  }

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE order_confirmations
       SET status = 'confirmed',
           customer_full_name = ?,
           customer_document_id = ?,
           customer_phone = ?,
           shipping_type = ?,
           courier_name = ?,
           city = ?,
           district = ?,
           shipping_address = ?,
           shipping_reference = ?,
           selected_variant_notes = ?,
           payment_mode = ?,
           paid_amount_cents = ?,
           payment_reference_code = ?,
           voucher_media_id = ?,
           customer_notes = ?,
           confirmed_at = datetime('now'),
           updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    ).bind(
      d.customer_full_name.trim(),
      d.customer_document_id.trim(),
      d.customer_phone.trim(),
      d.shipping_type,
      courierLabel,
      cityClean,
      districtClean,
      addressClean,
      referenceClean,
      d.selected_variant_notes?.trim() || null,
      d.payment_mode,
      d.paid_amount_cents ?? 0,
      d.payment_reference_code?.trim() || null,
      finalVoucherId,
      d.customer_notes?.trim() || null,
      conf.id,
      conf.tenant_id
    ),
  ];

  // Auto-sincronizar DNI y ciudad en el contacto (sin sobreescribir un teléfono WhatsApp ya guardado)
  if (conf.contact_id) {
    const cityDisplay = districtClean ? `${cityClean} - ${districtClean}` : cityClean;
    stmts.push(
      c.env.DB.prepare(
        `UPDATE contacts
         SET document_id = ?,
             city = ?,
             phone = COALESCE(NULLIF(TRIM(phone), ''), ?),
             updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ?`
      ).bind(
        d.customer_document_id.trim(),
        cityDisplay,
        d.customer_phone.trim(),
        conf.contact_id,
        conf.tenant_id
      )
    );
  }

  // Auto-rellenar el pedido para que el Rótulo con QR quede listo al instante
  if (conf.deal_offer_sale_id) {
    stmts.push(
      c.env.DB.prepare(
        `UPDATE deal_offer_sales
         SET courier_name = ?,
             shipping_address = ?,
             shipping_reference = COALESCE(?, shipping_reference)
         WHERE id = ? AND tenant_id = ?`
      ).bind(
        courierLabel,
        fullLabelAddress,
        referenceClean,
        conf.deal_offer_sale_id,
        conf.tenant_id
      )
    );
  }

  // Dejar nota interna automática en la Bandeja con todos los datos + miniatura del voucher
  let notePreview = '';
  if (conf.conversation_id) {
    const noteId = createId('msg');
    const payLabel =
      d.payment_mode === 'cod'
        ? 'Contra entrega (COD)'
        : d.payment_mode === 'yape_plin'
          ? 'Yape / Plin'
          : d.payment_mode === 'transfer'
            ? 'Transferencia'
            : d.payment_mode === 'card'
              ? 'Tarjeta'
              : 'Otro';
    const paidFmt =
      (d.paid_amount_cents ?? 0) > 0
        ? ` · Monto reportado: ${conf.currency} ${(
            (d.paid_amount_cents ?? 0) / 100
          ).toFixed(2)}`
        : '';
    const refFmt = d.payment_reference_code?.trim()
      ? ` · Op: ${d.payment_reference_code.trim()}`
      : '';
    const variantFmt = d.selected_variant_notes?.trim()
      ? `\nDetalle/Tallas: ${d.selected_variant_notes.trim()}`
      : '';
    const voucherFmt = finalVoucherId ? '\n🧾 Comprobante adjunto (ver imagen).' : '';

    const noteBody = `✅ Cliente auto-confirmó sus datos de envío:\n• Destinatario: ${d.customer_full_name.trim()} (DNI: ${d.customer_document_id.trim()})\n• Teléfono: ${d.customer_phone.trim()}\n• Courier: ${courierLabel}\n• Dirección/Agencia: ${fullLabelAddress}${referenceClean ? ` (Ref: ${referenceClean})` : ''}\n• Pago: ${payLabel}${paidFmt}${refFmt}${variantFmt}${voucherFmt}`;
    notePreview = `✅ Confirmación recibida: ${d.customer_full_name.trim()} (${courierLabel})`;

    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO messages (
           id, tenant_id, conversation_id, direction, sender_type, sender_user_id,
           body, delivery_status, metadata_json, attachment_media_id
         ) VALUES (?, ?, ?, 'internal_note', 'system', NULL, ?, 'sent', ?, ?)`
      ).bind(
        noteId,
        conf.tenant_id,
        conf.conversation_id,
        noteBody,
        JSON.stringify({
          order_confirmation_received: true,
          confirmation_id: conf.id,
          has_voucher: Boolean(finalVoucherId),
        }),
        finalVoucherId
      ),
      c.env.DB.prepare(
        `UPDATE conversations
         SET unread_count = unread_count + 1,
             updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ?`
      ).bind(conf.conversation_id, conf.tenant_id),
      buildBumpInboxVersionStmt(c.env.DB, conf.tenant_id)
    );
  }

  await c.env.DB.batch(stmts);

  if (conf.conversation_id) {
    publishInboxRealtimeEvent(
      c.env,
      getSafeExecutionCtx(c),
      conf.tenant_id,
      {
        type: 'conversation_updated',
        conversation_id: conf.conversation_id,
        assigned_to_user_id: conf.assigned_to_user_id,
        channel: conf.conv_channel || 'WHATSAPP',
        preview: notePreview,
      }
    );
  }

  apiLogger.info('CONFIRMATIONS', 'ORDER_CONFIRMED_BY_CUSTOMER', {
    tenant_id: conf.tenant_id,
    confirmation_id: conf.id,
    deal_offer_sale_id: conf.deal_offer_sale_id,
    has_voucher: Boolean(finalVoucherId),
    payment_mode: d.payment_mode,
  });

  await dispatchTenantNotification({
    env: c.env,
    ctx: getSafeExecutionCtx(c),
    tenantId: conf.tenant_id,
    category: 'order_confirmation',
    priority: 'high',
    title: `✅ ${d.customer_full_name.trim()} confirmó envío${finalVoucherId ? ' y subió voucher' : ''}`,
    body: `${courierLabel} · ${fullLabelAddress}`,
    actionUrl: conf.conversation_id
      ? `/inbox?conv=${conf.conversation_id}`
      : '/profitability/fulfillment',
    entityType: 'order_confirmation',
    entityId: conf.id,
    assignedToUserId: conf.assigned_to_user_id,
  }).catch(() => undefined);

  return c.json({
    ok: true,
    status: 'confirmed',
    tracking_token: conf.tracking_token,
    courier_name: courierLabel,
    shipping_address: fullLabelAddress,
    has_voucher: Boolean(finalVoucherId),
  });
});
