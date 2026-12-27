/**
 * Motor ligero de Rate Limiting sobre Cloudflare D1 para proteger login,
 * recuperación de contraseña y endpoints públicos contra ataques de fuerza bruta
 * y abuso automatizado (compatible con Cloudflare Workers Free).
 */

const DEFAULT_ALLOWED_ORIGINS = [
  'https://entonsuite.monniagency.com',
  'https://monniagency.com',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

const LOCAL_DEV_ORIGIN_RE =
  /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/;

export function getClientIp(headers: { header: (name: string) => string | undefined }): string {
  const cfIp = headers.header('CF-Connecting-IP')?.trim();
  if (cfIp) return cfIp.slice(0, 64);
  const xff = headers.header('X-Forwarded-For')?.split(',')[0]?.trim();
  if (xff) return xff.slice(0, 64);
  return 'unknown';
}

export async function isRateLimited(
  db: D1Database,
  key: string
): Promise<{ blocked: boolean; retryAfterSec: number }> {
  const now = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare('SELECT blocked_until FROM auth_rate_limits WHERE key = ?')
    .bind(key)
    .first<{ blocked_until: number }>();

  if (row && Number(row.blocked_until) > now) {
    return { blocked: true, retryAfterSec: Number(row.blocked_until) - now };
  }
  return { blocked: false, retryAfterSec: 0 };
}

export async function recordRateLimitAttempt(params: {
  db: D1Database;
  key: string;
  maxAttempts: number;
  windowSeconds: number;
  blockSeconds: number;
}): Promise<{ allowed: boolean; attempts: number; retryAfterSec: number }> {
  const now = Math.floor(Date.now() / 1000);
  const row = await params.db
    .prepare(
      'SELECT attempts, window_started_at, blocked_until FROM auth_rate_limits WHERE key = ?'
    )
    .bind(params.key)
    .first<{ attempts: number; window_started_at: number; blocked_until: number }>();

  if (row && Number(row.blocked_until) > now) {
    return {
      allowed: false,
      attempts: Number(row.attempts),
      retryAfterSec: Number(row.blocked_until) - now,
    };
  }

  const inWindow =
    row != null && now - Number(row.window_started_at) < params.windowSeconds;
  const nextAttempts = inWindow ? Number(row.attempts) + 1 : 1;
  const nextWindowStart = inWindow ? Number(row.window_started_at) : now;
  const reachedLimit = nextAttempts >= params.maxAttempts;
  const nextBlockedUntil = reachedLimit ? now + params.blockSeconds : 0;

  await params.db
    .prepare(
      `INSERT INTO auth_rate_limits (key, attempts, window_started_at, blocked_until)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         attempts = excluded.attempts,
         window_started_at = excluded.window_started_at,
         blocked_until = excluded.blocked_until`
    )
    .bind(params.key, nextAttempts, nextWindowStart, nextBlockedUntil)
    .run();

  if (reachedLimit) {
    return {
      allowed: false,
      attempts: nextAttempts,
      retryAfterSec: params.blockSeconds,
    };
  }

  return {
    allowed: true,
    attempts: nextAttempts,
    retryAfterSec: 0,
  };
}

export async function clearRateLimit(db: D1Database, key: string): Promise<void> {
  await db
    .prepare('DELETE FROM auth_rate_limits WHERE key = ?')
    .bind(key)
    .run();
}

/**
 * Resuelve el dominio base seguro del frontend contra lista blanca (`CORS_ORIGINS`),
 * evitando envenenamiento de enlaces (Host/Origin Header Poisoning) en correos de recuperación.
 */
export function resolveAllowedAppOrigin(params: {
  reqOrigin?: string;
  corsOrigins?: string;
  appEnv?: string;
  fallback?: string;
}): string {
  const fallback = (
    params.fallback || 'https://entonsuite.monniagency.com'
  ).replace(/\/$/, '');
  const candidate = params.reqOrigin?.trim().replace(/\/$/, '');
  if (!candidate) return fallback;

  const configured = params.corsOrigins
    ? params.corsOrigins
        .split(',')
        .map((s) => s.trim().replace(/\/$/, ''))
        .filter(Boolean)
    : DEFAULT_ALLOWED_ORIGINS;

  if (configured.includes(candidate)) {
    return candidate;
  }

  const isDev = (params.appEnv ?? 'development') === 'development';
  if (isDev && LOCAL_DEV_ORIGIN_RE.test(candidate)) {
    return candidate;
  }

  return fallback;
}
