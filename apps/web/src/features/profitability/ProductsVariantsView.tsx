import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Boxes,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  Grid2x2Plus,
  History,
  Layers,
  Package,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { EmptyState } from '../../components/ui/EmptyState';
import { KpiCard } from '../../components/ui/KpiCard';
import { Modal } from '../../components/ui/Modal';
import { KpiGridSkeleton, PanelSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { formatMoneyFromCents } from '../../lib/formatters';
import {
  NichePreset,
  ProductVariant,
  ProfitabilityProduct,
  ProfitabilityTaxConfig,
} from '../../types/api';
import {
  buildSkuSlug,
  getNichePreset,
  NICHE_PRESETS,
} from './nichePresets';
import { BulkImportProductsModal } from './BulkImportProductsModal';
import {
  SelectedKardexVariant,
  StockKardexModal,
} from './StockKardexModal';

interface DraftVariant {
  sku: string;
  variant_label: string;
  attributes: Record<string, string>;
  unit_cost: string;
  stock_qty: string;
}

interface ProductsVariantsViewProps {
  currency: string;
  taxConfig: ProfitabilityTaxConfig;
}

export const ProductsVariantsView: React.FC<ProductsVariantsViewProps> = ({
  currency,
  taxConfig,
}) => {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();
  const canManage =
    user?.role === 'AGENCY_ADMIN' || user?.role === 'CLIENT_OWNER';

  const [q, setQ] = useState('');
  const [catFilter, setCatFilter] = useState('ALL');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [kardexModalOpen, setKardexModalOpen] = useState(false);
  const [kardexInitialTab, setKardexInitialTab] = useState<
    'kardex' | 'replenishment'
  >('kardex');
  const [kardexVariant, setKardexVariant] =
    useState<SelectedKardexVariant | null>(null);

  // Modal crear/editar producto padre + generador de variantes
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] =
    useState<ProfitabilityProduct | null>(null);
  const [selectedPreset, setSelectedPreset] = useState<NichePreset>(
    taxConfig.niche_preset
  );
  const [productKind, setProductKind] = useState<'physical' | 'service'>(
    'physical'
  );
  const [name, setName] = useState('');
  const [skuBase, setSkuBase] = useState('');
  const [category, setCategory] = useState('General');
  const [description, setDescription] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [packagingCost, setPackagingCost] = useState('0');
  const [trackInventory, setTrackInventory] = useState(true);
  const [simpleStock, setSimpleStock] = useState('0');
  const [lowThreshold, setLowThreshold] = useState('5');
  const [useVariants, setUseVariants] = useState(true);

  // Generador rápido de matriz multi-nicho
  const [axis1Name, setAxis1Name] = useState('Color');
  const [axis1Values, setAxis1Values] = useState('Negro, Gris');
  const [axis2Name, setAxis2Name] = useState('Talla');
  const [axis2Values, setAxis2Values] = useState('S, M, L');
  const [draftVariants, setDraftVariants] = useState<DraftVariant[]>([]);

  // Modal agregar variante(s) a producto existente
  const [addVarProduct, setAddVarProduct] =
    useState<ProfitabilityProduct | null>(null);
  const [newVarSku, setNewVarSku] = useState('');
  const [newVarLabel, setNewVarLabel] = useState('');
  const [newVarCost, setNewVarCost] = useState('');
  const [newVarStock, setNewVarStock] = useState('10');

  // Modal editar variante puntual
  const [editingVariant, setEditingVariant] = useState<{
    product: ProfitabilityProduct;
    variant: ProductVariant;
  } | null>(null);
  const [editVarSku, setEditVarSku] = useState('');
  const [editVarLabel, setEditVarLabel] = useState('');
  const [editVarCost, setEditVarCost] = useState('');
  const [editVarPrice, setEditVarPrice] = useState('');
  const [editVarStock, setEditVarStock] = useState('0');

  const { data, isLoading } = useQuery({
    queryKey: ['profitability-products', q, catFilter],
    queryFn: () =>
      apiClient.getProfitabilityProducts({
        q: q.trim() || undefined,
        category: catFilter !== 'ALL' ? catFilter : undefined,
        include_inactive: true,
      }),
  });

  const products = data?.products ?? [];
  const categories = data?.categories ?? [];

  const stats = useMemo(() => {
    let totalVariants = 0;
    let totalStock = 0;
    let lowStockVariants = 0;
    for (const p of products) {
      totalVariants += p.variants_count;
      if (p.track_inventory) {
        totalStock += p.stock_qty;
        lowStockVariants += p.low_stock_variants_count;
      }
    }
    return {
      totalProducts: products.length,
      totalVariants,
      totalStock,
      lowStockVariants,
    };
  }, [products]);

  const applyPresetToForm = (presetId: NichePreset) => {
    const p = getNichePreset(presetId);
    setSelectedPreset(presetId);
    setProductKind(p.defaultKind);
    setTrackInventory(p.defaultTrackInventory);
    setAxis1Name(p.axis1Name);
    setAxis1Values(p.axis1Samples.join(', '));
    setAxis2Name(p.axis2Name);
    setAxis2Values(p.axis2Samples.join(', '));
    if (!category || category === 'General') {
      setCategory(p.sampleCategory);
    }
  };

  const openCreateModal = () => {
    const preset = getNichePreset(taxConfig.niche_preset);
    setEditingProduct(null);
    setSelectedPreset(preset.id);
    setProductKind(preset.defaultKind);
    setName('');
    setSkuBase('');
    setCategory(preset.sampleCategory);
    setDescription('');
    setUnitPrice('');
    setUnitCost('');
    setPackagingCost('0');
    setTrackInventory(preset.defaultTrackInventory);
    setSimpleStock('10');
    setLowThreshold('5');
    setUseVariants(preset.id !== 'services');
    setAxis1Name(preset.axis1Name);
    setAxis1Values(preset.axis1Samples.slice(0, 2).join(', '));
    setAxis2Name(preset.axis2Name);
    setAxis2Values(preset.axis2Samples.slice(0, 3).join(', '));
    setDraftVariants([]);
    setProductModalOpen(true);
  };

  const openEditProductModal = (prod: ProfitabilityProduct) => {
    setEditingProduct(prod);
    setProductKind(prod.product_kind);
    setName(prod.name);
    setSkuBase(prod.sku ?? '');
    setCategory(prod.category);
    setDescription(prod.description);
    setUnitPrice((prod.unit_price_cents / 100).toFixed(2));
    setUnitCost((prod.unit_cost_cents / 100).toFixed(2));
    setPackagingCost((prod.packaging_cost_cents / 100).toFixed(2));
    setTrackInventory(prod.track_inventory);
    setSimpleStock(String(prod.stock_qty));
    setLowThreshold(String(prod.low_stock_threshold));
    setUseVariants(prod.has_variants);
    setDraftVariants([]);
    setProductModalOpen(true);
  };

  const generateMatrix = () => {
    const vals1 = axis1Values
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const vals2 = axis2Values
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (vals1.length === 0) {
      toast({
        title: 'Ingresa al menos un valor en el Atributo 1',
        variant: 'error',
      });
      return;
    }

    const prefix =
      buildSkuSlug(skuBase || name || 'PRD', 5) || 'SKU';
    const baseCostStr = unitCost || '0';
    const rows: DraftVariant[] = [];

    if (vals2.length > 0) {
      for (const v1 of vals1) {
        for (const v2 of vals2) {
          const sku = `${prefix}-${buildSkuSlug(v1, 3)}-${buildSkuSlug(v2, 3)}`;
          rows.push({
            sku,
            variant_label: `${v1} · ${v2}`,
            attributes: {
              [axis1Name.trim() || 'Atributo 1']: v1,
              [axis2Name.trim() || 'Atributo 2']: v2,
            },
            unit_cost: baseCostStr,
            stock_qty: trackInventory ? '10' : '0',
          });
        }
      }
    } else {
      for (const v1 of vals1) {
        const sku = `${prefix}-${buildSkuSlug(v1, 4)}`;
        rows.push({
          sku,
          variant_label: v1,
          attributes: {
            [axis1Name.trim() || 'Atributo 1']: v1,
          },
          unit_cost: baseCostStr,
          stock_qty: trackInventory ? '10' : '0',
        });
      }
    }

    setDraftVariants(rows);
  };

  const saveProductMutation = useMutation({
    mutationFn: async () => {
      const priceCents = Math.round((Number(unitPrice) || 0) * 100);
      const costCents = Math.round((Number(unitCost) || 0) * 100);
      const packCents = Math.round((Number(packagingCost) || 0) * 100);

      if (editingProduct) {
        await apiClient.patchProfitabilityProduct(editingProduct.id, {
          sku: skuBase.trim() || null,
          name: name.trim(),
          description: description.trim(),
          category: category.trim() || 'General',
          product_kind: productKind,
          unit_price_cents: priceCents,
          unit_cost_cents: costCents,
          packaging_cost_cents: packCents,
          track_inventory: productKind === 'service' ? false : trackInventory,
          stock_qty: !editingProduct.has_variants
            ? Number(simpleStock) || 0
            : undefined,
          low_stock_threshold: Number(lowThreshold) || 5,
        });
        return;
      }

      const axes = useVariants
        ? [axis1Name.trim(), axis2Name.trim()].filter(Boolean)
        : [];
      await apiClient.createProfitabilityProduct({
        sku: skuBase.trim() || null,
        name: name.trim(),
        description: description.trim(),
        category: category.trim() || 'General',
        product_kind: productKind,
        unit_price_cents: priceCents,
        unit_cost_cents: costCents,
        packaging_cost_cents: packCents,
        has_variants: useVariants && draftVariants.length > 0,
        track_inventory: productKind === 'service' ? false : trackInventory,
        stock_qty: Number(simpleStock) || 0,
        low_stock_threshold: Number(lowThreshold) || 5,
        variant_axes: axes,
        variants:
          useVariants && draftVariants.length > 0
            ? draftVariants.map((dv) => ({
                sku: dv.sku.trim().toUpperCase(),
                variant_label: dv.variant_label.trim(),
                attributes: dv.attributes,
                unit_price_cents: priceCents,
                unit_cost_cents: Math.round((Number(dv.unit_cost) || 0) * 100),
                stock_qty: trackInventory ? Number(dv.stock_qty) || 0 : 0,
                low_stock_threshold: Number(lowThreshold) || 5,
              }))
            : [],
        currency,
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profitability-products'] });
      qc.invalidateQueries({ queryKey: ['profitability-offers'] });
      qc.invalidateQueries({ queryKey: ['catalog-products'] });
      toast({
        title: editingProduct
          ? 'Producto actualizado'
          : 'Producto y variantes guardados',
        variant: 'success',
      });
      setProductModalOpen(false);
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo guardar el producto',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const deleteProductMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteProfitabilityProduct(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profitability-products'] });
      qc.invalidateQueries({ queryKey: ['profitability-offers'] });
      toast({ title: 'Producto eliminado', variant: 'info' });
    },
  });

  const addVariantMutation = useMutation({
    mutationFn: () =>
      apiClient.addProductVariants(addVarProduct!.id, [
        {
          sku: newVarSku.trim().toUpperCase(),
          variant_label: newVarLabel.trim(),
          unit_cost_cents: Math.round((Number(newVarCost) || 0) * 100),
          stock_qty: addVarProduct!.track_inventory
            ? Number(newVarStock) || 0
            : 0,
          low_stock_threshold: addVarProduct!.low_stock_threshold,
        },
      ]),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profitability-products'] });
      qc.invalidateQueries({ queryKey: ['profitability-offers'] });
      toast({ title: 'Variante agregada', variant: 'success' });
      setAddVarProduct(null);
      setNewVarSku('');
      setNewVarLabel('');
    },
    onError: (err: Error) => {
      toast({
        title: 'Error agregando variante',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const saveVariantMutation = useMutation({
    mutationFn: () =>
      apiClient.patchProductVariant(editingVariant!.variant.id, {
        sku: editVarSku.trim().toUpperCase(),
        variant_label: editVarLabel.trim(),
        unit_cost_cents: Math.round((Number(editVarCost) || 0) * 100),
        unit_price_cents: editVarPrice.trim()
          ? Math.round((Number(editVarPrice) || 0) * 100)
          : null,
        stock_qty: Number(editVarStock) || 0,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profitability-products'] });
      qc.invalidateQueries({ queryKey: ['profitability-offers'] });
      toast({ title: 'Variante actualizada', variant: 'success' });
      setEditingVariant(null);
    },
    onError: (err: Error) => {
      toast({
        title: 'Error actualizando variante',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const quickAdjustStockMutation = useMutation({
    mutationFn: ({ variantId, nextStock }: { variantId: string; nextStock: number }) =>
      apiClient.patchProductVariant(variantId, { stock_qty: nextStock }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profitability-products'] });
    },
  });

  const deleteVariantMutation = useMutation({
    mutationFn: (variantId: string) => apiClient.deleteProductVariant(variantId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profitability-products'] });
      qc.invalidateQueries({ queryKey: ['profitability-offers'] });
      toast({ title: 'Variante eliminada', variant: 'info' });
    },
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Productos, Costos y Variantes por SKU
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Define tus productos con costo real (COGS) y stock exacto por variante (ej.{' '}
            <code className="text-indigo-300">Track Pant · Negro · M</code>,{' '}
            <code className="text-indigo-300">Sérum · 50ml</code> o servicios sin stock).
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <button
            type="button"
            onClick={() => {
              setKardexVariant(null);
              setKardexInitialTab(
                stats.lowStockVariants > 0 ? 'replenishment' : 'kardex'
              );
              setKardexModalOpen(true);
            }}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-indigo-500/40 text-xs font-semibold text-slate-200 transition-colors"
          >
            <History className="h-3.5 w-3.5 text-sky-400" />
            Kárdex y Reposición
          </button>

          {canManage && (
            <>
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 border border-emerald-500/35 hover:border-emerald-400 text-xs font-semibold text-emerald-300 transition-colors"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Importar Excel / CSV
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition-colors"
              >
                <Plus className="h-4 w-4" />
                Nuevo producto
              </button>
            </>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-4">
          <KpiGridSkeleton count={4} />
          <PanelSkeleton rows={5} />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiCard
              label="Productos base"
              value={String(stats.totalProducts)}
              sublabel={`${categories.length} categoría(s)`}
              icon={<Package className="h-4 w-4" />}
            />
            <KpiCard
              label="Variantes (SKUs)"
              value={String(stats.totalVariants)}
              sublabel="Control individual de costo"
              icon={<Layers className="h-4 w-4" />}
              accent="indigo"
            />
            <KpiCard
              label="Unidades en stock"
              value={stats.totalStock.toLocaleString('es-PE')}
              sublabel="Se descuenta al pasar a Ganado"
              icon={<Boxes className="h-4 w-4" />}
              accent="emerald"
            />
            <KpiCard
              label="Stock bajo / agotado"
              value={String(stats.lowStockVariants)}
              valueClassName={
                stats.lowStockVariants > 0 ? 'text-amber-300' : 'text-emerald-400'
              }
              sublabel={
                stats.lowStockVariants > 0
                  ? 'Variantes por reponer'
                  : 'Inventario saludable'
              }
              accent={stats.lowStockVariants > 0 ? 'amber' : 'emerald'}
              icon={<AlertTriangle className="h-4 w-4" />}
            />
          </div>

          {/* Buscador + Categorías */}
          <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Buscar producto, SKU o variante (ej. Negro, M, TP-NEG-M)..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100"
              />
            </div>

            {categories.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setCatFilter('ALL')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                    catFilter === 'ALL'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-100'
                  }`}
                >
                  Todas
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCatFilter(cat)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                      catFilter === cat
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
          </div>

          {products.length === 0 ? (
            <EmptyState
              icon={<Package className="h-6 w-6" />}
              title="Aún no tienes productos con costos registrados"
              description="Crea tu primer producto (con variantes Color × Talla, Presentación, Sabor o Servicio) para armar ofertas y medir tu rentabilidad real."
              action={
                canManage && (
                  <button
                    type="button"
                    onClick={openCreateModal}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                  >
                    <Plus className="h-4 w-4" />
                    Crear primer producto
                  </button>
                )
              }
            />
          ) : (
            <div className="space-y-3">
              {products.map((p) => {
                const isOpen = expandedId === p.id || products.length <= 3;
                const costRangeText =
                  p.min_cost_cents === p.max_cost_cents
                    ? formatMoneyFromCents(p.min_cost_cents, p.currency)
                    : `${formatMoneyFromCents(p.min_cost_cents, p.currency)} – ${formatMoneyFromCents(p.max_cost_cents, p.currency)}`;

                return (
                  <section
                    key={p.id}
                    className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 overflow-hidden"
                  >
                    <div
                      onClick={() =>
                        setExpandedId(expandedId === p.id ? null : p.id)
                      }
                      className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 cursor-pointer hover:bg-slate-800/30 transition-colors"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="mt-0.5 text-slate-400">
                          {isOpen ? (
                            <ChevronDown className="h-4 w-4 text-indigo-400" />
                          ) : (
                            <ChevronRight className="h-4 w-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-sm font-semibold text-slate-100 truncate">
                              {p.name}
                            </h3>
                            <StatusBadge label={p.category} variant="slate" />
                            <StatusBadge
                              label={
                                p.product_kind === 'service'
                                  ? 'Servicio'
                                  : `${p.variants_count} variante(s)`
                              }
                              variant={
                                p.product_kind === 'service' ? 'sky' : 'indigo'
                              }
                            />
                            {p.low_stock_variants_count > 0 && (
                              <StatusBadge
                                label={`${p.low_stock_variants_count} stock bajo`}
                                variant="amber"
                              />
                            )}
                          </div>
                          <p className="text-[11px] text-slate-400 mt-1 flex items-center gap-3 flex-wrap tabular-nums">
                            <span>
                              Precio lista:{' '}
                              <strong className="text-slate-200">
                                {formatMoneyFromCents(
                                  p.unit_price_cents,
                                  p.currency
                                )}
                              </strong>
                            </span>
                            <span>
                              Costo (COGS):{' '}
                              <strong className="text-amber-300">
                                {costRangeText}
                              </strong>
                            </span>
                            {p.packaging_cost_cents > 0 && (
                              <span>
                                Empaque:{' '}
                                {formatMoneyFromCents(
                                  p.packaging_cost_cents,
                                  p.currency
                                )}
                              </span>
                            )}
                            <span>
                              CPA Máx. unitario:{' '}
                              <strong className="text-emerald-400">
                                {formatMoneyFromCents(
                                  p.unit_max_cpa_cents,
                                  p.currency
                                )}
                              </strong>
                            </span>
                          </p>
                        </div>
                      </div>

                      <div
                        className="flex items-center gap-2 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {p.track_inventory && (
                          <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-xs font-semibold tabular-nums text-slate-200">
                            Stock: {p.stock_qty}
                          </span>
                        )}
                        {canManage && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setAddVarProduct(p);
                                setNewVarSku(
                                  `${buildSkuSlug(p.sku || p.name, 5)}-`
                                );
                                setNewVarLabel('');
                                setNewVarCost(
                                  (p.unit_cost_cents / 100).toFixed(2)
                                );
                                setNewVarStock('10');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-[11px] font-medium text-indigo-300"
                            >
                              <Plus className="h-3 w-3" />
                              Variante
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditProductModal(p)}
                              aria-label={`Editar ${p.name}`}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (
                                  window.confirm(
                                    `¿Eliminar "${p.name}" y sus variantes? Las ventas ya cerradas conservan su snapshot histórico.`
                                  )
                                ) {
                                  deleteProductMutation.mutate(p.id);
                                }
                              }}
                              aria-label={`Eliminar ${p.name}`}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {isOpen && p.variants.length > 0 && (
                      <div className="border-t border-slate-800/80 bg-slate-950/55 overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="text-[10px] uppercase text-slate-500 border-b border-slate-800/80">
                            <tr>
                              <th className="px-4 py-2.5">SKU Variante</th>
                              <th className="px-3 py-2.5">Variante</th>
                              <th className="px-3 py-2.5 text-right">
                                Costo (COGS)
                              </th>
                              <th className="px-3 py-2.5 text-right">
                                Precio Lista
                              </th>
                              {p.track_inventory && (
                                <th className="px-3 py-2.5 text-center">
                                  Stock
                                </th>
                              )}
                              {canManage && (
                                <th className="px-4 py-2.5 text-right">
                                  Acciones
                                </th>
                              )}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/60">
                            {p.variants.map((v) => {
                              const isLow =
                                p.track_inventory &&
                                v.stock_qty <= v.low_stock_threshold;
                              return (
                                <tr
                                  key={v.id}
                                  className="hover:bg-slate-900/60"
                                >
                                  <td className="px-4 py-2.5 font-mono text-[11px] text-indigo-300">
                                    {v.sku}
                                  </td>
                                  <td className="px-3 py-2.5 font-medium text-slate-200">
                                    {p.name} · {v.variant_label}
                                  </td>
                                  <td className="px-3 py-2.5 text-right tabular-nums text-amber-300 font-medium">
                                    {formatMoneyFromCents(
                                      v.unit_cost_cents,
                                      p.currency
                                    )}
                                  </td>
                                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-300">
                                    {formatMoneyFromCents(
                                      v.unit_price_cents ?? p.unit_price_cents,
                                      p.currency
                                    )}
                                  </td>
                                  {p.track_inventory && (
                                    <td className="px-3 py-2.5 text-center">
                                      <div className="inline-flex items-center gap-1.5">
                                        {canManage && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              quickAdjustStockMutation.mutate({
                                                variantId: v.id,
                                                nextStock: v.stock_qty - 1,
                                              })
                                            }
                                            className="h-6 w-6 rounded bg-slate-900 border border-slate-800 text-slate-300 hover:border-slate-600 text-xs"
                                          >
                                            −
                                          </button>
                                        )}
                                        <span
                                          className={`min-w-[2.25rem] text-center font-bold tabular-nums ${
                                            v.stock_qty <= 0
                                              ? 'text-rose-400'
                                              : isLow
                                                ? 'text-amber-300'
                                                : 'text-emerald-400'
                                          }`}
                                        >
                                          {v.stock_qty}
                                        </span>
                                        {canManage && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              quickAdjustStockMutation.mutate({
                                                variantId: v.id,
                                                nextStock: v.stock_qty + 1,
                                              })
                                            }
                                            className="h-6 w-6 rounded bg-slate-900 border border-slate-800 text-slate-300 hover:border-slate-600 text-xs"
                                          >
                                            +
                                          </button>
                                        )}
                                      </div>
                                    </td>
                                  )}
                                  {canManage && (
                                    <td className="px-4 py-2.5 text-right">
                                      <div className="inline-flex items-center gap-1">
                                        {p.track_inventory && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setKardexVariant({
                                                id: v.id,
                                                sku: v.sku,
                                                product_name: p.name,
                                                variant_label: v.variant_label,
                                                stock_qty: v.stock_qty,
                                                unit_cost_cents:
                                                  v.unit_cost_cents,
                                              });
                                              setKardexInitialTab('kardex');
                                              setKardexModalOpen(true);
                                            }}
                                            className="p-1 rounded text-sky-400 hover:text-sky-300 hover:bg-sky-500/10"
                                            title="Ver Kárdex / Reponer stock"
                                          >
                                            <History className="h-3.5 w-3.5" />
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingVariant({
                                              product: p,
                                              variant: v,
                                            });
                                            setEditVarSku(v.sku);
                                            setEditVarLabel(v.variant_label);
                                            setEditVarCost(
                                              (v.unit_cost_cents / 100).toFixed(2)
                                            );
                                            setEditVarPrice(
                                              v.unit_price_cents != null
                                                ? (
                                                    v.unit_price_cents / 100
                                                  ).toFixed(2)
                                                : ''
                                            );
                                            setEditVarStock(String(v.stock_qty));
                                          }}
                                          className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800"
                                          title="Editar variante"
                                        >
                                          <Pencil className="h-3.5 w-3.5" />
                                        </button>
                                        {p.variants.length > 1 && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              deleteVariantMutation.mutate(v.id)
                                            }
                                            className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                                            title="Eliminar variante"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                          </button>
                                        )}
                                      </div>
                                    </td>
                                  )}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Modal Crear / Editar Producto con Generador de Variantes Multi-Nicho */}
      <Modal
        open={productModalOpen}
        onClose={() => setProductModalOpen(false)}
        size="lg"
        title={
          editingProduct
            ? `Editar producto · ${editingProduct.name}`
            : 'Nuevo producto con costo y variantes por SKU'
        }
        subtitle="Funciona para moda (Color × Talla), belleza (Presentación), alimentos (Sabor × Peso) o servicios sin stock."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveProductMutation.mutate();
          }}
          className="space-y-4"
        >
          {!editingProduct && (
            <div>
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                Preset rápido de nicho
              </span>
              <div className="flex flex-wrap gap-1.5">
                {NICHE_PRESETS.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => applyPresetToForm(n.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                      selectedPreset === n.id
                        ? 'bg-indigo-500/20 border-indigo-500/50 text-indigo-200'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {n.shortLabel}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-300 mb-1">
                Nombre del producto o servicio *
              </label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={getNichePreset(selectedPreset).sampleProductName}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Prefijo SKU base
              </label>
              <input
                value={skuBase}
                onChange={(e) => setSkuBase(e.target.value)}
                placeholder="TP-OVS"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono uppercase"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Categoría
              </label>
              <input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Pantalones"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Tipo
              </label>
              <select
                value={productKind}
                onChange={(e) => {
                  const k = e.target.value as 'physical' | 'service';
                  setProductKind(k);
                  if (k === 'service') setTrackInventory(false);
                  else setTrackInventory(true);
                }}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                <option value="physical">Producto físico</option>
                <option value="service">Servicio / Digital</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Precio lista ({currency})
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                required
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                placeholder="45.00"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Costo unit. COGS ({currency}) *
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                required
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
                placeholder="22.00"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 items-end">
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Empaque / bolsa ({currency})
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={packagingCost}
                onChange={(e) => setPackagingCost(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>

            {productKind === 'physical' && (
              <>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    Alerta stock bajo (≤)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={lowThreshold}
                    onChange={(e) => setLowThreshold(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
                  />
                </div>
                <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer text-xs text-slate-200">
                  <input
                    type="checkbox"
                    checked={trackInventory}
                    onChange={(e) => setTrackInventory(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 text-indigo-500"
                  />
                  Controlar inventario
                </label>
              </>
            )}
          </div>

          {/* Bloque de variantes solo al crear nuevo producto */}
          {!editingProduct && (
            <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-100">
                  <input
                    type="checkbox"
                    checked={useVariants}
                    onChange={(e) => setUseVariants(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 text-indigo-500"
                  />
                  Este producto tiene variantes con SKU propio (ej. Color × Talla, Sabor × Peso)
                </label>
                {!useVariants && trackInventory && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-400">Stock inicial:</span>
                    <input
                      type="number"
                      value={simpleStock}
                      onChange={(e) => setSimpleStock(e.target.value)}
                      className="w-20 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums"
                    />
                  </div>
                )}
              </div>

              {useVariants && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <input
                        value={axis1Name}
                        onChange={(e) => setAxis1Name(e.target.value)}
                        placeholder="Atributo 1 (ej. Color)"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px] font-semibold text-indigo-300"
                      />
                      <input
                        value={axis1Values}
                        onChange={(e) => setAxis1Values(e.target.value)}
                        placeholder="Valores separados por coma: Negro, Gris, Beige"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <input
                        value={axis2Name}
                        onChange={(e) => setAxis2Name(e.target.value)}
                        placeholder="Atributo 2 opcional (ej. Talla)"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px] font-semibold text-indigo-300"
                      />
                      <input
                        value={axis2Values}
                        onChange={(e) => setAxis2Values(e.target.value)}
                        placeholder="S, M, L, XL (déjalo vacío si solo hay 1 atributo)"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={generateMatrix}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/40 text-xs font-semibold text-indigo-200 transition-colors"
                  >
                    <Grid2x2Plus className="h-3.5 w-3.5" />
                    Generar matriz de variantes SKU
                  </button>

                  {draftVariants.length > 0 && (
                    <div className="max-h-56 overflow-x-auto overflow-y-auto rounded-xl border border-slate-800 bg-slate-900/70">
                      <table className="w-full text-left text-[11px]">
                        <thead className="bg-slate-950/90 text-slate-400 sticky top-0">
                          <tr>
                            <th className="px-2.5 py-2">SKU</th>
                            <th className="px-2.5 py-2">Variante</th>
                            <th className="px-2.5 py-2 w-24">Costo</th>
                            {trackInventory && (
                              <th className="px-2.5 py-2 w-20">Stock</th>
                            )}
                            <th className="px-2 py-2 w-8"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {draftVariants.map((dv, idx) => (
                            <tr key={`${dv.sku}-${idx}`}>
                              <td className="px-2.5 py-1.5">
                                <input
                                  value={dv.sku}
                                  onChange={(e) =>
                                    setDraftVariants((prev) =>
                                      prev.map((row, i) =>
                                        i === idx
                                          ? { ...row, sku: e.target.value }
                                          : row
                                      )
                                    )
                                  }
                                  className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-800 font-mono text-indigo-300"
                                />
                              </td>
                              <td className="px-2.5 py-1.5 text-slate-200">
                                {dv.variant_label}
                              </td>
                              <td className="px-2.5 py-1.5">
                                <input
                                  type="number"
                                  step="0.01"
                                  min={0}
                                  value={dv.unit_cost}
                                  onChange={(e) =>
                                    setDraftVariants((prev) =>
                                      prev.map((row, i) =>
                                        i === idx
                                          ? { ...row, unit_cost: e.target.value }
                                          : row
                                      )
                                    )
                                  }
                                  className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-800 tabular-nums text-slate-100"
                                />
                              </td>
                              {trackInventory && (
                                <td className="px-2.5 py-1.5">
                                  <input
                                    type="number"
                                    value={dv.stock_qty}
                                    onChange={(e) =>
                                      setDraftVariants((prev) =>
                                        prev.map((row, i) =>
                                          i === idx
                                            ? {
                                                ...row,
                                                stock_qty: e.target.value,
                                              }
                                            : row
                                        )
                                      )
                                    }
                                    className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-800 tabular-nums text-slate-100"
                                  />
                                </td>
                              )}
                              <td className="px-2 py-1.5 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDraftVariants((prev) =>
                                      prev.filter((_, i) => i !== idx)
                                    )
                                  }
                                  className="text-slate-500 hover:text-rose-400"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {draftVariants.length === 0 && (
                    <p className="text-[11px] text-amber-300/90 flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 shrink-0" />
                      Presiona «Generar matriz de variantes SKU» para crear tus combinaciones antes de guardar (o desmarca variantes para crear un producto simple).
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setProductModalOpen(false)}
              className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saveProductMutation.isPending}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              {saveProductMutation.isPending ? 'Guardando...' : 'Guardar producto'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal agregar variante individual a producto existente */}
      <Modal
        open={Boolean(addVarProduct)}
        onClose={() => setAddVarProduct(null)}
        title={`Agregar variante · ${addVarProduct?.name ?? ''}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            addVariantMutation.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                SKU único *
              </label>
              <input
                required
                value={newVarSku}
                onChange={(e) => setNewVarSku(e.target.value)}
                placeholder="TP-NEG-XL"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono uppercase text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Etiqueta de variante *
              </label>
              <input
                required
                value={newVarLabel}
                onChange={(e) => setNewVarLabel(e.target.value)}
                placeholder="Negro · XL"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Costo unit. COGS ({currency})
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={newVarCost}
                onChange={(e) => setNewVarCost(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
            {addVarProduct?.track_inventory && (
              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Stock inicial
                </label>
                <input
                  type="number"
                  value={newVarStock}
                  onChange={(e) => setNewVarStock(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
                />
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setAddVarProduct(null)}
              className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={addVariantMutation.isPending}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              {addVariantMutation.isPending ? 'Agregando...' : 'Agregar variante'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal editar variante individual */}
      <Modal
        open={Boolean(editingVariant)}
        onClose={() => setEditingVariant(null)}
        title={`Editar variante · ${editingVariant?.product.name ?? ''}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveVariantMutation.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">SKU *</label>
              <input
                required
                value={editVarSku}
                onChange={(e) => setEditVarSku(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono uppercase text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Variante *
              </label>
              <input
                required
                value={editVarLabel}
                onChange={(e) => setEditVarLabel(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Costo COGS
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={editVarCost}
                onChange={(e) => setEditVarCost(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Precio lista
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={editVarPrice}
                onChange={(e) => setEditVarPrice(e.target.value)}
                placeholder="Hereda padre"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Stock</label>
              <input
                type="number"
                value={editVarStock}
                onChange={(e) => setEditVarStock(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setEditingVariant(null)}
              className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saveVariantMutation.isPending}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              Guardar cambios
            </button>
          </div>
        </form>
      </Modal>

      <BulkImportProductsModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        currency={currency}
      />

      <StockKardexModal
        open={kardexModalOpen}
        onClose={() => setKardexModalOpen(false)}
        currency={currency}
        initialVariant={kardexVariant}
        initialTab={kardexInitialTab}
      />
    </div>
  );
};
