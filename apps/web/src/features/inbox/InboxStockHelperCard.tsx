import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Boxes,
  ChevronDown,
  ChevronRight,
  MessageSquarePlus,
  Search,
} from 'lucide-react';
import { apiClient } from '../../lib/apiClient';
import { formatMoneyFromCents } from '../../lib/formatters';

interface InboxStockHelperCardProps {
  currency: string;
  onInsertText: (text: string) => void;
}

/**
 * Widget ligero en el panel lateral de la Bandeja WhatsApp para consultar
 * stock por variante (ej. "Negro M") e insertar disponibilidad/precio al chat en 1 clic.
 */
export const InboxStockHelperCard: React.FC<InboxStockHelperCardProps> = ({
  currency,
  onInsertText,
}) => {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['profitability-products-inbox-helper'],
    queryFn: () => apiClient.getProfitabilityProducts(),
    enabled: open,
    staleTime: 30_000,
  });

  const rows = useMemo(() => {
    const products = data?.products ?? [];
    const term = q.trim().toLowerCase();
    const out: Array<{
      id: string;
      sku: string;
      productName: string;
      variantLabel: string;
      priceCents: number;
      stockQty: number;
      trackInventory: boolean;
    }> = [];

    for (const p of products) {
      for (const v of p.variants) {
        if (!v.active) continue;
        if (term) {
          const hay = `${p.name} ${v.variant_label} ${v.sku} ${p.category}`.toLowerCase();
          if (!hay.includes(term)) continue;
        }
        out.push({
          id: v.id,
          sku: v.sku,
          productName: p.name,
          variantLabel: v.variant_label,
          priceCents: v.unit_price_cents ?? p.unit_price_cents,
          stockQty: v.stock_qty,
          trackInventory: p.track_inventory,
        });
      }
    }
    return out.slice(0, 12);
  }, [data, q]);

  return (
    <div className="pb-4 border-b border-slate-800 space-y-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-2 text-left"
      >
        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 inline-flex items-center gap-1.5">
          <Boxes className="h-3.5 w-3.5 text-emerald-400" />
          Stock rápido por variante
        </span>
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
        )}
      </button>

      {open && (
        <div className="space-y-2">
          <div className="relative">
            <Search className="h-3 w-3 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar ej. Negro M, 50ml, SKU..."
              className="w-full pl-7 pr-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-100"
            />
          </div>

          {isLoading ? (
            <p className="text-[11px] text-slate-500 py-2 text-center">
              Consultando stock...
            </p>
          ) : rows.length === 0 ? (
            <p className="text-[11px] text-slate-500 py-2 text-center">
              Sin coincidencias.
            </p>
          ) : (
            <div className="space-y-1 max-h-44 overflow-y-auto pr-0.5">
              {rows.map((r) => (
                <div
                  key={r.id}
                  className="p-2 rounded-lg bg-slate-950/75 border border-slate-800 flex items-center justify-between gap-2 text-[11px]"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-slate-200 truncate">
                      {r.productName}{' '}
                      <span className="text-indigo-300">· {r.variantLabel}</span>
                    </p>
                    <p className="text-[10px] text-slate-400 tabular-nums">
                      {formatMoneyFromCents(r.priceCents, currency)}
                      {r.trackInventory && (
                        <>
                          {' '}·{' '}
                          <strong
                            className={
                              r.stockQty <= 0
                                ? 'text-rose-400'
                                : r.stockQty <= 5
                                  ? 'text-amber-300'
                                  : 'text-emerald-400'
                            }
                          >
                            {r.stockQty > 0 ? `${r.stockQty} disp.` : 'Agotado'}
                          </strong>
                        </>
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    title="Insertar disponibilidad y precio en el chat"
                    onClick={() =>
                      onInsertText(
                        `Sí tenemos disponible *${r.productName} (${r.variantLabel})* a ${formatMoneyFromCents(
                          r.priceCents,
                          currency
                        )}. ¿Te lo separamos?`
                      )
                    }
                    className="p-1.5 rounded-md bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 shrink-0"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
