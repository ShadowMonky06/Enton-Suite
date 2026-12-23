import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { createTestD1, TEST_JWT_SECRET } from './helpers/d1-memory';

describe('Fase 5 — Enton Suite Unificado: Bandeja Estándar, Rentabilidad Independiente, EntonGrowth Nativo y Catálogo/Peticiones', () => {
  let db: D1Database;
  let close: () => void;

  beforeEach(() => {
    const ctx = createTestD1(true);
    db = ctx.db;
    close = ctx.close;
  });

  afterEach(() => {
    close();
  });

  const env = () => ({
    DB: db,
    JWT_SECRET: TEST_JWT_SECRET,
    APP_ENV: 'development',
  });

  async function loginAs(email: string): Promise<string> {
    const res = await app.request(
      '/api/v1/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'EntonDemo2026!' }),
      },
      env()
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { access_token: string };
    return body.access_token;
  }

  it('permite usar el Add-On Rentabilidad independiente SIN activar la extensión EntonGrowth', async () => {
    const auraToken = await loginAs('andrea@clinicaaura.pe');

    // Clínica Aura tiene addon_profitability activo, pero NO tiene ext_entongrowth
    const profRes = await app.request(
      '/api/v1/addons/profitability',
      { headers: { Authorization: `Bearer ${auraToken}` } },
      env()
    );
    expect(profRes.status).toBe(200);
    const profBody = (await profRes.json()) as {
      source: string;
      products: Array<{ sku: string; net_profit: number }>;
    };
    expect(profBody.source).toBe('enton-suite-native');
    expect(profBody.products.length).toBeGreaterThanOrEqual(3);

    // Pero intentar abrir EntonGrowth sin tener la extensión activa devuelve 403
    const growthBlocked = await app.request(
      '/api/v1/addons/growth/overview',
      { headers: { Authorization: `Bearer ${auraToken}` } },
      env()
    );
    expect(growthBlocked.status).toBe(403);
  });

  it('sirve todas las secciones de EntonGrowth 100% nativas desde D1 cuando la extensión está activa', async () => {
    const lumiaToken = await loginAs('daniela@lumiaskincare.com');

    const [ovRes, capiRes, creRes, commRes, recsRes] = await Promise.all([
      app.request(
        '/api/v1/addons/growth/overview',
        { headers: { Authorization: `Bearer ${lumiaToken}` } },
        env()
      ),
      app.request(
        '/api/v1/addons/growth/capi',
        { headers: { Authorization: `Bearer ${lumiaToken}` } },
        env()
      ),
      app.request(
        '/api/v1/addons/growth/creatives',
        { headers: { Authorization: `Bearer ${lumiaToken}` } },
        env()
      ),
      app.request(
        '/api/v1/addons/growth/commissions',
        { headers: { Authorization: `Bearer ${lumiaToken}` } },
        env()
      ),
      app.request(
        '/api/v1/addons/growth/recommendations',
        { headers: { Authorization: `Bearer ${lumiaToken}` } },
        env()
      ),
    ]);

    expect(ovRes.status).toBe(200);
    expect(capiRes.status).toBe(200);
    expect(creRes.status).toBe(200);
    expect(commRes.status).toBe(200);
    expect(recsRes.status).toBe(200);

    const ov = (await ovRes.json()) as {
      source: string;
      summary: { total_revenue: number; roas: number };
      cohorts: unknown[];
    };
    expect(ov.source).toBe('enton-suite-native');
    expect(ov.summary.total_revenue).toBeGreaterThan(0);
    expect(ov.summary.roas).toBeGreaterThan(0);
    expect(ov.cohorts.length).toBeGreaterThan(0);

    const cre = (await creRes.json()) as { creatives: Array<{ id: string }> };
    expect(cre.creatives.length).toBeGreaterThan(0);

    // Actualizar estado de una recomendación nativa en D1
    const recs = (await recsRes.json()) as {
      recommendations: Array<{ id: string }>;
    };
    const patchRec = await app.request(
      `/api/v1/addons/growth/recommendations/${recs.recommendations[0].id}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status: 'applied' }),
      },
      env()
    );
    expect(patchRec.status).toBe(200);
  });

  it('flujo completo Catálogo de Extensiones -> Petición -> Evaluación de Costos -> Aprobación y Activación desde Agencia', async () => {
    const auraToken = await loginAs('andrea@clinicaaura.pe');
    const agencyToken = await loginAs('admin@entoncrm.com');

    // 1. Cliente consulta catálogo
    const catRes = await app.request(
      '/api/v1/extensions/catalog',
      { headers: { Authorization: `Bearer ${auraToken}` } },
      env()
    );
    expect(catRes.status).toBe(200);
    const catBody = (await catRes.json()) as {
      items: Array<{ id: string; is_active: boolean }>;
    };
    const b2bItem = catBody.items.find((i) => i.id === 'addon_companies');
    expect(b2bItem?.is_active).toBe(false);

    // 2. Cliente solicita Add-On Empresas B2B (NO se activa todavía)
    const reqRes = await app.request(
      '/api/v1/extensions/requests',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auraToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          item_id: 'addon_companies',
          client_notes: 'Queremos atender convenios corporativos con empresas.',
          priority: 'high',
        }),
      },
      env()
    );
    expect(reqRes.status).toBe(201);
    const { request } = (await reqRes.json()) as {
      request: { id: string; status: string };
    };
    expect(request.status).toBe('pending');

    // Verificar que el módulo companies sigue bloqueado antes de aprobación
    const blockedBefore = await app.request(
      '/api/v1/companies',
      { headers: { Authorization: `Bearer ${auraToken}` } },
      env()
    );
    expect(blockedBefore.status).toBe(403);

    // 3. Agencia revisa y cotiza costos
    const quoteRes = await app.request(
      `/api/v1/agency/requests/${request.id}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${agencyToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          status: 'quoted',
          quoted_setup_cents: 15000,
          quoted_monthly_cents: 4900,
          agency_notes: 'Incluye capacitación y campos B2B corporativos.',
        }),
      },
      env()
    );
    expect(quoteRes.status).toBe(200);

    // 4. Agencia aprueba y activa en 1 clic
    const approveRes = await app.request(
      `/api/v1/agency/requests/${request.id}/approve`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${agencyToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          agency_notes: 'Aprobado y activado en cuenta Clínica Aura.',
        }),
      },
      env()
    );
    expect(approveRes.status).toBe(200);

    // 5. Ahora el cliente ya tiene acceso real al módulo Companies
    const unlockedAfter = await app.request(
      '/api/v1/companies',
      { headers: { Authorization: `Bearer ${auraToken}` } },
      env()
    );
    expect(unlockedAfter.status).toBe(200);
  });
});
