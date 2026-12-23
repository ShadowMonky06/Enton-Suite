import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Circle,
  Clock,
  Plus,
  Trash2,
} from 'lucide-react';
import { apiClient } from '../../lib/apiClient';
import {
  ACTIVITY_TYPE_META,
  formatDateShort,
  formatDateTime,
} from '../../lib/formatters';
import { Activity, ActivityType, TaskPriority } from '../../types/api';

interface ActivityTimelineProps {
  activities: Activity[];
  companyId?: string | null;
  contactId?: string | null;
  dealId?: string | null;
  invalidateKeys: Array<readonly unknown[]>;
}

export const ActivityTimeline: React.FC<ActivityTimelineProps> = ({
  activities,
  companyId,
  contactId,
  dealId,
  invalidateKeys,
}) => {
  const qc = useQueryClient();
  const [type, setType] = useState<Exclude<ActivityType, 'system_event'>>('note');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');

  const invalidateAll = () => {
    invalidateKeys.forEach((key) => qc.invalidateQueries({ queryKey: [...key] }));
    qc.invalidateQueries({ queryKey: ['tasks'] });
    qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
  };

  const createMutation = useMutation({
    mutationFn: () =>
      apiClient.createActivity({
        type,
        title,
        body,
        due_at: type === 'task' && dueAt ? dueAt : null,
        priority,
        company_id: companyId ?? null,
        contact_id: contactId ?? null,
        deal_id: dealId ?? null,
      }),
    onSuccess: () => {
      setTitle('');
      setBody('');
      setDueAt('');
      invalidateAll();
    },
  });

  const toggleMutation = useMutation({
    mutationFn: (id: string) => apiClient.toggleActivityComplete(id),
    onSuccess: invalidateAll,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteActivity(id),
    onSuccess: invalidateAll,
  });

  return (
    <div className="space-y-4">
      {/* Compositor rápido */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return;
          createMutation.mutate();
        }}
        className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-3"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            ['note', 'call', 'meeting', 'whatsapp', 'email', 'task'] as const
          ).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setType(t)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                type === t
                  ? 'bg-indigo-600 text-white border-indigo-500'
                  : 'bg-slate-950/70 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              {ACTIVITY_TYPE_META[t].label}
            </button>
          ))}
        </div>

        <input
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={
            type === 'task'
              ? 'Ej. Enviar propuesta revisada al comité de compras...'
              : 'Asunto o resumen de la interacción...'
          }
          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
        />

        <textarea
          rows={2}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Detalles, acuerdos o próximos pasos (opcional)..."
          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
        />

        {type === 'task' && (
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Fecha de vencimiento
              </label>
              <input
                type="date"
                value={dueAt}
                onChange={(e) => setDueAt(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Prioridad
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                <option value="low">Baja</option>
                <option value="medium">Media</option>
                <option value="high">Alta</option>
              </select>
            </div>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={createMutation.isPending}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            {type === 'task' ? 'Agendar tarea' : 'Registrar actividad'}
          </button>
        </div>
      </form>

      {/* Lista cronológica */}
      <div className="space-y-2.5">
        {activities.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-8 rounded-2xl border border-dashed border-slate-800">
            Aún no hay actividades registradas.
          </p>
        ) : (
          activities.map((a) => {
            const meta = ACTIVITY_TYPE_META[a.type];
            const isTask = a.type === 'task';
            const isDone = Boolean(a.completed_at);

            return (
              <div
                key={a.id}
                className="p-3.5 rounded-2xl border border-slate-800/90 bg-slate-900/60 flex items-start gap-3"
              >
                {isTask && (
                  <button
                    type="button"
                    onClick={() => toggleMutation.mutate(a.id)}
                    className="mt-0.5 text-slate-400 hover:text-emerald-400 transition-colors"
                    title={isDone ? 'Reabrir tarea' : 'Marcar como completada'}
                  >
                    {isDone ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <Circle className="h-4 w-4" />
                    )}
                  </button>
                )}

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${meta.accent}`}
                      >
                        {meta.label}
                      </span>
                      <p
                        className={`text-xs font-semibold ${
                          isTask && isDone
                            ? 'line-through text-slate-500'
                            : 'text-slate-100'
                        }`}
                      >
                        {a.title}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-slate-500">
                        {formatDateTime(a.created_at)}
                      </span>
                      {a.type !== 'system_event' && (
                        <button
                          type="button"
                          onClick={() => deleteMutation.mutate(a.id)}
                          className="p-1 rounded-md text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                          title="Eliminar"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {a.body && (
                    <p className="text-xs text-slate-300 mt-1.5 whitespace-pre-wrap">
                      {a.body}
                    </p>
                  )}

                  <div className="mt-2 flex items-center gap-3 flex-wrap text-[11px] text-slate-500">
                    {a.actor_name && <span>Por {a.actor_name}</span>}
                    {a.contact_name?.trim() && (
                      <span>· Contacto: {a.contact_name}</span>
                    )}
                    {a.deal_title && <span>· Negocio: {a.deal_title}</span>}
                    {isTask && a.due_at && (
                      <span className="inline-flex items-center gap-1 text-amber-400">
                        <Clock className="h-3 w-3" />
                        Vence: {formatDateShort(a.due_at)}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
