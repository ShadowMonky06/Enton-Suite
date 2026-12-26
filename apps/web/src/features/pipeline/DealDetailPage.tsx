import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Building2,
  Calendar,
  CreditCard,
  ExternalLink,
  FileText,
  Handshake,
  Package,
  Paperclip,
  Plus,
  Printer,
  Tag,
  Trash2,
  Upload,
  UserRound,
} from 'lucide-react';
import {
  CompanyBrandEmblem,
  DEFAULT_ENTON_CRM_BRAND,
  tenantToActiveBrand,
} from '../../components/auth/DynamicBrandBackdrop';
import { ContactWhatsAppButton } from '../../components/common/ContactWhatsAppButton';
import { CustomFieldsSection } from '../../components/ui/CustomFieldsSection';
import { Modal } from '../../components/ui/Modal';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient, ApiError } from '../../lib/apiClient';
import {
  formatDateShort,
  formatMoneyFromCents,
  getContactWhatsAppDisplay,
  SOURCE_LABELS,
} from '../../lib/formatters';
import { getTenantEnabledModules } from '../../lib/modules';
import {
  MediaFileSummary,
  PaymentMethod,
  WonSalePayload,
} from '../../types/api';
import { ActivityTimeline } from '../activities/ActivityTimeline';
import { WonOfferSaleModal } from '../profitability/WonOfferSaleModal';

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  YAPE_PLIN: 'Yape / Plin',
  TRANSFER: 'Transferencia',
  CARD: 'Tarjeta',
  CASH: 'Efectivo',
  LINK: 'Link de pago',
  OTHER: 'Otro',
};

export const DealDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { activeTenant, user } = useAuth();
  const { toast } = useToast();
  const catalogEnabled = getTenantEnabledModules(activeTenant).has('catalog');
  const canDeletePayments =
    user?.role === 'AGENCY_ADMIN' || user?.role === 'CLIENT_OWNER';

  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [itemDesc, setItemDesc] = useState('');
  const [itemQty, setItemQty] = useState('1');
  const [itemPrice, setItemPrice] = useState('');
  const [itemDiscount, setItemDiscount] = useState('0');

  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('YAPE_PLIN');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [payVoucher, setPayVoucher] = useState<MediaFileSummary | null>(null);
  const [uploadingVoucher, setUploadingVoucher] = useState(false);
  const [uploadingDealFile, setUploadingDealFile] = useState(false);

  const [quoteModalOpen, setQuoteModalOpen] = useState(false);
  const [pendingWonStageId, setPendingWonStageId] = useState<string | null>(null);
  const [editOfferOpen, setEditOfferOpen] = useState(false);

  const { data: workspaceConfig } = useQuery({
    queryKey: ['workspace-config'],
    queryFn: apiClient.getWorkspaceConfig,
  });

  const { data, isLoading } = useQuery({
    queryKey: ['deal-detail', id],
    queryFn: () => apiClient.getDealDetail(id!),
    enabled: Boolean(id),
  });

  const { data: pipelinesData } = useQuery({
    queryKey: ['pipelines'],
    queryFn: apiClient.getPipelines,
  });

  const { data: productsData } = useQuery({
    queryKey: ['catalog-products-active'],
    queryFn: () => apiClient.getProducts(),
    enabled: catalogEnabled,
  });

  const { data: dealFilesData } = useQuery({
    queryKey: ['deal-files', id],
    queryFn: () =>
      apiClient.listMedia({ entity_type: 'deal', entity_id: id! }),
    enabled: Boolean(id),
  });

  const deleteDealFileMutation = useMutation({
    mutationFn: (mediaId: string) => apiClient.deleteMedia(mediaId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['deal-files', id] });
      toast({ title: 'Archivo eliminado', variant: 'info' });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo eliminar',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const handleUploadVoucher = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !id) return;
    setUploadingVoucher(true);
    try {
      const { file: uploaded } = await apiClient.uploadMedia({
        file,
        category: 'voucher',
        entity_type: 'deal',
        entity_id: id,
      });
      setPayVoucher(uploaded);
      toast({
        title: 'Comprobante cargado',
        description: `${uploaded.filename} listo para asociar al abono.`,
        variant: 'success',
      });
    } catch (err) {
      toast({
        title: 'Error subiendo comprobante',
        description: err instanceof Error ? err.message : 'Intenta nuevamente.',
        variant: 'error',
      });
    } finally {
      setUploadingVoucher(false);
    }
  };

  const handleUploadDealFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !id) return;
    setUploadingDealFile(true);
    try {
      const { file: uploaded } = await apiClient.uploadMedia({
        file,
        category: 'deal_file',
        entity_type: 'deal',
        entity_id: id,
      });
      qc.invalidateQueries({ queryKey: ['deal-files', id] });
      toast({
        title: 'Archivo adjuntado al negocio',
        description: uploaded.filename,
        variant: 'success',
      });
    } catch (err) {
      toast({
        title: 'Error subiendo archivo',
        description: err instanceof Error ? err.message : 'Intenta nuevamente.',
        variant: 'error',
      });
    } finally {
      setUploadingDealFile(false);
    }
  };

  const moveMutation = useMutation({
    mutationFn: ({
      stageId,
      lostReason,
      wonSale,
    }: {
      stageId: string;
      lostReason?: string | null;
      wonSale?: WonSalePayload;
    }) =>
      apiClient.moveDeal(id!, {
        stage_id: stageId,
        position: 0,
        lost_reason: lostReason ?? null,
        won_sale: wonSale,
      }),
    onSuccess: () => {
      setPendingWonStageId(null);
      qc.invalidateQueries({ queryKey: ['deal-detail', id] });
      qc.invalidateQueries({ queryKey: ['deals'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      qc.invalidateQueries({ queryKey: ['profitability-overview'] });
      qc.invalidateQueries({ queryKey: ['profitability-products'] });
    },
    onError: (err, vars) => {
      if (
        err instanceof ApiError &&
        (err.body as { code?: string } | undefined)?.code ===
          'OFFER_REQUIRED_ON_WON'
      ) {
        setPendingWonStageId(vars.stageId);
        return;
      }
      toast({
        title: 'No se pudo cambiar de etapa',
        description: err instanceof Error ? err.message : 'Intenta nuevamente.',
        variant: 'error',
      });
    },
  });

  const saveOfferSaleMutation = useMutation({
    mutationFn: (payload: WonSalePayload) =>
      apiClient.saveDealOfferSales(id!, payload),
    onSuccess: () => {
      setEditOfferOpen(false);
      qc.invalidateQueries({ queryKey: ['deal-detail', id] });
      qc.invalidateQueries({ queryKey: ['deals'] });
      qc.invalidateQueries({ queryKey: ['profitability-overview'] });
      qc.invalidateQueries({ queryKey: ['profitability-products'] });
      toast({
        title: 'Oferta y variantes actualizadas',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo guardar la oferta',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const addItemMutation = useMutation({
    mutationFn: () =>
      apiClient.addDealItem(id!, {
        product_id: selectedProductId || null,
        description: itemDesc,
        quantity: Number(itemQty) || 1,
        unit_price_cents: Math.round((Number(itemPrice) || 0) * 100),
        discount_pct: Number(itemDiscount) || 0,
        sync_deal_amount: true,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['deal-detail', id] });
      qc.invalidateQueries({ queryKey: ['deals'] });
      setItemModalOpen(false);
      setSelectedProductId('');
      setItemDesc('');
      setItemQty('1');
      setItemPrice('');
      setItemDiscount('0');
    },
  });

  const deleteItemMutation = useMutation({
    mutationFn: (itemId: string) => apiClient.deleteDealItem(id!, itemId, true),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['deal-detail', id] });
      qc.invalidateQueries({ queryKey: ['deals'] });
    },
  });

  const addPaymentMutation = useMutation({
    mutationFn: () =>
      apiClient.addDealPayment(id!, {
        amount_cents: Math.round((Number(payAmount) || 0) * 100),
        payment_method: payMethod,
        reference_code: payRef.trim() || null,
        notes: payNotes,
        voucher_media_id: payVoucher?.id ?? null,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['deal-detail', id] });
      qc.invalidateQueries({ queryKey: ['deals'] });
      qc.invalidateQueries({ queryKey: ['deal-files', id] });
      setPaymentModalOpen(false);
      setPayAmount('');
      setPayRef('');
      setPayNotes('');
      setPayVoucher(null);
      toast({ title: 'Abono registrado', variant: 'success' });
    },
  });

  const deletePaymentMutation = useMutation({
    mutationFn: (paymentId: string) =>
      apiClient.deleteDealPayment(id!, paymentId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['deal-detail', id] });
      qc.invalidateQueries({ queryKey: ['deals'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => apiClient.deleteDeal(id!),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['deals'] });
      navigate('/pipeline');
    },
  });

  if (isLoading || !data) {
    return (
      <div className="py-12 text-center text-sm text-slate-400">
        Cargando ficha de negocio...
      </div>
    );
  }

  const { deal, timeline } = data;
  const items = data.items ?? [];
  const payments = data.payments ?? [];
  const offerSales = data.offer_sales ?? [];
  const paidCents = Number(deal.paid_cents ?? 0);
  const balanceCents = Math.max(0, Number(deal.amount_cents) - paidCents);
  const paidPct =
    deal.amount_cents > 0
      ? Math.min(100, Math.round((paidCents / deal.amount_cents) * 100))
      : 0;

  const pipeline = pipelinesData?.pipelines.find(
    (p) => p.id === deal.pipeline_id
  );
  const stages = pipeline?.stages ?? [];
  const brand = activeTenant
    ? tenantToActiveBrand(activeTenant)
    : DEFAULT_ENTON_CRM_BRAND;

  const handleSelectProduct = (prodId: string) => {
    setSelectedProductId(prodId);
    const found = (productsData?.products ?? []).find((p) => p.id === prodId);
    if (found) {
      setItemDesc(found.name);
      setItemPrice((found.unit_price_cents / 100).toFixed(2));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <Link
          to="/pipeline"
          className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-100"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Volver al Pipeline
        </Link>

        <div className="flex items-center gap-2">
          {catalogEnabled && (
            <button
              type="button"
              onClick={() => setQuoteModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
            >
              <FileText className="h-3.5 w-3.5" />
              Cotización PDF
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (window.confirm('¿Archivar este negocio?')) {
                deleteMutation.mutate();
              }
            }}
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-rose-400"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Cabecera + Barra interactiva de etapas */}
      <div className="p-5 rounded-2xl border border-slate-800 bg-slate-900/75 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="h-12 w-12 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-300 shrink-0">
              <Handshake className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-100">{deal.title}</h1>
              <p className="text-xs text-slate-400 mt-1">
                {deal.pipeline_name} · Origen: {SOURCE_LABELS[deal.source]} ·
                Ejecutivo: {deal.owner_name || 'Sin asignar'}
              </p>
            </div>
          </div>

          <div className="sm:text-right">
            <p className="text-2xl font-bold text-emerald-400">
              {formatMoneyFromCents(deal.amount_cents, deal.currency)}
            </p>
            <p className="text-xs text-slate-400 mt-0.5 inline-flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5" />
              Cierre estimado: {formatDateShort(deal.expected_close_date)}
            </p>
          </div>
        </div>

        {/* Selector visual de etapas */}
        {stages.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {stages.map((stg) => {
              const isCurrent = stg.id === deal.stage_id;
              return (
                <button
                  key={stg.id}
                  type="button"
                  disabled={moveMutation.isPending}
                  onClick={() => {
                    if (stg.stage_type === 'lost' && !isCurrent) {
                      const reason = window.prompt(
                        'Motivo de pérdida (ej. Precio / Presupuesto, No respondió, Competencia):',
                        'Precio / Presupuesto'
                      );
                      if (reason === null) return;
                      moveMutation.mutate({
                        stageId: stg.id,
                        lostReason: reason,
                      });
                    } else if (
                      stg.stage_type === 'won' &&
                      !isCurrent &&
                      workspaceConfig?.require_offer_on_won_active &&
                      offerSales.length === 0
                    ) {
                      setPendingWonStageId(stg.id);
                    } else {
                      moveMutation.mutate({ stageId: stg.id });
                    }
                  }}
                  className={`px-3 py-2 rounded-xl border text-left transition-all ${
                    isCurrent
                      ? 'text-white shadow-sm'
                      : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                  style={
                    isCurrent
                      ? {
                          backgroundColor: `${stg.color}30`,
                          borderColor: stg.color,
                        }
                      : undefined
                  }
                >
                  <p className="text-[11px] font-semibold truncate">
                    {stg.name}
                  </p>
                  <p className="text-[10px] opacity-75">
                    {stg.probability_pct}% prob.
                  </p>
                </button>
              );
            })}
          </div>
        )}

        {deal.status === 'lost' && deal.lost_reason && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
            <strong>Motivo de pérdida:</strong> {deal.lost_reason}
          </div>
        )}

        {(offerSales.length > 0 ||
          (workspaceConfig?.active_offers_count ?? 0) > 0) && (
          <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                <Tag className="h-3.5 w-3.5" />
                Oferta y Variantes Vendidas ({offerSales.length})
              </span>
              <button
                type="button"
                onClick={() => setEditOfferOpen(true)}
                className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-emerald-500/40 text-[11px] font-medium text-slate-200"
              >
                {offerSales.length > 0 ? 'Cambiar oferta / variantes' : 'Registrar oferta'}
              </button>
            </div>
            {offerSales.length === 0 ? (
              <p className="text-[11px] text-slate-400">
                Aún sin oferta seleccionada. Al mover el negocio a Ganado se solicitará elegir la oferta y variantes.
              </p>
            ) : (
              <div className="space-y-2">
                {offerSales.map((os) => (
                  <div
                    key={os.id}
                    className="p-2.5 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-semibold text-slate-100">
                        {os.quantity_packs}× {os.offer_name_snapshot}
                      </span>
                      <span className="tabular-nums text-[11px] text-emerald-400 font-semibold">
                        PVP {formatMoneyFromCents(os.gross_revenue_cents, deal.currency)}
                        {canDeletePayments && (
                          <>
                            {' '}· COGS {formatMoneyFromCents(os.cogs_gross_cents, deal.currency)} · Margen{' '}
                            {formatMoneyFromCents(os.contribution_margin_cents, deal.currency)}
                          </>
                        )}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {os.variants.map((v) => (
                        <span
                          key={v.id}
                          className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-[10px] text-slate-300"
                        >
                          {v.quantity}× {v.product_name_snapshot} ·{' '}
                          <strong className="text-indigo-300">
                            {v.variant_label_snapshot}
                          </strong>{' '}
                          <span className="font-mono text-slate-500">
                            ({v.sku_snapshot})
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="space-y-4">
          {/* Cliente asociado */}
          <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Cliente Asociado
            </h2>

            {deal.primary_contact_id && deal.primary_contact_name?.trim() ? (
              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2.5">
                <Link
                  to={`/contacts/${deal.primary_contact_id}`}
                  className="flex items-center gap-3 hover:opacity-90"
                >
                  <UserRound className="h-5 w-5 text-sky-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-100 truncate">
                      {deal.primary_contact_name}
                    </p>
                    <p className="text-[11px] text-slate-400 truncate tabular-nums">
                      {(() => {
                        const waDisp = getContactWhatsAppDisplay(
                          {
                            phone: deal.primary_contact_phone,
                            whatsapp_username:
                              deal.primary_contact_whatsapp_username,
                            whatsapp_bsuid: deal.primary_contact_whatsapp_bsuid,
                          },
                          deal.currency
                        );
                        return (
                          (waDisp.canOpenWhatsApp ? waDisp.label : null) ||
                          deal.primary_contact_email ||
                          deal.primary_contact_job_title ||
                          'Cliente principal'
                        );
                      })()}
                    </p>
                  </div>
                </Link>
                <ContactWhatsAppButton
                  contactId={deal.primary_contact_id}
                  phone={deal.primary_contact_phone}
                  whatsappUsername={deal.primary_contact_whatsapp_username}
                  whatsappBsuid={deal.primary_contact_whatsapp_bsuid}
                  dealId={deal.id}
                  variant="outline"
                  label="Abrir chat en CRM"
                  className="w-full py-1.5"
                />
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Sin contacto principal asignado.
              </p>
            )}

            {deal.company_id && deal.company_name && (
              <Link
                to={`/companies/${deal.company_id}`}
                className="flex items-center gap-3 p-3 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-indigo-500/40"
              >
                <Building2 className="h-5 w-5 text-indigo-400 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-100 truncate">
                    {deal.company_name}
                  </p>
                  <p className="text-[11px] text-slate-400 truncate">
                    {deal.company_industry ||
                      deal.company_domain ||
                      'Empresa vinculada'}
                  </p>
                </div>
              </Link>
            )}
          </div>

          {/* Campos Personalizados del Negocio */}
          <CustomFieldsSection
            entityType="deal"
            entityId={deal.id}
            initialValues={deal.custom_fields}
            invalidateKeys={[['deal-detail', id]]}
          />

          {/* Panel de Pagos / Abonos Parciales (solo si Catálogo está activo) */}
          {catalogEnabled && (
            <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <CreditCard className="h-3.5 w-3.5 text-emerald-400" />
                  Abonos y Pagos
                </h2>
                <button
                  type="button"
                  onClick={() => setPaymentModalOpen(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-semibold text-white"
                >
                  <Plus className="h-3 w-3" />
                  Registrar pago
                </button>
              </div>

              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">Pagado ({paidPct}%)</span>
                  <span className="font-bold text-emerald-400">
                    {formatMoneyFromCents(paidCents, deal.currency)}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 rounded-full"
                    style={{ width: `${paidPct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Saldo pendiente</span>
                  <span className="font-semibold text-amber-300">
                    {formatMoneyFromCents(balanceCents, deal.currency)}
                  </span>
                </div>
              </div>

              {payments.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Sin abonos registrados todavía.
                </p>
              ) : (
                <div className="space-y-2">
                  {payments.map((p) => (
                    <div
                      key={p.id}
                      className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-emerald-300">
                          {formatMoneyFromCents(p.amount_cents, p.currency)} ·{' '}
                          <span className="text-slate-300 font-normal">
                            {PAYMENT_METHOD_LABELS[p.payment_method]}
                          </span>
                        </p>
                        <p className="text-[10px] text-slate-400 mt-0.5">
                          {p.paid_at.slice(0, 10)}
                          {p.reference_code ? ` · Ref: ${p.reference_code}` : ''}
                        </p>
                        {p.notes && (
                          <p className="text-[10px] text-slate-500 mt-0.5">
                            {p.notes}
                          </p>
                        )}
                        {p.voucher && (
                          <a
                            href={p.voucher.signed_url}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-1.5 inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-[10px] font-medium text-indigo-300"
                          >
                            <Paperclip className="h-3 w-3" />
                            <span className="truncate max-w-[160px]">
                              Ver voucher ({p.voucher.filename})
                            </span>
                            <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                          </a>
                        )}
                      </div>
                      {canDeletePayments && (
                        <button
                          type="button"
                          onClick={() => deletePaymentMutation.mutate(p.id)}
                          className="p-1 text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Archivos y Documentos adjuntos del Negocio */}
          <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Paperclip className="h-3.5 w-3.5 text-indigo-400" />
                Archivos ({(dealFilesData?.files ?? []).length})
              </h2>
              <label
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-medium text-slate-200 ${
                  uploadingDealFile
                    ? 'opacity-60 pointer-events-none'
                    : 'cursor-pointer'
                }`}
              >
                <Upload className="h-3 w-3" />
                {uploadingDealFile ? 'Subiendo...' : 'Subir archivo'}
                <input
                  type="file"
                  accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt"
                  disabled={uploadingDealFile}
                  onChange={handleUploadDealFile}
                  className="hidden"
                />
              </label>
            </div>

            {(dealFilesData?.files ?? []).length === 0 ? (
              <p className="text-xs text-slate-500">
                Sube cotizaciones PDF, contratos, capturas o comprobantes de este negocio.
              </p>
            ) : (
              <div className="space-y-2">
                {(dealFilesData?.files ?? []).map((f) => (
                  <div
                    key={f.id}
                    className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between gap-2"
                  >
                    <a
                      href={f.signed_url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-2 min-w-0 flex-1 group"
                    >
                      {f.content_type.startsWith('image/') ? (
                        <img
                          src={f.signed_url}
                          alt={f.filename}
                          className="h-8 w-8 rounded-lg object-cover border border-slate-700 shrink-0"
                        />
                      ) : (
                        <div className="h-8 w-8 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 flex items-center justify-center shrink-0">
                          <FileText className="h-4 w-4" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-200 group-hover:text-indigo-300 truncate">
                          {f.filename}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {formatFileSize(f.size_bytes)} ·{' '}
                          {f.storage_backend === 'r2' ? 'R2' : 'D1'}
                        </p>
                      </div>
                    </a>
                    <button
                      type="button"
                      onClick={() => deleteDealFileMutation.mutate(f.id)}
                      title="Eliminar archivo"
                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-2 space-y-6">
          {/* Panel de Ítems Cotizados (solo si Catálogo está activo) */}
          {catalogEnabled && (
            <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Package className="h-4 w-4 text-indigo-400" />
                  Productos / Servicios Cotizados ({items.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setItemModalOpen(true)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Añadir ítem
                </button>
              </div>

              {items.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">
                  Agrega productos o servicios del catálogo para calcular el total y generar la cotización PDF.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-[10px] uppercase text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="py-2 pr-2">Concepto</th>
                        <th className="py-2 px-2 text-center">Cant.</th>
                        <th className="py-2 px-2 text-right">Precio Unit.</th>
                        <th className="py-2 px-2 text-center">Desc.</th>
                        <th className="py-2 pl-2 text-right">Subtotal</th>
                        <th className="py-2 pl-2" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {items.map((it) => (
                        <tr key={it.id}>
                          <td className="py-2.5 pr-2 text-slate-100 font-medium">
                            {it.description}
                          </td>
                          <td className="py-2.5 px-2 text-center text-slate-300">
                            {it.quantity}
                          </td>
                          <td className="py-2.5 px-2 text-right text-slate-300">
                            {formatMoneyFromCents(
                              it.unit_price_cents,
                              deal.currency
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-center text-slate-400">
                            {it.discount_pct > 0 ? `${it.discount_pct}%` : '—'}
                          </td>
                          <td className="py-2.5 pl-2 text-right font-semibold text-emerald-400">
                            {formatMoneyFromCents(
                              it.line_total_cents,
                              deal.currency
                            )}
                          </td>
                          <td className="py-2.5 pl-2 text-right">
                            <button
                              type="button"
                              onClick={() => deleteItemMutation.mutate(it.id)}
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
            </div>
          )}

          <ActivityTimeline
            activities={timeline}
            companyId={deal.company_id}
            contactId={deal.primary_contact_id}
            dealId={deal.id}
            invalidateKeys={[['deal-detail', id]]}
          />
        </div>
      </div>

      {/* Modal Añadir Ítem */}
      <Modal
        open={itemModalOpen}
        onClose={() => setItemModalOpen(false)}
        title="Añadir producto / servicio a la cotización"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            addItemMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Elegir del catálogo (opcional)
            </label>
            <select
              value={selectedProductId}
              onChange={(e) => handleSelectProduct(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            >
              <option value="">Ítem libre / personalizado</option>
              {(productsData?.products ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {formatMoneyFromCents(p.unit_price_cents, p.currency)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Descripción *
            </label>
            <input
              required
              value={itemDesc}
              onChange={(e) => setItemDesc(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Cantidad
              </label>
              <input
                required
                type="number"
                step="0.5"
                min="0.1"
                value={itemQty}
                onChange={(e) => setItemQty(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Precio ({deal.currency})
              </label>
              <input
                required
                type="number"
                step="0.01"
                min="0"
                value={itemPrice}
                onChange={(e) => setItemPrice(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Desc. %
              </label>
              <input
                type="number"
                min="0"
                max="100"
                value={itemDiscount}
                onChange={(e) => setItemDiscount(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setItemModalOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={addItemMutation.isPending}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              Añadir y recalcular
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Registrar Pago / Abono */}
      <Modal
        open={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        title="Registrar abono o pago"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            addPaymentMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Monto ({deal.currency}) *
              </label>
              <input
                required
                type="number"
                step="0.01"
                min="0.01"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                placeholder={(balanceCents / 100).toFixed(2)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Método de pago
              </label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map(
                  (k) => (
                    <option key={k} value={k}>
                      {PAYMENT_METHOD_LABELS[k]}
                    </option>
                  )
                )}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Código de operación / Voucher
            </label>
            <input
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
              placeholder="Ej. YAPE-894120 / BCP-10492"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Comprobante / Voucher (Imagen o PDF · opcional)
            </label>
            {payVoucher ? (
              <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-2 text-xs">
                <a
                  href={payVoucher.signed_url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-emerald-200 hover:underline truncate flex items-center gap-1.5"
                >
                  <Paperclip className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{payVoucher.filename}</span>
                </a>
                <button
                  type="button"
                  onClick={() => setPayVoucher(null)}
                  className="text-rose-300 hover:text-rose-200 text-[11px] shrink-0"
                >
                  Quitar
                </button>
              </div>
            ) : (
              <label
                className={`w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-dashed border-slate-700 bg-slate-950/70 hover:border-emerald-500/40 text-xs text-slate-300 transition-colors ${
                  uploadingVoucher
                    ? 'opacity-60 pointer-events-none'
                    : 'cursor-pointer'
                }`}
              >
                <Upload className="h-3.5 w-3.5 text-emerald-400" />
                {uploadingVoucher
                  ? 'Subiendo comprobante...'
                  : 'Adjuntar foto de Yape/Plin, transferencia o PDF'}
                <input
                  type="file"
                  accept="image/*,.pdf"
                  disabled={uploadingVoucher}
                  onChange={handleUploadVoucher}
                  className="hidden"
                />
              </label>
            )}
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Notas</label>
            <textarea
              rows={2}
              value={payNotes}
              onChange={(e) => setPayNotes(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setPaymentModalOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={addPaymentMutation.isPending}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
            >
              Guardar abono
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Vista Previa de Cotización PDF con Branding del Cliente */}
      <Modal
        open={quoteModalOpen}
        onClose={() => setQuoteModalOpen(false)}
        title="Cotización Comercial (Lista para PDF)"
        size="lg"
      >
        <div className="space-y-5 bg-white text-slate-900 p-4 sm:p-6 rounded-2xl">
          <div
            className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b-2"
            style={{ borderColor: brand.brand_primary }}
          >
            <div className="flex items-center gap-3 min-w-0">
              <CompanyBrandEmblem brand={brand} size="md" />
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">{brand.name}</h2>
                <p className="text-xs text-slate-500">{brand.tagline}</p>
              </div>
            </div>
            <div className="text-left sm:text-right">
              <p className="text-xs uppercase font-bold tracking-wider text-slate-400">
                COTIZACIÓN
              </p>
              <p className="text-xs text-slate-600 mt-0.5">
                Fecha: {new Date().toISOString().slice(0, 10)}
              </p>
              <p className="text-[11px] text-slate-500">Ref: {deal.id}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <p className="font-bold text-slate-400 uppercase text-[10px]">
                Preparada para
              </p>
              <p className="font-semibold text-slate-900 mt-0.5">
                {deal.primary_contact_name || deal.company_name || 'Cliente'}
              </p>
              {deal.company_name && (
                <p className="text-slate-600">{deal.company_name}</p>
              )}
              {(() => {
                const waDisp = getContactWhatsAppDisplay(
                  {
                    phone: deal.primary_contact_phone,
                    whatsapp_username: deal.primary_contact_whatsapp_username,
                    whatsapp_bsuid: deal.primary_contact_whatsapp_bsuid,
                  },
                  deal.currency
                );
                return waDisp.canOpenWhatsApp ? (
                  <p className="text-slate-600 tabular-nums">{waDisp.label}</p>
                ) : null;
              })()}
              {deal.primary_contact_email && (
                <p className="text-slate-600">{deal.primary_contact_email}</p>
              )}
            </div>
            <div className="text-left sm:text-right">
              <p className="font-bold text-slate-400 uppercase text-[10px]">
                Propuesta
              </p>
              <p className="font-semibold text-slate-900 mt-0.5">{deal.title}</p>
              <p className="text-slate-600">
                Asesor: {deal.owner_name || 'Equipo Comercial'}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto -mx-1 px-1">
          <table className="w-full min-w-[440px] text-left text-xs border-t border-b border-slate-200">
            <thead className="text-[10px] uppercase text-slate-500 bg-slate-50">
              <tr>
                <th className="py-2 px-2">Descripción</th>
                <th className="py-2 px-2 text-center">Cant.</th>
                <th className="py-2 px-2 text-right">Precio Unit.</th>
                <th className="py-2 px-2 text-center">Desc.</th>
                <th className="py-2 px-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length > 0 ? (
                items.map((it) => (
                  <tr key={it.id}>
                    <td className="py-2.5 px-2 font-medium text-slate-900">
                      {it.description}
                    </td>
                    <td className="py-2.5 px-2 text-center">{it.quantity}</td>
                    <td className="py-2.5 px-2 text-right">
                      {formatMoneyFromCents(it.unit_price_cents, deal.currency)}
                    </td>
                    <td className="py-2.5 px-2 text-center">
                      {it.discount_pct > 0 ? `${it.discount_pct}%` : '—'}
                    </td>
                    <td className="py-2.5 px-2 text-right font-semibold">
                      {formatMoneyFromCents(it.line_total_cents, deal.currency)}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td className="py-2.5 px-2 font-medium text-slate-900">
                    {deal.title}
                  </td>
                  <td className="py-2.5 px-2 text-center">1</td>
                  <td className="py-2.5 px-2 text-right">
                    {formatMoneyFromCents(deal.amount_cents, deal.currency)}
                  </td>
                  <td className="py-2.5 px-2 text-center">—</td>
                  <td className="py-2.5 px-2 text-right font-semibold">
                    {formatMoneyFromCents(deal.amount_cents, deal.currency)}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          </div>

          <div className="flex justify-end">
            <div className="w-60 space-y-1 text-xs">
              <div className="flex justify-between font-bold text-base text-slate-900">
                <span>TOTAL</span>
                <span>
                  {formatMoneyFromCents(deal.amount_cents, deal.currency)}
                </span>
              </div>
              {paidCents > 0 && (
                <>
                  <div className="flex justify-between text-emerald-700">
                    <span>Abonado</span>
                    <span>{formatMoneyFromCents(paidCents, deal.currency)}</span>
                  </div>
                  <div className="flex justify-between font-semibold text-slate-700">
                    <span>Saldo pendiente</span>
                    <span>
                      {formatMoneyFromCents(balanceCents, deal.currency)}
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 mt-4 print:hidden">
          <button
            type="button"
            onClick={() => setQuoteModalOpen(false)}
            className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
          >
            Cerrar
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
          >
            <Printer className="h-3.5 w-3.5" />
            Imprimir / Guardar PDF
          </button>
        </div>
      </Modal>

      <WonOfferSaleModal
        open={Boolean(pendingWonStageId) || editOfferOpen}
        onClose={() => {
          setPendingWonStageId(null);
          setEditOfferOpen(false);
        }}
        dealTitle={deal.title}
        currency={deal.currency}
        submitting={moveMutation.isPending || saveOfferSaleMutation.isPending}
        onConfirm={(wonSale) => {
          if (pendingWonStageId) {
            moveMutation.mutate({ stageId: pendingWonStageId, wonSale });
          } else {
            saveOfferSaleMutation.mutate(wonSale);
          }
        }}
      />
    </div>
  );
};
