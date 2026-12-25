import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clock,
  GitBranch,
  History,
  MessageCircle,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Webhook,
  Zap,
} from 'lucide-react';
import { EmptyState } from '../../components/ui/EmptyState';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { buildWhatsAppHref, formatDateTime } from '../../lib/formatters';
import {
  AutomationWorkflow,
  WorkflowActionType,
  WorkflowTriggerEvent,
} from '../../types/api';

const TRIGGER_META: Record<
  WorkflowTriggerEvent,
  { label: string; description: string; badge: 'emerald' | 'sky' | 'amber' | 'rose' | 'indigo' }
> = {
  deal_won: {
    label: 'Al cerrar Venta Ganada',
    description: 'Se dispara al confirmar un pedido en el Embudo o Bandeja',
    badge: 'emerald',
  },
  fulfillment_shipped: {
    label: 'Al despachar (En camino)',
    description: 'Cuando el pedido cambia a En camino en Entregas',
    badge: 'sky',
  },
  fulfillment_delivered: {
    label: 'Al confirmar Entregado',
    description: 'Ideal para agradecimiento, encuesta o fidelización',
    badge: 'emerald',
  },
  fulfillment_returned: {
    label: 'Al marcar Devuelto (COD)',
    description: 'Recuperación de rechazo contraentrega o tarea al asesor',
    badge: 'rose',
  },
  repurchase_window: {
    label: 'Ventana de Recompra (X días)',
    description: 'Reactiva clientes entregados hace N días sin nueva compra',
    badge: 'indigo',
  },
  lead_created: {
    label: 'Al entrar Nuevo Lead',
    description: 'Bienvenida automática o tarea de primer contacto',
    badge: 'amber',
  },
};

const AVAILABLE_VARS = [
  { key: '{{nombre}}', label: 'Primer nombre' },
  { key: '{{cliente}}', label: 'Nombre completo' },
  { key: '{{empresa}}', label: 'Tu empresa' },
  { key: '{{oferta}}', label: 'Oferta vendida' },
  { key: '{{variantes}}', label: 'Variantes SKU' },
  { key: '{{total}}', label: 'Total pedido' },
  { key: '{{saldo_cod}}', label: 'Saldo COD' },
  { key: '{{estado}}', label: 'Estado entrega' },
  { key: '{{link_seguimiento}}', label: 'Link seguimiento' },
  { key: '{{ciudad}}', label: 'Ciudad' },
];

const WORKFLOW_RECIPES: Array<{
  name: string;
  description: string;
  trigger_event: WorkflowTriggerEvent;
  delay_days: number;
  action_type: WorkflowActionType;
  message_template: string;
  task_title_template?: string;
}> = [
  {
    name: 'Confirmación de pedido + Link seguimiento',
    description: 'Envía resumen de variantes, monto COD y enlace de seguimiento en vivo al ganar.',
    trigger_event: 'deal_won',
    delay_days: 0,
    action_type: 'whatsapp_message',
    message_template:
      '¡Hola {{nombre}}! Confirmamos tu pedido en {{empresa}}:\n• {{oferta}}\n• Detalle: {{variantes}}\n• Total: {{total}} (Saldo COD: {{saldo_cod}})\n\nSigue el estado de tu envío aquí: {{link_seguimiento}}',
  },
  {
    name: 'Aviso «Tu pedido va en camino» (COD)',
    description: 'Reduce rechazos recordando al cliente tener listo el saldo antes que llegue el courier.',
    trigger_event: 'fulfillment_shipped',
    delay_days: 0,
    action_type: 'whatsapp_message',
    message_template:
      '¡Hola {{nombre}}! Tu pedido ({{oferta}}) ya está EN CAMINO 🚚.\nRecuerda tener listo tu saldo de {{saldo_cod}} y el teléfono atento al courier.\nVer seguimiento: {{link_seguimiento}}',
  },
  {
    name: 'Post-entrega y fidelización',
    description: 'Agradece la recepción e invita a compartir opinión.',
    trigger_event: 'fulfillment_delivered',
    delay_days: 0,
    action_type: 'whatsapp_message',
    message_template:
      '¡Gracias por tu compra, {{nombre}}! Confirmamos que ya recibiste {{oferta}} de {{empresa}}. ¿Qué te pareció? Cualquier consulta estamos aquí para ayudarte.',
  },
  {
    name: 'Tarea: Recuperar devolución COD',
    description: 'Crea tarea prioritaria al asesor para re-coordinar envíos rechazados.',
    trigger_event: 'fulfillment_returned',
    delay_days: 0,
    action_type: 'create_task',
    task_title_template: 'Recuperar pedido devuelto de {{cliente}} ({{oferta}})',
    message_template:
      'Contactar a {{cliente}} para reprogramar entrega de {{oferta}} ({{variantes}}).',
  },
  {
    name: 'Reactivación de recompra (30 días)',
    description: 'Contacta clientes entregados hace 30+ días sin nueva compra (CPA S/ 0).',
    trigger_event: 'repurchase_window',
    delay_days: 30,
    action_type: 'whatsapp_message',
    message_template:
      '¡Hola {{nombre}}! Hace un mes recibiste tu pedido en {{empresa}} 😊. Tenemos novedades y un beneficio exclusivo para clientes frecuentes. ¿Te paso las opciones?',
  },
];

function previewRender(template: string): string {
  const sample: Record<string, string> = {
    nombre: 'Camila',
    cliente: 'Camila Torres',
    empresa: 'Tu Tienda',
    oferta: 'Pack Libre 3 × S/ 100',
    variantes: '2× Track Pant (Negro · M), 1× Track Pant (Gris · L)',
    total: 'PEN 100.00',
    saldo_cod: 'PEN 100.00',
    estado: 'En camino',
    ciudad: 'Lima',
    link_seguimiento: 'https://entonsuite.monniagency.com/track/trk_demo8f12',
  };
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, k) => {
    return sample[String(k).toLowerCase()] ?? '';
  });
}

interface WorkflowsPanelProps {
  canManage: boolean;
}

export const WorkflowsPanel: React.FC<WorkflowsPanelProps> = ({ canManage }) => {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [subTab, setSubTab] = useState<'workflows' | 'executions'>('workflows');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingWf, setEditingWf] = useState<AutomationWorkflow | null>(null);

  // Campos del formulario editor
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [triggerEvent, setTriggerEvent] =
    useState<WorkflowTriggerEvent>('deal_won');
  const [delayDays, setDelayDays] = useState('0');
  const [actionType, setActionType] =
    useState<WorkflowActionType>('whatsapp_message');
  const [whatsappMode, setWhatsappMode] = useState<'text' | 'meta_template'>(
    'text'
  );
  const [messageTemplate, setMessageTemplate] = useState('');
  const [metaTemplateName, setMetaTemplateName] = useState('');
  const [metaTemplateLang, setMetaTemplateLang] = useState('es');
  const [metaParamsText, setMetaParamsText] = useState(
    '{{nombre}}, {{oferta}}, {{link_seguimiento}}'
  );
  const [taskTitleTemplate, setTaskTitleTemplate] = useState('');
  const [taskDueHours, setTaskDueHours] = useState('24');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [autoSendWhatsapp, setAutoSendWhatsapp] = useState(true);

  const { data, isLoading } = useQuery({
    queryKey: ['workflows-list'],
    queryFn: apiClient.getWorkflows,
  });

  const { data: metaTemplatesData } = useQuery({
    queryKey: ['whatsapp-meta-templates-wf'],
    queryFn: apiClient.getWhatsAppMetaTemplates,
    enabled: editorOpen && whatsappMode === 'meta_template',
    retry: false,
  });

  const workflows = data?.workflows ?? [];
  const executions = data?.executions ?? [];
  const waConnected = Boolean(data?.whatsapp_meta_connected);
  const metaTemplates = metaTemplatesData?.templates ?? [];

  const openCreateEditor = (recipe?: (typeof WORKFLOW_RECIPES)[number]) => {
    setEditingWf(null);
    setName(recipe?.name ?? '');
    setDescription(recipe?.description ?? '');
    setTriggerEvent(recipe?.trigger_event ?? 'deal_won');
    setDelayDays(String(recipe?.delay_days ?? 0));
    setActionType(recipe?.action_type ?? 'whatsapp_message');
    setWhatsappMode('text');
    setMessageTemplate(
      recipe?.message_template ??
        '¡Hola {{nombre}}! Te escribimos de {{empresa}} por tu pedido {{oferta}}.\nSigue tu envío aquí: {{link_seguimiento}}'
    );
    setMetaTemplateName('');
    setMetaTemplateLang('es');
    setMetaParamsText('{{nombre}}, {{oferta}}, {{link_seguimiento}}');
    setTaskTitleTemplate(
      recipe?.task_title_template ??
        'Seguimiento a {{cliente}} por {{oferta}}'
    );
    setTaskDueHours('24');
    setWebhookUrl('');
    setAutoSendWhatsapp(true);
    setEditorOpen(true);
  };

  const openEditEditor = (wf: AutomationWorkflow) => {
    setEditingWf(wf);
    setName(wf.name);
    setDescription(wf.description);
    setTriggerEvent(wf.trigger_event);
    setDelayDays(String(wf.delay_days));
    setActionType(wf.action_type);
    setWhatsappMode(wf.whatsapp_mode);
    setMessageTemplate(wf.message_template);
    setMetaTemplateName(wf.meta_template_name ?? '');
    setMetaTemplateLang(wf.meta_template_language || 'es');
    setMetaParamsText(wf.meta_template_params.join(', '));
    setTaskTitleTemplate(wf.task_title_template);
    setTaskDueHours(String(wf.task_due_hours));
    setWebhookUrl(wf.webhook_url ?? '');
    setAutoSendWhatsapp(wf.auto_send_whatsapp);
    setEditorOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: name.trim(),
        description: description.trim(),
        trigger_event: triggerEvent,
        delay_days:
          triggerEvent === 'repurchase_window'
            ? Math.max(1, Number(delayDays) || 30)
            : 0,
        action_type: actionType,
        whatsapp_mode: whatsappMode,
        message_template: messageTemplate,
        meta_template_name:
          whatsappMode === 'meta_template'
            ? metaTemplateName.trim() || null
            : null,
        meta_template_language: metaTemplateLang.trim() || 'es',
        meta_template_params:
          whatsappMode === 'meta_template'
            ? metaParamsText
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            : [],
        task_title_template: taskTitleTemplate.trim(),
        task_due_hours: Math.max(1, Number(taskDueHours) || 24),
        webhook_url:
          actionType === 'webhook' ? webhookUrl.trim() || null : null,
        auto_send_whatsapp: autoSendWhatsapp,
      };
      if (editingWf) {
        await apiClient.patchWorkflow(editingWf.id, payload);
      } else {
        await apiClient.createWorkflow({ ...payload, active: true });
      }
    },
    onSuccess: () => {
      setEditorOpen(false);
      qc.invalidateQueries({ queryKey: ['workflows-list'] });
      toast({
        title: editingWf ? 'Flujo actualizado' : 'Flujo de trabajo activado',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo guardar el flujo',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      apiClient.patchWorkflow(id, { active }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workflows-list'] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteWorkflow(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workflows-list'] });
      toast({ title: 'Flujo eliminado' });
    },
  });

  const testMutation = useMutation({
    mutationFn: (id: string) => apiClient.testWorkflow(id),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['workflows-list'] });
      toast({
        title: 'Prueba ejecutada y registrada en Bitácora',
        description: res.rendered_preview.slice(0, 120),
        variant: 'success',
      });
      setSubTab('executions');
    },
    onError: (err: Error) => {
      toast({
        title: 'Error probando flujo',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const runRepurchaseMutation = useMutation({
    mutationFn: (id: string) => apiClient.runRepurchaseWorkflow(id),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['workflows-list'] });
      toast({
        title:
          res.executed > 0
            ? `${res.executed} mensaje(s) de recompra generados`
            : 'No había clientes pendientes en ventana de recompra',
        description: `Candidatos: ${res.candidates_found} · Enviados Meta: ${res.sent} · Listos manual: ${res.ready_manual}`,
        variant: res.executed > 0 ? 'success' : 'info',
      });
      if (res.executed > 0) setSubTab('executions');
    },
  });

  const renderedLivePreview = useMemo(
    () => previewRender(messageTemplate),
    [messageTemplate]
  );

  return (
    <div className="space-y-5">
      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-base font-semibold text-slate-100 flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-indigo-400" />
              Flujos de Trabajo (Workflows y Mensajes Automáticos)
            </h2>
            <StatusBadge
              label={
                waConnected
                  ? 'WhatsApp Meta Cloud conectado'
                  : 'WhatsApp modo manual 1 clic (wa.me)'
              }
              variant={waConnected ? 'emerald' : 'amber'}
            />
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Personaliza los mensajes automáticos por evento, inserta el{' '}
            <code className="text-sky-300">{'{{link_seguimiento}}'}</code> de cada pedido y prepara tus{' '}
            <strong className="text-slate-200">Plantillas Oficiales de Meta</strong> para Meta Tech Provider.
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={() => openCreateEditor()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white shrink-0"
          >
            <Plus className="h-4 w-4" />
            Nuevo flujo
          </button>
        )}
      </div>

      {/* Pestañas Mis Flujos / Bitácora */}
      <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-900 border border-slate-800">
        <button
          type="button"
          onClick={() => setSubTab('workflows')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold ${
            subTab === 'workflows'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-400 hover:text-slate-100'
          }`}
        >
          <Zap className="h-3.5 w-3.5" />
          Mis Flujos ({workflows.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('executions')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold ${
            subTab === 'executions'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-400 hover:text-slate-100'
          }`}
        >
          <History className="h-3.5 w-3.5" />
          Bitácora de Ejecuciones ({executions.length})
        </button>
      </div>

      {subTab === 'workflows' ? (
        <div className="space-y-5">
          {/* Recetas rápidas 1 clic */}
          {canManage && (
            <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 space-y-3">
              <p className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
                Plantillas listas para activar (edita el mensaje a tu estilo en 1 clic)
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {WORKFLOW_RECIPES.map((rec) => {
                  const meta = TRIGGER_META[rec.trigger_event];
                  return (
                    <button
                      key={rec.name}
                      type="button"
                      onClick={() => openCreateEditor(rec)}
                      className="text-left p-3 rounded-xl bg-slate-950/80 hover:bg-indigo-600/10 border border-slate-800 hover:border-indigo-500/40 transition-colors space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <StatusBadge label={meta.label} variant={meta.badge} />
                        <Plus className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                      </div>
                      <p className="text-xs font-semibold text-slate-100">
                        {rec.name}
                      </p>
                      <p className="text-[11px] text-slate-400 line-clamp-2">
                        {rec.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Lista de flujos activos/pausados */}
          {isLoading ? (
            <p className="text-xs text-slate-400 py-8 text-center">
              Cargando flujos de trabajo...
            </p>
          ) : workflows.length === 0 ? (
            <EmptyState
              icon={<GitBranch className="h-6 w-6" />}
              title="Aún no tienes flujos configurados"
              description="Elige cualquiera de las plantillas de arriba (ej. Confirmación con Link de Seguimiento o Aviso En Camino COD) para activarla en segundos."
            />
          ) : (
            <div className="space-y-3">
              {workflows.map((wf) => {
                const tMeta = TRIGGER_META[wf.trigger_event];
                return (
                  <article
                    key={wf.id}
                    className="rounded-2xl border border-slate-800 bg-slate-900/85 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <StatusBadge
                          label={wf.active ? 'Activo' : 'Pausado'}
                          variant={wf.active ? 'emerald' : 'slate'}
                        />
                        <StatusBadge
                          label={
                            wf.trigger_event === 'repurchase_window'
                              ? `Recompra (${wf.delay_days}d)`
                              : tMeta.label
                          }
                          variant={tMeta.badge}
                        />
                        <StatusBadge
                          label={
                            wf.action_type === 'create_task'
                              ? 'Crea Tarea CRM'
                              : wf.action_type === 'webhook'
                                ? 'Webhook'
                                : wf.whatsapp_mode === 'meta_template'
                                  ? `Plantilla Meta: ${wf.meta_template_name || '—'}`
                                  : 'WhatsApp Texto'
                          }
                          variant="indigo"
                        />
                      </div>

                      <h3 className="text-sm font-semibold text-slate-100">
                        {wf.name}
                      </h3>

                      {wf.message_template && (
                        <p className="text-xs text-slate-400 bg-slate-950/75 border border-slate-800/80 rounded-xl px-3 py-2 whitespace-pre-line line-clamp-3">
                          {wf.message_template}
                        </p>
                      )}

                      <p className="text-[11px] text-slate-500 flex items-center gap-3 flex-wrap">
                        <span>
                          Ejecuciones: <strong className="text-slate-300">{wf.executions_count}</strong>
                        </span>
                        {wf.last_executed_at && (
                          <span>
                            Última vez: {formatDateTime(wf.last_executed_at)}
                          </span>
                        )}
                      </p>
                    </div>

                    {canManage && (
                      <div className="flex items-center gap-2 flex-wrap shrink-0">
                        {wf.trigger_event === 'repurchase_window' && (
                          <button
                            type="button"
                            disabled={runRepurchaseMutation.isPending}
                            onClick={() => runRepurchaseMutation.mutate(wf.id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-xs font-semibold text-emerald-300"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Ejecutar hoy
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={testMutation.isPending}
                          onClick={() => testMutation.mutate(wf.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200"
                        >
                          <Play className="h-3 w-3 text-sky-400" />
                          Probar
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            toggleMutation.mutate({
                              id: wf.id,
                              active: !wf.active,
                            })
                          }
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                            wf.active
                              ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                              : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                          }`}
                        >
                          {wf.active ? 'Pausar' : 'Activar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditEditor(wf)}
                          aria-label={`Editar ${wf.name}`}
                          className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`¿Eliminar flujo "${wf.name}"?`)) {
                              deleteMutation.mutate(wf.id);
                            }
                          }}
                          aria-label={`Eliminar ${wf.name}`}
                          className="p-2 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* ==================== BITÁCORA DE EJECUCIONES ==================== */
        <div className="space-y-3">
          {executions.length === 0 ? (
            <EmptyState
              icon={<History className="h-6 w-6" />}
              title="Sin ejecuciones todavía"
              description="Cuando se cierre una venta, cambie un estado en Entregas o pruebes un flujo, verás aquí el mensaje generado y su estado."
            />
          ) : (
            executions.map((ex) => {
              const waHref = buildWhatsAppHref(
                ex.contact_phone,
                ex.rendered_message
              );
              return (
                <article
                  key={ex.id}
                  className="rounded-2xl border border-slate-800 bg-slate-900/85 p-4 flex flex-col md:flex-row md:items-center justify-between gap-3"
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <StatusBadge
                        label={
                          ex.status === 'sent'
                            ? 'Enviado automáticamente'
                            : ex.status === 'task_created'
                              ? 'Tarea creada'
                              : ex.status === 'ready_manual'
                                ? 'Listo para enviar (1 clic)'
                                : ex.status === 'failed'
                                  ? 'Error'
                                  : 'Omitido'
                        }
                        variant={
                          ex.status === 'sent'
                            ? 'emerald'
                            : ex.status === 'task_created'
                              ? 'indigo'
                              : ex.status === 'ready_manual'
                                ? 'amber'
                                : 'rose'
                        }
                      />
                      <span className="text-xs font-semibold text-slate-100">
                        {ex.workflow_name}
                      </span>
                      {ex.contact_name && (
                        <span className="text-xs text-slate-400">
                          · Para: <strong className="text-slate-200">{ex.contact_name}</strong>
                        </span>
                      )}
                      <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {formatDateTime(ex.created_at)}
                      </span>
                    </div>

                    <p className="text-xs text-slate-300 bg-slate-950/80 border border-slate-800 rounded-xl px-3 py-2 whitespace-pre-line">
                      {ex.rendered_message}
                    </p>

                    {ex.error_message && (
                      <p className="text-[11px] text-amber-300">
                        Nota Meta/Webhook: {ex.error_message}
                      </p>
                    )}
                  </div>

                  {waHref && ex.delivery_channel !== 'task' && (
                    <a
                      href={waHref}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white shrink-0 self-start md:self-center"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      Enviar por WhatsApp
                    </a>
                  )}
                </article>
              );
            })
          )}
        </div>
      )}

      {/* ==================== MODAL EDITOR DE FLUJO ==================== */}
      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingWf ? `Editar flujo · ${editingWf.name}` : 'Crear Flujo de Trabajo'}
        subtitle="Controla cuándo se dispara, el mensaje personalizado con variables y el formato WhatsApp o Plantilla Meta."
        size="xl"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            saveMutation.mutate();
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Nombre del flujo *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej. Confirmación pedido + Link seguimiento"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Disparador (¿Cuándo se ejecuta?)
              </label>
              <select
                value={triggerEvent}
                onChange={(e) =>
                  setTriggerEvent(e.target.value as WorkflowTriggerEvent)
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                {(Object.keys(TRIGGER_META) as WorkflowTriggerEvent[]).map(
                  (key) => (
                    <option key={key} value={key}>
                      {TRIGGER_META[key].label}
                    </option>
                  )
                )}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Acción a ejecutar
              </label>
              <select
                value={actionType}
                onChange={(e) =>
                  setActionType(e.target.value as WorkflowActionType)
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                <option value="whatsapp_message">
                  Mensaje WhatsApp (Texto o Plantilla Meta)
                </option>
                <option value="create_task">
                  Crear Tarea automática en el CRM
                </option>
                <option value="webhook">
                  Enviar Webhook saliente (n8n / Make)
                </option>
              </select>
            </div>

            {triggerEvent === 'repurchase_window' && (
              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Días después de la entrega para reactivar
                </label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={delayDays}
                  onChange={(e) => setDelayDays(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
                />
              </div>
            )}

            {actionType === 'create_task' && (
              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Vencimiento de tarea (horas)
                </label>
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={taskDueHours}
                  onChange={(e) => setTaskDueHours(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
                />
              </div>
            )}
          </div>

          {/* Modo WhatsApp: Texto libre vs Plantilla Oficial Meta */}
          {actionType === 'whatsapp_message' && (
            <div className="p-3.5 rounded-xl bg-slate-900/75 border border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-200">
                  Formato del mensaje WhatsApp
                </span>
                <div className="inline-flex rounded-lg bg-slate-950 border border-slate-800 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setWhatsappMode('text')}
                    className={`px-2.5 py-1 rounded-md font-semibold ${
                      whatsappMode === 'text'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400'
                    }`}
                  >
                    Texto libre (24h / manual)
                  </button>
                  <button
                    type="button"
                    onClick={() => setWhatsappMode('meta_template')}
                    className={`px-2.5 py-1 rounded-md font-semibold ${
                      whatsappMode === 'meta_template'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400'
                    }`}
                  >
                    Plantilla Oficial Meta
                  </button>
                </div>
              </div>

              {whatsappMode === 'meta_template' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Plantilla aprobada en Meta WABA
                    </label>
                    {metaTemplates.length > 0 ? (
                      <select
                        value={metaTemplateName}
                        onChange={(e) => {
                          const found = metaTemplates.find(
                            (t) => t.name === e.target.value
                          );
                          setMetaTemplateName(e.target.value);
                          if (found) {
                            setMetaTemplateLang(found.language);
                            if (found.body_text) {
                              setMessageTemplate(found.body_text);
                            }
                          }
                        }}
                        className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
                      >
                        <option value="">Elegir plantilla aprobada...</option>
                        {metaTemplates.map((t) => (
                          <option key={t.id} value={t.name}>
                            {t.name} ({t.language} · {t.category})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={metaTemplateName}
                        onChange={(e) => setMetaTemplateName(e.target.value)}
                        placeholder="Ej. confirmacion_pedido_v1"
                        className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
                      />
                    )}
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Idioma Meta
                    </label>
                    <input
                      type="text"
                      value={metaTemplateLang}
                      onChange={(e) => setMetaTemplateLang(e.target.value)}
                      placeholder="es o es_PE"
                      className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Parámetros ordenados para {'{{1}}, {{2}}, {{3}}'} (separados por coma)
                    </label>
                    <input
                      type="text"
                      value={metaParamsText}
                      onChange={(e) => setMetaParamsText(e.target.value)}
                      placeholder="{{nombre}}, {{oferta}}, {{link_seguimiento}}"
                      className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-indigo-300"
                    />
                  </div>
                </div>
              )}

              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoSendWhatsapp}
                  onChange={(e) => setAutoSendWhatsapp(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-950 text-indigo-500"
                />
                Enviar automáticamente vía Meta Cloud API si el canal está conectado (si no, queda listo para envío manual en 1 clic)
              </label>
            </div>
          )}

          {actionType === 'create_task' && (
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Título de la tarea automática
              </label>
              <input
                type="text"
                value={taskTitleTemplate}
                onChange={(e) => setTaskTitleTemplate(e.target.value)}
                placeholder="Ej. Recuperar pedido devuelto de {{cliente}}"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
          )}

          {actionType === 'webhook' && (
            <div>
              <label className="block text-xs text-slate-300 mb-1 flex items-center gap-1.5">
                <Webhook className="h-3.5 w-3.5 text-indigo-400" />
                URL del Webhook saliente
              </label>
              <input
                type="url"
                required
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://n8n.tudominio.com/webhook/enton-evento"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
          )}

          {/* Editor de mensaje + Variables clicables + Vista previa WhatsApp */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-300">
                Plantilla de mensaje / contenido
              </label>
              <div className="flex flex-wrap gap-1">
                {AVAILABLE_VARS.map((v) => (
                  <button
                    key={v.key}
                    type="button"
                    title={v.label}
                    onClick={() =>
                      setMessageTemplate((prev) =>
                        prev ? `${prev} ${v.key}` : v.key
                      )
                    }
                    className="px-2 py-0.5 rounded-md bg-slate-900 hover:bg-indigo-600/25 border border-slate-800 hover:border-indigo-500/40 text-[10px] font-mono text-sky-300"
                  >
                    {v.key}
                  </button>
                ))}
              </div>
              <textarea
                rows={6}
                value={messageTemplate}
                onChange={(e) => setMessageTemplate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 leading-relaxed"
              />
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                Vista previa en vivo (así lo recibirá tu cliente)
              </p>
              <div className="p-4 rounded-2xl bg-emerald-950/35 border border-emerald-500/25 min-h-[156px]">
                <div className="rounded-xl rounded-tl-sm bg-emerald-600/20 border border-emerald-500/30 p-3 text-xs text-slate-100 whitespace-pre-line leading-relaxed">
                  {renderedLivePreview || (
                    <span className="text-slate-500">
                      Escribe tu mensaje a la izquierda para previsualizarlo...
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saveMutation.isPending || !name.trim()}
              className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-xs font-semibold text-white"
            >
              {saveMutation.isPending
                ? 'Guardando...'
                : editingWf
                  ? 'Guardar cambios'
                  : 'Crear y activar flujo'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
