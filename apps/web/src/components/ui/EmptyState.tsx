import React from 'react';

interface EmptyStateProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  compact?: boolean;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  compact = false,
}) => (
  <div
    className={`flex flex-col items-center justify-center text-center rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 ${
      compact ? 'py-8 px-4' : 'py-12 px-6'
    }`}
  >
    <div
      className="h-11 w-11 rounded-2xl bg-indigo-500/10 border border-indigo-500/25 text-indigo-400 flex items-center justify-center mb-3"
      aria-hidden="true"
    >
      {icon}
    </div>
    <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
    <p className="text-xs text-slate-400 mt-1 max-w-sm leading-relaxed">
      {description}
    </p>
    {action && <div className="mt-4">{action}</div>}
  </div>
);
