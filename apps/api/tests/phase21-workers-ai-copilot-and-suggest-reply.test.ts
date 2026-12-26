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

describe('Fase 21 — Copiloto Enton con Workers AI + Sugerencia de Respuesta 1 Clic en Bandeja (con privacidad RBAC)', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    vi.restoreAllMocks();
    if (closeDb) {
      closeDb();
      closeDb = null;
    }
  });

  it('responde preguntas abiertas en /assistant/ask vía Workers AI con datos reales y oculta finanzas a CLIENT_MEMBER', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const capturedPrompts: Array<{ system: string; user: string }> = [];
    const fakeAi = {
      run: vi.fn(async (_model: string, input: { messages: Array<{ role: string; content: string }> }) => {
        const system = input.messages.find((m) => m.role === 'system')?.content ?? '';
        const user = input.messages.find((m) => m.role === 'user')?.content ?? '';
        capturedPrompts.push({ system, user });
        return {
          response:
            'Recomiendo impulsar el pack principal y priorizar reposición de variantes con stock bajo.',
        };
      }),
    } as unknown as Ai;

    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET, AI: fakeAi };
    const ownerToken = await loginAs(db, 'daniela@lumiaskincare.com');
    const repToken = await loginAs(db, 'sofia@lumiaskincare.com');

    // Sembrar gasto fijo para verificar que OWNER lo ve en el contexto IA pero CLIENT_MEMBER NO
    await db
      .prepare(
        `INSERT INTO business_fixed_expenses (id, tenant_id, period_month, category, name, amount_cents)
         VALUES ('exp_ai_1', 'ten_lumia_b2c', ?, 'Operativo', 'Alquiler secreto', 450000)`
      )
      .bind(new Date().toISOString().slice(0, 7))
      .run();

    // 1. Contexto expone ai_live=true
    const ctxRes = await app.fetch(
      new Request('http://localhost/api/v1/assistant/context', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
      env
    );
    expect(ctxRes.status).toBe(200);
    const ctxJson = (await ctxRes.json()) as {
      ai_live: boolean;
      ai_engine_mode: string;
    };
    expect(ctxJson.ai_live).toBe(true);
    expect(ctxJson.ai_engine_mode).toBe('workers-ai-live');

    // 2. OWNER hace pregunta estratégica abierta -> Workers AI recibe gastos fijos y responde
    const ownerAsk = await app.fetch(
      new Request('http://localhost/api/v1/assistant/ask', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          question: 'Dame una idea de guion comercial para cerrar más clientes hoy',
        }),
      }),
      env
    );
    expect(ownerAsk.status).toBe(200);
    const ownerAskJson = (await ownerAsk.json()) as {
      intent: string;
      ai_powered: boolean;
      reply: string;
    };
    expect(ownerAskJson.intent).toBe('ai_copilot');
    expect(ownerAskJson.ai_powered).toBe(true);
    expect(ownerAskJson.reply).toContain('Recomiendo');
    expect(capturedPrompts[0].system).toContain('Gastos fijos cargados');

    // 3. CLIENT_MEMBER hace pregunta operativa abierta -> Workers AI NO recibe gastos fijos ni costos/márgenes
    const repAsk = await app.fetch(
      new Request('http://localhost/api/v1/assistant/ask', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${repToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          question: 'Redáctame un saludo cordial de bienvenida para WhatsApp',
        }),
      }),
      env
    );
    expect(repAsk.status).toBe(200);
    const repAskJson = (await repAsk.json()) as {
      intent: string;
      ai_powered: boolean;
    };
    expect(repAskJson.intent).toBe('ai_copilot');
    expect(repAskJson.ai_powered).toBe(true);
    expect(capturedPrompts[1].system).not.toContain('Gastos fijos cargados');
    expect(capturedPrompts[1].system).not.toContain('Alquiler secreto');
    expect(capturedPrompts[1].system).not.toContain('CPA máx');
  });

  it('POST /inbox/conversations/:id/suggest-reply usa historial (sin notas internas) + stock/ofertas y soporta fallback sin AI', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const ownerToken = await loginAs(db, 'daniela@lumiaskincare.com');

    // Insertar una nota interna privada en cnv_lumia_1 -> JAMÁS debe enviarse al prompt de respuesta al cliente
    await db
      .prepare(
        `INSERT INTO messages (id, tenant_id, conversation_id, direction, sender_type, sender_user_id, body, delivery_status)
         VALUES ('msg_priv_note_1', 'ten_lumia_b2c', 'cnv_lumia_1', 'internal_note', 'agent', 'usr_lumia_owner', 'NOTA_PRIVADA_NO_FILTRAR_COSTO_15_SOLES', 'sent')`
      )
      .run();

    let capturedUserPrompt = '';
    const fakeAi = {
      run: vi.fn(async (_model: string, input: { messages: Array<{ role: string; content: string }> }) => {
        capturedUserPrompt =
          input.messages.find((m) => m.role === 'user')?.content ?? '';
        return {
          response:
            '"¡Hola Valeria! Tenemos stock listo para entrega hoy. ¿Qué talla prefieres confirmar?"',
        };
      }),
    } as unknown as Ai;

    // 1. Con Workers AI activo -> sanitiza comillas y excluye notas internas
    const aiRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/inbox/conversations/cnv_lumia_1/suggest-reply',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ tone: 'closing' }),
        }
      ),
      { DB: db, JWT_SECRET: TEST_JWT_SECRET, AI: fakeAi }
    );
    expect(aiRes.status).toBe(200);
    const aiJson = (await aiRes.json()) as {
      suggestion: string;
      source: string;
      tone: string;
    };
    expect(aiJson.source).toBe('workers_ai');
    expect(aiJson.tone).toBe('closing');
    expect(aiJson.suggestion.startsWith('"')).toBe(false);
    expect(aiJson.suggestion).toContain('Valeria');
    expect(capturedUserPrompt).not.toContain(
      'NOTA_PRIVADA_NO_FILTRAR_COSTO_15_SOLES'
    );

    // 2. Sin binding AI -> fallback determinista limpio sin romper el botón
    const fbRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/inbox/conversations/cnv_lumia_1/suggest-reply',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ tone: 'followup' }),
        }
      ),
      { DB: db, JWT_SECRET: TEST_JWT_SECRET }
    );
    expect(fbRes.status).toBe(200);
    const fbJson = (await fbRes.json()) as {
      suggestion: string;
      source: string;
    };
    expect(fbJson.source).toBe('template_fallback');
    expect(fbJson.suggestion.length).toBeGreaterThan(20);

    // 3. Cuota diaria alcanzada (ai_daily_limit = 1) -> degrada limpio a template_fallback sin gastar más Neurons
    await db
      .prepare(
        `UPDATE tenant_settings
         SET ai_daily_limit = 1,
             ai_daily_usage_date = ?,
             ai_daily_usage_count = 1
         WHERE tenant_id = 'ten_lumia_b2c'`
      )
      .bind(new Date().toISOString().slice(0, 10))
      .run();

    const quotaRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/inbox/conversations/cnv_lumia_1/suggest-reply',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ tone: 'friendly' }),
        }
      ),
      { DB: db, JWT_SECRET: TEST_JWT_SECRET, AI: fakeAi }
    );
    expect(quotaRes.status).toBe(200);
    const quotaJson = (await quotaRes.json()) as { source: string };
    expect(quotaJson.source).toBe('template_fallback');
  });
});
