/**
 * Motor Web Push nativo en Web Crypto API (RFC 8291 `aes128gcm` + RFC 8292 VAPID ES256).
 * Cero dependencias externas, 100% compatible con Cloudflare Workers Free ($0/mes).
 * Auto-genera y cifra en D1 las llaves VAPID P-256 al primer uso si no existen.
 */

import {
  decryptSecret,
  encryptSecret,
  resolveSecretKeyMaterial,
} from './crypto';
import { apiLogger } from './logger';
import { AppEnv } from '../types/env';

export interface VapidKeyBundle {
  subject: string;
  publicKeyB64Url: string;
  privateJwk: JsonWebKey;
}

export interface PushSubscriptionRecord {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface WebPushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  category?: string;
  priority?: 'normal' | 'high';
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const bin = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((s, c) => s + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function hmacSha256(
  keyBytes: Uint8Array,
  data: Uint8Array
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(keyBytes),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, toArrayBuffer(data));
  return new Uint8Array(sig);
}

/**
 * HKDF-SHA256 (RFC 5869) extract + expand de longitud exacta <= 32 bytes.
 */
async function hkdfExpand(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  length: number
): Promise<Uint8Array> {
  const prk = await hmacSha256(salt, ikm);
  const t1 = await hmacSha256(prk, concatBytes(info, new Uint8Array([1])));
  return t1.slice(0, length);
}

/**
 * Obtiene (o genera y guarda cifrado en D1) el par de llaves VAPID P-256 de la plataforma.
 */
export async function getOrCreateVapidKeys(
  env: AppEnv['Bindings']
): Promise<VapidKeyBundle> {
  const keyMaterial = resolveSecretKeyMaterial(env);
  const existing = await env.DB.prepare(
    `SELECT subject, public_key_b64url, private_jwk_enc
     FROM platform_vapid_keys
     WHERE id = 'default'
     LIMIT 1`
  ).first<{
    subject: string;
    public_key_b64url: string;
    private_jwk_enc: string;
  }>();

  if (existing?.public_key_b64url && existing.private_jwk_enc) {
    try {
      const decrypted = await decryptSecret(
        existing.private_jwk_enc,
        keyMaterial
      );
      if (decrypted) {
        const jwk = JSON.parse(decrypted) as JsonWebKey;
        return {
          subject: existing.subject || 'mailto:soporte@monniagency.com',
          publicKeyB64Url: existing.public_key_b64url,
          privateJwk: jwk,
        };
      }
    } catch {
      // Regenerar si cambió la llave de cifrado en dev
    }
  }

  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;

  const rawPub = new Uint8Array(
    (await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer
  );
  const privateJwk = (await crypto.subtle.exportKey(
    'jwk',
    pair.privateKey
  )) as JsonWebKey;
  const publicKeyB64Url = bytesToBase64Url(rawPub);
  const privateJwkEnc = keyMaterial
    ? await encryptSecret(JSON.stringify(privateJwk), keyMaterial)
    : JSON.stringify(privateJwk);
  const subject = 'mailto:soporte@monniagency.com';

  await env.DB.prepare(
    `INSERT OR REPLACE INTO platform_vapid_keys
       (id, subject, public_key_b64url, private_jwk_enc, created_at)
     VALUES ('default', ?, ?, ?, datetime('now'))`
  )
    .bind(subject, publicKeyB64Url, privateJwkEnc)
    .run();

  return { subject, publicKeyB64Url, privateJwk };
}

/**
 * Construye el encabezado RFC 8292 `Authorization: vapid t=..., k=...`.
 */
export async function buildVapidAuthHeader(params: {
  endpoint: string;
  vapid: VapidKeyBundle;
}): Promise<string> {
  const origin = new URL(params.endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 60 * 60;
  const headerB64 = bytesToBase64Url(
    new TextEncoder().encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
  );
  const payloadB64 = bytesToBase64Url(
    new TextEncoder().encode(
      JSON.stringify({ aud: origin, exp, sub: params.vapid.subject })
    )
  );
  const signingInput = `${headerB64}.${payloadB64}`;

  const privateKey = await crypto.subtle.importKey(
    'jwk',
    params.vapid.privateJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const rawSig = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      privateKey,
      toArrayBuffer(new TextEncoder().encode(signingInput))
    )
  );

  const jwt = `${signingInput}.${bytesToBase64Url(rawSig)}`;
  return `vapid t=${jwt}, k=${params.vapid.publicKeyB64Url}`;
}

/**
 * Cifra un payload JSON según RFC 8291 (`aes128gcm`) para Web Push.
 */
export async function encryptWebPushPayload(params: {
  payloadJson: string;
  p256dh: string;
  auth: string;
}): Promise<Uint8Array> {
  const uaPublicBytes = base64UrlToBytes(params.p256dh);
  const authSecret = base64UrlToBytes(params.auth);

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(uaPublicBytes),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const asKeyPair = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )) as CryptoKeyPair;

  const asPublicBytes = new Uint8Array(
    (await crypto.subtle.exportKey('raw', asKeyPair.publicKey)) as ArrayBuffer
  );

  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'ECDH',
        public: uaPublicKey,
      } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      asKeyPair.privateKey,
      256
    )
  );

  const keyInfo = concatBytes(
    new TextEncoder().encode('WebPush: info\0'),
    uaPublicBytes,
    asPublicBytes
  );
  const ikm = await hkdfExpand(authSecret, sharedSecret, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdfExpand(
    salt,
    ikm,
    new TextEncoder().encode('Content-Encoding: aes128gcm\0'),
    16
  );
  const nonce = await hkdfExpand(
    salt,
    ikm,
    new TextEncoder().encode('Content-Encoding: nonce\0'),
    12
  );

  const aesKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(cek),
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );

  // Delimitador final de registro RFC 8188: 0x02
  const plaintext = concatBytes(
    new TextEncoder().encode(params.payloadJson),
    new Uint8Array([2])
  );

  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(nonce) },
      aesKey,
      toArrayBuffer(plaintext)
    )
  );

  // Cabecera aes128gcm: salt(16) + recordSize(4, 4096) + idLen(1, 65) + asPublicBytes(65)
  const rsBytes = new Uint8Array(4);
  new DataView(rsBytes.buffer).setUint32(0, 4096, false);
  const header = concatBytes(
    salt,
    rsBytes,
    new Uint8Array([asPublicBytes.byteLength]),
    asPublicBytes
  );

  return concatBytes(header, ciphertext);
}

/**
 * Envía una notificación Web Push cifrada a un dispositivo suscrito y limpia suscripciones expiradas (404/410).
 */
export async function sendWebPushToSubscription(params: {
  env: AppEnv['Bindings'];
  vapid: VapidKeyBundle;
  subscription: PushSubscriptionRecord;
  payload: WebPushPayload;
}): Promise<{ ok: boolean; status?: number; expired?: boolean; error?: string }> {
  try {
    const authHeader = await buildVapidAuthHeader({
      endpoint: params.subscription.endpoint,
      vapid: params.vapid,
    });
    const encryptedBody = await encryptWebPushPayload({
      payloadJson: JSON.stringify(params.payload),
      p256dh: params.subscription.p256dh,
      auth: params.subscription.auth,
    });

    const res = await fetch(params.subscription.endpoint, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '86400',
        Urgency: params.payload.priority === 'high' ? 'high' : 'normal',
      },
      body: toArrayBuffer(encryptedBody),
    });

    if (res.status === 404 || res.status === 410) {
      await params.env.DB.prepare(
        `DELETE FROM push_subscriptions WHERE id = ?`
      )
        .bind(params.subscription.id)
        .run();
      return { ok: false, status: res.status, expired: true };
    }

    if (!res.ok) {
      const errText = (await res.text().catch(() => '')).slice(0, 200);
      await params.env.DB.prepare(
        `UPDATE push_subscriptions SET last_error = ?, updated_at = datetime('now') WHERE id = ?`
      )
        .bind(`HTTP ${res.status}: ${errText}`, params.subscription.id)
        .run();
      return { ok: false, status: res.status, error: errText || `HTTP ${res.status}` };
    }

    await params.env.DB.prepare(
      `UPDATE push_subscriptions SET last_sent_at = datetime('now'), last_error = NULL, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(params.subscription.id)
      .run();
    return { ok: true, status: res.status };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    apiLogger.warn('NOTIFICATIONS', 'WEB_PUSH_SEND_ERROR', {
      sub_id: params.subscription.id,
      error: msg,
    });
    return { ok: false, error: msg };
  }
}
