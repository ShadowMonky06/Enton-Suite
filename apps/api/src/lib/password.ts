/**
 * Hashing seguro de contraseñas con PBKDF2-SHA256 usando Web Crypto API nativa
 * de Cloudflare Workers (máximo soportado por Workers: 100,000 iteraciones).
 * Formato guardado: pbkdf2_sha256$100000$<saltHex>$<hashHex>
 */

const ITERATIONS = 100_000;
const KEY_LENGTH_BITS = 256;
const SALT_LENGTH_BYTES = 16;

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function fromHex(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function deriveKey(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<Uint8Array> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    KEY_LENGTH_BITS
  );

  return new Uint8Array(bits);
}

export async function hashPassword(plainPassword: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_LENGTH_BYTES));
  const derived = await deriveKey(plainPassword, salt, ITERATIONS);
  return `pbkdf2_sha256$${ITERATIONS}$${toHex(salt)}$${toHex(derived)}`;
}

export async function verifyPassword(
  plainPassword: string,
  storedHash: string
): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') {
    return false;
  }

  const iterations = Number(parts[1]);
  if (
    !Number.isFinite(iterations) ||
    iterations < 10_000 ||
    iterations > 100_000
  ) {
    return false;
  }

  try {
    const salt = fromHex(parts[2]);
    const expected = fromHex(parts[3]);
    const actual = await deriveKey(plainPassword, salt, iterations);
    return timingSafeEqualBytes(actual, expected);
  } catch {
    return false;
  }
}
