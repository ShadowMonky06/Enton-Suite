/**
 * Capa de almacenamiento de archivos R2-First para Enton Suite:
 * - Primario: Cloudflare R2 (`env.MEDIA`, hasta 10 MB por archivo, 10 GB gratis, 0 egress).
 * - Respaldo automático: Cloudflare D1 (`storage_backend = 'd1'`, hasta 1.5 MB)
 *   cuando R2 aún no ha sido vinculado en `wrangler.jsonc`.
 * - Seguridad: allowlist estricto de MIME, firmas HMAC-SHA256 con expiración
 *   para archivos privados (vouchers, adjuntos de inbox y archivos de negocio)
 *   y URL pública inmutable únicamente para logos de marca (`category = 'logo'`).
 */

import { signHmacSha256Hex, timingSafeEqualStrings } from './ids';

export type MediaCategory = 'logo' | 'voucher' | 'inbox_attachment' | 'deal_file';

export const R2_BUCKET_NAME = 'enton-suite-media';
export const MAX_BYTES_R2 = 10 * 1024 * 1024; // 10 MB en Cloudflare R2
export const MAX_BYTES_LOGO = 2 * 1024 * 1024; // 2 MB para logos
export const MAX_BYTES_D1_FALLBACK = 1_572_864; // 1.5 MB en respaldo D1
export const SIGNED_URL_TTL_SECONDS = 60 * 60 * 24; // 24 horas

export const ALLOWED_LOGO_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export const ALLOWED_FILE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/3gpp',
  'application/pdf',
  'audio/mpeg',
  'audio/ogg',
  'audio/mp4',
  'audio/webm',
  'audio/aac',
  'audio/amr',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/3gpp': '3gp',
  'application/pdf': 'pdf',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/webm': 'webm',
  'audio/aac': 'aac',
  'audio/amr': 'amr',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};

export interface MediaFileRow {
  id: string;
  tenant_id: string;
  category: MediaCategory;
  entity_type: string | null;
  entity_id: string | null;
  filename: string;
  content_type: string;
  size_bytes: number;
  storage_backend: 'r2' | 'd1';
  r2_key: string | null;
  data_b64: string | null;
  is_public: number;
  uploaded_by_user_id: string | null;
  created_at: string;
}

export interface HydratedMediaSummary {
  id: string;
  category: MediaCategory;
  filename: string;
  content_type: string;
  size_bytes: number;
  storage_backend: 'r2' | 'd1';
  is_public: boolean;
  public_url: string | null;
  signed_url: string;
  created_at: string;
}

export function sanitizeFilename(raw: string, contentType: string): string {
  const base = raw
    .replace(/[/\\]/g, '_')
    .replace(/[^\w.\-\s()]/g, '')
    .trim()
    .slice(0, 120);
  if (base && base.includes('.')) return base;
  const ext = MIME_TO_EXT[contentType] ?? 'bin';
  return `${base || 'archivo'}.${ext}`;
}

export function extensionForMime(contentType: string): string {
  return MIME_TO_EXT[contentType] ?? 'bin';
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, i + chunk);
    for (let j = 0; j < slice.length; j++) {
      binary += String.fromCharCode(slice[j]);
    }
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function signMediaAccess(params: {
  mediaId: string;
  tenantId: string;
  exp: number;
  secret: string;
}): Promise<string> {
  return signHmacSha256Hex(
    `enton-media:v1:${params.mediaId}:${params.tenantId}:${params.exp}`,
    params.secret
  );
}

export async function verifyMediaAccessSignature(params: {
  mediaId: string;
  tenantId: string;
  exp: number;
  sig: string;
  secret: string;
}): Promise<boolean> {
  if (!Number.isFinite(params.exp) || params.exp * 1000 < Date.now()) {
    return false;
  }
  const expected = await signMediaAccess({
    mediaId: params.mediaId,
    tenantId: params.tenantId,
    exp: params.exp,
    secret: params.secret,
  });
  return timingSafeEqualStrings(params.sig.toLowerCase(), expected.toLowerCase());
}

export async function buildSignedMediaUrl(params: {
  origin: string;
  mediaId: string;
  tenantId: string;
  secret?: string;
  ttlSeconds?: number;
}): Promise<string> {
  const base = params.origin.replace(/\/$/, '');
  const signingKey = params.secret?.trim();
  if (!signingKey) {
    return `${base}/api/v1/media/${encodeURIComponent(params.mediaId)}`;
  }
  const exp = Math.floor(Date.now() / 1000) + (params.ttlSeconds ?? SIGNED_URL_TTL_SECONDS);
  const sig = await signMediaAccess({
    mediaId: params.mediaId,
    tenantId: params.tenantId,
    exp,
    secret: signingKey,
  });
  return `${base}/api/v1/media/signed/${encodeURIComponent(params.mediaId)}?exp=${exp}&sig=${sig}`;
}

export async function hydrateMediaSummary(
  row: Pick<
    MediaFileRow,
    | 'id'
    | 'tenant_id'
    | 'category'
    | 'filename'
    | 'content_type'
    | 'size_bytes'
    | 'storage_backend'
    | 'is_public'
    | 'created_at'
  >,
  origin: string,
  secret?: string
): Promise<HydratedMediaSummary> {
  const base = origin.replace(/\/$/, '');
  const isPublic = Number(row.is_public) === 1 && row.category === 'logo';
  const publicUrl = isPublic
    ? `${base}/api/v1/media/public/${encodeURIComponent(row.id)}`
    : null;
  const signedUrl =
    publicUrl ??
    (await buildSignedMediaUrl({
      origin: base,
      mediaId: row.id,
      tenantId: row.tenant_id,
      secret,
    }));

  return {
    id: row.id,
    category: row.category,
    filename: row.filename,
    content_type: row.content_type,
    size_bytes: Number(row.size_bytes ?? 0),
    storage_backend: row.storage_backend,
    is_public: isPublic,
    public_url: publicUrl,
    signed_url: signedUrl,
    created_at: row.created_at,
  };
}

export async function readMediaBytes(
  row: MediaFileRow,
  r2Bucket?: R2Bucket
): Promise<Uint8Array | null> {
  if (row.storage_backend === 'r2') {
    if (!r2Bucket || !row.r2_key) return null;
    const obj = await r2Bucket.get(row.r2_key);
    if (!obj) return null;
    const buf = await obj.arrayBuffer();
    return new Uint8Array(buf);
  }
  if (!row.data_b64) return null;
  return base64ToBytes(row.data_b64);
}

/**
 * Almacena bytes descargados de un canal entrante (p. ej. stickers, imágenes,
 * audios, videos o documentos de WhatsApp Cloud API) en R2 o respaldo D1.
 */
export async function storeInboundMediaBytes(params: {
  db: D1Database;
  mediaBucket?: R2Bucket;
  mediaId: string;
  tenantId: string;
  bytes: Uint8Array;
  contentType: string;
  filename: string;
  entityType?: string | null;
  entityId?: string | null;
}): Promise<string | null> {
  const normalizedType = params.contentType.split(';')[0].trim().toLowerCase();
  if (!ALLOWED_FILE_TYPES.has(normalizedType)) {
    return null;
  }
  const sizeBytes = params.bytes.byteLength;
  if (sizeBytes <= 0) return null;

  const hasR2 = Boolean(params.mediaBucket);
  const maxAllowed = hasR2 ? MAX_BYTES_R2 : MAX_BYTES_D1_FALLBACK;
  if (sizeBytes > maxAllowed) {
    return null;
  }

  const safeFilename = sanitizeFilename(params.filename, normalizedType);
  const ext = extensionForMime(normalizedType);

  let storageBackend: 'r2' | 'd1' = 'd1';
  let r2Key: string | null = null;
  let dataB64: string | null = null;

  if (params.mediaBucket) {
    storageBackend = 'r2';
    r2Key = `${params.tenantId}/inbox_attachment/${params.mediaId}.${ext}`;
    await params.mediaBucket.put(r2Key, params.bytes, {
      httpMetadata: { contentType: normalizedType },
      customMetadata: {
        tenantId: params.tenantId,
        category: 'inbox_attachment',
        filename: safeFilename,
      },
    });
  } else {
    dataB64 = bytesToBase64(params.bytes);
  }

  await params.db
    .prepare(
      `INSERT INTO media_files (
         id, tenant_id, category, entity_type, entity_id, filename,
         content_type, size_bytes, storage_backend, r2_key, data_b64,
         is_public, uploaded_by_user_id
       ) VALUES (?, ?, 'inbox_attachment', ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)`
    )
    .bind(
      params.mediaId,
      params.tenantId,
      params.entityType ?? null,
      params.entityId ?? null,
      safeFilename,
      normalizedType,
      sizeBytes,
      storageBackend,
      r2Key,
      dataB64
    )
    .run();

  return params.mediaId;
}
