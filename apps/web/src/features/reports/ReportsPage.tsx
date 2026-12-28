import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Brain,
  Calendar,
  Check,
  Clock,
  Copy,
  Download,
  Flame,
  MessageSquareWarning,
  Package,
  Printer,
  Target,
  TrendingUp,
  UserX,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { KpiCard } from '../../components/ui/KpiCard';
import { KpiGridSkeleton, PanelSkeleton } from '../../components/ui/Skeleton';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import {
  formatMoneyFromCents,
  getContactWhatsAppDisplay,
} from '../../lib/formatters';
import { CommissionsPanel } from '../profitability/CommissionsPanel';
import { AiCommercialAuditPanel } from './AiCommercialAuditPanel';
import { SlaVelocityPanel } from './SlaVelocityPanel';

type ReportTab = 'daily' | 'operational' | 'commercial' | 'commissions' | 'ai_audit';
type CommercialRange = '7d' | '30d' | '90d' | 'month' | 'all' | 'custom';

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function yesterdayIso(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const esc = (v: string | number) => {
    const s = String(v ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };
  const csv = [
    headers.map(esc).join(','),
    ...rows.map((r) => r.map(esc).join(',')),
  ].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function formatWaitMinutes(min: number | null | undefined): string {
  if (min == null) return '—';
  if (min < 60) return `${Math.round(min)} min`;
  const h = Math.floor(min / 60);
  const rem = Math.round(min % 60);
  return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
}

export const ReportsPage: React.FC = () => {
  const { user, activeTenant } = useAuth();
  const { toast } = useToast();
  const isMember = user?.role === 'CLIENT_MEMBER';
  const [tab, setTab] = useState<ReportTab>('daily');
  const [dailyDate, setDailyDate] = useState(todayIso());
  const [copiedWa, setCopiedWa] = useState(false);

  const [range, setRange] = useState<CommercialRange>('30d');
  const [customFrom, setCustomFrom] = useState(yesterdayIso());
  const [customTo, setCustomTo] = useState(todayIso());

  const { data: dailyData, isLoading: dailyLoading } = useQuery({
    queryKey: ['report-daily', dailyDate],
    queryFn: () => apiClient.getDailyReport(dailyDate),
    enabled: tab === 'daily',
  });

  const { data: opData, isLoading: opLoading } = useQuery({
    queryKey: ['report-operational'],
    queryFn: apiClient.getOperationalReport,
    enabled: tab === 'operational',
    refetchInterval: 30_000,
  });

  const { data: comData, isLoading: comLoading } = useQuery({
    queryKey: ['report-commercial', range, customFrom, customTo],
    queryFn: () =>
      apiClient.getCommercialReport(
        range === 'custom'
          ? { range: 'custom', from: customFrom, to: customTo }
          : { range }
      ),
    enabled: tab === 'commercial',
  });

  const handleCopyWhatsapp = () => {
    if (!dailyData?.whatsapp_summary) return;
    navigator.clipboard.writeText(dailyData.whatsapp_summary).catch(() => undefined);
    setCopiedWa(true);
    toast({
      title: 'Resumen diario copiado',
      description: 'Listo para pegar en WhatsApp.',
    });
    window.setTimeout(() => setCopiedWa(false), 2000);
  };

  const handleExportDailyCsv = () => {
    if (!dailyData) return;
    downloadCsv(
      `reporte-diario-${dailyData.date}.csv`,
      [
        'Asesor',
        'Cargo',
        'Leads asignados',
        'Mensajes enviados',
        'Tareas completadas',
        'Citas hoy',
        'Ventas ganadas',
        `Monto vendido (${dailyData.currency})`,
        `Caja cobrada (${dailyData.currency})`,
      ],
      dailyData.by_rep.map((r) => [
        r.name,
        r.role_label,
        r.leads_assigned,
        r.messages_sent,
        r.tasks_completed,
        r.appointments_today,
        r.deals_won,
        (r.won_cents / 100).toFixed(2),
        (r.collected_cents / 100).toFixed(2),
      ])
    );
  };

  const handleExportOperationalCsv = () => {
    if (!opData) return;
    downloadCsv(
      `reporte-operacional-${todayIso()}.csv`,
      [
        'Asesor',
        'Leads activos',
        'Chats abiertos',
        'Sin leer',
        'Negocios abiertos',
        'Estancados',
        'Tareas pendientes',
        'Tareas vencidas',
        'SLA 1ra respuesta (min)',
      ],
      opData.workload_by_rep.map((r) => [
        r.name,
        r.active_leads_count,
        r.open_conversations_count,
        r.unread_messages_count,
        r.open_deals_count,
        r.rotting_deals_count,
        r.pending_tasks_count,
        r.overdue_tasks_count,
        r.avg_first_response_minutes ?? '',
      ])
    );
  };

  const handleExportCommercialCsv = () => {
    if (!comData) return;
    downloadCsv(
      `reporte-atribucion-${comData.period.from}_${comData.period.to}.csv`,
      [
        'Fuente',
        'Campaña UTM',
        'Leads',
        'Ventas ganadas',
        `Ingresos (${comData.currency})`,
        'Conversión %',
      ],
      comData.attribution.map((a) => [
        a.source,
        a.utm_campaign,
        a.leads_count,
        a.won_count,
        (a.won_cents / 100).toFixed(2),
        a.conversion_rate_pct,
      ])
    );
  };

  return (
    <div className="space-y-5">
      {/* Cabecera */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-bold text-slate-100">
            Suite de Reportes Comerciales y Operacionales
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Control diario del equipo, detección de cuellos de botella en vivo y retorno por campaña y asesor.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0 print:hidden">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs font-medium text-slate-200"
          >
            <Printer className="h-3.5 w-3.5" />
            Imprimir / PDF
          </button>
          {tab !== 'commissions' && tab !== 'ai_audit' && (
            <button
              type="button"
              onClick={() => {
                if (tab === 'daily') handleExportDailyCsv();
                else if (tab === 'operational') handleExportOperationalCsv();
                else handleExportCommercialCsv();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs font-medium text-slate-200"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar CSV
            </button>
          )}
        </div>
      </div>

      {/* Pestañas principales en cápsula (paridad EntonGrowth) */}
      <div
        role="tablist"
        aria-label="Tipo de reporte"
        className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-900/90 border border-slate-800 overflow-x-auto no-scrollbar max-w-full print:hidden"
      >
        {(
          [
            {
              id: 'daily',
              label: 'Reporte Diario (Corte)',
              icon: Calendar,
            },
            {
              id: 'operational',
              label: 'Reporte Operacional (SLA y Alertas)',
              icon: Activity,
            },
            {
              id: 'commercial',
              label: 'Reporte Comercial y Atribución UTM',
              icon: BarChart3,
            },
            {
              id: 'commissions',
              label: isMember ? 'Mis Comisiones' : 'Comisiones de Asesores',
              icon: Wallet,
            },
            ...(!isMember
              ? [
                  {
                    id: 'ai_audit' as const,
                    label: 'Auditoría IA',
                    icon: Brain,
                  },
                ]
              : []),
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const isSelected = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors shrink-0 ${
                isSelected
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* ==================== PESTAÑA 1: REPORTE DIARIO ==================== */}
      {tab === 'daily' && (
        <div className="space-y-5">
          {/* Barra de fecha y resumen WhatsApp */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setDailyDate(todayIso())}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                  dailyDate === todayIso()
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-950 border border-slate-800 text-slate-300'
                }`}
              >
                Hoy
              </button>
              <button
                type="button"
                onClick={() => setDailyDate(yesterdayIso())}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                  dailyDate === yesterdayIso()
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-950 border border-slate-800 text-slate-300'
                }`}
              >
                Ayer
              </button>
              <input
                type="date"
                value={dailyDate}
                onChange={(e) => setDailyDate(e.target.value)}
                className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>

            <button
              type="button"
              onClick={handleCopyWhatsapp}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
            >
              {copiedWa ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  Resumen copiado para WhatsApp
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copiar Resumen Diario (WhatsApp)
                </>
              )}
            </button>
          </div>

          {dailyLoading || !dailyData ? (
            <div className="space-y-4">
              <KpiGridSkeleton count={4} />
              <PanelSkeleton rows={4} />
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                <KpiCard
                  label="Leads nuevos"
                  value={dailyData.kpis.leads_new_count}
                  sublabel={
                    dailyData.leads_by_source
                      .slice(0, 2)
                      .map((s) => `${s.source}: ${s.count}`)
                      .join(' · ') || 'Sin ingresos'
                  }
                />

                <KpiCard
                  label="Ventas ganadas"
                  value={dailyData.kpis.deals_won_count}
                  valueClassName="text-emerald-400"
                  accent="emerald"
                  sublabel={formatMoneyFromCents(
                    dailyData.kpis.deals_won_cents,
                    dailyData.currency
                  )}
                />

                <KpiCard
                  label="Caja cobrada"
                  value={formatMoneyFromCents(
                    dailyData.kpis.payments_collected_cents,
                    dailyData.currency
                  )}
                  valueClassName="text-sky-400"
                  accent="sky"
                  sublabel={`${dailyData.kpis.payments_collected_count} pago(s)`}
                />

                <KpiCard
                  label="Chats (Ent / Sal)"
                  value={`${dailyData.kpis.messages_inbound_count} / ${dailyData.kpis.messages_outbound_count}`}
                  accent={dailyData.kpis.open_unanswered_count > 0 ? 'amber' : 'default'}
                  sublabel={`${dailyData.kpis.open_unanswered_count} sin leer ahora`}
                />

                <KpiCard
                  label="Citas del día"
                  value={dailyData.kpis.appointments_total}
                  sublabel={`Asistió: ${dailyData.kpis.appointments_completed} · No-Show: ${dailyData.kpis.appointments_no_show}`}
                />

                <KpiCard
                  label="Tareas cerradas"
                  value={dailyData.kpis.tasks_completed_today}
                  accent={dailyData.kpis.tasks_overdue_count > 0 ? 'rose' : 'default'}
                  sublabel={`${dailyData.kpis.tasks_overdue_count} vencidas`}
                />
              </div>

              {/* Rentabilidad Operativa del Día + Alertas de Stock por Variante */}
              {dailyData.profitability_today?.enabled && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {dailyData.profitability_today.can_see_financials && (
                    <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
                          <TrendingUp className="h-4 w-4 text-emerald-400" />
                          Rentabilidad Operativa del Día ({dailyData.date})
                        </h2>
                        <Link
                          to="/profitability"
                          className="text-xs text-indigo-400 hover:underline font-medium"
                        >
                          Ver módulo →
                        </Link>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs tabular-nums">
                        <div className="p-2.5 rounded-xl bg-slate-950/75 border border-slate-800">
                          <p className="text-[10px] text-slate-400">
                            Utilidad Operativa
                          </p>
                          <p
                            className={`text-sm font-bold mt-0.5 ${
                              (dailyData.profitability_today
                                .net_operating_profit_cents ?? 0) >= 0
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                            }`}
                          >
                            {formatMoneyFromCents(
                              dailyData.profitability_today
                                .net_operating_profit_cents ?? 0,
                              dailyData.currency
                            )}
                          </p>
                        </div>
                        <div className="p-2.5 rounded-xl bg-slate-950/75 border border-slate-800">
                          <p className="text-[10px] text-slate-400">
                            Entreg. / Devueltos
                          </p>
                          <p className="text-sm font-bold text-slate-100 mt-0.5">
                            {dailyData.profitability_today.delivered_count} /{' '}
                            <span
                              className={
                                dailyData.profitability_today.returned_count > 0
                                  ? 'text-rose-400'
                                  : 'text-slate-400'
                              }
                            >
                              {dailyData.profitability_today.returned_count}
                            </span>
                          </p>
                        </div>
                        <div className="p-2.5 rounded-xl bg-slate-950/75 border border-slate-800">
                          <p className="text-[10px] text-slate-400">
                            Costo SKU (COGS)
                          </p>
                          <p className="text-sm font-semibold text-slate-200 mt-0.5">
                            {formatMoneyFromCents(
                              dailyData.profitability_today.cogs_net_cents ?? 0,
                              dailyData.currency
                            )}
                          </p>
                        </div>
                        <div className="p-2.5 rounded-xl bg-slate-950/75 border border-slate-800">
                          <p className="text-[10px] text-slate-400">
                            IGV Neto SUNAT
                          </p>
                          <p className="text-sm font-semibold text-amber-300 mt-0.5">
                            {formatMoneyFromCents(
                              dailyData.profitability_today
                                .igv_net_payable_cents ?? 0,
                              dailyData.currency
                            )}
                          </p>
                        </div>
                      </div>

                      {(dailyData.profitability_today
                        .return_shipping_loss_cents ?? 0) > 0 && (
                        <p className="text-[11px] text-rose-300 tabular-nums">
                          Incluye{' '}
                          <strong>
                            {formatMoneyFromCents(
                              dailyData.profitability_today
                                .return_shipping_loss_cents ?? 0,
                              dailyData.currency
                            )}
                          </strong>{' '}
                          en flete perdido por devoluciones del día.
                        </p>
                      )}
                    </section>
                  )}

                  <section
                    className={`rounded-2xl border border-slate-800 bg-slate-900/75 p-4 space-y-3 ${
                      dailyData.profitability_today.can_see_financials
                        ? ''
                        : 'lg:col-span-2'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
                        <Package className="h-4 w-4 text-amber-400" />
                        Alertas de Stock Bajo por Variante (
                        {dailyData.profitability_today.low_stock_variants.length})
                      </h2>
                      <Link
                        to="/profitability/products"
                        className="text-xs text-indigo-400 hover:underline font-medium"
                      >
                        Reponer stock →
                      </Link>
                    </div>

                    {dailyData.profitability_today.low_stock_variants.length ===
                    0 ? (
                      <p className="text-xs text-emerald-400/90 py-2">
                        Todas las variantes con inventario controlado están sobre su mínimo.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {dailyData.profitability_today.low_stock_variants.map(
                          (v) => (
                            <div
                              key={v.id}
                              className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950/75 border border-slate-800 text-xs"
                            >
                              <div className="min-w-0">
                                <span className="font-mono text-[11px] text-indigo-300 mr-1.5">
                                  {v.sku}
                                </span>
                                <span className="text-slate-200 font-medium">
                                  {v.product_name} · {v.variant_label}
                                </span>
                              </div>
                              <span
                                className={`shrink-0 font-bold tabular-nums ${
                                  v.stock_qty <= 0
                                    ? 'text-rose-400'
                                    : 'text-amber-300'
                                }`}
                              >
                                {v.stock_qty} disp.{' '}
                                <span className="text-[10px] font-normal text-slate-500">
                                  (mín. {v.low_stock_threshold})
                                </span>
                              </span>
                            </div>
                          )
                        )}
                      </div>
                    )}
                  </section>
                </div>
              )}

              {/* Desglose diario por asesor */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-100">
                    Actividad y Cierre Diario por Asesor ({dailyData.date})
                  </h2>
                  <span className="text-[11px] text-slate-400">
                    Perdidos hoy: {dailyData.kpis.deals_lost_count}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950/70 text-slate-400 uppercase text-[10px]">
                      <tr>
                        <th className="px-4 py-2.5">Asesor</th>
                        <th className="px-3 py-2.5 text-center">Leads</th>
                        <th className="px-3 py-2.5 text-center">Msgs Env.</th>
                        <th className="px-3 py-2.5 text-center">Tareas OK</th>
                        <th className="px-3 py-2.5 text-center">Citas</th>
                        <th className="px-3 py-2.5 text-center">Ganadas</th>
                        <th className="px-4 py-2.5 text-right">Vendido</th>
                        <th className="px-4 py-2.5 text-right">Cobrado (Caja)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {dailyData.by_rep.map((r) => (
                        <tr key={r.user_id} className="hover:bg-slate-800/30">
                          <td className="px-4 py-3">
                            <p className="font-medium text-slate-100">{r.name}</p>
                            <p className="text-[11px] text-slate-500">
                              {r.role_label}
                            </p>
                          </td>
                          <td className="px-3 py-3 text-center text-slate-200">
                            {r.leads_assigned}
                          </td>
                          <td className="px-3 py-3 text-center text-slate-200">
                            {r.messages_sent}
                          </td>
                          <td className="px-3 py-3 text-center text-slate-200">
                            {r.tasks_completed}
                          </td>
                          <td className="px-3 py-3 text-center text-slate-200">
                            {r.appointments_today}
                          </td>
                          <td className="px-3 py-3 text-center font-semibold text-emerald-400">
                            {r.deals_won}
                          </td>
                          <td className="px-4 py-3 text-right font-semibold text-emerald-300">
                            {formatMoneyFromCents(r.won_cents, dailyData.currency)}
                          </td>
                          <td className="px-4 py-3 text-right font-semibold text-sky-300">
                            {formatMoneyFromCents(
                              r.collected_cents,
                              dailyData.currency
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Resumen texto listo para pegar en WhatsApp */}
              <div className="p-4 rounded-2xl border border-slate-800 bg-slate-950/70">
                <p className="text-xs font-semibold text-slate-300 mb-2">
                  Vista previa del Resumen Gerencial para WhatsApp
                </p>
                <pre className="text-[11px] text-slate-300 whitespace-pre-wrap font-mono leading-relaxed">
                  {dailyData.whatsapp_summary}
                </pre>
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== PESTAÑA 2: REPORTE OPERACIONAL ==================== */}
      {tab === 'operational' && (
        <div className="space-y-5">
          <SlaVelocityPanel />
          {opLoading || !opData ? (
            <p className="text-center text-xs text-slate-400 py-10">
              Analizando cuellos de botella y SLA en tiempo real...
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
                  <p className="text-[11px] text-slate-400 flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5 text-sky-400" /> SLA 1ra Resp.
                  </p>
                  <p className="text-2xl font-bold text-sky-300 mt-1">
                    {formatWaitMinutes(opData.summary.avg_first_response_minutes)}
                  </p>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Últimos 30 días ({opData.summary.measured_conversations} chats)
                  </p>
                </div>

                <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
                  <p className="text-[11px] text-slate-400 flex items-center gap-1">
                    <MessageSquareWarning className="h-3.5 w-3.5 text-amber-400" />{' '}
                    Chats esperando
                  </p>
                  <p className="text-2xl font-bold text-amber-300 mt-1">
                    {opData.summary.waiting_conversations_count}
                  </p>
                  <p className="text-[10px] text-slate-500 mt-1">Sin responder</p>
                </div>

                <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
                  <p className="text-[11px] text-slate-400 flex items-center gap-1">
                    <Flame className="h-3.5 w-3.5 text-rose-400" /> Estancados
                  </p>
                  <p className="text-2xl font-bold text-rose-400 mt-1">
                    {opData.summary.rotting_deals_count}
                  </p>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Superan límite de etapa
                  </p>
                </div>

                <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
                  <p className="text-[11px] text-slate-400 flex items-center gap-1">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-400" /> Sin
                    próx. tarea
                  </p>
                  <p className="text-2xl font-bold text-slate-100 mt-1">
                    {opData.summary.deals_without_next_task_count}
                  </p>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Negocios sin seguimiento
                  </p>
                </div>

                <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
                  <p className="text-[11px] text-slate-400 flex items-center gap-1">
                    <UserX className="h-3.5 w-3.5 text-rose-400" /> Sin contactar
                  </p>
                  <p className="text-2xl font-bold text-slate-100 mt-1">
                    {opData.summary.uncontacted_leads_count}
                  </p>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Leads vírgenes (30d)
                  </p>
                </div>

                <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
                  <p className="text-[11px] text-slate-400">Asistencia Citas</p>
                  <p className="text-2xl font-bold text-emerald-400 mt-1">
                    {opData.appointments_health.attendance_rate_pct != null
                      ? `${opData.appointments_health.attendance_rate_pct}%`
                      : '—'}
                  </p>
                  <p className="text-[10px] text-slate-500 mt-1">
                    No-Show: {opData.appointments_health.no_show_count} (30d)
                  </p>
                </div>
              </div>

              {/* Carga operativa por asesor */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800">
                  <h2 className="text-sm font-semibold text-slate-100">
                    Carga Operativa y Disciplina por Asesor (En Vivo)
                  </h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950/70 text-slate-400 uppercase text-[10px]">
                      <tr>
                        <th className="px-4 py-2.5">Asesor</th>
                        <th className="px-3 py-2.5 text-center">Leads Activos</th>
                        <th className="px-3 py-2.5 text-center">Chats Abiertos</th>
                        <th className="px-3 py-2.5 text-center">Negocios Abiertos</th>
                        <th className="px-3 py-2.5 text-center">Estancados</th>
                        <th className="px-3 py-2.5 text-center">Tareas Vencidas</th>
                        <th className="px-4 py-2.5 text-right">SLA 1ra Resp.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {opData.workload_by_rep.map((r) => (
                        <tr key={r.user_id} className="hover:bg-slate-800/30">
                          <td className="px-4 py-3">
                            <p className="font-medium text-slate-100">{r.name}</p>
                            <p className="text-[11px] text-slate-500">
                              {r.role_label}
                            </p>
                          </td>
                          <td className="px-3 py-3 text-center text-slate-200">
                            {r.active_leads_count}
                          </td>
                          <td className="px-3 py-3 text-center">
                            <span className="text-slate-200">
                              {r.open_conversations_count}
                            </span>
                            {r.unread_messages_count > 0 && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded-full text-[10px] bg-rose-500/20 text-rose-300">
                                {r.unread_messages_count} sin leer
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-3 text-center text-slate-200">
                            {r.open_deals_count}
                          </td>
                          <td className="px-3 py-3 text-center">
                            <span
                              className={
                                r.rotting_deals_count > 0
                                  ? 'px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 font-semibold'
                                  : 'text-slate-500'
                              }
                            >
                              {r.rotting_deals_count}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-center">
                            <span
                              className={
                                r.overdue_tasks_count > 0
                                  ? 'px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-semibold'
                                  : 'text-slate-500'
                              }
                            >
                              {r.overdue_tasks_count}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-medium text-sky-300">
                            {formatWaitMinutes(r.avg_first_response_minutes)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Alertas accionables en 2 columnas */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Negocios Estancados */}
                <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                  <h3 className="text-xs font-semibold text-rose-300 flex items-center gap-1.5 uppercase tracking-wider">
                    <Flame className="h-4 w-4" />
                    Negocios Estancados (Deal Rotting)
                  </h3>
                  {opData.rotting_deals.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4 text-center">
                      ¡Excelente! Ningún negocio supera el límite de días de su etapa.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {opData.rotting_deals.map((d) => (
                        <Link
                          key={d.id}
                          to={`/deals/${d.id}`}
                          className="block p-3 rounded-xl bg-slate-950/70 border border-rose-500/25 hover:border-rose-500/60 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-100 truncate">
                              {d.title}
                            </p>
                            <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-300">
                              {d.days_in_stage}d / máx {d.rotting_days}d
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-1">
                            {d.stage_name} · {d.owner_name || 'Sin asignar'} ·{' '}
                            {formatMoneyFromCents(d.amount_cents, d.currency)}
                          </p>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>

                {/* Negocios abiertos sin próxima tarea */}
                <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                  <h3 className="text-xs font-semibold text-amber-300 flex items-center gap-1.5 uppercase tracking-wider">
                    <AlertTriangle className="h-4 w-4" />
                    Negocios Abiertos Sin Próxima Tarea
                  </h3>
                  {opData.deals_without_next_task.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4 text-center">
                      Todos los negocios abiertos tienen una tarea de seguimiento activa.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {opData.deals_without_next_task.slice(0, 8).map((d) => (
                        <Link
                          key={d.id}
                          to={`/deals/${d.id}`}
                          className="block p-3 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-amber-500/50 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-100 truncate">
                              {d.title}
                            </p>
                            <span className="text-xs font-semibold text-emerald-400">
                              {formatMoneyFromCents(d.amount_cents, d.currency)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-1">
                            {d.stage_name} · {d.owner_name || 'Sin asignar'}
                          </p>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>

                {/* Chats esperando respuesta */}
                <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                  <h3 className="text-xs font-semibold text-sky-300 flex items-center gap-1.5 uppercase tracking-wider">
                    <MessageSquareWarning className="h-4 w-4" />
                    Conversaciones Esperando Respuesta
                  </h3>
                  {opData.waiting_conversations.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4 text-center">
                      Bandeja al día: sin chats pendientes por responder.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {opData.waiting_conversations.slice(0, 8).map((cv) => (
                        <Link
                          key={cv.id}
                          to={`/inbox?conv=${cv.id}`}
                          className="block p-3 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-sky-500/50 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-100 truncate">
                              {cv.contact_name}{' '}
                              <span className="text-[10px] text-slate-400">
                                ({cv.channel})
                              </span>
                            </p>
                            <span className="text-[10px] font-semibold text-amber-300">
                              {formatWaitMinutes(cv.waiting_minutes)} esperando
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400 truncate mt-1">
                            {cv.last_message_preview}
                          </p>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>

                {/* Leads sin primer contacto */}
                <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                  <h3 className="text-xs font-semibold text-slate-200 flex items-center gap-1.5 uppercase tracking-wider">
                    <UserX className="h-4 w-4 text-rose-400" />
                    Leads Nuevos Sin Primer Contacto
                  </h3>
                  {opData.uncontacted_leads.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4 text-center">
                      Todos los leads recientes ya tienen al menos un contacto registrado.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {opData.uncontacted_leads.slice(0, 8).map((l) => (
                        <Link
                          key={l.id}
                          to={`/contacts/${l.id}`}
                          className="block p-3 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-indigo-500/50 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-100 truncate">
                              {l.contact_name}
                            </p>
                            <span className="text-[10px] text-rose-300">
                              {l.hours_waiting}h sin contactar
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-1">
                            {l.source} · {l.owner_name || 'Sin asignar'} ·{' '}
                            {(() => {
                              const waDisp = getContactWhatsAppDisplay(
                                l,
                                activeTenant?.currency
                              );
                              return (
                                (waDisp.canOpenWhatsApp
                                  ? waDisp.label
                                  : null) ||
                                l.email ||
                                'Sin dato'
                              );
                            })()}
                          </p>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== PESTAÑA 3: COMERCIAL Y ATRIBUCIÓN ==================== */}
      {tab === 'commercial' && (
        <div className="space-y-5">
          {/* Selector de rango */}
          <div className="flex flex-wrap items-center gap-2 p-3.5 rounded-2xl border border-slate-800 bg-slate-900/70 print:hidden">
            {(
              [
                { id: '7d', label: '7 días' },
                { id: '30d', label: '30 días' },
                { id: '90d', label: '90 días' },
                { id: 'month', label: 'Mes actual' },
                { id: 'all', label: 'Histórico' },
                { id: 'custom', label: 'Personalizado' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                  range === opt.id
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-950 border border-slate-800 text-slate-400 hover:text-slate-100'
                }`}
              >
                {opt.label}
              </button>
            ))}

            {range === 'custom' && (
              <div className="flex flex-wrap items-center gap-2 sm:ml-2 w-full sm:w-auto">
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
                <span className="text-xs text-slate-500">a</span>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>
            )}
          </div>

          {comLoading || !comData ? (
            <p className="text-center text-xs text-slate-400 py-10">
              Calculando analítica comercial y atribución...
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
                  <p className="text-[11px] text-slate-400">Leads período</p>
                  <p className="text-2xl font-bold text-slate-100 mt-1">
                    {comData.summary.leads_created}
                  </p>
                </div>
                <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
                  <p className="text-[11px] text-slate-400">Ventas ganadas</p>
                  <p className="text-lg font-bold text-emerald-400 mt-1 truncate">
                    {formatMoneyFromCents(
                      comData.summary.won_cents,
                      comData.currency
                    )}
                  </p>
                  <p className="text-[10px] text-slate-500 mt-0.5">
                    {comData.summary.deals_won} cierre(s)
                  </p>
                </div>
                <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
                  <p className="text-[11px] text-slate-400">Caja cobrada</p>
                  <p className="text-lg font-bold text-sky-400 mt-1 truncate">
                    {formatMoneyFromCents(
                      comData.summary.collected_cents,
                      comData.currency
                    )}
                  </p>
                </div>
                <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
                  <p className="text-[11px] text-slate-400">Tasa de cierre</p>
                  <p className="text-2xl font-bold text-indigo-300 mt-1">
                    {comData.summary.win_rate_pct}%
                  </p>
                  <p className="text-[10px] text-slate-500 mt-0.5">
                    Perdidas: {comData.summary.deals_lost}
                  </p>
                </div>
                <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
                  <p className="text-[11px] text-slate-400">Ticket promedio</p>
                  <p className="text-lg font-bold text-slate-100 mt-1 truncate">
                    {formatMoneyFromCents(
                      comData.summary.avg_ticket_cents,
                      comData.currency
                    )}
                  </p>
                </div>
                <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
                  <p className="text-[11px] text-slate-400">Ciclo / SLA</p>
                  <p className="text-sm font-bold text-slate-100 mt-1.5">
                    {comData.summary.avg_sales_cycle_days != null
                      ? `${comData.summary.avg_sales_cycle_days}d`
                      : '—'}{' '}
                    /{' '}
                    {formatWaitMinutes(comData.summary.avg_first_response_minutes)}
                  </p>
                </div>
              </div>

              {/* Gráfica de tendencia diaria */}
              {comData.daily_trend.length > 0 && (
                <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70">
                  <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2 mb-3">
                    <TrendingUp className="h-4 w-4 text-indigo-400" />
                    Tendencia Diaria: Leads Nuevos vs. Ventas Ganadas
                  </h2>
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={comData.daily_trend}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                        <XAxis
                          dataKey="date"
                          tick={{ fill: '#94a3b8', fontSize: 10 }}
                        />
                        <YAxis tick={{ fill: '#94a3b8', fontSize: 10 }} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0f172a',
                            borderColor: '#334155',
                            borderRadius: 12,
                            fontSize: 12,
                          }}
                        />
                        <Bar
                          dataKey="leads_count"
                          name="Leads"
                          fill="#6366f1"
                          radius={[4, 4, 0, 0]}
                        />
                        <Bar
                          dataKey="won_count"
                          name="Ventas ganadas"
                          fill="#10b981"
                          radius={[4, 4, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              {/* Atribución por Fuente y Campaña UTM */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                    <Target className="h-4 w-4 text-emerald-400" />
                    Atribución de Ingresos por Fuente y Campaña (UTM)
                  </h2>
                  <span className="text-[11px] text-slate-400">
                    {comData.period.from} → {comData.period.to}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950/70 text-slate-400 uppercase text-[10px]">
                      <tr>
                        <th className="px-4 py-2.5">Fuente</th>
                        <th className="px-4 py-2.5">Campaña UTM</th>
                        <th className="px-3 py-2.5 text-center">Leads</th>
                        <th className="px-3 py-2.5 text-center">Ganadas</th>
                        <th className="px-3 py-2.5 text-center">Conv. %</th>
                        <th className="px-4 py-2.5 text-right">Ingresos Cerrados</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {comData.attribution.length === 0 ? (
                        <tr>
                          <td
                            colSpan={6}
                            className="px-4 py-6 text-center text-slate-500"
                          >
                            Sin datos de atribución en el período seleccionado.
                          </td>
                        </tr>
                      ) : (
                        comData.attribution.map((row, idx) => (
                          <tr
                            key={`${row.source}-${row.utm_campaign}-${idx}`}
                            className="hover:bg-slate-800/30"
                          >
                            <td className="px-4 py-2.5 font-semibold text-slate-200">
                              {row.source}
                            </td>
                            <td className="px-4 py-2.5 text-slate-300">
                              {row.utm_campaign}
                            </td>
                            <td className="px-3 py-2.5 text-center text-slate-200">
                              {row.leads_count}
                            </td>
                            <td className="px-3 py-2.5 text-center font-semibold text-emerald-400">
                              {row.won_count}
                            </td>
                            <td className="px-3 py-2.5 text-center text-indigo-300">
                              {row.conversion_rate_pct}%
                            </td>
                            <td className="px-4 py-2.5 text-right font-semibold text-emerald-300">
                              {formatMoneyFromCents(
                                row.won_cents,
                                comData.currency
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Ranking Comercial por Asesor + Motivos de Pérdida */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 rounded-2xl border border-slate-800 bg-slate-900/70 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-800">
                    <h2 className="text-sm font-semibold text-slate-100">
                      Ranking Comercial por Asesor
                    </h2>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-950/70 text-slate-400 uppercase text-[10px]">
                        <tr>
                          <th className="px-4 py-2.5">Asesor</th>
                          <th className="px-3 py-2.5 text-center">Leads</th>
                          <th className="px-3 py-2.5 text-center">G / P</th>
                          <th className="px-3 py-2.5 text-center">Cierre %</th>
                          <th className="px-4 py-2.5 text-right">Vendido</th>
                          <th className="px-4 py-2.5 text-right">Cobrado</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {comData.by_rep.map((r) => (
                          <tr key={r.user_id} className="hover:bg-slate-800/30">
                            <td className="px-4 py-2.5">
                              <p className="font-medium text-slate-100">
                                {r.name}
                              </p>
                              <p className="text-[10px] text-slate-500">
                                SLA: {formatWaitMinutes(r.avg_first_response_minutes)}
                              </p>
                            </td>
                            <td className="px-3 py-2.5 text-center text-slate-200">
                              {r.leads_count}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <span className="text-emerald-400 font-semibold">
                                {r.won_count}
                              </span>{' '}
                              /{' '}
                              <span className="text-rose-400">
                                {r.lost_count}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-center text-indigo-300 font-medium">
                              {r.win_rate_pct}%
                            </td>
                            <td className="px-4 py-2.5 text-right font-semibold text-emerald-300">
                              {formatMoneyFromCents(
                                r.won_cents,
                                comData.currency
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right text-sky-300">
                              {formatMoneyFromCents(
                                r.collected_cents,
                                comData.currency
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Motivos de pérdida */}
                <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                  <h2 className="text-sm font-semibold text-slate-100">
                    Motivos de Pérdida
                  </h2>
                  {comData.lost_reasons.length === 0 ? (
                    <p className="text-xs text-slate-500 py-6 text-center">
                      Sin ventas perdidas registradas en este período.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {comData.lost_reasons.map((lr) => (
                        <div key={lr.reason}>
                          <div className="flex items-center justify-between text-xs mb-1">
                            <span className="text-slate-200 font-medium truncate">
                              {lr.reason}
                            </span>
                            <span className="text-rose-300 font-semibold shrink-0 ml-2">
                              {lr.deals_count} ({lr.share_pct}%)
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-950 overflow-hidden">
                            <div
                              className="h-full bg-rose-500 rounded-full"
                              style={{ width: `${Math.max(4, lr.share_pct)}%` }}
                            />
                          </div>
                          <p className="text-[10px] text-slate-500 mt-0.5">
                            Monto perdido:{' '}
                            {formatMoneyFromCents(
                              lr.lost_cents,
                              comData.currency
                            )}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== PESTAÑA 4: COMISIONES DE ASESORES ==================== */}
      {tab === 'commissions' && <CommissionsPanel />}

      {/* ==================== PESTAÑA 5: AUDITORÍA COMERCIAL IA (PLAN ESCALA) ==================== */}
      {tab === 'ai_audit' && !isMember && <AiCommercialAuditPanel />}
    </div>
  );
};
