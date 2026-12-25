/**
 * Motor nativo de Flujos de Trabajo (Workflows) de Enton Suite:
 * - Renderiza variables dinámicas ({{cliente}}, {{oferta}}, {{variantes}}, {{total}}, {{saldo_cod}}, {{link_seguimiento}}...)
 * - Despacha WhatsApp en modo texto libre o Plantilla Oficial de Meta (listo para Meta Tech Provider)
 * - Crea tareas automáticas en el CRM o dispara webhooks salientes
 * - Registra bitácora completa en `workflow_executions` y soporta recompra deduplicada
 */

import { decryptSecret, resolveSecretKeyMaterial } from './crypto';
import { createId } from './ids';
import { apiLogger } from './logger';
import { sendMetaWhatsAppMessage } from './whatsapp-meta';

export type WorkflowTriggerEvent =
  | 'deal_won'
  | 'fulfillment_shipped'
  | 'fulfillment_delivered'
  | 'fulfillment_returned'
  | 'lead_created'
  | 'repurchase_window';

export type WorkflowActionType = 'whatsapp_message' | 'create_task' | 'webhook';

export interface WorkflowVariables {
  cliente?: string;
  nombre?: string;
  empresa?: string;
  oferta?: string;
  variantes?: string;
  total?: string;
  saldo_cod?: string;
  estado?: string;
  link_seguimiento?: string;
  ciudad?: string;
}

export interface WorkflowRow {
  id: string;
  tenant_id: string;
  name: string;
  description: string;
  trigger_event: WorkflowTriggerEvent;
  delay_days: number;
  action_type: WorkflowActionType;
  whatsapp_mode: 'text' | 'meta_template';
  message_template: string;
  meta_template_name: string | null;
  meta_template_language: string;
  meta_template_params_json: string;
  task_title_template: string;
  task_due_hours: number;
  webhook_url: string | null;
  active: number;
  auto_send_whatsapp: number;
  executions_count: number;
  last_executed_at: string | null;
}

const DEFAULT_PUBLIC_APP_URL = 'https://entonsuite.monniagency.com';

export function buildPublicTrackingUrl(
  trackingToken: string | null | undefined,
  appOrigin?: string | null
): string {
  if (!trackingToken) return '';
  const base =
    appOrigin && !appOrigin.includes('api.')
      ? appOrigin.replace(/\/+$/, '')
      : DEFAULT_PUBLIC_APP_URL;
  return `${base}/track/${trackingToken}`;
}

export function formatMoneySimple(cents: number, currency = 'PEN'): string {
  const value = (cents / 100).toLocaleString('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${currency} ${value}`;
}

export function renderWorkflowTemplate(
  template: string,
  vars: WorkflowVariables
): string {
  const dict: Record<string, string> = {
    cliente: vars.cliente?.trim() || 'Cliente',
    nombre:
      vars.nombre?.trim() ||
      (vars.cliente?.trim().split(/\s+/)[0] ?? 'hola'),
    empresa: vars.empresa?.trim() || 'nuestra tienda',
    oferta: vars.oferta?.trim() || 'tu pedido',
    variantes: vars.variantes?.trim() || '',
    total: vars.total?.trim() || '',
    saldo_cod: vars.saldo_cod?.trim() || '0.00',
    estado: vars.estado?.trim() || '',
    link_seguimiento: vars.link_seguimiento?.trim() || '',
    ciudad: vars.ciudad?.trim() || '',
  };

  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key) => {
    const k = String(key).toLowerCase();
    return dict[k] !== undefined ? dict[k] : '';
  });
}

async function loadLiveWhatsAppChannel(
  db: D1Database,
  tenantId: string,
  keyMaterial: string | null
): Promise<{ phoneNumberId: string; accessToken: string } | null> {
  const row = await db
    .prepare(
      `SELECT provider, status, external_id, config_json
       FROM tenant_channels
       WHERE tenant_id = ? AND channel = 'WHATSAPP'`
    )
    .bind(tenantId)
    .first<{
      provider: string;
      status: string;
      external_id: string | null;
      config_json: string;
    }>();

  if (
    !row ||
    row.provider !== 'META_CLOUD' ||
    row.status !== 'connected' ||
    !row.external_id
  ) {
    return null;
  }

  let cfg: { access_token?: string } = {};
  try {
    cfg = JSON.parse(row.config_json || '{}');
  } catch {
    return null;
  }

  const token = await decryptSecret(cfg.access_token, keyMaterial).catch(
    () => null
  );
  if (!token) return null;

  return {
    phoneNumberId: row.external_id.trim(),
    accessToken: token.trim(),
  };
}

export interface TriggerWorkflowsParams {
  env: { DB: D1Database; JWT_SECRET?: string; ENCRYPTION_KEY?: string };
  tenantId: string;
  triggerEvent: WorkflowTriggerEvent;
  entityType: 'deal' | 'sale' | 'contact';
  entityId: string;
  contactId?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  dealId?: string | null;
  assignedUserId?: string | null;
  variables: WorkflowVariables;
  skipIfAlreadyExecuted?: boolean;
  onlyWorkflowId?: string;
}

export async function triggerTenantWorkflows(
  params: TriggerWorkflowsParams
): Promise<{
  executed: number;
  sent: number;
  ready_manual: number;
  tasks_created: number;
  failed: number;
}> {
  const { env, tenantId, triggerEvent } = params;

  const { results: workflows } = await env.DB.prepare(
    params.onlyWorkflowId
      ? `SELECT * FROM automation_workflows
         WHERE tenant_id = ? AND id = ?`
      : `SELECT * FROM automation_workflows
         WHERE tenant_id = ? AND trigger_event = ? AND active = 1
         ORDER BY created_at ASC`
  )
    .bind(
      ...(params.onlyWorkflowId
        ? [tenantId, params.onlyWorkflowId]
        : [tenantId, triggerEvent])
    )
    .all<WorkflowRow>();

  if (workflows.length === 0) {
    return { executed: 0, sent: 0, ready_manual: 0, tasks_created: 0, failed: 0 };
  }

  const keyMaterial = resolveSecretKeyMaterial(env);
  let cachedWa: { phoneNumberId: string; accessToken: string } | null | undefined;
  const getWa = async () => {
    if (cachedWa === undefined) {
      cachedWa = await loadLiveWhatsAppChannel(env.DB, tenantId, keyMaterial);
    }
    return cachedWa;
  };

  let executed = 0;
  let sent = 0;
  let readyManual = 0;
  let tasksCreated = 0;
  let failed = 0;

  for (const wf of workflows) {
    if (params.skipIfAlreadyExecuted) {
      const prevExec = await env.DB.prepare(
        `SELECT id FROM workflow_executions
         WHERE tenant_id = ? AND workflow_id = ? AND entity_id = ? LIMIT 1`
      )
        .bind(tenantId, wf.id, params.entityId)
        .first();
      if (prevExec) continue;
    }

    const execId = createId('wex');
    let status: 'sent' | 'ready_manual' | 'task_created' | 'failed' | 'skipped' =
      'ready_manual';
    let deliveryChannel = 'whatsapp';
    let renderedMessage = renderWorkflowTemplate(
      wf.message_template || '',
      params.variables
    );
    let externalMsgId: string | null = null;
    let errorMsg: string | null = null;

    if (wf.action_type === 'create_task') {
      deliveryChannel = 'task';
      const title =
        renderWorkflowTemplate(
          wf.task_title_template || wf.name,
          params.variables
        ).trim() || wf.name;
      const body = renderedMessage || title;
      const dueIso = new Date(
        Date.now() + Math.max(1, Number(wf.task_due_hours || 24)) * 3600 * 1000
      )
        .toISOString()
        .replace('T', ' ')
        .slice(0, 19);

      await env.DB.prepare(
        `INSERT INTO activities (
           id, tenant_id, type, title, body, due_at, priority,
           assigned_to_user_id, contact_id, deal_id
         ) VALUES (?, ?, 'task', ?, ?, ?, 'high', ?, ?, ?)`
      )
        .bind(
          createId('act'),
          tenantId,
          title,
          body,
          dueIso,
          params.assignedUserId ?? null,
          params.contactId ?? null,
          params.dealId ?? null
        )
        .run();

      renderedMessage = title;
      status = 'task_created';
      tasksCreated++;
    } else if (wf.action_type === 'whatsapp_message') {
      const isTemplate =
        wf.whatsapp_mode === 'meta_template' && Boolean(wf.meta_template_name);
      deliveryChannel = isTemplate ? 'meta_template' : 'whatsapp';

      let templateParams: string[] = [];
      if (isTemplate) {
        try {
          const rawParams = JSON.parse(
            wf.meta_template_params_json || '[]'
          ) as string[];
          templateParams = rawParams.map((p) =>
            renderWorkflowTemplate(String(p), params.variables)
          );
        } catch {
          templateParams = [];
        }
        if (!renderedMessage) {
          renderedMessage = `[Plantilla Meta: ${wf.meta_template_name}] ${templateParams.join(' · ')}`.trim();
        }
      }

      if (Number(wf.auto_send_whatsapp) === 1 && params.contactPhone?.trim()) {
        const wa = await getWa();
        if (wa) {
          const metaRes = await sendMetaWhatsAppMessage({
            phoneNumberId: wa.phoneNumberId,
            accessToken: wa.accessToken,
            recipientPhone: params.contactPhone,
            body: isTemplate ? undefined : renderedMessage,
            template: isTemplate
              ? {
                  name: wf.meta_template_name!,
                  language: wf.meta_template_language || 'es',
                  params: templateParams,
                }
              : undefined,
          });
          if (metaRes.ok) {
            status = 'sent';
            externalMsgId = metaRes.externalMessageId;
            sent++;
          } else {
            // Si Meta rechaza (ej. fuera de ventana 24h), queda listo para envío manual 1 clic
            status = 'ready_manual';
            errorMsg = metaRes.errorMessage;
            readyManual++;
          }
        } else {
          status = 'ready_manual';
          readyManual++;
        }
      } else {
        status = 'ready_manual';
        readyManual++;
      }
    } else if (wf.action_type === 'webhook') {
      deliveryChannel = 'webhook';
      if (wf.webhook_url?.trim()) {
        try {
          const resp = await fetch(wf.webhook_url.trim(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              event: triggerEvent,
              workflow_id: wf.id,
              workflow_name: wf.name,
              tenant_id: tenantId,
              entity_type: params.entityType,
              entity_id: params.entityId,
              contact_name: params.contactName ?? null,
              contact_phone: params.contactPhone ?? null,
              variables: params.variables,
              rendered_message: renderedMessage,
            }),
          });
          if (resp.ok) {
            status = 'sent';
            sent++;
          } else {
            status = 'failed';
            errorMsg = `Webhook HTTP ${resp.status}`;
            failed++;
          }
        } catch {
          status = 'failed';
          errorMsg = 'Error de red enviando webhook saliente.';
          failed++;
        }
      } else {
        status = 'skipped';
        errorMsg = 'Sin URL de webhook configurada.';
      }
    }

    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO workflow_executions (
           id, tenant_id, workflow_id, workflow_name_snapshot, trigger_event,
           entity_type, entity_id, contact_id, contact_name, contact_phone,
           rendered_message, delivery_channel, status, external_message_id, error_message
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        execId,
        tenantId,
        wf.id,
        wf.name,
        wf.trigger_event,
        params.entityType,
        params.entityId,
        params.contactId ?? null,
        params.contactName ?? null,
        params.contactPhone ?? null,
        renderedMessage,
        deliveryChannel,
        status,
        externalMsgId,
        errorMsg
      ),
      env.DB.prepare(
        `UPDATE automation_workflows
         SET executions_count = executions_count + 1,
             last_executed_at = datetime('now')
         WHERE id = ? AND tenant_id = ?`
      ).bind(wf.id, tenantId),
    ]);

    executed++;
  }

  return {
    executed,
    sent,
    ready_manual: readyManual,
    tasks_created: tasksCreated,
    failed,
  };
}

/**
 * Ejecuta un flujo de tipo `repurchase_window` (N días después de la última compra entregada)
 * deduplicando por `(workflow_id, entity_id = sale_id)` para no repetir mensajes al mismo pedido.
 */
export async function runRepurchaseWorkflow(params: {
  env: { DB: D1Database; JWT_SECRET?: string; ENCRYPTION_KEY?: string };
  tenantId: string;
  workflowId: string;
  appOrigin?: string | null;
}): Promise<{
  candidates_found: number;
  executed: number;
  sent: number;
  ready_manual: number;
}> {
  const { env, tenantId, workflowId } = params;
  const [wf, tenantRow] = await Promise.all([
    env.DB.prepare(
      `SELECT * FROM automation_workflows
       WHERE id = ? AND tenant_id = ? AND trigger_event = 'repurchase_window'`
    )
      .bind(workflowId, tenantId)
      .first<WorkflowRow>(),
    env.DB.prepare('SELECT name, currency FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ name: string; currency: string }>(),
  ]);

  if (!wf) {
    return { candidates_found: 0, executed: 0, sent: 0, ready_manual: 0 };
  }

  const minDays = Math.max(1, Number(wf.delay_days || 30));
  const { results: candidates } = await env.DB.prepare(
    `SELECT dos.id AS sale_id, dos.deal_id, dos.offer_name_snapshot,
            dos.gross_revenue_cents, dos.tracking_token,
            d.primary_contact_id AS contact_id, d.owner_id,
            TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
            ct.phone AS contact_phone, ct.city AS contact_city
     FROM deal_offer_sales dos
     JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
     JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
     WHERE dos.tenant_id = ?
       AND d.deleted_at IS NULL
       AND d.status = 'won'
       AND dos.fulfillment_status = 'delivered'
       AND ct.deleted_at IS NULL
       AND (julianday('now') - julianday(COALESCE(dos.delivered_at, dos.sold_at))) >= ?
       AND NOT EXISTS (
         SELECT 1 FROM deal_offer_sales dos2
         JOIN deals d2 ON d2.id = dos2.deal_id AND d2.tenant_id = dos2.tenant_id
         WHERE dos2.tenant_id = dos.tenant_id
           AND d2.primary_contact_id = d.primary_contact_id
           AND dos2.sold_at > dos.sold_at
           AND dos2.fulfillment_status != 'cancelled'
       )
       AND NOT EXISTS (
         SELECT 1 FROM workflow_executions we
         WHERE we.tenant_id = dos.tenant_id
           AND we.workflow_id = ?
           AND we.entity_id = dos.id
       )
     ORDER BY dos.sold_at ASC
     LIMIT 30`
  )
    .bind(tenantId, minDays, wf.id)
    .all<{
      sale_id: string;
      deal_id: string;
      offer_name_snapshot: string;
      gross_revenue_cents: number;
      tracking_token: string | null;
      contact_id: string;
      owner_id: string | null;
      contact_name: string;
      contact_phone: string | null;
      contact_city: string | null;
    }>();

  let executed = 0;
  let sent = 0;
  let readyManual = 0;
  const currency = tenantRow?.currency ?? 'PEN';

  for (const c of candidates) {
    const res = await triggerTenantWorkflows({
      env,
      tenantId,
      triggerEvent: 'repurchase_window',
      entityType: 'sale',
      entityId: c.sale_id,
      contactId: c.contact_id,
      contactName: c.contact_name.trim(),
      contactPhone: c.contact_phone,
      dealId: c.deal_id,
      assignedUserId: c.owner_id,
      skipIfAlreadyExecuted: true,
      onlyWorkflowId: wf.id,
      variables: {
        cliente: c.contact_name.trim() || 'Cliente',
        empresa: tenantRow?.name ?? '',
        oferta: c.offer_name_snapshot,
        total: formatMoneySimple(Number(c.gross_revenue_cents ?? 0), currency),
        ciudad: c.contact_city ?? '',
        link_seguimiento: buildPublicTrackingUrl(
          c.tracking_token,
          params.appOrigin
        ),
      },
    });
    executed += res.executed;
    sent += res.sent;
    readyManual += res.ready_manual;
  }

  return {
    candidates_found: candidates.length,
    executed,
    sent,
    ready_manual: readyManual,
  };
}

/**
 * Cron diario: recorre todos los flujos activos `repurchase_window` de empresas activas.
 */
export async function runDailyRepurchaseWorkflowsCron(env: {
  DB: D1Database;
  JWT_SECRET?: string;
  ENCRYPTION_KEY?: string;
}): Promise<{ workflows_processed: number; executions: number }> {
  const { results } = await env.DB.prepare(
    `SELECT aw.id, aw.tenant_id
     FROM automation_workflows aw
     JOIN tenants t ON t.id = aw.tenant_id AND t.status != 'suspended'
     WHERE aw.trigger_event = 'repurchase_window' AND aw.active = 1`
  ).all<{ id: string; tenant_id: string }>();

  let executions = 0;
  for (const row of results) {
    const res = await runRepurchaseWorkflow({
      env,
      tenantId: row.tenant_id,
      workflowId: row.id,
    });
    executions += res.executed;
  }

  apiLogger.info('WORKFLOWS', 'DAILY_REPURCHASE_CRON_DONE', {
    workflows_processed: results.length,
    executions,
  });

  return { workflows_processed: results.length, executions };
}
