import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../src/index';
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
  expect(res.status).toBe(200);
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

describe('Fase 18 — Identidad WhatsApp (E.164 + @usuario + BSUID) y apertura directa en Bandeja CRM', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    vi.restoreAllMocks();
    if (closeDb) {
      closeDb();
      closeDb = null;
    }
  });

  it('captura teléfono E.164 con código de país, @usuario y BSUID por separado sin contaminar `phone`', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    // 1) Lead con privacidad de número: solo BSUID + profile.username (sin wa_id ni from)
    const res1 = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/whatsapp/lumia-skincare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              id: 'waba_test_1',
              changes: [
                {
                  field: 'messages',
                  value: {
                    messaging_product: 'whatsapp',
                    contacts: [
                      {
                        profile: {
                          name: 'Alejandro Echevarria',
                          username: 'alejandro_pe',
                        },
                        user_id: 'PE.1544276864209148',
                      },
                    ],
                    messages: [
                      {
                        id: 'wamid.wa_user.001',
                        from_user_id: 'PE.1544276864209148',
                        type: 'text',
                        text: { body: 'Hola, consulto desde mi usuario WhatsApp' },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }),
      }),
      env
    );
    expect(res1.status).toBe(200);

    const ct1 = await db
      .prepare(
        `SELECT id, first_name, last_name, phone, whatsapp_username, whatsapp_bsuid
         FROM contacts
         WHERE tenant_id = 'ten_lumia_b2c' AND whatsapp_bsuid = 'PE.1544276864209148'`
      )
      .first<{
        id: string;
        first_name: string;
        last_name: string;
        phone: string | null;
        whatsapp_username: string | null;
        whatsapp_bsuid: string | null;
      }>();

    expect(ct1).toBeTruthy();
    expect(ct1?.phone).toBeNull();
    expect(ct1?.whatsapp_username).toBe('alejandro_pe');
    expect(ct1?.whatsapp_bsuid).toBe('PE.1544276864209148');

    // 2) Segundo mensaje del mismo contacto ahora compartiendo wa_id real -> enriquece el MISMO contacto (sin duplicar)
    const res2 = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/whatsapp/lumia-skincare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              id: 'waba_test_1',
              changes: [
                {
                  field: 'messages',
                  value: {
                    messaging_product: 'whatsapp',
                    contacts: [
                      {
                        profile: {
                          name: 'Alejandro Echevarria',
                          username: 'alejandro_pe',
                        },
                        wa_id: '51987654321',
                        user_id: 'PE.1544276864209148',
                      },
                    ],
                    messages: [
                      {
                        id: 'wamid.wa_user.002',
                        from: '51987654321',
                        from_user_id: 'PE.1544276864209148',
                        type: 'text',
                        text: { body: 'Ya compartí mi número también' },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }),
      }),
      env
    );
    expect(res2.status).toBe(200);

    const sameContacts = await db
      .prepare(
        `SELECT id, phone, whatsapp_username, whatsapp_bsuid
         FROM contacts
         WHERE tenant_id = 'ten_lumia_b2c' AND whatsapp_bsuid = 'PE.1544276864209148'`
      )
      .all<{
        id: string;
        phone: string | null;
        whatsapp_username: string | null;
        whatsapp_bsuid: string | null;
      }>();

    expect(sameContacts.results.length).toBe(1);
    expect(sameContacts.results[0].id).toBe(ct1?.id);
    expect(sameContacts.results[0].phone).toBe('+51987654321');
    expect(sameContacts.results[0].whatsapp_username).toBe('alejandro_pe');
  });

  it('reabre y reutiliza la conversación WhatsApp existente al abrir chat desde Contactos (preservando historial)', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const token = await loginAs(db, 'daniela@lumiaskincare.com');

    // Crear contacto por webhook BSUID + username
    await app.fetch(
      new Request('http://localhost/api/v1/webhooks/whatsapp/lumia-skincare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              id: 'waba_test_2',
              changes: [
                {
                  field: 'messages',
                  value: {
                    messaging_product: 'whatsapp',
                    contacts: [
                      {
                        profile: { name: 'Sofía Privacy', username: 'sofia_ok' },
                        user_id: 'PE.7788990011223344',
                      },
                    ],
                    messages: [
                      {
                        id: 'wamid.reopen.001',
                        from_user_id: 'PE.7788990011223344',
                        type: 'text',
                        text: { body: 'Quiero el pack 3x100' },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }),
      }),
      env
    );

    const contactRow = await db
      .prepare(
        `SELECT id FROM contacts WHERE tenant_id = 'ten_lumia_b2c' AND whatsapp_bsuid = 'PE.7788990011223344'`
      )
      .first<{ id: string }>();
    expect(contactRow).toBeTruthy();

    const convRow = await db
      .prepare(
        `SELECT id FROM conversations WHERE tenant_id = 'ten_lumia_b2c' AND contact_id = ?`
      )
      .bind(contactRow!.id)
      .first<{ id: string }>();
    expect(convRow).toBeTruthy();

    // Resolver la conversación
    const resolveRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/inbox/conversations/${convRow!.id}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ status: 'resolved' }),
        }
      ),
      env
    );
    expect(resolveRes.status).toBe(200);

    // Al pulsar el contacto desde Contactos -> POST /inbox/conversations debe reabrir el MISMO hilo (NO crear duplicado vacío)
    const openRes = await app.fetch(
      new Request('http://localhost/api/v1/inbox/conversations', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contact_id: contactRow!.id,
          channel: 'WHATSAPP',
        }),
      }),
      env
    );
    expect(openRes.status).toBe(200);
    const openJson = (await openRes.json()) as {
      id: string;
      reused: boolean;
      reopened?: boolean;
    };
    expect(openJson.id).toBe(convRow!.id);
    expect(openJson.reused).toBe(true);
    expect(openJson.reopened).toBe(true);

    // Verificar que el listado de contactos y el detalle exponen whatsapp_username y whatsapp_bsuid y permiten búsqueda por @usuario
    const listRes = await app.fetch(
      new Request('http://localhost/api/v1/contacts?q=sofia_ok', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      contacts: Array<{
        id: string;
        phone: string | null;
        whatsapp_username: string | null;
        whatsapp_bsuid: string | null;
      }>;
    };
    expect(listJson.contacts.length).toBe(1);
    expect(listJson.contacts[0].whatsapp_username).toBe('sofia_ok');
    expect(listJson.contacts[0].whatsapp_bsuid).toBe('PE.7788990011223344');
    expect(listJson.contacts[0].phone).toBeNull();
  });

  it('normaliza teléfono E.164 y @usuario al crear o editar un contacto manualmente', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const token = await loginAs(db, 'daniela@lumiaskincare.com');

    // Configurar moneda PEN en el tenant -> 9 dígitos locales peruanos normalizan automáticamente a +51...
    await db
      .prepare(`UPDATE tenants SET currency = 'PEN' WHERE id = 'ten_lumia_b2c'`)
      .run();
    const createRes = await app.fetch(
      new Request('http://localhost/api/v1/contacts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          first_name: 'Carlos',
          last_name: 'Mendoza',
          phone: '987 654 321',
          whatsapp_username: '@carlos_pe',
        }),
      }),
      env
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      contact: {
        id: string;
        phone: string | null;
        whatsapp_username: string | null;
      };
    };
    expect(created.contact.phone).toBe('+51987654321');
    expect(created.contact.whatsapp_username).toBe('carlos_pe');

    // Rotación de BSUID vía webhook del sistema `user_changed_user_id`
    await db
      .prepare(
        `UPDATE contacts SET whatsapp_bsuid = 'PE.OLD_BSUID_1234' WHERE id = ?`
      )
      .bind(created.contact.id)
      .run();

    const rotRes = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/whatsapp/lumia-skincare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              id: 'waba_test_3',
              changes: [
                {
                  field: 'messages',
                  value: {
                    messaging_product: 'whatsapp',
                    messages: [
                      {
                        id: 'wamid.sys.001',
                        type: 'system',
                        system: {
                          type: 'user_changed_user_id',
                          previous_user_id: 'PE.OLD_BSUID_1234',
                          user_id: 'PE.NEW_BSUID_9999',
                        },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }),
      }),
      env
    );
    expect(rotRes.status).toBe(200);

    const updatedCt = await db
      .prepare(`SELECT whatsapp_bsuid FROM contacts WHERE id = ?`)
      .bind(created.contact.id)
      .first<{ whatsapp_bsuid: string | null }>();
    expect(updatedCt?.whatsapp_bsuid).toBe('PE.NEW_BSUID_9999');
  });
});
