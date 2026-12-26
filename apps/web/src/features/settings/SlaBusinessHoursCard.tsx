import React, { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Clock,
  Moon,
  RefreshCw,
  Save,
  ShieldAlert,
  Sun,
} from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import {
  BusinessHoursLiveStatus,
  TenantAutomationConfig,
} from '../../types/api';

const WEEKDAYS = [
  { id: 1, label: 'Lun' },
  { id: 2, label: 'Mar' },
  { id: 3, label: 'Mié' },
  { id: 4, label: 'Jue' },
  { id: 5, label: 'Vie' },
  { id: 6, label: 'Sáb' },
  { id: 0, label: 'Dom' },
] as const;

interface SlaBusinessHoursCardProps {
  automation: TenantAutomationConfig;
  timezone?: string;
  businessStatus?: BusinessHoursLiveStatus;
}

export const SlaBusinessHoursCard: React.FC<SlaBusinessHoursCardProps> = ({
  automation,
  timezone,
  businessStatus,
}) => {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [slaEnabled, setSlaEnabled] = useState(automation.sla_enabled ?? true);
  const [warnMin, setWarnMin] = useState(
    String(automation.sla_warning_minutes ?? 5)
  );
  const [breachMin, setBreachMin] = useState(
    String(automation.sla_breach_minutes ?? 15)
  );
  const [autoReassign, setAutoReassign] = useState(
    automation.sla_auto_reassign_enabled ?? false
  );
  const [autoReassignMin, setAutoReassignMin] = useState(
    String(automation.sla_auto_reassign_minutes ?? 20)
  );
  const [bhEnabled, setBhEnabled] = useState(
    automation.business_hours_enabled ?? false
  );
  const [bhDays, setBhDays] = useState<number[]>(
    automation.business_hours?.days ?? [1, 2, 3, 4, 5, 6]
  );
  const [bhStart, setBhStart] = useState(
    automation.business_hours?.start ?? '09:00'
  );
  const [bhEnd, setBhEnd] = useState(
    automation.business_hours?.end ?? '20:00'
  );
  const [offHoursEnabled, setOffHoursEnabled] = useState(
    automation.off_hours_auto_reply_enabled ?? false
  );
  const [offHoursText, setOffHoursText] = useState(
    automation.off_hours_auto_reply_text ??
      '¡Hola! Gracias por escribirnos. En este momento estamos fuera de nuestro horario de atención, pero ya registramos tu mensaje y un asesor te responderá apenas abramos.'
  );

  useEffect(() => {
    setSlaEnabled(automation.sla_enabled ?? true);
    setWarnMin(String(automation.sla_warning_minutes ?? 5));
    setBreachMin(String(automation.sla_breach_minutes ?? 15));
    setAutoReassign(automation.sla_auto_reassign_enabled ?? false);
    setAutoReassignMin(String(automation.sla_auto_reassign_minutes ?? 20));
    setBhEnabled(automation.business_hours_enabled ?? false);
    setBhDays(automation.business_hours?.days ?? [1, 2, 3, 4, 5, 6]);
    setBhStart(automation.business_hours?.start ?? '09:00');
    setBhEnd(automation.business_hours?.end ?? '20:00');
    setOffHoursEnabled(automation.off_hours_auto_reply_enabled ?? false);
    if (automation.off_hours_auto_reply_text) {
      setOffHoursText(automation.off_hours_auto_reply_text);
    }
  }, [automation]);

  const saveMutation = useMutation({
    mutationFn: () => {
      const warnVal = Math.max(1, Math.floor(Number(warnMin) || 5));
      const breachVal = Math.max(
        warnVal + 1,
        Math.floor(Number(breachMin) || 15)
      );
      const reassignVal = Math.max(
        2,
        Math.floor(Number(autoReassignMin) || 20)
      );
      return apiClient.patchSettingsAutomation({
        sla_enabled: slaEnabled,
        sla_warning_minutes: warnVal,
        sla_breach_minutes: breachVal,
        sla_auto_reassign_enabled: autoReassign,
        sla_auto_reassign_minutes: reassignVal,
        business_hours_enabled: bhEnabled,
        business_hours: {
          days: bhDays,
          start: bhStart,
          end: bhEnd,
        },
        off_hours_auto_reply_enabled: offHoursEnabled,
        off_hours_auto_reply_text: offHoursText.trim(),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings-automation'] });
      qc.invalidateQueries({ queryKey: ['workspace-config'] });
      qc.invalidateQueries({ queryKey: ['inbox-conversations'] });
      qc.invalidateQueries({ queryKey: ['report-sla'] });
      toast({
        title: 'SLA y Horario Laboral guardados',
        description:
          'Los semáforos de Bandeja y la auto-respuesta fuera de horario ya están actualizados.',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo guardar SLA',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const toggleDay = (dayId: number) => {
    setBhDays((prev) =>
      prev.includes(dayId)
        ? prev.filter((d) => d !== dayId)
        : [...prev, dayId].sort((a, b) => a - b)
    );
  };

  return (
    <section className="p-4 sm:p-5 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <div className="h-9 w-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
            <Clock className="h-4 w-4 text-amber-400" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              SLA de Atención, Reasignación y Horario Laboral
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Semáforo de demora en Bandeja, reasignación inteligente si un asesor no contesta y auto-respuesta fuera de horario.
            </p>
          </div>
        </div>

        {businessStatus && (
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border shrink-0 self-start sm:self-center ${
              !businessStatus.enabled
                ? 'bg-slate-950 border-slate-800 text-slate-400'
                : businessStatus.is_open
                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                  : 'bg-amber-500/15 border-amber-500/35 text-amber-300'
            }`}
          >
            {businessStatus.is_open ? (
              <Sun className="h-3.5 w-3.5" />
            ) : (
              <Moon className="h-3.5 w-3.5" />
            )}
            {!businessStatus.enabled
              ? `24/7 (${businessStatus.local_time} · ${timezone || businessStatus.timezone})`
              : businessStatus.is_open
                ? `Abierto ahora (${businessStatus.local_time})`
                : `Fuera de horario (${businessStatus.local_time})`}
          </span>
        )}
      </div>

      {/* Bloque 1: Semáforo SLA y Reasignación */}
      <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-100 cursor-pointer">
            <input
              type="checkbox"
              checked={slaEnabled}
              onChange={(e) => setSlaEnabled(e.target.checked)}
              className="rounded border-slate-700 bg-slate-900 text-indigo-500"
            />
            Activar semáforo SLA en Bandeja y métricas FRT
          </label>
          <span className="text-[11px] text-slate-400 hidden sm:inline">
            Mide velocidad real de primera respuesta
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] text-amber-300 font-medium mb-1">
              Alerta amarilla (minutos sin responder)
            </label>
            <input
              type="number"
              min={1}
              max={1440}
              value={warnMin}
              onChange={(e) => setWarnMin(e.target.value)}
              disabled={!slaEnabled}
              className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums disabled:opacity-50"
            />
          </div>
          <div>
            <label className="block text-[11px] text-rose-300 font-medium mb-1">
              SLA vencido · Rojo (minutos)
            </label>
            <input
              type="number"
              min={2}
              max={2880}
              value={breachMin}
              onChange={(e) => setBreachMin(e.target.value)}
              disabled={!slaEnabled}
              className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums disabled:opacity-50"
            />
          </div>
          <div>
            <label className="block text-[11px] text-indigo-300 font-medium mb-1">
              Reasignar automáticamente tras (min)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={autoReassign}
                onChange={(e) => setAutoReassign(e.target.checked)}
                disabled={!slaEnabled}
                className="rounded border-slate-700 bg-slate-900 text-indigo-500"
                title="Habilitar reasignación automática por SLA vencido"
              />
              <input
                type="number"
                min={2}
                max={2880}
                value={autoReassignMin}
                onChange={(e) => setAutoReassignMin(e.target.value)}
                disabled={!slaEnabled || !autoReassign}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums disabled:opacity-50"
              />
            </div>
          </div>
        </div>
        {autoReassign && (
          <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <RefreshCw className="h-3 w-3 text-indigo-400 shrink-0" />
            Si un asesor asignado no contesta en {autoReassignMin} min dentro del horario laboral, el chat rota al siguiente asesor activo y deja nota interna.
          </p>
        )}
      </div>

      {/* Bloque 2: Horario Laboral y Auto-Respuesta Fuera de Horario */}
      <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-100 cursor-pointer">
            <input
              type="checkbox"
              checked={bhEnabled}
              onChange={(e) => setBhEnabled(e.target.checked)}
              className="rounded border-slate-700 bg-slate-900 text-indigo-500"
            />
            Definir Horario Laboral de atención
          </label>
          <span className="text-[11px] text-slate-400">
            Zona horaria: <strong className="text-slate-200">{timezone || 'America/Lima'}</strong>
          </span>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
          <div className="space-y-1.5">
            <p className="text-[11px] text-slate-400">Días de atención</p>
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAYS.map((day) => {
                const active = bhDays.includes(day.id);
                return (
                  <button
                    key={day.id}
                    type="button"
                    disabled={!bhEnabled}
                    onClick={() => toggleDay(day.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-50 ${
                      active
                        ? 'bg-indigo-600 border-indigo-500 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {day.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 shrink-0">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Apertura
              </label>
              <input
                type="time"
                value={bhStart}
                disabled={!bhEnabled}
                onChange={(e) => setBhStart(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 disabled:opacity-50"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Cierre
              </label>
              <input
                type="time"
                value={bhEnd}
                disabled={!bhEnabled}
                onChange={(e) => setBhEnd(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 disabled:opacity-50"
              />
            </div>
          </div>
        </div>

        <div className="pt-2 border-t border-slate-800/80 space-y-2">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-100 cursor-pointer">
            <input
              type="checkbox"
              checked={offHoursEnabled}
              disabled={!bhEnabled}
              onChange={(e) => setOffHoursEnabled(e.target.checked)}
              className="rounded border-slate-700 bg-slate-900 text-emerald-500"
            />
            Enviar mensaje automático cuando escriban fuera de horario (máx. 1 vez cada 6 h por chat)
          </label>
          <textarea
            rows={2}
            value={offHoursText}
            disabled={!bhEnabled || !offHoursEnabled}
            onChange={(e) => setOffHoursText(e.target.value)}
            placeholder="Ej. ¡Hola! Atendemos de Lun a Sáb de 9am a 8pm..."
            className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 disabled:opacity-50"
          />
          <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
            El chat permanece marcado como pendiente de atención humana para que tu equipo responda al abrir.
          </p>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          disabled={saveMutation.isPending}
          onClick={() => saveMutation.mutate()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition-colors disabled:opacity-60"
        >
          <Save className="h-3.5 w-3.5" />
          {saveMutation.isPending
            ? 'Guardando...'
            : 'Guardar SLA y Horario Laboral'}
        </button>
      </div>
    </section>
  );
};
