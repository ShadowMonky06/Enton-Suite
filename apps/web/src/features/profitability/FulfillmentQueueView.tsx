import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Download,
  GitBranch,
  Link2,
  PackageCheck,
  RotateCcw,
  Search,
  Sparkles,
  Truck,
  Undo2,
} from 'lucide-react';
import { ContactWhatsAppButton } from '../../components/common/ContactWhatsAppButton';
import { EmptyState } from '../../components/ui/EmptyState';
import { KpiCard } from '../../components/ui/KpiCard';
import { Modal } from '../../components/ui/Modal';
import { KpiGridSkeleton, PanelSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import {
  formatDateTime,
  formatMoneyFromCents,
  getContactWhatsAppDisplay,
} from '../../lib/formatters';
import {
  FulfillmentItem,
  FulfillmentStatus,
  PaymentMethod,
  ProfitabilityTaxConfig,
} from '../../types/api';

const PAYMENT_METHODS: Array<{ id: PaymentMethod; label: string }> = [
  { id: 'CASH', label: 'Efectivo / Courier COD' },
  { id: 'YAPE_PLIN', label: 'Yape / Plin' },
  { id: 'TRANSFER', label: 'Transferencia bancaria' },
  { id: 'CARD', label: 'Tarjeta / POS' },
  { id: 'LINK', label: 'Link de pago' },
  { id: 'OTHER', label: 'Otro' },
];

function exportDispatchCsv(items: FulfillmentItem[], currency: string) {
  const esc = (v: string | number | null | undefined) => {
    const s = String(v ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };
  const headers = [
    'Pedido',
    'Estado',
    'Cliente',
    'Telefono',
    'Ciudad',
    'Oferta',
    'Variantes (SKU)',
    `Total (${currency})`,
    `Abonado (${currency})`,
    `Saldo COD (${currency})`,
    'Asesor',
    'Fecha cierre',
  ];
  const rows = items.map((i) => {
    const waDisp = getContactWhatsAppDisplay(
      {
        phone: i.contact_phone,
        whatsapp_username: i.contact_whatsapp_username,
        whatsapp_bsuid: i.contact_whatsapp_bsuid,
      },
      currency
    );
    return [
      i.deal_title,
      STATUS_BADGE[i.fulfillment_status].label,
      i.contact_name || '',
      waDisp.canOpenWhatsApp ? waDisp.label : i.contact_phone || '',
      i.contact_city || '',
      `${i.quantity_packs}x ${i.offer_name}`,
      i.variants
        .map((v) => `${v.quantity}x ${v.product_name} ${v.variant_label} (${v.sku})`)
        .join(' | '),
      (i.gross_revenue_cents / 100).toFixed(2),
      ((i.paid_cents ?? 0) / 100).toFixed(2),
      ((i.balance_due_cents ?? i.gross_revenue_cents) / 100).toFixed(2),
      i.owner_name || '',
      i.sold_at,
    ];
  });
  const csv = [
    headers.map(esc).join(','),
    ...rows.map((r) => r.map(esc).join(',')),
  ].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `hoja-despacho-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

const RETURN_REASONS = [
  'Rechazó contraentrega',
  'No contestó al courier',
  'Dirección incorrecta / incompleta',
  'Pidió cancelar antes del envío',
  'Cambio de talla / producto',
  'Otro',
];

const STATUS_BADGE: Record<
  FulfillmentStatus,
  { label: string; variant: 'amber' | 'sky' | 'emerald' | 'rose' }
> = {
  pending: { label: 'Por despachar', variant: 'amber' },
  shipped: { label: 'En camino', variant: 'sky' },
  delivered: { label: 'Entregado', variant: 'emerald' },
  returned: { label: 'Devuelto', variant: 'rose' },
};

interface FulfillmentQueueViewProps {
  currency: string;
  taxConfig: ProfitabilityTaxConfig;
  onOpenTaxModal: () => void;
}

export const FulfillmentQueueView: React.FC<FulfillmentQueueViewProps> = ({
  currency,
  taxConfig,
  onOpenTaxModal,
}) => {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();
  const canManage =
    user?.role === 'AGENCY_ADMIN' || user?.role === 'CLIENT_OWNER';

  const [statusFilter, setStatusFilter] = useState<
    'all' | 'delivered_unpaid' | FulfillmentStatus
  >('all');
  const [q, setQ] = useState('');
  const [returningItem, setReturningItem] = useState<FulfillmentItem | null>(
    null
  );
  const [returnLoss, setReturnLoss] = useState('12');
  const [returnReason, setReturnReason] = useState(RETURN_REASONS[0]);

  const [collectingItem, setCollectingItem] = useState<FulfillmentItem | null>(
    null
  );
  const [collectAmount, setCollectAmount] = useState('');
  const [collectMethod, setCollectMethod] = useState<PaymentMethod>('CASH');
  const [collectRef, setCollectRef] = useState('');
  const [collectNotes, setCollectNotes] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['profitability-fulfillment', statusFilter, q],
    queryFn: () =>
      apiClient.getProfitabilityFulfillment({
        status: statusFilter,
        q: q.trim() || undefined,
      }),
  });

  const transitionMutation = useMutation({
    mutationFn: ({
      saleId,
      status,
      returnLossCents,
      reason,
    }: {
      saleId: string;
      status: FulfillmentStatus;
      returnLossCents?: number;
      reason?: string | null;
    }) =>
      apiClient.patchProfitabilityFulfillment(saleId, {
        status,
        return_shipping_loss_cents: returnLossCents,
        return_reason: reason,
      }),
    onSuccess: (res) => {
      setReturningItem(null);
      qc.invalidateQueries({ queryKey: ['profitability-fulfillment'] });
      qc.invalidateQueries({ queryKey: ['profitability-overview'] });
      qc.invalidateQueries({ queryKey: ['profitability-products'] });
      qc.invalidateQueries({ queryKey: ['growth-capi'] });

      if (res.fulfillment_status === 'returned') {
        toast({
          title: 'Pedido marcado como Devuelto',
          description: res.stock_restored
            ? 'Stock devuelto automáticamente a cada variante y flete perdido registrado.'
            : 'Registrado en métricas de devolución.',
          variant: 'info',
        });
      } else if (res.fulfillment_status === 'delivered') {
        toast({
          title: 'Entrega confirmada',
          description: res.capi_dispatched_now
            ? 'Venta consolidada en Rentabilidad + evento Meta CAPI Purchase enviado.'
            : 'Venta consolidada en Rentabilidad real.',
          variant: 'success',
        });
      } else {
        toast({
          title:
            res.fulfillment_status === 'shipped'
              ? 'Pedido marcado En camino'
              : 'Estado de entrega actualizado',
        });
      }
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo actualizar la entrega',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const toggleAutoDeliverMutation = useMutation({
    mutationFn: (nextAutoDeliver: boolean) =>
      apiClient.patchProfitabilityConfig({
        auto_deliver_on_won: nextAutoDeliver,
      }),
    onSuccess: (_res, nextAuto) => {
      qc.invalidateQueries({ queryKey: ['profitability-config'] });
      qc.invalidateQueries({ queryKey: ['profitability-fulfillment'] });
      qc.invalidateQueries({ queryKey: ['profitability-overview'] });
      toast({
        title: nextAuto
          ? 'Entrega inmediata al ganar activada'
          : 'Cola de despachos y contraentrega activada',
        description: nextAuto
          ? 'Los nuevos cierres Ganados se marcarán Entregados automáticamente.'
          : 'Los nuevos cierres Ganados entrarán como "Por despachar" hasta confirmar entrega.',
      });
    },
  });

  const collectMutation = useMutation({
    mutationFn: ({
      saleId,
      amountCents,
      method,
      reference,
      notes,
    }: {
      saleId: string;
      amountCents: number;
      method: PaymentMethod;
      reference?: string | null;
      notes?: string;
    }) =>
      apiClient.collectFulfillmentPayment(saleId, {
        amount_cents: amountCents,
        payment_method: method,
        reference_code: reference,
        notes,
      }),
    onSuccess: (res) => {
      setCollectingItem(null);
      qc.invalidateQueries({ queryKey: ['profitability-fulfillment'] });
      qc.invalidateQueries({ queryKey: ['report-daily'] });
      toast({
        title:
          res.balance_due_cents === 0
            ? 'Cobro COD rendido por completo'
            : 'Abono registrado en caja',
        description:
          res.balance_due_cents === 0
            ? 'Este pedido ya quedó conciliado sin saldo pendiente.'
            : `Saldo restante: ${formatMoneyFromCents(
                res.balance_due_cents,
                currency
              )}`,
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo registrar el cobro',
        description: err.message,
        variant: 'error',
      });
    },
  });

  if (isLoading || !data) {
    return (
      <div className="space-y-4">
        <KpiGridSkeleton count={4} />
        <PanelSkeleton rows={5} />
      </div>
    );
  }

  const { counts, items } = data;
  const autoDeliver = taxConfig.auto_deliver_on_won ?? true;
  const capiOnDelivered = taxConfig.capi_purchase_trigger === 'on_delivered';

  return (
    <div className="space-y-5">
      {/* Banner de modo operativo (1 clic para alternar entre entrega inmediata vs despachos COD) */}
      <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/85 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
              <Truck className="h-4 w-4 text-indigo-400" />
              Cola de Entregas y Devoluciones (1 clic)
            </h2>
            <StatusBadge
              label={
                autoDeliver
                  ? 'Modo: Entregado al ganar'
                  : 'Modo: Despachos / Contraentrega'
              }
              variant={autoDeliver ? 'slate' : 'sky'}
            />
            {capiOnDelivered && (
              <StatusBadge
                label="Meta CAPI Purchase: solo al entregar"
                variant="emerald"
              />
            )}
          </div>
          <p className="text-xs text-slate-400">
            Solo los pedidos <strong>Entregados</strong> suman a tu utilidad real. Si un cliente rechaza o devuelve, en 1 clic{' '}
            <strong className="text-emerald-300">
              devolvemos el stock a cada variante exacta
            </strong>{' '}
            y medimos la tasa de entrega real por anuncio.
          </p>
        </div>

        {canManage && (
          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              disabled={toggleAutoDeliverMutation.isPending}
              onClick={() => toggleAutoDeliverMutation.mutate(!autoDeliver)}
              className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                autoDeliver
                  ? 'bg-indigo-600 hover:bg-indigo-500 border-indigo-500 text-white'
                  : 'bg-slate-950 hover:bg-slate-800 border-slate-700 text-slate-200'
              }`}
            >
              {autoDeliver
                ? 'Activar cola de despachos / COD'
                : 'Cambiar a entrega inmediata al ganar'}
            </button>
            <button
              type="button"
              onClick={onOpenTaxModal}
              className="px-3 py-2 rounded-xl text-xs font-medium bg-slate-950 border border-slate-800 hover:border-slate-700 text-slate-300"
            >
              Configurar CAPI
            </button>
            <Link
              to="/settings/workflows"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-indigo-500/15 border border-indigo-500/35 hover:bg-indigo-500/25 text-indigo-200"
            >
              <GitBranch className="h-3.5 w-3.5" />
              Flujos WhatsApp
            </Link>
          </div>
        )}
      </div>

      {/* KPIs de Entregas */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Por despachar"
          value={String(counts.pending)}
          sublabel="Stock reservado por variante"
          accent="amber"
          icon={<PackageCheck className="h-4 w-4" />}
        />
        <KpiCard
          label="En camino"
          value={String(counts.shipped)}
          sublabel={`En tránsito: ${formatMoneyFromCents(
            counts.in_transit_revenue_cents,
            currency
          )}`}
          accent="indigo"
          icon={<Truck className="h-4 w-4" />}
        />
        <KpiCard
          label="Tasa de Entrega Real"
          value={
            counts.delivery_rate_pct != null
              ? `${counts.delivery_rate_pct}%`
              : '—'
          }
          valueClassName={
            counts.delivery_rate_pct == null
              ? 'text-slate-300'
              : counts.delivery_rate_pct >= 80
                ? 'text-emerald-400'
                : 'text-amber-300'
          }
          sublabel={`${counts.delivered} entregados`}
          accent="emerald"
          icon={<CheckCircle2 className="h-4 w-4" />}
        />
        <KpiCard
          label="Devueltos / Rechazados"
          value={String(counts.returned)}
          valueClassName={
            counts.returned > 0 ? 'text-rose-400' : 'text-slate-300'
          }
          sublabel={`Flete perdido: ${formatMoneyFromCents(
            counts.return_shipping_loss_cents,
            currency
          )}`}
          accent={counts.returned > 0 ? 'rose' : 'indigo'}
          icon={<Undo2 className="h-4 w-4" />}
        />
      </div>

      {/* Alerta de Caja COD (Entregados con saldo pendiente de rendir) */}
      {(counts.delivered_unpaid_count ?? 0) > 0 && (
        <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-amber-200">
                Caja COD pendiente de rendir:{' '}
                {counts.delivered_unpaid_count} pedido(s) entregado(s) suman{' '}
                <span className="tabular-nums">
                  {formatMoneyFromCents(
                    counts.delivered_unpaid_cents ?? 0,
                    currency
                  )}
                </span>
              </p>
              <p className="text-[11px] text-slate-300 mt-0.5">
                Cuando el courier o motorizado te rinda el dinero (o el cliente complete el Yape/Plin), regístralo en 1 clic con "Registrar cobro".
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              setStatusFilter(
                statusFilter === 'delivered_unpaid' ? 'all' : 'delivered_unpaid'
              )
            }
            className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold shrink-0 transition-colors"
          >
            {statusFilter === 'delivered_unpaid'
              ? 'Ver todos los pedidos'
              : `Ver ${counts.delivered_unpaid_count} por rendir`}
          </button>
        </div>
      )}

      {/* Filtros + Buscador + Exportar Hoja Courier CSV */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              {
                id: 'all',
                label: `Todos (${counts.pending + counts.shipped + counts.delivered + counts.returned})`,
              },
              { id: 'pending', label: `Por despachar (${counts.pending})` },
              { id: 'shipped', label: `En camino (${counts.shipped})` },
              { id: 'delivered', label: `Entregados (${counts.delivered})` },
              ...((counts.delivered_unpaid_count ?? 0) > 0
                ? [
                    {
                      id: 'delivered_unpaid' as const,
                      label: `Por rendir COD (${counts.delivered_unpaid_count})`,
                    },
                  ]
                : []),
              { id: 'returned', label: `Devueltos (${counts.returned})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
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

        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative flex-1 sm:w-60">
            <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar cliente, SKU o oferta..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100"
            />
          </div>
          <button
            type="button"
            disabled={items.length === 0}
            onClick={() => {
              exportDispatchCsv(items, currency);
              toast({
                title: 'Hoja de despacho exportada (CSV)',
                description: `${items.length} pedido(s) listos para Olva, Shalom o tu motorizado.`,
                variant: 'success',
              });
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 hover:border-indigo-500/40 disabled:opacity-45 text-xs font-semibold text-slate-200 transition-colors shrink-0"
          >
            <Download className="h-3.5 w-3.5 text-indigo-400" />
            Exportar despacho (CSV)
          </button>
        </div>
      </div>

      {items.length === 0 ? (
        <EmptyState
          icon={<Truck className="h-6 w-6" />}
          title="No hay pedidos en esta vista"
          description="Cuando cierres negocios con oferta y variantes desde el Embudo o la Bandeja WhatsApp, aparecerán aquí para confirmar despacho, entrega o devolución en 1 clic."
        />
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const st = STATUS_BADGE[item.fulfillment_status];
            return (
              <article
                key={item.id}
                className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-2 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <StatusBadge label={st.label} variant={st.variant} />
                    <Link
                      to={`/deals/${item.deal_id}`}
                      className="text-sm font-semibold text-slate-100 hover:text-indigo-400 truncate"
                    >
                      {item.deal_title}
                    </Link>
                    <span className="text-xs font-bold tabular-nums text-emerald-400">
                      {formatMoneyFromCents(item.gross_revenue_cents, currency)}
                    </span>
                    {item.fulfillment_status !== 'returned' &&
                      (item.balance_due_cents ?? 0) > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold tabular-nums bg-amber-500/15 text-amber-300 border border-amber-500/35">
                          <Banknote className="h-2.5 w-2.5" />
                          {item.fulfillment_status === 'delivered'
                            ? 'Por rendir: '
                            : 'Saldo COD: '}
                          {formatMoneyFromCents(
                            item.balance_due_cents ?? 0,
                            currency
                          )}
                        </span>
                      )}
                    {item.fulfillment_status !== 'returned' &&
                      (item.balance_due_cents ?? 0) === 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/10 text-emerald-300 border border-emerald-500/25">
                          Pagado
                        </span>
                      )}
                    {item.capi_dispatched && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        <Sparkles className="h-2.5 w-2.5" />
                        CAPI enviado
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3 flex-wrap text-xs text-slate-400">
                    <span>
                      Cliente:{' '}
                      <strong className="text-slate-200">
                        {item.contact_name || 'Sin contacto'}
                      </strong>
                      {item.contact_city ? ` · ${item.contact_city}` : ''}
                    </span>
                    <ContactWhatsAppButton
                      contactId={item.contact_id}
                      phone={item.contact_phone}
                      whatsappUsername={item.contact_whatsapp_username}
                      whatsappBsuid={item.contact_whatsapp_bsuid}
                      dealId={item.deal_id}
                      variant="inline"
                    />
                    <span className="text-[11px] text-slate-500">
                      Cerrado: {formatDateTime(item.sold_at)}
                    </span>
                  </div>

                  {/* Oferta y Variantes exactas */}
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="px-2 py-0.5 rounded-md bg-indigo-500/15 border border-indigo-500/30 text-[11px] font-semibold text-indigo-200">
                      {item.quantity_packs}× {item.offer_name}
                    </span>
                    {item.variants.map((v) => (
                      <span
                        key={v.id}
                        className="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-[11px] text-slate-300"
                      >
                        {v.quantity}× {v.product_name} ·{' '}
                        <strong className="text-slate-100">
                          {v.variant_label}
                        </strong>{' '}
                        <span className="font-mono text-[10px] text-slate-500">
                          ({v.sku})
                        </span>
                      </span>
                    ))}
                  </div>

                  {item.fulfillment_status === 'returned' && (
                    <p className="text-[11px] text-rose-300">
                      Motivo: <strong>{item.return_reason || 'No especificado'}</strong> ·
                      Flete perdido:{' '}
                      <strong className="tabular-nums">
                        {formatMoneyFromCents(
                          item.return_shipping_loss_cents,
                          currency
                        )}
                      </strong>{' '}
                      · Stock devuelto a variantes.
                    </p>
                  )}
                </div>

                {/* Acciones 1 clic */}
                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  {item.tracking_token && (
                    <button
                      type="button"
                      onClick={() => {
                        const url = `${window.location.origin}/track/${item.tracking_token}`;
                        navigator.clipboard.writeText(url).catch(() => undefined);
                        toast({
                          title: 'Link de seguimiento copiado',
                          description:
                            'Compártelo con tu cliente para que vea el estado y saldo COD en vivo.',
                          variant: 'success',
                        });
                      }}
                      title="Copiar link público de seguimiento para el cliente"
                      className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-indigo-500/40 text-xs font-medium text-slate-200"
                    >
                      <Link2 className="h-3.5 w-3.5 text-sky-400" />
                      Link seguimiento
                    </button>
                  )}

                  {item.fulfillment_status !== 'returned' &&
                    (item.balance_due_cents ?? 0) > 0 && (
                      <button
                        type="button"
                        disabled={collectMutation.isPending}
                        onClick={() => {
                          setCollectingItem(item);
                          setCollectAmount(
                            ((item.balance_due_cents ?? item.gross_revenue_cents) / 100).toFixed(2)
                          );
                          setCollectMethod('CASH');
                          setCollectRef('');
                          setCollectNotes('');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-xs font-semibold text-amber-200"
                      >
                        <Banknote className="h-3.5 w-3.5" />
                        Registrar cobro
                      </button>
                    )}

                  {item.fulfillment_status === 'pending' && (
                    <button
                      type="button"
                      disabled={transitionMutation.isPending}
                      onClick={() =>
                        transitionMutation.mutate({
                          saleId: item.id,
                          status: 'shipped',
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-xs font-semibold text-sky-200"
                    >
                      <Truck className="h-3.5 w-3.5" />
                      Despachar
                    </button>
                  )}

                  {(item.fulfillment_status === 'pending' ||
                    item.fulfillment_status === 'shipped') && (
                    <button
                      type="button"
                      disabled={transitionMutation.isPending}
                      onClick={() =>
                        transitionMutation.mutate({
                          saleId: item.id,
                          status: 'delivered',
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Entregado
                    </button>
                  )}

                  {item.fulfillment_status !== 'returned' ? (
                    <button
                      type="button"
                      disabled={transitionMutation.isPending}
                      onClick={() => {
                        setReturningItem(item);
                        setReturnLoss(
                          item.shipping_cents > 0
                            ? (item.shipping_cents / 100).toFixed(2)
                            : '12'
                        );
                        setReturnReason(RETURN_REASONS[0]);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs font-semibold text-rose-300"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                      Devuelto
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={transitionMutation.isPending}
                      onClick={() =>
                        transitionMutation.mutate({
                          saleId: item.id,
                          status: 'shipped',
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reenviar pedido
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modal confirmar devolución (flete perdido + motivo -> devuelve stock automáticamente) */}
      <Modal
        open={Boolean(returningItem)}
        onClose={() => setReturningItem(null)}
        title={`Registrar devolución · ${returningItem?.deal_title ?? ''}`}
        subtitle="El stock de todas las variantes elegidas volverá automáticamente a tu inventario."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!returningItem) return;
            transitionMutation.mutate({
              saleId: returningItem.id,
              status: 'returned',
              returnLossCents: Math.round((Number(returnLoss) || 0) * 100),
              reason: returnReason,
            });
          }}
          className="space-y-4"
        >
          <div>
            <label className="block text-xs text-slate-300 mb-1.5">
              Motivo de devolución / rechazo
            </label>
            <select
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            >
              {RETURN_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1.5">
              Costo de flete perdido (ida/vuelta) en {currency}
            </label>
            <input
              type="number"
              step="0.01"
              min={0}
              value={returnLoss}
              onChange={(e) => setReturnLoss(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
            />
            <p className="text-[11px] text-slate-400 mt-1">
              Este costo se descontará de tu utilidad neta real y de la rentabilidad del anuncio de origen.
            </p>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setReturningItem(null)}
              className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={transitionMutation.isPending}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white"
            >
              Confirmar devolución y devolver stock
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal registrar cobro COD en 1 clic */}
      <Modal
        open={Boolean(collectingItem)}
        onClose={() => setCollectingItem(null)}
        title={`Registrar cobro COD · ${collectingItem?.deal_title ?? ''}`}
        subtitle="Concilia el efectivo rendido por courier o abono Yape/Plin directamente en la caja del negocio."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!collectingItem) return;
            const cents = Math.round((Number(collectAmount) || 0) * 100);
            if (cents <= 0) return;
            collectMutation.mutate({
              saleId: collectingItem.id,
              amountCents: cents,
              method: collectMethod,
              reference: collectRef.trim() || null,
              notes: collectNotes.trim(),
            });
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1.5">
                Monto cobrado ({currency})
              </label>
              <input
                type="number"
                required
                min={0.01}
                step="0.01"
                value={collectAmount}
                onChange={(e) => setCollectAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1.5">
                Medio de pago
              </label>
              <select
                value={collectMethod}
                onChange={(e) =>
                  setCollectMethod(e.target.value as PaymentMethod)
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1.5">
              Nro. operación / Liquidación courier (opcional)
            </label>
            <input
              type="text"
              placeholder="Ej. Liq. Olva #4421 o Yape 998123"
              value={collectRef}
              onChange={(e) => setCollectRef(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1.5">
              Nota (opcional)
            </label>
            <input
              type="text"
              placeholder="Ej. Rendido por motorizado turno tarde"
              value={collectNotes}
              onChange={(e) => setCollectNotes(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setCollectingItem(null)}
              className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={collectMutation.isPending}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
            >
              {collectMutation.isPending ? 'Guardando...' : 'Confirmar cobro'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
