import React, { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { formatMoneyFromCents } from '../../lib/formatters';
import {
  downloadProductsTemplateXlsx,
  parseDelimitedText,
  ParsedSpreadsheet,
  parseIntegerValue,
  parseMoneyToCents,
  parseSpreadsheetFile,
} from '../../lib/spreadsheetParser';
import {
  BulkImportProductRow,
  BulkImportProductsResponse,
} from '../../types/api';

type FieldKey =
  | 'product_name'
  | 'category'
  | 'sku'
  | 'variant_label'
  | 'axis1'
  | 'axis2'
  | 'unit_price'
  | 'unit_cost'
  | 'packaging_cost'
  | 'stock_qty'
  | 'low_stock_threshold';

type ColumnMapping = Record<FieldKey, number>;

const UNMAPPED = -1;

const FIELD_DEFS: Array<{
  key: FieldKey;
  label: string;
  required?: boolean;
  hint: string;
  matchers: string[];
}> = [
  {
    key: 'product_name',
    label: 'Nombre del Producto',
    required: true,
    hint: 'Filas con el mismo nombre se agrupan como variantes de un solo producto',
    matchers: ['producto', 'product', 'nombre', 'articulo', 'item', 'modelo', 'prenda', 'title'],
  },
  {
    key: 'unit_price',
    label: 'Precio de Venta (PVP)',
    required: true,
    hint: 'Precio al público en tu moneda (ej. 49.00)',
    matchers: ['precio', 'price', 'pvp', 'venta', 'valor'],
  },
  {
    key: 'sku',
    label: 'SKU de Variante',
    hint: 'Si se deja sin mapear, se genera automáticamente',
    matchers: ['sku', 'codigo', 'code', 'cod', 'referencia', 'ref'],
  },
  {
    key: 'unit_cost',
    label: 'Costo Unitario (COGS)',
    hint: 'Costo real de compra o confección por unidad',
    matchers: ['costo', 'cost', 'cogs', 'compra', 'fabrica'],
  },
  {
    key: 'stock_qty',
    label: 'Stock Actual',
    hint: 'Unidades disponibles de esa variante',
    matchers: ['stock', 'inventario', 'cantidad', 'qty', 'existencia', 'unidades'],
  },
  {
    key: 'category',
    label: 'Categoría',
    hint: 'Ej. Pantalones, Polos, Skincare, Bebidas',
    matchers: ['categoria', 'category', 'linea', 'rubro', 'familia', 'tipo'],
  },
  {
    key: 'axis1',
    label: 'Atributo 1 (ej. Color / Sabor)',
    hint: 'Primer eje de variante',
    matchers: ['color', 'sabor', 'aroma', 'material', 'estilo', 'atributo 1'],
  },
  {
    key: 'axis2',
    label: 'Atributo 2 (ej. Talla / Tamaño)',
    hint: 'Segundo eje de variante',
    matchers: ['talla', 'tamano', 'tamaño', 'size', 'ml', 'peso', 'medida', 'presentacion', 'atributo 2'],
  },
  {
    key: 'variant_label',
    label: 'Etiqueta Variante (si ya está junta)',
    hint: 'Solo si tu Excel tiene "Negro · M" en una sola columna',
    matchers: ['variante', 'variant', 'detalle', 'combinacion'],
  },
  {
    key: 'packaging_cost',
    label: 'Costo Empaque',
    hint: 'Bolsa, caja o etiqueta por unidad',
    matchers: ['empaque', 'packaging', 'bolsa', 'caja'],
  },
  {
    key: 'low_stock_threshold',
    label: 'Stock Mínimo (Alerta)',
    hint: 'Default 5 unidades si no se mapea',
    matchers: ['minimo', 'min', 'umbral', 'alerta', 'threshold'],
  },
];

function normHeader(h: string): string {
  return h
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function autoDetectMapping(headers: string[]): ColumnMapping {
  const norm = headers.map(normHeader);
  const used = new Set<number>();
  const mapping: ColumnMapping = {
    product_name: UNMAPPED,
    category: UNMAPPED,
    sku: UNMAPPED,
    variant_label: UNMAPPED,
    axis1: UNMAPPED,
    axis2: UNMAPPED,
    unit_price: UNMAPPED,
    unit_cost: UNMAPPED,
    packaging_cost: UNMAPPED,
    stock_qty: UNMAPPED,
    low_stock_threshold: UNMAPPED,
  };

  // Primero buscar coincidencias específicas de stock mínimo antes de stock general
  for (const field of [
    FIELD_DEFS.find((f) => f.key === 'low_stock_threshold')!,
    ...FIELD_DEFS.filter((f) => f.key !== 'low_stock_threshold'),
  ]) {
    const idx = norm.findIndex(
      (h, colIdx) =>
        !used.has(colIdx) && field.matchers.some((m) => h.includes(m))
    );
    if (idx !== -1) {
      mapping[field.key] = idx;
      used.add(idx);
    }
  }
  return mapping;
}

interface BulkImportProductsModalProps {
  open: boolean;
  onClose: () => void;
  currency: string;
}

export const BulkImportProductsModal: React.FC<BulkImportProductsModalProps> = ({
  open,
  onClose,
  currency,
}) => {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [step, setStep] = useState<'upload' | 'map' | 'result'>('upload');
  const [sheet, setSheet] = useState<ParsedSpreadsheet | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({
    product_name: UNMAPPED,
    category: UNMAPPED,
    sku: UNMAPPED,
    variant_label: UNMAPPED,
    axis1: UNMAPPED,
    axis2: UNMAPPED,
    unit_price: UNMAPPED,
    unit_cost: UNMAPPED,
    packaging_cost: UNMAPPED,
    stock_qty: UNMAPPED,
    low_stock_threshold: UNMAPPED,
  });
  const [pasteText, setPasteText] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [mode, setMode] = useState<'upsert' | 'create_only'>('upsert');
  const [updateStockMode, setUpdateStockMode] = useState<'set' | 'add'>('set');
  const [result, setResult] = useState<BulkImportProductsResponse | null>(null);

  const resetAll = () => {
    setStep('upload');
    setSheet(null);
    setPasteText('');
    setParseError(null);
    setResult(null);
  };

  const handleClose = () => {
    resetAll();
    onClose();
  };

  const loadParsedSheet = (parsed: ParsedSpreadsheet) => {
    if (parsed.headers.length === 0 || parsed.rows.length === 0) {
      setParseError(
        'El archivo o texto no tiene encabezados y filas de datos válidas.'
      );
      return;
    }
    setParseError(null);
    setSheet(parsed);
    setMapping(autoDetectMapping(parsed.headers));
    setStep('map');
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = await parseSpreadsheetFile(file);
      loadParsedSheet(parsed);
    } catch (err) {
      setParseError(
        err instanceof Error ? err.message : 'No se pudo leer el archivo.'
      );
    }
  };

  const mappedPreview = useMemo(() => {
    if (!sheet) return { validRows: [] as BulkImportProductRow[], invalidCount: 0 };
    const validRows: BulkImportProductRow[] = [];
    let invalidCount = 0;

    const getVal = (row: string[], idx: number) =>
      idx >= 0 && idx < row.length ? row[idx]?.trim() ?? '' : '';

    const axis1Header =
      mapping.axis1 >= 0 ? sheet.headers[mapping.axis1] : undefined;
    const axis2Header =
      mapping.axis2 >= 0 ? sheet.headers[mapping.axis2] : undefined;

    for (let i = 0; i < sheet.rows.length; i++) {
      const r = sheet.rows[i];
      const productName = getVal(r, mapping.product_name);
      const priceCents = parseMoneyToCents(getVal(r, mapping.unit_price));
      if (!productName || priceCents == null) {
        invalidCount++;
        continue;
      }

      const costCents = parseMoneyToCents(getVal(r, mapping.unit_cost)) ?? 0;
      const packCents =
        parseMoneyToCents(getVal(r, mapping.packaging_cost)) ?? 0;
      const stockQty = parseIntegerValue(getVal(r, mapping.stock_qty), 0);
      const lowThreshold = Math.max(
        0,
        parseIntegerValue(getVal(r, mapping.low_stock_threshold), 5)
      );

      validRows.push({
        row_number: i + 2,
        product_name: productName,
        category: getVal(r, mapping.category) || 'General',
        sku: getVal(r, mapping.sku) || null,
        variant_label: getVal(r, mapping.variant_label) || undefined,
        axis1_name: axis1Header,
        axis1_value: getVal(r, mapping.axis1) || undefined,
        axis2_name: axis2Header,
        axis2_value: getVal(r, mapping.axis2) || undefined,
        unit_price_cents: priceCents,
        unit_cost_cents: costCents,
        packaging_cost_cents: packCents,
        stock_qty: stockQty,
        low_stock_threshold: lowThreshold,
      });
    }

    return { validRows, invalidCount };
  }, [sheet, mapping]);

  const importMutation = useMutation({
    mutationFn: () =>
      apiClient.importProfitabilityProducts({
        mode,
        update_stock_mode: updateStockMode,
        rows: mappedPreview.validRows.slice(0, 500),
      }),
    onSuccess: (res) => {
      setResult(res);
      setStep('result');
      qc.invalidateQueries({ queryKey: ['profitability-products'] });
      qc.invalidateQueries({ queryKey: ['profitability-offers'] });
      qc.invalidateQueries({ queryKey: ['stock-kardex'] });
      qc.invalidateQueries({ queryKey: ['stock-replenishment'] });
      qc.invalidateQueries({ queryKey: ['assistant-context'] });
      toast({
        title: 'Catálogo importado correctamente',
        description: `${res.products_created} producto(s) nuevos · ${res.variants_created} variantes nuevas · ${res.variants_updated} actualizadas.`,
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'Error en importación masiva',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const canImport =
    mapping.product_name !== UNMAPPED &&
    mapping.unit_price !== UNMAPPED &&
    mappedPreview.validRows.length > 0;

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Importador Masivo de Productos y Variantes (Excel / CSV)"
      subtitle="Sube tu archivo .xlsx o .csv (o pega directo desde Excel), mapea tus columnas en pantalla y registra el Kárdex automáticamente."
      size="xl"
    >
      {/* Indicador de pasos */}
      <div className="flex items-center gap-2 text-[11px] mb-4 pb-3 border-b border-slate-800 overflow-x-auto no-scrollbar max-w-full">
        {(
          [
            { id: 'upload', label: '1. Subir Excel / CSV' },
            { id: 'map', label: '2. Mapear Columnas y Vista Previa' },
            { id: 'result', label: '3. Resumen de Importación' },
          ] as const
        ).map((s, idx) => (
          <React.Fragment key={s.id}>
            <span
              className={`px-2.5 py-1 rounded-lg font-semibold whitespace-nowrap shrink-0 ${
                step === s.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-900 text-slate-400 border border-slate-800'
              }`}
            >
              {s.label}
            </span>
            {idx < 2 && <ArrowRight className="h-3 w-3 text-slate-600 shrink-0" />}
          </React.Fragment>
        ))}
      </div>

      {/* ==================== PASO 1: SUBIR / PEGAR / PLANTILLA ==================== */}
      {step === 'upload' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-indigo-500/10 border border-indigo-500/30">
            <div className="flex items-start gap-2.5 text-xs">
              <FileSpreadsheet className="h-4 w-4 text-indigo-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-indigo-200">
                  ¿Tu catálogo ya está en Excel con otros nombres de columna?
                </p>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  No necesitas renombrar nada: en el paso 2 podrás mapear cualquiera de tus columnas (hasta 500 variantes por carga).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => downloadProductsTemplateXlsx(currency)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-950 border border-indigo-500/40 hover:border-indigo-400 text-xs font-semibold text-indigo-200 shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Descargar plantilla (.xlsx)
            </button>
          </div>

          <label className="flex flex-col items-center justify-center gap-2 p-8 rounded-2xl border-2 border-dashed border-slate-700 hover:border-indigo-500/70 bg-slate-950/70 cursor-pointer transition-colors">
            <Upload className="h-7 w-7 text-indigo-400" />
            <span className="text-sm font-semibold text-slate-100">
              Haz clic para elegir tu archivo Excel (.xlsx) o CSV (.csv)
            </span>
            <span className="text-xs text-slate-400">
              Soporta Excel nativo (.xlsx), CSV con coma o punto y coma (;) y encabezados en español o inglés.
            </span>
            <input
              type="file"
              accept=".xlsx,.csv,.txt"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>

          {/* Pegar directo desde Excel / Google Sheets */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
              <ClipboardPaste className="h-3.5 w-3.5 text-sky-400" />
              O pega directamente celdas copiadas de Excel / Google Sheets (incluyendo fila de títulos)
            </label>
            <textarea
              rows={4}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={`Producto\tSKU\tColor\tTalla\tPrecio\tCosto\tStock\nTrack Pant\tTP-NEG-M\tNegro\tM\t49\t21\t20`}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-slate-200 placeholder:text-slate-600"
            />
            {pasteText.trim() && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    loadParsedSheet(
                      parseDelimitedText(pasteText, 'Pegado desde Excel')
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                >
                  Continuar al mapeo de columnas
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {parseError && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/35 text-xs text-rose-200 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {parseError}
            </div>
          )}
        </div>
      )}

      {/* ==================== PASO 2: MAPEO DE COLUMNAS + PREVIEW ==================== */}
      {step === 'map' && sheet && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <FileSpreadsheet className="h-4 w-4 text-emerald-400" />
              <strong className="text-slate-100">{sheet.sourceLabel}</strong>
              <StatusBadge
                label={`${sheet.rows.length} fila(s) leídas`}
                variant="indigo"
              />
              <StatusBadge
                label={`${mappedPreview.validRows.length} lista(s) para importar`}
                variant={mappedPreview.validRows.length > 0 ? 'emerald' : 'amber'}
              />
              {mappedPreview.invalidCount > 0 && (
                <StatusBadge
                  label={`${mappedPreview.invalidCount} omitida(s) por falta de nombre/precio`}
                  variant="amber"
                />
              )}
            </div>
            <button
              type="button"
              onClick={resetAll}
              className="text-xs text-slate-400 hover:text-slate-100 underline"
            >
              Cambiar archivo
            </button>
          </div>

          {/* Opciones de actualización para SKUs existentes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-slate-900/75 border border-slate-800 text-xs">
            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                Si un SKU ya existe en tu catálogo:
              </label>
              <select
                value={mode}
                onChange={(e) =>
                  setMode(e.target.value as 'upsert' | 'create_only')
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
              >
                <option value="upsert">
                  Actualizar precios, costos y stock del SKU existente (Recomendado)
                </option>
                <option value="create_only">
                  Omitir SKUs existentes y solo crear los nuevos
                </option>
              </select>
            </div>
            {mode === 'upsert' && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  ¿Cómo aplicar el stock de SKUs existentes?
                </label>
                <select
                  value={updateStockMode}
                  onChange={(e) =>
                    setUpdateStockMode(e.target.value as 'set' | 'add')
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
                >
                  <option value="set">
                    Reemplazar stock con la cantidad del Excel (Inventario físico)
                  </option>
                  <option value="add">
                    Sumar la cantidad al stock actual (Reposición de mercadería)
                  </option>
                </select>
              </div>
            )}
          </div>

          {/* Matriz de mapeo */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {FIELD_DEFS.map((field) => (
              <div
                key={field.key}
                className={`p-2.5 rounded-xl border text-xs ${
                  field.required && mapping[field.key] === UNMAPPED
                    ? 'bg-rose-500/10 border-rose-500/40'
                    : 'bg-slate-950/80 border-slate-800'
                }`}
              >
                <label className="block font-semibold text-slate-200 mb-1">
                  {field.label}
                  {field.required && <span className="text-rose-400 ml-1">*</span>}
                </label>
                <select
                  value={mapping[field.key]}
                  onChange={(e) =>
                    setMapping((prev) => ({
                      ...prev,
                      [field.key]: Number(e.target.value),
                    }))
                  }
                  className="w-full px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100"
                >
                  <option value={UNMAPPED}>— No mapear —</option>
                  {sheet.headers.map((h, idx) => (
                    <option key={idx} value={idx}>
                      {h}
                      {sheet.rows[0]?.[idx] ? ` (ej. "${sheet.rows[0][idx].slice(0, 20)}")` : ''}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-slate-500 mt-1">{field.hint}</p>
              </div>
            ))}
          </div>

          {/* Vista previa de las primeras 5 filas mapeadas */}
          {mappedPreview.validRows.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-800 text-[11px] font-semibold text-slate-300">
                Vista previa de las primeras{' '}
                {Math.min(5, mappedPreview.validRows.length)} filas tal como se importarán
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-900 text-slate-400">
                    <tr>
                      <th className="px-3 py-2">Producto</th>
                      <th className="px-3 py-2">SKU</th>
                      <th className="px-3 py-2">Variante</th>
                      <th className="px-3 py-2 text-right">Precio PVP</th>
                      <th className="px-3 py-2 text-right">Costo</th>
                      <th className="px-3 py-2 text-right">Stock</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {mappedPreview.validRows.slice(0, 5).map((r, i) => (
                      <tr key={i}>
                        <td className="px-3 py-2 font-medium text-slate-100">
                          {r.product_name}{' '}
                          <span className="text-slate-500">({r.category})</span>
                        </td>
                        <td className="px-3 py-2 font-mono text-indigo-300">
                          {r.sku || '(auto)'}
                        </td>
                        <td className="px-3 py-2 text-slate-300">
                          {r.variant_label ||
                            [r.axis1_value, r.axis2_value]
                              .filter(Boolean)
                              .join(' · ') ||
                            'Estándar'}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-100">
                          {formatMoneyFromCents(r.unit_price_cents, currency)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-amber-300">
                          {formatMoneyFromCents(r.unit_cost_cents ?? 0, currency)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-emerald-400 font-semibold">
                          {r.stock_qty ?? 0}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={resetAll}
              className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:bg-slate-800"
            >
              Volver
            </button>
            <button
              type="button"
              disabled={!canImport || importMutation.isPending}
              onClick={() => importMutation.mutate()}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-xs font-semibold text-white"
            >
              {importMutation.isPending
                ? 'Importando catálogo...'
                : `Importar ${Math.min(500, mappedPreview.validRows.length)} fila(s) ahora`}
            </button>
          </div>
        </div>
      )}

      {/* ==================== PASO 3: RESULTADO ==================== */}
      {step === 'result' && result && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/35 flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs">
              <p className="text-sm font-bold text-emerald-300">
                ¡Importación completada y registrada en tu Kárdex!
              </p>
              <p className="text-slate-300">
                Se crearon <strong>{result.products_created}</strong> producto(s) base,{' '}
                <strong>{result.variants_created}</strong> variante(s) nueva(s) y se actualizaron{' '}
                <strong>{result.variants_updated}</strong> variante(s) existente(s).
                {result.skipped_count > 0 && (
                  <> ({result.skipped_count} fila(s) omitida(s)).</>
                )}
              </p>
            </div>
          </div>

          {result.errors.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-1.5 max-h-44 overflow-y-auto">
              <p className="text-xs font-semibold text-amber-200">
                Avisos por fila ({result.errors.length}):
              </p>
              {result.errors.map((err, i) => (
                <p key={i} className="text-[11px] text-slate-300">
                  Fila {err.row_number} ({err.sku}): {err.reason}
                </p>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={resetAll}
              className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:bg-slate-800"
            >
              Importar otro archivo
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
            >
              Ver mi catálogo actualizado
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
};
