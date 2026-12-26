import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Layers,
  Puzzle,
  Send,
  Sparkles,
} from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { PanelSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { formatDateShort, formatMoneyFromCents } from '../../lib/formatters';
import { CatalogExtensionItem, ExtensionRequest } from '../../types/api';

const REQUEST_STATUS_BADGE: Record<
  ExtensionRequest['status'],
  { label: string; variant: 'amber' | 'sky' | 'indigo' | 'emerald' | 'rose' }
> = {
  pending: { label: 'Petición enviada · Pendiente', variant: 'amber' },
  in_review: { label: 'En evaluación por Agencia', variant: 'sky' },
  quoted: { label: 'Cotización recibida', variant: 'indigo' },
  approved: { label: 'Aprobada y activa', variant: 'emerald' },
  rejected: { label: 'Cerrada / No aprobada', variant: 'rose' },
};

export const ExtensionsCatalogPage: React.FC = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [selectedItem, setSelectedItem] = useState<CatalogExtensionItem | null>(
    null
  );
  const [notes, setNotes] = useState('');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [filterType, setFilterType] = useState<'all' | 'extension' | 'addon'>(
    'all'
  );

  const { data, isLoading } = useQuery({
    queryKey: ['extensions-catalog'],
    queryFn: apiClient.getExtensionsCatalog,
  });

  const requestMutation = useMutation({
    mutationFn: () =>
      apiClient.createExtensionRequest({
        item_id: selectedItem!.id,
        client_notes: notes,
        priority,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['extensions-catalog'] });
      toast({
        title: 'Petición enviada a la Agencia',
        description: `Tu solicitud para "${selectedItem?.name}" ya está en evaluación de costos y activación.`,
      });
      setSelectedItem(null);
      setNotes('');
      setPriority('medium');
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo enviar la solicitud',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const items = data?.items ?? [];
  const extensions = items.filter((i) => i.item_type === 'extension');
  const addons = items.filter((i) => i.item_type === 'addon');
  const requests = data?.requests ?? [];

  const renderCard = (item: CatalogExtensionItem) => {
    const req = item.latest_request;
    const hasOpenReq =
      req &&
      (req.status === 'pending' ||
        req.status === 'in_review' ||
        req.status === 'quoted');

    const openRoute =
      item.id === 'ext_entongrowth'
        ? '/growth/overview'
        : item.id === 'addon_profitability'
          ? '/profitability'
          : item.id === 'addon_appointments'
            ? '/appointments'
            : item.id === 'addon_catalog'
              ? '/catalog'
              : item.id === 'addon_companies'
                ? '/companies'
                : null;

    return (
      <article
        key={item.id}
        className={`surface-card rounded-2xl border p-5 flex flex-col justify-between gap-4 bg-slate-900/85 transition-colors ${
          item.is_active
            ? 'border-emerald-500/35'
            : hasOpenReq
              ? 'border-indigo-500/40'
              : 'border-slate-800/90 hover:border-slate-700'
        }`}
      >
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <StatusBadge
                label={
                  item.item_type === 'extension'
                    ? 'Extensión'
                    : 'Add-On Independiente'
                }
                variant={item.item_type === 'extension' ? 'indigo' : 'sky'}
              />
              <StatusBadge label={item.category} variant="slate" />
            </div>

            {item.is_active ? (
              <StatusBadge
                label="Activo"
                variant="emerald"
                dot
              />
            ) : req ? (
              <StatusBadge
                label={REQUEST_STATUS_BADGE[req.status].label}
                variant={REQUEST_STATUS_BADGE[req.status].variant}
              />
            ) : null}
          </div>

          <div>
            <h3 className="text-base font-semibold text-slate-100">
              {item.name}
            </h3>
            <p className="text-xs text-indigo-300 mt-0.5 font-medium">
              {item.tagline}
            </p>
            <p className="text-xs text-slate-400 mt-2 leading-relaxed">
              {item.description}
            </p>
          </div>

          <ul className="space-y-1.5 pt-1">
            {item.highlights.map((h) => (
              <li
                key={h}
                className="flex items-start gap-2 text-[11px] text-slate-300"
              >
                <CheckCircle2
                  className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{h}</span>
              </li>
            ))}
          </ul>

          {/* Si la Agencia ya cotizó costos, mostrarlos transparentemente al cliente */}
          {req && req.status === 'quoted' && (
            <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 space-y-1">
              <p className="text-[11px] font-semibold text-indigo-200">
                Propuesta económica de tu Agencia
              </p>
              <div className="flex flex-wrap gap-3 text-xs tabular-nums text-slate-100">
                {req.quoted_setup_cents != null && (
                  <span>
                    Setup:{' '}
                    <strong>
                      {formatMoneyFromCents(
                        req.quoted_setup_cents,
                        req.currency
                      )}
                    </strong>
                  </span>
                )}
                {req.quoted_monthly_cents != null && (
                  <span>
                    Mensual:{' '}
                    <strong>
                      {formatMoneyFromCents(
                        req.quoted_monthly_cents,
                        req.currency
                      )}
                      /mes
                    </strong>
                  </span>
                )}
              </div>
              {req.agency_notes && (
                <p className="text-[11px] text-slate-300 mt-1">
                  {req.agency_notes}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500">
            {item.suggested_tier}
          </span>

          {item.is_active ? (
            openRoute ? (
              <Link
                to={openRoute}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/35 text-xs font-semibold text-emerald-300 transition-colors"
              >
                Abrir módulo
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            ) : (
              <StatusBadge label="Incluido en tu cuenta" variant="emerald" />
            )
          ) : hasOpenReq ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-300">
              <Clock className="h-3.5 w-3.5" />
              En evaluación
            </span>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSelectedItem(item);
                setNotes('');
                setPriority('medium');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition-colors"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              Solicitar evaluación
            </button>
          )}
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg sm:text-xl font-semibold text-slate-100 tracking-tight flex items-center gap-2">
            <Puzzle className="h-5 w-5 text-indigo-400" aria-hidden="true" />
            Catálogo de Extensiones y Add-Ons
          </h1>
          <p className="text-xs text-slate-400 mt-1 max-w-2xl">
            Elige extensiones completas (como <strong>EntonGrowth</strong>) o módulos independientes (como <strong>Rentabilidad</strong> sin activar EntonGrowth). Cada solicitud se envía al Panel de Agencia para evaluar costos, alcance y activación.
          </p>
        </div>

        <div
          role="group"
          aria-label="Filtrar catálogo"
          className="flex items-center gap-1 p-1 rounded-xl bg-slate-900 border border-slate-800 self-start overflow-x-auto no-scrollbar max-w-full"
        >
          {(
            [
              { id: 'all', label: `Todo (${items.length})` },
              { id: 'extension', label: `Extensiones (${extensions.length})` },
              { id: 'addon', label: `Add-Ons (${addons.length})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filterType === f.id}
              onClick={() => setFilterType(f.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                filterType === f.id
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <PanelSkeleton rows={5} />
      ) : (
        <>
          {(filterType === 'all' || filterType === 'extension') && (
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <Sparkles
                  className="h-4 w-4 text-indigo-400"
                  aria-hidden="true"
                />
                <h2 className="text-sm font-semibold text-slate-100">
                  Extensiones Oficiales de Enton Suite
                </h2>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {extensions.map(renderCard)}
              </div>
            </section>
          )}

          {(filterType === 'all' || filterType === 'addon') && (
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <Layers
                  className="h-4 w-4 text-sky-400"
                  aria-hidden="true"
                />
                <h2 className="text-sm font-semibold text-slate-100">
                  Add-Ons Independientes (Módulos sueltos sin requerir Extensión)
                </h2>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {addons.map(renderCard)}
              </div>
            </section>
          )}

          {/* Historial de peticiones del cliente */}
          {requests.length > 0 && (
            <section className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-100">
                  Mis Peticiones y Evaluaciones ({requests.length})
                </h2>
              </div>
              <div className="divide-y divide-slate-800/70">
                {requests.map((r) => (
                  <div
                    key={r.id}
                    className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-slate-100">
                          {r.item_name}
                        </span>
                        <StatusBadge
                          label={REQUEST_STATUS_BADGE[r.status].label}
                          variant={REQUEST_STATUS_BADGE[r.status].variant}
                        />
                        <span className="text-[11px] text-slate-500">
                          Enviada {formatDateShort(r.created_at)}
                        </span>
                      </div>
                      {r.client_notes && (
                        <p className="text-xs text-slate-400">
                          Tu comentario: {r.client_notes}
                        </p>
                      )}
                      {r.agency_notes && (
                        <p className="text-xs text-indigo-300">
                          Respuesta Agencia: {r.agency_notes}
                        </p>
                      )}
                    </div>

                    {(r.quoted_setup_cents != null ||
                      r.quoted_monthly_cents != null) && (
                      <div className="text-right shrink-0 text-xs tabular-nums">
                        {r.quoted_setup_cents != null && (
                          <p className="text-slate-300">
                            Setup:{' '}
                            <strong>
                              {formatMoneyFromCents(
                                r.quoted_setup_cents,
                                r.currency
                              )}
                            </strong>
                          </p>
                        )}
                        {r.quoted_monthly_cents != null && (
                          <p className="text-emerald-400 font-semibold">
                            {formatMoneyFromCents(
                              r.quoted_monthly_cents,
                              r.currency
                            )}
                            /mes
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {/* Modal Solicitar Evaluación */}
      <Modal
        open={Boolean(selectedItem)}
        onClose={() => setSelectedItem(null)}
        title={`Solicitar evaluación · ${selectedItem?.name ?? ''}`}
        subtitle="Tu solicitud llegará al Panel de Agencia para evaluar costos, alcance y fecha de activación. No realiza ningún cargo automático."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            requestMutation.mutate();
          }}
          className="space-y-4"
        >
          <div>
            <label
              htmlFor="ext-req-priority"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Prioridad para tu negocio
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'low', label: 'Explorando' },
                  { id: 'medium', label: 'Este mes' },
                  { id: 'high', label: 'Urgente' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={priority === p.id}
                  onClick={() => setPriority(p.id)}
                  className={`py-2 px-3 rounded-lg text-xs font-medium border transition-colors ${
                    priority === p.id
                      ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-300'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="ext-req-notes"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Cuéntanos tu objetivo o volumen aproximado (opcional)
            </label>
            <textarea
              id="ext-req-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ej. Queremos medir nuestras campañas de Meta y TikTok junto con nuestros cierres de WhatsApp..."
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setSelectedItem(null)}
              className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={requestMutation.isPending}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
            >
              <Send className="h-3.5 w-3.5" />
              {requestMutation.isPending
                ? 'Enviando...'
                : 'Enviar petición a Agencia'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
