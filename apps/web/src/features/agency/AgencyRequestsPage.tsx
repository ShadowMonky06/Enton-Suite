import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clock,
  DollarSign,
  Inbox,
  Send,
  XCircle,
} from 'lucide-react';
import { EmptyState } from '../../components/ui/EmptyState';
import { KpiCard } from '../../components/ui/KpiCard';
import { PanelSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { formatDateShort, formatMoneyFromCents } from '../../lib/formatters';
import { ExtensionRequest, ExtensionRequestStatus } from '../../types/api';

const STATUS_META: Record<
  ExtensionRequestStatus,
  { label: string; variant: 'amber' | 'sky' | 'indigo' | 'emerald' | 'rose' }
> = {
  pending: { label: 'Pendiente', variant: 'amber' },
  in_review: { label: 'En evaluación', variant: 'sky' },
  quoted: { label: 'Cotizada', variant: 'indigo' },
  approved: { label: 'Aprobada y activa', variant: 'emerald' },
  rejected: { label: 'Rechazada', variant: 'rose' },
};

const PRIORITY_META = {
  high: { label: 'Urgente', variant: 'rose' as const },
  medium: { label: 'Media', variant: 'amber' as const },
  low: { label: 'Explorando', variant: 'slate' as const },
};

/**
 * Bandeja de Peticiones de Extensiones y Add-Ons en el Panel de Agencia:
 * permite revisar cada solicitud de cliente, evaluar costos (Setup + Mensualidad),
 * enviar cotización o aprobar y activar en 1 clic.
 */
export const AgencyRequestsPage: React.FC = () => {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [statusFilter, setStatusFilter] = useState<
    ExtensionRequestStatus | 'all'
  >('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Campos de evaluación económica
  const [setupUsd, setSetupUsd] = useState('');
  const [monthlyUsd, setMonthlyUsd] = useState('');
  const [agencyNotes, setAgencyNotes] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['agency-requests', statusFilter],
    queryFn: () => apiClient.getAgencyRequests(statusFilter),
  });

  const requests: ExtensionRequest[] = data?.requests ?? [];

  useEffect(() => {
    if (
      requests.length > 0 &&
      (!selectedId || !requests.some((r) => r.id === selectedId))
    ) {
      setSelectedId(requests[0].id);
    }
  }, [requests, selectedId]);

  const selected = requests.find((r) => r.id === selectedId) ?? null;

  useEffect(() => {
    if (!selected) return;
    setSetupUsd(
      selected.quoted_setup_cents != null
        ? String(selected.quoted_setup_cents / 100)
        : ''
    );
    setMonthlyUsd(
      selected.quoted_monthly_cents != null
        ? String(selected.quoted_monthly_cents / 100)
        : ''
    );
    setAgencyNotes(selected.agency_notes || '');
  }, [selected?.id]);

  const parseCents = (val: string): number | null => {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isNaN(n) || n < 0 ? null : Math.round(n * 100);
  };

  const evaluateMutation = useMutation({
    mutationFn: (nextStatus: ExtensionRequestStatus) =>
      apiClient.patchAgencyRequest(selected!.id, {
        status: nextStatus,
        quoted_setup_cents: parseCents(setupUsd),
        quoted_monthly_cents: parseCents(monthlyUsd),
        agency_notes: agencyNotes.trim(),
      }),
    onSuccess: (_res, nextStatus) => {
      qc.invalidateQueries({ queryKey: ['agency-requests'] });
      toast({
        title:
          nextStatus === 'quoted'
            ? 'Cotización enviada al cliente'
            : nextStatus === 'in_review'
              ? 'Marcada en evaluación'
              : 'Petición cerrada',
        description: `${selected?.tenant_name} · ${selected?.item_name}`,
        variant: nextStatus === 'rejected' ? 'info' : 'success',
      });
    },
  });

  const approveMutation = useMutation({
    mutationFn: () =>
      apiClient.approveAgencyRequest(selected!.id, {
        quoted_setup_cents: parseCents(setupUsd),
        quoted_monthly_cents: parseCents(monthlyUsd),
        agency_notes:
          agencyNotes.trim() || 'Aprobado y activado desde Panel de Agencia.',
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['agency-requests'] });
      qc.invalidateQueries({ queryKey: ['agency-tenants'] });
      toast({
        title: 'Extensión / Add-On aprobado y activado',
        description: `"${selected?.item_name}" ya está activo para ${selected?.tenant_name}.`,
      });
    },
    onError: (err: Error) =>
      toast({
        title: 'No se pudo aprobar',
        description: err.message,
        variant: 'error',
      }),
  });

  const pendingCount = requests.filter(
    (r) => r.status === 'pending' || r.status === 'in_review'
  ).length;
  const quotedCount = requests.filter((r) => r.status === 'quoted').length;
  const approvedCount = requests.filter((r) => r.status === 'approved').length;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
        <KpiCard
          label="Peticiones por Evaluar"
          value={pendingCount}
          accent={pendingCount > 0 ? 'amber' : 'default'}
          sublabel="Pendientes o en revisión técnica"
          icon={<Clock className="h-4 w-4" />}
        />
        <KpiCard
          label="Cotizaciones Enviadas"
          value={quotedCount}
          accent="indigo"
          sublabel="Esperando confirmación del cliente"
          icon={<DollarSign className="h-4 w-4" />}
        />
        <KpiCard
          label="Aprobadas y Activas"
          value={approvedCount}
          valueClassName="text-emerald-400"
          accent="emerald"
          sublabel="Activadas en los clientes"
          icon={<CheckCircle2 className="h-4 w-4" />}
        />
      </div>

      {/* Filtros de estado */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: 'all', label: 'Todas' },
            { id: 'pending', label: 'Pendientes' },
            { id: 'in_review', label: 'En evaluación' },
            { id: 'quoted', label: 'Cotizadas' },
            { id: 'approved', label: 'Aprobadas' },
            { id: 'rejected', label: 'Rechazadas' },
          ] as const
        ).map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={statusFilter === f.id}
            onClick={() => setStatusFilter(f.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              statusFilter === f.id
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-100'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {isLoading ? (
        <PanelSkeleton rows={4} />
      ) : requests.length === 0 ? (
        <EmptyState
          icon={<Inbox className="h-5 w-5" />}
          title="No hay peticiones en este estado"
          description="Cuando un cliente solicite una Extensión o Add-On desde su Catálogo, aparecerá aquí para que evalúes costos y la actives."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Lista Master */}
          <div className="lg:col-span-5 surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 p-3 space-y-2 max-h-[580px] overflow-y-auto">
            {requests.map((r) => {
              const isSelected = r.id === selected?.id;
              const st = STATUS_META[r.status];
              const pr = PRIORITY_META[r.priority];
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedId(r.id)}
                  className={`w-full text-left p-3.5 rounded-xl border transition-colors space-y-1.5 ${
                    isSelected
                      ? 'bg-indigo-500/15 border-indigo-500/40'
                      : 'bg-slate-950/60 border-slate-800/80 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-100 truncate">
                      {r.item_name}
                    </span>
                    <StatusBadge label={st.label} variant={st.variant} />
                  </div>
                  <p className="text-[11px] text-indigo-300 font-medium truncate">
                    {r.tenant_name} · {r.requested_by_name}
                  </p>
                  <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                    <StatusBadge label={pr.label} variant={pr.variant} />
                    <span>{formatDateShort(r.created_at)}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Panel Detail: Evaluación de Costos + Activación */}
          <div className="lg:col-span-7 surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 p-5 space-y-5">
            {selected && (
              <>
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-800">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <StatusBadge
                        label={
                          selected.item_type === 'extension'
                            ? 'Extensión'
                            : 'Add-On Independiente'
                        }
                        variant={
                          selected.item_type === 'extension' ? 'indigo' : 'sky'
                        }
                      />
                      <StatusBadge
                        label={STATUS_META[selected.status].label}
                        variant={STATUS_META[selected.status].variant}
                        dot
                      />
                    </div>
                    <h2 className="text-base font-semibold text-slate-100 mt-2">
                      {selected.item_name} — {selected.tenant_name}
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Solicitado por {selected.requested_by_name} el{' '}
                      {formatDateShort(selected.created_at)} · Plan actual:{' '}
                      {selected.tenant_plan || 'Pro'}
                    </p>
                  </div>
                </div>

                {/* Mensaje del cliente */}
                <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Detalle / Necesidad del cliente
                  </p>
                  <p className="text-xs text-slate-200 leading-relaxed">
                    {selected.client_notes ||
                      'El cliente solicitó evaluar costos y alcance para activar este módulo.'}
                  </p>
                </div>

                {/* Evaluación Económica */}
                <div className="space-y-3">
                  <p className="text-xs font-semibold text-slate-200">
                    Evaluación de Costos y Propuesta ({selected.currency})
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="req-setup"
                        className="block text-[11px] text-slate-400 mb-1"
                      >
                        Costo de Implementación / Setup ({selected.currency})
                      </label>
                      <input
                        id="req-setup"
                        type="number"
                        step="1"
                        min={0}
                        value={setupUsd}
                        onChange={(e) => setSetupUsd(e.target.value)}
                        placeholder="Ej. 350"
                        className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="req-monthly"
                        className="block text-[11px] text-slate-400 mb-1"
                      >
                        Suscripción Mensual ({selected.currency}/mes)
                      </label>
                      <input
                        id="req-monthly"
                        type="number"
                        step="1"
                        min={0}
                        value={monthlyUsd}
                        onChange={(e) => setMonthlyUsd(e.target.value)}
                        placeholder="Ej. 99"
                        className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="req-agency-notes"
                      className="block text-[11px] text-slate-400 mb-1"
                    >
                      Notas de propuesta / alcance (visible para el cliente)
                    </label>
                    <textarea
                      id="req-agency-notes"
                      rows={3}
                      value={agencyNotes}
                      onChange={(e) => setAgencyNotes(e.target.value)}
                      placeholder="Detalla qué incluye la activación, tiempos estimados y condiciones..."
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                    />
                  </div>
                </div>

                {/* Resumen de cotización actual si existe */}
                {(selected.quoted_setup_cents != null ||
                  selected.quoted_monthly_cents != null) && (
                  <p className="text-[11px] text-slate-400 tabular-nums">
                    Última cotización guardada:{' '}
                    <strong className="text-slate-200">
                      Setup{' '}
                      {formatMoneyFromCents(
                        selected.quoted_setup_cents ?? 0,
                        selected.currency
                      )}{' '}
                      +{' '}
                      {formatMoneyFromCents(
                        selected.quoted_monthly_cents ?? 0,
                        selected.currency
                      )}
                      /mes
                    </strong>
                  </p>
                )}

                {/* Botones de acción de Agencia */}
                {selected.status !== 'approved' ? (
                  <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={evaluateMutation.isPending}
                        onClick={() => evaluateMutation.mutate('in_review')}
                        className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200"
                      >
                        Marcar en evaluación
                      </button>
                      <button
                        type="button"
                        disabled={evaluateMutation.isPending}
                        onClick={() => evaluateMutation.mutate('quoted')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-xs font-semibold text-indigo-300"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Enviar cotización
                      </button>
                      <button
                        type="button"
                        disabled={evaluateMutation.isPending}
                        onClick={() => evaluateMutation.mutate('rejected')}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-xs font-medium text-rose-300"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Rechazar
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={approveMutation.isPending}
                      onClick={() => approveMutation.mutate()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white shadow-sm"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {approveMutation.isPending
                        ? 'Activando...'
                        : 'Aprobar y Activar'}
                    </button>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    Esta solicitud ya fue aprobada y activada en la cuenta de{' '}
                    <strong>{selected.tenant_name}</strong>.
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
