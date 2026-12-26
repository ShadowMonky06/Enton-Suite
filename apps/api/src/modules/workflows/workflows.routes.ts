import { Hono } from 'hono';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit';
import { createId } from '../../lib/ids';
import {
  buildPublicTrackingUrl,
  formatMoneySimple,
  renderWorkflowTemplate,
  resolveWorkflowSteps,
  runRepurchaseWorkflow,
  triggerTenantWorkflows,
  WorkflowRow,
  WorkflowStepNode,
} from '../../lib/workflows-engine';
import {
  requireAuth,
  requireOwnerOrAgency,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const workflowStepSchema = z.object({
  id: z.string().min(1).max(64),
  type: z.enum([
    'whatsapp_message',
    'create_task',
    'wait_delay',
    'condition_check',
    'add_note',
    'notify_team',
    'webhook',
  ]),
  label: z.string().min(1).max(120),
  whatsapp_mode: z.enum(['text', 'meta_template']).optional(),
  message_template: z.string().max(2000).optional(),
  meta_template_name: z.string().max(120).nullable().optional(),
  meta_template_language: z.string().max(16).optional(),
  meta_template_params: z.array(z.string().max(200)).max(10).optional(),
  auto_send_whatsapp: z.boolean().optional(),
  task_title_template: z.string().max(200).optional(),
  task_due_hours: z.number().int().min(1).max(720).optional(),
  note_template: z.string().max(1500).optional(),
  wait_value: z.number().int().min(1).max(365).optional(),
  wait_unit: z.enum(['minutes', 'hours', 'days']).optional(),
  condition_rule: z
    .enum([
      'has_cod_balance',
      'is_fully_paid',
      'has_phone',
      'min_amount_cents',
      'city_contains',
    ])
    .optional(),
  condition_value: z.string().max(120).optional(),
  webhook_url: z.string().url().nullable().optional().or(z.literal('')),
});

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
  steps: z.array(workflowStepSchema).max(15).optional(),
  active: z.boolean().default(true),
  auto_send_whatsapp: z.boolean().default(true),
});

const patchWorkflowSchema = createWorkflowSchema.partial();

const testWorkflowSchema = z.object({
  contact_name: z.string().max(120).default('Cliente Prueba'),
  contact_phone: z.string().max(40).nullable().optional(),
});

function deriveLegacyFieldsFromSteps(
  steps: WorkflowStepNode[] | undefined,
  fallback: {
    action_type: 'whatsapp_message' | 'create_task' | 'webhook';
    whatsapp_mode: 'text' | 'meta_template';
    message_template: string;
    meta_template_name: string | null;
    meta_template_language: string;
    meta_template_params: string[];
    task_title_template: string;
    task_due_hours: number;
    webhook_url: string | null;
    auto_send_whatsapp: boolean;
  }
) {
  if (!steps || steps.length === 0) return fallback;
  const firstAction = steps.find(
    (s) =>
      s.type === 'whatsapp_message' ||
      s.type === 'create_task' ||
      s.type === 'webhook'
  );
  if (!firstAction) return fallback;

  if (firstAction.type === 'whatsapp_message') {
    return {
      ...fallback,
      action_type: 'whatsapp_message' as const,
      whatsapp_mode: firstAction.whatsapp_mode ?? 'text',
      message_template: firstAction.message_template ?? '',
      meta_template_name: firstAction.meta_template_name ?? null,
      meta_template_language: firstAction.meta_template_language ?? 'es',
      meta_template_params: firstAction.meta_template_params ?? [],
      auto_send_whatsapp: firstAction.auto_send_whatsapp ?? true,
    };
  }
  if (firstAction.type === 'create_task') {
    return {
      ...fallback,
      action_type: 'create_task' as const,
      task_title_template: firstAction.task_title_template ?? '',
      message_template: firstAction.message_template ?? '',
      task_due_hours: firstAction.task_due_hours ?? 24,
    };
  }
  return {
    ...fallback,
    action_type: 'webhook' as const,
    webhook_url: firstAction.webhook_url || null,
  };
}

function formatWorkflowRow(row: WorkflowRow) {
  let metaParams: string[] = [];
  try {
    metaParams = JSON.parse(row.meta_template_params_json || '[]');
  } catch {
    metaParams = [];
  }
  const steps = resolveWorkflowSteps(row);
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
    steps,
    active: Number(row.active ?? 1) === 1,
    auto_send_whatsapp: Number(row.auto_send_whatsapp ?? 1) === 1,
    executions_count: Number(row.executions_count ?? 0),
    last_executed_at: row.last_executed_at,
  };
}

export const workflowsRoutes = new Hono<AppEnv>();

workflowsRoutes.use('*', requireAuth, requireTenantContext);

workflowsRoutes.get('/', requireOwnerOrAgency, async (c) => {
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
      `SELECT we.*,
              ct.whatsapp_username AS contact_whatsapp_username,
              ct.whatsapp_bsuid AS contact_whatsapp_bsuid
       FROM workflow_executions we
       LEFT JOIN contacts ct ON ct.id = we.contact_id AND ct.tenant_id = we.tenant_id
       WHERE we.tenant_id = ?
       ORDER BY we.created_at DESC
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
  const executions = execRes.results.map((r) => {
    let stepsTrace: unknown[] = [];
    try {
      stepsTrace = JSON.parse(String(r.steps_trace_json || '[]'));
    } catch {
      stepsTrace = [];
    }
    return {
      id: String(r.id),
      workflow_id: String(r.workflow_id),
      workflow_name: String(r.workflow_name_snapshot),
      trigger_event: String(r.trigger_event),
      entity_type: String(r.entity_type),
      entity_id: String(r.entity_id),
      contact_id: r.contact_id ? String(r.contact_id) : null,
      contact_name: r.contact_name ? String(r.contact_name) : null,
      contact_phone: r.contact_phone ? String(r.contact_phone) : null,
      contact_whatsapp_username: r.contact_whatsapp_username
        ? String(r.contact_whatsapp_username)
        : null,
      contact_whatsapp_bsuid: r.contact_whatsapp_bsuid
        ? String(r.contact_whatsapp_bsuid)
        : null,
      rendered_message: String(r.rendered_message ?? ''),
      delivery_channel: String(r.delivery_channel ?? 'whatsapp'),
      status: String(r.status),
      external_message_id: r.external_message_id
        ? String(r.external_message_id)
        : null,
      error_message: r.error_message ? String(r.error_message) : null,
      steps_trace: stepsTrace,
      created_at: String(r.created_at),
    };
  });

  return c.json({
    whatsapp_meta_connected:
      (waRow?.provider === 'WHATSAPP_CLOUD' || waRow?.provider === 'META_CLOUD') &&
      waRow?.status === 'connected',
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
  const synced = deriveLegacyFieldsFromSteps(d.steps as WorkflowStepNode[] | undefined, {
    action_type: d.action_type,
    whatsapp_mode: d.whatsapp_mode,
    message_template: d.message_template,
    meta_template_name: d.meta_template_name?.trim() || null,
    meta_template_language: d.meta_template_language.trim() || 'es',
    meta_template_params: d.meta_template_params,
    task_title_template: d.task_title_template.trim(),
    task_due_hours: d.task_due_hours,
    webhook_url: d.webhook_url?.trim() || null,
    auto_send_whatsapp: d.auto_send_whatsapp,
  });

  await c.env.DB.prepare(
    `INSERT INTO automation_workflows (
       id, tenant_id, name, description, trigger_event, delay_days,
       action_type, whatsapp_mode, message_template,
       meta_template_name, meta_template_language, meta_template_params_json,
       task_title_template, task_due_hours, webhook_url, steps_json,
       active, auto_send_whatsapp, created_by_user_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      tenantId,
      d.name.trim(),
      d.description.trim(),
      d.trigger_event,
      d.delay_days,
      synced.action_type,
      synced.whatsapp_mode,
      synced.message_template,
      synced.meta_template_name,
      synced.meta_template_language,
      JSON.stringify(synced.meta_template_params),
      synced.task_title_template,
      synced.task_due_hours,
      synced.webhook_url,
      JSON.stringify(d.steps ?? []),
      d.active ? 1 : 0,
      synced.auto_send_whatsapp ? 1 : 0,
      user.userId
    )
    .run();

  await recordAuditLog(c.env.DB, {
    tenantId,
    actorUserId: user.userId,
    category: 'CRM',
    event: 'WORKFLOW_CREATED',
    message: `${user.name} creó el flujo "${d.name.trim()}" (${d.trigger_event} · ${(d.steps?.length || 1)} paso(s)).`,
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
  const existingParams = (() => {
    try {
      return JSON.parse(existing.meta_template_params_json || '[]') as string[];
    } catch {
      return [];
    }
  })();

  const synced = deriveLegacyFieldsFromSteps(
    d.steps as WorkflowStepNode[] | undefined,
    {
      action_type: d.action_type ?? existing.action_type,
      whatsapp_mode: d.whatsapp_mode ?? existing.whatsapp_mode,
      message_template:
        d.message_template !== undefined
          ? d.message_template
          : existing.message_template,
      meta_template_name:
        d.meta_template_name !== undefined
          ? d.meta_template_name?.trim() || null
          : existing.meta_template_name,
      meta_template_language:
        d.meta_template_language !== undefined
          ? d.meta_template_language.trim() || 'es'
          : existing.meta_template_language,
      meta_template_params: d.meta_template_params ?? existingParams,
      task_title_template:
        d.task_title_template !== undefined
          ? d.task_title_template.trim()
          : existing.task_title_template,
      task_due_hours: d.task_due_hours ?? existing.task_due_hours,
      webhook_url:
        d.webhook_url !== undefined
          ? d.webhook_url?.trim() || null
          : existing.webhook_url,
      auto_send_whatsapp:
        d.auto_send_whatsapp !== undefined
          ? d.auto_send_whatsapp
          : Number(existing.auto_send_whatsapp ?? 1) === 1,
    }
  );

  await c.env.DB.prepare(
    `UPDATE automation_workflows
     SET name = ?, description = ?, trigger_event = ?, delay_days = ?,
         action_type = ?, whatsapp_mode = ?, message_template = ?,
         meta_template_name = ?, meta_template_language = ?, meta_template_params_json = ?,
         task_title_template = ?, task_due_hours = ?, webhook_url = ?, steps_json = ?,
         active = ?, auto_send_whatsapp = ?, updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ?`
  )
    .bind(
      d.name !== undefined ? d.name.trim() : existing.name,
      d.description !== undefined ? d.description.trim() : existing.description,
      d.trigger_event ?? existing.trigger_event,
      d.delay_days ?? existing.delay_days,
      synced.action_type,
      synced.whatsapp_mode,
      synced.message_template,
      synced.meta_template_name,
      synced.meta_template_language,
      JSON.stringify(synced.meta_template_params),
      synced.task_title_template,
      synced.task_due_hours,
      synced.webhook_url,
      d.steps !== undefined
        ? JSON.stringify(d.steps)
        : existing.steps_json ?? '[]',
      d.active !== undefined ? (d.active ? 1 : 0) : existing.active,
      synced.auto_send_whatsapp ? 1 : 0,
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
  const testPhone = parsed.success ? parsed.data.contact_phone ?? '+51999888777' : '+51999888777';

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
    gross_amount_cents: 10000,
    balance_cod_cents: 10000,
    estado: 'En camino',
    ciudad: 'Lima',
    link_seguimiento: buildPublicTrackingUrl('trk_demo_preview'),
  };

  const steps = resolveWorkflowSteps(wf);
  const firstMsgStep = steps.find(
    (s) => s.type === 'whatsapp_message' || s.type === 'create_task' || s.type === 'add_note'
  );
  const renderedPreview = renderWorkflowTemplate(
    firstMsgStep?.message_template ||
      firstMsgStep?.task_title_template ||
      firstMsgStep?.note_template ||
      wf.name,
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
