import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  GitBranch,
  History,
  PauseCircle,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react';
import { EmptyState } from '../../components/ui/EmptyState';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { ContactWhatsAppButton } from '../../components/common/ContactWhatsAppButton';
import { formatDateTime } from '../../lib/formatters';
import {
  AutomationWorkflow,
  WorkflowStepNode,
  WorkflowStepTraceEntry,
} from '../../types/api';
import {
  StepTypeIcon,
  WorkflowBuilderCanvas,
} from './WorkflowBuilderCanvas';
import {
  createDefaultStep,
  STEP_TYPE_META,
  TRIGGER_META,
  WORKFLOW_RECIPES,
  WorkflowBuilderDraft,
  WorkflowRecipe,
  workflowToDraft,
} from './workflowMeta';

function traceStatusStyle(status: WorkflowStepTraceEntry['status']): {
  badge: string;
  label: string;
  icon: 'ok' | 'warn' | 'stop' | 'wait';
} {
  switch (status) {
    case 'sent':
      return {
        badge: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300',
        label: 'Enviado',
        icon: 'ok',
      };
    case 'condition_passed':
      return {
        badge: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300',
        label: 'Cumplió',
        icon: 'ok',
      };
    case 'task_created':
      return {
        badge: 'bg-indigo-500/15 border-indigo-500/35 text-indigo-300',
        label: 'Tarea creada',
        icon: 'ok',
      };
    case 'note_added':
      return {
        badge: 'bg-violet-500/15 border-violet-500/35 text-violet-300',
        label: 'Nota agregada',
        icon: 'ok',
      };
    case 'waited':
      return {
        badge: 'bg-cyan-500/15 border-cyan-500/35 text-cyan-300',
        label: 'Espera',
        icon: 'wait',
      };
    case 'ready_manual':
      return {
        badge: 'bg-amber-500/15 border-amber-500/35 text-amber-300',
        label: 'Listo 1 clic',
        icon: 'warn',
      };
    case 'condition_stopped':
      return {
        badge: 'bg-rose-500/15 border-rose-500/35 text-rose-300',
        label: 'Detenido por filtro',
        icon: 'stop',
      };
    case 'failed':
      return {
        badge: 'bg-rose-500/15 border-rose-500/35 text-rose-300',
        label: 'Error',
        icon: 'stop',
      };
    default:
      return {
        badge: 'bg-slate-800 border-slate-700 text-slate-400',
        label: 'Omitido',
        icon: 'warn',
      };
  }
}

const MiniFlowChain: React.FC<{
  triggerLabel: string;
  steps: WorkflowStepNode[];
}> = ({ triggerLabel, steps }) => (
  <div className="flex items-center gap-1.5 flex-wrap pt-1">
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-semibold text-emerald-300">
      <Zap className="h-2.5 w-2.5" />
      {triggerLabel}
    </span>
    {steps.map((step, idx) => {
      const m = STEP_TYPE_META[step.type];
      return (
        <React.Fragment key={step.id || idx}>
          <ArrowRight className="h-3 w-3 text-slate-600 shrink-0" />
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[10px] font-semibold ${m.pillClass}`}
            title={step.label}
          >
            <StepTypeIcon type={step.type} className="h-2.5 w-2.5" />
            <span className="max-w-[140px] truncate">
              {step.label || m.shortLabel}
            </span>
          </span>
        </React.Fragment>
      );
    })}
  </div>
);

interface WorkflowsPanelProps {
  canManage: boolean;
}

export const WorkflowsPanel: React.FC<WorkflowsPanelProps> = ({ canManage }) => {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [subTab, setSubTab] = useState<'workflows' | 'executions'>('workflows');
  const [builderDraft, setBuilderDraft] = useState<WorkflowBuilderDraft | null>(
    null
  );
  const [editingWorkflowId, setEditingWorkflowId] = useState<string | null>(
    null
  );

  const { data, isLoading } = useQuery({
    queryKey: ['workflows-list'],
    queryFn: apiClient.getWorkflows,
  });

  const workflows = data?.workflows ?? [];
  const executions = data?.executions ?? [];
  const waConnected = Boolean(data?.whatsapp_meta_connected);

  const openBlankBuilder = () => {
    setEditingWorkflowId(null);
    setBuilderDraft({
      name: '',
      description: '',
      trigger_event: 'deal_won',
      delay_days: 0,
      active: true,
      steps: [createDefaultStep('whatsapp_message')],
    });
  };

  const openRecipeBuilder = (recipe: WorkflowRecipe) => {
    setEditingWorkflowId(null);
    setBuilderDraft({
      name: recipe.name,
      description: recipe.description,
      trigger_event: recipe.trigger_event,
      delay_days: recipe.delay_days,
      active: true,
      steps: recipe.steps.map((s) => ({ ...s })),
    });
  };

  const openEditBuilder = (wf: AutomationWorkflow) => {
    setEditingWorkflowId(wf.id);
    setBuilderDraft(workflowToDraft(wf));
  };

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

  // ==================== MODO CONSTRUCTOR VISUAL ESTILO GHL ====================
  if (builderDraft) {
    return (
      <WorkflowBuilderCanvas
        key={editingWorkflowId ?? `new_${builderDraft.trigger_event}_${builderDraft.name}`}
        initialDraft={builderDraft}
        workflowId={editingWorkflowId}
        whatsappMetaConnected={waConnected}
        onCancel={() => {
          setBuilderDraft(null);
          setEditingWorkflowId(null);
        }}
        onSaved={() => {
          setBuilderDraft(null);
          setEditingWorkflowId(null);
        }}
        onTestExecuted={() => {
          setBuilderDraft(null);
          setEditingWorkflowId(null);
          setSubTab('executions');
        }}
      />
    );
  }

  // ==================== VISTA LISTADO DE FLUJOS + BITÁCORA ====================
  return (
    <div className="space-y-5">
      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-base font-semibold text-slate-100 flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-indigo-400" />
              Flujos de Trabajo Visuales (Workflows Multi-Paso)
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
            Arma flujos visuales paso a paso: elige un{' '}
            <strong className="text-slate-200">Disparador</strong> y encadena{' '}
            <strong className="text-slate-200">
              WhatsApp / Plantillas Meta, Condiciones Si/Entonces, Esperas, Tareas y Notas
            </strong>{' '}
            con total claridad de qué activa el siguiente bloque.
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={openBlankBuilder}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white shrink-0 shadow-sm"
          >
            <Plus className="h-4 w-4" />
            Crear flujo visual
          </button>
        )}
      </div>

      {/* Pestañas Mis Flujos / Bitácora */}
      <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-900 border border-slate-800 overflow-x-auto no-scrollbar max-w-full">
        <button
          type="button"
          onClick={() => setSubTab('workflows')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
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
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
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
          {/* Recetas multi-paso listas para abrir en el lienzo visual */}
          {canManage && (
            <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
                  Recetas multi-paso listas para abrir y editar en el lienzo visual
                </p>
                <span className="text-[11px] text-slate-400">
                  Haz clic en cualquiera para ver y personalizar su cadena de bloques
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {WORKFLOW_RECIPES.map((rec) => {
                  const tMeta = TRIGGER_META[rec.trigger_event];
                  return (
                    <button
                      key={rec.name}
                      type="button"
                      onClick={() => openRecipeBuilder(rec)}
                      className="text-left p-3.5 rounded-xl bg-slate-950/85 hover:bg-indigo-600/10 border border-slate-800 hover:border-indigo-500/45 transition-all space-y-2 flex flex-col justify-between"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <StatusBadge
                            label={rec.badgeText}
                            variant={tMeta.badge}
                          />
                          <Plus className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                        </div>
                        <p className="text-xs font-semibold text-slate-100">
                          {rec.name}
                        </p>
                        <p className="text-[11px] text-slate-400 line-clamp-2">
                          {rec.description}
                        </p>
                      </div>

                      <MiniFlowChain
                        triggerLabel={tMeta.shortLabel}
                        steps={rec.steps}
                      />
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Lista de flujos guardados */}
          {isLoading ? (
            <p className="text-xs text-slate-400 py-8 text-center">
              Cargando flujos de trabajo...
            </p>
          ) : workflows.length === 0 ? (
            <EmptyState
              icon={<GitBranch className="h-6 w-6" />}
              title="Aún no tienes flujos activos"
              description="Haz clic en «Crear flujo visual» o elige una receta multi-paso arriba para ver el constructor visual tipo diagrama."
            />
          ) : (
            <div className="space-y-3">
              {workflows.map((wf) => {
                const tMeta = TRIGGER_META[wf.trigger_event];
                const wfSteps = wf.steps ?? [];
                const triggerChip =
                  wf.trigger_event === 'repurchase_window'
                    ? `Recompra (${wf.delay_days}d)`
                    : tMeta.shortLabel;

                return (
                  <article
                    key={wf.id}
                    className="rounded-2xl border border-slate-800 bg-slate-900/85 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:border-slate-700 transition-colors"
                  >
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <StatusBadge
                          label={wf.active ? 'Publicado' : 'Pausado'}
                          variant={wf.active ? 'emerald' : 'slate'}
                        />
                        <StatusBadge
                          label={`${wfSteps.length} ${wfSteps.length === 1 ? 'paso' : 'pasos'}`}
                          variant="indigo"
                        />
                        {wf.description && (
                          <span className="text-[11px] text-slate-400 truncate max-w-md">
                            {wf.description}
                          </span>
                        )}
                      </div>

                      <h3 className="text-sm font-semibold text-slate-100">
                        {wf.name}
                      </h3>

                      {/* Cadena visual horizontal en la tarjeta */}
                      <MiniFlowChain
                        triggerLabel={triggerChip}
                        steps={wfSteps}
                      />

                      <p className="text-[11px] text-slate-500 flex items-center gap-3 flex-wrap pt-0.5">
                        <span>
                          Ejecuciones:{' '}
                          <strong className="text-slate-300">
                            {wf.executions_count}
                          </strong>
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
                        <button
                          type="button"
                          onClick={() => openEditBuilder(wf)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/40 text-xs font-semibold text-indigo-300"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Abrir constructor
                        </button>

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
                          onClick={() => {
                            if (
                              window.confirm(`¿Eliminar flujo "${wf.name}"?`)
                            ) {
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
        /* ==================== BITÁCORA DE EJECUCIONES CON TRAZA ==================== */
        <div className="space-y-3">
          {executions.length === 0 ? (
            <EmptyState
              icon={<History className="h-6 w-6" />}
              title="Sin ejecuciones todavía"
              description="Cuando se cierre una venta, cambie un estado en Entregas o pruebes un flujo, verás aquí cada paso ejecutado y su resultado."
            />
          ) : (
            executions.map((ex) => {
              const trace = ex.steps_trace ?? [];

              return (
                <article
                  key={ex.id}
                  className="rounded-2xl border border-slate-800 bg-slate-900/85 p-4 flex flex-col md:flex-row md:items-start justify-between gap-3"
                >
                  <div className="space-y-2.5 min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <StatusBadge
                        label={
                          ex.status === 'sent'
                            ? 'Enviado automáticamente'
                            : ex.status === 'task_created'
                              ? 'Acción CRM ejecutada'
                              : ex.status === 'ready_manual'
                                ? 'Listo para enviar (1 clic)'
                                : ex.status === 'failed'
                                  ? 'Error'
                                  : 'Detenido / Omitido'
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
                          · Para:{' '}
                          <strong className="text-slate-200">
                            {ex.contact_name}
                          </strong>
                        </span>
                      )}
                      <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {formatDateTime(ex.created_at)}
                      </span>
                    </div>

                    {/* Traza visual paso a paso de la ejecución */}
                    {trace.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {trace.map((entry, idx) => {
                          const st = traceStatusStyle(entry.status);
                          return (
                            <React.Fragment key={`${entry.step_id}_${idx}`}>
                              {idx > 0 && (
                                <ArrowRight className="h-3 w-3 text-slate-600 shrink-0" />
                              )}
                              <span
                                title={entry.detail}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[10px] font-semibold ${st.badge}`}
                              >
                                {st.icon === 'ok' ? (
                                  <CheckCircle2 className="h-3 w-3 shrink-0" />
                                ) : st.icon === 'stop' ? (
                                  <XCircle className="h-3 w-3 shrink-0" />
                                ) : st.icon === 'wait' ? (
                                  <Clock className="h-3 w-3 shrink-0" />
                                ) : (
                                  <PauseCircle className="h-3 w-3 shrink-0" />
                                )}
                                <span className="max-w-[150px] truncate">
                                  {entry.label}
                                </span>
                                <span className="opacity-75">· {st.label}</span>
                              </span>
                            </React.Fragment>
                          );
                        })}
                      </div>
                    )}

                    {ex.rendered_message && (
                      <p className="text-xs text-slate-300 bg-slate-950/80 border border-slate-800 rounded-xl px-3 py-2 whitespace-pre-line">
                        {ex.rendered_message}
                      </p>
                    )}

                    {ex.error_message && (
                      <p className="text-[11px] text-amber-300">
                        Nota Meta/Webhook: {ex.error_message}
                      </p>
                    )}
                  </div>

                  {ex.delivery_channel !== 'task' &&
                    (ex.contact_id ||
                      ex.contact_phone ||
                      ex.contact_whatsapp_username ||
                      ex.contact_whatsapp_bsuid) && (
                      <ContactWhatsAppButton
                        contactId={ex.contact_id}
                        phone={ex.contact_phone}
                        whatsappUsername={ex.contact_whatsapp_username}
                        whatsappBsuid={ex.contact_whatsapp_bsuid}
                        draftText={ex.rendered_message}
                        variant="solid"
                        label={
                          ex.contact_id
                            ? 'Abrir chat en CRM'
                            : 'Enviar por WhatsApp'
                        }
                        className="px-3.5 shrink-0 self-start"
                      />
                    )}
                </article>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
