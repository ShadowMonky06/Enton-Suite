import { afterEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { createTestD1, TEST_JWT_SECRET } from './helpers/d1-memory';

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

function createEnv() {
  const { db, close } = createTestD1(true);
  cleanups.push(close);
  return {
    DB: db,
    JWT_SECRET: TEST_JWT_SECRET,
    APP_ENV: 'development',
    CORS_ORIGINS: 'http://localhost:5173',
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

describe('Fase 3: Control de Módulos por Agencia, Privacidad Anti-Fuga, Reportes (Diario/Operacional/Comercial), Catálogo y Citas', () => {
  it('permite al Admin de Agencia quitar y reactivar vistas de módulos con bloqueo real 403 MODULE_DISABLED', async () => {
    const env = createEnv();
    const agency = await login(env, 'admin@entoncrm.com');
    const lumiaOwner = await login(env, 'daniela@lumiaskincare.com');

    // 1. La Agencia deja a Lumia solo con Dashboard, Contactos, Embudo y Configuración (oculta Inbox, Reportes, Catálogo y Citas)
    const disableRes = await app.request(
      '/api/v1/agency/tenants/ten_lumia_b2c',
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${agency.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          enabled_modules: ['dashboard', 'contacts', 'pipeline', 'settings'],
        }),
      },
      env
    );
    expect(disableRes.status).toBe(200);

    // 2. Verificar que la API bloquea con 403 MODULE_DISABLED todos los módulos ocultados
    for (const path of [
      '/api/v1/inbox/conversations',
      '/api/v1/reports/daily',
      '/api/v1/catalog/products',
      '/api/v1/appointments',
      '/api/v1/activities?view=tasks',
    ]) {
      const blocked = await app.request(
        path,
        { headers: { Authorization: `Bearer ${lumiaOwner.access_token}` } },
        env
      );
      expect(blocked.status).toBe(403);
      const data = (await blocked.json()) as { code: string };
      expect(data.code).toBe('MODULE_DISABLED');
    }

    // 3. También bloquea la página pública de booking cuando appointments está oculto
    const blockedPublic = await app.request(
      '/api/v1/public/booking/lumia-skincare',
      {},
      env
    );
    expect(blockedPublic.status).toBe(403);

    // 4. La Agencia vuelve a habilitar los módulos y el acceso se restaura inmediatamente
    const enableRes = await app.request(
      '/api/v1/agency/tenants/ten_lumia_b2c',
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${agency.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          enabled_modules: [
            'dashboard',
            'inbox',
            'contacts',
            'pipeline',
            'tasks',
            'reports',
            'catalog',
            'appointments',
            'settings',
          ],
        }),
      },
      env
    );
    expect(enableRes.status).toBe(200);

    const okReports = await app.request(
      '/api/v1/reports/daily',
      { headers: { Authorization: `Bearer ${lumiaOwner.access_token}` } },
      env
    );
    expect(okReports.status).toBe(200);
  });

  it('aplica privacidad anti-fuga (restrict_reps_to_own_records) sobre contactos, negocios, chats y búsqueda FTS5', async () => {
    const env = createEnv();
    const owner = await login(env, 'daniela@lumiaskincare.com');
    const rep = await login(env, 'sofia@lumiaskincare.com');

    // Activar restricción anti-fuga y bloquear exportación CSV para asesores
    const patchRes = await app.request(
      '/api/v1/settings/automation',
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${owner.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          restrict_reps_to_own_records: true,
          allow_member_csv_export: false,
        }),
      },
      env
    );
    expect(patchRes.status).toBe(200);

    // Verificar workspace-config para el asesor
    const cfgRes = await app.request(
      '/api/v1/settings/workspace-config',
      { headers: { Authorization: `Bearer ${rep.access_token}` } },
      env
    );
    expect(cfgRes.status).toBe(200);
    const cfg = (await cfgRes.json()) as {
      rep_restricted: boolean;
      can_export_csv: boolean;
    };
    expect(cfg.rep_restricted).toBe(true);
    expect(cfg.can_export_csv).toBe(false);

    // Sofía solo ve sus propios contactos (no ve con_lumia_1 de Daniela)
    const contactsRes = await app.request(
      '/api/v1/contacts',
      { headers: { Authorization: `Bearer ${rep.access_token}` } },
      env
    );
    const contactsData = (await contactsRes.json()) as {
      contacts: Array<{ id: string; owner_id: string }>;
    };
    expect(contactsData.contacts.length).toBeGreaterThan(0);
    expect(contactsData.contacts.every((c) => c.owner_id === 'usr_lumia_rep')).toBe(
      true
    );

    // Acceso directo a contacto de Daniela -> 403
    const directContact = await app.request(
      '/api/v1/contacts/con_lumia_1',
      { headers: { Authorization: `Bearer ${rep.access_token}` } },
      env
    );
    expect(directContact.status).toBe(403);

    // Búsqueda FTS5 de "Gabriela" (de Daniela) no filtra datos a Sofía
    const searchRes = await app.request(
      '/api/v1/search?q=Gabriela',
      { headers: { Authorization: `Bearer ${rep.access_token}` } },
      env
    );
    const searchData = (await searchRes.json()) as {
      contacts: unknown[];
      deals: unknown[];
    };
    expect(searchData.contacts.length).toBe(0);
    expect(searchData.deals.length).toBe(0);
  });

  it('calcula Reporte Diario, Reporte Operacional (SLA + Deal Rotting) y Reporte Comercial/Atribución', async () => {
    const env = createEnv();
    const owner = await login(env, 'daniela@lumiaskincare.com');

    // 1. Reporte Diario (Hoy)
    const dailyRes = await app.request(
      '/api/v1/reports/daily',
      { headers: { Authorization: `Bearer ${owner.access_token}` } },
      env
    );
    expect(dailyRes.status).toBe(200);
    const daily = (await dailyRes.json()) as {
      kpis: { payments_collected_cents: number; appointments_total: number };
      by_rep: unknown[];
      whatsapp_summary: string;
    };
    expect(daily.kpis.payments_collected_cents).toBeGreaterThanOrEqual(8500);
    expect(daily.kpis.appointments_total).toBeGreaterThanOrEqual(1);
    expect(daily.by_rep.length).toBe(2);
    expect(daily.whatsapp_summary).toContain('REPORTE DIARIO');

    // 2. Reporte Operacional
    const opRes = await app.request(
      '/api/v1/reports/operational',
      { headers: { Authorization: `Bearer ${owner.access_token}` } },
      env
    );
    expect(opRes.status).toBe(200);
    const op = (await opRes.json()) as {
      summary: {
        rotting_deals_count: number;
        waiting_conversations_count: number;
      };
      rotting_deals: Array<{ id: string; days_in_stage: number }>;
      workload_by_rep: unknown[];
    };
    expect(op.summary.rotting_deals_count).toBeGreaterThanOrEqual(1);
    expect(op.summary.waiting_conversations_count).toBeGreaterThanOrEqual(1);
    expect(op.workload_by_rep.length).toBe(2);

    // 3. Reporte Comercial y Atribución
    const comRes = await app.request(
      '/api/v1/reports/commercial?range=all',
      { headers: { Authorization: `Bearer ${owner.access_token}` } },
      env
    );
    expect(comRes.status).toBe(200);
    const com = (await comRes.json()) as {
      summary: { deals_won: number; deals_lost: number; collected_cents: number };
      attribution: unknown[];
      lost_reasons: Array<{ reason: string; deals_count: number }>;
    };
    expect(com.summary.deals_won).toBeGreaterThanOrEqual(1);
    expect(com.summary.deals_lost).toBeGreaterThanOrEqual(1);
    expect(com.summary.collected_cents).toBeGreaterThanOrEqual(42500);
    expect(com.attribution.length).toBeGreaterThan(0);
    expect(com.lost_reasons[0]?.reason).toBe('Precio / Presupuesto');
  });

  it('soporta Campos Personalizados, Catálogo + Cotización + Abonos y Reserva Pública de Citas', async () => {
    const env = createEnv();
    const auraOwner = await login(env, 'andrea@clinicaaura.pe');

    // 1. Crear campo personalizado
    const cfRes = await app.request(
      '/api/v1/settings/custom-fields',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auraOwner.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          entity_type: 'contact',
          label: 'Seguro dental',
          field_type: 'select',
          options: ['Particular', 'Rimac', 'Pacífico'],
        }),
      },
      env
    );
    expect(cfRes.status).toBe(201);

    // 2. Crear producto y agregarlo al negocio dl_aura_1 + registrar abono
    const prodRes = await app.request(
      '/api/v1/catalog/products',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auraOwner.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sku: 'AUR-BLANQ-01',
          name: 'Blanqueamiento LED',
          category: 'Estética',
          unit_price_cents: 35000,
        }),
      },
      env
    );
    expect(prodRes.status).toBe(201);
    const prod = (await prodRes.json()) as { id: string };

    const addItemRes = await app.request(
      '/api/v1/catalog/deals/dl_aura_1/items',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auraOwner.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          product_id: prod.id,
          description: 'Blanqueamiento LED',
          quantity: 1,
          unit_price_cents: 35000,
          discount_pct: 10,
          sync_deal_amount: true,
        }),
      },
      env
    );
    expect(addItemRes.status).toBe(201);
    const addedItem = (await addItemRes.json()) as {
      line_total_cents: number;
      synced_amount_cents: number;
    };
    expect(addedItem.line_total_cents).toBe(31500);
    expect(addedItem.synced_amount_cents).toBe(185000 + 31500);

    const payRes = await app.request(
      '/api/v1/catalog/deals/dl_aura_1/payments',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auraOwner.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount_cents: 40000,
          payment_method: 'YAPE_PLIN',
          reference_code: 'YAPE-99012',
          notes: 'Segunda cuota',
        }),
      },
      env
    );
    expect(payRes.status).toBe(201);

    // 3. Reserva pública desde /api/v1/public/booking/clinica-aura
    const bookRes = await app.request(
      '/api/v1/public/booking/clinica-aura',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          first_name: 'Valeria',
          last_name: 'Campos',
          phone: '+51 944 210 333',
          email: 'valeria.campos@gmail.com',
          service_title: 'Evaluación Diseño de Sonrisa',
          date: '2026-12-23',
          time: '11:30',
          notes: 'Prefiero sede Miraflores',
        }),
      },
      env
    );
    expect(bookRes.status).toBe(201);
    const booked = (await bookRes.json()) as { appointment_id: string };

    // Confirmar asistencia
    const statusRes = await app.request(
      `/api/v1/appointments/${booked.appointment_id}/status`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${auraOwner.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status: 'completed' }),
      },
      env
    );
    expect(statusRes.status).toBe(200);
  });
});
