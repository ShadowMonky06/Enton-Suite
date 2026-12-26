import React from 'react';

export const Skeleton: React.FC<{ className?: string }> = ({
  className = '',
}) => (
  <div
    aria-hidden="true"
    className={`animate-pulse rounded-lg bg-slate-800/70 ${className}`}
  />
);

const GRID_COLS: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-1 sm:grid-cols-2',
  3: 'grid-cols-1 sm:grid-cols-3',
  4: 'grid-cols-2 lg:grid-cols-4',
};

export const KpiGridSkeleton: React.FC<{ count?: number }> = ({ count = 4 }) => (
  <div
    role="status"
    aria-busy="true"
    aria-label="Cargando indicadores"
    className={`grid ${GRID_COLS[Math.min(Math.max(count, 1), 4)]} gap-3 sm:gap-4`}
  >
    {Array.from({ length: count }).map((_, idx) => (
      <div
        key={idx}
        className="surface-card rounded-xl border border-slate-800/80 bg-slate-900/85 p-4 space-y-3"
      >
        <div className="flex items-center justify-between">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-4 w-4 rounded-full" />
        </div>
        <Skeleton className="h-7 w-28" />
        <Skeleton className="h-3 w-36" />
      </div>
    ))}
    <span className="sr-only">Cargando indicadores...</span>
  </div>
);

export const PanelSkeleton: React.FC<{ rows?: number }> = ({ rows = 5 }) => (
  <div
    role="status"
    aria-busy="true"
    aria-label="Cargando contenido"
    className="surface-card rounded-xl border border-slate-800/80 bg-slate-900/85 p-5 space-y-3"
  >
    <Skeleton className="h-4 w-48 max-w-full" />
    <Skeleton className="h-3 w-72 max-w-full" />
    <div className="pt-2 space-y-2.5">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-11 w-full rounded-xl" />
      ))}
    </div>
    <span className="sr-only">Cargando contenido...</span>
  </div>
);
