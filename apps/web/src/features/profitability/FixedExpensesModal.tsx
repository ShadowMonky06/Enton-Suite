import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  Copy,
  Plus,
  RefreshCw,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { formatMoneyFromCents } from '../../lib/formatters';

const EXPENSE_CATEGORIES = [
  'Alquiler / Local',
  'Planilla / Sueldos',
  'Software / Herramientas',
  'Agencia / Marketing fijo',
  'Servicios (Luz, Agua, Internet)',
  'Contabilidad / Legal',
  'Operativo',
  'Otro',
];

function currentMonthIso(): string {
  return new Date().toISOString().slice(0, 7);
}

interface FixedExpensesModalProps {
  open: boolean;
  onClose: () => void;
  currency: string;
}

export const FixedExpensesModal: React.FC<FixedExpensesModalProps> = ({
  open,
  onClose,
  currency,
}) => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [month, setMonth] = useState(currentMonthIso());
  const [category, setCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [recurring, setRecurring] = useState(true);
  const [notes, setNotes] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['profitability-expenses', month],
    queryFn: () => apiClient.getFixedExpenses(month),
    enabled: open,
  });

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['profitability-expenses'] });
    qc.invalidateQueries({ queryKey: ['profitability-overview'] });
  };

  const createMutation = useMutation({
    mutationFn: () =>
      apiClient.createFixedExpense({
        period_month: month,
        category,
        name: name.trim(),
        amount_cents: Math.round((Number(amount) || 0) * 100),
        recurring,
        notes: notes.trim(),
      }),
    onSuccess: () => {
      setName('');
      setAmount('');
      setNotes('');
      invalidateAll();
      toast({
        title: 'Gasto fijo agregado',
        description: 'Tu punto de equilibrio y utilidad neta de empresa se actualizaron.',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo guardar el gasto',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteFixedExpense(id),
    onSuccess: () => {
      invalidateAll();
      toast({ title: 'Gasto fijo eliminado' });
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: () => apiClient.duplicatePreviousFixedExpenses(month),
    onSuccess: (res) => {
      invalidateAll();
      toast({
        title:
          res.copied_count > 0
            ? `${res.copied_count} gasto(s) duplicados desde ${res.source_month}`
            : `No había gastos recurrentes nuevos por copiar de ${res.source_month}`,
        variant: res.copied_count > 0 ? 'success' : 'info',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'Error duplicando gastos',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const summary = data?.summary;
  const expenses = data?.expenses ?? [];
  const activeCurrency = data?.currency || currency;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Gastos Fijos Mensuales y Punto de Equilibrio"
      subtitle="Cárgalos una vez al mes (o duplica el mes anterior en 1 clic) para conocer tu Utilidad Neta real de empresa."
      size="lg"
    >
      <div className="space-y-4">
        {/* Selector de mes + Duplicar mes anterior */}
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-950 border border-slate-800">
          <div className="flex items-center gap-2">
            <label
              htmlFor="fixed-exp-month"
              className="text-xs font-medium text-slate-300"
            >
              Mes:
            </label>
            <input
              id="fixed-exp-month"
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value || currentMonthIso())}
              className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100"
            />
          </div>

          <button
            type="button"
            disabled={duplicateMutation.isPending}
            onClick={() => duplicateMutation.mutate()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-xs font-semibold text-indigo-200 disabled:opacity-50 transition-colors"
          >
            {duplicateMutation.isPending ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            Duplicar mes anterior
            {data && data.previous_month_recurring_count > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-indigo-500/30 text-[10px]">
                {data.previous_month_recurring_count}
              </span>
            )}
          </button>
        </div>

        {/* Resumen P&L y Punto de Equilibrio del mes */}
        {summary && (
          <div className="p-4 rounded-xl bg-slate-950/90 border border-slate-800 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <p className="text-[11px] text-slate-400">Gastos Fijos ({month})</p>
                <p className="text-base font-bold tabular-nums text-amber-300 mt-0.5">
                  {formatMoneyFromCents(
                    summary.total_fixed_expenses_cents,
                    activeCurrency
                  )}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Utilidad Operativa</p>
                <p className="text-base font-bold tabular-nums text-slate-100 mt-0.5">
                  {formatMoneyFromCents(
                    summary.operating_profit_month_cents,
                    activeCurrency
                  )}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Utilidad Neta Empresa</p>
                <p
                  className={`text-base font-bold tabular-nums mt-0.5 ${
                    summary.company_net_profit_cents >= 0
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                  }`}
                >
                  {formatMoneyFromCents(
                    summary.company_net_profit_cents,
                    activeCurrency
                  )}
                </p>
              </div>
            </div>

            {summary.total_fixed_expenses_cents > 0 && (
              <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-300 flex items-center gap-1.5 font-medium">
                    <TrendingUp className="h-3.5 w-3.5 text-indigo-400" />
                    Punto de equilibrio del mes
                  </span>
                  <span className="tabular-nums font-semibold text-slate-200">
                    {summary.breakeven_orders_needed != null ? (
                      summary.orders_remaining_for_breakeven === 0 ? (
                        <span className="text-emerald-400">
                          Superado ({summary.delivered_orders_month} /{' '}
                          {summary.breakeven_orders_needed} entregas)
                        </span>
                      ) : (
                        <>
                          {summary.delivered_orders_month} /{' '}
                          {summary.breakeven_orders_needed} entregas (faltan{' '}
                          <span className="text-amber-300">
                            {summary.orders_remaining_for_breakeven}
                          </span>
                          )
                        </>
                      )
                    ) : (
                      'Registra entregas con margen positivo para calcular unidades'
                    )}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      (summary.breakeven_progress_pct ?? 0) >= 100
                        ? 'bg-emerald-500'
                        : 'bg-indigo-500'
                    }`}
                    style={{
                      width: `${Math.max(summary.breakeven_progress_pct ?? 0, 3)}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* Formulario rápido de nuevo gasto fijo */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim() || !amount) return;
            createMutation.mutate();
          }}
          className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-3"
        >
          <p className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5 text-indigo-400" />
            Agregar gasto fijo a {month}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
            >
              {EXPENSE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              placeholder="Ej. Alquiler taller / Sueldo asesora"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
            <input
              type="number"
              required
              min={0}
              step="0.01"
              placeholder={`Monto (${activeCurrency})`}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={recurring}
                onChange={(e) => setRecurring(e.target.checked)}
                className="rounded border-slate-700 bg-slate-950 text-indigo-500"
              />
              Gasto recurrente (se copiará al duplicar el próximo mes)
            </label>

            <button
              type="submit"
              disabled={createMutation.isPending || !name.trim() || !amount}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              Agregar gasto
            </button>
          </div>
        </form>

        {/* Lista de gastos cargados del mes */}
        <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
          {isLoading ? (
            <p className="text-xs text-slate-400 text-center py-4">
              Cargando gastos de {month}...
            </p>
          ) : expenses.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-5 border border-dashed border-slate-800 rounded-xl">
              No hay gastos fijos registrados en {month}. Agrega alquiler, planilla o herramientas, o usa <strong>Duplicar mes anterior</strong>.
            </p>
          ) : (
            expenses.map((exp) => (
              <div
                key={exp.id}
                className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-slate-950/75 border border-slate-800/90 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-slate-100 truncate">
                      {exp.name}
                    </span>
                    <StatusBadge label={exp.category} variant="slate" />
                    {exp.recurring && (
                      <span className="text-[10px] text-indigo-300">
                        Recurrente
                      </span>
                    )}
                  </div>
                  {exp.notes && (
                    <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                      {exp.notes}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-bold tabular-nums text-amber-300">
                    {formatMoneyFromCents(exp.amount_cents, activeCurrency)}
                  </span>
                  <button
                    type="button"
                    aria-label={`Eliminar ${exp.name}`}
                    disabled={deleteMutation.isPending}
                    onClick={() => deleteMutation.mutate(exp.id)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
};
