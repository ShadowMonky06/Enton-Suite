import { afterEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { hashPassword, verifyPassword } from '../src/lib/password';
import { createTestD1, TEST_JWT_SECRET } from './helpers/d1-memory';

describe('Seguridad Auth, PBKDF2 y Refresh Tokens', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    closeDb?.();
    closeDb = null;
  });

  it('hashea y verifica contraseñas con PBKDF2-SHA256', async () => {
    const hash = await hashPassword('ClaveSegura2026!');
    expect(hash.startsWith('pbkdf2_sha256$100000$')).toBe(true);
    expect(await verifyPassword('ClaveSegura2026!', hash)).toBe(true);
    expect(await verifyPassword('Incorrecta123!', hash)).toBe(false);
  });

  it('falla cerrado (500) cuando falta JWT_SECRET', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;

    const res = await app.fetch(
      new Request('http://localhost/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'valeria@novacloud.io',
          password: 'EntonDemo2026!',
        }),
      }),
      { DB: db }
    );

    expect(res.status).toBe(500);
  });

  it('autentica, rota refresh token y revoca sesión en logout', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const loginRes = await app.fetch(
      new Request('http://localhost/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'valeria@novacloud.io',
          password: 'EntonDemo2026!',
        }),
      }),
      env
    );
    expect(loginRes.status).toBe(200);
    const loginData = (await loginRes.json()) as {
      access_token: string;
      refresh_token: string;
      user: { role: string; tenant_id: string };
      tenant: { slug: string; brand_primary: string };
    };
    expect(loginData.user.role).toBe('CLIENT_OWNER');
    expect(loginData.tenant.slug).toBe('nova-cloud');

    // Rotar refresh token
    const refreshRes = await app.fetch(
      new Request('http://localhost/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: loginData.refresh_token }),
      }),
      env
    );
    expect(refreshRes.status).toBe(200);
    const refreshed = (await refreshRes.json()) as {
      access_token: string;
      refresh_token: string;
    };
    expect(refreshed.refresh_token).not.toBe(loginData.refresh_token);

    // El refresh token anterior ya no debe funcionar
    const reuseRes = await app.fetch(
      new Request('http://localhost/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: loginData.refresh_token }),
      }),
      env
    );
    expect(reuseRes.status).toBe(401);

    // Logout revoca el nuevo refresh token
    await app.fetch(
      new Request('http://localhost/api/v1/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshed.refresh_token }),
      }),
      env
    );

    const afterLogout = await app.fetch(
      new Request('http://localhost/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshed.refresh_token }),
      }),
      env
    );
    expect(afterLogout.status).toBe(401);
  });

  it('expone branding público por slug y por dominio de correo', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const bySlug = await app.fetch(
      new Request('http://localhost/api/v1/auth/brand/lumia-skincare'),
      env
    );
    expect(bySlug.status).toBe(200);
    const d1 = (await bySlug.json()) as { brand: { name: string } };
    expect(d1.brand.name).toBe('Lumia Skincare');

    const byDomain = await app.fetch(
      new Request('http://localhost/api/v1/auth/brand/novacloud.io'),
      env
    );
    expect(byDomain.status).toBe(200);
    const d2 = (await byDomain.json()) as { brand: { slug: string } };
    expect(d2.brand.slug).toBe('nova-cloud');
  });

  it('permite CORS en puertos locales en development y restringe en production', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;

    const devRes = await app.fetch(
      new Request('http://localhost/api/v1/auth/login', {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:5174',
          'Access-Control-Request-Method': 'POST',
        },
      }),
      { DB: db, JWT_SECRET: TEST_JWT_SECRET, APP_ENV: 'development' }
    );
    expect(devRes.headers.get('access-control-allow-origin')).toBe(
      'http://localhost:5174'
    );

    const prodRes = await app.fetch(
      new Request('http://localhost/api/v1/auth/login', {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:5174',
          'Access-Control-Request-Method': 'POST',
        },
      }),
      {
        DB: db,
        JWT_SECRET: TEST_JWT_SECRET,
        APP_ENV: 'production',
        CORS_ORIGINS: 'https://crm.monniagency.com',
      }
    );
    expect(prodRes.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('cambia contraseña con validación fuerte, rota tokens y revoca sesiones previas', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const loginRes = await app.fetch(
      new Request('http://localhost/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@entoncrm.com',
          password: 'EntonDemo2026!',
        }),
      }),
      env
    );
    expect(loginRes.status).toBe(200);
    const session = (await loginRes.json()) as {
      access_token: string;
      refresh_token: string;
    };

    // Contraseña débil rechazada (400)
    const weakRes = await app.fetch(
      new Request('http://localhost/api/v1/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          current_password: 'EntonDemo2026!',
          new_password: 'corta',
        }),
      }),
      env
    );
    expect(weakRes.status).toBe(400);

    // Misma contraseña rechazada (400)
    const sameRes = await app.fetch(
      new Request('http://localhost/api/v1/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          current_password: 'EntonDemo2026!',
          new_password: 'EntonDemo2026!',
        }),
      }),
      env
    );
    expect(sameRes.status).toBe(400);

    // Contraseña actual incorrecta (401)
    const wrongRes = await app.fetch(
      new Request('http://localhost/api/v1/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          current_password: 'WrongPassword1!',
          new_password: 'NuevaClaveSegura2026!',
        }),
      }),
      env
    );
    expect(wrongRes.status).toBe(401);

    // Cambio válido: actualiza clave, revoca refresh token viejo y devuelve nuevo par activo
    const okRes = await app.fetch(
      new Request('http://localhost/api/v1/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          current_password: 'EntonDemo2026!',
          new_password: 'NuevaClaveSegura2026!',
        }),
      }),
      env
    );
    expect(okRes.status).toBe(200);
    const changed = (await okRes.json()) as {
      ok: boolean;
      access_token: string;
      refresh_token: string;
      other_sessions_revoked: boolean;
    };
    expect(changed.ok).toBe(true);
    expect(changed.other_sessions_revoked).toBe(true);
    expect(changed.refresh_token).not.toBe(session.refresh_token);

    // El refresh token anterior quedó revocado
    const oldRefreshRes = await app.fetch(
      new Request('http://localhost/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: session.refresh_token }),
      }),
      env
    );
    expect(oldRefreshRes.status).toBe(401);

    // El nuevo refresh token funciona
    const newRefreshRes = await app.fetch(
      new Request('http://localhost/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: changed.refresh_token }),
      }),
      env
    );
    expect(newRefreshRes.status).toBe(200);
    const rotated = (await newRefreshRes.json()) as {
      access_token: string;
      refresh_token: string;
    };

    // Login con la contraseña vieja falla y con la nueva funciona
    const oldLogin = await app.fetch(
      new Request('http://localhost/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@entoncrm.com',
          password: 'EntonDemo2026!',
        }),
      }),
      env
    );
    expect(oldLogin.status).toBe(401);

    const newLogin = await app.fetch(
      new Request('http://localhost/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@entoncrm.com',
          password: 'NuevaClaveSegura2026!',
        }),
      }),
      env
    );
    expect(newLogin.status).toBe(200);

    // logout-all con keep_current_session revoca otros refresh tokens y mantiene la sesión actual
    const logoutAllRes = await app.fetch(
      new Request('http://localhost/api/v1/auth/logout-all', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${rotated.access_token}`,
        },
        body: JSON.stringify({ keep_current_session: true }),
      }),
      env
    );
    expect(logoutAllRes.status).toBe(200);
    const logoutAllData = (await logoutAllRes.json()) as {
      ok: boolean;
      refresh_token: string;
    };
    expect(logoutAllData.ok).toBe(true);
    expect(logoutAllData.refresh_token).not.toBe(rotated.refresh_token);

    const revokedAfterLogoutAll = await app.fetch(
      new Request('http://localhost/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: rotated.refresh_token }),
      }),
      env
    );
    expect(revokedAfterLogoutAll.status).toBe(401);
  });
});
