import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  MapPin,
  Plus,
  Trash2,
  UserRound,
  XCircle,
} from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { apiClient } from '../../lib/apiClient';
import { AppointmentStatus } from '../../types/api';

const STATUS_META: Record<
  AppointmentStatus,
  { label: string; className: string }
> = {
  scheduled: {
    label: 'Programada',
    className: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  confirmed: {
    label: 'Confirmada',
    className: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  },
  completed: {
    label: 'Asistió',
    className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  no_show: {
    label: 'No-Show',
    className: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
  cancelled: {
    label: 'Cancelada',
    className: 'bg-slate-800 text-slate-400 border-slate-700',
  },
};

export const AppointmentsPage: React.FC = () => {
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<'all' | AppointmentStatus>(
    'all'
  );
  const [scope, setScope] = useState<'all' | 'me'>('all');
  const [copiedLink, setCopiedLink] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  const [title, setTitle] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [time, setTime] = useState('10:00');
  const [contactId, setContactId] = useState('');
  const [dealId, setDealId] = useState('');
  const [locationOrLink, setLocationOrLink] = useState('');
  const [notes, setNotes] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['appointments', statusFilter, scope],
    queryFn: () =>
      apiClient.getAppointments({
        status: statusFilter,
        assigned_to_user_id: scope === 'me' ? 'me' : undefined,
      }),
  });

  const { data: contactsData } = useQuery({
    queryKey: ['contacts-options'],
    queryFn: () => apiClient.getContacts({ page_size: 100 }),
  });

  const { data: dealsData } = useQuery({
    queryKey: ['deals-options'],
    queryFn: () => apiClient.getDeals({ status: 'open' }),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiClient.createAppointment({
        title,
        starts_at: `${date} ${time}:00`,
        contact_id: contactId || null,
        deal_id: dealId || null,
        location_or_link: locationOrLink || null,
        notes,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['appointments'] });
      setCreateOpen(false);
      setTitle('');
      setContactId('');
      setDealId('');
      setLocationOrLink('');
      setNotes('');
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: AppointmentStatus }) =>
      apiClient.updateAppointmentStatus(id, status),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['appointments'] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteAppointment(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['appointments'] }),
  });

  const bookingUrl = data?.tenant_slug
    ? `${window.location.origin}/book/${data.tenant_slug}`
    : '';

  const handleCopyBooking = () => {
    if (!bookingUrl) return;
    navigator.clipboard.writeText(bookingUrl).catch(() => undefined);
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 1800);
  };

  const appointments = data?.appointments ?? [];
  const summary = data?.summary;

  return (
    <div className="space-y-5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-100">
            Agenda y Control de Citas
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Administra evaluaciones, demos y visitas con control de asistencia (No-Show) y enlace público de reserva.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {bookingUrl && (
            <>
              <button
                type="button"
                onClick={handleCopyBooking}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs text-slate-200"
              >
                {copiedLink ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-indigo-400" />
                )}
                {copiedLink ? 'Link copiado' : 'Copiar link público'}
              </button>
              <a
                href={bookingUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs text-slate-300"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Abrir Booking
              </a>
            </>
          )}
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
          >
            <Plus className="h-4 w-4" />
            Nueva cita
          </button>
        </div>
      </div>

      {/* KPIs */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
            <p className="text-[11px] text-slate-400">Próximas / Activas</p>
            <p className="text-2xl font-bold text-sky-300 mt-1">
              {summary.upcoming}
            </p>
          </div>
          <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
            <p className="text-[11px] text-slate-400">Asistieron</p>
            <p className="text-2xl font-bold text-emerald-400 mt-1">
              {summary.completed}
            </p>
          </div>
          <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
            <p className="text-[11px] text-slate-400">No-Show</p>
            <p className="text-2xl font-bold text-rose-400 mt-1">
              {summary.no_show}
            </p>
          </div>
          <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
            <p className="text-[11px] text-slate-400">Tasa de Asistencia</p>
            <p className="text-2xl font-bold text-indigo-300 mt-1">
              {summary.attendance_rate_pct != null
                ? `${summary.attendance_rate_pct}%`
                : '—'}
            </p>
          </div>
        </div>
      )}

      {/* Filtros */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {(
            [
              { id: 'all', label: 'Todas' },
              { id: 'scheduled', label: 'Programadas' },
              { id: 'confirmed', label: 'Confirmadas' },
              { id: 'completed', label: 'Asistieron' },
              { id: 'no_show', label: 'No-Show' },
              { id: 'cancelled', label: 'Canceladas' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap ${
                statusFilter === f.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-100'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-1">
          <button
            type="button"
            onClick={() => setScope('all')}
            className={`px-3 py-1 rounded-lg text-xs font-medium ${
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
            className={`px-3 py-1 rounded-lg text-xs font-medium ${
              scope === 'me'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Mis citas
          </button>
        </div>
      </div>

      {/* Lista de Citas */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 divide-y divide-slate-800/80">
        {isLoading ? (
          <p className="p-8 text-center text-xs text-slate-400">
            Cargando agenda...
          </p>
        ) : appointments.length === 0 ? (
          <p className="p-10 text-center text-xs text-slate-500">
            No hay citas registradas en esta vista.
          </p>
        ) : (
          appointments.map((apt) => {
            const meta = STATUS_META[apt.status];
            return (
              <div
                key={apt.id}
                className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-slate-800/25"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <CalendarDays className="h-4 w-4 text-indigo-400 shrink-0" />
                    <p className="text-sm font-semibold text-slate-100">
                      {apt.title}
                    </p>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${meta.className}`}
                    >
                      {meta.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 flex-wrap text-xs text-slate-400">
                    <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
                      <Clock className="h-3.5 w-3.5" />
                      {apt.starts_at.slice(0, 16)}
                    </span>
                    {apt.contact_id && apt.contact_name?.trim() && (
                      <Link
                        to={`/contacts/${apt.contact_id}`}
                        className="inline-flex items-center gap-1 text-sky-300 hover:underline"
                      >
                        <UserRound className="h-3 w-3" />
                        {apt.contact_name}
                      </Link>
                    )}
                    {apt.location_or_link && (
                      <span className="inline-flex items-center gap-1 text-slate-300">
                        <MapPin className="h-3 w-3 text-slate-500" />
                        {apt.location_or_link}
                      </span>
                    )}
                    {apt.assigned_to_name && (
                      <span className="text-slate-500">
                        Asesor: {apt.assigned_to_name}
                      </span>
                    )}
                  </div>
                  {apt.notes && (
                    <p className="text-[11px] text-slate-400">{apt.notes}</p>
                  )}
                </div>

                {/* Acciones 1 clic */}
                <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                  {apt.status === 'scheduled' && (
                    <button
                      type="button"
                      onClick={() =>
                        statusMutation.mutate({
                          id: apt.id,
                          status: 'confirmed',
                        })
                      }
                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/25 border border-indigo-500/30"
                    >
                      Confirmar
                    </button>
                  )}
                  {(apt.status === 'scheduled' || apt.status === 'confirmed') && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          statusMutation.mutate({
                            id: apt.id,
                            status: 'completed',
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 border border-emerald-500/30"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Asistió
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          statusMutation.mutate({
                            id: apt.id,
                            status: 'no_show',
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 border border-rose-500/30"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        No-Show
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => deleteMutation.mutate(apt.id)}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Agendar nueva cita"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Asunto / Motivo *
            </label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej. Evaluación facial / Demo comercial / Visita de proyecto"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Fecha *
              </label>
              <input
                required
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Hora *
              </label>
              <input
                required
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Contacto / Cliente
              </label>
              <select
                value={contactId}
                onChange={(e) => setContactId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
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
                Oportunidad vinculada
              </label>
              <select
                value={dealId}
                onChange={(e) => setDealId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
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
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Sede o enlace de videollamada
            </label>
            <input
              value={locationOrLink}
              onChange={(e) => setLocationOrLink(e.target.value)}
              placeholder="Ej. Sede Miraflores o https://meet.google.com/..."
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Notas</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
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
              Agendar cita
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
