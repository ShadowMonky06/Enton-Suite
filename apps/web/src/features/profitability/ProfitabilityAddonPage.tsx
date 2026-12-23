import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronRight,
  DollarSign,
  Lock,
  PieChart,
  Plus,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { EmptyState } from '../../components/ui/EmptyState';
import { KpiCard } from '../../components/ui/KpiCard';
import { Modal } from '../../components/ui/Modal';
import { KpiGridSkeleton, PanelSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { ProductEconomicsGroup } from '../../types/api';

function fmtCurrency(val: number, currency = 'USD'): string {
  return new Intl.NumberFormat('es-PE', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(val || 0);
}

const STATUS_META = {
  profitable: { label: 'Muy rentable', variant: 'emerald' as const },
  tight: { label: 'Margen justo', variant: 'amber' as const },
  loss: { label: 'En pérdida', variant: 'rose' as const },
};

/**
 * Add-On Independiente: Rentabilidad y Márgenes.
 * Permite analizar costos, envío, comisiones y ganancia neta por producto y canal
 * SIN necesidad de contratar ni activar la extensión completa de EntonGrowth.
 */
export const ProfitabilityAddonPage: React.FC<{ embeddedInGrowth?: boolean }> = ({
  embeddedInGrowth = false,
}) => {
  const qc = useQueryClient();
  const { user, activeTenant } = useAuth();
  const { toast } = useToast();
  const currency = activeTenant?.currency || 'USD';
  const canEdit =
    user?.role === 'AGENCY_ADMIN' || user?.role === 'CLIENT_OWNER';

  const [channel, setChannel] = useState('ALL');
  const [expandedSku, setExpandedSku] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const [sku, setSku] = useState('');
  const [productName, setProductName] = useState('');
  const [formChannel, setFormChannel] = useState('META');
  const [units, setUnits] = useState('50');
  const [price, setPrice] = useState('90');
  const [unitCost, setUnitCost] = useState('25');
  const [shipping, setShipping] = useState('5');
  const [commission, setCommission] = useState('3.2');
  const [adSpend, setAdSpend] = useState('800');

  const { data, isLoading } = useQuery({
    queryKey: ['profitability-addon', channel],
    queryFn: () => apiClient.getProfitability(channel),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiClient.createProfitabilityItem({
        sku,
        product_name: productName,
        channel: formChannel,
        units_sold: Number(units) || 0,
        avg_sale_price: Number(price) || 0,
        unit_cost: Number(unitCost) || 0,
        shipping_cost: Number(shipping) || 0,
        commission_cost: Number(commission) || 0,
        ad_spend: Number(adSpend) || 0,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profitability-addon'] });
      qc.invalidateQueries({ queryKey: ['growth-overview'] });
      toast({
        title: 'Producto registrado en Rentabilidad',
        description: `${productName} agregado al cálculo de márgenes.`,
      });
      setCreateOpen(false);
      setSku('');
      setProductName('');
    },
    onError: (err: Error) =>
      toast({
        title: 'No se pudo guardar',
        description: err.message,
        variant: 'error',
      }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteProfitabilityItem(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profitability-addon'] });
      toast({ title: 'Registro eliminado', variant: 'info' });
    },
  });

  const products: ProductEconomicsGroup[] = data?.products ?? [];
  const summary = data?.summary;

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-lg sm:text-xl font-semibold text-slate-100 tracking-tight">
              {embeddedInGrowth
                ? 'Ganancias por Producto y Recompra'
                : 'Rentabilidad y Márgenes por Producto'}
            </h1>
            {!embeddedInGrowth && (
              <StatusBadge label="Add-On Independiente" variant="sky" />
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Cálculo real:{' '}
            <strong className="text-emerald-400">
              Ganancia Neta = Precio de Venta − Costo Producto − Envío − Comisiones − Publicidad por Venta.
            </strong>
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px] text-slate-400">
            <Lock className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            Histórico protegido
          </span>
          {canEdit && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition-colors"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Registrar costo / producto
            </button>
          )}
        </div>
      </div>

      {/* Filtro de canal */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {['ALL', 'META', 'GOOGLE', 'TIKTOK', 'WHATSAPP', 'WEB'].map((ch) => (
          <button
            key={ch}
            type="button"
            aria-pressed={channel === ch}
            onClick={() => setChannel(ch)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              channel === ch
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-100'
            }`}
          >
            {ch === 'ALL' ? 'Todos los canales' : ch}
          </button>
        ))}
      </div>

      {isLoading || !summary ? (
        <div className="space-y-4">
          <KpiGridSkeleton count={4} />
          <PanelSkeleton rows={5} />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <KpiCard
              label="Ventas Brutas"
              value={fmtCurrency(summary.total_revenue, currency)}
              sublabel={`${summary.total_units.toLocaleString('es-PE')} unidades`}
              icon={<DollarSign className="h-4 w-4" />}
            />
            <KpiCard
              label="Ganancia Neta Real"
              value={fmtCurrency(summary.total_net_profit, currency)}
              valueClassName={
                summary.total_net_profit >= 0
                  ? 'text-emerald-400'
                  : 'text-rose-400'
              }
              deltaLabel={`${summary.net_margin_pct}% margen`}
              deltaPositive={summary.net_margin_pct >= 20}
              accent={summary.total_net_profit >= 0 ? 'emerald' : 'rose'}
              icon={<TrendingUp className="h-4 w-4" />}
            />
            <KpiCard
              label="Inversión en Publicidad"
              value={fmtCurrency(summary.total_spend, currency)}
              sublabel={`Costo/venta prom.: ${fmtCurrency(summary.avg_cpa, currency)}`}
              accent="amber"
            />
            <KpiCard
              label="Retorno (ROAS / POAS)"
              value={summary.roas > 0 ? `${summary.roas}x` : '—'}
              valueClassName="text-indigo-300"
              sublabel={
                summary.poas > 0
                  ? `Utilidad por $1 invertido: ${summary.poas}x`
                  : 'Sin pauta asignada'
              }
              accent="indigo"
              icon={<PieChart className="h-4 w-4" />}
            />
          </div>

          <section className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-100">
                Rentabilidad por Producto (toca una fila para ver el desglose por canal)
              </h2>
              <span className="text-[11px] text-slate-400 shrink-0">
                {products.length} producto(s)
              </span>
            </div>

            {products.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  compact
                  icon={<PieChart className="h-5 w-5" />}
                  title="Aún no hay productos cargados en rentabilidad"
                  description="Registra tus productos con costo unitario, envío, comisión y gasto por canal para ver tu utilidad neta real."
                  action={
                    canEdit && (
                      <button
                        type="button"
                        onClick={() => setCreateOpen(true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Registrar primer producto
                      </button>
                    )
                  }
                />
              </div>
            ) : (
              <>
                {/* Tabla Desktop (paridad EntonGrowth 07_mod4_ganancias_producto_lta.png) */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950/60 border-b border-slate-800 text-slate-400 text-[11px]">
                      <tr>
                        <th className="px-4 py-3">Producto / Código</th>
                        <th className="px-3 py-3 text-right">Unidades</th>
                        <th className="px-3 py-3 text-right">Precio Prom.</th>
                        <th className="px-3 py-3 text-right">Costo + Envío</th>
                        <th className="px-3 py-3 text-right">Comisión</th>
                        <th className="px-3 py-3 text-right">Costo / Venta</th>
                        <th className="px-3 py-3 text-right">Costo Máx.</th>
                        <th className="px-3 py-3 text-right">Retorno Mín.</th>
                        <th className="px-3 py-3 text-right">Ganancia Neta</th>
                        <th className="px-4 py-3 text-right">Estado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {products.map((p) => {
                        const isOpen = expandedSku === p.sku;
                        const st = STATUS_META[p.status];
                        return (
                          <React.Fragment key={p.sku}>
                            <tr
                              onClick={() =>
                                setExpandedSku(isOpen ? null : p.sku)
                              }
                              className="hover:bg-slate-800/35 cursor-pointer transition-colors"
                            >
                              <td className="px-4 py-3.5">
                                <div className="flex items-center gap-2">
                                  {isOpen ? (
                                    <ChevronDown className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                                  )}
                                  <div className="min-w-0">
                                    <p className="font-semibold text-slate-100 truncate">
                                      {p.product_name}
                                    </p>
                                    <p className="text-[10px] text-slate-500">
                                      {p.sku}
                                    </p>
                                  </div>
                                </div>
                              </td>
                              <td className="px-3 py-3.5 text-right tabular-nums text-slate-200">
                                {p.units_sold}
                              </td>
                              <td className="px-3 py-3.5 text-right tabular-nums text-slate-200">
                                {fmtCurrency(p.avg_sale_price, currency)}
                              </td>
                              <td className="px-3 py-3.5 text-right tabular-nums text-slate-300">
                                {fmtCurrency(p.avg_cost_shipping, currency)}
                              </td>
                              <td className="px-3 py-3.5 text-right tabular-nums text-slate-300">
                                {fmtCurrency(p.avg_commission, currency)}
                              </td>
                              <td
                                className={`px-3 py-3.5 text-right tabular-nums font-semibold ${
                                  p.cpa > p.max_cpa && p.max_cpa > 0
                                    ? 'text-rose-400'
                                    : 'text-slate-100'
                                }`}
                              >
                                {fmtCurrency(p.cpa, currency)}
                              </td>
                              <td className="px-3 py-3.5 text-right tabular-nums text-indigo-300">
                                {fmtCurrency(p.max_cpa, currency)}
                              </td>
                              <td className="px-3 py-3.5 text-right tabular-nums text-slate-300">
                                {p.min_roas > 0 ? `${p.min_roas}x` : '—'}
                              </td>
                              <td
                                className={`px-3 py-3.5 text-right tabular-nums font-bold ${
                                  p.net_profit >= 0
                                    ? 'text-emerald-400'
                                    : 'text-rose-400'
                                }`}
                              >
                                {fmtCurrency(p.net_profit, currency)}
                              </td>
                              <td className="px-4 py-3.5 text-right">
                                <StatusBadge
                                  label={st.label}
                                  variant={st.variant}
                                />
                              </td>
                            </tr>

                            {isOpen &&
                              p.channels.map((ch) => (
                                <tr
                                  key={ch.id}
                                  className="bg-slate-950/60 text-[11px]"
                                >
                                  <td className="pl-10 pr-4 py-2.5 text-slate-300">
                                    Canal <strong>{ch.channel}</strong> ·
                                    Devoluciones {ch.refund_rate_pct}%
                                  </td>
                                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-300">
                                    {ch.units_sold}
                                  </td>
                                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-400">
                                    {fmtCurrency(ch.avg_sale_price, currency)}
                                  </td>
                                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-400">
                                    {fmtCurrency(ch.unit_cost, currency)} +{' '}
                                    {fmtCurrency(ch.shipping_cost, currency)}
                                  </td>
                                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-400">
                                    {fmtCurrency(ch.commission_cost, currency)}
                                  </td>
                                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-200">
                                    {fmtCurrency(ch.cpa, currency)}
                                  </td>
                                  <td className="px-3 py-2.5 text-right tabular-nums text-indigo-300/80">
                                    {fmtCurrency(ch.max_cpa, currency)}
                                  </td>
                                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-400">
                                    {ch.roas > 0 ? `ROAS ${ch.roas}x` : '—'}
                                  </td>
                                  <td
                                    className={`px-3 py-2.5 text-right tabular-nums font-semibold ${
                                      ch.net_profit >= 0
                                        ? 'text-emerald-400'
                                        : 'text-rose-400'
                                    }`}
                                  >
                                    {fmtCurrency(ch.net_profit, currency)} (
                                    {ch.margin_pct}%)
                                  </td>
                                  <td className="px-4 py-2.5 text-right">
                                    {canEdit && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          deleteMutation.mutate(ch.id);
                                        }}
                                        aria-label={`Eliminar fila ${ch.channel}`}
                                        className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              ))}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Tarjetas Mobile-First (paridad 14_movil_ganancias_tarjetas.png) */}
                <div className="md:hidden p-3 space-y-3">
                  {products.map((p) => {
                    const isOpen = expandedSku === p.sku;
                    const st = STATUS_META[p.status];
                    return (
                      <div
                        key={p.sku}
                        className="rounded-xl border border-slate-800 bg-slate-950/75 p-3.5 space-y-3"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSku(isOpen ? null : p.sku)
                          }
                          className="w-full flex items-start justify-between gap-2 text-left"
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            {isOpen ? (
                              <ChevronDown className="h-4 w-4 text-indigo-400 shrink-0 mt-0.5" />
                            ) : (
                              <ChevronRight className="h-4 w-4 text-slate-500 shrink-0 mt-0.5" />
                            )}
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-100 truncate">
                                {p.product_name}
                              </p>
                              <p className="text-[10px] text-slate-500">
                                {p.sku} · {p.units_sold} uds
                              </p>
                            </div>
                          </div>
                          <StatusBadge label={st.label} variant={st.variant} />
                        </button>

                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                            <p className="text-[10px] text-slate-400">
                              Ganancia Neta
                            </p>
                            <p
                              className={`font-bold tabular-nums mt-0.5 ${
                                p.net_profit >= 0
                                  ? 'text-emerald-400'
                                  : 'text-rose-400'
                              }`}
                            >
                              {fmtCurrency(p.net_profit, currency)}
                            </p>
                          </div>
                          <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                            <p className="text-[10px] text-slate-400">
                              Costo / Venta
                            </p>
                            <p className="font-bold tabular-nums text-slate-100 mt-0.5">
                              {fmtCurrency(p.cpa, currency)}
                            </p>
                          </div>
                          <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                            <p className="text-[10px] text-slate-400">
                              Costo Máx.
                            </p>
                            <p className="font-semibold tabular-nums text-indigo-300 mt-0.5">
                              {fmtCurrency(p.max_cpa, currency)}
                            </p>
                          </div>
                          <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                            <p className="text-[10px] text-slate-400">
                              Precio Prom.
                            </p>
                            <p className="font-semibold tabular-nums text-slate-100 mt-0.5">
                              {fmtCurrency(p.avg_sale_price, currency)}
                            </p>
                          </div>
                        </div>

                        {isOpen && (
                          <div className="pt-2 border-t border-slate-800 space-y-2">
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                              Desglose por canal ({p.channels.length})
                            </p>
                            {p.channels.map((ch) => (
                              <div
                                key={ch.id}
                                className="p-2.5 rounded-lg bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-2 text-[11px]"
                              >
                                <div>
                                  <p className="font-semibold text-slate-200">
                                    {ch.channel} · {ch.units_sold} uds
                                  </p>
                                  <p className="text-slate-400 tabular-nums">
                                    CPA {fmtCurrency(ch.cpa, currency)} / máx{' '}
                                    {fmtCurrency(ch.max_cpa, currency)}
                                  </p>
                                </div>
                                <span className="font-bold tabular-nums text-emerald-400">
                                  {fmtCurrency(ch.net_profit, currency)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </>
      )}

      {/* Modal registrar costos de producto */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Registrar rentabilidad de producto"
        subtitle="Ingresa las unidades, precio, costo, envío, comisión y pauta para calcular tu utilidad neta real."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="prof-sku"
                className="block text-xs text-slate-400 mb-1"
              >
                Código / SKU *
              </label>
              <input
                id="prof-sku"
                required
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="KIT-GLOW-01"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label
                htmlFor="prof-channel"
                className="block text-xs text-slate-400 mb-1"
              >
                Canal de venta
              </label>
              <select
                id="prof-channel"
                value={formChannel}
                onChange={(e) => setFormChannel(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                <option value="META">META</option>
                <option value="GOOGLE">GOOGLE</option>
                <option value="TIKTOK">TIKTOK</option>
                <option value="WHATSAPP">WHATSAPP</option>
                <option value="WEB">WEB</option>
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor="prof-name"
              className="block text-xs text-slate-400 mb-1"
            >
              Nombre del producto o servicio *
            </label>
            <input
              id="prof-name"
              required
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              placeholder="Ej. Paquete Facial + Limpieza"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Unidades
              </label>
              <input
                type="number"
                min={0}
                value={units}
                onChange={(e) => setUnits(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Precio venta ({currency})
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Costo unit. ({currency})
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Envío unit.
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={shipping}
                onChange={(e) => setShipping(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Comisión unit.
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={commission}
                onChange={(e) => setCommission(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Pauta total ({currency})
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={adSpend}
                onChange={(e) => setAdSpend(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              {createMutation.isPending ? 'Guardando...' : 'Guardar cálculo'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
