import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Package, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../lib/apiClient';
import { formatMoneyFromCents } from '../../lib/formatters';
import { Product } from '../../types/api';

export const CatalogPage: React.FC = () => {
  const qc = useQueryClient();
  const { user, activeTenant } = useAuth();
  const canManage =
    user?.role === 'AGENCY_ADMIN' || user?.role === 'CLIENT_OWNER';
  const currency = activeTenant?.currency ?? 'USD';

  const [q, setQ] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);

  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('General');
  const [price, setPrice] = useState('');
  const [description, setDescription] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['catalog-products', q],
    queryFn: () =>
      apiClient.getProducts({ q: q.trim() || undefined, include_inactive: true }),
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const unit_price_cents = Math.round(Number(price || 0) * 100);
      if (editing) {
        await apiClient.patchProduct(editing.id, {
          sku: sku.trim() || null,
          name,
          category,
          description,
          unit_price_cents,
        });
      } else {
        await apiClient.createProduct({
          sku: sku.trim() || null,
          name,
          category,
          description,
          unit_price_cents,
          currency,
        });
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['catalog-products'] });
      setModalOpen(false);
      setEditing(null);
      setSku('');
      setName('');
      setCategory('General');
      setPrice('');
      setDescription('');
    },
  });

  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      apiClient.patchProduct(id, { active }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['catalog-products'] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteProduct(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['catalog-products'] }),
  });

  const openCreate = () => {
    setEditing(null);
    setSku('');
    setName('');
    setCategory('General');
    setPrice('');
    setDescription('');
    setModalOpen(true);
  };

  const openEdit = (p: Product) => {
    setEditing(p);
    setSku(p.sku ?? '');
    setName(p.name);
    setCategory(p.category);
    setPrice((p.unit_price_cents / 100).toFixed(2));
    setDescription(p.description);
    setModalOpen(true);
  };

  const products = data?.products ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-100">
            Catálogo de Productos y Servicios
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Agrega ítems desde aquí para cotizar rápidamente dentro de cada negocio y generar cotizaciones PDF con tu marca.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
          >
            <Plus className="h-4 w-4" />
            Nuevo producto / servicio
          </button>
        )}
      </div>

      <div className="relative max-w-md">
        <Search className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar por nombre, SKU o categoría..."
          className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100"
        />
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950/70 text-slate-400 uppercase text-[10px]">
              <tr>
                <th className="px-4 py-3">Producto / Servicio</th>
                <th className="px-4 py-3">SKU</th>
                <th className="px-4 py-3">Categoría</th>
                <th className="px-4 py-3 text-right">Precio Unitario</th>
                <th className="px-4 py-3 text-center">Estado</th>
                {canManage && <th className="px-4 py-3 text-right">Acciones</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    Cargando catálogo...
                  </td>
                </tr>
              ) : products.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    Aún no hay productos o servicios registrados.
                  </td>
                </tr>
              ) : (
                products.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-800/30">
                    <td className="px-4 py-3">
                      <div className="flex items-start gap-2.5">
                        <Package className="h-4 w-4 text-indigo-400 mt-0.5 shrink-0" />
                        <div>
                          <p className="font-semibold text-slate-100">{p.name}</p>
                          {p.description && (
                            <p className="text-[11px] text-slate-400 mt-0.5">
                              {p.description}
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-400 font-mono text-[11px]">
                      {p.sku || '—'}
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded-full text-[10px] bg-slate-800 text-slate-300 border border-slate-700">
                        {p.category}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-emerald-400">
                      {formatMoneyFromCents(p.unit_price_cents, p.currency)}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <button
                        type="button"
                        disabled={!canManage}
                        onClick={() =>
                          toggleActiveMutation.mutate({
                            id: p.id,
                            active: !p.active,
                          })
                        }
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                          p.active
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                            : 'bg-slate-800 text-slate-400 border-slate-700'
                        }`}
                      >
                        {p.active ? 'Activo' : 'Inactivo'}
                      </button>
                    </td>
                    {canManage && (
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEdit(p)}
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteMutation.mutate(p.id)}
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Editar producto / servicio' : 'Nuevo producto / servicio'}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-xs text-slate-400 mb-1">Nombre *</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej. Kit Rutina Glow Completo / Evaluación Diagnóstica"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">SKU</label>
              <input
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="PRD-01"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Categoría
              </label>
              <input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Precio ({currency}) *
              </label>
              <input
                required
                type="number"
                step="0.01"
                min="0"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Descripción breve
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              {saveMutation.isPending ? 'Guardando...' : 'Guardar'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
