import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Globe, Plus, Trash2 } from 'lucide-react';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';

interface GrowthExternalSalesCardProps {
  canManage: boolean;
  currency: string;
}

function fmtMoney(amount: number, currency = 'PEN'): string {
  return new Intl.NumberFormat('es-PE', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(amount || 0);
}

/**
 * Registro directo de ventas y economía externa por SKU y Canal (Shopify, WooCommerce, Web, Meta, TikTok).
 * Permite a clientes de EntonGrowth Standalone operar sin depender del Embudo del CRM.
 */
export const GrowthExternalSalesCard: React.FC<GrowthExternalSalesCardProps> = ({
  canManage,
  currency,
}) => {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [formOpen, setFormOpen] = useState(false);
  const [sku, setSku] = useState('');
  const [productName, setProductName] = useState('');
  const [channel, setChannel] = useState('META');
  const [unitsSold, setUnitsSold] = useState('10');
  const [avgSalePrice, setAvgSalePrice] = useState('100');
  const [unitCost, setUnitCost] = useState('40');
  const [shippingCost, setShippingCost] = useState('10');
  const [commissionCost, setCommissionCost] = useState('4');
  const [adSpend, setAdSpend] = useState('150');

  const { data } = useQuery({
    queryKey: ['addon-profitability-external'],
    queryFn: () => apiClient.getProfitability('ALL'),
    enabled: canManage,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiClient.createProfitabilityItem({
        sku: sku.trim(),
        product_name: productName.trim(),
        channel,
        units_sold: Math.max(0, Math.floor(Number(unitsSold) || 0)),
        avg_sale_price: Math.max(0, Number(avgSalePrice) || 0),
        unit_cost: Math.max(0, Number(unitCost) || 0),
        shipping_cost: Math.max(0, Number(shippingCost) || 0),
        commission_cost: Math.max(0, Number(commissionCost) || 0),
        ad_spend: Math.max(0, Number(adSpend) || 0),
        period_label: new Date().toISOString().slice(0, 7),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['addon-profitability-external'] });
      qc.invalidateQueries({ queryKey: ['growth-overview'] });
      toast({
        title: 'Registro externo guardado',
        description:
          'Resumen y Metas y Ganancias por Producto ya reflejan estas ventas.',
        variant: 'success',
      });
      setSku('');
      setProductName('');
      setFormOpen(false);
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo guardar el registro',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteProfitabilityItem(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['addon-profitability-external'] });
      qc.invalidateQueries({ queryKey: ['growth-overview'] });
      toast({ title: 'Registro eliminado', variant: 'info' });
    },
  });

  const products = data?.products ?? [];

  return (
    <section className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
            <Globe className="h-4 w-4 text-sky-400" />
            Ventas Externas por SKU y Canal (Tienda Web / Shopify / Pauta)
          </h2>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Se llena automáticamente desde tu Webhook de Tienda Externa o cargando un corte manual del periodo.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => setFormOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white shrink-0 self-start sm:self-center"
          >
            <Plus className="h-3.5 w-3.5" />
            {formOpen ? 'Cerrar formulario' : 'Registrar corte SKU'}
          </button>
        )}
      </div>

      {formOpen && canManage && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="p-4 border-b border-slate-800 bg-slate-950/60 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                SKU *
              </label>
              <input
                required
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="Ej. PANT-NEG-M"
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-slate-400 mb-1">
                Producto / Oferta *
              </label>
              <input
                required
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                placeholder="Ej. Pack 3x100 Track Pant"
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Canal
              </label>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
              >
                <option value="META">META</option>
                <option value="WEB">WEB / Tienda</option>
                <option value="SHOPIFY">SHOPIFY</option>
                <option value="TIKTOK">TIKTOK</option>
                <option value="GOOGLE">GOOGLE</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Unidades
              </label>
              <input
                type="number"
                min={0}
                value={unitsSold}
                onChange={(e) => setUnitsSold(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Precio prom.
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={avgSalePrice}
                onChange={(e) => setAvgSalePrice(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Costo prod.
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Envío / ud.
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={shippingCost}
                onChange={(e) => setShippingCost(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Comisión / ud.
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={commissionCost}
                onChange={(e) => setCommissionCost(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Pauta total
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={adSpend}
                onChange={(e) => setAdSpend(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
            >
              {createMutation.isPending ? 'Guardando...' : 'Guardar ventas SKU'}
            </button>
          </div>
        </form>
      )}

      {products.length === 0 ? (
        <p className="px-5 py-6 text-xs text-slate-400 text-center">
          Sin registros externos cargados aún. Conecta tu tienda en{' '}
          <strong className="text-slate-200">Configuración → Meta CAPI y Ads</strong>{' '}
          o usa «Registrar corte SKU».
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950/60 text-[10px] uppercase text-slate-400">
              <tr>
                <th className="px-4 py-2.5">SKU / Producto</th>
                <th className="px-3 py-2.5">Canal</th>
                <th className="px-3 py-2.5 text-right">Uds.</th>
                <th className="px-3 py-2.5 text-right">Ingresos</th>
                <th className="px-3 py-2.5 text-right">Pauta</th>
                <th className="px-3 py-2.5 text-right">CPA / Máx.</th>
                <th className="px-3 py-2.5 text-right">Utilidad Neta</th>
                <th className="px-4 py-2.5 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {products.flatMap((p) =>
                p.channels.map((ch) => (
                  <tr key={ch.id} className="hover:bg-slate-800/30">
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-slate-100">
                        {p.product_name}
                      </p>
                      <p className="text-[10px] font-mono text-slate-500">
                        {p.sku}
                      </p>
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge label={ch.channel} variant="slate" />
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-200">
                      {ch.units_sold}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-200">
                      {fmtMoney(ch.units_sold * ch.avg_sale_price, currency)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-amber-300">
                      {fmtMoney(ch.ad_spend, currency)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-300">
                      {fmtMoney(ch.cpa, currency)} /{' '}
                      <span className="text-emerald-400 font-semibold">
                        {fmtMoney(ch.max_cpa, currency)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-semibold">
                      <span
                        className={
                          ch.net_profit >= 0
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                        }
                      >
                        {fmtMoney(ch.net_profit, currency)} ({ch.margin_pct}%)
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => deleteMutation.mutate(ch.id)}
                          className="p-1 text-slate-500 hover:text-rose-400"
                          title="Eliminar registro"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
