import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clock,
  Flame,
  RefreshCw,
  Timer,
  Users,
} from 'lucide-react';
import { KpiCard } from '../../components/ui/KpiCard';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { apiClient } from '../../lib/apiClient';

function fmtMin(min: number | null | undefined): string {
  if (min == null) return '—';
  if (min < 1) return '< 1 min';
  if (min < 60) return `${Math.round(min * 10) / 10} min`;
  const h = Math.floor(min / 60);
  const rem = Math.round(min % 60);
  return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
}

export const SlaVelocityPanel: React.FC = () => {
  const [range, setRange] = useState<'7d' | '30d' | '90d'>('30d');

  const { data, isLoading } = useQuery({
    queryKey: ['report-sla', range],
    queryFn: () => apiClient.getSlaReport(range),
  });

  if (isLoading || !data) {
    return (
      <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70 text-xs text-slate-400">
        Calculando tiempos de primera respuesta (FRT) y cumplimiento SLA...
      </div>
    );
  }

  const { summary, sla_config: cfg, by_rep } = data;

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
              <Timer className="h-4 w-4 text-indigo-400" />
              Velocidad de Atención (FRT) y Cumplimiento SLA
            </h2>
            <StatusBadge
              label={`Meta ≤ ${cfg.sla_breach_minutes} min`}
              variant="indigo"
            />
            {summary.waiting_breach > 0 && (
              <StatusBadge
                label={`${summary.waiting_breach} vencido(s) ahora`}
                variant="rose"
              />
            )}
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Tiempo real desde el primer mensaje del cliente hasta la primera respuesta de un asesor humano.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800 self-start sm:self-center">
          {(['7d', '30d', '90d'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRange(r)}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                range === r
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {r === '7d' ? '7 días' : r === '30d' ? '30 días' : '90 días'}
            </button>
          ))}
        </div>
      </div>

      {/* 4 KPIs FRT + Cola SLA */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="1ra Respuesta Promedio"
          value={fmtMin(summary.avg_first_response_minutes)}
          valueClassName={
            summary.avg_first_response_minutes != null &&
            summary.avg_first_response_minutes <= cfg.sla_breach_minutes
              ? 'text-emerald-400'
              : 'text-amber-300'
          }
          sublabel={`Mediana: ${fmtMin(summary.median_first_response_minutes)} · ${summary.measured_conversations} chats`}
          accent="indigo"
          icon={<Clock className="h-4 w-4" />}
        />
        <KpiCard
          label="Cumplimiento SLA"
          value={
            summary.sla_compliance_pct != null
              ? `${summary.sla_compliance_pct}%`
              : '—'
          }
          valueClassName={
            summary.sla_compliance_pct == null
              ? 'text-slate-300'
              : summary.sla_compliance_pct >= 80
                ? 'text-emerald-400'
                : summary.sla_compliance_pct >= 60
                  ? 'text-amber-300'
                  : 'text-rose-400'
          }
          sublabel={`Respondidos en ≤ ${cfg.sla_breach_minutes} min`}
          accent="emerald"
          icon={<CheckCircle2 className="h-4 w-4" />}
        />
        <KpiCard
          label="Esperando Ahora"
          value={`${summary.waiting_total}`}
          valueClassName={
            summary.waiting_breach > 0
              ? 'text-rose-400'
              : summary.waiting_warning > 0
                ? 'text-amber-300'
                : 'text-emerald-400'
          }
          sublabel={`🟢 ${summary.waiting_ok} · 🟡 ${summary.waiting_warning} · 🔴 ${summary.waiting_breach}`}
          accent={summary.waiting_breach > 0 ? 'rose' : 'amber'}
          icon={<Flame className="h-4 w-4" />}
        />
        <KpiCard
          label="Reasignaciones SLA"
          value={`${summary.auto_reassigned_count}`}
          sublabel={
            cfg.sla_auto_reassign_enabled
              ? `Rotación activa (> ${cfg.sla_auto_reassign_minutes} min)`
              : 'Rotación automática desactivada'
          }
          accent="indigo"
          icon={<RefreshCw className="h-4 w-4" />}
        />
      </div>

      {/* Ranking por Asesor */}
      <div className="rounded-xl border border-slate-800/90 bg-slate-950/60 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-800/80 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5 text-indigo-400" />
            Ranking de Velocidad de Respuesta por Asesor
          </span>
          <span className="text-[11px] text-slate-400">
            Alerta: ≥ {cfg.sla_warning_minutes}m · Vencido: ≥ {cfg.sla_breach_minutes}m
          </span>
        </div>

        {by_rep.length === 0 ? (
          <p className="p-4 text-xs text-slate-400">
            Aún no hay suficientes conversaciones medidas en este periodo.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/70 text-[10px] uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">Asesor</th>
                  <th className="px-3 py-2.5 text-center">Chats medidos</th>
                  <th className="px-3 py-2.5 text-right">FRT Promedio</th>
                  <th className="px-4 py-2.5">Cumplimiento SLA</th>
                  <th className="px-3 py-2.5 text-center">Esperando ahora</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {by_rep.map((r) => {
                  const pct = r.sla_compliance_pct ?? 0;
                  const barTone =
                    r.sla_compliance_pct == null
                      ? 'bg-slate-700'
                      : pct >= 80
                        ? 'bg-emerald-500'
                        : pct >= 60
                          ? 'bg-amber-500'
                          : 'bg-rose-500';
                  return (
                    <tr key={r.user_id} className="hover:bg-slate-900/40">
                      <td className="px-4 py-2.5">
                        <p className="font-semibold text-slate-100">{r.name}</p>
                        <p className="text-[10px] text-slate-500">
                          {r.role_label}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-center tabular-nums text-slate-300">
                        {r.measured_chats}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-slate-100">
                        {fmtMin(r.avg_frt_minutes)}
                      </td>
                      <td className="px-4 py-2.5 min-w-[150px]">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${barTone}`}
                              style={{
                                width: `${Math.max(4, pct)}%`,
                              }}
                            />
                          </div>
                          <span className="text-[11px] font-semibold tabular-nums text-slate-200 w-10 text-right">
                            {r.sla_compliance_pct != null
                              ? `${r.sla_compliance_pct}%`
                              : '—'}
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        {r.currently_waiting === 0 ? (
                          <span className="text-emerald-400 font-medium">
                            Al día
                          </span>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                              r.currently_breached > 0
                                ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                                : 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                            }`}
                          >
                            {r.currently_waiting}
                            {r.currently_breached > 0
                              ? ` (${r.currently_breached} venc.)`
                              : ''}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};
