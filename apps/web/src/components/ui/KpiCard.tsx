import React from 'react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';

export type KpiAccent =
  | 'default'
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'indigo'
  | 'sky';

export interface KpiCardProps {
  label: string;
  value: string | number;
  sublabel?: React.ReactNode;
  deltaLabel?: string;
  deltaPositive?: boolean;
  accent?: KpiAccent;
  valueClassName?: string;
  icon?: React.ReactNode;
  onClick?: () => void;
}

const ACCENT_RING: Record<KpiAccent, string> = {
  default: 'border-slate-800/80',
  emerald: 'border-emerald-500/30',
  amber: 'border-amber-500/30',
  rose: 'border-rose-500/30',
  indigo: 'border-indigo-500/30',
  sky: 'border-sky-500/30',
};

/**
 * Tarjeta KPI unificada de Enton Suite (paridad exacta con EntonGrowth + tabular-nums estilo Tremor).
 */
export const KpiCard: React.FC<KpiCardProps> = ({
  label,
  value,
  sublabel,
  deltaLabel,
  deltaPositive = true,
  accent = 'default',
  valueClassName,
  icon,
  onClick,
}) => {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`surface-card rounded-xl bg-slate-900/85 border ${ACCENT_RING[accent]} p-3.5 sm:p-4 flex flex-col justify-between gap-2 min-w-0 text-left transition-colors ${
        onClick ? 'hover:border-indigo-500/50 cursor-pointer' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-1.5 min-w-0">
        <span className="text-[11px] sm:text-xs font-medium text-slate-400 truncate">
          {label}
        </span>
        {icon && (
          <span className="text-slate-500 shrink-0" aria-hidden="true">
            {icon}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 min-w-0">
        <p
          className={`text-lg sm:text-2xl font-semibold tracking-tight tabular-nums truncate ${
            valueClassName || 'text-slate-100'
          }`}
        >
          {value}
        </p>
        {deltaLabel && (
          <span
            className={`inline-flex items-center gap-0.5 text-[11px] sm:text-xs font-medium px-1.5 py-0.5 rounded shrink-0 ${
              deltaPositive
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'bg-rose-500/15 text-rose-300'
            }`}
          >
            {deltaPositive ? (
              <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
            ) : (
              <ArrowDownRight className="h-3 w-3 shrink-0" aria-hidden="true" />
            )}
            {deltaLabel}
          </span>
        )}
      </div>

      {sublabel && (
        <div className="text-[11px] text-slate-400 leading-snug truncate">
          {sublabel}
        </div>
      )}
    </Tag>
  );
};
