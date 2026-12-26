import {
  AutomationWorkflow,
  WorkflowActionType,
  WorkflowConditionRule,
  WorkflowStepNode,
  WorkflowStepType,
  WorkflowTriggerEvent,
} from '../../types/api';

export const TRIGGER_META: Record<
  WorkflowTriggerEvent,
  {
    label: string;
    shortLabel: string;
    description: string;
    badge: 'emerald' | 'sky' | 'amber' | 'rose' | 'indigo';
    accentBorder: string;
    accentBg: string;
    accentText: string;
  }
> = {
  deal_won: {
    label: 'Al cerrar Venta Ganada',
    shortLabel: 'Venta Ganada',
    description:
      'Se dispara apenas un asesor marca un negocio como Ganado con su oferta y variantes.',
    badge: 'emerald',
    accentBorder: 'border-emerald-500/45',
    accentBg: 'bg-emerald-500/15',
    accentText: 'text-emerald-300',
  },
  fulfillment_shipped: {
    label: 'Al despachar (En camino)',
    shortLabel: 'En camino',
    description:
      'Se dispara cuando el pedido pasa a «En camino» en la cola de Entregas.',
    badge: 'sky',
    accentBorder: 'border-sky-500/45',
    accentBg: 'bg-sky-500/15',
    accentText: 'text-sky-300',
  },
  fulfillment_delivered: {
    label: 'Al confirmar Entregado',
    shortLabel: 'Entregado',
    description:
      'Se dispara al marcar el pedido como Entregado. Ideal para fidelización y reseñas.',
    badge: 'emerald',
    accentBorder: 'border-teal-500/45',
    accentBg: 'bg-teal-500/15',
    accentText: 'text-teal-300',
  },
  fulfillment_returned: {
    label: 'Al marcar Devuelto (COD)',
    shortLabel: 'Devuelto COD',
    description:
      'Se dispara cuando un envío contraentrega es devuelto o rechazado por el cliente.',
    badge: 'rose',
    accentBorder: 'border-rose-500/45',
    accentBg: 'bg-rose-500/15',
    accentText: 'text-rose-300',
  },
  repurchase_window: {
    label: 'Ventana de Recompra (X días)',
    shortLabel: 'Recompra',
    description:
      'Encuentra clientes entregados hace N días sin nueva compra para reactivarlos a CPA 0.',
    badge: 'indigo',
    accentBorder: 'border-indigo-500/45',
    accentBg: 'bg-indigo-500/15',
    accentText: 'text-indigo-300',
  },
  lead_created: {
    label: 'Al entrar Nuevo Lead',
    shortLabel: 'Nuevo Lead',
    description:
      'Se dispara cuando ingresa un nuevo lead por WhatsApp, Meta Ads, Webhook o formulario.',
    badge: 'amber',
    accentBorder: 'border-amber-500/45',
    accentBg: 'bg-amber-500/15',
    accentText: 'text-amber-300',
  },
};

export const STEP_TYPE_META: Record<
  WorkflowStepType,
  {
    label: string;
    shortLabel: string;
    category: 'communication' | 'logic' | 'crm';
    description: string;
    borderAccent: string;
    iconBg: string;
    iconText: string;
    pillClass: string;
  }
> = {
  whatsapp_message: {
    label: 'Enviar WhatsApp',
    shortLabel: 'WhatsApp',
    category: 'communication',
    description:
      'Envía un mensaje personalizado o una Plantilla Oficial de Meta (con fallback 1 clic).',
    borderAccent: 'border-l-emerald-500',
    iconBg: 'bg-emerald-500/15',
    iconText: 'text-emerald-400',
    pillClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  condition_check: {
    label: 'Condición (Si / Entonces)',
    shortLabel: 'Si / Filtro',
    category: 'logic',
    description:
      'Evalúa una regla (ej. si tiene saldo COD pendiente o monto mínimo) antes de seguir.',
    borderAccent: 'border-l-amber-500',
    iconBg: 'bg-amber-500/15',
    iconText: 'text-amber-400',
    pillClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  wait_delay: {
    label: 'Esperar tiempo',
    shortLabel: 'Esperar',
    category: 'logic',
    description:
      'Inserta una pausa (minutos, horas o días) antes de la siguiente tarea o acción.',
    borderAccent: 'border-l-cyan-500',
    iconBg: 'bg-cyan-500/15',
    iconText: 'text-cyan-400',
    pillClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  },
  create_task: {
    label: 'Crear Tarea CRM',
    shortLabel: 'Tarea',
    category: 'crm',
    description:
      'Asigna una tarea automática de seguimiento al asesor responsable del negocio.',
    borderAccent: 'border-l-indigo-500',
    iconBg: 'bg-indigo-500/15',
    iconText: 'text-indigo-400',
    pillClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  },
  add_note: {
    label: 'Agregar Nota al Negocio',
    shortLabel: 'Nota CRM',
    category: 'crm',
    description:
      'Deja constancia automática en el historial (timeline) del contacto y negocio.',
    borderAccent: 'border-l-violet-500',
    iconBg: 'bg-violet-500/15',
    iconText: 'text-violet-400',
    pillClass: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  },
  notify_team: {
    label: 'Notificar al equipo (Campana / Push)',
    shortLabel: 'Notificar',
    category: 'communication',
    description:
      'Envía una alerta prioritaria a la Campana Desktop y Push móvil según preferencias de automatizaciones.',
    borderAccent: 'border-l-rose-500',
    iconBg: 'bg-rose-500/15',
    iconText: 'text-rose-400',
    pillClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
  webhook: {
    label: 'Enviar Webhook',
    shortLabel: 'Webhook',
    category: 'crm',
    description:
      'Notifica a una app externa (n8n, Make, Zapier o courier) con los datos del evento.',
    borderAccent: 'border-l-sky-500',
    iconBg: 'bg-sky-500/15',
    iconText: 'text-sky-400',
    pillClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
};

export const CONDITION_RULE_META: Record<
  WorkflowConditionRule,
  {
    label: string;
    shortLabel: string;
    description: string;
    needsValue?: 'amount' | 'text';
    valuePlaceholder?: string;
  }
> = {
  has_cod_balance: {
    label: 'Tiene saldo contraentrega (COD > 0)',
    shortLabel: 'Saldo COD > 0',
    description:
      'Continúa solo si el cliente aún debe pagar al recibir el pedido.',
  },
  is_fully_paid: {
    label: 'Pedido pagado al 100% (COD = 0)',
    shortLabel: 'Pagado 100%',
    description:
      'Continúa solo si el pedido ya fue cancelado por adelantado.',
  },
  has_phone: {
    label: 'Contacto tiene teléfono / WhatsApp',
    shortLabel: 'Tiene WhatsApp',
    description:
      'Verifica que exista un número válido antes de intentar escribir.',
  },
  min_amount_cents: {
    label: 'Monto del pedido mayor o igual a…',
    shortLabel: 'Monto ≥',
    description:
      'Ideal para dar trato VIP o tareas prioritarias a tickets altos.',
    needsValue: 'amount',
    valuePlaceholder: 'Ej. 150',
  },
  city_contains: {
    label: 'Ciudad del cliente contiene…',
    shortLabel: 'Ciudad contiene',
    description:
      'Útil para diferenciar entregas en Lima vs envíos a provincia.',
    needsValue: 'text',
    valuePlaceholder: 'Ej. Lima',
  },
};

export const AVAILABLE_VARS = [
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

export function generateStepId(): string {
  return `step_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function createDefaultStep(type: WorkflowStepType): WorkflowStepNode {
  const id = generateStepId();
  switch (type) {
    case 'whatsapp_message':
      return {
        id,
        type,
        label: 'Enviar mensaje WhatsApp',
        whatsapp_mode: 'text',
        message_template:
          '¡Hola {{nombre}}! Te escribimos de {{empresa}} sobre tu pedido {{oferta}}.\nSigue el estado aquí: {{link_seguimiento}}',
        meta_template_name: null,
        meta_template_language: 'es',
        meta_template_params: ['{{nombre}}', '{{oferta}}', '{{link_seguimiento}}'],
        auto_send_whatsapp: true,
      };
    case 'condition_check':
      return {
        id,
        type,
        label: 'Solo si tiene saldo COD pendiente',
        condition_rule: 'has_cod_balance',
        condition_value: '',
      };
    case 'wait_delay':
      return {
        id,
        type,
        label: 'Esperar 4 horas',
        wait_value: 4,
        wait_unit: 'hours',
      };
    case 'create_task':
      return {
        id,
        type,
        label: 'Crear tarea al asesor',
        task_title_template: 'Dar seguimiento a {{cliente}} ({{oferta}})',
        message_template:
          'Revisar pedido {{oferta}} ({{variantes}}). Saldo COD: {{saldo_cod}}.',
        task_due_hours: 12,
      };
    case 'add_note':
      return {
        id,
        type,
        label: 'Registrar nota en historial',
        note_template:
          'Flujo automático ejecutado para {{cliente}} · {{oferta}} ({{estado}}).',
      };
    case 'notify_team':
      return {
        id,
        type,
        label: 'Notificar al equipo (Desktop / Push)',
        note_template:
          '⚡ {{cliente}} · {{oferta}} ({{total}}) · Saldo COD: {{saldo_cod}}',
      };
    case 'webhook':
      return {
        id,
        type,
        label: 'Enviar Webhook externo',
        webhook_url: '',
      };
  }
}

export function summarizeStepNode(step: WorkflowStepNode): string {
  switch (step.type) {
    case 'whatsapp_message':
      if (step.whatsapp_mode === 'meta_template') {
        return `Plantilla Meta: ${step.meta_template_name || '(sin elegir)'} (${step.meta_template_language || 'es'})`;
      }
      return (step.message_template || 'Mensaje vacío — haz clic para editar').trim();
    case 'condition_check': {
      const rule = step.condition_rule ?? 'has_cod_balance';
      const meta = CONDITION_RULE_META[rule];
      if (rule === 'min_amount_cents') {
        return `Solo continúa si el pedido ≥ ${step.condition_value || '0'}`;
      }
      if (rule === 'city_contains') {
        return `Solo continúa si la ciudad incluye «${step.condition_value || '…'}»`;
      }
      return `Solo continúa si: ${meta.label}`;
    }
    case 'wait_delay': {
      const val = Math.max(1, Number(step.wait_value ?? 1));
      const unit = step.wait_unit ?? 'hours';
      const u =
        unit === 'days'
          ? val === 1
            ? 'día'
            : 'días'
          : unit === 'minutes'
            ? val === 1
              ? 'minuto'
              : 'minutos'
            : val === 1
              ? 'hora'
              : 'horas';
      return `Espera ${val} ${u} antes del siguiente paso`;
    }
    case 'create_task':
      return `${step.task_title_template || 'Tarea de seguimiento'} · Vence en ${step.task_due_hours ?? 24}h`;
    case 'add_note':
      return (step.note_template || step.message_template || 'Nota en historial del negocio').trim();
    case 'notify_team':
      return (
        step.note_template ||
        step.message_template ||
        'Envía alerta importante al equipo en Desktop y Push'
      ).trim();
    case 'webhook':
      return step.webhook_url?.trim() || 'Configura la URL destino (n8n / Make)';
  }
}

export function previewRender(template: string): string {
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

export interface WorkflowBuilderDraft {
  name: string;
  description: string;
  trigger_event: WorkflowTriggerEvent;
  delay_days: number;
  active: boolean;
  steps: WorkflowStepNode[];
}

export function workflowToDraft(wf: AutomationWorkflow): WorkflowBuilderDraft {
  return {
    name: wf.name,
    description: wf.description,
    trigger_event: wf.trigger_event,
    delay_days: wf.delay_days,
    active: wf.active,
    steps:
      wf.steps && wf.steps.length > 0
        ? wf.steps.map((s) => ({ ...s }))
        : [
            wf.action_type === 'create_task'
              ? {
                  id: generateStepId(),
                  type: 'create_task',
                  label: 'Crear tarea al asesor',
                  task_title_template: wf.task_title_template,
                  message_template: wf.message_template,
                  task_due_hours: wf.task_due_hours,
                }
              : wf.action_type === 'webhook'
                ? {
                    id: generateStepId(),
                    type: 'webhook',
                    label: 'Enviar Webhook',
                    webhook_url: wf.webhook_url,
                  }
                : {
                    id: generateStepId(),
                    type: 'whatsapp_message',
                    label:
                      wf.whatsapp_mode === 'meta_template'
                        ? 'Enviar Plantilla Meta'
                        : 'Enviar mensaje WhatsApp',
                    whatsapp_mode: wf.whatsapp_mode,
                    message_template: wf.message_template,
                    meta_template_name: wf.meta_template_name,
                    meta_template_language: wf.meta_template_language,
                    meta_template_params: wf.meta_template_params,
                    auto_send_whatsapp: wf.auto_send_whatsapp,
                  },
          ],
  };
}

export function derivePrimaryActionType(
  steps: WorkflowStepNode[]
): WorkflowActionType {
  const first = steps.find(
    (s) =>
      s.type === 'whatsapp_message' ||
      s.type === 'create_task' ||
      s.type === 'webhook'
  );
  if (first?.type === 'create_task') return 'create_task';
  if (first?.type === 'webhook') return 'webhook';
  return 'whatsapp_message';
}

export interface WorkflowRecipe extends WorkflowBuilderDraft {
  badgeText: string;
}

export const WORKFLOW_RECIPES: WorkflowRecipe[] = [
  {
    name: 'Confirmación COD Inteligente + Tarea',
    badgeText: '3 pasos encadenados',
    description:
      'Envía resumen con link de seguimiento, filtra si el pedido es contraentrega (COD) y crea tarea de verificación al asesor.',
    trigger_event: 'deal_won',
    delay_days: 0,
    active: true,
    steps: [
      {
        id: 'rec_won_1',
        type: 'whatsapp_message',
        label: 'Enviar confirmación + Link de seguimiento',
        whatsapp_mode: 'text',
        message_template:
          '¡Hola {{nombre}}! Confirmamos tu pedido en {{empresa}}:\n• {{oferta}}\n• Detalle: {{variantes}}\n• Total: {{total}} (Saldo COD: {{saldo_cod}})\n\nSigue tu envío en vivo aquí: {{link_seguimiento}}',
        auto_send_whatsapp: true,
      },
      {
        id: 'rec_won_2',
        type: 'condition_check',
        label: 'Solo si tiene saldo COD pendiente',
        condition_rule: 'has_cod_balance',
      },
      {
        id: 'rec_won_3',
        type: 'create_task',
        label: 'Verificar dirección antes de despachar',
        task_title_template:
          'Confirmar dirección y saldo COD ({{saldo_cod}}) con {{cliente}}',
        message_template:
          'Validar dirección de entrega y disponibilidad para pagar {{saldo_cod}} antes de entregar al courier.',
        task_due_hours: 4,
      },
    ],
  },
  {
    name: 'Aviso «En Camino» Anti-Rechazo COD',
    badgeText: '3 pasos · Con espera',
    description:
      'Avisa al cliente cuando el courier sale, espera 4 horas y crea una tarea para validar que el pedido fue recibido.',
    trigger_event: 'fulfillment_shipped',
    delay_days: 0,
    active: true,
    steps: [
      {
        id: 'rec_ship_1',
        type: 'whatsapp_message',
        label: 'Avisar al cliente que va en camino',
        whatsapp_mode: 'text',
        message_template:
          '¡Hola {{nombre}}! Tu pedido ({{oferta}}) ya está EN CAMINO 🚚.\nRecuerda tener listo tu saldo de {{saldo_cod}} y el teléfono atento al courier.\nVer seguimiento: {{link_seguimiento}}',
        auto_send_whatsapp: true,
      },
      {
        id: 'rec_ship_2',
        type: 'wait_delay',
        label: 'Esperar 4 horas de ruta',
        wait_value: 4,
        wait_unit: 'hours',
      },
      {
        id: 'rec_ship_3',
        type: 'create_task',
        label: 'Confirmar entrega con courier',
        task_title_template:
          'Verificar si {{cliente}} ya recibió {{oferta}}',
        message_template:
          'Confirmar con motorizado/courier el estado del pedido {{oferta}} ({{saldo_cod}}).',
        task_due_hours: 2,
      },
    ],
  },
  {
    name: 'Recuperación de Devolución COD',
    badgeText: '3 pasos · Rescate',
    description:
      'Escribe automáticamente para reagendar, deja constancia en el timeline y agenda una llamada prioritaria al asesor.',
    trigger_event: 'fulfillment_returned',
    delay_days: 0,
    active: true,
    steps: [
      {
        id: 'rec_ret_1',
        type: 'whatsapp_message',
        label: 'Ofrecer reprogramar entrega',
        whatsapp_mode: 'text',
        message_template:
          '¡Hola {{nombre}}! El courier nos indicó que no pudo entregarte {{oferta}} hoy. ¿Deseas reprogramarlo para mañana en un horario que te acomode?',
        auto_send_whatsapp: true,
      },
      {
        id: 'rec_ret_2',
        type: 'add_note',
        label: 'Registrar devolución en historial',
        note_template:
          'Devolución COD detectada para {{cliente}} ({{oferta}}). Se envió WhatsApp automático de reprogramación.',
      },
      {
        id: 'rec_ret_3',
        type: 'create_task',
        label: 'Llamar para rescatar pedido',
        task_title_template:
          'Rescatar pedido devuelto de {{cliente}} ({{oferta}})',
        message_template:
          'Llamar a {{cliente}} para reagendar entrega de {{variantes}} y evitar perder el envío.',
        task_due_hours: 6,
      },
    ],
  },
  {
    name: 'Post-Entrega y Fidelización VIP',
    badgeText: '2 pasos · Retención',
    description:
      'Agradece al cliente apenas recibe su paquete y registra automáticamente el cierre en el historial del negocio.',
    trigger_event: 'fulfillment_delivered',
    delay_days: 0,
    active: true,
    steps: [
      {
        id: 'rec_del_1',
        type: 'whatsapp_message',
        label: 'Agradecer compra y pedir opinión',
        whatsapp_mode: 'text',
        message_template:
          '¡Gracias por tu compra, {{nombre}}! Confirmamos que ya recibiste {{oferta}} de {{empresa}} ✨. ¿Qué te pareció? Cualquier consulta estamos aquí.',
        auto_send_whatsapp: true,
      },
      {
        id: 'rec_del_2',
        type: 'add_note',
        label: 'Dejar constancia de entrega',
        note_template:
          'Pedido {{oferta}} entregado a {{cliente}}. Mensaje de agradecimiento disparado.',
      },
    ],
  },
  {
    name: 'Reactivación de Recompra (30 días)',
    badgeText: '2 pasos · CPA S/ 0',
    description:
      'Verifica que el cliente tenga WhatsApp y envía una oferta de cliente frecuente a los 30 días de su entrega.',
    trigger_event: 'repurchase_window',
    delay_days: 30,
    active: true,
    steps: [
      {
        id: 'rec_rep_1',
        type: 'condition_check',
        label: 'Verificar teléfono válido',
        condition_rule: 'has_phone',
      },
      {
        id: 'rec_rep_2',
        type: 'whatsapp_message',
        label: 'Enviar beneficio cliente frecuente',
        whatsapp_mode: 'text',
        message_template:
          '¡Hola {{nombre}}! Hace un mes recibiste tu pedido en {{empresa}} 😊. Tenemos novedades y un beneficio exclusivo para clientes frecuentes. ¿Te paso el catálogo?',
        auto_send_whatsapp: true,
      },
    ],
  },
];
