import { timingSafeEqualBytes } from './password';

export type IdPrefix =
  | 'ten'
  | 'usr'
  | 'rt'
  | 'aud'
  | 'cmp'
  | 'con'
  | 'pip'
  | 'stg'
  | 'dl'
  | 'act'
  | 'tag'
  | 'chn'
  | 'cnv'
  | 'msg'
  | 'med'
  | 'qr'
  | 'cfd'
  | 'prd'
  | 'var'
  | 'ofr'
  | 'soc'
  | 'dos'
  | 'dosv'
  | 'exp'
  | 'stk'
  | 'wfl'
  | 'wex'
  | 'trk'
  | 'cmr'
  | 'cms'
  | 'cmi'
  | 'di'
  | 'pay'
  | 'apt'
  | 'tpl'
  | 'req'
  | 'ggr'
  | 'gcr'
  | 'gpe'
  | 'gce'
  | 'gad'
  | 'gch'
  | 'grec'
  | 'brc'
  | 'brec'
  | 'bpay'
  | 'prt'
  | 'cnf'
  | 'cfmt'
  | 'ntf'
  | 'psub'
  | 'aia';

/**
 * Genera identificadores seguros con prefijo de dominio usando crypto.randomUUID().
 */
export function createId(prefix: IdPrefix): string {
  const raw = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  return `${prefix}_${raw}`;
}

export function generateSecretToken(prefix = 'whsec'): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${prefix}_${hex}`;
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function normalizeDomain(input?: string | null): string | null {
  if (!input) return null;
  const trimmed = input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]
    .trim();
  return trimmed || null;
}

export function normalizePhoneDigits(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d]/g, '');
  return digits.length >= 7 ? digits : null;
}

export function extractDomainFromEmail(email?: string | null): string | null {
  if (!email || !email.includes('@')) return null;
  const domain = email.split('@')[1]?.trim().toLowerCase();
  if (!domain) return null;
  const publicDomains = new Set([
    'gmail.com',
    'outlook.com',
    'hotmail.com',
    'yahoo.com',
    'icloud.com',
    'live.com',
    'proton.me',
    'protonmail.com',
  ]);
  if (publicDomains.has(domain)) return null;
  return domain;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value)
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Comparación en tiempo constante (hashea ambos valores a 32 bytes SHA-256 antes
 * de comparar para no filtrar longitud por timing).
 */
export async function timingSafeEqualStrings(
  provided: string,
  expected: string
): Promise<boolean> {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(provided)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  return timingSafeEqualBytes(new Uint8Array(a), new Uint8Array(b));
}

export async function signHmacSha256Hex(
  payload: string,
  secret: string
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(payload)
  );
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
