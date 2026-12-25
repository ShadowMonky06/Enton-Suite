import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  ChevronDown,
  ChevronRight,
  Clock,
  DollarSign,
  Layers,
  Megaphone,
  PieChart,
  Receipt,
  Sparkles,
  Target,
  TrendingUp,
} from 'lucide-react';
import { EmptyState } from '../../components/ui/EmptyState';
import { KpiCard } from '../../components/ui/KpiCard';
import { KpiGridSkeleton, PanelSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { apiClient } from '../../lib/apiClient';
import { formatMoneyFromCents } from '../../lib/formatters';
import { OFFER_TYPE_META } from './nichePresets';

const STATUS_META = {
  star: { label: 'Estrella', variant: 'emerald' as const },
  profitable: { label: 'Rentable', variant: 'sky' as const },
  tight: { label: 'Margen justo', variant: 'amber' as const },
  loss: { label: 'En pérdida', variant: 'rose' as const },
};

interface OfferProfitabilityViewProps {
  onOpenTaxModal: () => void;
  onOpenExpensesModal?: () => void;
  onGoToOffers: () => void;
  onGoToProducts: () => void;
  onGoToFulfillment?: () => void;
}

export const OfferProfitabilityView: React.FC<OfferProfitabilityViewProps> = ({
  onOpenTaxModal,
  onOpenExpensesModal,
  onGoToOffers,
  onGoToProducts,
  onGoToFulfillment,
}) => {
  const [range, setRange] = useState<'today' | '7d' | 'this_month' | '30d' | 'all'>(
    '30d'
  );
  const [expandedOfferKey, setExpandedOfferKey] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['profitability-overview', range],
    queryFn: () => apiClient.getProfitabilityOverview({ range }),
  });

  if (isLoading || !data) {
    return (
      <div className="space-y-4">
        <KpiGridSkeleton count={5} />
        <PanelSkeleton rows={5} />
      </div>
    );
  }

  const {
    currency,
    tax_config: tax,
    summary,
    fulfillment_summary: fulfill,
    fixed_expenses_summary: fixedExp,
    by_offer: byOffer,
    ad_to_offers: adToOffers,
    growth_integration: growth,
    catalog_counts: counts,
  } = data;

  const hasIgv =
    tax.igv_rate_pct > 0 &&
    (tax.tax_regime === 'RER' ||
      tax.tax_regime === 'MYPE' ||
      tax.tax_regime === 'GENERAL');

  return (
    <div className="space-y-5">
      {/* Banner onboarding fiscal si aún no se confirmó el régimen Perú */}
      {!tax.tax_configured && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Receipt className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-semibold text-amber-200">
                Configura tu régimen tributario (NRUS, RER, MYPE o General)
              </p>
              <p className="text-[11px] text-slate-300 mt-0.5">
                Actualmente calculando como <strong>{tax.tax_regime}</strong> ({tax.igv_rate_pct}% IGV · compras{' '}
                {tax.costs_include_igv ? 'con factura' : 'sin factura'}). Confírmalo para que tu utilidad neta y CPA máximo sean exactos desde el día 1.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenTaxModal}
            className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold shrink-0 transition-colors"
          >
            Configurar régimen e IGV
          </button>
        </div>
      )}

      {/* Barra de rango + indicador de sinergia EntonGrowth */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              { id: 'today', label: 'Hoy' },
              { id: '7d', label: '7 días' },
              { id: 'this_month', label: 'Este mes' },
              { id: '30d', label: '30 días' },
              { id: 'all', label: 'Histórico' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={range === opt.id}
              onClick={() => setRange(opt.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                range === opt.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-100'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap text-[11px]">
          <button
            type="button"
            onClick={onOpenTaxModal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-indigo-500/40 text-slate-200 transition-colors"
          >
            <Receipt className="h-3.5 w-3.5 text-amber-400" />
            <span>
              {tax.tax_regime} ·{' '}
              {hasIgv
                ? `IGV ${tax.igv_rate_pct}% (${tax.costs_include_igv ? 'con factura' : 'sin factura'})`
                : 'Sin IGV'}
            </span>
          </button>

          {growth.state === 'active' ? (
            <Link
              to="/growth/creatives"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 font-medium hover:bg-emerald-500/25"
            >
              <Sparkles className="h-3.5 w-3.5" />
              EntonGrowth conectado (CPA sigue al lead)
            </Link>
          ) : growth.state === 'quoted' ? (
            <Link
              to="/extensions"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500/15 border border-indigo-500/35 text-indigo-300 font-medium hover:bg-indigo-500/25"
            >
              <Clock className="h-3.5 w-3.5" />
              EntonGrowth cotizado · Ver propuesta
            </Link>
          ) : growth.state === 'requested' ? (
            <Link
              to="/extensions"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500/15 border border-sky-500/35 text-sky-300 font-medium"
            >
              <Clock className="h-3.5 w-3.5" />
              EntonGrowth en evaluación por Agencia
            </Link>
          ) : (
            <Link
              to="/extensions"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-indigo-500/40 text-slate-300"
            >
              <Megaphone className="h-3.5 w-3.5 text-indigo-400" />
              Conectar EntonGrowth para CPA/CPL real
            </Link>
          )}
        </div>
      </div>

      {/* KPIs Financieros Reales (descontando IGV + COGS variantes + Marketing) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <KpiCard
          label="Ventas Brutas (PVP)"
          value={formatMoneyFromCents(summary.gross_revenue_cents, currency)}
          sublabel={`${summary.deals_won_count} ventas · ${summary.units_sold_count} uds`}
          icon={<DollarSign className="h-4 w-4" />}
        />
        <KpiCard
          label={hasIgv ? 'Base Neta (sin IGV)' : 'Ingreso Neto'}
          value={formatMoneyFromCents(summary.net_revenue_cents, currency)}
          sublabel={
            hasIgv
              ? `IGV neto SUNAT: ${formatMoneyFromCents(summary.igv_net_payable_cents, currency)}`
              : `Régimen ${tax.tax_regime}`
          }
          accent="amber"
          icon={<Receipt className="h-4 w-4" />}
        />
        <KpiCard
          label="Costo Variantes (COGS)"
          value={formatMoneyFromCents(summary.cogs_net_cents, currency)}
          sublabel={
            summary.igv_credit_cents > 0
              ? `Créd. fiscal: ${formatMoneyFromCents(summary.igv_credit_cents, currency)}`
              : 'Costo exacto elegido'
          }
          icon={<Layers className="h-4 w-4" />}
        />
        <KpiCard
          label="CPA Real vs. Máximo"
          value={
            summary.marketing_spend_cents > 0
              ? formatMoneyFromCents(summary.real_cpa_cents, currency)
              : '—'
          }
          valueClassName={
            summary.marketing_spend_cents > 0 &&
            summary.real_cpa_cents > summary.avg_max_cpa_cents
              ? 'text-rose-400'
              : 'text-indigo-300'
          }
          sublabel={`Máx. aguantable: ${formatMoneyFromCents(summary.avg_max_cpa_cents, currency)}`}
          accent="indigo"
          icon={<Target className="h-4 w-4" />}
        />
        <KpiCard
          label="Utilidad Neta Real"
          value={formatMoneyFromCents(summary.net_profit_cents, currency)}
          valueClassName={
            summary.net_profit_cents >= 0 ? 'text-emerald-400' : 'text-rose-400'
          }
          deltaLabel={`${summary.net_margin_pct}% margen`}
          deltaPositive={summary.net_margin_pct >= 18}
          accent={summary.net_profit_cents >= 0 ? 'emerald' : 'rose'}
          icon={<TrendingUp className="h-4 w-4" />}
        />
      </div>

      {/* Punto de Equilibrio y Utilidad Neta de Empresa (Gastos Fijos mensuales) */}
      {fixedExp && (
        fixedExp.total_fixed_expenses_cents > 0 ? (
          <section className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <Building2 className="h-4 w-4 text-indigo-400 shrink-0" />
                <h2 className="text-xs font-semibold text-slate-100">
                  Punto de Equilibrio y Utilidad de Empresa ({fixedExp.period_month})
                </h2>
                <StatusBadge
                  label={
                    fixedExp.orders_remaining_for_breakeven === 0 &&
                    fixedExp.breakeven_orders_needed != null
                      ? 'Punto de equilibrio superado'
                      : fixedExp.breakeven_orders_needed != null
                        ? `Faltan ${fixedExp.orders_remaining_for_breakeven} entregas`
                        : 'En curso'
                  }
                  variant={
                    fixedExp.orders_remaining_for_breakeven === 0 &&
                    fixedExp.breakeven_orders_needed != null
                      ? 'emerald'
                      : 'amber'
                  }
                />
              </div>

              {onOpenExpensesModal && (
                <button
                  type="button"
                  onClick={onOpenExpensesModal}
                  className="text-xs text-indigo-400 hover:underline font-semibold self-start sm:self-auto"
                >
                  Editar gastos fijos ({fixedExp.expenses_count}) →
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs tabular-nums">
              <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800">
                <span className="text-[11px] text-slate-400">
                  Gastos Fijos ({fixedExp.period_month})
                </span>
                <p className="text-sm font-bold text-amber-300 mt-0.5">
                  {formatMoneyFromCents(
                    fixedExp.total_fixed_expenses_cents,
                    currency
                  )}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800">
                <span className="text-[11px] text-slate-400">
                  Meta Punto de Equilibrio
                </span>
                <p className="text-sm font-bold text-slate-100 mt-0.5">
                  {fixedExp.breakeven_orders_needed != null
                    ? `${fixedExp.delivered_orders_count} / ${fixedExp.breakeven_orders_needed} ventas entregadas`
                    : `${fixedExp.delivered_orders_count} ventas entregadas`}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800">
                <span className="text-[11px] text-slate-400">
                  Utilidad Neta de Empresa (después de fijos)
                </span>
                <p
                  className={`text-sm font-bold mt-0.5 ${
                    fixedExp.company_net_profit_cents >= 0
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                  }`}
                >
                  {formatMoneyFromCents(
                    fixedExp.company_net_profit_cents,
                    currency
                  )}
                </p>
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                <span>Cobertura de gastos fijos del periodo</span>
                <strong className="text-slate-200">
                  {fixedExp.breakeven_progress_pct ?? 0}%
                </strong>
              </div>
              <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    (fixedExp.breakeven_progress_pct ?? 0) >= 100
                      ? 'bg-emerald-500'
                      : 'bg-indigo-500'
                  }`}
                  style={{
                    width: `${Math.max(fixedExp.breakeven_progress_pct ?? 0, 2)}%`,
                  }}
                />
              </div>
            </div>
          </section>
        ) : (
          onOpenExpensesModal && (
            <div className="px-4 py-2.5 rounded-xl bg-slate-900/70 border border-dashed border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-400 flex items-center gap-2">
                <Building2 className="h-3.5 w-3.5 text-indigo-400" />
                ¿Quieres ver tu <strong className="text-slate-200">Punto de Equilibrio</strong> y Utilidad Neta real de empresa? Carga tus gastos fijos de {fixedExp.period_month} una vez al mes.
              </span>
              <button
                type="button"
                onClick={onOpenExpensesModal}
                className="text-indigo-400 hover:underline font-semibold"
              >
                Cargar gastos fijos →
              </button>
            </div>
          )
        )
      )}

      {/* Cinta resumida de Entregas / Devoluciones cuando hay pedidos en tránsito o devueltos */}
      {fulfill &&
        (fulfill.pending_count > 0 ||
          fulfill.shipped_count > 0 ||
          fulfill.returned_count > 0) && (
          <div className="px-4 py-2.5 rounded-xl bg-slate-900/90 border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-4 tabular-nums text-slate-300">
              {fulfill.delivery_rate_pct != null && (
                <span>
                  Tasa de entrega:{' '}
                  <strong
                    className={
                      fulfill.delivery_rate_pct >= 80
                        ? 'text-emerald-400'
                        : 'text-amber-300'
                    }
                  >
                    {fulfill.delivery_rate_pct}%
                  </strong>
                </span>
              )}
              {(fulfill.pending_count > 0 || fulfill.shipped_count > 0) && (
                <span>
                  En tránsito:{' '}
                  <strong className="text-sky-300">
                    {fulfill.pending_count + fulfill.shipped_count} pedido(s) (
                    {formatMoneyFromCents(
                      fulfill.in_transit_revenue_cents,
                      currency
                    )}
                    )
                  </strong>
                </span>
              )}
              {fulfill.returned_count > 0 && (
                <span>
                  Devueltos:{' '}
                  <strong className="text-rose-400">
                    {fulfill.returned_count} · flete perdido{' '}
                    {formatMoneyFromCents(
                      fulfill.return_shipping_loss_cents,
                      currency
                    )}
                  </strong>
                </span>
              )}
            </div>
            {onGoToFulfillment && (
              <button
                type="button"
                onClick={onGoToFulfillment}
                className="text-indigo-400 hover:underline font-semibold inline-flex items-center gap-1"
              >
                Gestionar entregas
                <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </div>
        )}

      {/* Tabla Principal: Rentabilidad por Oferta */}
      <section className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Rentabilidad por Oferta (toca una oferta para ver sus variantes elegidas)
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Calculado con el precio congelado, el costo exacto de las variantes elegidas al cerrar Ganado y el IGV de tu régimen.
            </p>
          </div>
          <span className="text-[11px] text-slate-400">
            {byOffer.length} oferta(s) con ventas en el periodo
          </span>
        </div>

        {byOffer.length === 0 ? (
          <div className="p-6">
            <EmptyState
              compact
              icon={<PieChart className="h-5 w-5" />}
              title={
                counts.products_count === 0
                  ? 'Empieza creando tus productos con costo y variantes'
                  : counts.active_offers_count === 0
                    ? 'Ahora crea tus ofertas (ej. Pack Libre 3 × S/ 100)'
                    : 'Aún no hay ventas cerradas con oferta en este periodo'
              }
              description={
                counts.products_count === 0
                  ? 'Registra tus productos con SKU por variante y costo unitario para empezar.'
                  : counts.active_offers_count === 0
                    ? 'Crea tus ofertas comerciales para activar el candado obligatorio al pasar negocios a Ganado.'
                    : 'Cuando un asesor mueva un negocio a Ganado en el Embudo y seleccione la oferta y variantes vendidas, aparecerá aquí automáticamente.'
              }
              action={
                counts.products_count === 0 ? (
                  <button
                    type="button"
                    onClick={onGoToProducts}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                  >
                    Ir a Productos y Variantes
                  </button>
                ) : counts.active_offers_count === 0 ? (
                  <button
                    type="button"
                    onClick={onGoToOffers}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                  >
                    Ir a Ofertas
                  </button>
                ) : (
                  <Link
                    to="/pipeline"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                  >
                    Ir al Embudo de Ventas
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950/60 border-b border-slate-800 text-slate-400 text-[11px]">
                <tr>
                  <th className="px-4 py-3">Oferta</th>
                  <th className="px-3 py-3 text-right">Ventas / Uds</th>
                  <th className="px-3 py-3 text-right">Ingreso (Base)</th>
                  <th className="px-3 py-3 text-right">Costo Real</th>
                  {hasIgv && <th className="px-3 py-3 text-right">IGV Neto</th>}
                  <th className="px-3 py-3 text-right">CPA Máximo</th>
                  <th className="px-3 py-3 text-right">CPA Real</th>
                  <th className="px-3 py-3 text-right">Utilidad Neta</th>
                  <th className="px-4 py-3 text-right">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {byOffer.map((row) => {
                  const rowKey = row.offer_id || row.offer_code;
                  const isOpen = expandedOfferKey === rowKey;
                  const st = STATUS_META[row.status];
                  const typeMeta = OFFER_TYPE_META[row.offer_type];
                  const cpaOverLimit =
                    row.real_cpa_cents > 0 &&
                    row.real_cpa_cents > row.max_cpa_cents;

                  return (
                    <React.Fragment key={rowKey}>
                      <tr
                        onClick={() =>
                          setExpandedOfferKey(isOpen ? null : rowKey)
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
                                {row.offer_name}
                              </p>
                              <p className="text-[10px] text-slate-500">
                                {typeMeta?.shortLabel ?? row.offer_type} ·{' '}
                                {row.offer_code}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3.5 text-right tabular-nums text-slate-200">
                          <span className="font-semibold">{row.deals_count}</span>
                          <span className="block text-[10px] text-slate-500">
                            {row.units_sold} uds
                          </span>
                        </td>
                        <td className="px-3 py-3.5 text-right tabular-nums">
                          <span className="font-semibold text-slate-100">
                            {formatMoneyFromCents(
                              row.gross_revenue_cents,
                              currency
                            )}
                          </span>
                          {hasIgv && (
                            <span className="block text-[10px] text-slate-400">
                              Base:{' '}
                              {formatMoneyFromCents(
                                row.net_revenue_cents,
                                currency
                              )}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3.5 text-right tabular-nums text-slate-300">
                          {formatMoneyFromCents(row.cogs_net_cents, currency)}
                        </td>
                        {hasIgv && (
                          <td className="px-3 py-3.5 text-right tabular-nums text-amber-300">
                            {formatMoneyFromCents(
                              row.igv_net_payable_cents,
                              currency
                            )}
                          </td>
                        )}
                        <td className="px-3 py-3.5 text-right tabular-nums font-semibold text-emerald-300">
                          {formatMoneyFromCents(row.max_cpa_cents, currency)}
                        </td>
                        <td
                          className={`px-3 py-3.5 text-right tabular-nums font-semibold ${
                            cpaOverLimit
                              ? 'text-rose-400'
                              : row.real_cpa_cents > 0
                                ? 'text-indigo-300'
                                : 'text-slate-500'
                          }`}
                        >
                          {row.real_cpa_cents > 0
                            ? formatMoneyFromCents(row.real_cpa_cents, currency)
                            : '—'}
                        </td>
                        <td
                          className={`px-3 py-3.5 text-right tabular-nums font-bold ${
                            row.net_profit_cents >= 0
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {formatMoneyFromCents(row.net_profit_cents, currency)}
                          <span className="block text-[10px] font-medium opacity-80">
                            {row.net_margin_pct}% margen
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          <StatusBadge label={st.label} variant={st.variant} />
                        </td>
                      </tr>

                      {isOpen && (
                        <tr className="bg-slate-950/70">
                          <td
                            colSpan={hasIgv ? 9 : 8}
                            className="px-6 py-3.5 space-y-3"
                          >
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                              <div>
                                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                                  Variantes exactas elegidas en esta oferta
                                </p>
                                <div className="space-y-1.5">
                                  {row.top_variants.slice(0, 8).map((v) => (
                                    <div
                                      key={v.sku}
                                      className="flex items-center justify-between gap-2 text-[11px] px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800"
                                    >
                                      <span className="text-slate-200 truncate">
                                        <span className="font-mono text-indigo-300 mr-1.5">
                                          {v.sku}
                                        </span>
                                        {v.product_name} · {v.variant_label}
                                      </span>
                                      <span className="tabular-nums text-slate-300 shrink-0">
                                        <strong>{v.units_sold} uds</strong> · COGS{' '}
                                        {formatMoneyFromCents(
                                          v.total_cost_cents,
                                          currency
                                        )}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>

                              <div>
                                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                                  Anuncios de origen (siguiendo al lead)
                                </p>
                                {row.source_ads.length === 0 ? (
                                  <p className="text-[11px] text-slate-500">
                                    Ventas sin etiqueta ctwa_ad_id de anuncio (tráfico orgánico, referido o sin EntonGrowth activo).
                                  </p>
                                ) : (
                                  <div className="space-y-1.5">
                                    {row.source_ads.map((a) => (
                                      <div
                                        key={a.ad_id}
                                        className="flex items-center justify-between gap-2 text-[11px] px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800"
                                      >
                                        <span className="text-slate-200 truncate">
                                          {a.ad_name}
                                        </span>
                                        <span className="tabular-nums text-indigo-300 shrink-0">
                                          {a.deals_count} venta(s) ·{' '}
                                          {formatMoneyFromCents(
                                            a.attributed_spend_cents,
                                            currency
                                          )}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Tabla Cruzada: ANUNCIO (ctwa_ad_id) -> OFERTAS VENDIDAS DE VERDAD */}
      <section className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <Megaphone className="h-4 w-4 text-indigo-400" />
              Cruce de Marketing: Anuncio → Ofertas vendidas de verdad
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              El costo de marketing sigue al lead (<code>ctwa_ad_id</code>), no al texto del anuncio: si hizo clic en el 3×100 pero compró el 4×130, el CPA se atribuye a lo que compró de verdad.
            </p>
          </div>
          {growth.active && summary.unattributed_ad_spend_cents > 0 && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-[11px] text-amber-300 tabular-nums">
              <AlertTriangle className="h-3.5 w-3.5" />
              Pauta sin ventas atribuidas:{' '}
              {formatMoneyFromCents(summary.unattributed_ad_spend_cents, currency)}
            </span>
          )}
        </div>

        {growth.state !== 'active' ? (
          <div className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-gradient-to-r from-indigo-500/10 via-slate-900 to-slate-900">
            <div className="space-y-1.5 max-w-2xl">
              <div className="flex items-center gap-2 flex-wrap">
                <StatusBadge
                  label={
                    growth.state === 'quoted'
                      ? 'EntonGrowth cotizado por tu Agencia'
                      : growth.state === 'requested'
                        ? 'EntonGrowth en evaluación'
                        : 'Desbloqueable con EntonGrowth'
                  }
                  variant={growth.state === 'quoted' ? 'indigo' : 'sky'}
                />
              </div>
              <p className="text-xs font-semibold text-slate-100">
                Conecta tu pauta de Meta Ads con tus ofertas reales del CRM
              </p>
              <p className="text-xs text-slate-400 leading-relaxed">
                Al activar <strong>EntonGrowth</strong>, esta tabla cruza automáticamente el gasto diario de cada anuncio con el <code>ctwa_ad_id</code> de tus leads para mostrarte CPL real, CPA real por oferta y qué anuncios generan más upsells.
              </p>
              {growth.state === 'quoted' && growth.latest_request && (
                <div className="mt-2 inline-flex flex-wrap items-center gap-3 px-3 py-2 rounded-xl bg-indigo-500/15 border border-indigo-500/35 text-xs text-indigo-200 tabular-nums">
                  {growth.latest_request.quoted_setup_cents != null && (
                    <span>
                      Setup:{' '}
                      <strong>
                        {formatMoneyFromCents(
                          growth.latest_request.quoted_setup_cents,
                          growth.latest_request.currency
                        )}
                      </strong>
                    </span>
                  )}
                  {growth.latest_request.quoted_monthly_cents != null && (
                    <span>
                      Mensual:{' '}
                      <strong>
                        {formatMoneyFromCents(
                          growth.latest_request.quoted_monthly_cents,
                          growth.latest_request.currency
                        )}
                        /mes
                      </strong>
                    </span>
                  )}
                  {growth.latest_request.agency_notes && (
                    <span className="text-slate-300">
                      · {growth.latest_request.agency_notes}
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Link
                to="/extensions"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition-colors"
              >
                {growth.state === 'quoted'
                  ? 'Ver cotización de EntonGrowth'
                  : growth.state === 'requested'
                    ? 'Ver estado de solicitud'
                    : 'Solicitar EntonGrowth'}
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        ) : adToOffers.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            Sincroniza tus anuncios desde <strong>EntonGrowth → Anuncios y Videos</strong> y cierra ventas de leads provenientes de anuncios Click-to-WhatsApp para ver el cruce aquí.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950/60 border-b border-slate-800 text-slate-400 text-[11px]">
                <tr>
                  <th className="px-4 py-3">Anuncio (ctwa_ad_id)</th>
                  <th className="px-3 py-3 text-right">Gasto</th>
                  <th className="px-3 py-3 text-right">Leads / CPL</th>
                  <th className="px-3 py-3 text-right">Entregados / CPA</th>
                  <th className="px-3 py-3 text-right">% Entrega</th>
                  <th className="px-3 py-3">Ofertas vendidas de verdad</th>
                  <th className="px-4 py-3 text-right">Utilidad Neta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {adToOffers.map((ad) => (
                  <tr key={ad.ad_id} className="hover:bg-slate-800/25">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-100">{ad.ad_name}</p>
                      <p className="text-[10px] text-slate-500">
                        {ad.campaign_name} ·{' '}
                        <span className="font-mono">{ad.ad_id}</span>
                      </p>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums font-semibold text-amber-300">
                      {formatMoneyFromCents(ad.spend_cents, currency)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-200">
                      <span>{ad.leads_count} leads</span>
                      <span className="block text-[10px] text-slate-400">
                        CPL:{' '}
                        {ad.cpl_cents > 0
                          ? formatMoneyFromCents(ad.cpl_cents, currency)
                          : '—'}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-200">
                      <span className="font-semibold">
                        {ad.won_deals_count} entreg.
                      </span>
                      <span className="block text-[10px] text-indigo-300">
                        CPA:{' '}
                        {ad.cpa_cents > 0
                          ? formatMoneyFromCents(ad.cpa_cents, currency)
                          : '—'}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {ad.delivery_rate_pct != null ? (
                        <>
                          <span
                            className={`font-semibold ${
                              ad.delivery_rate_pct >= 80
                                ? 'text-emerald-400'
                                : ad.delivery_rate_pct >= 65
                                  ? 'text-amber-300'
                                  : 'text-rose-400'
                            }`}
                          >
                            {ad.delivery_rate_pct}%
                          </span>
                          {(ad.returned_deals_count ?? 0) > 0 && (
                            <span className="block text-[10px] text-rose-400">
                              {ad.returned_deals_count} dev.
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      {ad.offers_sold.length === 0 ? (
                        <span className="text-[11px] text-slate-500">
                          Sin ventas cerradas todavía
                        </span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {ad.offers_sold.map((os) => (
                            <span
                              key={os.offer_id || os.offer_code}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-[11px] text-indigo-200"
                            >
                              <strong>{os.deals_count}×</strong> {os.offer_name}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td
                      className={`px-4 py-3 text-right tabular-nums font-bold ${
                        ad.net_profit_cents >= 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {formatMoneyFromCents(ad.net_profit_cents, currency)}
                      {ad.poas !== 0 && (
                        <span className="block text-[10px] font-medium text-slate-400">
                          POAS {ad.poas}x
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
