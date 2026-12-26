import React from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Circle,
  Handshake,
  Kanban,
  Rocket,
  TrendingUp,
  Trophy,
  X,
} from 'lucide-react';
import { EmptyState } from '../../components/ui/EmptyState';
import { KpiCard } from '../../components/ui/KpiCard';
import { KpiGridSkeleton, PanelSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { formatDateShort, formatMoneyFromCents } from '../../lib/formatters';

export const DashboardPage: React.FC = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading } = useQuery({
    queryKey: ['dashboard-summary'],
    queryFn: apiClient.getDashboardSummary,
  });

  const completeTaskMutation = useMutation({
    mutationFn: (id: string) => apiClient.toggleActivityComplete(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      toast({ title: 'Tarea completada', description: 'Tu lista de pendientes se actualizó.' });
    },
  });

  const dismissOnboardingMutation = useMutation({
    mutationFn: apiClient.dismissDashboardOnboarding,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    },
  });

  if (isLoading || !data) {
    return (
      <div className="space-y-5">
        <div className="space-y-2">
          <div className="h-6 w-48 rounded-lg bg-slate-800/70 animate-pulse" />
          <div className="h-3.5 w-80 max-w-full rounded-lg bg-slate-800/60 animate-pulse" />
        </div>
        <KpiGridSkeleton count={4} />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2">
            <PanelSkeleton rows={4} />
          </div>
          <PanelSkeleton rows={4} />
        </div>
      </div>
    );
  }

  const {
    kpis,
    currency,
    business_model,
    funnel,
    upcoming_tasks,
    recent_deals,
    onboarding,
    subscription,
  } = data;
  const isB2c = business_model === 'B2C';
  const showSubscriptionBanner =
    Boolean(subscription) &&
    (subscription?.billing_status === 'past_due' ||
      (subscription?.days_until_due !== null &&
        subscription?.days_until_due !== undefined &&
        subscription.days_until_due <= 7));
  const showOnboardingCard =
    Boolean(onboarding) &&
    !onboarding?.dismissed &&
    (onboarding?.progress_pct ?? 100) < 100;
  const chartData = funnel.map((f) => ({
    name: f.stage_name,
    monto: Math.round(f.amount_cents / 100),
    cantidad: f.deals_count,
    color: f.color,
  }));

  const maxStageAmount = Math.max(
    1,
    ...funnel.map((f) => Number(f.amount_cents ?? 0))
  );

  return (
    <div className="space-y-5">
      {/* Cabecera estilo EntonGrowth */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-semibold text-slate-100 tracking-tight">
            Resumen Comercial
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            {isB2c
              ? 'Panorama de leads, ventas por cerrar, cierres del mes y seguimiento diario.'
              : 'Panorama de leads, cuentas, forecast ponderado y seguimiento diario.'}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Link
            to="/contacts"
            className="px-3.5 py-2 rounded-lg bg-slate-900 border border-slate-800 hover:border-indigo-500/40 text-xs font-medium text-slate-200 transition-colors"
          >
            Ver Contactos ({kpis.contacts_count})
          </Link>
          <Link
            to="/pipeline"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition-colors"
          >
            Ir al Embudo
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {/* Aviso sutil de vencimiento / fin de prueba SaaS */}
      {showSubscriptionBanner && subscription && (
        <div
          className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
            subscription.billing_status === 'past_due' ||
            (subscription.days_until_due ?? 0) < 0
              ? 'bg-rose-500/10 border-rose-500/35 text-rose-200'
              : 'bg-amber-500/10 border-amber-500/35 text-amber-200'
          }`}
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">
                {subscription.status === 'trial'
                  ? (subscription.days_until_due ?? 0) < 0
                    ? `Tu periodo de prueba del Plan ${subscription.plan} finalizó.`
                    : `Tu prueba del Plan ${subscription.plan} vence en ${subscription.days_until_due} día(s).`
                  : (subscription.days_until_due ?? 0) < 0
                    ? `Tu renovación del Plan ${subscription.plan} tiene ${Math.abs(subscription.days_until_due ?? 0)} día(s) de atraso.`
                    : `Tu renovación del Plan ${subscription.plan} es en ${subscription.days_until_due} día(s).`}
              </p>
              <p className="text-[11px] opacity-85 mt-0.5">
                Coordina tu renovación con tu agencia para mantener tus canales y automatizaciones activas sin interrupciones.
              </p>
            </div>
          </div>
          <span className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-slate-950/60 border border-white/10 shrink-0 self-start sm:self-center">
            Asientos: {subscription.active_users}/{subscription.max_users > 0 ? subscription.max_users : '∞'}
          </span>
        </div>
      )}

      {/* Guía interactiva de primeros pasos (Onboarding SaaS para dueños nuevos) */}
      {showOnboardingCard && onboarding && (
        <section className="surface-card rounded-2xl border border-indigo-500/30 bg-slate-900/90 p-4 sm:p-5 space-y-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
                  <Rocket className="h-4 w-4 text-indigo-400" />
                  Guía rápida de puesta en marcha
                </h2>
                <StatusBadge
                  label={`${onboarding.completed_count} de ${onboarding.total_count} completados (${onboarding.progress_pct}%)`}
                  variant="indigo"
                />
              </div>
              <p className="text-xs text-slate-400">
                Completa estos pasos para operar ventas, WhatsApp y rentabilidad real al 100%.
              </p>
            </div>
            <button
              type="button"
              onClick={() => dismissOnboardingMutation.mutate()}
              aria-label="Ocultar guía de inicio"
              title="Ocultar guía de inicio"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-emerald-500 transition-all duration-300"
              style={{ width: `${Math.max(4, onboarding.progress_pct)}%` }}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-2.5">
            {onboarding.steps.map((step) => (
              <Link
                key={step.id}
                to={step.route}
                className={`p-3 rounded-xl border flex flex-col justify-between gap-2 transition-colors ${
                  step.completed
                    ? 'bg-emerald-500/10 border-emerald-500/30'
                    : 'bg-slate-950/80 border-slate-800 hover:border-indigo-500/50'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-start gap-2">
                    {step.completed ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <Circle className="h-4 w-4 text-slate-500 shrink-0 mt-0.5" />
                    )}
                    <p
                      className={`text-xs font-semibold leading-snug ${
                        step.completed
                          ? 'text-emerald-300 line-through opacity-85'
                          : 'text-slate-100'
                      }`}
                    >
                      {step.title}
                    </p>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-snug pl-6">
                    {step.description}
                  </p>
                </div>
                {!step.completed && (
                  <span className="pl-6 inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-400">
                    {step.cta}
                    <ArrowRight className="h-3 w-3" />
                  </span>
                )}
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* 4 KPI Cards unificadas estilo EntonGrowth + Tremor */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <KpiCard
          label="Pipeline Abierto"
          value={formatMoneyFromCents(kpis.open_pipeline_cents, currency)}
          sublabel={`${kpis.open_deals_count} negocios activos`}
          accent="indigo"
          icon={<Handshake className="h-4 w-4" />}
        />

        <KpiCard
          label="Forecast Ponderado"
          value={formatMoneyFromCents(kpis.weighted_forecast_cents, currency)}
          valueClassName="text-sky-400"
          sublabel="Ajustado por probabilidad de etapa"
          accent="sky"
          icon={<TrendingUp className="h-4 w-4" />}
        />

        <KpiCard
          label="Cerrado Ganado (Mes)"
          value={formatMoneyFromCents(kpis.won_month_cents, currency)}
          valueClassName="text-emerald-400"
          deltaLabel={`${kpis.win_rate_pct}% cierre`}
          deltaPositive={kpis.win_rate_pct >= 20}
          sublabel={`${kpis.won_month_count} ventas cerradas este mes`}
          accent="emerald"
          icon={<Trophy className="h-4 w-4" />}
        />

        <KpiCard
          label="Tareas Pendientes"
          value={kpis.total_pending_tasks_count}
          deltaLabel={
            kpis.overdue_tasks_count > 0
              ? `${kpis.overdue_tasks_count} vencidas`
              : 'Al día'
          }
          deltaPositive={kpis.overdue_tasks_count === 0}
          accent={kpis.overdue_tasks_count > 0 ? 'rose' : 'default'}
          sublabel={`${kpis.today_tasks_count} programadas para hoy`}
          icon={<AlertCircle className="h-4 w-4" />}
        />
      </div>

      {/* Gráfico Embudo + Avance por etapa + Tareas Próximas */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5">
        <div className="lg:col-span-2 surface-card p-4 sm:p-5 rounded-xl border border-slate-800/90 bg-slate-900/85 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Valor por Etapa del Pipeline ({currency})
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Distribución actual de negocios activos por etapa comercial
              </p>
            </div>
            <StatusBadge
              label={
                isB2c
                  ? `${kpis.contacts_count} contactos`
                  : `${kpis.contacts_count} contactos · ${kpis.companies_count} empresas`
              }
              variant="slate"
              icon={<Building2 className="h-3 w-3" />}
            />
          </div>

          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartData}
                margin={{ top: 8, right: 12, left: 4, bottom: 8 }}
              >
                <XAxis
                  dataKey="name"
                  tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  interval="preserveStartEnd"
                  minTickGap={24}
                />
                <YAxis
                  tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) =>
                    `${currency === 'PEN' ? 'S/' : '$'}${Number(v).toLocaleString()}`
                  }
                />
                <Tooltip
                  cursor={{ fill: 'rgba(99, 102, 241, 0.08)' }}
                  contentStyle={{
                    backgroundColor: 'var(--chart-tooltip-bg)',
                    borderColor: 'var(--chart-tooltip-border)',
                    color: 'var(--chart-tooltip-text)',
                    borderRadius: '10px',
                    fontSize: '12px',
                  }}
                  formatter={(val: number, _name, item) => [
                    `${formatMoneyFromCents(val * 100, currency)} (${item.payload.cantidad} negocios)`,
                    'Total',
                  ]}
                />
                <Bar dataKey="monto" radius={[8, 8, 0, 0]} maxBarSize={52}>
                  {chartData.map((entry, idx) => (
                    <Cell key={idx} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Barras de concentración por etapa (estilo Avance vs Metas de EntonGrowth) */}
          {funnel.length > 0 && (
            <div className="pt-3 border-t border-slate-800/80 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5">
              {funnel.slice(0, 4).map((f) => {
                const pct = Math.min(
                  100,
                  Math.round((Number(f.amount_cents ?? 0) / maxStageAmount) * 100)
                );
                return (
                  <div key={f.stage_id} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] gap-2">
                      <span className="text-slate-300 font-medium truncate">
                        {f.stage_name}{' '}
                        <span className="text-slate-500">({f.deals_count})</span>
                      </span>
                      <span className="font-semibold tabular-nums text-slate-200 shrink-0">
                        {formatMoneyFromCents(f.amount_cents, currency)}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${Math.max(pct, f.deals_count > 0 ? 6 : 0)}%`,
                          backgroundColor: f.color,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Tareas urgentes */}
        <div className="surface-card p-4 sm:p-5 rounded-xl border border-slate-800/90 bg-slate-900/85 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-slate-100">
              Próximas Tareas
            </h2>
            <Link
              to="/tasks"
              className="text-xs text-indigo-400 hover:underline font-medium"
            >
              Ver todas →
            </Link>
          </div>

          <div className="space-y-2 flex-1">
            {upcoming_tasks.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                <CheckCircle2
                  className="h-6 w-6 mx-auto mb-1.5 text-emerald-500/80"
                  aria-hidden="true"
                />
                Todo al día sin tareas pendientes.
              </div>
            ) : (
              upcoming_tasks.map((t) => (
                <div
                  key={t.id}
                  className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/80 hover:border-slate-700 transition-colors flex items-start gap-2.5"
                >
                  <button
                    type="button"
                    onClick={() => completeTaskMutation.mutate(t.id)}
                    aria-label={`Marcar como completada: ${t.title}`}
                    className="h-6 w-6 inline-flex items-center justify-center rounded-md text-slate-500 hover:text-emerald-400 hover:bg-emerald-500/10 shrink-0 transition-colors"
                    title="Completar tarea"
                  >
                    <Circle className="h-4 w-4" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-slate-100 leading-snug">
                      {t.title}
                    </p>
                    <p className="text-[11px] text-slate-400 truncate mt-0.5">
                      {t.contact_name?.trim() ||
                        t.company_name ||
                        t.deal_title ||
                        'Seguimiento general'}
                    </p>
                    {t.due_at && (
                      <span className="inline-block mt-1 text-[10px] font-medium text-amber-400">
                        Vence {formatDateShort(t.due_at)}
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Negocios Recientes */}
      <div className="surface-card p-4 sm:p-5 rounded-xl border border-slate-800/90 bg-slate-900/85">
        <div className="flex items-center justify-between mb-3.5">
          <h2 className="text-sm font-semibold text-slate-100">
            Actividad Reciente en Negocios
          </h2>
          <Link
            to="/pipeline"
            className="text-xs text-indigo-400 hover:underline font-medium"
          >
            Abrir Kanban →
          </Link>
        </div>

        {recent_deals.length === 0 ? (
          <EmptyState
            compact
            icon={<Kanban className="h-5 w-5" />}
            title="Sin oportunidades registradas todavía"
            description="Crea tu primera oportunidad en el Embudo de Ventas para ver su avance y forecast aquí."
            action={
              <Link
                to="/pipeline"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
              >
                Ir al Embudo
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {recent_deals.map((d) => (
              <Link
                key={d.id}
                to={`/deals/${d.id}`}
                className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800/80 hover:border-indigo-500/40 transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-100 line-clamp-1">
                    {d.title}
                  </p>
                  <span className="text-xs font-bold tabular-nums text-emerald-400 shrink-0">
                    {formatMoneyFromCents(d.amount_cents, d.currency)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 truncate">
                  {d.primary_contact_name?.trim() || d.company_name || 'Cliente'}{' '}
                  {d.company_name && d.primary_contact_name?.trim()
                    ? `(${d.company_name})`
                    : ''}{' '}
                  · {d.owner_name || 'Sin asignar'}
                </p>
                <div className="mt-2.5 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-900 border border-slate-800 text-slate-300">
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: d.stage_color }}
                    />
                    {d.stage_name}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    Cierre: {formatDateShort(d.expected_close_date)}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
