import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Save, SlidersHorizontal } from 'lucide-react';
import { apiClient } from '../../lib/apiClient';

interface CustomFieldsSectionProps {
  entityType: 'contact' | 'deal';
  entityId: string;
  initialValues?: Record<string, unknown>;
  invalidateKeys: unknown[][];
}

export const CustomFieldsSection: React.FC<CustomFieldsSectionProps> = ({
  entityType,
  entityId,
  initialValues,
  invalidateKeys,
}) => {
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<string, unknown>>(
    initialValues ?? {}
  );
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setValues(initialValues ?? {});
  }, [initialValues]);

  const { data } = useQuery({
    queryKey: ['workspace-config'],
    queryFn: apiClient.getWorkspaceConfig,
  });

  const fields = (data?.custom_fields ?? []).filter(
    (f) => f.entity_type === entityType && f.active
  );

  const saveMutation = useMutation({
    mutationFn: () =>
      entityType === 'contact'
        ? apiClient.patchContact(entityId, { custom_fields: values })
        : apiClient.patchDeal(entityId, { custom_fields: values }),
    onSuccess: () => {
      for (const k of invalidateKeys) {
        qc.invalidateQueries({ queryKey: k });
      }
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 1800);
    },
  });

  if (fields.length === 0) return null;

  return (
    <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
          <SlidersHorizontal className="h-3.5 w-3.5 text-indigo-400" />
          Datos del Rubro
        </h2>
        <button
          type="button"
          disabled={saveMutation.isPending}
          onClick={() => saveMutation.mutate()}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-[11px] font-semibold text-white"
        >
          {savedNotice ? (
            <>
              <Check className="h-3 w-3" /> Guardado
            </>
          ) : (
            <>
              <Save className="h-3 w-3" /> Guardar
            </>
          )}
        </button>
      </div>

      <div className="space-y-2.5">
        {fields.map((cf) => {
          const val = values[cf.field_key];
          return (
            <div key={cf.id}>
              <label className="block text-[11px] text-slate-400 mb-1">
                {cf.label}
                {cf.required && <span className="text-rose-400"> *</span>}
              </label>

              {cf.field_type === 'select' ? (
                <select
                  value={String(val ?? '')}
                  onChange={(e) =>
                    setValues((prev) => ({
                      ...prev,
                      [cf.field_key]: e.target.value,
                    }))
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                >
                  <option value="">Seleccionar...</option>
                  {cf.options.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              ) : cf.field_type === 'boolean' ? (
                <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(val)}
                    onChange={(e) =>
                      setValues((prev) => ({
                        ...prev,
                        [cf.field_key]: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-700 bg-slate-950 text-indigo-600"
                  />
                  Sí / Confirmado
                </label>
              ) : (
                <input
                  type={
                    cf.field_type === 'number'
                      ? 'number'
                      : cf.field_type === 'date'
                        ? 'date'
                        : 'text'
                  }
                  value={String(val ?? '')}
                  onChange={(e) =>
                    setValues((prev) => ({
                      ...prev,
                      [cf.field_key]:
                        cf.field_type === 'number'
                          ? e.target.value === ''
                            ? ''
                            : Number(e.target.value)
                          : e.target.value,
                    }))
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
