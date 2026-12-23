import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  CheckCircle2,
  Circle,
  Clock,
  Handshake,
  Plus,
  Trash2,
  UserRound,
} from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../lib/apiClient';
import { formatDateShort } from '../../lib/formatters';
import { TaskPriority } from '../../types/api';

type Bucket = 'pending' | 'overdue' | 'today' | 'upcoming' | 'completed';

const BUCKETS: Array<{ id: Bucket; label: string }> = [
  { id: 'pending', label: 'Pendientes' },
  { id: 'overdue', label: 'Vencidas' },
  { id: 'today', label: 'Hoy' },
  { id: 'upcoming', label: 'Próximas' },
  { id: 'completed', label: 'Completadas' },
];

export const TasksPage: React.FC = () => {
  const qc = useQueryClient();
  const { activeTenant } = useAuth();
  const showCompanies = (activeTenant?.business_model ?? 'B2C') !== 'B2C';
  const [bucket, setBucket] = useState<Bucket>('pending');
  const [scope, setScope] = useState<'all' | 'me'>('all');
  const [createOpen, setCreateOpen] = useState(false);

  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [dueAt, setDueAt] = useState(new Date().toISOString().slice(0, 10));
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [contactId, setContactId] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [dealId, setDealId] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['tasks', bucket, scope],
    queryFn: () =>
      apiClient.getActivities({
        view: scope === 'me' ? 'my_tasks' : 'tasks',
        bucket,
      }),
  });

  const { data: contactsData } = useQuery({
    queryKey: ['contacts-options'],
    queryFn: () => apiClient.getContacts({ page_size: 100 }),
  });

  const { data: companiesData } = useQuery({
    queryKey: ['companies-options'],
    queryFn: () => apiClient.getCompanies({ page_size: 100 }),
    enabled: showCompanies,
  });

  const { data: dealsData } = useQuery({
    queryKey: ['deals-options'],
    queryFn: () => apiClient.getDeals({ status: 'open' }),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiClient.createActivity({
        type: 'task',
        title,
        body,
        due_at: dueAt || null,
        priority,
        contact_id: contactId || null,
        company_id: companyId || null,
        deal_id: dealId || null,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      setCreateOpen(false);
      setTitle('');
      setBody('');
      setContactId('');
      setCompanyId('');
      setDealId('');
    },
  });

  const toggleMutation = useMutation({
    mutationFn: (id: string) => apiClient.toggleActivityComplete(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteActivity(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    },
  });

  const tasks = data?.activities ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-100">
            Tareas y Seguimiento Comercial
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Mantén cada lead y oportunidad con un próximo paso claro y fecha límite.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
        >
          <Plus className="h-4 w-4" />
          Nueva tarea
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {BUCKETS.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => setBucket(b.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors ${
                bucket === b.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-100'
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>

        <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-1">
          <button
            type="button"
            onClick={() => setScope('all')}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
              scope === 'all'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Todo el equipo
          </button>
          <button
            type="button"
            onClick={() => setScope('me')}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
              scope === 'me'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Mis tareas
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 divide-y divide-slate-800/80">
        {isLoading ? (
          <p className="p-8 text-center text-xs text-slate-400">
            Cargando tareas...
          </p>
        ) : tasks.length === 0 ? (
          <p className="p-10 text-center text-xs text-slate-500">
            Sin tareas en esta vista.
          </p>
        ) : (
          tasks.map((t) => {
            const isDone = Boolean(t.completed_at);
            return (
              <div
                key={t.id}
                className="p-4 flex items-start justify-between gap-3 hover:bg-slate-800/25"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => toggleMutation.mutate(t.id)}
                    className="mt-0.5 text-slate-400 hover:text-emerald-400"
                  >
                    {isDone ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <Circle className="h-4 w-4" />
                    )}
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p
                        className={`text-sm font-medium ${
                          isDone ? 'line-through text-slate-500' : 'text-slate-100'
                        }`}
                      >
                        {t.title}
                      </p>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                          t.priority === 'high'
                            ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                            : t.priority === 'medium'
                              ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                              : 'bg-slate-800 text-slate-400 border-slate-700'
                        }`}
                      >
                        {t.priority === 'high'
                          ? 'Alta'
                          : t.priority === 'medium'
                            ? 'Media'
                            : 'Baja'}
                      </span>
                    </div>
                    {t.body && (
                      <p className="text-xs text-slate-400 mt-1">{t.body}</p>
                    )}
                    <div className="mt-2 flex items-center gap-3 flex-wrap text-[11px] text-slate-400">
                      {t.due_at && (
                        <span className="inline-flex items-center gap-1 text-amber-400">
                          <Clock className="h-3 w-3" />
                          {formatDateShort(t.due_at)}
                        </span>
                      )}
                      {t.contact_id && t.contact_name?.trim() && (
                        <Link
                          to={`/contacts/${t.contact_id}`}
                          className="inline-flex items-center gap-1 text-sky-300 hover:underline"
                        >
                          <UserRound className="h-3 w-3" />
                          {t.contact_name}
                        </Link>
                      )}
                      {t.company_id && t.company_name && (
                        <Link
                          to={`/companies/${t.company_id}`}
                          className="inline-flex items-center gap-1 text-indigo-300 hover:underline"
                        >
                          <Building2 className="h-3 w-3" />
                          {t.company_name}
                        </Link>
                      )}
                      {t.deal_id && t.deal_title && (
                        <Link
                          to={`/deals/${t.deal_id}`}
                          className="inline-flex items-center gap-1 text-emerald-300 hover:underline"
                        >
                          <Handshake className="h-3 w-3" />
                          {t.deal_title}
                        </Link>
                      )}
                      {t.assigned_to_name && (
                        <span className="text-slate-500">
                          Asignada a: {t.assigned_to_name}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => deleteMutation.mutate(t.id)}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Nueva tarea de seguimiento"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-xs text-slate-400 mb-1">Asunto *</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej. Llamar al gerente financiero para validar orden de compra"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Notas</label>
            <textarea
              rows={2}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Vencimiento
              </label>
              <input
                type="date"
                value={dueAt}
                onChange={(e) => setDueAt(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Prioridad
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              >
                <option value="low">Baja</option>
                <option value="medium">Media</option>
                <option value="high">Alta</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Contacto / Cliente (opcional)
              </label>
              <select
                value={contactId}
                onChange={(e) => setContactId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              >
                <option value="">Ninguno</option>
                {(contactsData?.contacts ?? []).map((ct) => (
                  <option key={ct.id} value={ct.id}>
                    {ct.first_name} {ct.last_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Oportunidad (opcional)
              </label>
              <select
                value={dealId}
                onChange={(e) => setDealId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              >
                <option value="">Ninguna</option>
                {(dealsData?.deals ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {showCompanies && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Empresa (opcional)
              </label>
              <select
                value={companyId}
                onChange={(e) => setCompanyId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              >
                <option value="">Ninguna</option>
                {(companiesData?.companies ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              Crear tarea
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
