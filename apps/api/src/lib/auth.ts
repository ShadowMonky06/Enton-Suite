import { AuthContext } from '../types/env';

export const ACCESS_TOKEN_TTL_SECONDS = 60 * 30; // 30 minutos
export const REFRESH_TOKEN_TTL_DAYS = 14;

export class AuthConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthConfigError';
  }
}

function requireJwtSecret(secret?: string): string {
  const trimmed = secret?.trim();
  if (!trimmed || trimmed.length < 16) {
    throw new AuthConfigError(
      'JWT_SECRET no está configurado o es demasiado corto (mínimo 16 caracteres).'
    );
  }
  return trimmed;
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes =
    typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecodeToString(str: string): string {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4));
  const binary = atob(padded + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function base64UrlDecodeToBytes(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4));
  const binary = atob(padded + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signAccessToken(
  payload: AuthContext,
  secret?: string,
  expiresInSeconds = ACCESS_TOKEN_TTL_SECONDS
): Promise<string> {
  const validSecret = requireJwtSecret(secret);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = base64UrlEncode(
    JSON.stringify({
      ...payload,
      iat: now,
      exp: now + expiresInSeconds,
    })
  );
  const data = `${header}.${body}`;
  const key = await importHmacKey(validSecret);
  const sigBuffer = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(data)
  );
  const signature = base64UrlEncode(new Uint8Array(sigBuffer));
  return `${data}.${signature}`;
}

export async function verifyAccessToken(
  token: string,
  secret?: string
): Promise<AuthContext | null> {
  const validSecret = requireJwtSecret(secret);
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const data = `${header}.${body}`;

  let sigBytes: Uint8Array;
  try {
    sigBytes = base64UrlDecodeToBytes(sig);
  } catch {
    return null;
  }

  const key = await importHmacKey(validSecret);
  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    sigBytes,
    new TextEncoder().encode(data)
  );
  if (!valid) return null;

  try {
    const parsed = JSON.parse(base64UrlDecodeToString(body)) as AuthContext & {
      exp?: number;
    };
    const now = Math.floor(Date.now() / 1000);
    if (!parsed.exp || parsed.exp < now) return null;
    return {
      userId: parsed.userId,
      email: parsed.email,
      name: parsed.name,
      role: parsed.role,
      roleLabel: parsed.roleLabel ?? 'Usuario Comercial',
      tenantId: parsed.tenantId ?? null,
      allowedModules: Array.isArray(parsed.allowedModules)
        ? parsed.allowedModules
        : [],
    };
  } catch {
    return null;
  }
}

export function generateOpaqueRefreshToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return base64UrlEncode(bytes);
}

export async function hashOpaqueToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(token)
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function refreshTokenExpiryIso(): string {
  const dt = new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  return dt.toISOString();
}
