/**
 * Motor nativo de Flujos de Trabajo Multi-Paso (estilo GHL) de Enton Suite:
 * - Ejecuta cadenas secuenciales de nodos:
 *     whatsapp_message | create_task | condition_check | wait_delay | add_note | webhook
 * - Renderiza variables dinámicas ({{cliente}}, {{oferta}}, {{variantes}}, {{total}}, {{saldo_cod}}, {{link_seguimiento}}...)
 * - Despacha WhatsApp en modo texto libre o Plantilla Oficial de Meta (listo para Meta Tech Provider)
 * - Guarda traza paso a paso (`steps_trace_json`) en `workflow_executions` y soporta recompra deduplicada
 */

import { decryptSecret, resolveSecretKeyMaterial } from './crypto';
import { createId } from './ids';
import { apiLogger } from './logger';
import { dispatchTenantNotification } from './notifications-engine';
import { sendMetaWhatsAppMessage } from './whatsapp-meta';

export type WorkflowTriggerEvent =
  | 'deal_won'
  | 'fulfillment_shipped'
  | 'fulfillment_delivered'
  | 'fulfillment_returned'
  | 'lead_created'
  | 'repurchase_window';

export type WorkflowActionType = 'whatsapp_message' | 'create_task' | 'webhook';

export type WorkflowStepType =
  | 'whatsapp_message'
  | 'create_task'
  | 'wait_delay'
  | 'condition_check'
  | 'add_note'
  | 'notify_team'
  | 'webhook';

export type WorkflowConditionRule =
  | 'has_cod_balance'
  | 'is_fully_paid'
  | 'has_phone'
  | 'min_amount_cents'
  | 'city_contains';

export interface WorkflowStepNode {
  id: string;
  type: WorkflowStepType;
  label: string;
  // WhatsApp
  whatsapp_mode?: 'text' | 'meta_template';
  message_template?: string;
  meta_template_name?: string | null;
  meta_template_language?: string;
  meta_template_params?: string[];
  auto_send_whatsapp?: boolean;
  // Tarea / Nota
  task_title_template?: string;
  task_due_hours?: number;
  note_template?: string;
  // Espera
  wait_value?: number;
  wait_unit?: 'minutes' | 'hours' | 'days';
  // Condición
  condition_rule?: WorkflowConditionRule;
  condition_value?: string;
  // Webhook
  webhook_url?: string | null;
}

export interface WorkflowStepTraceEntry {
  step_id: string;
  step_type: WorkflowStepType;
  label: string;
  status:
    | 'sent'
    | 'ready_manual'
    | 'task_created'
    | 'note_added'
    | 'waited'
    | 'condition_passed'
    | 'condition_stopped'
    | 'failed'
    | 'skipped';
  detail: string;
}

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
  // Campos personalizados del negocio (cf_contact_<key> / cf_deal_<key>)
  custom?: Record<string, string>;
  // Datos numéricos opcionales para evaluar condiciones en vivo
  gross_amount_cents?: number;
  balance_cod_cents?: number;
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
  steps_json?: string | null;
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
    return dict[k] !== undefined ? dict[k] : (vars.custom?.[k] ?? '');
  });
}

/**
 * Hidrata los pasos del flujo desde `steps_json` o construye el paso equivalente
 * desde los campos legacy para retrocompatibilidad 100%.
 */
export function resolveWorkflowSteps(wf: WorkflowRow): WorkflowStepNode[] {
  if (wf.steps_json) {
    try {
      const parsed = JSON.parse(wf.steps_json) as WorkflowStepNode[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    } catch {
      // fallback a campos legacy
    }
  }

  let metaParams: string[] = [];
  try {
    metaParams = JSON.parse(wf.meta_template_params_json || '[]');
  } catch {
    metaParams = [];
  }

  if (wf.action_type === 'create_task') {
    return [
      {
        id: 'step_legacy_1',
        type: 'create_task',
        label: 'Crear tarea al asesor',
        task_title_template: wf.task_title_template || wf.name,
        message_template: wf.message_template || '',
        task_due_hours: Number(wf.task_due_hours || 24),
      },
    ];
  }
  if (wf.action_type === 'webhook') {
    return [
      {
        id: 'step_legacy_1',
        type: 'webhook',
        label: 'Enviar Webhook saliente',
        webhook_url: wf.webhook_url,
        message_template: wf.message_template || '',
      },
    ];
  }
  return [
    {
      id: 'step_legacy_1',
      type: 'whatsapp_message',
      label:
        wf.whatsapp_mode === 'meta_template'
          ? 'Enviar Plantilla Meta'
          : 'Enviar mensaje WhatsApp',
      whatsapp_mode: wf.whatsapp_mode,
      message_template: wf.message_template || '',
      meta_template_name: wf.meta_template_name,
      meta_template_language: wf.meta_template_language || 'es',
      meta_template_params: metaParams,
      auto_send_whatsapp: Number(wf.auto_send_whatsapp ?? 1) === 1,
    },
  ];
}

function parseCentsFromText(str?: string): number {
  if (!str) return 0;
  const cleaned = str.replace(/[^0-9.,]/g, '').replace(/,/g, '');
  const num = Number(cleaned);
  return Number.isFinite(num) ? Math.round(num * 100) : 0;
}

function evaluateConditionStep(
  step: WorkflowStepNode,
  vars: WorkflowVariables,
  contactPhone?: string | null
): { passed: boolean; reason: string } {
  const rule = step.condition_rule ?? 'has_cod_balance';
  const codCents =
    vars.balance_cod_cents !== undefined
      ? vars.balance_cod_cents
      : parseCentsFromText(vars.saldo_cod);
  const grossCents =
    vars.gross_amount_cents !== undefined
      ? vars.gross_amount_cents
      : parseCentsFromText(vars.total);

  if (rule === 'has_cod_balance') {
    const passed = codCents > 0;
    return {
      passed,
      reason: passed
        ? `Cumple: saldo COD pendiente (${vars.saldo_cod || (codCents / 100).toFixed(2)})`
        : 'Detenido: pedido ya pagado (saldo COD = 0)',
    };
  }
  if (rule === 'is_fully_paid') {
    const passed = codCents === 0;
    return {
      passed,
      reason: passed
        ? 'Cumple: pedido pagado al 100%'
        : `Detenido: aún tiene saldo COD pendiente (${vars.saldo_cod})`,
    };
  }
  if (rule === 'has_phone') {
    const passed = Boolean(contactPhone && contactPhone.replace(/\D/g, '').length >= 7);
    return {
      passed,
      reason: passed
        ? 'Cumple: contacto tiene teléfono válido'
        : 'Detenido: contacto sin número de teléfono',
    };
  }
  if (rule === 'min_amount_cents') {
    const thresholdVal = Number(step.condition_value || 0);
    const thresholdCents = Math.round(thresholdVal * 100);
    const passed = grossCents >= thresholdCents;
    return {
      passed,
      reason: passed
        ? `Cumple: monto (${(grossCents / 100).toFixed(2)}) ≥ ${thresholdVal.toFixed(2)}`
        : `Detenido: monto (${(grossCents / 100).toFixed(2)}) < ${thresholdVal.toFixed(2)}`,
    };
  }
  if (rule === 'city_contains') {
    const needle = (step.condition_value || '').trim().toLowerCase();
    const hay = (vars.ciudad || '').trim().toLowerCase();
    const passed = Boolean(needle) && hay.includes(needle);
    return {
      passed,
      reason: passed
        ? `Cumple: ciudad "${vars.ciudad}" contiene "${step.condition_value}"`
        : `Detenido: ciudad "${vars.ciudad || 'sin ciudad'}" no contiene "${step.condition_value}"`,
    };
  }

  return { passed: true, reason: 'Condición cumplida' };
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
    (row.provider !== 'WHATSAPP_CLOUD' && row.provider !== 'META_CLOUD') ||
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
  skipped: number;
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
    return {
      executed: 0,
      sent: 0,
      ready_manual: 0,
      tasks_created: 0,
      failed: 0,
      skipped: 0,
    };
  }

  const keyMaterial = resolveSecretKeyMaterial(env);
  let cachedWa: { phoneNumberId: string; accessToken: string } | null | undefined;
  const getWa = async () => {
    if (cachedWa === undefined) {
      cachedWa = await loadLiveWhatsAppChannel(env.DB, tenantId, keyMaterial);
    }
    return cachedWa;
  };

  let vars: WorkflowVariables = params.variables;
  if (params.variables.custom === undefined) {
    const custom: Record<string, string> = {};
    const normalizeKey = (raw: string) =>
      raw
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '_');

    const loadEntityCustom = async (
      table: 'contacts' | 'deals',
      id: string | null | undefined,
      prefix: 'cf_contact_' | 'cf_deal_'
    ) => {
      if (!id) return;
      try {
        const row = await env.DB.prepare(
          `SELECT custom_fields_json FROM ${table} WHERE id = ? AND tenant_id = ?`
        )
          .bind(id, tenantId)
          .first<{ custom_fields_json: string | null }>();
        if (!row?.custom_fields_json) return;
        const parsed = JSON.parse(row.custom_fields_json) as Record<
          string,
          unknown
        >;
        if (!parsed || typeof parsed !== 'object') return;
        for (const [k, v] of Object.entries(parsed)) {
          if (v === null || v === undefined) continue;
          const str = typeof v === 'string' ? v : String(v);
          custom[`${prefix}${normalizeKey(k)}`] = str;
        }
      } catch {
        // Ignorar errores de parseo o tabla sin datos
      }
    };

    await loadEntityCustom('contacts', params.contactId, 'cf_contact_');
    await loadEntityCustom('deals', params.dealId, 'cf_deal_');
    vars = { ...params.variables, custom };
  }

  let executed = 0;
  let sent = 0;
  let readyManual = 0;
  let tasksCreated = 0;
  let failed = 0;
  let skipped = 0;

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

    const steps = resolveWorkflowSteps(wf);
    const trace: WorkflowStepTraceEntry[] = [];
    let primaryStatus:
      | 'sent'
      | 'ready_manual'
      | 'task_created'
      | 'failed'
      | 'skipped' = 'skipped';
    let primaryChannel = 'whatsapp';
    let primaryMessage = '';
    let primaryExtMsgId: string | null = null;
    let lastError: string | null = null;
    let accumulatedWaitHours = 0;
    let stoppedByCondition = false;

    for (const step of steps) {
      if (step.type === 'condition_check') {
        const evalRes = evaluateConditionStep(
          step,
          params.variables,
          params.contactPhone
        );
        trace.push({
          step_id: step.id,
          step_type: step.type,
          label: step.label || 'Condición',
          status: evalRes.passed ? 'condition_passed' : 'condition_stopped',
          detail: evalRes.reason,
        });
        if (!evalRes.passed) {
          stoppedByCondition = true;
          if (!primaryMessage) primaryMessage = evalRes.reason;
          break;
        }
        continue;
      }

      if (step.type === 'wait_delay') {
        const val = Math.max(1, Number(step.wait_value ?? 1));
        const unit = step.wait_unit ?? 'hours';
        const hours =
          unit === 'days' ? val * 24 : unit === 'minutes' ? val / 60 : val;
        accumulatedWaitHours += hours;
        const unitLabel =
          unit === 'days'
            ? val === 1
              ? 'día'
              : 'días'
            : unit === 'minutes'
              ? 'min'
              : val === 1
                ? 'hora'
                : 'horas';
        trace.push({
          step_id: step.id,
          step_type: step.type,
          label: step.label || 'Esperar tiempo',
          status: 'waited',
          detail: `Espera configurada: ${val} ${unitLabel}`,
        });
        continue;
      }

      if (step.type === 'whatsapp_message') {
        const isTemplate =
          step.whatsapp_mode === 'meta_template' &&
          Boolean(step.meta_template_name);
        primaryChannel = isTemplate ? 'meta_template' : 'whatsapp';

        let rendered = renderWorkflowTemplate(
          step.message_template || '',
          vars
        );
        let templateParams: string[] = [];
        if (isTemplate) {
          templateParams = (step.meta_template_params ?? []).map((p) =>
            renderWorkflowTemplate(String(p), vars)
          );
          if (!rendered) {
            rendered =
              `[Plantilla Meta: ${step.meta_template_name}] ${templateParams.join(' · ')}`.trim();
          }
        }
        if (!primaryMessage) primaryMessage = rendered;

        const shouldAutoSend = step.auto_send_whatsapp ?? true;
        if (shouldAutoSend && params.contactPhone?.trim()) {
          const wa = await getWa();
          if (wa) {
            const metaRes = await sendMetaWhatsAppMessage({
              phoneNumberId: wa.phoneNumberId,
              accessToken: wa.accessToken,
              recipientPhone: params.contactPhone,
              body: isTemplate ? undefined : rendered,
              template: isTemplate
                ? {
                    name: step.meta_template_name!,
                    language: step.meta_template_language || 'es',
                    params: templateParams,
                  }
                : undefined,
            });
            if (metaRes.ok) {
              primaryStatus = 'sent';
              primaryExtMsgId = metaRes.externalMessageId;
              trace.push({
                step_id: step.id,
                step_type: step.type,
                label: step.label || 'Enviar WhatsApp',
                status: 'sent',
                detail: rendered.slice(0, 140),
              });
            } else {
              if (primaryStatus === 'skipped') primaryStatus = 'ready_manual';
              lastError = metaRes.errorMessage;
              trace.push({
                step_id: step.id,
                step_type: step.type,
                label: step.label || 'Enviar WhatsApp',
                status: 'ready_manual',
                detail: metaRes.errorMessage || 'Listo para envío manual (wa.me)',
              });
            }
            continue;
          }
        }

        if (primaryStatus === 'skipped' || primaryStatus === 'task_created') {
          primaryStatus = 'ready_manual';
        }
        trace.push({
          step_id: step.id,
          step_type: step.type,
          label: step.label || 'Enviar WhatsApp',
          status: 'ready_manual',
          detail: rendered.slice(0, 140),
        });
        continue;
      }

      if (step.type === 'create_task') {
        const title =
          renderWorkflowTemplate(
            step.task_title_template || step.label || wf.name,
            vars
          ).trim() || wf.name;
        const body =
          renderWorkflowTemplate(
            step.message_template || title,
            vars
          ).trim() || title;
        const totalHours =
          Math.max(1, Number(step.task_due_hours || 24)) + accumulatedWaitHours;
        const dueIso = new Date(Date.now() + totalHours * 3600 * 1000)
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

        if (!primaryMessage) primaryMessage = title;
        if (primaryStatus === 'skipped') {
          primaryStatus = 'task_created';
          primaryChannel = 'task';
        }
        trace.push({
          step_id: step.id,
          step_type: step.type,
          label: step.label || 'Crear tarea',
          status: 'task_created',
          detail: title,
        });
        continue;
      }

      if (step.type === 'add_note') {
        const noteText =
          renderWorkflowTemplate(
            step.note_template || step.message_template || wf.name,
            vars
          ).trim() || wf.name;

        await env.DB.prepare(
          `INSERT INTO activities (
             id, tenant_id, type, title, body, completed_at,
             contact_id, deal_id
           ) VALUES (?, ?, 'note', ?, ?, datetime('now'), ?, ?)`
        )
          .bind(
            createId('act'),
            tenantId,
            `Nota automática · ${wf.name}`,
            noteText,
            params.contactId ?? null,
            params.dealId ?? null
          )
          .run();

        if (!primaryMessage) primaryMessage = noteText;
        if (primaryStatus === 'skipped') {
          primaryStatus = 'task_created';
          primaryChannel = 'task';
        }
        trace.push({
          step_id: step.id,
          step_type: step.type,
          label: step.label || 'Agregar nota',
          status: 'note_added',
          detail: noteText.slice(0, 140),
        });
        continue;
      }

      if (step.type === 'notify_team') {
        const notifBody =
          renderWorkflowTemplate(
            step.note_template ||
              step.message_template ||
              `${wf.name}: {{cliente}} · {{oferta}} ({{total}})`,
            vars
          ).trim() || wf.name;

        await dispatchTenantNotification({
          env,
          tenantId,
          category: 'automation',
          priority: 'high',
          title: `⚡ Flujo: ${wf.name}`,
          body: notifBody,
          actionUrl: params.dealId
            ? `/deals/${params.dealId}`
            : params.contactId
              ? `/contacts/${params.contactId}`
              : '/inbox',
          entityType: 'workflow',
          entityId: wf.id,
          assignedToUserId: params.assignedUserId ?? null,
        }).catch(() => undefined);

        if (!primaryMessage) primaryMessage = notifBody;
        if (primaryStatus === 'skipped') {
          primaryStatus = 'sent';
          primaryChannel = 'notification';
        }
        trace.push({
          step_id: step.id,
          step_type: step.type,
          label: step.label || 'Notificar al equipo',
          status: 'sent',
          detail: notifBody.slice(0, 140),
        });
        continue;
      }

      if (step.type === 'webhook') {
        const url = step.webhook_url?.trim();
        if (!url) {
          trace.push({
            step_id: step.id,
            step_type: step.type,
            label: step.label || 'Webhook',
            status: 'skipped',
            detail: 'Sin URL configurada',
          });
          continue;
        }
        try {
          const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              event: triggerEvent,
              workflow_id: wf.id,
              workflow_name: wf.name,
              step_id: step.id,
              tenant_id: tenantId,
              entity_type: params.entityType,
              entity_id: params.entityId,
              contact_name: params.contactName ?? null,
              contact_phone: params.contactPhone ?? null,
              variables: params.variables,
            }),
          });
          if (resp.ok) {
            if (primaryStatus === 'skipped') {
              primaryStatus = 'sent';
              primaryChannel = 'webhook';
            }
            trace.push({
              step_id: step.id,
              step_type: step.type,
              label: step.label || 'Webhook',
              status: 'sent',
              detail: `HTTP ${resp.status}`,
            });
          } else {
            lastError = `Webhook HTTP ${resp.status}`;
            if (primaryStatus === 'skipped') primaryStatus = 'failed';
            trace.push({
              step_id: step.id,
              step_type: step.type,
              label: step.label || 'Webhook',
              status: 'failed',
              detail: lastError,
            });
          }
        } catch {
          lastError = 'Error de red enviando webhook saliente.';
          if (primaryStatus === 'skipped') primaryStatus = 'failed';
          trace.push({
            step_id: step.id,
            step_type: step.type,
            label: step.label || 'Webhook',
            status: 'failed',
            detail: lastError,
          });
        }
      }
    }

    if (stoppedByCondition && primaryStatus === 'skipped') {
      skipped++;
    } else if (primaryStatus === 'sent') {
      sent++;
    } else if (primaryStatus === 'ready_manual') {
      readyManual++;
    } else if (primaryStatus === 'task_created') {
      tasksCreated++;
    } else if (primaryStatus === 'failed') {
      failed++;
    } else {
      skipped++;
    }

    const execId = createId('wex');
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO workflow_executions (
           id, tenant_id, workflow_id, workflow_name_snapshot, trigger_event,
           entity_type, entity_id, contact_id, contact_name, contact_phone,
           rendered_message, delivery_channel, status, external_message_id,
           error_message, steps_trace_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
        primaryMessage,
        primaryChannel,
        primaryStatus,
        primaryExtMsgId,
        lastError,
        JSON.stringify(trace)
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
    skipped,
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
            COALESCE(ct.phone, ct.whatsapp_bsuid) AS contact_phone, ct.city AS contact_city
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
    const grossCents = Number(c.gross_revenue_cents ?? 0);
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
        total: formatMoneySimple(grossCents, currency),
        gross_amount_cents: grossCents,
        balance_cod_cents: 0,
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
