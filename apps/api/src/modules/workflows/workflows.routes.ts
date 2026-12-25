import { Hono } from 'hono';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit';
import { createId } from '../../lib/ids';
import {
  buildPublicTrackingUrl,
  formatMoneySimple,
  renderWorkflowTemplate,
  runRepurchaseWorkflow,
  triggerTenantWorkflows,
  WorkflowRow,
} from '../../lib/workflows-engine';
import {
  requireAuth,
  requireOwnerOrAgency,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const createWorkflowSchema = z.object({
  name: z.string().min(2, 'El nombre del flujo es obligatorio.').max(140),
  description: z.string().max(400).default(''),
  trigger_event: z.enum([
    'deal_won',
    'fulfillment_shipped',
    'fulfillment_delivered',
    'fulfillment_returned',
    'lead_created',
    'repurchase_window',
  ]),
  delay_days: z.number().int().min(0).max(365).default(0),
  action_type: z
    .enum(['whatsapp_message', 'create_task', 'webhook'])
    .default('whatsapp_message'),
  whatsapp_mode: z.enum(['text', 'meta_template']).default('text'),
  message_template: z.string().max(2000).default(''),
  meta_template_name: z.string().max(120).nullable().optional(),
  meta_template_language: z.string().max(16).default('es'),
  meta_template_params: z.array(z.string().max(200)).max(10).default([]),
  task_title_template: z.string().max(200).default(''),
  task_due_hours: z.number().int().min(1).max(720).default(24),
  webhook_url: z.string().url().nullable().optional().or(z.literal('')),
  active: z.boolean().default(true),
  auto_send_whatsapp: z.boolean().default(true),
});

const patchWorkflowSchema = createWorkflowSchema.partial();

const testWorkflowSchema = z.object({
  contact_name: z.string().max(120).default('Cliente Prueba'),
  contact_phone: z.string().max(40).nullable().optional(),
});

function formatWorkflowRow(row: WorkflowRow) {
  let metaParams: string[] = [];
  try {
    metaParams = JSON.parse(row.meta_template_params_json || '[]');
  } catch {
    metaParams = [];
  }
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    trigger_event: row.trigger_event,
    delay_days: Number(row.delay_days ?? 0),
    action_type: row.action_type,
    whatsapp_mode: row.whatsapp_mode,
    message_template: row.message_template,
    meta_template_name: row.meta_template_name,
    meta_template_language: row.meta_template_language || 'es',
    meta_template_params: metaParams,
    task_title_template: row.task_title_template,
    task_due_hours: Number(row.task_due_hours ?? 24),
    webhook_url: row.webhook_url,
    active: Number(row.active ?? 1) === 1,
    auto_send_whatsapp: Number(row.auto_send_whatsapp ?? 1) === 1,
    executions_count: Number(row.executions_count ?? 0),
    last_executed_at: row.last_executed_at,
  };
}

export const workflowsRoutes = new Hono<AppEnv>();

workflowsRoutes.use('*', requireAuth, requireTenantContext);

workflowsRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId');
  const [wfRes, execRes, waRow] = await Promise.all([
    c.env.DB.prepare(
      `SELECT * FROM automation_workflows
       WHERE tenant_id = ?
       ORDER BY active DESC, created_at DESC`
    )
      .bind(tenantId)
      .all<WorkflowRow>(),
    c.env.DB.prepare(
      `SELECT * FROM workflow_executions
       WHERE tenant_id = ?
       ORDER BY created_at DESC
       LIMIT 60`
    )
      .bind(tenantId)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT provider, status FROM tenant_channels
       WHERE tenant_id = ? AND channel = 'WHATSAPP'`
    )
      .bind(tenantId)
      .first<{ provider: string; status: string }>(),
  ]);

  const workflows = wfRes.results.map(formatWorkflowRow);
  const executions = execRes.results.map((r) => ({
    id: String(r.id),
    workflow_id: String(r.workflow_id),
    workflow_name: String(r.workflow_name_snapshot),
    trigger_event: String(r.trigger_event),
    entity_type: String(r.entity_type),
    entity_id: String(r.entity_id),
    contact_id: r.contact_id ? String(r.contact_id) : null,
    contact_name: r.contact_name ? String(r.contact_name) : null,
    contact_phone: r.contact_phone ? String(r.contact_phone) : null,
    rendered_message: String(r.rendered_message ?? ''),
    delivery_channel: String(r.delivery_channel ?? 'whatsapp'),
    status: String(r.status),
    external_message_id: r.external_message_id
      ? String(r.external_message_id)
      : null,
    error_message: r.error_message ? String(r.error_message) : null,
    created_at: String(r.created_at),
  }));

  return c.json({
    whatsapp_meta_connected:
      waRow?.provider === 'META_CLOUD' && waRow?.status === 'connected',
    workflows,
    executions,
  });
});

workflowsRoutes.post('/', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = createWorkflowSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: parsed.error.issues[0]?.message || 'Datos de flujo inválidos.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const d = parsed.data;
  const id = createId('wfl');

  await c.env.DB.prepare(
    `INSERT INTO automation_workflows (
       id, tenant_id, name, description, trigger_event, delay_days,
       action_type, whatsapp_mode, message_template,
       meta_template_name, meta_template_language, meta_template_params_json,
       task_title_template, task_due_hours, webhook_url,
       active, auto_send_whatsapp, created_by_user_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      tenantId,
      d.name.trim(),
      d.description.trim(),
      d.trigger_event,
      d.delay_days,
      d.action_type,
      d.whatsapp_mode,
      d.message_template,
      d.meta_template_name?.trim() || null,
      d.meta_template_language.trim() || 'es',
      JSON.stringify(d.meta_template_params),
      d.task_title_template.trim(),
      d.task_due_hours,
      d.webhook_url?.trim() || null,
      d.active ? 1 : 0,
      d.auto_send_whatsapp ? 1 : 0,
      user.userId
    )
    .run();

  await recordAuditLog(c.env.DB, {
    tenantId,
    actorUserId: user.userId,
    category: 'CRM',
    event: 'WORKFLOW_CREATED',
    message: `${user.name} creó el flujo "${d.name.trim()}" (${d.trigger_event} → ${d.action_type}).`,
    payload: { workflow_id: id, trigger_event: d.trigger_event },
  });

  const created = await c.env.DB.prepare(
    'SELECT * FROM automation_workflows WHERE id = ?'
  )
    .bind(id)
    .first<WorkflowRow>();

  return c.json({ workflow: created ? formatWorkflowRow(created) : null }, 201);
});

workflowsRoutes.patch('/:id', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchWorkflowSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Datos de actualización de flujo inválidos.' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT * FROM automation_workflows WHERE id = ? AND tenant_id = ?'
  )
    .bind(id, tenantId)
    .first<WorkflowRow>();
  if (!existing) {
    return c.json({ error: 'Flujo no encontrado.' }, 404);
  }

  const d = parsed.data;
  await c.env.DB.prepare(
    `UPDATE automation_workflows
     SET name = ?, description = ?, trigger_event = ?, delay_days = ?,
         action_type = ?, whatsapp_mode = ?, message_template = ?,
         meta_template_name = ?, meta_template_language = ?, meta_template_params_json = ?,
         task_title_template = ?, task_due_hours = ?, webhook_url = ?,
         active = ?, auto_send_whatsapp = ?, updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ?`
  )
    .bind(
      d.name !== undefined ? d.name.trim() : existing.name,
      d.description !== undefined ? d.description.trim() : existing.description,
      d.trigger_event ?? existing.trigger_event,
      d.delay_days ?? existing.delay_days,
      d.action_type ?? existing.action_type,
      d.whatsapp_mode ?? existing.whatsapp_mode,
      d.message_template !== undefined
        ? d.message_template
        : existing.message_template,
      d.meta_template_name !== undefined
        ? d.meta_template_name?.trim() || null
        : existing.meta_template_name,
      d.meta_template_language !== undefined
        ? d.meta_template_language.trim() || 'es'
        : existing.meta_template_language,
      d.meta_template_params !== undefined
        ? JSON.stringify(d.meta_template_params)
        : existing.meta_template_params_json,
      d.task_title_template !== undefined
        ? d.task_title_template.trim()
        : existing.task_title_template,
      d.task_due_hours ?? existing.task_due_hours,
      d.webhook_url !== undefined
        ? d.webhook_url?.trim() || null
        : existing.webhook_url,
      d.active !== undefined ? (d.active ? 1 : 0) : existing.active,
      d.auto_send_whatsapp !== undefined
        ? d.auto_send_whatsapp
          ? 1
          : 0
        : existing.auto_send_whatsapp,
      id,
      tenantId
    )
    .run();

  const updated = await c.env.DB.prepare(
    'SELECT * FROM automation_workflows WHERE id = ?'
  )
    .bind(id)
    .first<WorkflowRow>();

  return c.json({
    ok: true,
    workflow: updated ? formatWorkflowRow(updated) : null,
  });
});

workflowsRoutes.delete('/:id', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const id = c.req.param('id');
  const res = await c.env.DB.prepare(
    'DELETE FROM automation_workflows WHERE id = ? AND tenant_id = ?'
  )
    .bind(id, tenantId)
    .run();
  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: 'Flujo no encontrado.' }, 404);
  }
  return c.json({ ok: true, id });
});

workflowsRoutes.post('/:id/test', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const parsed = testWorkflowSchema.safeParse(body ?? {});
  const testName = parsed.success ? parsed.data.contact_name : 'Cliente Prueba';
  const testPhone = parsed.success ? parsed.data.contact_phone ?? null : null;

  const [wf, tenantRow] = await Promise.all([
    c.env.DB.prepare(
      'SELECT * FROM automation_workflows WHERE id = ? AND tenant_id = ?'
    )
      .bind(id, tenantId)
      .first<WorkflowRow>(),
    c.env.DB.prepare('SELECT name, currency FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ name: string; currency: string }>(),
  ]);
  if (!wf) {
    return c.json({ error: 'Flujo no encontrado.' }, 404);
  }

  const currency = tenantRow?.currency ?? 'PEN';
  const sampleVars = {
    cliente: testName,
    empresa: tenantRow?.name ?? 'Tu Tienda',
    oferta: 'Pack Libre 3 × S/ 100',
    variantes: '2× Track Pant (Negro · M), 1× Track Pant (Gris · L)',
    total: formatMoneySimple(10000, currency),
    saldo_cod: formatMoneySimple(10000, currency),
    estado: 'En camino',
    ciudad: 'Lima',
    link_seguimiento: buildPublicTrackingUrl('trk_demo_preview'),
  };

  const renderedPreview = renderWorkflowTemplate(
    wf.message_template || wf.task_title_template,
    sampleVars
  );

  const runRes = await triggerTenantWorkflows({
    env: c.env,
    tenantId,
    triggerEvent: wf.trigger_event,
    entityType: 'deal',
    entityId: `test_${createId('wex')}`,
    contactName: testName,
    contactPhone: testPhone,
    onlyWorkflowId: wf.id,
    variables: sampleVars,
  });

  return c.json({
    ok: true,
    rendered_preview: renderedPreview,
    ...runRes,
  });
});

workflowsRoutes.post(
  '/:id/run-repurchase',
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const id = c.req.param('id');
    const res = await runRepurchaseWorkflow({
      env: c.env,
      tenantId,
      workflowId: id,
    });
    return c.json({ ok: true, ...res });
  }
);
