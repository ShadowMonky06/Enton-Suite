import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Download,
  History,
  PackagePlus,
  Search,
  ShoppingCart,
} from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { formatDateTime, formatMoneyFromCents } from '../../lib/formatters';
import { ReplenishmentItem, StockMovementType } from '../../types/api';

const MOVEMENT_META: Record<
  StockMovementType,
  { label: string; variant: 'emerald' | 'amber' | 'rose' | 'indigo' | 'sky' | 'slate' }
> = {
  initial: { label: 'Stock inicial', variant: 'slate' },
  import: { label: 'Importación Excel', variant: 'indigo' },
  restock: { label: 'Reposición', variant: 'emerald' },
  manual_adjustment: { label: 'Ajuste manual', variant: 'amber' },
  sale_won: { label: 'Venta ganada', variant: 'sky' },
  sale_reverted: { label: 'Venta revertida', variant: 'amber' },
  return_restored: { label: 'Devolución COD', variant: 'emerald' },
  return_re_shipped: { label: 'Reenvío pedido', variant: 'rose' },
};

export interface SelectedKardexVariant {
  id: string;
  sku: string;
  product_name: string;
  variant_label: string;
  stock_qty: number;
  unit_cost_cents: number;
}

function exportReplenishmentCsv(
  items: ReplenishmentItem[],
  currency: string,
  canSeeCosts: boolean
) {
  const esc = (v: string | number | null | undefined) => {
    const s = String(v ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };
  const headers = [
    'Urgencia',
    'SKU',
    'Producto',
    'Variante',
    'Categoria',
    'Stock Actual',
    'Stock Minimo',
    'Vendido 30d',
    'Dias Cobertura',
    'Cantidad Sugerida a Pedir',
    ...(canSeeCosts
      ? [`Costo Unitario (${currency})`, `Inversion Estimada (${currency})`]
      : []),
  ];
  const rows = items.map((i) => [
    i.urgency === 'critical'
      ? 'CRITICA'
      : i.urgency === 'high'
        ? 'ALTA'
        : 'MEDIA',
    i.sku,
    i.product_name,
    i.variant_label,
    i.category,
    i.stock_qty,
    i.low_stock_threshold,
    i.sold_30d,
    i.days_of_cover ?? 'Sin rotacion',
    i.suggested_order_qty,
    ...(canSeeCosts
      ? [
          ((i.unit_cost_cents ?? 0) / 100).toFixed(2),
          ((i.estimated_restock_cost_cents ?? 0) / 100).toFixed(2),
        ]
      : []),
  ]);
  const csv = [
    headers.map(esc).join(','),
    ...rows.map((r) => r.map(esc).join(',')),
  ].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `orden-reposicion-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

interface StockKardexModalProps {
  open: boolean;
  onClose: () => void;
  currency: string;
  initialVariant?: SelectedKardexVariant | null;
  initialTab?: 'kardex' | 'replenishment';
}

export const StockKardexModal: React.FC<StockKardexModalProps> = ({
  open,
  onClose,
  currency,
  initialVariant = null,
  initialTab = 'kardex',
}) => {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();
  const canManage =
    user?.role === 'AGENCY_ADMIN' || user?.role === 'CLIENT_OWNER';

  const [tab, setTab] = useState<'kardex' | 'replenishment'>(initialTab);
  const [focusedVariant, setFocusedVariant] =
    useState<SelectedKardexVariant | null>(initialVariant);
  const [movementFilter, setMovementFilter] = useState<string>('all');
  const [q, setQ] = useState('');
  const [coverDays, setCoverDays] = useState<number>(30);

  // Formulario rápido de reposición / ajuste
  const [restockQty, setRestockQty] = useState('20');
  const [restockType, setRestockType] = useState<
    'restock' | 'manual_adjustment'
  >('restock');
  const [restockNewCost, setRestockNewCost] = useState('');
  const [restockNotes, setRestockNotes] = useState('');

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setFocusedVariant(initialVariant);
    if (initialVariant) {
      setRestockQty('20');
      setRestockType('restock');
      setRestockNewCost((initialVariant.unit_cost_cents / 100).toFixed(2));
      setRestockNotes('');
    }
  }, [open, initialVariant, initialTab]);

  const { data: kardexData, isLoading: kardexLoading } = useQuery({
    queryKey: ['stock-kardex', focusedVariant?.id ?? 'all', movementFilter, q],
    queryFn: () =>
      apiClient.getStockKardex({
        variant_id: focusedVariant?.id,
        movement_type: movementFilter !== 'all' ? movementFilter : undefined,
        q: q.trim() || undefined,
      }),
    enabled: open && tab === 'kardex',
  });

  const { data: repData, isLoading: repLoading } = useQuery({
    queryKey: ['stock-replenishment', coverDays],
    queryFn: () => apiClient.getStockReplenishment(coverDays),
    enabled: open && tab === 'replenishment',
  });

  const restockMutation = useMutation({
    mutationFn: (payload: {
      variantId: string;
      qtyDelta: number;
      movementType: 'restock' | 'manual_adjustment';
      newUnitCostCents?: number | null;
      notes?: string;
    }) =>
      apiClient.restockProductVariant(payload.variantId, {
        qty_delta: payload.qtyDelta,
        movement_type: payload.movementType,
        new_unit_cost_cents: payload.newUnitCostCents,
        notes: payload.notes,
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['stock-kardex'] });
      qc.invalidateQueries({ queryKey: ['stock-replenishment'] });
      qc.invalidateQueries({ queryKey: ['profitability-products'] });
      qc.invalidateQueries({ queryKey: ['profitability-offers'] });
      qc.invalidateQueries({ queryKey: ['assistant-context'] });
      if (focusedVariant && focusedVariant.id === res.variant_id) {
        setFocusedVariant({
          ...focusedVariant,
          stock_qty: res.qty_after,
          unit_cost_cents: res.unit_cost_cents,
        });
      }
      setRestockNotes('');
      toast({
        title: 'Stock actualizado y registrado en Kárdex',
        description: `Stock: ${res.qty_before} → ${res.qty_after} unidades.`,
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo actualizar el stock',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const activeCurrency = kardexData?.currency || repData?.currency || currency;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        focusedVariant
          ? `Kárdex · ${focusedVariant.product_name} (${focusedVariant.variant_label})`
          : 'Kárdex de Stock y Lista de Reposición'
      }
      subtitle="Historial exacto de cada entrada, salida por venta ganada, devolución COD, importación y reposición por variante SKU."
      size="xl"
    >
      <div className="space-y-4">
        {/* Pestañas Kárdex / Reposición */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800">
            <button
              type="button"
              onClick={() => setTab('kardex')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                tab === 'kardex'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <History className="h-3.5 w-3.5" />
              Movimientos (Kárdex)
            </button>
            <button
              type="button"
              onClick={() => setTab('replenishment')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                tab === 'replenishment'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <ShoppingCart className="h-3.5 w-3.5" />
              Reposición Sugerida
              {repData && repData.summary.skus_to_restock > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500/25 text-amber-200 text-[10px]">
                  {repData.summary.skus_to_restock}
                </span>
              )}
            </button>
          </div>

          {focusedVariant && tab === 'kardex' && (
            <button
              type="button"
              onClick={() => setFocusedVariant(null)}
              className="text-xs text-indigo-400 hover:underline font-medium"
            >
              Ver Kárdex de todos los SKUs →
            </button>
          )}
        </div>

        {/* ==================== TAB 1: KÁRDEX DE MOVIMIENTOS ==================== */}
        {tab === 'kardex' && (
          <div className="space-y-4">
            {/* Formulario rápido de reposición cuando hay una variante enfocada */}
            {focusedVariant && canManage && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const delta = Number.parseInt(restockQty, 10);
                  if (!Number.isFinite(delta) || delta === 0) return;
                  const newCostCents = restockNewCost.trim()
                    ? Math.round((Number(restockNewCost) || 0) * 100)
                    : null;
                  restockMutation.mutate({
                    variantId: focusedVariant.id,
                    qtyDelta: delta,
                    movementType: restockType,
                    newUnitCostCents: newCostCents,
                    notes: restockNotes.trim(),
                  });
                }}
                className="p-3.5 rounded-xl bg-slate-900/80 border border-indigo-500/35 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-indigo-200 flex items-center gap-1.5">
                    <PackagePlus className="h-4 w-4 text-indigo-400" />
                    Registrar reposición o ajuste para{' '}
                    <code className="text-sky-300">{focusedVariant.sku}</code>
                  </span>
                  <span className="text-slate-300 tabular-nums">
                    Stock actual:{' '}
                    <strong className="text-emerald-400">
                      {focusedVariant.stock_qty} uds
                    </strong>
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">
                      Tipo movimiento
                    </label>
                    <select
                      value={restockType}
                      onChange={(e) =>
                        setRestockType(
                          e.target.value as 'restock' | 'manual_adjustment'
                        )
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                    >
                      <option value="restock">Reposición proveedor (+)</option>
                      <option value="manual_adjustment">
                        Ajuste inventario (+/-)
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">
                      Cantidad (+/-)
                    </label>
                    <input
                      type="number"
                      required
                      value={restockQty}
                      onChange={(e) => setRestockQty(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">
                      Costo unitario ({activeCurrency})
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={restockNewCost}
                      onChange={(e) => setRestockNewCost(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">
                      Nota / Factura / Motivo
                    </label>
                    <input
                      type="text"
                      placeholder="Ej. Taller Gamarra F001-12"
                      value={restockNotes}
                      onChange={(e) => setRestockNotes(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={restockMutation.isPending}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white"
                  >
                    <PackagePlus className="h-3.5 w-3.5" />
                    Guardar movimiento
                  </button>
                </div>
              </form>
            )}

            {/* Filtros del Kárdex */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { id: 'all', label: 'Todos' },
                    { id: 'sale_won', label: 'Ventas' },
                    { id: 'return_restored', label: 'Devoluciones' },
                    { id: 'restock', label: 'Reposiciones' },
                    { id: 'import', label: 'Importación' },
                    { id: 'manual_adjustment', label: 'Ajustes' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setMovementFilter(f.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium ${
                      movementFilter === f.id
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {!focusedVariant && (
                <div className="relative w-full sm:w-56">
                  <Search className="h-3.5 w-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Buscar SKU o motivo..."
                    className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
              )}
            </div>

            {/* Resumen entradas / salidas */}
            {kardexData && (
              <div className="grid grid-cols-3 gap-2.5 text-xs tabular-nums">
                <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                  <span className="text-[10px] text-slate-400">Entradas (+)</span>
                  <p className="text-sm font-bold text-emerald-400 mt-0.5 flex items-center gap-1">
                    <ArrowDownLeft className="h-3.5 w-3.5" />+
                    {kardexData.summary.total_in_qty} uds
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                  <span className="text-[10px] text-slate-400">Salidas (−)</span>
                  <p className="text-sm font-bold text-rose-400 mt-0.5 flex items-center gap-1">
                    <ArrowUpRight className="h-3.5 w-3.5" />−
                    {kardexData.summary.total_out_qty} uds
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                  <span className="text-[10px] text-slate-400">Movimientos</span>
                  <p className="text-sm font-bold text-slate-100 mt-0.5">
                    {kardexData.summary.movements_count}
                  </p>
                </div>
              </div>
            )}

            {/* Tabla Kárdex */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/75 overflow-hidden max-h-[340px] overflow-y-auto">
              {kardexLoading ? (
                <p className="text-xs text-slate-400 text-center py-8">
                  Cargando historial de movimientos...
                </p>
              ) : !kardexData || kardexData.movements.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">
                  Aún no hay movimientos registrados en este filtro.
                </p>
              ) : (
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-900 text-slate-400 sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Fecha</th>
                      <th className="px-3 py-2">SKU / Variante</th>
                      <th className="px-3 py-2">Tipo</th>
                      <th className="px-3 py-2 text-right">Movimiento</th>
                      <th className="px-3 py-2 text-right">Saldo</th>
                      {kardexData.can_see_costs && (
                        <th className="px-3 py-2 text-right">Costo</th>
                      )}
                      <th className="px-3 py-2">Detalle / Responsable</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {kardexData.movements.map((m) => {
                      const meta = MOVEMENT_META[m.movement_type] ?? {
                        label: m.movement_type,
                        variant: 'slate' as const,
                      };
                      return (
                        <tr key={m.id} className="hover:bg-slate-900/50">
                          <td className="px-3 py-2 text-slate-400 whitespace-nowrap tabular-nums">
                            {formatDateTime(m.created_at)}
                          </td>
                          <td className="px-3 py-2">
                            <span className="font-mono text-indigo-300 mr-1.5">
                              {m.sku}
                            </span>
                            <span className="text-slate-200">
                              {m.product_name} · {m.variant_label}
                            </span>
                          </td>
                          <td className="px-3 py-2">
                            <StatusBadge
                              label={meta.label}
                              variant={meta.variant}
                            />
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-bold tabular-nums ${
                              m.qty_delta > 0
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                            }`}
                          >
                            {m.qty_delta > 0 ? `+${m.qty_delta}` : m.qty_delta}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-300">
                            {m.qty_before} →{' '}
                            <strong className="text-slate-100">{m.qty_after}</strong>
                          </td>
                          {kardexData.can_see_costs && (
                            <td className="px-3 py-2 text-right tabular-nums text-amber-300">
                              {m.unit_cost_cents != null
                                ? formatMoneyFromCents(
                                    m.unit_cost_cents,
                                    activeCurrency
                                  )
                                : '—'}
                            </td>
                          )}
                          <td className="px-3 py-2 text-slate-400">
                            <span>{m.notes}</span>
                            {m.actor_name && (
                              <span className="block text-[10px] text-slate-500">
                                Por: {m.actor_name}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {/* ==================== TAB 2: REPOSICIÓN SUGERIDA ==================== */}
        {tab === 'replenishment' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-slate-300 font-medium">
                  Objetivo de cobertura:
                </span>
                {[15, 30, 45, 60].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setCoverDays(d)}
                    className={`px-2.5 py-1 rounded-lg font-semibold ${
                      coverDays === d
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {d} días
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={!repData || repData.items.length === 0}
                onClick={() => {
                  if (!repData) return;
                  exportReplenishmentCsv(
                    repData.items,
                    repData.currency,
                    repData.can_see_costs
                  );
                  toast({
                    title: 'Orden de reposición exportada (CSV)',
                    description: `${repData.items.length} SKU(s) listos para enviar a tu proveedor o taller.`,
                    variant: 'success',
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-xs font-semibold text-white"
              >
                <Download className="h-3.5 w-3.5" />
                Exportar orden (CSV)
              </button>
            </div>

            {repData && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs tabular-nums">
                <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                  <span className="text-[10px] text-slate-400">
                    SKUs a reponer
                  </span>
                  <p className="text-sm font-bold text-slate-100 mt-0.5">
                    {repData.summary.skus_to_restock}
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                  <span className="text-[10px] text-slate-400">
                    Urgencia crítica
                  </span>
                  <p className="text-sm font-bold text-rose-400 mt-0.5">
                    {repData.summary.critical_skus}
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                  <span className="text-[10px] text-slate-400">
                    Unidades sugeridas
                  </span>
                  <p className="text-sm font-bold text-indigo-300 mt-0.5">
                    {repData.summary.total_units_to_order} uds
                  </p>
                </div>
                {repData.can_see_costs && (
                  <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                    <span className="text-[10px] text-slate-400">
                      Capital estimado
                    </span>
                    <p className="text-sm font-bold text-amber-300 mt-0.5">
                      {formatMoneyFromCents(
                        repData.summary.total_estimated_capital_cents ?? 0,
                        activeCurrency
                      )}
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="rounded-xl border border-slate-800 bg-slate-950/75 overflow-hidden max-h-[340px] overflow-y-auto">
              {repLoading ? (
                <p className="text-xs text-slate-400 text-center py-8">
                  Calculando rotación y sugerencias de reposición...
                </p>
              ) : !repData || repData.items.length === 0 ? (
                <p className="text-xs text-emerald-400 text-center py-8">
                  ¡Inventario saludable! Ninguna variante está debajo de su umbral ni con cobertura menor a 14 días.
                </p>
              ) : (
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-900 text-slate-400 sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Urgencia</th>
                      <th className="px-3 py-2">SKU / Variante</th>
                      <th className="px-3 py-2 text-right">Stock</th>
                      <th className="px-3 py-2 text-right">Vendido 30d</th>
                      <th className="px-3 py-2 text-right">Cobertura</th>
                      <th className="px-3 py-2 text-right">Pedir</th>
                      {repData.can_see_costs && (
                        <th className="px-3 py-2 text-right">Inversión</th>
                      )}
                      {canManage && <th className="px-3 py-2 text-right">Acción</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {repData.items.map((item) => (
                      <tr key={item.variant_id} className="hover:bg-slate-900/50">
                        <td className="px-3 py-2">
                          <StatusBadge
                            label={
                              item.urgency === 'critical'
                                ? 'Crítica'
                                : item.urgency === 'high'
                                  ? 'Alta'
                                  : 'Media'
                            }
                            variant={
                              item.urgency === 'critical'
                                ? 'rose'
                                : item.urgency === 'high'
                                  ? 'amber'
                                  : 'sky'
                            }
                          />
                        </td>
                        <td className="px-3 py-2">
                          <span className="font-mono text-indigo-300 mr-1.5">
                            {item.sku}
                          </span>
                          <span className="text-slate-200 font-medium">
                            {item.product_name} · {item.variant_label}
                          </span>
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-bold tabular-nums ${
                            item.stock_qty <= 0
                              ? 'text-rose-400'
                              : 'text-amber-300'
                          }`}
                        >
                          {item.stock_qty}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-300">
                          {item.sold_30d}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-400">
                          {item.days_of_cover != null
                            ? `${item.days_of_cover}d`
                            : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-bold tabular-nums text-indigo-300">
                          +{item.suggested_order_qty}
                        </td>
                        {repData.can_see_costs && (
                          <td className="px-3 py-2 text-right tabular-nums text-amber-300">
                            {formatMoneyFromCents(
                              item.estimated_restock_cost_cents ?? 0,
                              activeCurrency
                            )}
                          </td>
                        )}
                        {canManage && (
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              disabled={restockMutation.isPending}
                              onClick={() =>
                                restockMutation.mutate({
                                  variantId: item.variant_id,
                                  qtyDelta: item.suggested_order_qty,
                                  movementType: 'restock',
                                  notes: `Reposición sugerida (${coverDays}d cobertura)`,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-[11px] font-semibold text-emerald-300"
                            >
                              <PackagePlus className="h-3 w-3" />
                              Reponer +{item.suggested_order_qty}
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
