import { Hono } from 'hono';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  AuthConfigError,
  generateOpaqueRefreshToken,
  hashOpaqueToken,
  refreshTokenExpiryIso,
  signAccessToken,
} from '../../lib/auth';
import { createId } from '../../lib/ids';
import { apiLogger } from '../../lib/logger';
import { hashPassword, verifyPassword } from '../../lib/password';
import { requireAuth } from '../../middleware/auth.middleware';
import { ALL_CRM_MODULES, AppEnv, CrmModuleId, UserRole } from '../../types/env';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const refreshSchema = z.object({
  refresh_token: z.string().min(16),
});

const changePasswordSchema = z.object({
  current_password: z.string().min(1, 'Ingresa tu contraseña actual.'),
  new_password: z
    .string()
    .min(10, 'La nueva contraseña debe tener al menos 10 caracteres.')
    .max(128, 'La nueva contraseña no puede superar 128 caracteres.')
    .refine(
      (val) => /[A-Za-z]/.test(val) && /\d/.test(val),
      'La nueva contraseña debe incluir al menos una letra y un número.'
    ),
});

const logoutAllSchema = z.object({
  keep_current_session: z.boolean().optional().default(true),
});

interface UserDbRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  role: UserRole;
  role_label: string;
  tenant_id: string | null;
  active: number;
  allowed_modules: string;
}

interface TenantBrandRow {
  id: string;
  slug: string;
  name: string;
  industry: string;
  currency: string;
  timezone: string;
  plan: string;
  status: string;
  business_model: 'B2C' | 'B2B' | 'HYBRID';
  logo_url: string | null;
  brand_primary: string;
  brand_secondary: string;
  login_motion: string;
  tagline: string;
  email_domain: string | null;
  enabled_modules: string;
}

function parseModules(raw: string): CrmModuleId[] {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter((m): m is CrmModuleId =>
        ALL_CRM_MODULES.includes(m as CrmModuleId)
      );
    }
  } catch {
    // ignore malformed json
  }
  return ['dashboard', 'companies', 'contacts', 'pipeline', 'tasks'];
}

export const authRoutes = new Hono<AppEnv>();

authRoutes.post('/login', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos de acceso inválidos.', details: parsed.error.flatten() },
      400
    );
  }

  const user = await c.env.DB.prepare(
    `SELECT id, email, password_hash, name, role, role_label, tenant_id, active, allowed_modules
     FROM users
     WHERE lower(email) = lower(?)`
  )
    .bind(parsed.data.email.trim())
    .first<UserDbRow>();

  if (!user) {
    apiLogger.warn('AUTH', 'LOGIN_USER_NOT_FOUND', {
      email: parsed.data.email.trim().toLowerCase(),
    });
    return c.json({ error: 'Correo o contraseña incorrectos.' }, 401);
  }

  if (user.active !== 1) {
    apiLogger.warn('AUTH', 'LOGIN_USER_INACTIVE', { user_id: user.id });
    return c.json(
      { error: 'Tu usuario está desactivado por el administrador.' },
      403
    );
  }

  let tenant: TenantBrandRow | null = null;
  if (user.tenant_id) {
    tenant = await c.env.DB.prepare(
      `SELECT id, slug, name, industry, currency, timezone, plan, status, business_model,
              logo_url, brand_primary, brand_secondary, login_motion, tagline, email_domain, enabled_modules
       FROM tenants
       WHERE id = ?`
    )
      .bind(user.tenant_id)
      .first<TenantBrandRow>();

    if (tenant?.status === 'suspended') {
      return c.json(
        { error: 'La cuenta de tu empresa está suspendida. Contacta a tu agencia.' },
        403
      );
    }
  }

  const valid = await verifyPassword(parsed.data.password, user.password_hash);
  if (!valid) {
    apiLogger.warn('AUTH', 'LOGIN_INVALID_PASSWORD', { user_id: user.id });
    return c.json({ error: 'Correo o contraseña incorrectos.' }, 401);
  }

  const authPayload = {
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    roleLabel: user.role_label,
    tenantId: user.tenant_id,
    allowedModules: parseModules(user.allowed_modules),
  };

  try {
    const accessToken = await signAccessToken(authPayload, c.env.JWT_SECRET);
    const refreshToken = generateOpaqueRefreshToken();
    const refreshHash = await hashOpaqueToken(refreshToken);

    await c.env.DB.prepare(
      `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
       VALUES (?, ?, ?, ?)`
    )
      .bind(createId('rt'), user.id, refreshHash, refreshTokenExpiryIso())
      .run();

    await recordAuditLog(c.env.DB, {
      tenantId: user.tenant_id,
      actorUserId: user.id,
      category: 'AUTH',
      event: 'LOGIN_SUCCESS',
      message: `${user.name} inició sesión en Enton CRM.`,
    });

    apiLogger.info('AUTH', 'LOGIN_SUCCESS', {
      user_id: user.id,
      role: user.role,
      tenant_id: user.tenant_id,
    });

    return c.json({
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      user: {
        id: authPayload.userId,
        email: authPayload.email,
        name: authPayload.name,
        role: authPayload.role,
        role_label: authPayload.roleLabel,
        tenant_id: authPayload.tenantId,
        allowed_modules: authPayload.allowedModules,
      },
      tenant: tenant
        ? {
            ...tenant,
            enabled_modules: parseModules(tenant.enabled_modules),
          }
        : null,
    });
  } catch (err) {
    if (err instanceof AuthConfigError) {
      apiLogger.error('AUTH', 'JWT_SECRET_MISCONFIGURED', {
        message: err.message,
      });
      return c.json(
        { error: 'Servicio de autenticación no configurado (JWT_SECRET).' },
        500
      );
    }
    throw err;
  }
});

authRoutes.post('/refresh', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = refreshSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Refresh token inválido.' }, 400);
  }

  const incomingHash = await hashOpaqueToken(parsed.data.refresh_token);
  const tokenRow = await c.env.DB.prepare(
    `SELECT rt.id AS token_id, rt.user_id, rt.expires_at, rt.revoked_at,
            u.email, u.name, u.role, u.role_label, u.tenant_id, u.active, u.allowed_modules
     FROM refresh_tokens rt
     JOIN users u ON u.id = rt.user_id
     WHERE rt.token_hash = ?`
  )
    .bind(incomingHash)
    .first<{
      token_id: string;
      user_id: string;
      expires_at: string;
      revoked_at: string | null;
      email: string;
      name: string;
      role: UserRole;
      role_label: string;
      tenant_id: string | null;
      active: number;
      allowed_modules: string;
    }>();

  if (!tokenRow || tokenRow.revoked_at) {
    return c.json({ error: 'Sesión expirada o revocada.' }, 401);
  }

  if (new Date(tokenRow.expires_at).getTime() < Date.now()) {
    return c.json({ error: 'Refresh token expirado.' }, 401);
  }

  if (tokenRow.active !== 1) {
    return c.json({ error: 'Usuario desactivado.' }, 403);
  }

  if (tokenRow.tenant_id) {
    const t = await c.env.DB.prepare('SELECT status FROM tenants WHERE id = ?')
      .bind(tokenRow.tenant_id)
      .first<{ status: string }>();
    if (t?.status === 'suspended') {
      return c.json({ error: 'Empresa suspendida.' }, 403);
    }
  }

  const authPayload = {
    userId: tokenRow.user_id,
    email: tokenRow.email,
    name: tokenRow.name,
    role: tokenRow.role,
    roleLabel: tokenRow.role_label,
    tenantId: tokenRow.tenant_id,
    allowedModules: parseModules(tokenRow.allowed_modules),
  };

  try {
    const accessToken = await signAccessToken(authPayload, c.env.JWT_SECRET);
    const nextRefresh = generateOpaqueRefreshToken();
    const nextHash = await hashOpaqueToken(nextRefresh);

    // Rotación atómica: revocar anterior e insertar el nuevo refresh token
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE id = ?`
      ).bind(tokenRow.token_id),
      c.env.DB.prepare(
        `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
         VALUES (?, ?, ?, ?)`
      ).bind(createId('rt'), tokenRow.user_id, nextHash, refreshTokenExpiryIso()),
    ]);

    return c.json({
      access_token: accessToken,
      refresh_token: nextRefresh,
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      user: {
        id: authPayload.userId,
        email: authPayload.email,
        name: authPayload.name,
        role: authPayload.role,
        role_label: authPayload.roleLabel,
        tenant_id: authPayload.tenantId,
        allowed_modules: authPayload.allowedModules,
      },
    });
  } catch (err) {
    if (err instanceof AuthConfigError) {
      return c.json({ error: 'JWT_SECRET no configurado.' }, 500);
    }
    throw err;
  }
});

authRoutes.post('/logout', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = refreshSchema.safeParse(body);
  if (parsed.success) {
    const tokenHash = await hashOpaqueToken(parsed.data.refresh_token);
    await c.env.DB.prepare(
      `UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE token_hash = ?`
    )
      .bind(tokenHash)
      .run();
  }
  return c.json({ ok: true });
});

authRoutes.get('/me', requireAuth, async (c) => {
  const current = c.get('user');
  const userRow = await c.env.DB.prepare(
    `SELECT id, email, name, role, role_label, tenant_id, active, allowed_modules
     FROM users
     WHERE id = ?`
  )
    .bind(current.userId)
    .first<Omit<UserDbRow, 'password_hash'>>();

  if (!userRow || userRow.active !== 1) {
    return c.json({ error: 'Usuario no disponible.' }, 401);
  }

  let tenant: TenantBrandRow | null = null;
  if (userRow.tenant_id) {
    tenant = await c.env.DB.prepare(
      `SELECT id, slug, name, industry, currency, timezone, plan, status, business_model,
              logo_url, brand_primary, brand_secondary, login_motion, tagline, email_domain, enabled_modules
       FROM tenants
       WHERE id = ?`
    )
      .bind(userRow.tenant_id)
      .first<TenantBrandRow>();
  }

  return c.json({
    user: {
      id: userRow.id,
      email: userRow.email,
      name: userRow.name,
      role: userRow.role,
      role_label: userRow.role_label,
      tenant_id: userRow.tenant_id,
      allowed_modules: parseModules(userRow.allowed_modules),
    },
    tenant: tenant
      ? {
          ...tenant,
          enabled_modules: parseModules(tenant.enabled_modules),
        }
      : null,
  });
});

authRoutes.post('/change-password', requireAuth, async (c) => {
  const currentUser = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = changePasswordSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error:
          parsed.error.issues[0]?.message || 'Datos de contraseña inválidos.',
      },
      400
    );
  }

  if (parsed.data.current_password === parsed.data.new_password) {
    return c.json(
      { error: 'La nueva contraseña debe ser diferente a la actual.' },
      400
    );
  }

  const userRow = await c.env.DB.prepare(
    `SELECT id, email, password_hash, name, role, role_label, tenant_id, active, allowed_modules
     FROM users
     WHERE id = ?`
  )
    .bind(currentUser.userId)
    .first<UserDbRow>();

  if (!userRow || userRow.active !== 1) {
    return c.json({ error: 'Usuario no encontrado.' }, 404);
  }

  const matches = await verifyPassword(
    parsed.data.current_password,
    userRow.password_hash
  );
  if (!matches) {
    return c.json({ error: 'La contraseña actual es incorrecta.' }, 401);
  }

  const nextHash = await hashPassword(parsed.data.new_password);
  const authPayload = {
    userId: userRow.id,
    email: userRow.email,
    name: userRow.name,
    role: userRow.role,
    roleLabel: userRow.role_label,
    tenantId: userRow.tenant_id,
    allowedModules: parseModules(userRow.allowed_modules),
  };

  try {
    const accessToken = await signAccessToken(authPayload, c.env.JWT_SECRET);
    const refreshToken = generateOpaqueRefreshToken();
    const refreshHash = await hashOpaqueToken(refreshToken);

    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`
      ).bind(nextHash, userRow.id),
      c.env.DB.prepare(
        `UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`
      ).bind(userRow.id),
      c.env.DB.prepare(
        `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
         VALUES (?, ?, ?, ?)`
      ).bind(createId('rt'), userRow.id, refreshHash, refreshTokenExpiryIso()),
    ]);

    await recordAuditLog(c.env.DB, {
      tenantId: userRow.tenant_id,
      actorUserId: userRow.id,
      category: 'AUTH',
      event: 'PASSWORD_CHANGED',
      message: `${userRow.name} actualizó su contraseña y cerró otras sesiones activas.`,
    });

    apiLogger.info('AUTH', 'PASSWORD_CHANGED', { user_id: userRow.id });
    return c.json({
      ok: true,
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      other_sessions_revoked: true,
    });
  } catch (err) {
    if (err instanceof AuthConfigError) {
      return c.json(
        { error: 'Servicio de autenticación no configurado (JWT_SECRET).' },
        500
      );
    }
    throw err;
  }
});

authRoutes.post('/logout-all', requireAuth, async (c) => {
  const currentUser = c.get('user');
  const rawBody = await c.req.json().catch(() => ({}));
  const parsed = logoutAllSchema.safeParse(rawBody ?? {});
  const keepCurrent = parsed.success ? parsed.data.keep_current_session : true;

  const userRow = await c.env.DB.prepare(
    `SELECT id, email, name, role, role_label, tenant_id, active, allowed_modules
     FROM users
     WHERE id = ?`
  )
    .bind(currentUser.userId)
    .first<Omit<UserDbRow, 'password_hash'>>();

  if (!userRow || userRow.active !== 1) {
    return c.json({ error: 'Usuario no disponible.' }, 401);
  }

  if (!keepCurrent) {
    await c.env.DB.prepare(
      `UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`
    )
      .bind(userRow.id)
      .run();

    await recordAuditLog(c.env.DB, {
      tenantId: userRow.tenant_id,
      actorUserId: userRow.id,
      category: 'AUTH',
      event: 'SESSIONS_REVOKED',
      message: `${userRow.name} cerró todas sus sesiones activas.`,
    });

    return c.json({ ok: true, kept_current_session: false });
  }

  const authPayload = {
    userId: userRow.id,
    email: userRow.email,
    name: userRow.name,
    role: userRow.role,
    roleLabel: userRow.role_label,
    tenantId: userRow.tenant_id,
    allowedModules: parseModules(userRow.allowed_modules),
  };

  try {
    const accessToken = await signAccessToken(authPayload, c.env.JWT_SECRET);
    const refreshToken = generateOpaqueRefreshToken();
    const refreshHash = await hashOpaqueToken(refreshToken);

    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`
      ).bind(userRow.id),
      c.env.DB.prepare(
        `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
         VALUES (?, ?, ?, ?)`
      ).bind(createId('rt'), userRow.id, refreshHash, refreshTokenExpiryIso()),
    ]);

    await recordAuditLog(c.env.DB, {
      tenantId: userRow.tenant_id,
      actorUserId: userRow.id,
      category: 'AUTH',
      event: 'SESSIONS_REVOKED',
      message: `${userRow.name} cerró sus sesiones en otros dispositivos.`,
    });

    apiLogger.info('AUTH', 'SESSIONS_REVOKED', { user_id: userRow.id });
    return c.json({
      ok: true,
      kept_current_session: true,
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
    });
  } catch (err) {
    if (err instanceof AuthConfigError) {
      return c.json(
        { error: 'Servicio de autenticación no configurado (JWT_SECRET).' },
        500
      );
    }
    throw err;
  }
});

/**
 * Endpoint público (sin datos sensibles) para branding de login por ?empresa=<slug>
 * o detección automática por dominio de correo.
 */
authRoutes.get('/brand/:slug', async (c) => {
  const slug = c.req.param('slug').trim().toLowerCase();
  const brand = await c.env.DB.prepare(
    `SELECT id, slug, name, industry, logo_url, brand_primary, brand_secondary, login_motion, tagline, email_domain
     FROM tenants
     WHERE (lower(slug) = ? OR lower(email_domain) = ?) AND status != 'suspended'`
  )
    .bind(slug, slug)
    .first();

  if (!brand) {
    return c.json({ error: 'Empresa no encontrada.' }, 404);
  }
  return c.json({ brand });
});
