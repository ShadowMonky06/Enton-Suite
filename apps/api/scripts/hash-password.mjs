import { webcrypto } from 'node:crypto';

// Uso: node scripts/hash-password.mjs "TuClaveSegura123!" [correo@ejemplo.com]
const password = process.argv[2];
const email = process.argv[3] || 'admin@entoncrm.com';

if (!password || password.length < 8) {
  console.error(
    'Uso: node scripts/hash-password.mjs "<contraseña_min_8_chars>" [correo]'
  );
  process.exit(1);
}

const ITERATIONS = 100_000;
const salt = webcrypto.getRandomValues(new Uint8Array(16));
const baseKey = await webcrypto.subtle.importKey(
  'raw',
  new TextEncoder().encode(password),
  { name: 'PBKDF2' },
  false,
  ['deriveBits']
);
const bits = await webcrypto.subtle.deriveBits(
  { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
  baseKey,
  256
);

const toHex = (u8) =>
  Array.from(u8)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

const hash = `pbkdf2_sha256$${ITERATIONS}$${toHex(salt)}$${toHex(new Uint8Array(bits))}`;
console.log('\nHash PBKDF2-SHA256 generado:\n');
console.log(hash);
console.log('\nComando SQL para actualizar en Cloudflare D1 (PowerShell):\n');
console.log(
  `npx wrangler d1 execute enton-crm-db --remote --command="UPDATE users SET password_hash = '${hash}' WHERE email = '${email}';"`
);
console.log('');
