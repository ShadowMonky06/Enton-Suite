import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Award,
  Banknote,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  FileSpreadsheet,
  FileText,
  Lock,
  Printer,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Sliders,
  Sparkles,
  Target,
  Truck,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
import { EmptyState } from '../../components/ui/EmptyState';
import { KpiCard } from '../../components/ui/KpiCard';
import { Modal } from '../../components/ui/Modal';
import { KpiGridSkeleton, PanelSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { formatDateTime, formatMoneyFromCents } from '../../lib/formatters';
import { downloadXlsxWorkbook } from '../../lib/spreadsheetParser';
import {
  CommissionEligibilityRule,
  CommissionMode,
  CommissionOrderLine,
  CommissionSettlement,
  RepCommissionSummary,
} from '../../types/api';

function currentMonthIso(): string {
  return new Date().toISOString().slice(0, 7);
}

function shiftMonth(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split('-');
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

const MODE_LABELS: Record<CommissionMode, string> = {
  offer_default: '% de Oferta (con base asesor)',
  fixed_pct: '% Fijo por venta',
  per_order_fixed: 'Monto fijo por pedido',
  hybrid: 'Híbrido (% + monto fijo)',
};

const ELIGIBILITY_LABELS: Record<
  CommissionEligibilityRule,
  { short: string; detail: string }
> = {
  delivered_and_paid: {
    short: 'Entregado + Cobrado COD',
    detail:
      'Solo libera comisión cuando el pedido está Entregado y cobrado al 100% (saldo COD = 0).',
  },
  delivered_only: {
    short: 'Solo Entregado',
    detail:
      'Libera comisión al confirmar entrega al cliente (sin esperar conciliación de caja).',
  },
  won_any: {
    short: 'Al ganar venta',
    detail:
      'Libera comisión apenas pasa a Ganado (excluye pedidos devueltos o cancelados).',
  },
};

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  TRANSFER: 'Transferencia bancaria',
  YAPE_PLIN: 'Yape / Plin',
  CASH: 'Efectivo',
  OTHER: 'Otro medio',
};

function orderStateMeta(state: CommissionOrderLine['state']): {
  label: string;
  variant: 'emerald' | 'amber' | 'sky' | 'rose' | 'indigo';
} {
  switch (state) {
    case 'eligible':
      return { label: 'Listo a liquidar', variant: 'emerald' };
    case 'pending_delivery':
      return { label: 'En tránsito / despacho', variant: 'sky' };
    case 'pending_payment':
      return { label: 'Falta cobrar COD', variant: 'amber' };
    case 'returned':
      return { label: 'Devuelto (COD)', variant: 'rose' };
    case 'settled':
      return { label: 'Ya liquidado', variant: 'indigo' };
  }
}

function formatRuleSummary(rep: RepCommissionSummary, currency: string): string {
  const r = rep.rule;
  if (r.commission_mode === 'fixed_pct') {
    return `${r.rate_pct}% fijo`;
  }
  if (r.commission_mode === 'per_order_fixed') {
    return `${formatMoneyFromCents(r.fixed_per_order_cents, currency)} / pedido`;
  }
  if (r.commission_mode === 'hybrid') {
    return `${r.rate_pct}% + ${formatMoneyFromCents(r.fixed_per_order_cents, currency)}`;
  }
  return `% Oferta (base ${r.rate_pct}%)`;
}

export const CommissionsPanel: React.FC = () => {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [month, setMonth] = useState(currentMonthIso());
  const [subTab, setSubTab] = useState<'reps' | 'settlements'>('reps');

  // Modales interactivos
  const [ruleModalRep, setRuleModalRep] = useState<RepCommissionSummary | null>(
    null
  );
  const [detailRepId, setDetailRepId] = useState<string | null>(null);
  const [settleRep, setSettleRep] = useState<RepCommissionSummary | null>(null);
  const [paySettlement, setPaySettlement] =
    useState<CommissionSettlement | null>(null);
  const [receiptSettlementId, setReceiptSettlementId] = useState<string | null>(
    null
  );

  // Estado formulario Regla de Comisión
  const [ruleMode, setRuleMode] = useState<CommissionMode>('offer_default');
  const [ruleRatePct, setRuleRatePct] = useState('5');
  const [ruleFixedOrder, setRuleFixedOrder] = useState('0');
  const [ruleEligibility, setRuleEligibility] =
    useState<CommissionEligibilityRule>('delivered_and_paid');
  const [ruleGoal, setRuleGoal] = useState('0');
  const [ruleBonus, setRuleBonus] = useState('0');
  const [rulePenalty, setRulePenalty] = useState('0');
  const [ruleNotes, setRuleNotes] = useState('');

  // Estado formulario Liquidar Asesor
  const [settleAdj, setSettleAdj] = useState('0');
  const [settleNotes, setSettleNotes] = useState('');
  const [settleMarkPaid, setSettleMarkPaid] = useState(false);
  const [settlePayMethod, setSettlePayMethod] = useState<
    'TRANSFER' | 'YAPE_PLIN' | 'CASH' | 'OTHER'
  >('TRANSFER');
  const [settlePayRef, setSettlePayRef] = useState('');

  // Estado formulario Marcar como Pagada
  const [payMethod, setPayMethod] = useState<
    'TRANSFER' | 'YAPE_PLIN' | 'CASH' | 'OTHER'
  >('TRANSFER');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['commissions-summary', month],
    queryFn: () => apiClient.getCommissionsSummary(month),
  });

  const { data: repDetailData, isLoading: repDetailLoading } = useQuery({
    queryKey: ['commissions-rep-detail', detailRepId, month],
    queryFn: () => apiClient.getRepCommissionsDetail(detailRepId!, month),
    enabled: Boolean(detailRepId),
  });

  const { data: receiptData, isLoading: receiptLoading } = useQuery({
    queryKey: ['commission-settlement-detail', receiptSettlementId],
    queryFn: () => apiClient.getCommissionSettlementDetail(receiptSettlementId!),
    enabled: Boolean(receiptSettlementId),
  });

  const openRuleModal = (rep: RepCommissionSummary) => {
    setRuleModalRep(rep);
    setRuleMode(rep.rule.commission_mode);
    setRuleRatePct(String(rep.rule.rate_pct));
    setRuleFixedOrder((rep.rule.fixed_per_order_cents / 100).toFixed(2));
    setRuleEligibility(rep.rule.eligibility_rule);
    setRuleGoal((rep.rule.monthly_goal_cents / 100).toFixed(2));
    setRuleBonus((rep.rule.goal_bonus_cents / 100).toFixed(2));
    setRulePenalty((rep.rule.return_penalty_cents / 100).toFixed(2));
    setRuleNotes(rep.rule.notes || '');
  };

  const openSettleModal = (rep: RepCommissionSummary) => {
    setSettleRep(rep);
    setSettleAdj('0');
    setSettleNotes('');
    setSettleMarkPaid(false);
    setSettlePayMethod('TRANSFER');
    setSettlePayRef('');
  };

  const openPayModal = (st: CommissionSettlement) => {
    setPaySettlement(st);
    setPayMethod(
      (st.payment_method as 'TRANSFER' | 'YAPE_PLIN' | 'CASH' | 'OTHER') ||
        'TRANSFER'
    );
    setPayRef(st.payment_reference || '');
    setPayNotes(st.notes || '');
  };

  const saveRuleMutation = useMutation({
    mutationFn: async () => {
      if (!ruleModalRep) return;
      await apiClient.upsertRepCommissionRule(ruleModalRep.user_id, {
        commission_mode: ruleMode,
        rate_pct: Math.max(0, Math.min(100, Number(ruleRatePct) || 0)),
        fixed_per_order_cents: Math.max(
          0,
          Math.round((Number(ruleFixedOrder) || 0) * 100)
        ),
        eligibility_rule: ruleEligibility,
        monthly_goal_cents: Math.max(
          0,
          Math.round((Number(ruleGoal) || 0) * 100)
        ),
        goal_bonus_cents: Math.max(
          0,
          Math.round((Number(ruleBonus) || 0) * 100)
        ),
        return_penalty_cents: Math.max(
          0,
          Math.round((Number(rulePenalty) || 0) * 100)
        ),
        notes: ruleNotes.trim(),
      });
    },
    onSuccess: () => {
      setRuleModalRep(null);
      qc.invalidateQueries({ queryKey: ['commissions-summary'] });
      qc.invalidateQueries({ queryKey: ['commissions-rep-detail'] });
      toast({
        title: 'Regla de comisión guardada',
        description: 'Los montos elegibles del mes se recalcularon al instante.',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo guardar la regla',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const createSettlementMutation = useMutation({
    mutationFn: async (opts: { settleAll?: boolean }) => {
      if (opts.settleAll) {
        return apiClient.createCommissionSettlement({
          period_month: month,
          settle_all: true,
          notes: `Liquidación masiva de equipo (${month})`,
        });
      }
      if (!settleRep) return null;
      const adjCents = Math.round((Number(settleAdj) || 0) * 100);
      return apiClient.createCommissionSettlement({
        period_month: month,
        user_id: settleRep.user_id,
        manual_adjustment_cents: adjCents,
        notes: settleNotes.trim(),
        mark_as_paid: settleMarkPaid,
        payment_method: settleMarkPaid ? settlePayMethod : null,
        payment_reference: settleMarkPaid ? settlePayRef.trim() || null : null,
      });
    },
    onSuccess: (res) => {
      if (!res) return;
      setSettleRep(null);
      qc.invalidateQueries({ queryKey: ['commissions-summary'] });
      qc.invalidateQueries({ queryKey: ['commissions-rep-detail'] });
      toast({
        title:
          res.created_count > 1
            ? `${res.created_count} liquidaciones generadas`
            : 'Liquidación generada y bloqueada',
        description: `Los pedidos incluidos quedaron protegidos contra doble pago.`,
        variant: 'success',
      });
      setSubTab('settlements');
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo generar la liquidación',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const patchSettlementMutation = useMutation({
    mutationFn: async (payload: {
      id: string;
      status: 'paid' | 'voided';
      payment_method?: 'TRANSFER' | 'YAPE_PLIN' | 'CASH' | 'OTHER' | null;
      payment_reference?: string | null;
      notes?: string;
    }) => {
      return apiClient.patchCommissionSettlement(payload.id, {
        status: payload.status,
        payment_method: payload.payment_method,
        payment_reference: payload.payment_reference,
        notes: payload.notes,
      });
    },
    onSuccess: (_res, vars) => {
      setPaySettlement(null);
      qc.invalidateQueries({ queryKey: ['commissions-summary'] });
      qc.invalidateQueries({ queryKey: ['commissions-rep-detail'] });
      qc.invalidateQueries({ queryKey: ['commission-settlement-detail'] });
      toast({
        title:
          vars.status === 'paid'
            ? 'Liquidación marcada como Pagada'
            : 'Liquidación anulada y pedidos liberados',
        variant: vars.status === 'paid' ? 'success' : 'info',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'Error actualizando liquidación',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const handleExportPayrollXlsx = () => {
    if (!data) return;
    const cur = data.currency;
    downloadXlsxWorkbook(`planilla-comisiones-${data.period_month}.xlsx`, {
      sheetName: `Comisiones ${data.period_month}`,
      headers: [
        'Asesor',
        'Correo',
        'Cargo',
        'Regla',
        'Elegibilidad',
        'Pedidos Elegibles',
        'En Transito / Cobro',
        'Devueltos COD',
        `Ventas Calificadas (${cur})`,
        `Meta Mensual (${cur})`,
        `Comision Base (${cur})`,
        `Bono Meta (${cur})`,
        `Penalidades (${cur})`,
        `Neto por Liquidar (${cur})`,
        `Ya Liquidado (${cur})`,
        `Ya Pagado (${cur})`,
      ],
      rows: data.reps.map((r) => [
        r.name,
        r.email,
        r.role_label,
        formatRuleSummary(r, cur),
        ELIGIBILITY_LABELS[r.rule.eligibility_rule].short,
        r.eligible_orders_count,
        r.pending_delivery_count + r.pending_payment_count,
        r.returned_orders_count,
        Number((r.qualifying_goal_sales_cents / 100).toFixed(2)),
        Number((r.rule.monthly_goal_cents / 100).toFixed(2)),
        Number((r.eligible_base_commission_cents / 100).toFixed(2)),
        Number((r.pending_bonus_cents / 100).toFixed(2)),
        Number((r.unsettled_penalties_cents / 100).toFixed(2)),
        Number((r.net_payable_now_cents / 100).toFixed(2)),
        Number((r.already_settled_payout_cents / 100).toFixed(2)),
        Number((r.already_paid_payout_cents / 100).toFixed(2)),
      ]),
      colWidths: [22, 24, 18, 20, 22, 16, 18, 14, 20, 18, 18, 16, 16, 20, 18, 16],
      decimalCols: [8, 9, 10, 11, 12, 13, 14, 15],
    });
    toast({
      title: 'Planilla Excel (.xlsx) descargada',
      description: `planilla-comisiones-${data.period_month}.xlsx`,
      variant: 'success',
    });
  };

  const settlePreviewTotalCents = useMemo(() => {
    if (!settleRep) return 0;
    const adjCents = Math.round((Number(settleAdj) || 0) * 100);
    return Math.max(
      0,
      settleRep.eligible_base_commission_cents +
        settleRep.pending_bonus_cents +
        adjCents -
        settleRep.unsettled_penalties_cents
    );
  }, [settleRep, settleAdj]);

  if (isLoading || !data) {
    return (
      <div className="space-y-4">
        <KpiGridSkeleton count={4} />
        <PanelSkeleton rows={5} />
      </div>
    );
  }

  const isTeamScope = data.scope === 'team';
  const currency = data.currency;
  const selfRep = !isTeamScope ? data.reps[0] ?? null : null;

  return (
    <div className="space-y-5">
      {/* Cabecera y selector de periodo */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-base font-semibold text-slate-100 flex items-center gap-2">
              <Wallet className="h-4 w-4 text-emerald-400" />
              {isTeamScope
                ? 'Liquidación Automática de Comisiones de Asesores'
                : 'Mis Comisiones y Meta Mensual'}
            </h2>
            <StatusBadge
              label="Candado anti doble pago activo"
              variant="emerald"
            />
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {isTeamScope
              ? 'Calcula comisiones reales solo sobre pedidos entregados y cobrados (COD = 0), desbloquea bonos por meta y exporta planilla Excel en 1 clic.'
              : 'Consulta tus comisiones desbloqueadas, los pedidos COD pendientes de entrega/cobro y tu avance hacia el bono mensual.'}
          </p>
        </div>

        {/* Controles de mes y exportación */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex items-center rounded-xl bg-slate-900 border border-slate-800 p-1">
            <button
              type="button"
              onClick={() => setMonth((m) => shiftMonth(m, -1))}
              aria-label="Mes anterior"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <div className="inline-flex items-center gap-1.5 px-2">
              <Calendar className="h-3.5 w-3.5 text-indigo-400" />
              <input
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value || currentMonthIso())}
                className="bg-transparent text-xs font-semibold text-slate-100 outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setMonth((m) => shiftMonth(m, 1))}
              aria-label="Mes siguiente"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {isTeamScope && (
            <>
              <button
                type="button"
                onClick={handleExportPayrollXlsx}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
                Planilla Excel (.xlsx)
              </button>

              {data.totals.reps_ready_to_settle > 0 && (
                <button
                  type="button"
                  disabled={createSettlementMutation.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        `¿Generar liquidación para ${data.totals.reps_ready_to_settle} asesor(es) elegibles de ${month} por un total de ${formatMoneyFromCents(data.totals.net_payable_now_cents, currency)}?`
                      )
                    ) {
                      createSettlementMutation.mutate({ settleAll: true });
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white shadow-sm"
                >
                  <Banknote className="h-3.5 w-3.5" />
                  Liquidar equipo ({data.totals.reps_ready_to_settle})
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* KPIs principales */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard
          label={isTeamScope ? 'Listo para liquidar' : 'Listo para cobrar'}
          value={formatMoneyFromCents(
            data.totals.net_payable_now_cents,
            currency
          )}
          sublabel={`${data.totals.eligible_orders_count} pedido(s) elegible(s) sin liquidar`}
          icon={<CheckCircle2 className="h-4 w-4 text-emerald-400" />}
          accent="emerald"
        />
        <KpiCard
          label="Bloqueado (en tránsito / COD)"
          value={formatMoneyFromCents(
            data.totals.blocked_commission_cents,
            currency
          )}
          sublabel={`${data.totals.pending_delivery_count} en entrega · ${data.totals.pending_payment_count} sin cobrar COD`}
          icon={<Lock className="h-4 w-4 text-amber-400" />}
          accent="amber"
        />
        <KpiCard
          label="Ya liquidado en el periodo"
          value={formatMoneyFromCents(
            data.totals.already_settled_payout_cents,
            currency
          )}
          sublabel={`Pagado: ${formatMoneyFromCents(data.totals.already_paid_payout_cents, currency)} · ${data.totals.settled_orders_count} pedido(s)`}
          icon={<ShieldCheck className="h-4 w-4 text-indigo-400" />}
          accent="indigo"
        />
        <KpiCard
          label="Devoluciones COD (sin comisión)"
          value={String(data.totals.returned_orders_count)}
          sublabel="Pedidos rechazados excluidos automáticamente"
          icon={<RotateCcw className="h-4 w-4 text-rose-400" />}
          accent="rose"
        />
      </div>

      {/* Alerta de ventas sin propietario (solo dueño/agencia) */}
      {isTeamScope && data.unassigned_orders_count > 0 && (
        <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
            <p className="text-xs text-amber-100">
              Hay{' '}
              <strong>
                {data.unassigned_orders_count} pedido(s) ganado(s) (
                {formatMoneyFromCents(data.unassigned_sales_cents, currency)})
              </strong>{' '}
              en {month} sin un asesor asignado como propietario. Asígnales un responsable en el Embudo para calcular su comisión.
            </p>
          </div>
          <Link
            to="/pipeline"
            className="text-xs font-semibold text-amber-300 hover:underline shrink-0"
          >
            Ir al Embudo →
          </Link>
        </div>
      )}

      {/* ==================== VISTA PRIVADA ASESOR (CLIENT_MEMBER) ==================== */}
      {!isTeamScope && selfRep ? (
        <div className="space-y-5">
          {/* Tarjeta personal de regla + meta mensual */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/85 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <p className="text-xs text-slate-400">Tu esquema vigente</p>
                <p className="text-sm font-semibold text-slate-100">
                  {formatRuleSummary(selfRep, currency)} ·{' '}
                  <span className="text-emerald-300">
                    {ELIGIBILITY_LABELS[selfRep.rule.eligibility_rule].short}
                  </span>
                </p>
              </div>
              {selfRep.rule.return_penalty_cents > 0 && (
                <StatusBadge
                  label={`Penalidad devolución: -${formatMoneyFromCents(selfRep.rule.return_penalty_cents, currency)}`}
                  variant="rose"
                />
              )}
            </div>

            {selfRep.rule.monthly_goal_cents > 0 && (
              <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                    <Target className="h-3.5 w-3.5 text-indigo-400" />
                    Meta mensual:{' '}
                    {formatMoneyFromCents(
                      selfRep.qualifying_goal_sales_cents,
                      currency
                    )}{' '}
                    /{' '}
                    {formatMoneyFromCents(
                      selfRep.rule.monthly_goal_cents,
                      currency
                    )}
                  </span>
                  <span className="font-bold text-indigo-300">
                    {selfRep.goal_progress_pct ?? 0}%
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      selfRep.goal_reached ? 'bg-emerald-500' : 'bg-indigo-500'
                    }`}
                    style={{
                      width: `${Math.min(100, selfRep.goal_progress_pct ?? 0)}%`,
                    }}
                  />
                </div>
                {selfRep.rule.goal_bonus_cents > 0 && (
                  <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                    <Award className="h-3.5 w-3.5 text-amber-400" />
                    {selfRep.goal_reached ? (
                      <span className="text-emerald-300 font-semibold">
                        ¡Meta alcanzada! Bono de{' '}
                        {formatMoneyFromCents(
                          selfRep.rule.goal_bonus_cents,
                          currency
                        )}{' '}
                        {selfRep.goal_bonus_already_paid
                          ? 'ya incluido en liquidación.'
                          : 'desbloqueado para tu próxima liquidación.'}
                      </span>
                    ) : (
                      <span>
                        Al cumplir tu meta desbloqueas un bono extra de{' '}
                        <strong className="text-slate-200">
                          {formatMoneyFromCents(
                            selfRep.rule.goal_bonus_cents,
                            currency
                          )}
                        </strong>
                        .
                      </span>
                    )}
                  </p>
                )}
              </div>
            )}
          </section>

          {/* Pedidos propios del asesor */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/85 p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-100">
              Detalle de tus pedidos en {month} ({(selfRep.orders ?? []).length})
            </h3>
            <OrdersBreakdownTable
              orders={selfRep.orders ?? []}
              currency={currency}
            />
          </section>

          {/* Liquidaciones propias del asesor */}
          {data.settlements.length > 0 && (
            <section className="rounded-2xl border border-slate-800 bg-slate-900/85 p-4 space-y-3">
              <h3 className="text-sm font-semibold text-slate-100">
                Tus boletas de liquidación ({data.settlements.length})
              </h3>
              <SettlementsTable
                settlements={data.settlements}
                canManage={false}
                onViewReceipt={(id) => setReceiptSettlementId(id)}
                onMarkPaid={() => undefined}
                onVoid={() => undefined}
              />
            </section>
          )}
        </div>
      ) : (
        /* ==================== VISTA EQUIPO (OWNER / AGENCY) ==================== */
        <div className="space-y-4">
          {/* Sub-pestañas Equipo / Historial de Planillas */}
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-900 border border-slate-800 overflow-x-auto no-scrollbar max-w-full">
            <button
              type="button"
              onClick={() => setSubTab('reps')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                subTab === 'reps'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              Asesores del Equipo ({data.reps.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('settlements')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                subTab === 'settlements'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              Historial de Liquidaciones ({data.settlements.length})
            </button>
          </div>

          {subTab === 'reps' ? (
            data.reps.length === 0 ? (
              <EmptyState
                icon={<Users className="h-6 w-6" />}
                title="No hay asesores registrados"
                description="Agrega miembros en Configuración → Equipo para asignar ventas y liquidar comisiones."
              />
            ) : (
              <div className="space-y-3">
                {data.reps.map((rep) => {
                  const canSettle =
                    rep.eligible_orders_count > 0 || rep.pending_bonus_cents > 0;
                  const initials = rep.name
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((w) => w[0]?.toUpperCase() || '')
                    .join('');

                  return (
                    <article
                      key={rep.user_id}
                      className="rounded-2xl border border-slate-800 bg-slate-900/85 p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4 hover:border-slate-700 transition-colors"
                    >
                      {/* Identidad + Regla + Contadores + Meta */}
                      <div className="space-y-2.5 min-w-0 flex-1">
                        <div className="flex items-center gap-3 flex-wrap">
                          <span className="h-9 w-9 rounded-xl bg-indigo-600/20 border border-indigo-500/35 text-indigo-300 text-xs font-bold flex items-center justify-center shrink-0">
                            {initials || 'AS'}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="text-sm font-semibold text-slate-100">
                                {rep.name}
                              </h3>
                              <span className="text-[11px] text-slate-400">
                                {rep.role_label}
                              </span>
                              {!rep.active && (
                                <StatusBadge label="Inactivo" variant="slate" />
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-[10px] font-semibold text-indigo-300">
                                <Sliders className="h-2.5 w-2.5" />
                                {formatRuleSummary(rep, currency)}
                              </span>
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-[10px] font-medium text-slate-300">
                                {ELIGIBILITY_LABELS[rep.rule.eligibility_rule].short}
                              </span>
                              {rep.rule.return_penalty_cents > 0 && (
                                <span className="px-2 py-0.5 rounded-md bg-rose-500/10 border border-rose-500/30 text-[10px] font-medium text-rose-300">
                                  Penalidad dev.: -
                                  {formatMoneyFromCents(
                                    rep.rule.return_penalty_cents,
                                    currency
                                  )}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Contadores de pedidos */}
                        <div className="flex items-center gap-2 flex-wrap text-[11px]">
                          <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-semibold">
                            ✓ {rep.eligible_orders_count} elegible(s)
                          </span>
                          {(rep.pending_delivery_count > 0 ||
                            rep.pending_payment_count > 0) && (
                            <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 font-medium inline-flex items-center gap-1">
                              <Truck className="h-3 w-3" />
                              {rep.pending_delivery_count} en entrega ·{' '}
                              {rep.pending_payment_count} sin cobrar
                            </span>
                          )}
                          {rep.returned_orders_count > 0 && (
                            <span className="px-2 py-0.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-300 font-medium">
                              ↩ {rep.returned_orders_count} devuelto(s)
                            </span>
                          )}
                          {rep.settled_orders_count > 0 && (
                            <span className="px-2 py-0.5 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 font-medium">
                              🧾 {rep.settled_orders_count} ya liquidado(s)
                            </span>
                          )}
                          <span className="text-slate-400">
                            Ventas calificadas:{' '}
                            <strong className="text-slate-200">
                              {formatMoneyFromCents(
                                rep.qualifying_goal_sales_cents,
                                currency
                              )}
                            </strong>
                          </span>
                        </div>

                        {/* Barra de Meta Mensual + Bono */}
                        {rep.rule.monthly_goal_cents > 0 && (
                          <div className="max-w-md space-y-1">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-slate-400 flex items-center gap-1">
                                <Target className="h-3 w-3 text-indigo-400" />
                                Meta:{' '}
                                {formatMoneyFromCents(
                                  rep.rule.monthly_goal_cents,
                                  currency
                                )}
                                {rep.rule.goal_bonus_cents > 0 && (
                                  <span className="text-amber-300 font-semibold ml-1">
                                    (Bono{' '}
                                    {formatMoneyFromCents(
                                      rep.rule.goal_bonus_cents,
                                      currency
                                    )}
                                    )
                                  </span>
                                )}
                              </span>
                              <span
                                className={`font-bold ${
                                  rep.goal_reached
                                    ? 'text-emerald-300'
                                    : 'text-indigo-300'
                                }`}
                              >
                                {rep.goal_progress_pct ?? 0}%
                                {rep.goal_reached ? ' 🏆' : ''}
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  rep.goal_reached
                                    ? 'bg-emerald-500'
                                    : 'bg-indigo-500'
                                }`}
                                style={{
                                  width: `${Math.min(100, rep.goal_progress_pct ?? 0)}%`,
                                }}
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Totales financieros + Acciones */}
                      <div className="flex flex-col sm:flex-row xl:flex-col items-start sm:items-center xl:items-end justify-between gap-3 shrink-0 border-t xl:border-t-0 border-slate-800 pt-3 xl:pt-0">
                        <div className="flex items-center gap-4 flex-wrap xl:justify-end">
                          <div className="text-left xl:text-right">
                            <p className="text-[10px] uppercase tracking-wider text-slate-400">
                              Neto por liquidar
                            </p>
                            <p className="text-base font-bold text-emerald-400 tabular-nums">
                              {formatMoneyFromCents(
                                rep.net_payable_now_cents,
                                currency
                              )}
                            </p>
                            {(rep.pending_bonus_cents > 0 ||
                              rep.unsettled_penalties_cents > 0) && (
                              <p className="text-[10px] text-slate-400">
                                Base{' '}
                                {formatMoneyFromCents(
                                  rep.eligible_base_commission_cents,
                                  currency
                                )}
                                {rep.pending_bonus_cents > 0 &&
                                  ` + Bono ${formatMoneyFromCents(rep.pending_bonus_cents, currency)}`}
                                {rep.unsettled_penalties_cents > 0 &&
                                  ` - Pen. ${formatMoneyFromCents(rep.unsettled_penalties_cents, currency)}`}
                              </p>
                            )}
                          </div>

                          {rep.blocked_commission_cents > 0 && (
                            <div className="text-left xl:text-right">
                              <p className="text-[10px] uppercase tracking-wider text-slate-500">
                                Bloqueado COD
                              </p>
                              <p className="text-xs font-semibold text-amber-300 tabular-nums">
                                {formatMoneyFromCents(
                                  rep.blocked_commission_cents,
                                  currency
                                )}
                              </p>
                            </div>
                          )}

                          {rep.already_settled_payout_cents > 0 && (
                            <div className="text-left xl:text-right">
                              <p className="text-[10px] uppercase tracking-wider text-slate-500">
                                Ya liquidado
                              </p>
                              <p className="text-xs font-semibold text-indigo-300 tabular-nums">
                                {formatMoneyFromCents(
                                  rep.already_settled_payout_cents,
                                  currency
                                )}
                              </p>
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => openRuleModal(rep)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200"
                          >
                            <Settings2 className="h-3.5 w-3.5 text-slate-400" />
                            Regla
                          </button>

                          <button
                            type="button"
                            onClick={() => setDetailRepId(rep.user_id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200"
                          >
                            <Eye className="h-3.5 w-3.5 text-sky-400" />
                            Ver pedidos
                          </button>

                          <button
                            type="button"
                            disabled={!canSettle}
                            onClick={() => openSettleModal(rep)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white"
                          >
                            <Banknote className="h-3.5 w-3.5" />
                            Liquidar
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : (
            /* ==================== HISTORIAL DE LIQUIDACIONES ==================== */
            data.settlements.length === 0 ? (
              <EmptyState
                icon={<FileText className="h-6 w-6" />}
                title={`Sin liquidaciones generadas en ${month}`}
                description="Cuando liquides a un asesor o al equipo completo, la boleta inmutable aparecerá aquí lista para marcar como pagada o imprimir."
              />
            ) : (
              <SettlementsTable
                settlements={data.settlements}
                canManage={true}
                onViewReceipt={(id) => setReceiptSettlementId(id)}
                onMarkPaid={(st) => openPayModal(st)}
                onVoid={(st) => {
                  if (
                    window.confirm(
                      `¿Anular la liquidación de ${st.rep_name} por ${formatMoneyFromCents(st.total_payout_cents, st.currency)}? Los pedidos incluidos volverán a quedar disponibles para liquidar.`
                    )
                  ) {
                    patchSettlementMutation.mutate({
                      id: st.id,
                      status: 'voided',
                    });
                  }
                }}
              />
            )
          )}
        </div>
      )}

      {/* ==================== MODAL 1: CONFIGURAR REGLA POR ASESOR ==================== */}
      <Modal
        open={Boolean(ruleModalRep)}
        onClose={() => setRuleModalRep(null)}
        title={`Regla de comisión · ${ruleModalRep?.name ?? ''}`}
        subtitle="Define cómo calcula Enton Suite la comisión, cuándo se desbloquea y el bono por meta mensual."
        size="lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveRuleMutation.mutate();
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Modalidad de cálculo
              </label>
              <select
                value={ruleMode}
                onChange={(e) => setRuleMode(e.target.value as CommissionMode)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                {(Object.keys(MODE_LABELS) as CommissionMode[]).map((k) => (
                  <option key={k} value={k}>
                    {MODE_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                ¿Cuándo se desbloquea la comisión?
              </label>
              <select
                value={ruleEligibility}
                onChange={(e) =>
                  setRuleEligibility(
                    e.target.value as CommissionEligibilityRule
                  )
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                {(
                  Object.keys(ELIGIBILITY_LABELS) as CommissionEligibilityRule[]
                ).map((k) => (
                  <option key={k} value={k}>
                    {ELIGIBILITY_LABELS[k].short}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <p className="text-[11px] text-slate-400 bg-slate-950/75 border border-slate-800 rounded-xl px-3 py-2">
            {ELIGIBILITY_LABELS[ruleEligibility].detail}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {ruleMode !== 'per_order_fixed' && (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  {ruleMode === 'offer_default'
                    ? 'Porcentaje respaldo si oferta tiene 0% (%)'
                    : 'Porcentaje sobre venta (%)'}
                </label>
                <input
                  type="number"
                  step="0.1"
                  min={0}
                  max={100}
                  value={ruleRatePct}
                  onChange={(e) => setRuleRatePct(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
                />
              </div>
            )}

            {(ruleMode === 'per_order_fixed' || ruleMode === 'hybrid') && (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Monto fijo por pedido ({currency})
                </label>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  value={ruleFixedOrder}
                  onChange={(e) => setRuleFixedOrder(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-xl bg-slate-900/75 border border-slate-800">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Meta mensual ({currency})
              </label>
              <input
                type="number"
                step="10"
                min={0}
                value={ruleGoal}
                onChange={(e) => setRuleGoal(e.target.value)}
                placeholder="0 = sin meta"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Bono al cumplir meta ({currency})
              </label>
              <input
                type="number"
                step="10"
                min={0}
                value={ruleBonus}
                onChange={(e) => setRuleBonus(e.target.value)}
                placeholder="0"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Penalidad por devolución ({currency})
              </label>
              <input
                type="number"
                step="1"
                min={0}
                value={rulePenalty}
                onChange={(e) => setRulePenalty(e.target.value)}
                placeholder="0"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Notas internas (opcional)
            </label>
            <input
              type="text"
              value={ruleNotes}
              onChange={(e) => setRuleNotes(e.target.value)}
              placeholder="Ej. Esquema closer senior con meta mensual de S/ 15,000"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setRuleModalRep(null)}
              className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-medium text-slate-300"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saveRuleMutation.isPending}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
            >
              {saveRuleMutation.isPending ? 'Guardando...' : 'Guardar regla'}
            </button>
          </div>
        </form>
      </Modal>

      {/* ==================== MODAL 2: DETALLE PEDIDO POR PEDIDO ==================== */}
      <Modal
        open={Boolean(detailRepId)}
        onClose={() => setDetailRepId(null)}
        title={`Pedidos de ${repDetailData?.rep.name ?? 'Asesor'} · ${month}`}
        subtitle="Desglose completo de qué pedidos están listos para liquidar, cuáles siguen bloqueados por COD y cuáles ya se pagaron."
        size="xl"
      >
        {repDetailLoading || !repDetailData ? (
          <PanelSkeleton rows={4} />
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap p-3 rounded-xl bg-slate-900/80 border border-slate-800 text-xs">
              <div>
                <span className="text-slate-400">Esquema: </span>
                <strong className="text-slate-100">
                  {formatRuleSummary(repDetailData.rep, currency)}
                </strong>
                <span className="text-slate-500 mx-2">·</span>
                <span className="text-emerald-300 font-medium">
                  {
                    ELIGIBILITY_LABELS[repDetailData.rep.rule.eligibility_rule]
                      .short
                  }
                </span>
              </div>
              <div className="font-bold text-emerald-400">
                Neto por liquidar:{' '}
                {formatMoneyFromCents(
                  repDetailData.rep.net_payable_now_cents,
                  currency
                )}
              </div>
            </div>

            <OrdersBreakdownTable
              orders={repDetailData.rep.orders ?? []}
              currency={currency}
            />
          </div>
        )}
      </Modal>

      {/* ==================== MODAL 3: GENERAR LIQUIDACIÓN ==================== */}
      <Modal
        open={Boolean(settleRep)}
        onClose={() => setSettleRep(null)}
        title={`Generar liquidación · ${settleRep?.name ?? ''}`}
        subtitle={`Periodo ${month} · Todos los pedidos elegibles incluidos quedarán bloqueados contra doble pago.`}
        size="lg"
      >
        {settleRep && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createSettlementMutation.mutate({ settleAll: false });
            }}
            className="space-y-4"
          >
            <div className="rounded-xl bg-slate-950/90 border border-slate-800 p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-400">
                  Comisión base ({settleRep.eligible_orders_count} pedido(s) elegibles)
                </span>
                <span className="font-semibold text-slate-100 tabular-nums">
                  {formatMoneyFromCents(
                    settleRep.eligible_base_commission_cents,
                    currency
                  )}
                </span>
              </div>
              {settleRep.pending_bonus_cents > 0 && (
                <div className="flex justify-between text-emerald-300">
                  <span className="flex items-center gap-1">
                    <Sparkles className="h-3.5 w-3.5" />
                    Bono por meta mensual alcanzada
                  </span>
                  <span className="font-semibold tabular-nums">
                    +
                    {formatMoneyFromCents(
                      settleRep.pending_bonus_cents,
                      currency
                    )}
                  </span>
                </div>
              )}
              {settleRep.unsettled_penalties_cents > 0 && (
                <div className="flex justify-between text-rose-300">
                  <span>
                    Penalidades por devolución ({settleRep.unsettled_returned_count})
                  </span>
                  <span className="font-semibold tabular-nums">
                    -
                    {formatMoneyFromCents(
                      settleRep.unsettled_penalties_cents,
                      currency
                    )}
                  </span>
                </div>
              )}
              <div className="pt-2 mt-2 border-t border-slate-800 flex justify-between items-center">
                <span className="font-semibold text-slate-200">
                  Total neto a pagar
                </span>
                <span className="text-lg font-bold text-emerald-400 tabular-nums">
                  {formatMoneyFromCents(settlePreviewTotalCents, currency)}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Ajuste manual (+/- en {currency}, ej. -20 adelanto o +50 incentivo)
                </label>
                <input
                  type="number"
                  step="0.5"
                  value={settleAdj}
                  onChange={(e) => setSettleAdj(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Observación / Nota en boleta
                </label>
                <input
                  type="text"
                  value={settleNotes}
                  onChange={(e) => setSettleNotes(e.target.value)}
                  placeholder="Ej. Quincena 2 / Cierre del mes"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>
            </div>

            <label className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-900/75 border border-slate-800 cursor-pointer text-xs text-slate-200">
              <input
                type="checkbox"
                checked={settleMarkPaid}
                onChange={(e) => setSettleMarkPaid(e.target.checked)}
                className="rounded border-slate-600"
              />
              Marcar como pagada inmediatamente (registrar medio de pago y voucher)
            </label>

            {settleMarkPaid && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    Medio de pago
                  </label>
                  <select
                    value={settlePayMethod}
                    onChange={(e) =>
                      setSettlePayMethod(
                        e.target.value as
                          | 'TRANSFER'
                          | 'YAPE_PLIN'
                          | 'CASH'
                          | 'OTHER'
                      )
                    }
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  >
                    {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    Nro. operación / Referencia
                  </label>
                  <input
                    type="text"
                    value={settlePayRef}
                    onChange={(e) => setSettlePayRef(e.target.value)}
                    placeholder="Ej. BCP-994821"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setSettleRep(null)}
                className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-medium text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={createSettlementMutation.isPending}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
              >
                {createSettlementMutation.isPending
                  ? 'Liquidando...'
                  : settleMarkPaid
                    ? 'Liquidar y marcar Pagada'
                    : 'Confirmar liquidación'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* ==================== MODAL 4: MARCAR LIQUIDACIÓN PAGADA ==================== */}
      <Modal
        open={Boolean(paySettlement)}
        onClose={() => setPaySettlement(null)}
        title={`Registrar pago · ${paySettlement?.rep_name ?? ''}`}
        subtitle={
          paySettlement
            ? `Total a desembolsar: ${formatMoneyFromCents(paySettlement.total_payout_cents, paySettlement.currency)}`
            : ''
        }
        size="md"
      >
        {paySettlement && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              patchSettlementMutation.mutate({
                id: paySettlement.id,
                status: 'paid',
                payment_method: payMethod,
                payment_reference: payRef.trim() || null,
                notes: payNotes.trim(),
              });
            }}
            className="space-y-3"
          >
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Medio de pago
              </label>
              <select
                value={payMethod}
                onChange={(e) =>
                  setPayMethod(
                    e.target.value as
                      | 'TRANSFER'
                      | 'YAPE_PLIN'
                      | 'CASH'
                      | 'OTHER'
                  )
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Código de operación / Voucher
              </label>
              <input
                type="text"
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                placeholder="Ej. YAPE-448102"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Observación (opcional)
              </label>
              <input
                type="text"
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setPaySettlement(null)}
                className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-medium text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={patchSettlementMutation.isPending}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
              >
                Confirmar pago
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* ==================== MODAL 5: BOLETA / COMPROBANTE IMPRIMIBLE ==================== */}
      <Modal
        open={Boolean(receiptSettlementId)}
        onClose={() => setReceiptSettlementId(null)}
        title="Boleta de Liquidación de Comisiones"
        subtitle={
          receiptData
            ? `${receiptData.tenant_name} · Periodo ${receiptData.settlement.period_month}`
            : ''
        }
        size="xl"
      >
        {receiptLoading || !receiptData ? (
          <PanelSkeleton rows={4} />
        ) : (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3 flex-wrap p-4 rounded-xl bg-slate-950/90 border border-slate-800">
              <div className="space-y-1">
                <p className="text-[11px] uppercase tracking-wider text-slate-400">
                  Asesor beneficiario
                </p>
                <p className="text-base font-bold text-slate-100">
                  {receiptData.settlement.rep_name}
                </p>
                <p className="text-xs text-slate-400">
                  {receiptData.settlement.rep_email} · Emitida{' '}
                  {formatDateTime(receiptData.settlement.created_at)}
                </p>
              </div>
              <div className="text-right space-y-1">
                <StatusBadge
                  label={
                    receiptData.settlement.status === 'paid'
                      ? 'Pagada'
                      : receiptData.settlement.status === 'voided'
                        ? 'Anulada'
                        : 'Aprobada'
                  }
                  variant={
                    receiptData.settlement.status === 'paid'
                      ? 'emerald'
                      : receiptData.settlement.status === 'voided'
                        ? 'rose'
                        : 'indigo'
                  }
                />
                <p className="text-xl font-bold text-emerald-400 tabular-nums">
                  {formatMoneyFromCents(
                    receiptData.settlement.total_payout_cents,
                    receiptData.settlement.currency
                  )}
                </p>
                {receiptData.settlement.payment_method && (
                  <p className="text-[11px] text-slate-400">
                    {PAYMENT_METHOD_LABELS[
                      receiptData.settlement.payment_method
                    ] || receiptData.settlement.payment_method}
                    {receiptData.settlement.payment_reference
                      ? ` · Ref: ${receiptData.settlement.payment_reference}`
                      : ''}
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                <p className="text-[10px] text-slate-400">Comisión base</p>
                <p className="font-semibold text-slate-100 tabular-nums mt-0.5">
                  {formatMoneyFromCents(
                    receiptData.settlement.base_commission_cents,
                    receiptData.settlement.currency
                  )}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                <p className="text-[10px] text-slate-400">Bono meta</p>
                <p className="font-semibold text-emerald-300 tabular-nums mt-0.5">
                  +
                  {formatMoneyFromCents(
                    receiptData.settlement.bonus_cents,
                    receiptData.settlement.currency
                  )}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                <p className="text-[10px] text-slate-400">Penalidades</p>
                <p className="font-semibold text-rose-300 tabular-nums mt-0.5">
                  -
                  {formatMoneyFromCents(
                    receiptData.settlement.penalties_cents,
                    receiptData.settlement.currency
                  )}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                <p className="text-[10px] text-slate-400">Ajuste manual</p>
                <p className="font-semibold text-sky-300 tabular-nums mt-0.5">
                  {receiptData.settlement.manual_adjustment_cents >= 0 ? '+' : ''}
                  {formatMoneyFromCents(
                    receiptData.settlement.manual_adjustment_cents,
                    receiptData.settlement.currency
                  )}
                </p>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-950 text-[10px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-3 py-2">Pedido / Oferta</th>
                    <th className="px-3 py-2">Cliente</th>
                    <th className="px-3 py-2 text-right">Venta</th>
                    <th className="px-3 py-2 text-right">Comisión</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {receiptData.items.map((it) => (
                    <tr key={it.id} className="bg-slate-900/60">
                      <td className="px-3 py-2">
                        <p className="font-medium text-slate-100">
                          {it.offer_name}
                        </p>
                        {it.deal_title && (
                          <p className="text-[10px] text-slate-500">
                            {it.deal_title}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2 text-slate-300">
                        {it.contact_name || '—'}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-300">
                        {formatMoneyFromCents(
                          it.gross_revenue_cents,
                          receiptData.settlement.currency
                        )}
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-semibold tabular-nums ${
                          it.item_kind === 'return_penalty'
                            ? 'text-rose-400'
                            : 'text-emerald-400'
                        }`}
                      >
                        {formatMoneyFromCents(
                          it.commission_cents,
                          receiptData.settlement.currency
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {receiptData.settlement.notes && (
              <p className="text-xs text-slate-400 bg-slate-900/70 border border-slate-800 rounded-xl px-3 py-2">
                Notas: {receiptData.settlement.notes}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800 print:hidden">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
              >
                <Printer className="h-3.5 w-3.5" />
                Imprimir / PDF
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

const OrdersBreakdownTable: React.FC<{
  orders: CommissionOrderLine[];
  currency: string;
}> = ({ orders, currency }) => {
  if (orders.length === 0) {
    return (
      <EmptyState
        icon={<Clock className="h-5 w-5" />}
        title="Sin pedidos cerrados en este periodo"
        description="Apenas cierres ventas con ofertas en el Embudo aparecerán aquí con su estado de entrega, cobro COD y comisión."
      />
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-800">
      <table className="w-full text-xs text-left">
        <thead className="bg-slate-950 text-[10px] uppercase tracking-wider text-slate-400">
          <tr>
            <th className="px-3 py-2">Pedido / Oferta</th>
            <th className="px-3 py-2">Estado comisión</th>
            <th className="px-3 py-2 text-right">Venta</th>
            <th className="px-3 py-2 text-right">Saldo COD</th>
            <th className="px-3 py-2">Tasa</th>
            <th className="px-3 py-2 text-right">Comisión</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/80">
          {orders.map((o) => {
            const st = orderStateMeta(o.state);
            return (
              <tr key={o.sale_id} className="bg-slate-900/60 hover:bg-slate-800/40">
                <td className="px-3 py-2.5">
                  <Link
                    to={`/deals/${o.deal_id}`}
                    className="font-semibold text-slate-100 hover:text-indigo-300"
                  >
                    {o.offer_name}
                  </Link>
                  <p className="text-[10px] text-slate-400">
                    {o.contact_name || o.deal_title} ·{' '}
                    {formatDateTime(o.sold_at)}
                  </p>
                </td>
                <td className="px-3 py-2.5">
                  <StatusBadge label={st.label} variant={st.variant} />
                  <p className="text-[10px] text-slate-500 mt-0.5 max-w-[220px]">
                    {o.state_reason}
                  </p>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums text-slate-200">
                  {formatMoneyFromCents(o.gross_revenue_cents, currency)}
                </td>
                <td
                  className={`px-3 py-2.5 text-right tabular-nums font-medium ${
                    o.balance_due_cents > 0 ? 'text-amber-300' : 'text-emerald-400'
                  }`}
                >
                  {o.balance_due_cents > 0
                    ? formatMoneyFromCents(o.balance_due_cents, currency)
                    : 'Cobrado'}
                </td>
                <td className="px-3 py-2.5 text-[11px] text-slate-400">
                  {o.rate_applied_label}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums font-semibold">
                  {o.state === 'returned' ? (
                    <span className="text-rose-400">
                      {o.penalty_cents > 0
                        ? `-${formatMoneyFromCents(o.penalty_cents, currency)}`
                        : formatMoneyFromCents(0, currency)}
                    </span>
                  ) : o.state === 'pending_delivery' ||
                    o.state === 'pending_payment' ? (
                    <span className="text-amber-300">
                      {formatMoneyFromCents(
                        o.potential_commission_cents,
                        currency
                      )}{' '}
                      <span className="text-[10px] font-normal">(bloq.)</span>
                    </span>
                  ) : (
                    <span className="text-emerald-400">
                      {formatMoneyFromCents(o.commission_cents, currency)}
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

const SettlementsTable: React.FC<{
  settlements: CommissionSettlement[];
  canManage: boolean;
  onViewReceipt: (id: string) => void;
  onMarkPaid: (st: CommissionSettlement) => void;
  onVoid: (st: CommissionSettlement) => void;
}> = ({ settlements, canManage, onViewReceipt, onMarkPaid, onVoid }) => (
  <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/85">
    <table className="w-full text-xs text-left">
      <thead className="bg-slate-950 text-[10px] uppercase tracking-wider text-slate-400">
        <tr>
          <th className="px-4 py-2.5">Asesor</th>
          <th className="px-3 py-2.5">Estado</th>
          <th className="px-3 py-2.5 text-center">Pedidos</th>
          <th className="px-3 py-2.5 text-right">Base + Bono</th>
          <th className="px-3 py-2.5 text-right">Total a Pagar</th>
          <th className="px-3 py-2.5">Pago</th>
          <th className="px-4 py-2.5 text-right">Acciones</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-800/80">
        {settlements.map((st) => (
          <tr key={st.id} className="hover:bg-slate-800/40">
            <td className="px-4 py-3">
              <p className="font-semibold text-slate-100">{st.rep_name}</p>
              <p className="text-[10px] text-slate-500">
                {formatDateTime(st.created_at)}
              </p>
            </td>
            <td className="px-3 py-3">
              <StatusBadge
                label={
                  st.status === 'paid'
                    ? 'Pagada'
                    : st.status === 'voided'
                      ? 'Anulada'
                      : 'Aprobada'
                }
                variant={
                  st.status === 'paid'
                    ? 'emerald'
                    : st.status === 'voided'
                      ? 'rose'
                      : 'indigo'
                }
              />
            </td>
            <td className="px-3 py-3 text-center tabular-nums text-slate-200">
              {st.eligible_orders_count}
            </td>
            <td className="px-3 py-3 text-right tabular-nums text-slate-300">
              {formatMoneyFromCents(st.base_commission_cents, st.currency)}
              {st.bonus_cents > 0 && (
                <span className="block text-[10px] text-emerald-300">
                  +{formatMoneyFromCents(st.bonus_cents, st.currency)} bono
                </span>
              )}
            </td>
            <td className="px-3 py-3 text-right font-bold tabular-nums text-emerald-400">
              {formatMoneyFromCents(st.total_payout_cents, st.currency)}
            </td>
            <td className="px-3 py-3 text-[11px] text-slate-400">
              {st.payment_method ? (
                <>
                  <span className="text-slate-200">
                    {PAYMENT_METHOD_LABELS[st.payment_method] ||
                      st.payment_method}
                  </span>
                  {st.payment_reference && (
                    <span className="block text-[10px] text-slate-500">
                      Ref: {st.payment_reference}
                    </span>
                  )}
                </>
              ) : (
                'Pendiente'
              )}
            </td>
            <td className="px-4 py-3 text-right">
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onViewReceipt(st.id)}
                  className="px-2.5 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-[11px] font-medium text-slate-200"
                >
                  Boleta
                </button>
                {canManage && st.status === 'approved' && (
                  <button
                    type="button"
                    onClick={() => onMarkPaid(st)}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-[11px] font-semibold text-emerald-300"
                  >
                    Marcar pagada
                  </button>
                )}
                {canManage && st.status !== 'voided' && (
                  <button
                    type="button"
                    onClick={() => onVoid(st)}
                    title="Anular y liberar pedidos"
                    className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);
