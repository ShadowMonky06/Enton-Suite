import { afterEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { createTestD1, TEST_JWT_SECRET } from './helpers/d1-memory';

async function loginAs(db: D1Database, email: string): Promise<string> {
  const res = await app.fetch(
    new Request('http://localhost/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'EntonDemo2026!' }),
    }),
    { DB: db, JWT_SECRET: TEST_JWT_SECRET }
  );
  expect(res.status).toBe(200);
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

describe('Fase 15: Módulo de Flujos de Trabajo (Workflows WhatsApp/Meta Template/Tareas/Recompra) + Link Público de Seguimiento (/track/:token)', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    closeDb?.();
    closeDb = null;
  });

  it('dispara flujos al ganar/despachar/devolver, sirve tracking público white-label sin costos internos y deduplica recompra', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const ownerToken = await loginAs(db, 'daniela@lumiaskincare.com');

    // 1. Configurar modo despachos (auto_deliver_on_won = false) + crear producto y oferta
    await app.fetch(
      new Request('http://localhost/api/v1/profitability/config', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          tax_regime: 'NRUS',
          igv_rate_pct: 0,
          auto_deliver_on_won: false,
          require_offer_on_won: true,
        }),
      }),
      env
    );

    const prodRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/products', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sku: 'CHOM-WF',
          name: 'Chompa Tejida',
          category: 'Abrigos',
          unit_price_cents: 8900,
          unit_cost_cents: 3500,
          has_variants: true,
          variants: [
            {
              sku: 'CHOM-BEI-M',
              variant_label: 'Beige · M',
              unit_cost_cents: 3500,
              stock_qty: 15,
            },
          ],
        }),
      }),
      env
    );
    const { id: prodId, variant_ids } = (await prodRes.json()) as {
      id: string;
      variant_ids: string[];
    };
    const [varChompa] = variant_ids;

    const offerRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/offers', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          code: 'CHOM_1X89',
          name: 'Chompa Tejida Promo',
          offer_type: 'single',
          sale_price_cents: 8900,
          required_qty: 1,
          components: [{ product_id: prodId, quantity: 1 }],
        }),
      }),
      env
    );
    const { id: offerId } = (await offerRes.json()) as { id: string };

    // 2. Crear 4 flujos de trabajo (deal_won texto, shipped plantilla Meta, returned tarea, recompra 30d)
    const wfWonRes = await app.fetch(
      new Request('http://localhost/api/v1/workflows', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Confirmación pedido + Link',
          trigger_event: 'deal_won',
          action_type: 'whatsapp_message',
          whatsapp_mode: 'text',
          message_template:
            'Hola {{nombre}}, confirmamos {{oferta}} por {{total}} (COD {{saldo_cod}}). Link: {{link_seguimiento}}',
        }),
      }),
      env
    );
    expect(wfWonRes.status).toBe(201);

    const wfShipRes = await app.fetch(
      new Request('http://localhost/api/v1/workflows', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Aviso En Camino (Plantilla Meta)',
          trigger_event: 'fulfillment_shipped',
          action_type: 'whatsapp_message',
          whatsapp_mode: 'meta_template',
          meta_template_name: 'pedido_en_camino_v1',
          meta_template_language: 'es',
          meta_template_params: ['{{nombre}}', '{{saldo_cod}}', '{{link_seguimiento}}'],
          message_template: '',
        }),
      }),
      env
    );
    expect(wfShipRes.status).toBe(201);

    const wfRetRes = await app.fetch(
      new Request('http://localhost/api/v1/workflows', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Tarea recuperar COD devuelto',
          trigger_event: 'fulfillment_returned',
          action_type: 'create_task',
          task_title_template: 'Recuperar pedido devuelto de {{cliente}}',
          task_due_hours: 12,
        }),
      }),
      env
    );
    expect(wfRetRes.status).toBe(201);

    const wfRepRes = await app.fetch(
      new Request('http://localhost/api/v1/workflows', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Recompra 30 días',
          trigger_event: 'repurchase_window',
          delay_days: 30,
          action_type: 'whatsapp_message',
          whatsapp_mode: 'text',
          message_template: 'Hola {{nombre}}, vuelve a comprar en {{empresa}}!',
        }),
      }),
      env
    );
    expect(wfRepRes.status).toBe(201);
    const { workflow: wfRep } = (await wfRepRes.json()) as {
      workflow: { id: string };
    };

    // 3. Crear contacto y cerrar negocio a Ganado -> dispara deal_won + genera tracking_token
    const contactRes = await app.fetch(
      new Request('http://localhost/api/v1/contacts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          first_name: 'Valeria',
          last_name: 'Mendoza',
          phone: '+51966666615',
          city: 'Arequipa',
          source: 'WHATSAPP',
        }),
      }),
      env
    );
    const { contact } = (await contactRes.json()) as { contact: { id: string } };

    const dealRes = await app.fetch(
      new Request('http://localhost/api/v1/deals', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Pedido Chompa Valeria',
          primary_contact_id: contact.id,
          source: 'WHATSAPP',
        }),
      }),
      env
    );
    const { deal } = (await dealRes.json()) as { deal: { id: string } };

    const wonRes = await app.fetch(
      new Request(`http://localhost/api/v1/deals/${deal.id}/move`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          stage_id: 'stg_lumia_5',
          won_sale: {
            items: [
              {
                offer_id: offerId,
                quantity_packs: 1,
                variants: [{ variant_id: varChompa, quantity: 1 }],
              },
            ],
          },
        }),
      }),
      env
    );
    expect(wonRes.status).toBe(200);
    const wonJson = (await wonRes.json()) as {
      offer_sale_ids: string[];
      tracking_tokens: string[];
    };
    const saleId = wonJson.offer_sale_ids[0];
    const trackingToken = wonJson.tracking_tokens[0];
    expect(trackingToken).toMatch(/^trk_/);

    // 4. Consultar endpoint PÚBLICO /api/v1/public/track/:token (SIN token JWT!)
    const trackRes1 = await app.fetch(
      new Request(`http://localhost/api/v1/public/track/${trackingToken}`),
      env
    );
    expect(trackRes1.status).toBe(200);
    const track1Text = await trackRes1.text();
    const track1 = JSON.parse(track1Text) as {
      brand: { name: string };
      order: {
        customer_first_name: string;
        fulfillment_status: string;
        gross_revenue_cents: number;
        balance_due_cents: number;
        variants: Array<{ product_name: string; variant_label: string }>;
      };
    };
    expect(track1.brand.name).toBe('Lumia Skincare');
    expect(track1.order.customer_first_name).toBe('Valeria');
    expect(track1.order.fulfillment_status).toBe('pending');
    expect(track1.order.balance_due_cents).toBe(8900);
    expect(track1.order.variants[0]?.variant_label).toBe('Beige · M');
    // Privacidad estricta: cero COGS/IGV ni teléfono privado en la respuesta pública
    expect(track1Text).not.toContain('3500');
    expect(track1Text).not.toContain('966666615');

    // 5. Cambiar pedido a EN CAMINO -> dispara flujo Plantilla Meta + actualiza /track/:token
    await app.fetch(
      new Request(`http://localhost/api/v1/profitability/fulfillment/${saleId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status: 'shipped' }),
      }),
      env
    );

    const trackRes2 = await app.fetch(
      new Request(`http://localhost/api/v1/public/track/${trackingToken}`),
      env
    );
    const track2 = (await trackRes2.json()) as {
      order: { fulfillment_status: string };
    };
    expect(track2.order.fulfillment_status).toBe('shipped');

    // 6. Cambiar pedido a DEVUELTO -> dispara flujo `create_task` creando tarea real en activities
    await app.fetch(
      new Request(`http://localhost/api/v1/profitability/fulfillment/${saleId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          status: 'returned',
          return_shipping_loss_cents: 1000,
          return_reason: 'No contestó al courier',
        }),
      }),
      env
    );

    const createdTask = await db
      .prepare(
        `SELECT title, type FROM activities
         WHERE tenant_id = 'ten_lumia_b2c' AND type = 'task' AND title LIKE '%Valeria%' LIMIT 1`
      )
      .first<{ title: string; type: string }>();
    expect(createdTask?.title).toContain('Recuperar pedido devuelto de Valeria Mendoza');

    // Verificar bitácora de ejecuciones (deal_won con link + shipped meta_template + returned task_created)
    const wfListRes = await app.fetch(
      new Request('http://localhost/api/v1/workflows', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
      env
    );
    const wfList = (await wfListRes.json()) as {
      executions: Array<{
        trigger_event: string;
        delivery_channel: string;
        status: string;
        rendered_message: string;
      }>;
    };
    const wonExec = wfList.executions.find((e) => e.trigger_event === 'deal_won');
    expect(wonExec?.rendered_message).toContain(`/track/${trackingToken}`);
    const shipExec = wfList.executions.find(
      (e) => e.trigger_event === 'fulfillment_shipped'
    );
    expect(shipExec?.delivery_channel).toBe('meta_template');
    expect(shipExec?.rendered_message).toContain('pedido_en_camino_v1');
    const retExec = wfList.executions.find(
      (e) => e.trigger_event === 'fulfillment_returned'
    );
    expect(retExec?.status).toBe('task_created');

    // 7. Flujo de recompra (30 días) deduplicado: marcar pedido como entregado hace 40 días
    const fortyDaysAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000)
      .toISOString()
      .replace('T', ' ')
      .slice(0, 19);
    await db
      .prepare(
        `UPDATE deal_offer_sales SET fulfillment_status = 'delivered', sold_at = ?, delivered_at = ? WHERE id = ?`
      )
      .bind(fortyDaysAgo, fortyDaysAgo, saleId)
      .run();

    const runRep1 = await app.fetch(
      new Request(`http://localhost/api/v1/workflows/${wfRep.id}/run-repurchase`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
      env
    );
    const rep1 = (await runRep1.json()) as {
      candidates_found: number;
      executed: number;
    };
    expect(rep1.candidates_found).toBe(1);
    expect(rep1.executed).toBe(1);

    // Segunda ejecución: deduplicado (0 candidatos nuevos)
    const runRep2 = await app.fetch(
      new Request(`http://localhost/api/v1/workflows/${wfRep.id}/run-repurchase`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
      env
    );
    const rep2 = (await runRep2.json()) as {
      candidates_found: number;
      executed: number;
    };
    expect(rep2.candidates_found).toBe(0);
    expect(rep2.executed).toBe(0);
  });

  it('ejecuta flujos multi-paso estilo GHL (WhatsApp -> Condición COD -> Espera -> Tarea -> Nota) y detiene la cadena si la condición no se cumple', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const ownerToken = await loginAs(db, 'daniela@lumiaskincare.com');

    await app.fetch(
      new Request('http://localhost/api/v1/profitability/config', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          tax_regime: 'NRUS',
          igv_rate_pct: 0,
          auto_deliver_on_won: false,
          require_offer_on_won: true,
        }),
      }),
      env
    );

    const prodRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/products', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sku: 'PANT-GHL',
          name: 'Track Pant',
          category: 'Pantalones',
          unit_price_cents: 10000,
          unit_cost_cents: 4000,
          has_variants: true,
          variants: [
            {
              sku: 'PANT-NEG-M',
              variant_label: 'Negro · M',
              unit_cost_cents: 4000,
              stock_qty: 20,
            },
          ],
        }),
      }),
      env
    );
    const { id: prodId, variant_ids } = (await prodRes.json()) as {
      id: string;
      variant_ids: string[];
    };
    const [varPant] = variant_ids;

    const offerRes = await app.fetch(
      new Request('http://localhost/api/v1/profitability/offers', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          code: 'PANT_1X100',
          name: 'Track Pant Promo',
          offer_type: 'single',
          sale_price_cents: 10000,
          required_qty: 1,
          components: [{ product_id: prodId, quantity: 1 }],
        }),
      }),
      env
    );
    const { id: offerId } = (await offerRes.json()) as { id: string };

    // 1. Flujo multi-paso en deal_won (5 bloques encadenados)
    const wfWonRes = await app.fetch(
      new Request('http://localhost/api/v1/workflows', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Cadena COD Ganado (5 pasos)',
          trigger_event: 'deal_won',
          action_type: 'whatsapp_message',
          steps: [
            {
              id: 's1',
              type: 'whatsapp_message',
              label: 'Enviar confirmación WhatsApp',
              whatsapp_mode: 'text',
              message_template:
                'Hola {{nombre}}, confirmamos {{oferta}} ({{saldo_cod}}).',
              auto_send_whatsapp: true,
            },
            {
              id: 's2',
              type: 'condition_check',
              label: 'Solo si tiene saldo COD',
              condition_rule: 'has_cod_balance',
            },
            {
              id: 's3',
              type: 'wait_delay',
              label: 'Esperar 2 horas',
              wait_value: 2,
              wait_unit: 'hours',
            },
            {
              id: 's4',
              type: 'create_task',
              label: 'Validar dirección COD',
              task_title_template: 'Validar COD de {{cliente}} ({{saldo_cod}})',
              task_due_hours: 4,
            },
            {
              id: 's5',
              type: 'add_note',
              label: 'Registrar nota en timeline',
              note_template: 'Flujo COD completado para {{cliente}}.',
            },
          ],
        }),
      }),
      env
    );
    expect(wfWonRes.status).toBe(201);
    const wfWonJson = (await wfWonRes.json()) as {
      workflow: { steps: Array<{ id: string }> };
    };
    expect(wfWonJson.workflow.steps).toHaveLength(5);

    // 2. Flujo con condición COD en fulfillment_shipped (se debe detener si ya fue pagado 100%)
    const wfShipRes = await app.fetch(
      new Request('http://localhost/api/v1/workflows', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Solo COD al despachar',
          trigger_event: 'fulfillment_shipped',
          action_type: 'create_task',
          steps: [
            {
              id: 'c1',
              type: 'condition_check',
              label: 'Verificar si aún debe COD',
              condition_rule: 'has_cod_balance',
            },
            {
              id: 'c2',
              type: 'create_task',
              label: 'Recordar cobro al motorizado',
              task_title_template: 'NO_DEBE_CREARSE_SI_PAGADO {{cliente}}',
              task_due_hours: 3,
            },
          ],
        }),
      }),
      env
    );
    expect(wfShipRes.status).toBe(201);

    // 3. Crear contacto y ganar el pedido (saldo COD = 10000 -> todos los 5 pasos deben correr)
    const contactRes = await app.fetch(
      new Request('http://localhost/api/v1/contacts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          first_name: 'Mateo',
          last_name: 'Salazar',
          phone: '+51977777722',
          city: 'Lima',
          source: 'WHATSAPP',
        }),
      }),
      env
    );
    const { contact } = (await contactRes.json()) as { contact: { id: string } };

    const dealRes = await app.fetch(
      new Request('http://localhost/api/v1/deals', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Pedido Track Pant Mateo',
          primary_contact_id: contact.id,
          source: 'WHATSAPP',
        }),
      }),
      env
    );
    const { deal } = (await dealRes.json()) as { deal: { id: string } };

    const wonRes = await app.fetch(
      new Request(`http://localhost/api/v1/deals/${deal.id}/move`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          stage_id: 'stg_lumia_5',
          won_sale: {
            items: [
              {
                offer_id: offerId,
                quantity_packs: 1,
                variants: [{ variant_id: varPant, quantity: 1 }],
              },
            ],
          },
        }),
      }),
      env
    );
    expect(wonRes.status).toBe(200);
    const { offer_sale_ids } = (await wonRes.json()) as {
      offer_sale_ids: string[];
    };
    const saleId = offer_sale_ids[0];

    // Verificar que se crearon TANTO la tarea como la nota en activities
    const taskRow = await db
      .prepare(
        `SELECT title FROM activities
         WHERE tenant_id = 'ten_lumia_b2c' AND type = 'task' AND title LIKE '%Mateo Salazar%' LIMIT 1`
      )
      .first<{ title: string }>();
    expect(taskRow?.title).toContain('Validar COD de Mateo Salazar');

    const noteRow = await db
      .prepare(
        `SELECT body FROM activities
         WHERE tenant_id = 'ten_lumia_b2c' AND type = 'note' AND body LIKE '%Flujo COD completado%' LIMIT 1`
      )
      .first<{ body: string }>();
    expect(noteRow?.body).toContain('Mateo Salazar');

    // 4. Cobrar el 100% por adelantado (Yape/Plin) y despachar -> el flujo shipped debe DETENERSE en la condición
    const payRes = await app.fetch(
      new Request(
        `http://localhost/api/v1/profitability/fulfillment/${saleId}/collect`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount_cents: 10000,
            payment_method: 'YAPE_PLIN',
            notes: 'Pagado 100% antes de despachar',
          }),
        }
      ),
      env
    );
    expect(payRes.status).toBe(201);

    const shipRes = await app.fetch(
      new Request(`http://localhost/api/v1/profitability/fulfillment/${saleId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status: 'shipped' }),
      }),
      env
    );
    expect(shipRes.status).toBe(200);

    // Verificar que la tarea condicionada NO se creó
    const forbiddenTask = await db
      .prepare(
        `SELECT id FROM activities
         WHERE tenant_id = 'ten_lumia_b2c' AND title LIKE '%NO_DEBE_CREARSE_SI_PAGADO%' LIMIT 1`
      )
      .first();
    expect(forbiddenTask).toBeNull();

    // Verificar steps_trace completo en GET /api/v1/workflows
    const wfListRes = await app.fetch(
      new Request('http://localhost/api/v1/workflows', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
      env
    );
    const wfList = (await wfListRes.json()) as {
      executions: Array<{
        trigger_event: string;
        steps_trace: Array<{ step_id: string; status: string }>;
      }>;
    };

    const wonExec = wfList.executions.find((e) => e.trigger_event === 'deal_won');
    expect(wonExec?.steps_trace.map((t) => t.status)).toEqual([
      'ready_manual',
      'condition_passed',
      'waited',
      'task_created',
      'note_added',
    ]);

    const shipExec = wfList.executions.find(
      (e) => e.trigger_event === 'fulfillment_shipped'
    );
    expect(shipExec?.steps_trace).toHaveLength(1);
    expect(shipExec?.steps_trace[0]?.status).toBe('condition_stopped');
  });
});
