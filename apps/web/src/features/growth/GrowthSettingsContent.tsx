import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Save } from 'lucide-react';
import { PanelSkeleton } from '../../components/ui/Skeleton';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { MetaGrowthConfigPanel } from './MetaGrowthConfigPanel';

interface GrowthSettingsContentProps {
  canManage: boolean;
  currency: string;
}

function fmtCurrency(amount: number, currency = 'PEN'): string {
  return new Intl.NumberFormat('es-PE', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(amount || 0);
}

/**
 * Configuración unificada de la extensión EntonGrowth:
 * - Meta Conversions API (Business Messaging WhatsApp) + Meta Marketing API (Ads + Cron)
 * - Objetivos Mensuales Activos
 * - Reglas de Comisiones por Pasarela, Canal y Producto
 *
 * Se reutiliza tanto en `/growth/settings` como en `/settings/growth` (Configuración del CRM).
 */
export const GrowthSettingsContent: React.FC<GrowthSettingsContentProps> = ({
  canManage,
  currency,
}) => {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [revTarget, setRevTarget] = useState('');
  const [profitTarget, setProfitTarget] = useState('');
  const [roasTarget, setRoasTarget] = useState('');
  const [emqTarget, setEmqTarget] = useState('7.5');

  const [commName, setCommName] = useState('');
  const [commScopeType, setCommScopeType] = useState<
    'GLOBAL' | 'CHANNEL' | 'PAYMENT_GATEWAY' | 'PRODUCT'
  >('PAYMENT_GATEWAY');
  const [commScopeVal, setCommScopeVal] = useState('STRIPE');
  const [commRate, setCommRate] = useState('3.4');
  const [commFixed, setCommFixed] = useState('0.3');

  const { data: commData, isLoading: commLoading } = useQuery({
    queryKey: ['growth-commissions'],
    queryFn: apiClient.getGrowthCommissions,
  });

  useEffect(() => {
    const goal = commData?.goal;
    if (!goal) return;
    setRevTarget(String(goal.revenue_target ?? 0));
    setProfitTarget(String(goal.net_profit_target ?? 0));
    setRoasTarget(String(goal.roas_target ?? 3.2));
    setEmqTarget(String(goal.min_emq_target ?? 7.5));
  }, [commData?.goal]);

  const goalsMutation = useMutation({
    mutationFn: () =>
      apiClient.patchGrowthGoals({
        revenue_target: Number(revTarget) || 0,
        net_profit_target: Number(profitTarget) || 0,
        roas_target: Number(roasTarget) || 0,
        min_emq_target: Number(emqTarget) || 7.5,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['growth-overview'] });
      qc.invalidateQueries({ queryKey: ['growth-commissions'] });
      toast({ title: 'Metas mensuales guardadas', variant: 'success' });
    },
  });

  const commMutation = useMutation({
    mutationFn: () =>
      apiClient.createGrowthCommission({
        name: commName,
        scope_type: commScopeType,
        scope_value: commScopeVal,
        rate_pct: Number(commRate) || 0,
        fixed_fee: Number(commFixed) || 0,
        effective_from: new Date().toISOString().slice(0, 10),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['growth-commissions'] });
      toast({
        title: 'Nueva tarifa de comisión registrada',
        variant: 'success',
      });
      setCommName('');
    },
  });

  return (
    <div className="space-y-6">
      {/* Conexión Oficial Meta CAPI + Meta Marketing API */}
      <MetaGrowthConfigPanel canManage={canManage} currency={currency} />

      {/* Editor de Metas */}
      <section className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-100">
          Objetivos Mensuales Activos
        </h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            goalsMutation.mutate();
          }}
          className="grid grid-cols-2 lg:grid-cols-5 gap-3 items-end"
        >
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Meta Ventas ({currency})
            </label>
            <input
              type="number"
              disabled={!canManage}
              value={revTarget}
              onChange={(e) => setRevTarget(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Meta Utilidad Neta
            </label>
            <input
              type="number"
              disabled={!canManage}
              value={profitTarget}
              onChange={(e) => setProfitTarget(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              ROAS Objetivo (x)
            </label>
            <input
              type="number"
              step="0.1"
              disabled={!canManage}
              value={roasTarget}
              onChange={(e) => setRoasTarget(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Calidad mínima datos (/10)
            </label>
            <input
              type="number"
              step="0.1"
              min={0}
              max={10}
              disabled={!canManage}
              value={emqTarget}
              onChange={(e) => setEmqTarget(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
          <button
            type="submit"
            disabled={!canManage || goalsMutation.isPending}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white"
          >
            <Save className="h-3.5 w-3.5" />
            Guardar metas
          </button>
        </form>
      </section>

      {/* Reglas de comisiones */}
      <section className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-100">
            Reglas de Comisiones por Pasarela, Canal y Producto
          </h2>
        </div>

        {canManage && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              commMutation.mutate();
            }}
            className="p-4 border-b border-slate-800/80 bg-slate-950/50 grid grid-cols-1 sm:grid-cols-6 gap-2.5 items-end"
          >
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-slate-400 mb-1">
                Nombre de tarifa *
              </label>
              <input
                required
                value={commName}
                onChange={(e) => setCommName(e.target.value)}
                placeholder="Ej. MercadoPago Tarjeta"
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Tipo
              </label>
              <select
                value={commScopeType}
                onChange={(e) =>
                  setCommScopeType(
                    e.target.value as
                      | 'GLOBAL'
                      | 'CHANNEL'
                      | 'PAYMENT_GATEWAY'
                      | 'PRODUCT'
                  )
                }
                className="w-full px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
              >
                <option value="PAYMENT_GATEWAY">Pasarela</option>
                <option value="CHANNEL">Canal</option>
                <option value="PRODUCT">Producto</option>
                <option value="GLOBAL">Global</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Código
              </label>
              <input
                required
                value={commScopeVal}
                onChange={(e) => setCommScopeVal(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  % Tasa
                </label>
                <input
                  type="number"
                  step="0.05"
                  value={commRate}
                  onChange={(e) => setCommRate(e.target.value)}
                  className="w-full px-2 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Fee fijo
                </label>
                <input
                  type="number"
                  step="0.05"
                  value={commFixed}
                  onChange={(e) => setCommFixed(e.target.value)}
                  className="w-full px-2 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={commMutation.isPending}
              className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              Agregar
            </button>
          </form>
        )}

        {commLoading ? (
          <div className="p-4">
            <PanelSkeleton rows={3} />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950/70 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="px-4 py-2.5">Regla</th>
                  <th className="px-3 py-2.5">Alcance</th>
                  <th className="px-3 py-2.5 text-right">Tasa %</th>
                  <th className="px-3 py-2.5 text-right">Fee Fijo</th>
                  <th className="px-4 py-2.5">Vigencia</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {(commData?.commission_rules ?? []).map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 font-semibold text-slate-100">
                      {r.name}
                    </td>
                    <td className="px-3 py-3 text-slate-300">
                      {r.scope_type}: {r.scope_value}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-amber-300 font-semibold">
                      {r.rate_pct}%
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-200">
                      {fmtCurrency(r.fixed_fee, currency)}
                    </td>
                    <td className="px-4 py-3 text-slate-400">
                      {r.effective_from} → {r.effective_to || 'Vigente'}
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
