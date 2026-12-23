import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/apiClient';
import { formatDateTime } from '../../lib/formatters';

export const AgencyActivityPage: React.FC = () => {
  const { data, isLoading } = useQuery({
    queryKey: ['agency-activity'],
    queryFn: apiClient.getAgencyActivity,
  });

  const activities = data?.activities ?? [];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-100">
          Auditoría Global de Plataforma
        </h1>
        <p className="text-xs text-slate-400 mt-1">
          Registro cronológico de altas de empresas, cambios de branding, usuarios y sesiones.
        </p>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 divide-y divide-slate-800/80">
        {isLoading ? (
          <p className="p-6 text-center text-xs text-slate-400">
            Cargando auditoría...
          </p>
        ) : activities.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-400">
            Sin eventos registrados aún.
          </p>
        ) : (
          activities.map((item) => (
            <div
              key={item.id}
              className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                    {item.category}
                  </span>
                  <span className="text-xs font-semibold text-slate-200">
                    {item.tenant_name}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    por {item.actor_name}
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-1">{item.message}</p>
              </div>
              <span className="text-[11px] text-slate-500 shrink-0">
                {formatDateTime(item.created_at)}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
