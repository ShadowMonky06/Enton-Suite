import React from 'react';

export type BadgeVariant =
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'indigo'
  | 'sky'
  | 'slate';

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  emerald: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  amber: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  rose: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  indigo: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  sky: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  slate: 'bg-slate-800/80 text-slate-300 border-slate-700',
};

const DOT_CLASSES: Record<BadgeVariant, string> = {
  emerald: 'bg-emerald-400',
  amber: 'bg-amber-400',
  rose: 'bg-rose-400',
  indigo: 'bg-indigo-400',
  sky: 'bg-sky-400',
  slate: 'bg-slate-400',
};

interface StatusBadgeProps {
  label: string;
  variant?: BadgeVariant;
  dot?: boolean;
  icon?: React.ReactNode;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  label,
  variant = 'slate',
  dot = false,
  icon,
  className = '',
}) => (
  <span
    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium border whitespace-nowrap shrink-0 ${VARIANT_CLASSES[variant]} ${className}`}
  >
    {dot && (
      <span
        className={`h-1.5 w-1.5 rounded-full shrink-0 ${DOT_CLASSES[variant]}`}
        aria-hidden="true"
      />
    )}
    {icon && <span aria-hidden="true">{icon}</span>}
    {label}
  </span>
);
