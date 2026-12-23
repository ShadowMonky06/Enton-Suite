import { afterEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { createTestD1, TEST_JWT_SECRET } from './helpers/d1-memory';

async function loginAs(
  db: D1Database,
  email: string,
  password = 'EntonDemo2026!'
): Promise<string> {
  const res = await app.fetch(
    new Request('http://localhost/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    }),
    { DB: db, JWT_SECRET: TEST_JWT_SECRET }
  );
  if (res.status !== 200) {
    throw new Error(`Login falló para ${email}: status ${res.status}`);
  }
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

describe('Integración B2B CRM: Aislamiento Multi-Tenant, Agencia, Kanban y FTS5', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    closeDb?.();
    closeDb = null;
  });

  it('bloquea cualquier acceso cross-tenant entre clientes B2B', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const novaToken = await loginAs(db, 'valeria@novacloud.io');

    // Intento de leer empresa de Andes Logística directamente -> 404
    const crossRead = await app.fetch(
      new Request('http://localhost/api/v1/companies/cmp_andes_1', {
        headers: { Authorization: `Bearer ${novaToken}` },
      }),
      env
    );
    expect(crossRead.status).toBe(404);

    // Intento de inyectar header X-Tenant-Id de otro cliente -> 403
    const spoofed = await app.fetch(
      new Request('http://localhost/api/v1/companies', {
        headers: {
          Authorization: `Bearer ${novaToken}`,
          'X-Tenant-Id': 'ten_andes_logistica',
        },
      }),
      env
    );
    expect(spoofed.status).toBe(403);

    // Intento de entrar a rutas de agencia con usuario cliente -> 403
    const agencyAttempt = await app.fetch(
      new Request('http://localhost/api/v1/agency/tenants', {
        headers: { Authorization: `Bearer ${novaToken}` },
      }),
      env
    );
    expect(agencyAttempt.status).toBe(403);
  });

  it('permite a la Agencia crear empresa con branding + pipeline B2B automático e inspeccionarla', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const agencyToken = await loginAs(db, 'admin@entoncrm.com');

    const createRes = await app.fetch(
      new Request('http://localhost/api/v1/agency/tenants', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${agencyToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Kinetix Robótica B2B',
          industry: 'Automatización Industrial',
          plan: 'Escala',
          currency: 'USD',
          brand_primary: '#0ea5e9',
          brand_secondary: '#6366f1',
          login_motion: 'aurora',
          tagline: 'Robótica industrial a escala',
          email_domain: 'kinetix.io',
        }),
      }),
      env
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      id: string;
      slug: string;
      default_pipeline_id: string;
    };
    expect(created.slug).toBe('kinetix-robotica-b2b');
    expect(created.default_pipeline_id).toBeTruthy();

    // Agencia consulta pipelines de la nueva empresa usando X-Tenant-Id
    const pipRes = await app.fetch(
      new Request('http://localhost/api/v1/pipelines', {
        headers: {
          Authorization: `Bearer ${agencyToken}`,
          'X-Tenant-Id': created.id,
        },
      }),
      env
    );
    expect(pipRes.status).toBe(200);
    const pipData = (await pipRes.json()) as {
      pipelines: Array<{ stages: unknown[] }>;
    };
    expect(pipData.pipelines).toHaveLength(1);
    expect(pipData.pipelines[0].stages).toHaveLength(6);
  });

  it('auto-asocia contacto B2B por dominio corporativo y consolida ficha 360 de Empresa', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const novaToken = await loginAs(db, 'valeria@novacloud.io');

    const createContactRes = await app.fetch(
      new Request('http://localhost/api/v1/contacts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${novaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          first_name: 'Carlos',
          last_name: 'Mendoza',
          email: 'cmendoza@grupopacifico.pe',
          job_title: 'Gerente Financiero (CFO)',
          buying_role: 'decision_maker',
          source: 'LINKEDIN',
        }),
      }),
      env
    );
    expect(createContactRes.status).toBe(201);
    const contactJson = (await createContactRes.json()) as {
      auto_matched_company: boolean;
      contact: { company_id: string };
    };
    expect(contactJson.auto_matched_company).toBe(true);
    expect(contactJson.contact.company_id).toBe('cmp_nova_1');

    // Ficha 360 de Grupo Pacífico Retail debe incluir los 3 contactos, deal y timeline
    const detailRes = await app.fetch(
      new Request('http://localhost/api/v1/companies/cmp_nova_1', {
        headers: { Authorization: `Bearer ${novaToken}` },
      }),
      env
    );
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      summary: { contacts_count: number; open_deals_count: number };
      timeline: unknown[];
    };
    expect(detail.summary.contacts_count).toBe(3);
    expect(detail.summary.open_deals_count).toBe(1);
    expect(detail.timeline.length).toBeGreaterThanOrEqual(2);
  });

  it('mueve negocio en Kanban atómicamente, promueve empresa a active_client y registra system_event', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const novaToken = await loginAs(db, 'valeria@novacloud.io');

    const moveRes = await app.fetch(
      new Request('http://localhost/api/v1/deals/dl_nova_1/move', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${novaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          stage_id: 'stg_nova_5', // Cerrado Ganado
          position: 0,
        }),
      }),
      env
    );
    expect(moveRes.status).toBe(200);
    const moved = (await moveRes.json()) as {
      status: string;
      closed_at: string | null;
    };
    expect(moved.status).toBe('won');
    expect(moved.closed_at).toBeTruthy();

    // Verificar que la empresa se promovió a active_client y existe el system_event
    const companyRes = await app.fetch(
      new Request('http://localhost/api/v1/companies/cmp_nova_1', {
        headers: { Authorization: `Bearer ${novaToken}` },
      }),
      env
    );
    const companyJson = (await companyRes.json()) as {
      company: { account_status: string };
      timeline: Array<{ type: string; title: string }>;
    };
    expect(companyJson.company.account_status).toBe('active_client');
    expect(
      companyJson.timeline.some(
        (a) =>
          a.type === 'system_event' &&
          a.title.includes('Cerrado Ganado')
      )
    ).toBe(true);
  });

  it('ejecuta búsqueda global FTS5 aislada por tenant y excluye registros borrados', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const novaToken = await loginAs(db, 'valeria@novacloud.io');
    const andesToken = await loginAs(db, 'camila@andeslogistica.pe');

    const novaSearch = await app.fetch(
      new Request('http://localhost/api/v1/search?q=pacifico', {
        headers: { Authorization: `Bearer ${novaToken}` },
      }),
      env
    );
    expect(novaSearch.status).toBe(200);
    const novaResults = (await novaSearch.json()) as {
      companies: Array<{ id: string }>;
    };
    expect(novaResults.companies.some((c) => c.id === 'cmp_nova_1')).toBe(true);

    // Andes NO debe ver resultados de NovaCloud
    const andesSearch = await app.fetch(
      new Request('http://localhost/api/v1/search?q=pacifico', {
        headers: { Authorization: `Bearer ${andesToken}` },
      }),
      env
    );
    const andesResults = (await andesSearch.json()) as {
      companies: unknown[];
      contacts: unknown[];
      deals: unknown[];
    };
    expect(andesResults.companies).toHaveLength(0);
    expect(andesResults.contacts).toHaveLength(0);
    expect(andesResults.deals).toHaveLength(0);

    // Soft-delete de empresa la remueve inmediatamente del índice FTS5
    await app.fetch(
      new Request('http://localhost/api/v1/companies/cmp_nova_1', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${novaToken}` },
      }),
      env
    );
    const afterDelete = await app.fetch(
      new Request('http://localhost/api/v1/search?q=pacifico', {
        headers: { Authorization: `Bearer ${novaToken}` },
      }),
      env
    );
    const afterResults = (await afterDelete.json()) as {
      companies: unknown[];
    };
    expect(afterResults.companies).toHaveLength(0);
  });

  it('calcula métricas del Dashboard Comercial B2B correctamente', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const novaToken = await loginAs(db, 'valeria@novacloud.io');

    const dashRes = await app.fetch(
      new Request('http://localhost/api/v1/dashboard/summary', {
        headers: { Authorization: `Bearer ${novaToken}` },
      }),
      env
    );
    expect(dashRes.status).toBe(200);
    const dash = (await dashRes.json()) as {
      kpis: {
        open_deals_count: number;
        open_pipeline_cents: number;
        companies_count: number;
        contacts_count: number;
      };
      funnel: unknown[];
    };
    expect(dash.kpis.open_deals_count).toBe(3);
    expect(dash.kpis.open_pipeline_cents).toBe(4800000 + 2400000 + 1850000);
    expect(dash.kpis.companies_count).toBe(4);
    expect(dash.kpis.contacts_count).toBe(5);
    expect(dash.funnel).toHaveLength(6);
  });

  it('soporta flujo principal B2C (sin empresa): alta de lead WhatsApp/IG, FTS5 y promoción a customer al ganar', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const agencyToken = await loginAs(db, 'admin@entoncrm.com');

    // Crear nueva empresa cliente con business_model por defecto (B2C)
    const newB2cTenantRes = await app.fetch(
      new Request('http://localhost/api/v1/agency/tenants', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${agencyToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'FitCore Suplementos',
          industry: 'Salud y Nutrición B2C',
        }),
      }),
      env
    );
    expect(newB2cTenantRes.status).toBe(201);
    const createdB2c = (await newB2cTenantRes.json()) as {
      id: string;
      business_model: string;
    };
    expect(createdB2c.business_model).toBe('B2C');

    // Verificar embudo B2C por defecto ("Nuevo Lead" -> "Venta Ganada")
    const pipRes = await app.fetch(
      new Request('http://localhost/api/v1/pipelines', {
        headers: {
          Authorization: `Bearer ${agencyToken}`,
          'X-Tenant-Id': createdB2c.id,
        },
      }),
      env
    );
    const pipJson = (await pipRes.json()) as {
      pipelines: Array<{ stages: Array<{ name: string }> }>;
    };
    expect(pipJson.pipelines[0].stages[0].name).toBe('Nuevo Lead');

    // Flujo B2C en Lumia Skincare: buscar por instagram/interés en FTS5 y ganar venta promueve contacto a customer
    const lumiaToken = await loginAs(db, 'daniela@lumiaskincare.com');
    const ftsRes = await app.fetch(
      new Request('http://localhost/api/v1/search?q=antimanchas', {
        headers: { Authorization: `Bearer ${lumiaToken}` },
      }),
      env
    );
    const ftsJson = (await ftsRes.json()) as {
      contacts: Array<{ id: string }>;
    };
    expect(ftsJson.contacts.some((c) => c.id === 'con_lumia_2')).toBe(true);

    // Mover venta de Gabriela (dl_lumia_1) a Venta Ganada (stg_lumia_5) -> promueve contacto con_lumia_1 a customer
    const winRes = await app.fetch(
      new Request('http://localhost/api/v1/deals/dl_lumia_1/move', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ stage_id: 'stg_lumia_5', position: 0 }),
      }),
      env
    );
    expect(winRes.status).toBe(200);

    const contactRes = await app.fetch(
      new Request('http://localhost/api/v1/contacts/con_lumia_1', {
        headers: { Authorization: `Bearer ${lumiaToken}` },
      }),
      env
    );
    const contactDetail = (await contactRes.json()) as {
      contact: { lifecycle_stage: string };
      summary: { won_deals_count: number; won_revenue_cents: number };
    };
    expect(contactDetail.contact.lifecycle_stage).toBe('customer');
    expect(contactDetail.summary.won_deals_count).toBe(1);
    expect(contactDetail.summary.won_revenue_cents).toBe(17000);
  });
});
