/**
 * Cifrado autenticado AES-256-GCM (Web Crypto API, nativo en Cloudflare Workers)
 * para proteger credenciales sensibles por tenant (Access Tokens y App Secrets de Meta,
 * API Keys de Resend, etc.) en reposo dentro de Cloudflare D1.
 */

const ENC_PREFIX = 'enc:v1:';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4));
  const binary = atob(padded + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Deriva una llave AES-256 determinística con separación de dominio.
 * Usa ENCRYPTION_KEY si está configurado; de lo contrario deriva de JWT_SECRET
 * para operar cifrado desde el primer despliegue sin configuración adicional.
 */
async function deriveAesKey(masterMaterial: string): Promise<CryptoKey> {
  const normalized = masterMaterial.trim();
  if (normalized.length < 16) {
    throw new Error('Material criptográfico insuficiente para cifrar secretos.');
  }
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`enton-suite:secrets:v1:${normalized}`)
  );
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export function resolveSecretKeyMaterial(env: {
  ENCRYPTION_KEY?: string;
  JWT_SECRET?: string;
}): string | null {
  const explicit = env.ENCRYPTION_KEY?.trim();
  if (explicit && explicit.length >= 16) return explicit;
  const fallback = env.JWT_SECRET?.trim();
  if (fallback && fallback.length >= 16) return fallback;
  return null;
}

export function isEncryptedSecret(value: string | null | undefined): boolean {
  return Boolean(value && value.startsWith(ENC_PREFIX));
}

export async function encryptSecret(
  plaintext: string,
  masterMaterial: string
): Promise<string> {
  const clean = plaintext.trim();
  if (!clean) return '';
  const key = await deriveAesKey(masterMaterial);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(clean)
  );
  return `${ENC_PREFIX}${toBase64Url(iv)}:${toBase64Url(new Uint8Array(cipherBuffer))}`;
}

export async function decryptSecret(
  stored: string | null | undefined,
  masterMaterial: string | null
): Promise<string | null> {
  if (!stored) return null;
  const trimmed = stored.trim();
  if (!trimmed) return null;

  // Compatibilidad con registros heredados/sandbox sin prefijo cifrado
  if (!trimmed.startsWith(ENC_PREFIX)) {
    return trimmed;
  }

  if (!masterMaterial) {
    throw new Error('No hay llave de cifrado disponible para descifrar secretos.');
  }

  const parts = trimmed.slice(ENC_PREFIX.length).split(':');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error('Formato de secreto cifrado inválido.');
  }

  const key = await deriveAesKey(masterMaterial);
  const iv = fromBase64Url(parts[0]);
  const ciphertext = fromBase64Url(parts[1]);
  const plainBuffer = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    ciphertext as unknown as BufferSource
  );
  return new TextDecoder().decode(plainBuffer);
}
