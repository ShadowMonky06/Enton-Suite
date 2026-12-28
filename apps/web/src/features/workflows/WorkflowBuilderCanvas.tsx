import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bell,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  Clock,
  Copy,
  FileText,
  Flag,
  GitBranch,
  MessageCircle,
  Play,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Webhook,
  X,
  Zap,
} from 'lucide-react';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import {
  WorkflowConditionRule,
  WorkflowStepNode,
  WorkflowStepType,
  WorkflowTriggerEvent,
} from '../../types/api';
import {
  AVAILABLE_VARS,
  CONDITION_RULE_META,
  createDefaultStep,
  derivePrimaryActionType,
  generateStepId,
  previewRender,
  STEP_TYPE_META,
  summarizeStepNode,
  TRIGGER_META,
  WorkflowBuilderDraft,
} from './workflowMeta';

const TRIGGER_SELECTION_ID = '__trigger__';

const STEP_PICKER_GROUPS: Array<{
  title: string;
  items: WorkflowStepType[];
}> = [
  {
    title: 'Comunicación',
    items: ['whatsapp_message', 'notify_team'],
  },
  {
    title: 'Lógica y Tiempo',
    items: ['condition_check', 'wait_delay'],
  },
  {
    title: 'CRM e Integraciones',
    items: ['create_task', 'add_note', 'webhook'],
  },
];

export function StepTypeIcon({
  type,
  className = 'h-4 w-4',
}: {
  type: WorkflowStepType;
  className?: string;
}) {
  switch (type) {
    case 'whatsapp_message':
      return <MessageCircle className={className} />;
    case 'condition_check':
      return <GitBranch className={className} />;
    case 'wait_delay':
      return <Clock className={className} />;
    case 'create_task':
      return <CheckSquare className={className} />;
    case 'add_note':
      return <FileText className={className} />;
    case 'notify_team':
      return <Bell className={className} />;
    case 'webhook':
      return <Webhook className={className} />;
  }
}

interface WorkflowBuilderCanvasProps {
  initialDraft: WorkflowBuilderDraft;
  workflowId?: string | null;
  whatsappMetaConnected: boolean;
  onCancel: () => void;
  onSaved: () => void;
  onTestExecuted?: () => void;
}

export const WorkflowBuilderCanvas: React.FC<WorkflowBuilderCanvasProps> = ({
  initialDraft,
  workflowId,
  whatsappMetaConnected,
  onCancel,
  onSaved,
  onTestExecuted,
}) => {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [name, setName] = useState(initialDraft.name);
  const [description, setDescription] = useState(initialDraft.description);
  const [triggerEvent, setTriggerEvent] = useState<WorkflowTriggerEvent>(
    initialDraft.trigger_event
  );
  const [delayDays, setDelayDays] = useState(
    String(initialDraft.delay_days || 30)
  );
  const [active, setActive] = useState(initialDraft.active);
  const [steps, setSteps] = useState<WorkflowStepNode[]>(() =>
    initialDraft.steps.map((s) => ({ ...s }))
  );

  // Nodo seleccionado en el Inspector de la derecha ('__trigger__' o step.id)
  const [selectedId, setSelectedId] = useState<string>(
    initialDraft.steps[0]?.id ?? TRIGGER_SELECTION_ID
  );
  // Vista activa en pantallas < lg (móvil/tablet): Diagrama vs Inspector
  const [mobileView, setMobileView] = useState<'canvas' | 'inspector'>('canvas');
  // Índice del conector '+' actualmente abierto (0 = justo después del trigger, 1 = después de paso 1, etc.)
  const [pickerIndex, setPickerIndex] = useState<number | null>(null);

  const selectedStepIndex = useMemo(
    () => steps.findIndex((s) => s.id === selectedId),
    [steps, selectedId]
  );
  const selectedStep =
    selectedStepIndex >= 0 ? steps[selectedStepIndex] : null;

  const { data: metaTemplatesData } = useQuery({
    queryKey: ['whatsapp-meta-templates-wf'],
    queryFn: apiClient.getWhatsAppMetaTemplates,
    enabled:
      selectedStep?.type === 'whatsapp_message' &&
      selectedStep.whatsapp_mode === 'meta_template',
    retry: false,
  });
  const metaTemplates = metaTemplatesData?.templates ?? [];

  const insertStepAt = (index: number, type: WorkflowStepType) => {
    const newStep = createDefaultStep(type);
    setSteps((prev) => {
      const next = [...prev];
      next.splice(index, 0, newStep);
      return next;
    });
    setSelectedId(newStep.id);
    setMobileView('inspector');
    setPickerIndex(null);
  };

  const updateStep = (stepId: string, patch: Partial<WorkflowStepNode>) => {
    setSteps((prev) =>
      prev.map((s) => (s.id === stepId ? { ...s, ...patch } : s))
    );
  };

  const removeStep = (stepId: string) => {
    setSteps((prev) => {
      const idx = prev.findIndex((s) => s.id === stepId);
      const next = prev.filter((s) => s.id !== stepId);
      if (selectedId === stepId) {
        const fallback = next[Math.max(0, idx - 1)]?.id ?? TRIGGER_SELECTION_ID;
        setSelectedId(fallback);
      }
      return next;
    });
  };

  const duplicateStep = (index: number) => {
    const src = steps[index];
    if (!src) return;
    const copy: WorkflowStepNode = {
      ...src,
      id: generateStepId(),
      label: `${src.label} (copia)`,
      meta_template_params: src.meta_template_params
        ? [...src.meta_template_params]
        : undefined,
    };
    setSteps((prev) => {
      const next = [...prev];
      next.splice(index + 1, 0, copy);
      return next;
    });
    setSelectedId(copy.id);
  };

  const moveStep = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= steps.length) return;
    setSteps((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const cleanName = name.trim();
      if (cleanName.length < 2) {
        throw new Error('Escribe un nombre para tu flujo de trabajo.');
      }
      if (steps.length === 0) {
        throw new Error(
          'Agrega al menos un paso (acción) debajo del disparador antes de guardar.'
        );
      }

      const payload = {
        name: cleanName,
        description: description.trim(),
        trigger_event: triggerEvent,
        delay_days:
          triggerEvent === 'repurchase_window'
            ? Math.max(1, Number(delayDays) || 30)
            : 0,
        action_type: derivePrimaryActionType(steps),
        steps,
        active,
      };

      if (workflowId) {
        await apiClient.patchWorkflow(workflowId, payload);
      } else {
        await apiClient.createWorkflow(payload);
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workflows-list'] });
      toast({
        title: workflowId
          ? 'Flujo visual actualizado'
          : 'Flujo de trabajo creado y listo',
        variant: 'success',
      });
      onSaved();
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo guardar el flujo',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const testMutation = useMutation({
    mutationFn: async () => {
      if (!workflowId) return null;
      return apiClient.testWorkflow(workflowId);
    },
    onSuccess: (res) => {
      if (!res) return;
      qc.invalidateQueries({ queryKey: ['workflows-list'] });
      toast({
        title: 'Prueba ejecutada paso a paso',
        description:
          'Revisa el resultado completo y la traza de cada bloque en la Bitácora de Ejecuciones.',
        variant: 'success',
      });
      onTestExecuted?.();
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo probar el flujo',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const triggerMeta = TRIGGER_META[triggerEvent];

  const renderConnectorWithAddButton = (
    insertAtIndex: number,
    fromCondition?: boolean
  ) => {
    const isOpen = pickerIndex === insertAtIndex;
    return (
      <div className="relative flex flex-col items-center">
        {/* Línea superior */}
        <div
          className={`w-0.5 ${fromCondition ? 'h-3 bg-emerald-500/60' : 'h-4 bg-slate-700'}`}
        />

        {fromCondition && (
          <span className="mb-1 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
            <Check className="h-2.5 w-2.5" />
            Si cumple, continúa ↓
          </span>
        )}

        {/* Botón circular '+' estilo GHL */}
        <button
          type="button"
          onClick={() => setPickerIndex(isOpen ? null : insertAtIndex)}
          title="Insertar acción en este punto del flujo"
          className={`group relative z-10 h-7 w-7 rounded-full border-2 flex items-center justify-center transition-all shadow-sm ${
            isOpen
              ? 'bg-indigo-600 border-indigo-400 text-white scale-110'
              : 'bg-slate-900 border-indigo-500/60 text-indigo-300 hover:bg-indigo-600 hover:border-indigo-400 hover:text-white hover:scale-110'
          }`}
        >
          {isOpen ? (
            <X className="h-3.5 w-3.5" />
          ) : (
            <Plus className="h-3.5 w-3.5" />
          )}
        </button>

        {/* Menú popover categorizado para insertar nodo */}
        {isOpen && (
          <div className="mt-2 mb-1 w-full max-w-sm rounded-2xl border border-indigo-500/40 bg-slate-900 shadow-2xl p-3 space-y-2.5 z-20">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-semibold text-indigo-300 uppercase tracking-wider">
                ¿Qué acción desencadena aquí?
              </p>
              <button
                type="button"
                onClick={() => setPickerIndex(null)}
                className="text-slate-400 hover:text-slate-100 p-0.5"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {STEP_PICKER_GROUPS.map((group) => (
              <div key={group.title} className="space-y-1">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 px-1">
                  {group.title}
                </p>
                <div className="space-y-1">
                  {group.items.map((type) => {
                    const m = STEP_TYPE_META[type];
                    return (
                      <button
                        key={type}
                        type="button"
                        onClick={() => insertStepAt(insertAtIndex, type)}
                        className="w-full text-left flex items-start gap-2.5 p-2 rounded-xl bg-slate-950/80 hover:bg-indigo-600/15 border border-slate-800 hover:border-indigo-500/40 transition-colors"
                      >
                        <span
                          className={`mt-0.5 p-1.5 rounded-lg shrink-0 ${m.iconBg} ${m.iconText}`}
                        >
                          <StepTypeIcon type={type} className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-slate-100">
                            {m.label}
                          </span>
                          <span className="block text-[11px] text-slate-400 leading-snug">
                            {m.description}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Línea inferior + flecha */}
        <div className="w-0.5 h-3.5 bg-slate-700" />
        <ChevronDown className="h-3.5 w-3.5 -mt-1.5 text-slate-500" />
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* ==================== BARRA SUPERIOR ESTILO GHL ==================== */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-300 shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Flujos
          </button>

          <div className="min-w-0 flex-1">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nombre del flujo (ej. Confirmación COD + Tarea)"
              aria-label="Nombre del flujo"
              className="w-full px-2.5 py-1 rounded-lg bg-transparent hover:bg-slate-950/70 focus:bg-slate-950 border border-transparent hover:border-slate-700 focus:border-indigo-500 text-sm font-semibold text-slate-100 outline-none"
            />
            <p className="text-[11px] text-slate-400 px-2.5">
              1 disparador → {steps.length}{' '}
              {steps.length === 1 ? 'acción encadenada' : 'acciones encadenadas'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {/* Switch Activo / Pausado */}
          <button
            type="button"
            onClick={() => setActive((v) => !v)}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
              active
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-slate-950 border-slate-700 text-slate-400'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                active ? 'bg-emerald-400' : 'bg-slate-500'
              }`}
            />
            {active ? 'Publicado (Activo)' : 'Borrador (Pausado)'}
          </button>

          {workflowId && (
            <button
              type="button"
              disabled={testMutation.isPending}
              onClick={() => testMutation.mutate()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5 text-sky-400" />
              {testMutation.isPending ? 'Probando...' : 'Probar flujo'}
            </button>
          )}

          <button
            type="button"
            disabled={saveMutation.isPending || !name.trim() || steps.length === 0}
            onClick={() => saveMutation.mutate()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white shadow-sm"
          >
            <Save className="h-3.5 w-3.5" />
            {saveMutation.isPending ? 'Guardando...' : 'Guardar flujo'}
          </button>
        </div>
      </div>

      {/* Switcher móvil (< lg): alterna entre Diagrama del Flujo e Inspector sin perder foco */}
      <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-900 border border-slate-800 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileView('canvas')}
          className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors ${
            mobileView === 'canvas'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-400 hover:text-slate-100'
          }`}
        >
          Diagrama ({steps.length + 1})
        </button>
        <button
          type="button"
          onClick={() => setMobileView('inspector')}
          className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors truncate ${
            mobileView === 'inspector'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-400 hover:text-slate-100'
          }`}
        >
          Configurar:{' '}
          {selectedId === TRIGGER_SELECTION_ID
            ? 'Disparador'
            : `Paso ${selectedStepIndex + 1}`}
        </button>
      </div>

      {/* ==================== LIENZO + INSPECTOR (2 COLUMNAS) ==================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* IZQUIERDA (7 cols): LIENZO VISUAL CON GRILLA DE PUNTOS */}
        <section
          className={`${
            mobileView === 'canvas' ? 'block' : 'hidden'
          } lg:block lg:col-span-7 rounded-2xl border border-slate-800 bg-slate-950/75 overflow-hidden`}
          style={{
            backgroundImage:
              'radial-gradient(rgba(148, 163, 184, 0.22) 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
        >
          {/* Barra guía superior del lienzo */}
          <div className="px-4 py-2.5 bg-slate-900/90 border-b border-slate-800 flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] font-medium text-slate-300 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
              Haz clic en cualquier bloque para editarlo · Usa{' '}
              <strong className="text-indigo-300">+</strong> para encadenar la siguiente acción
            </span>
            <StatusBadge
              label={
                whatsappMetaConnected
                  ? 'Meta Cloud activo'
                  : 'Modo manual wa.me'
              }
              variant={whatsappMetaConnected ? 'emerald' : 'amber'}
            />
          </div>

          <div className="py-7 px-4 min-h-[540px] flex flex-col items-center">
            <div className="w-full max-w-md flex flex-col items-center">
              {/* ---------- 1. BLOQUE DISPARADOR (TRIGGER) ---------- */}
              <button
                type="button"
                onClick={() => {
                  setSelectedId(TRIGGER_SELECTION_ID);
                  setMobileView('inspector');
                  setPickerIndex(null);
                }}
                className={`w-full text-left rounded-2xl border-2 bg-slate-900/95 p-4 transition-all shadow-md ${
                  selectedId === TRIGGER_SELECTION_ID
                    ? 'border-indigo-500 ring-2 ring-indigo-500/30'
                    : `${triggerMeta.accentBorder} hover:border-indigo-400/70`
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${triggerMeta.accentBg} ${triggerMeta.accentText}`}
                  >
                    <Zap className="h-3 w-3" />
                    Disparador · Inicio del flujo
                  </span>
                  {triggerEvent === 'repurchase_window' && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                      Cada {Math.max(1, Number(delayDays) || 30)} días
                    </span>
                  )}
                </div>

                <p className="text-sm font-semibold text-slate-100">
                  {triggerMeta.label}
                </p>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  {triggerMeta.description}
                </p>

                <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400">
                  <span>
                    Cuando ocurra esto →{' '}
                    <strong className="text-slate-200">
                      {steps[0]
                        ? `Paso 1 (${STEP_TYPE_META[steps[0].type].shortLabel})`
                        : 'Agrega tu primer paso abajo'}
                    </strong>
                  </span>
                  <span className="text-indigo-400 font-medium">Editar</span>
                </div>
              </button>

              {/* Conector '+' justo después del disparador */}
              {renderConnectorWithAddButton(0, false)}

              {/* ---------- 2. CADENA DE PASOS ENCADENADOS ---------- */}
              {steps.length === 0 ? (
                <div className="w-full rounded-2xl border border-dashed border-slate-700 bg-slate-900/60 p-5 text-center space-y-2">
                  <p className="text-xs font-semibold text-slate-200">
                    Tu flujo todavía no tiene acciones
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Presiona el botón <strong>+</strong> de arriba o elige una acción inicial para empezar a armar tu cadena.
                  </p>
                  <button
                    type="button"
                    onClick={() => setPickerIndex(0)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Agregar primer paso
                  </button>
                </div>
              ) : (
                steps.map((step, index) => {
                  const meta = STEP_TYPE_META[step.type];
                  const isSelected = selectedId === step.id;
                  const nextStep = steps[index + 1];

                  return (
                    <React.Fragment key={step.id}>
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setSelectedId(step.id);
                          setMobileView('inspector');
                          setPickerIndex(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedId(step.id);
                          }
                        }}
                        className={`w-full text-left rounded-2xl border border-l-4 ${meta.borderAccent} bg-slate-900/95 p-3.5 transition-all cursor-pointer shadow-md ${
                          isSelected
                            ? 'border-indigo-500 ring-2 ring-indigo-500/30'
                            : 'border-slate-800 hover:border-slate-600'
                        }`}
                      >
                        {/* Cabecera del nodo */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`p-1.5 rounded-lg shrink-0 ${meta.iconBg} ${meta.iconText}`}
                            >
                              <StepTypeIcon
                                type={step.type}
                                className="h-3.5 w-3.5"
                              />
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                  Paso {index + 1}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded-md border text-[10px] font-semibold ${meta.pillClass}`}
                                >
                                  {meta.shortLabel}
                                </span>
                              </div>
                              <p className="text-xs font-semibold text-slate-100 truncate mt-0.5">
                                {step.label || meta.label}
                              </p>
                            </div>
                          </div>

                          {/* Controles rápidos: subir, bajar, duplicar, eliminar */}
                          <div
                            className="flex items-center gap-0.5 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={index === 0}
                              onClick={() => moveStep(index, -1)}
                              title="Subir paso"
                              className="p-1 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 disabled:opacity-30"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={index === steps.length - 1}
                              onClick={() => moveStep(index, 1)}
                              title="Bajar paso"
                              className="p-1 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 disabled:opacity-30"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => duplicateStep(index)}
                              title="Duplicar paso"
                              className="p-1 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800"
                            >
                              <Copy className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeStep(step.id)}
                              title="Eliminar paso"
                              className="p-1 rounded-md text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>

                        {/* Resumen humano de lo que hace este nodo */}
                        <p className="mt-2.5 text-[11px] text-slate-300 bg-slate-950/80 border border-slate-800/90 rounded-xl px-2.5 py-2 whitespace-pre-line line-clamp-3">
                          {summarizeStepNode(step)}
                        </p>

                        {/* Pie de tarjeta explicando qué desencadena después */}
                        <div className="mt-2.5 pt-2 border-t border-slate-800/70 flex items-center justify-between gap-2 text-[10px]">
                          {step.type === 'condition_check' ? (
                            <span className="text-rose-300/90 font-medium">
                              ✕ Si no cumple → detiene el flujo aquí
                            </span>
                          ) : (
                            <span className="text-slate-400">
                              Desencadena →{' '}
                              <strong className="text-slate-200">
                                {nextStep
                                  ? `Paso ${index + 2} (${STEP_TYPE_META[nextStep.type].shortLabel})`
                                  : 'Fin del flujo'}
                              </strong>
                            </span>
                          )}
                          <span className="text-indigo-400 font-semibold">
                            {isSelected ? 'Editando →' : 'Configurar'}
                          </span>
                        </div>
                      </div>

                      {/* Conector '+' después de este paso */}
                      {renderConnectorWithAddButton(
                        index + 1,
                        step.type === 'condition_check'
                      )}
                    </React.Fragment>
                  );
                })
              )}

              {/* ---------- 3. NODO FIN DEL FLUJO ---------- */}
              <div className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-slate-900 border border-slate-700 text-[11px] font-semibold text-slate-400">
                <Flag className="h-3 w-3 text-slate-400" />
                Fin del flujo
              </div>
            </div>
          </div>
        </section>

        {/* DERECHA (5 cols): INSPECTOR CONTEXTUAL DEL BLOQUE SELECCIONADO */}
        <aside
          className={`${
            mobileView === 'inspector' ? 'block' : 'hidden'
          } lg:block lg:col-span-5 lg:sticky lg:top-4 rounded-2xl border border-slate-800 bg-slate-900/95 p-4 space-y-4`}
        >
          {selectedId === TRIGGER_SELECTION_ID || !selectedStep ? (
            /* ==================== INSPECTOR DEL DISPARADOR ==================== */
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800">
                <div className="flex items-center gap-2">
                  <span className="p-2 rounded-xl bg-emerald-500/15 text-emerald-400">
                    <Zap className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-100">
                      Configurar Disparador
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Elige el evento del CRM que inicia toda la cadena.
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-300">
                  ¿Qué evento activa este flujo?
                </p>
                <div className="space-y-1.5">
                  {(Object.keys(TRIGGER_META) as WorkflowTriggerEvent[]).map(
                    (key) => {
                      const m = TRIGGER_META[key];
                      const chosen = triggerEvent === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setTriggerEvent(key)}
                          className={`w-full text-left p-2.5 rounded-xl border transition-colors ${
                            chosen
                              ? 'bg-indigo-600/15 border-indigo-500 text-slate-100'
                              : 'bg-slate-950/75 border-slate-800 hover:border-slate-700 text-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold">
                              {m.label}
                            </span>
                            {chosen && (
                              <CheckCircle2 className="h-4 w-4 text-indigo-400 shrink-0" />
                            )}
                          </div>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            {m.description}
                          </p>
                        </button>
                      );
                    }
                  )}
                </div>
              </div>

              {triggerEvent === 'repurchase_window' && (
                <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 space-y-1.5">
                  <label className="block text-xs font-semibold text-indigo-200">
                    Días desde la entrega para reactivar al cliente
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={delayDays}
                    onChange={(e) => setDelayDays(e.target.value)}
                    className="w-32 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100 tabular-nums"
                  />
                  <p className="text-[11px] text-slate-400">
                    Detectará automáticamente clientes con pedido entregado hace ese tiempo sin una compra posterior.
                  </p>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Descripción breve (opcional)
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ej. Reduce rechazos COD avisando con link de seguimiento."
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>

              <div className="pt-2 border-t border-slate-800 flex justify-end">
                {steps[0] ? (
                  <button
                    type="button"
                    onClick={() => setSelectedId(steps[0].id)}
                    className="px-3.5 py-1.5 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-xs font-semibold text-indigo-300"
                  >
                    Configurar Paso 1 →
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setPickerIndex(0)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Agregar primer paso
                  </button>
                )}
              </div>
            </div>
          ) : (
            /* ==================== INSPECTOR DEL PASO SELECCIONADO ==================== */
            <StepInspectorForm
              step={selectedStep}
              stepIndex={selectedStepIndex}
              totalSteps={steps.length}
              metaTemplates={metaTemplates}
              whatsappMetaConnected={whatsappMetaConnected}
              onChange={(patch) => updateStep(selectedStep.id, patch)}
              onSelectPrev={() => {
                if (selectedStepIndex === 0) {
                  setSelectedId(TRIGGER_SELECTION_ID);
                } else {
                  setSelectedId(steps[selectedStepIndex - 1].id);
                }
              }}
              onSelectNext={() => {
                if (selectedStepIndex < steps.length - 1) {
                  setSelectedId(steps[selectedStepIndex + 1].id);
                }
              }}
              onDuplicate={() => duplicateStep(selectedStepIndex)}
              onDelete={() => removeStep(selectedStep.id)}
            />
          )}
        </aside>
      </div>
    </div>
  );
};

interface StepInspectorFormProps {
  step: WorkflowStepNode;
  stepIndex: number;
  totalSteps: number;
  metaTemplates: Array<{
    name: string;
    language: string;
    status: string;
    category: string;
    variable_map?: {
      header: string | null;
      body: string[];
    } | null;
  }>;
  whatsappMetaConnected: boolean;
  onChange: (patch: Partial<WorkflowStepNode>) => void;
  onSelectPrev: () => void;
  onSelectNext: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

const StepInspectorForm: React.FC<StepInspectorFormProps> = ({
  step,
  stepIndex,
  totalSteps,
  metaTemplates,
  whatsappMetaConnected,
  onChange,
  onSelectPrev,
  onSelectNext,
  onDuplicate,
  onDelete,
}) => {
  const meta = STEP_TYPE_META[step.type];

  const liveWhatsAppPreview = useMemo(
    () => previewRender(step.message_template || ''),
    [step.message_template]
  );

  const appendVar = (
    field: 'message_template' | 'task_title_template' | 'note_template',
    variable: string
  ) => {
    const current = step[field] || '';
    const sep = current && !current.endsWith(' ') && !current.endsWith('\n') ? ' ' : '';
    onChange({ [field]: `${current}${sep}${variable}` });
  };

  return (
    <div className="space-y-4">
      {/* Cabecera del Inspector */}
      <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className={`p-2 rounded-xl shrink-0 ${meta.iconBg} ${meta.iconText}`}>
            <StepTypeIcon type={step.type} className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Paso {stepIndex + 1} de {totalSteps} · {meta.label}
            </p>
            <h3 className="text-sm font-semibold text-slate-100 truncate">
              {step.label || meta.label}
            </h3>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onDuplicate}
            title="Duplicar este paso"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            title="Eliminar este paso"
            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Nombre visible del bloque */}
      <div>
        <label className="block text-xs font-medium text-slate-300 mb-1">
          Nombre visible de este paso
        </label>
        <input
          type="text"
          value={step.label}
          onChange={(e) => onChange({ label: e.target.value })}
          placeholder={meta.label}
          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
        />
      </div>

      {/* ==================== 1. WHATSAPP ==================== */}
      {step.type === 'whatsapp_message' && (
        <div className="space-y-3.5">
          {/* Selector Texto libre vs Plantilla Meta */}
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">
              Tipo de mensaje WhatsApp
            </label>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-950 border border-slate-800">
              <button
                type="button"
                onClick={() => onChange({ whatsapp_mode: 'text' })}
                className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold transition-colors ${
                  (step.whatsapp_mode ?? 'text') === 'text'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Texto personalizado
              </button>
              <button
                type="button"
                onClick={() => onChange({ whatsapp_mode: 'meta_template' })}
                className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold transition-colors ${
                  step.whatsapp_mode === 'meta_template'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Plantilla Oficial Meta
              </button>
            </div>
          </div>

          {step.whatsapp_mode === 'meta_template' ? (
            <div className="p-3 rounded-xl bg-slate-950/80 border border-indigo-500/30 space-y-2.5">
              <p className="text-[11px] text-indigo-300">
                Listo para Meta Cloud API y Meta Tech Provider (permite escribir fuera de la ventana de 24h).
              </p>

              {metaTemplates.length > 0 && (
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Elegir plantilla aprobada en tu WABA
                  </label>
                  <select
                    value={step.meta_template_name || ''}
                    onChange={(e) => {
                      const picked = metaTemplates.find(
                        (t) => t.name === e.target.value
                      );
                      onChange({
                        meta_template_name: e.target.value || null,
                        meta_template_language: picked?.language || 'es',
                        ...(picked?.variable_map?.body?.length
                          ? {
                              meta_template_params: picked.variable_map.body.map(
                                (t) => `{{${t}}}`
                              ),
                            }
                          : {}),
                      });
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100"
                  >
                    <option value="">— Selecciona una plantilla —</option>
                    {metaTemplates.map((t) => (
                      <option key={`${t.name}_${t.language}`} value={t.name}>
                        {t.name} ({t.language}) · {t.status}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Nombre técnico de plantilla
                  </label>
                  <input
                    type="text"
                    value={step.meta_template_name || ''}
                    onChange={(e) =>
                      onChange({ meta_template_name: e.target.value })
                    }
                    placeholder="ej. pedido_en_camino_v1"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Idioma
                  </label>
                  <input
                    type="text"
                    value={step.meta_template_language || 'es'}
                    onChange={(e) =>
                      onChange({ meta_template_language: e.target.value })
                    }
                    placeholder="es"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Parámetros dinámicos {'{{1}}, {{2}}, {{3}}'} (separados por coma)
                </label>
                <input
                  type="text"
                  value={(step.meta_template_params ?? []).join(', ')}
                  onChange={(e) =>
                    onChange({
                      meta_template_params: e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                  placeholder="{{nombre}}, {{oferta}}, {{link_seguimiento}}"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                />
                {Boolean(
                  metaTemplates.find((t) => t.name === step.meta_template_name)
                    ?.variable_map?.body?.length
                ) && (
                  <p className="text-[10px] text-emerald-400/90 mt-1">
                    Parámetros completados desde el mapeo de la plantilla
                  </p>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Chips de variables clicables */}
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Mensaje (haz clic en una variable para insertarla)
                </label>
                <div className="flex flex-wrap gap-1 mb-2">
                  {AVAILABLE_VARS.map((v) => (
                    <button
                      key={v.key}
                      type="button"
                      onClick={() => appendVar('message_template', v.key)}
                      className="px-2 py-0.5 rounded-md bg-slate-950 hover:bg-indigo-600/20 border border-slate-800 hover:border-indigo-500/40 text-[10px] font-medium text-sky-300 transition-colors"
                      title={`Insertar ${v.label}`}
                    >
                      + {v.key}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={5}
                  value={step.message_template || ''}
                  onChange={(e) =>
                    onChange({ message_template: e.target.value })
                  }
                  placeholder="Escribe el mensaje que recibirá el cliente..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 leading-relaxed"
                />
              </div>

              {/* Vista previa burbuja WhatsApp en vivo */}
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-300 flex items-center gap-1">
                  <MessageCircle className="h-3 w-3" />
                  Vista previa real en WhatsApp del cliente
                </p>
                <p className="text-xs text-slate-100 whitespace-pre-line leading-relaxed">
                  {liveWhatsAppPreview || 'Escribe tu mensaje arriba para ver la vista previa...'}
                </p>
              </div>
            </>
          )}

          {/* Checkbox envío automático Meta */}
          <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-950/75 border border-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={step.auto_send_whatsapp ?? true}
              onChange={(e) =>
                onChange({ auto_send_whatsapp: e.target.checked })
              }
              className="mt-0.5 rounded border-slate-600"
            />
            <span className="text-[11px] text-slate-300 leading-snug">
              <strong className="text-slate-100 block">
                Enviar automáticamente vía WhatsApp Meta Cloud
              </strong>
              {whatsappMetaConnected
                ? 'Tu WhatsApp Meta Cloud está conectado: se disparará en automático.'
                : 'Si aún no conectas Meta Cloud, quedará listo en Bitácora con botón 1 clic para enviar por wa.me.'}
            </span>
          </label>
        </div>
      )}

      {/* ==================== 2. CONDICIÓN (SI / ENTONCES) ==================== */}
      {step.type === 'condition_check' && (
        <div className="space-y-3">
          <p className="text-xs font-medium text-slate-300">
            El flujo solo continuará a los siguientes pasos si se cumple:
          </p>

          <div className="space-y-1.5">
            {(Object.keys(CONDITION_RULE_META) as WorkflowConditionRule[]).map(
              (rule) => {
                const rm = CONDITION_RULE_META[rule];
                const chosen = (step.condition_rule ?? 'has_cod_balance') === rule;
                return (
                  <button
                    key={rule}
                    type="button"
                    onClick={() =>
                      onChange({
                        condition_rule: rule,
                        label: `Si: ${rm.shortLabel}`,
                      })
                    }
                    className={`w-full text-left p-2.5 rounded-xl border transition-colors ${
                      chosen
                        ? 'bg-amber-500/15 border-amber-500/60 text-slate-100'
                        : 'bg-slate-950/75 border-slate-800 hover:border-slate-700 text-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">{rm.label}</span>
                      {chosen && (
                        <CheckCircle2 className="h-4 w-4 text-amber-400 shrink-0" />
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {rm.description}
                    </p>
                  </button>
                );
              }
            )}
          </div>

          {CONDITION_RULE_META[step.condition_rule ?? 'has_cod_balance']
            .needsValue && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                {step.condition_rule === 'min_amount_cents'
                  ? 'Monto mínimo (en tu moneda, ej. 100)'
                  : 'Texto a buscar en la ciudad del cliente'}
              </label>
              <input
                type={
                  step.condition_rule === 'min_amount_cents' ? 'number' : 'text'
                }
                value={step.condition_value || ''}
                onChange={(e) => onChange({ condition_value: e.target.value })}
                placeholder={
                  CONDITION_RULE_META[step.condition_rule ?? 'has_cod_balance']
                    .valuePlaceholder
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
          )}

          <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3 space-y-1.5 text-[11px]">
            <p className="text-emerald-300 font-medium">
              ✓ Si cumple → continúa automáticamente al siguiente bloque.
            </p>
            <p className="text-rose-300 font-medium">
              ✕ Si no cumple → el flujo se detiene limpiamente y lo registra en la bitácora.
            </p>
          </div>
        </div>
      )}

      {/* ==================== 3. ESPERAR TIEMPO ==================== */}
      {step.type === 'wait_delay' && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Duración
              </label>
              <input
                type="number"
                min={1}
                max={365}
                value={step.wait_value ?? 4}
                onChange={(e) => {
                  const v = Math.max(1, Number(e.target.value) || 1);
                  const u = step.wait_unit ?? 'hours';
                  const uText =
                    u === 'days' ? 'días' : u === 'minutes' ? 'min' : 'horas';
                  onChange({ wait_value: v, label: `Esperar ${v} ${uText}` });
                }}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Unidad
              </label>
              <select
                value={step.wait_unit ?? 'hours'}
                onChange={(e) => {
                  const u = e.target.value as 'minutes' | 'hours' | 'days';
                  const v = step.wait_value ?? 4;
                  const uText =
                    u === 'days' ? 'días' : u === 'minutes' ? 'min' : 'horas';
                  onChange({ wait_unit: u, label: `Esperar ${v} ${uText}` });
                }}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                <option value="minutes">Minutos</option>
                <option value="hours">Horas</option>
                <option value="days">Días</option>
              </select>
            </div>
          </div>

          <p className="text-[11px] text-slate-400 bg-cyan-500/10 border border-cyan-500/25 rounded-xl p-3 leading-relaxed">
            La espera suma automáticamente este plazo al vencimiento de las tareas que siguen en la cadena y queda registrada en la traza de ejecución.
          </p>
        </div>
      )}

      {/* ==================== 4. CREAR TAREA CRM ==================== */}
      {step.type === 'create_task' && (
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Título de la tarea
            </label>
            <div className="flex flex-wrap gap-1 mb-1.5">
              {AVAILABLE_VARS.slice(0, 6).map((v) => (
                <button
                  key={v.key}
                  type="button"
                  onClick={() => appendVar('task_title_template', v.key)}
                  className="px-2 py-0.5 rounded-md bg-slate-950 hover:bg-indigo-600/20 border border-slate-800 text-[10px] text-sky-300"
                >
                  + {v.key}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={step.task_title_template || ''}
              onChange={(e) =>
                onChange({ task_title_template: e.target.value })
              }
              placeholder="Ej. Confirmar saldo COD con {{cliente}}"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Instrucciones para el asesor
            </label>
            <textarea
              rows={3}
              value={step.message_template || ''}
              onChange={(e) => onChange({ message_template: e.target.value })}
              placeholder="Detalles que verá el asesor en su lista de tareas..."
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Plazo de vencimiento (horas)
            </label>
            <input
              type="number"
              min={1}
              max={720}
              value={step.task_due_hours ?? 12}
              onChange={(e) =>
                onChange({
                  task_due_hours: Math.max(1, Number(e.target.value) || 1),
                })
              }
              className="w-32 px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
            />
          </div>
        </div>
      )}

      {/* ==================== 5. AGREGAR NOTA ==================== */}
      {step.type === 'add_note' && (
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Contenido de la nota automática
            </label>
            <div className="flex flex-wrap gap-1 mb-1.5">
              {AVAILABLE_VARS.slice(0, 7).map((v) => (
                <button
                  key={v.key}
                  type="button"
                  onClick={() => appendVar('note_template', v.key)}
                  className="px-2 py-0.5 rounded-md bg-slate-950 hover:bg-indigo-600/20 border border-slate-800 text-[10px] text-sky-300"
                >
                  + {v.key}
                </button>
              ))}
            </div>
            <textarea
              rows={4}
              value={step.note_template || ''}
              onChange={(e) => onChange({ note_template: e.target.value })}
              placeholder="Se registrará automáticamente en el timeline del negocio y contacto..."
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
        </div>
      )}

      {/* ==================== 5B. NOTIFICAR AL EQUIPO (DESKTOP / PUSH) ==================== */}
      {step.type === 'notify_team' && (
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Texto de la notificación importante
            </label>
            <div className="flex flex-wrap gap-1 mb-1.5">
              {AVAILABLE_VARS.slice(0, 8).map((v) => (
                <button
                  key={v.key}
                  type="button"
                  onClick={() => appendVar('note_template', v.key)}
                  className="px-2 py-0.5 rounded-md bg-slate-950 hover:bg-indigo-600/20 border border-slate-800 text-[10px] text-sky-300"
                >
                  + {v.key}
                </button>
              ))}
            </div>
            <textarea
              rows={3}
              value={step.note_template || ''}
              onChange={(e) => onChange({ note_template: e.target.value })}
              placeholder="Ej. ⚡ Venta VIP cerrada: {{cliente}} · {{oferta}} ({{total}})"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>

          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-rose-300 flex items-center gap-1">
              <Bell className="h-3 w-3" />
              Vista previa de la alerta en Campana / Push
            </p>
            <p className="text-xs text-slate-100 whitespace-pre-line leading-relaxed">
              {previewRender(
                step.note_template ||
                  '⚡ {{cliente}} · {{oferta}} ({{total}})'
              )}
            </p>
          </div>

          <p className="text-[11px] text-slate-400 bg-slate-950/80 border border-slate-800 rounded-xl p-3 leading-relaxed">
            Llegará a la campana Desktop y por Push móvil a los usuarios que tengan activas las <strong>Notificaciones de Automatizaciones</strong> en Configuración → Notificaciones y App (respetando la privacidad anti-fuga).
          </p>
        </div>
      )}

      {/* ==================== 6. WEBHOOK ==================== */}
      {step.type === 'webhook' && (
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              URL destino del Webhook (POST JSON)
            </label>
            <input
              type="url"
              value={step.webhook_url || ''}
              onChange={(e) => onChange({ webhook_url: e.target.value })}
              placeholder="https://hook.make.com/... o https://n8n.tudominio.com/webhook/..."
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
          <p className="text-[11px] text-slate-400 bg-sky-500/10 border border-sky-500/25 rounded-xl p-3 leading-relaxed">
            Enviaremos un POST JSON con el evento, cliente, teléfono, oferta, variantes, saldo COD y{' '}
            <code className="text-sky-300">link_seguimiento</code>.
          </p>
        </div>
      )}

      {/* Navegación rápida entre bloques */}
      <div className="pt-3 border-t border-slate-800 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onSelectPrev}
          className="px-3 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-300"
        >
          ← {stepIndex === 0 ? 'Disparador' : `Paso ${stepIndex}`}
        </button>
        {stepIndex < totalSteps - 1 && (
          <button
            type="button"
            onClick={onSelectNext}
            className="px-3 py-1.5 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-xs font-semibold text-indigo-300"
          >
            Paso {stepIndex + 2} →
          </button>
        )}
      </div>
    </div>
  );
};
