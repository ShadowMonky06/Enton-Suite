import { Hono } from 'hono';
import { z } from 'zod';
import { createId } from '../../lib/ids';
import { apiLogger } from '../../lib/logger';
import {
  ALLOWED_FILE_TYPES,
  ALLOWED_LOGO_TYPES,
  bytesToBase64,
  extensionForMime,
  hydrateMediaSummary,
  matchesMagicBytes,
  MAX_BYTES_D1_FALLBACK,
  MAX_BYTES_LOGO,
  MAX_BYTES_R2,
  MediaCategory,
  MediaFileRow,
  R2_BUCKET_NAME,
  readMediaBytes,
  sanitizeFilename,
  verifyMediaAccessSignature,
} from '../../lib/media-storage';
import {
  requireAuth,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const VALID_CATEGORIES = new Set<MediaCategory>([
  'logo',
  'voucher',
  'inbox_attachment',
  'deal_file',
]);

function buildBinaryResponse(params: {
  bytes: Uint8Array;
  contentType: string;
  filename: string;
  isPublic: boolean;
  download: boolean;
}): Response {
  const headers = new Headers();
  const normalizedCt = params.contentType.split(';')[0].trim().toLowerCase();
  headers.set(
    'Content-Type',
    normalizedCt === 'audio/ogg' ? 'audio/ogg; codecs=opus' : params.contentType
  );
  headers.set('Content-Length', String(params.bytes.byteLength));
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
  headers.set(
    'Cache-Control',
    params.isPublic
      ? 'public, max-age=31536000, immutable'
      : 'private, max-age=300'
  );
  const safeName = params.filename.replace(/["\r\n]/g, '_');
  headers.set(
    'Content-Disposition',
    `${params.download ? 'attachment' : 'inline'}; filename="${safeName}"`
  );
  return new Response(params.bytes as unknown as BodyInit, {
    status: 200,
    headers,
  });
}

export const mediaRoutes = new Hono<AppEnv>();

/**
 * 1. Servicio público inmutable SOLO para logos de marca (`category = 'logo' AND is_public = 1`).
 * Usado en `/login?empresa=<slug>` y headers de marca antes de iniciar sesión.
 */
mediaRoutes.get('/public/:id', async (c) => {
  const id = c.req.param('id').trim();
  const row = await c.env.DB.prepare(
    `SELECT * FROM media_files WHERE id = ? AND is_public = 1 AND category = 'logo'`
  )
    .bind(id)
    .first<MediaFileRow>();

  if (!row) {
    return c.json({ error: 'Logo no encontrado.' }, 404);
  }

  const bytes = await readMediaBytes(row, c.env.MEDIA);
  if (!bytes) {
    return c.json({ error: 'Contenido del archivo no disponible.' }, 404);
  }

  return buildBinaryResponse({
    bytes,
    contentType: row.content_type,
    filename: row.filename,
    isPublic: true,
    download: false,
  });
});

/**
 * 2. Descarga/preview con firma criptográfica temporal (`?exp=...&sig=...`).
 * Permite mostrar vouchers de pago, adjuntos de bandeja y PDFs privados en el navegador
 * y enviar enlaces temporales seguros a Meta WhatsApp Cloud API.
 */
mediaRoutes.get('/signed/:id', async (c) => {
  const id = c.req.param('id').trim();
  const exp = Number(c.req.query('exp') || 0);
  const sig = c.req.query('sig')?.trim() || '';
  const download = c.req.query('download') === '1';
  const secret = c.env.JWT_SECRET?.trim();

  if (!secret || !exp || !sig) {
    return c.json({ error: 'Enlace firmado inválido.' }, 401);
  }

  const row = await c.env.DB.prepare(`SELECT * FROM media_files WHERE id = ?`)
    .bind(id)
    .first<MediaFileRow>();

  if (!row) {
    return c.json({ error: 'Archivo no encontrado.' }, 404);
  }

  const valid = await verifyMediaAccessSignature({
    mediaId: row.id,
    tenantId: row.tenant_id,
    exp,
    sig,
    secret,
  });
  if (!valid) {
    return c.json({ error: 'Firma inválida o enlace expirado.' }, 401);
  }

  const bytes = await readMediaBytes(row, c.env.MEDIA);
  if (!bytes) {
    return c.json({ error: 'Contenido del archivo no disponible.' }, 404);
  }

  return buildBinaryResponse({
    bytes,
    contentType: row.content_type,
    filename: row.filename,
    isPublic: false,
    download,
  });
});

/**
 * 3. Estado del motor de almacenamiento (Cloudflare R2 vs respaldo temporal D1).
 */
mediaRoutes.get('/status', requireAuth, async (c) => {
  const r2Enabled = Boolean(c.env.MEDIA);
  return c.json({
    backend: r2Enabled ? 'r2' : 'd1',
    r2_enabled: r2Enabled,
    bucket_name: R2_BUCKET_NAME,
    max_file_bytes: r2Enabled ? MAX_BYTES_R2 : MAX_BYTES_D1_FALLBACK,
    max_logo_bytes: r2Enabled ? MAX_BYTES_LOGO : MAX_BYTES_D1_FALLBACK,
  });
});

/**
 * 3B. Estadísticas de almacenamiento del tenant y configuración de retención R2.
 */
mediaRoutes.get(
  '/storage-stats',
  requireAuth,
  requireTenantContext,
  async (c) => {
    const tenantId = c.get('tenantId');
    const [byCategoryRes, settingsRow] = await Promise.all([
      c.env.DB.prepare(
        `SELECT category,
                COUNT(*) AS files_count,
                COALESCE(SUM(size_bytes), 0) AS total_bytes
         FROM media_files
         WHERE tenant_id = ?
         GROUP BY category`
      )
        .bind(tenantId)
        .all<{ category: string; files_count: number; total_bytes: number }>(),
      c.env.DB.prepare(
        `SELECT media_retention_days FROM tenant_settings WHERE tenant_id = ?`
      )
        .bind(tenantId)
        .first<{ media_retention_days: number }>(),
    ]);

    const totalBytes = byCategoryRes.results.reduce(
      (sum, r) => sum + Number(r.total_bytes ?? 0),
      0
    );
    const totalFiles = byCategoryRes.results.reduce(
      (sum, r) => sum + Number(r.files_count ?? 0),
      0
    );

    return c.json({
      backend: c.env.MEDIA ? 'r2' : 'd1',
      media_retention_days: Number(settingsRow?.media_retention_days ?? 180),
      total_files: totalFiles,
      total_bytes: totalBytes,
      by_category: byCategoryRes.results.map((r) => ({
        category: r.category,
        files_count: Number(r.files_count ?? 0),
        total_bytes: Number(r.total_bytes ?? 0),
      })),
    });
  }
);

const retentionPatchSchema = z.object({
  media_retention_days: z.number().int().min(0).max(3650),
});

mediaRoutes.patch(
  '/retention',
  requireAuth,
  requireTenantContext,
  async (c) => {
    const tenantId = c.get('tenantId');
    const user = c.get('user');
    if (user.role === 'CLIENT_MEMBER') {
      return c.json(
        { error: 'Solo el Propietario o la Agencia pueden cambiar la retención de archivos.' },
        403
      );
    }
    const body = await c.req.json().catch(() => null);
    const parsed = retentionPatchSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Valor de días de retención inválido (0 a 3650).' }, 400);
    }
    const days = parsed.data.media_retention_days;
    if (days > 0 && days < 7) {
      return c.json(
        { error: 'La retención mínima es de 7 días (o 0 para conservar siempre).' },
        400
      );
    }

    await c.env.DB.prepare(
      `UPDATE tenant_settings
       SET media_retention_days = ?, updated_at = datetime('now')
       WHERE tenant_id = ?`
    )
      .bind(days, tenantId)
      .run();

    return c.json({ ok: true, media_retention_days: days });
  }
);

/**
 * 4. Subida segura de archivos (multipart/form-data).
 * Soporta Logos desde Panel de Agencia (`tenant_id` explícito para AGENCY_ADMIN)
 * y Vouchers / Adjuntos de Bandeja / Archivos de Negocio aislados por `tenant_id`.
 */
mediaRoutes.post('/upload', requireAuth, async (c) => {
  const user = c.get('user');
  const form = await c.req.formData().catch(() => null);
  if (!form) {
    return c.json(
      { error: 'Se requiere multipart/form-data con el campo "file".' },
      400
    );
  }

  const rawFile = form.get('file');
  if (!rawFile || typeof rawFile === 'string') {
    return c.json({ error: 'No se recibió ningún archivo.' }, 400);
  }
  const file = rawFile as File;

  const rawCategory = String(form.get('category') || 'deal_file').trim() as MediaCategory;
  if (!VALID_CATEGORIES.has(rawCategory)) {
    return c.json({ error: 'Categoría de archivo no soportada.' }, 400);
  }

  const entityType = form.get('entity_type')
    ? String(form.get('entity_type')).trim().slice(0, 40)
    : null;
  const entityId = form.get('entity_id')
    ? String(form.get('entity_id')).trim().slice(0, 80)
    : null;

  // Resolución estricta de tenant_id
  let targetTenantId: string | null = null;
  if (user.role === 'AGENCY_ADMIN') {
    const requested =
      (form.get('tenant_id') ? String(form.get('tenant_id')).trim() : '') ||
      c.req.header('X-Tenant-Id')?.trim() ||
      '';
    if (!requested) {
      return c.json(
        { error: 'Especifica la empresa destino (tenant_id o X-Tenant-Id).' },
        400
      );
    }
    const exists = await c.env.DB.prepare('SELECT id FROM tenants WHERE id = ?')
      .bind(requested)
      .first<{ id: string }>();
    if (!exists) {
      return c.json({ error: 'Empresa destino no encontrada.' }, 404);
    }
    targetTenantId = exists.id;
  } else {
    targetTenantId = user.tenantId;
  }

  if (!targetTenantId) {
    return c.json({ error: 'Contexto de empresa no válido.' }, 403);
  }

  // Verificar que la empresa no esté suspendida y leer cuota de almacenamiento
  const tenantInfo = await c.env.DB.prepare(
    'SELECT status, max_storage_mb FROM tenants WHERE id = ?'
  )
    .bind(targetTenantId)
    .first<{ status: string; max_storage_mb: number | null }>();
  if (!tenantInfo) {
    return c.json({ error: 'Empresa destino no encontrada.' }, 404);
  }
  if (user.role !== 'AGENCY_ADMIN' && tenantInfo.status === 'suspended') {
    return c.json(
      {
        error:
          'La cuenta de tu empresa está temporalmente suspendida. No puedes subir nuevos archivos.',
        code: 'TENANT_SUSPENDED',
      },
      403
    );
  }

  if (rawCategory === 'logo' && user.role === 'CLIENT_MEMBER') {
    return c.json(
      { error: 'Solo el Propietario o la Agencia pueden cambiar el logo.' },
      403
    );
  }

  const contentType = (file.type || 'application/octet-stream')
    .split(';')[0]
    .toLowerCase()
    .trim();
  const allowedSet =
    rawCategory === 'logo' ? ALLOWED_LOGO_TYPES : ALLOWED_FILE_TYPES;
  if (!allowedSet.has(contentType)) {
    return c.json(
      {
        error:
          rawCategory === 'logo'
            ? 'El logo debe ser PNG, JPG o WebP.'
            : `Formato no permitido (${contentType}). Sube imágenes, PDF, audio o documentos Office/CSV.`,
      },
      400
    );
  }

  const r2Enabled = Boolean(c.env.MEDIA);
  const maxBytes = r2Enabled
    ? rawCategory === 'logo'
      ? MAX_BYTES_LOGO
      : MAX_BYTES_R2
    : MAX_BYTES_D1_FALLBACK;

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength === 0) {
    return c.json({ error: 'El archivo está vacío.' }, 400);
  }
  if (bytes.byteLength > maxBytes) {
    const limitMb = (maxBytes / (1024 * 1024)).toFixed(1);
    return c.json(
      {
        error: r2Enabled
          ? `El archivo supera el límite máximo permitido (${limitMb} MB).`
          : `El archivo supera el límite temporal de respaldo (${limitMb} MB). Activa Cloudflare R2 para subir hasta 10 MB.`,
      },
      413
    );
  }

  // Validar contenido real (magic bytes) contra el tipo MIME declarado
  if (!matchesMagicBytes(bytes, contentType)) {
    return c.json(
      {
        error:
          'El contenido real del archivo no coincide con el formato declarado o contiene código no permitido.',
      },
      400
    );
  }

  // Validar cuota de almacenamiento del plan si está configurada
  const maxStorageMb = Number(tenantInfo.max_storage_mb ?? 0);
  if (maxStorageMb > 0) {
    const usedRow = await c.env.DB.prepare(
      'SELECT COALESCE(SUM(size_bytes), 0) AS total_bytes FROM media_files WHERE tenant_id = ?'
    )
      .bind(targetTenantId)
      .first<{ total_bytes: number }>();
    const usedBytes = Number(usedRow?.total_bytes ?? 0);
    if (usedBytes + bytes.byteLength > maxStorageMb * 1024 * 1024) {
      return c.json(
        {
          error: `Alcanzaste el límite de almacenamiento de tu plan (${maxStorageMb} MB). Elimina archivos antiguos o solicita ampliación.`,
          code: 'STORAGE_QUOTA_EXCEEDED',
        },
        413
      );
    }
  }

  const id = createId('med');
  const filename = sanitizeFilename(file.name || 'archivo', contentType);
  const ext = extensionForMime(contentType);
  const isPublic = rawCategory === 'logo' ? 1 : 0;
  let storageBackend: 'r2' | 'd1' = 'd1';
  let r2Key: string | null = null;
  let dataB64: string | null = null;

  if (c.env.MEDIA) {
    storageBackend = 'r2';
    r2Key = `tenants/${targetTenantId}/${rawCategory}/${id}.${ext}`;
    await c.env.MEDIA.put(r2Key, bytes, {
      httpMetadata: {
        contentType,
        cacheControl: isPublic
          ? 'public, max-age=31536000, immutable'
          : 'private, max-age=300',
      },
      customMetadata: {
        tenant_id: targetTenantId,
        category: rawCategory,
        filename,
      },
    });
  } else {
    storageBackend = 'd1';
    dataB64 = bytesToBase64(bytes);
  }

  const createdAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
  await c.env.DB.prepare(
    `INSERT INTO media_files (
       id, tenant_id, category, entity_type, entity_id, filename, content_type,
       size_bytes, storage_backend, r2_key, data_b64, is_public, uploaded_by_user_id, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      targetTenantId,
      rawCategory,
      entityType,
      entityId,
      filename,
      contentType,
      bytes.byteLength,
      storageBackend,
      r2Key,
      dataB64,
      isPublic,
      user.userId,
      createdAt
    )
    .run();

  apiLogger.info('MEDIA', 'FILE_UPLOADED', {
    tenant_id: targetTenantId,
    media_id: id,
    category: rawCategory,
    backend: storageBackend,
    size_bytes: bytes.byteLength,
  });

  const origin = new URL(c.req.url).origin;
  const summary = await hydrateMediaSummary(
    {
      id,
      tenant_id: targetTenantId,
      category: rawCategory,
      filename,
      content_type: contentType,
      size_bytes: bytes.byteLength,
      storage_backend: storageBackend,
      is_public: isPublic,
      created_at: createdAt,
    },
    origin,
    c.env.JWT_SECRET
  );

  return c.json({ file: summary }, 201);
});

/**
 * 5. Listar archivos adjuntos de una entidad del tenant (ej. entity_type=deal&entity_id=dl_...).
 */
mediaRoutes.get('/', requireAuth, requireTenantContext, async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const entityType = c.req.query('entity_type')?.trim();
  const entityId = c.req.query('entity_id')?.trim();
  const category = c.req.query('category')?.trim();

  const whereParts = ['tenant_id = ?'];
  const params: unknown[] = [tenantId];

  if (repRestricted) {
    whereParts.push(
      `(category = 'logo'
        OR uploaded_by_user_id = ?
        OR (entity_type = 'deal' AND entity_id IN (SELECT id FROM deals WHERE tenant_id = ? AND owner_id = ?))
        OR (entity_type = 'payment' AND entity_id IN (
          SELECT dp.id FROM deal_payments dp
          JOIN deals d ON d.id = dp.deal_id AND d.tenant_id = dp.tenant_id
          WHERE dp.tenant_id = ? AND d.owner_id = ?
        ))
        OR (entity_type = 'message' AND entity_id IN (
          SELECT m.id FROM messages m
          JOIN conversations cv ON cv.id = m.conversation_id AND cv.tenant_id = m.tenant_id
          WHERE m.tenant_id = ? AND cv.assigned_to_user_id = ?
        ))
        OR (entity_type = 'order_confirmation' AND entity_id IN (
          SELECT oc.id FROM order_confirmations oc
          LEFT JOIN deals d ON d.id = oc.deal_id AND d.tenant_id = oc.tenant_id
          LEFT JOIN conversations cv ON cv.id = oc.conversation_id AND cv.tenant_id = oc.tenant_id
          WHERE oc.tenant_id = ? AND (oc.created_by_user_id = ? OR d.owner_id = ? OR cv.assigned_to_user_id = ?)
        )))`
    );
    params.push(
      user.userId,
      tenantId,
      user.userId,
      tenantId,
      user.userId,
      tenantId,
      user.userId,
      tenantId,
      user.userId,
      user.userId,
      user.userId
    );
  }

  if (entityType) {
    whereParts.push('entity_type = ?');
    params.push(entityType);
  }
  if (entityId) {
    whereParts.push('entity_id = ?');
    params.push(entityId);
  }
  if (category) {
    whereParts.push('category = ?');
    params.push(category);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT id, tenant_id, category, entity_type, entity_id, filename, content_type,
            size_bytes, storage_backend, is_public, uploaded_by_user_id, created_at
     FROM media_files
     WHERE ${whereParts.join(' AND ')}
     ORDER BY created_at DESC
     LIMIT 100`
  )
    .bind(...params)
    .all<MediaFileRow>();

  const origin = new URL(c.req.url).origin;
  const files = await Promise.all(
    results.map((r) => hydrateMediaSummary(r, origin, c.env.JWT_SECRET))
  );

  return c.json({ files });
});

/**
 * 6. Descarga autenticada directa aislada por tenant (y por cartera si repRestricted).
 */
mediaRoutes.get('/:id', requireAuth, requireTenantContext, async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const id = c.req.param('id').trim();
  const download = c.req.query('download') === '1';

  const row = await c.env.DB.prepare(
    `SELECT * FROM media_files WHERE id = ? AND tenant_id = ?`
  )
    .bind(id, tenantId)
    .first<MediaFileRow>();

  if (!row) {
    return c.json({ error: 'Archivo no encontrado.' }, 404);
  }

  if (repRestricted && row.category !== 'logo' && row.uploaded_by_user_id !== user.userId) {
    let allowed = false;
    if (row.entity_type === 'deal' && row.entity_id) {
      const own = await c.env.DB.prepare(
        'SELECT 1 FROM deals WHERE id = ? AND tenant_id = ? AND owner_id = ?'
      )
        .bind(row.entity_id, tenantId, user.userId)
        .first();
      allowed = Boolean(own);
    } else if (row.entity_type === 'payment' && row.entity_id) {
      const own = await c.env.DB.prepare(
        `SELECT 1 FROM deal_payments dp
         JOIN deals d ON d.id = dp.deal_id AND d.tenant_id = dp.tenant_id
         WHERE dp.id = ? AND dp.tenant_id = ? AND d.owner_id = ?`
      )
        .bind(row.entity_id, tenantId, user.userId)
        .first();
      allowed = Boolean(own);
    } else if (row.entity_type === 'message' && row.entity_id) {
      const own = await c.env.DB.prepare(
        `SELECT 1 FROM messages m
         JOIN conversations cv ON cv.id = m.conversation_id AND cv.tenant_id = m.tenant_id
         WHERE m.id = ? AND m.tenant_id = ? AND cv.assigned_to_user_id = ?`
      )
        .bind(row.entity_id, tenantId, user.userId)
        .first();
      allowed = Boolean(own);
    } else if (row.entity_type === 'order_confirmation' && row.entity_id) {
      const own = await c.env.DB.prepare(
        `SELECT 1 FROM order_confirmations oc
         LEFT JOIN deals d ON d.id = oc.deal_id AND d.tenant_id = oc.tenant_id
         LEFT JOIN conversations cv ON cv.id = oc.conversation_id AND cv.tenant_id = oc.tenant_id
         WHERE oc.id = ? AND oc.tenant_id = ?
           AND (oc.created_by_user_id = ? OR d.owner_id = ? OR cv.assigned_to_user_id = ?)`
      )
        .bind(row.entity_id, tenantId, user.userId, user.userId, user.userId)
        .first();
      allowed = Boolean(own);
    }
    if (!allowed) {
      return c.json({ error: 'No tienes permiso para acceder a este archivo.' }, 403);
    }
  }

  const bytes = await readMediaBytes(row, c.env.MEDIA);
  if (!bytes) {
    return c.json({ error: 'Contenido no disponible.' }, 404);
  }

  return buildBinaryResponse({
    bytes,
    contentType: row.content_type,
    filename: row.filename,
    isPublic: false,
    download,
  });
});

/**
 * 7. Eliminar archivo (remueve objeto en Cloudflare R2 y registro en D1).
 */
mediaRoutes.delete('/:id', requireAuth, requireTenantContext, async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const id = c.req.param('id').trim();

  const row = await c.env.DB.prepare(
    `SELECT id, tenant_id, storage_backend, r2_key, uploaded_by_user_id
     FROM media_files
     WHERE id = ? AND tenant_id = ?`
  )
    .bind(id, tenantId)
    .first<{
      id: string;
      tenant_id: string;
      storage_backend: 'r2' | 'd1';
      r2_key: string | null;
      uploaded_by_user_id: string | null;
    }>();

  if (!row) {
    return c.json({ error: 'Archivo no encontrado.' }, 404);
  }

  const canDelete =
    user.role === 'AGENCY_ADMIN' ||
    user.role === 'CLIENT_OWNER' ||
    row.uploaded_by_user_id === user.userId;
  if (!canDelete) {
    return c.json(
      { error: 'Solo el Propietario o quien subió el archivo puede eliminarlo.' },
      403
    );
  }

  if (row.storage_backend === 'r2' && row.r2_key && c.env.MEDIA) {
    await c.env.MEDIA.delete(row.r2_key);
  }

  await c.env.DB.prepare(
    `DELETE FROM media_files WHERE id = ? AND tenant_id = ?`
  )
    .bind(id, tenantId)
    .run();

  apiLogger.info('MEDIA', 'FILE_DELETED', {
    tenant_id: tenantId,
    media_id: id,
    backend: row.storage_backend,
  });

  return c.json({ ok: true, id });
});
