import { afterEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { createTestD1, TEST_JWT_SECRET } from './helpers/d1-memory';

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

function createEnv(extra?: { GROWTH_API?: Fetcher }) {
  const { db, close } = createTestD1(true);
  cleanups.push(close);
  return {
    DB: db,
    JWT_SECRET: TEST_JWT_SECRET,
    APP_ENV: 'development',
    CORS_ORIGINS: 'http://localhost:5173',
    ...(extra ?? {}),
  };
}

async function login(
  env: ReturnType<typeof createEnv>,
  email: string,
  password = 'EntonDemo2026!'
) {
  const res = await app.request(
    '/api/v1/auth/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    },
    env
  );
  expect(res.status).toBe(200);
  return (await res.json()) as { access_token: string };
}

describe('Fase 4: Enton Suite — Plantillas Personalizadas, Add-Ons, Modo Standalone y Federación EntonGrowth', () => {
  it('permite crear plantillas con nombre personalizado (globales o exclusivas), editarlas y aprovisionar empresas con ellas', async () => {
    const env = createEnv();
    const agency = await login(env, 'admin@entoncrm.com');

    // 1. Listar plantillas semilla (4 iniciales)
    const listRes = await app.request(
      '/api/v1/agency/templates',
      { headers: { Authorization: `Bearer ${agency.access_token}` } },
      env
    );
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as {
      templates: Array<{ id: string; name: string }>;
    };
    expect(listData.templates.length).toBeGreaterThanOrEqual(4);

    // 2. Crear plantilla exclusiva con nombre personalizado para un cliente
    const createRes = await app.request(
      '/api/v1/agency/templates',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${agency.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Clínica Aura · Plan VIP Personalizado',
          description: 'Configuración exclusiva con Agenda, Inbox y Growth CAPI.',
          target_tenant_id: 'ten_aura_clinic',
          business_model: 'B2C',
          workspace_mode: 'suite',
          enabled_modules: ['dashboard', 'pipeline', 'contacts', 'reports', 'settings'],
          addons: [
            { addon_id: 'addon_inbox', status: 'active' },
            { addon_id: 'addon_appointments', status: 'active' },
            { addon_id: 'addon_growth_profit', status: 'active' },
            { addon_id: 'addon_growth_capi', status: 'trial' },
          ],
          default_custom_fields: [
            {
              entity_type: 'contact',
              label: 'Tratamiento VIP',
              field_type: 'select',
              options: ['Láser', 'Ortodoncia'],
            },
          ],
          restrict_reps_to_own_records: true,
        }),
      },
      env
    );
    expect(createRes.status).toBe(201);
    const createdTpl = (await createRes.json()) as { id: string; name: string };
    expect(createdTpl.name).toBe('Clínica Aura · Plan VIP Personalizado');

    // 3. Editar y renombrar una plantilla existente
    const renameRes = await app.request(
      `/api/v1/agency/templates/${createdTpl.id}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${agency.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Clínica Estética VIP · Edición 2027',
        }),
      },
      env
    );
    expect(renameRes.status).toBe(200);

    // 4. Crear nueva empresa aplicando esa plantilla personalizada
    const newTenantRes = await app.request(
      '/api/v1/agency/tenants',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${agency.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'DermaLux Studio',
          industry: 'Estética B2C',
          currency: 'USD',
          plan: 'Escala',
          template_id: createdTpl.id,
        }),
      },
      env
    );
    expect(newTenantRes.status).toBe(201);
    const newTenant = (await newTenantRes.json()) as { id: string };

    // Verificar que la nueva empresa heredó módulos, Add-Ons, privacidad y campo personalizado
    const addonsRes = await app.request(
      `/api/v1/agency/tenants/${newTenant.id}/addons`,
      { headers: { Authorization: `Bearer ${agency.access_token}` } },
      env
    );
    expect(addonsRes.status).toBe(200);
    const addonsData = (await addonsRes.json()) as {
      enabled_modules: string[];
      restrict_reps_to_own_records: boolean;
      addons: Array<{ addon_id: string; status: string }>;
    };
    expect(addonsData.enabled_modules).toContain('growth');
    expect(addonsData.enabled_modules).toContain('appointments');
    expect(addonsData.restrict_reps_to_own_records).toBe(true);
    expect(
      addonsData.addons.some(
        (a) => a.addon_id === 'addon_growth_capi' && a.status === 'trial'
      )
    ).toBe(true);
  });

  it('controla Add-Ons individuales (403 ADDON_DISABLED), Modo Standalone y fallback nativo de Growth', async () => {
    const env = createEnv();
    const agency = await login(env, 'admin@entoncrm.com');
    const lumiaOwner = await login(env, 'daniela@lumiaskincare.com');
    const auraOwner = await login(env, 'andrea@clinicaaura.pe');

    // 1. Apagar addon_growth_commissions en Lumia manteniendo addon_growth_profit activo
    const patchRes = await app.request(
      '/api/v1/agency/tenants/ten_lumia_b2c/addons',
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${agency.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          extensions: [{ extension_id: 'ext_entongrowth', status: 'inactive' }],
          addons: [
            { addon_id: 'addon_growth_profit', status: 'active' },
            { addon_id: 'addon_growth_capi', status: 'active' },
            { addon_id: 'addon_growth_commissions', status: 'inactive' },
            { addon_id: 'addon_growth_recommendations', status: 'active' },
          ],
        }),
      },
      env
    );
    expect(patchRes.status).toBe(200);

    // Profit funciona en modo nativo Enton Suite (D1 local)
    const profitRes = await app.request(
      '/api/v1/addons/growth/overview',
      { headers: { Authorization: `Bearer ${lumiaOwner.access_token}` } },
      env
    );
    expect(profitRes.status).toBe(200);
    const profit = (await profitRes.json()) as { source: string; summary: { total_revenue: number } };
    expect(profit.source).toBe('enton-suite-native');
    expect(profit.summary.total_revenue).toBeGreaterThan(0);

    // Comisiones devuelve 403 ADDON_DISABLED
    const commRes = await app.request(
      '/api/v1/addons/growth/commissions',
      { headers: { Authorization: `Bearer ${lumiaOwner.access_token}` } },
      env
    );
    expect(commRes.status).toBe(403);
    const commData = (await commRes.json()) as { code: string };
    expect(commData.code).toBe('ADDON_DISABLED');

    // 2. Aplicar plantilla Modo Standalone Inbox a Clínica Aura
    const applyRes = await app.request(
      '/api/v1/agency/tenants/ten_aura_clinic/addons',
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${agency.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ apply_template_id: 'tpl_standalone_inbox' }),
      },
      env
    );
    expect(applyRes.status).toBe(200);

    // Aura entra a Inbox (200) pero Agenda ahora está bloqueada (403 MODULE_DISABLED)
    const inboxOk = await app.request(
      '/api/v1/inbox/conversations',
      { headers: { Authorization: `Bearer ${auraOwner.access_token}` } },
      env
    );
    expect(inboxOk.status).toBe(200);

    const apptBlocked = await app.request(
      '/api/v1/appointments',
      { headers: { Authorization: `Bearer ${auraOwner.access_token}` } },
      env
    );
    expect(apptBlocked.status).toBe(403);
  });

  it('federa datos en vivo desde EntonGrowth vía Service Binding firmado con HMAC-SHA256', async () => {
    let sawSignature = false;
    const mockGrowthBinding = {
      async fetch(input: RequestInfo | URL, init?: RequestInit) {
        const url = new URL(typeof input === 'string' ? input : input.toString());
        const headers = new Headers(init?.headers);
        if (
          headers.get('X-Enton-Signature')?.startsWith('sha256=') &&
          headers.get('X-Enton-Timestamp') &&
          headers.get('X-Growth-Tenant-Id') === 'growth_ten_lumia'
        ) {
          sawSignature = true;
        }
        if (url.pathname === '/api/interop/crm/ping') {
          return new Response(
            JSON.stringify({ ok: true, tenant_name: 'Lumia Growth Live', plan: 'Escala' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.pathname === '/api/interop/crm/overview') {
          return new Response(
            JSON.stringify({
              source: 'enton-growth-live',
              summary: { total_revenue: 92000, total_net_profit: 28500, roas: 4.8, poas: 1.5, avg_emq: 8.9 },
              cohorts: [],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    } as unknown as Fetcher;

    const env = createEnv({ GROWTH_API: mockGrowthBinding });
    const agency = await login(env, 'admin@entoncrm.com');
    const lumiaOwner = await login(env, 'daniela@lumiaskincare.com');

    // Configurar enlace EntonGrowth para Lumia
    await app.request(
      '/api/v1/agency/tenants/ten_lumia_b2c/addons',
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${agency.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          growth_api_url: 'https://api-growth.monniagency.com',
          growth_tenant_id: 'growth_ten_lumia',
          growth_interop_secret: 'interop-secret-lumia-2026-secure',
        }),
      },
      env
    );

    // Probar conexión desde Agencia
    const testRes = await app.request(
      '/api/v1/agency/tenants/ten_lumia_b2c/growth/test-connection',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${agency.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      },
      env
    );
    expect(testRes.status).toBe(200);
    const testJson = (await testRes.json()) as { ok: boolean; remote: { tenant_name: string } };
    expect(testJson.ok).toBe(true);
    expect(testJson.remote.tenant_name).toBe('Lumia Growth Live');
    expect(sawSignature).toBe(true);

    // Leer overview nativo unificado desde D1 de Enton Suite
    const ovRes = await app.request(
      '/api/v1/addons/growth/overview',
      { headers: { Authorization: `Bearer ${lumiaOwner.access_token}` } },
      env
    );
    expect(ovRes.status).toBe(200);
    const ovJson = (await ovRes.json()) as { source: string; summary: { roas: number; poas: number } };
    expect(ovJson.source).toBe('enton-suite-native');
    expect(ovJson.summary.roas).toBeGreaterThan(0);
    expect(ovJson.summary.poas).toBeGreaterThan(0);
  });
});
