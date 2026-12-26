import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowRightLeft,
  Building2,
  Calendar,
  ExternalLink,
  Flame,
  GripVertical,
  Kanban,
  Plus,
  Search,
  Table2,
  UserRound,
} from 'lucide-react';
import { ContactWhatsAppButton } from '../../components/common/ContactWhatsAppButton';
import { Modal } from '../../components/ui/Modal';
import { Sheet } from '../../components/ui/Sheet';
import { PanelSkeleton } from '../../components/ui/Skeleton';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient, ApiError } from '../../lib/apiClient';
import {
  formatDateShort,
  formatMoneyFromCents,
  getContactWhatsAppDisplay,
  SOURCE_LABELS,
} from '../../lib/formatters';
import { Deal, LeadSource, PipelineStage, WonSalePayload } from '../../types/api';
import { WonOfferSaleModal } from '../profitability/WonOfferSaleModal';

function getDealRottingInfo(deal: Deal): { isRotting: boolean; daysInStage: number } {
  const limit = Number(deal.rotting_days ?? 0);
  if (deal.status !== 'open' || limit <= 0) {
    return { isRotting: false, daysInStage: 0 };
  }
  const ref = deal.stage_entered_at || deal.updated_at || deal.created_at;
  const normalized = ref.includes('T') ? ref : ref.replace(' ', 'T') + 'Z';
  const ms = Date.parse(normalized);
  if (Number.isNaN(ms)) return { isRotting: false, daysInStage: 0 };
  const days = Math.floor((Date.now() - ms) / (1000 * 60 * 60 * 24));
  return { isRotting: days >= limit, daysInStage: Math.max(0, days) };
}

const DealCardView: React.FC<{
  deal: Deal;
  dragging?: boolean;
  onInspect?: (deal: Deal) => void;
}> = ({ deal, dragging, onInspect }) => {
  const rot = getDealRottingInfo(deal);
  return (
    <div
      className={`surface-card p-3.5 rounded-xl border bg-slate-900/95 transition-shadow ${
        dragging
          ? 'border-indigo-500 shadow-2xl ring-2 ring-indigo-500/30 rotate-1'
          : rot.isRotting
            ? 'border-rose-500/60 bg-rose-950/20 hover:border-rose-400'
            : 'border-slate-800 hover:border-slate-700'
      }`}
    >
      {rot.isRotting && (
        <div className="mb-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30">
          <Flame className="h-3 w-3" />
          Estancado · {rot.daysInStage}d (máx {deal.rotting_days}d)
        </div>
      )}
      <div className="flex items-start justify-between gap-2">
        <Link
          to={`/deals/${deal.id}`}
          onClick={(e) => e.stopPropagation()}
          className="text-xs font-semibold text-slate-100 hover:text-indigo-400 leading-snug line-clamp-2"
        >
          {deal.title}
        </Link>
        <div className="flex items-center gap-1 shrink-0">
          {onInspect && !dragging && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onInspect(deal);
              }}
              aria-label={`Vista rápida o mover etapa de ${deal.title}`}
              title="Vista rápida / Mover de etapa (sin arrastrar)"
              className="h-6 w-6 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-indigo-300 hover:bg-indigo-500/15 transition-colors"
            >
              <ArrowRightLeft className="h-3.5 w-3.5" />
            </button>
          )}
          <GripVertical
            className="h-3.5 w-3.5 text-slate-600 mt-0.5"
            aria-hidden="true"
          />
        </div>
      </div>

      {deal.primary_contact_name?.trim() && (
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <p className="text-[11px] text-slate-300 flex items-center gap-1 truncate">
            <UserRound className="h-3 w-3 shrink-0 text-sky-400" />
            {deal.primary_contact_name}
          </p>
          {deal.primary_contact_id && (
            <ContactWhatsAppButton
              contactId={deal.primary_contact_id}
              phone={deal.primary_contact_phone}
              whatsappUsername={deal.primary_contact_whatsapp_username}
              whatsappBsuid={deal.primary_contact_whatsapp_bsuid}
              dealId={deal.id}
              variant="icon"
              stopPropagation
              ariaLabel={`Abrir chat CRM con ${deal.primary_contact_name}`}
              className="h-6 w-6 rounded-md border-0"
            />
          )}
        </div>
      )}

      {deal.company_name && (
        <p className="mt-1 text-[11px] text-slate-400 flex items-center gap-1 truncate">
          <Building2 className="h-3 w-3 shrink-0 text-slate-500" />
          {deal.company_name}
        </p>
      )}

      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="text-xs font-bold tabular-nums text-emerald-400">
          {formatMoneyFromCents(deal.amount_cents, deal.currency)}
        </span>
        {deal.expected_close_date && (
          <span className="inline-flex items-center gap-1 text-[10px] text-slate-500">
            <Calendar className="h-3 w-3" />
            {formatDateShort(deal.expected_close_date)}
          </span>
        )}
      </div>

      <div className="mt-2 pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2 text-[10px] text-slate-500">
        <span className="truncate">{SOURCE_LABELS[deal.source]}</span>
        {deal.owner_name && (
          <span className="truncate">{deal.owner_name}</span>
        )}
      </div>
    </div>
  );
};

const DraggableDealCard: React.FC<{
  deal: Deal;
  onInspect: (deal: Deal) => void;
}> = ({ deal, onInspect }) => {
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({
      id: deal.id,
      data: { deal },
    });

  const style = transform
    ? { transform: CSS.Translate.toString(transform) }
    : undefined;

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      {...attributes}
      className={`cursor-grab active:cursor-grabbing touch-pan-y select-none ${
        isDragging ? 'opacity-35' : 'opacity-100'
      }`}
    >
      <DealCardView deal={deal} onInspect={onInspect} />
    </div>
  );
};

const KanbanColumn: React.FC<{
  stage: PipelineStage;
  deals: Deal[];
  currency: string;
  onInspect: (deal: Deal) => void;
}> = ({ stage, deals, currency, onInspect }) => {
  const { isOver, setNodeRef } = useDroppable({ id: stage.id });
  const totalCents = deals.reduce((s, d) => s + Number(d.amount_cents ?? 0), 0);

  return (
    <section
      ref={setNodeRef}
      aria-label={`Etapa ${stage.name} (${deals.length})`}
      className={`w-[min(18rem,calc(100vw-2.25rem))] sm:w-72 shrink-0 flex flex-col rounded-xl border transition-colors ${
        isOver
          ? 'border-indigo-500 bg-indigo-500/10'
          : 'border-slate-800/90 bg-slate-900/50'
      }`}
    >
      <div className="p-3.5 border-b border-slate-800/80">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="h-2.5 w-2.5 rounded-full shrink-0"
              style={{ backgroundColor: stage.color }}
            />
            <h3 className="text-xs font-semibold text-slate-100 truncate">
              {stage.name}
            </h3>
          </div>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold tabular-nums bg-slate-800 text-slate-300">
            {deals.length}
          </span>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-400">
          <span className="font-semibold tabular-nums text-slate-300">
            {formatMoneyFromCents(totalCents, currency)}
          </span>
          <span>{stage.probability_pct}% prob.</span>
        </div>
      </div>

      <div className="p-2.5 space-y-2.5 flex-1 min-h-[260px]">
        {deals.length === 0 ? (
          <div className="h-24 rounded-xl border border-dashed border-slate-800/80 flex items-center justify-center text-[11px] text-slate-500">
            Arrastra un negocio aquí
          </div>
        ) : (
          deals.map((deal) => (
            <DraggableDealCard
              key={deal.id}
              deal={deal}
              onInspect={onInspect}
            />
          ))
        )}
      </div>
    </section>
  );
};

export const PipelinePage: React.FC = () => {
  const qc = useQueryClient();
  const { activeTenant } = useAuth();
  const { toast } = useToast();
  const businessModel = activeTenant?.business_model ?? 'B2C';
  const showCompanies = businessModel !== 'B2C';
  const currency = activeTenant?.currency || 'USD';

  const [viewMode, setViewMode] = useState<'kanban' | 'table'>('kanban');
  const [ownerFilter, setOwnerFilter] = useState<'all' | 'me'>('all');
  const [onlyRotting, setOnlyRotting] = useState(false);
  const [search, setSearch] = useState('');
  const [activeDragDeal, setActiveDragDeal] = useState<Deal | null>(null);
  const [inspectedDeal, setInspectedDeal] = useState<Deal | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  // Lost reason prompt when moving into a 'lost' stage
  const [pendingLostMove, setPendingLostMove] = useState<{
    dealId: string;
    stageId: string;
  } | null>(null);
  const [lostReasonInput, setLostReasonInput] = useState('');

  // Mandatory offer + variants prompt when moving into a 'won' stage
  const [pendingWonMove, setPendingWonMove] = useState<{
    deal: Deal;
    stageId: string;
  } | null>(null);

  // New deal form
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [contactId, setContactId] = useState('');
  const [stageId, setStageId] = useState('');
  const [closeDate, setCloseDate] = useState('');
  const [source, setSource] = useState<LeadSource>('META');

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 8 },
    }),
    useSensor(KeyboardSensor)
  );

  const { data: pipelinesData } = useQuery({
    queryKey: ['pipelines'],
    queryFn: apiClient.getPipelines,
  });

  const activePipeline = pipelinesData?.pipelines[0] ?? null;

  const { data: dealsData, isLoading } = useQuery({
    queryKey: [
      'deals',
      { pipeline_id: activePipeline?.id, owner_id: ownerFilter, q: search },
    ],
    queryFn: () =>
      apiClient.getDeals({
        pipeline_id: activePipeline?.id,
        owner_id: ownerFilter === 'me' ? 'me' : undefined,
        q: search || undefined,
      }),
    enabled: Boolean(activePipeline?.id),
  });

  const { data: companiesData } = useQuery({
    queryKey: ['companies-options'],
    queryFn: () => apiClient.getCompanies({ page_size: 100 }),
    enabled: showCompanies,
  });

  const { data: contactsData } = useQuery({
    queryKey: ['contacts-options'],
    queryFn: () => apiClient.getContacts({ page_size: 100 }),
  });

  const { data: workspaceConfig } = useQuery({
    queryKey: ['workspace-config'],
    queryFn: apiClient.getWorkspaceConfig,
  });

  const rawDeals = dealsData?.deals ?? [];
  const rottingCount = useMemo(
    () => rawDeals.filter((d) => getDealRottingInfo(d).isRotting).length,
    [rawDeals]
  );
  const deals = useMemo(
    () =>
      onlyRotting
        ? rawDeals.filter((d) => getDealRottingInfo(d).isRotting)
        : rawDeals,
    [rawDeals, onlyRotting]
  );
  const stages = activePipeline?.stages ?? [];

  const moveMutation = useMutation({
    mutationFn: ({
      dealId,
      targetStageId,
      lostReason,
      wonSale,
    }: {
      dealId: string;
      targetStageId: string;
      lostReason?: string | null;
      wonSale?: WonSalePayload;
    }) =>
      apiClient.moveDeal(dealId, {
        stage_id: targetStageId,
        position: 0,
        lost_reason: lostReason ?? null,
        won_sale: wonSale,
      }),
    onMutate: async ({ dealId, targetStageId }) => {
      const qKey = [
        'deals',
        { pipeline_id: activePipeline?.id, owner_id: ownerFilter, q: search },
      ];
      await qc.cancelQueries({ queryKey: qKey });
      const previous = qc.getQueryData<{ deals: Deal[] }>(qKey);
      const targetStage = stages.find((s) => s.id === targetStageId);
      if (previous && targetStage) {
        qc.setQueryData<{ deals: Deal[] }>(qKey, {
          deals: previous.deals.map((d) =>
            d.id === dealId
              ? {
                  ...d,
                  stage_id: targetStage.id,
                  stage_name: targetStage.name,
                  stage_color: targetStage.color,
                  status: targetStage.stage_type,
                }
              : d
          ),
        });
      }
      return { previous, qKey };
    },
    onError: (err, vars, ctx) => {
      if (ctx?.previous) {
        qc.setQueryData(ctx.qKey, ctx.previous);
      }
      if (
        err instanceof ApiError &&
        (err.body as { code?: string } | undefined)?.code ===
          'OFFER_REQUIRED_ON_WON'
      ) {
        const dealObj = rawDeals.find((d) => d.id === vars.dealId);
        if (dealObj) {
          setPendingWonMove({ deal: dealObj, stageId: vars.targetStageId });
          return;
        }
      }
      toast({
        title: 'No se pudo mover la oportunidad',
        description: err instanceof Error ? err.message : 'Intenta nuevamente.',
        variant: 'error',
      });
    },
    onSettled: (_res, err, vars) => {
      qc.invalidateQueries({ queryKey: ['deals'] });
      qc.invalidateQueries({ queryKey: ['contacts'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      qc.invalidateQueries({ queryKey: ['companies'] });
      qc.invalidateQueries({ queryKey: ['profitability-overview'] });
      qc.invalidateQueries({ queryKey: ['profitability-products'] });
      if (!err) {
        setPendingWonMove(null);
        const targetStage = stages.find((s) => s.id === vars.targetStageId);
        const movedDeal = rawDeals.find((d) => d.id === vars.dealId);
        if (targetStage && movedDeal) {
          const msg = `"${movedDeal.title}" movido a ${targetStage.name}`;
          setLiveAnnouncement(msg);
          toast({ title: 'Etapa actualizada', description: msg });
        }
      }
    },
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiClient.createDeal({
        title,
        pipeline_id: activePipeline?.id,
        stage_id: stageId || stages[0]?.id,
        company_id: companyId || null,
        primary_contact_id: contactId || null,
        amount_cents: Math.round((Number(amount) || 0) * 100),
        expected_close_date: closeDate || null,
        source,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['deals'] });
      qc.invalidateQueries({ queryKey: ['contacts'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      qc.invalidateQueries({ queryKey: ['companies'] });
      setCreateOpen(false);
      setTitle('');
      setAmount('');
      setCompanyId('');
      setContactId('');
      setCloseDate('');
    },
  });

  const dealsByStage = useMemo(() => {
    const map = new Map<string, Deal[]>();
    for (const s of stages) map.set(s.id, []);
    for (const d of deals) {
      const arr = map.get(d.stage_id) ?? [];
      arr.push(d);
      map.set(d.stage_id, arr);
    }
    return map;
  }, [stages, deals]);

  const handleDragStart = (event: DragStartEvent) => {
    const found = deals.find((d) => d.id === event.active.id) ?? null;
    setActiveDragDeal(found);
  };

  const handleMoveToStage = (deal: Deal, targetStageId: string) => {
    if (deal.stage_id === targetStageId) return;
    const targetStage = stages.find((s) => s.id === targetStageId);
    if (targetStage?.stage_type === 'lost') {
      setInspectedDeal(null);
      setPendingLostMove({ dealId: deal.id, stageId: targetStageId });
      return;
    }
    if (
      targetStage?.stage_type === 'won' &&
      workspaceConfig?.require_offer_on_won_active &&
      Number(deal.offer_sales_count ?? 0) === 0
    ) {
      setInspectedDeal(null);
      setPendingWonMove({ deal, stageId: targetStageId });
      return;
    }
    moveMutation.mutate({ dealId: deal.id, targetStageId });
    setInspectedDeal((prev) =>
      prev && prev.id === deal.id && targetStage
        ? {
            ...prev,
            stage_id: targetStage.id,
            stage_name: targetStage.name,
            stage_color: targetStage.color,
            status: targetStage.stage_type,
          }
        : prev
    );
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragDeal(null);
    const { active, over } = event;
    if (!over) return;
    const dealId = String(active.id);
    const targetStageId = String(over.id);
    const currentDeal = deals.find((d) => d.id === dealId);
    if (!currentDeal || currentDeal.stage_id === targetStageId) return;
    handleMoveToStage(currentDeal, targetStageId);
  };

  const totalOpenCents = deals
    .filter((d) => d.status === 'open')
    .reduce((sum, d) => sum + Number(d.amount_cents ?? 0), 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-100">
            {activePipeline?.name || 'Embudo de Ventas'}
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Arrastra oportunidades entre etapas · Abierto:{' '}
            <strong className="text-emerald-400">
              {formatMoneyFromCents(totalOpenCents, currency)}
            </strong>
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-1">
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium ${
                viewMode === 'kanban'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Kanban className="h-3.5 w-3.5" />
              Kanban
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium ${
                viewMode === 'table'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              Tabla
            </button>
          </div>

          <button
            type="button"
            onClick={() => setOnlyRotting((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium transition-colors ${
              onlyRotting
                ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Flame className="h-3.5 w-3.5 text-rose-400" />
            Estancados ({rottingCount})
          </button>

          <button
            type="button"
            onClick={() => {
              setStageId(stages[0]?.id ?? '');
              setCreateOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
          >
            <Plus className="h-4 w-4" />
            Nueva oportunidad
          </button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <div className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-1 shrink-0">
          <button
            type="button"
            onClick={() => setOwnerFilter('all')}
            className={`px-3 py-1 rounded-lg text-xs font-medium ${
              ownerFilter === 'all'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Todo el equipo
          </button>
          <button
            type="button"
            onClick={() => setOwnerFilter('me')}
            className={`px-3 py-1 rounded-lg text-xs font-medium ${
              ownerFilter === 'me'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Mis oportunidades
          </button>
        </div>

        <div className="relative flex-1 max-w-md">
          <Search className="h-4 w-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar negocios por título, empresa o contacto..."
            className="w-full pl-10 pr-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      {/* Región ARIA live para anuncios accesibles de cambios de etapa (WCAG 2.1.1 / 2.5.7) */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {isLoading ? (
        <PanelSkeleton rows={5} />
      ) : viewMode === 'kanban' ? (
        <DndContext
          sensors={sensors}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        >
          <div className="flex gap-3.5 overflow-x-auto pb-4 items-start">
            {stages.map((stage) => (
              <KanbanColumn
                key={stage.id}
                stage={stage}
                deals={dealsByStage.get(stage.id) ?? []}
                currency={currency}
                onInspect={setInspectedDeal}
              />
            ))}
          </div>
          <DragOverlay>
            {activeDragDeal ? (
              <div className="w-[min(18rem,calc(100vw-2.25rem))] sm:w-72">
                <DealCardView deal={activeDragDeal} dragging />
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      ) : (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950/70 border-b border-slate-800 text-slate-400 uppercase text-[11px]">
                <tr>
                  <th className="px-4 py-3">Oportunidad</th>
                  <th className="px-4 py-3">Cliente / Contacto</th>
                  {showCompanies && <th className="px-4 py-3">Empresa</th>}
                  <th className="px-4 py-3">Etapa</th>
                  <th className="px-4 py-3">Monto</th>
                  <th className="px-4 py-3">Cierre Est.</th>
                  <th className="px-4 py-3">Responsable</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {deals.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-800/35">
                    <td className="px-4 py-3 font-semibold text-slate-100">
                      <Link
                        to={`/deals/${d.id}`}
                        className="hover:text-indigo-400"
                      >
                        {d.title}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-slate-300">
                      {d.primary_contact_id && d.primary_contact_name?.trim() ? (
                        <Link
                          to={`/contacts/${d.primary_contact_id}`}
                          className="text-sky-300 hover:underline"
                        >
                          {d.primary_contact_name}
                        </Link>
                      ) : (
                        '—'
                      )}
                    </td>
                    {showCompanies && (
                      <td className="px-4 py-3 text-slate-300">
                        {d.company_id && d.company_name ? (
                          <Link
                            to={`/companies/${d.company_id}`}
                            className="text-indigo-300 hover:underline"
                          >
                            {d.company_name}
                          </Link>
                        ) : (
                          '—'
                        )}
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-slate-950 border border-slate-800 text-[11px]">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: d.stage_color }}
                        />
                        {d.stage_name}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-bold text-emerald-400">
                      {formatMoneyFromCents(d.amount_cents, d.currency)}
                    </td>
                    <td className="px-4 py-3 text-slate-400">
                      {formatDateShort(d.expected_close_date)}
                    </td>
                    <td className="px-4 py-3 text-slate-300">
                      {d.owner_name || 'Sin asignar'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal Nueva Oportunidad */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Nueva Oportunidad de Venta"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Título / Producto o servicio *
            </label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej. Kit Rutina Glow, Plan Ortodoncia, Licencia Pro..."
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>

          <div
            className={`grid grid-cols-1 ${showCompanies ? 'sm:grid-cols-2' : ''} gap-3`}
          >
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Cliente / Contacto
              </label>
              <select
                value={contactId}
                onChange={(e) => setContactId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              >
                <option value="">Seleccionar contacto...</option>
                {(contactsData?.contacts ?? [])
                  .filter((ct) => !companyId || ct.company_id === companyId)
                  .map((ct) => {
                    const waDisp = getContactWhatsAppDisplay(
                      ct,
                      activeTenant?.currency
                    );
                    return (
                      <option key={ct.id} value={ct.id}>
                        {ct.first_name} {ct.last_name}
                        {waDisp.canOpenWhatsApp ? ` (${waDisp.label})` : ''}
                      </option>
                    );
                  })}
              </select>
            </div>
            {showCompanies && (
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Empresa (opcional)
                </label>
                <select
                  value={companyId}
                  onChange={(e) => setCompanyId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
                >
                  <option value="">Sin empresa (B2C)</option>
                  {(companiesData?.companies ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Monto estimado ({currency})
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="180"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Etapa inicial
              </label>
              <select
                value={stageId}
                onChange={(e) => setStageId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              >
                {stages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Cierre estimado
              </label>
              <input
                type="date"
                value={closeDate}
                onChange={(e) => setCloseDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Canal</label>
              <select
                value={source}
                onChange={(e) => setSource(e.target.value as LeadSource)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              >
                {(Object.keys(SOURCE_LABELS) as LeadSource[]).map((k) => (
                  <option key={k} value={k}>
                    {SOURCE_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              Crear oportunidad
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Motivo de Pérdida */}
      <Modal
        open={Boolean(pendingLostMove)}
        onClose={() => {
          setPendingLostMove(null);
          setLostReasonInput('');
        }}
        title="Registrar motivo de pérdida"
        subtitle="Selecciona el motivo principal para alimentar el reporte de pérdidas y mejorar el cierre."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!pendingLostMove) return;
            moveMutation.mutate({
              dealId: pendingLostMove.dealId,
              targetStageId: pendingLostMove.stageId,
              lostReason: lostReasonInput,
            });
            setPendingLostMove(null);
            setLostReasonInput('');
          }}
          className="space-y-4"
        >
          <div className="flex flex-wrap gap-1.5">
            {(
              workspaceConfig?.lost_reasons ?? [
                'Precio / Presupuesto',
                'No respondió / Sin contacto',
                'Eligió competencia',
                'No califica / Curioso',
                'Sin stock o cobertura',
                'Otro',
              ]
            ).map((reason) => (
              <button
                key={reason}
                type="button"
                onClick={() => setLostReasonInput(reason)}
                className={`px-2.5 py-1.5 rounded-lg text-xs border transition-colors ${
                  lostReasonInput === reason
                    ? 'bg-rose-600 border-rose-500 text-white font-semibold'
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                {reason}
              </button>
            ))}
          </div>
          <textarea
            required
            rows={2}
            value={lostReasonInput}
            onChange={(e) => setLostReasonInput(e.target.value)}
            placeholder="Elige un motivo arriba o detalla el contexto..."
            className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setPendingLostMove(null);
                setLostReasonInput('');
              }}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white"
            >
              Confirmar como perdido
            </button>
          </div>
        </form>
      </Modal>

      {/* Sheet Lateral de Vista Rápida + Cambio de Etapa Accesible (WCAG 2.5.7 / Twenty CRM) */}
      <Sheet
        open={Boolean(inspectedDeal)}
        onClose={() => setInspectedDeal(null)}
        title={inspectedDeal?.title ?? ''}
        subtitle={
          inspectedDeal?.primary_contact_name?.trim() ||
          inspectedDeal?.company_name ||
          'Oportunidad comercial'
        }
        footer={
          inspectedDeal && (
            <div className="flex items-center gap-2">
              {inspectedDeal.primary_contact_id && (
                <ContactWhatsAppButton
                  contactId={inspectedDeal.primary_contact_id}
                  phone={inspectedDeal.primary_contact_phone}
                  whatsappUsername={
                    inspectedDeal.primary_contact_whatsapp_username
                  }
                  whatsappBsuid={inspectedDeal.primary_contact_whatsapp_bsuid}
                  dealId={inspectedDeal.id}
                  variant="solid"
                  label="Abrir chat en CRM"
                  className="flex-1 py-2.5 rounded-lg"
                  onOpened={() => setInspectedDeal(null)}
                />
              )}
              <Link
                to={`/deals/${inspectedDeal.id}`}
                onClick={() => setInspectedDeal(null)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
              >
                Abrir ficha completa
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </div>
          )
        }
      >
        {inspectedDeal && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800">
                <p className="text-[11px] text-slate-400">Monto estimado</p>
                <p className="text-lg font-bold tabular-nums text-emerald-400 mt-0.5">
                  {formatMoneyFromCents(
                    inspectedDeal.amount_cents,
                    inspectedDeal.currency
                  )}
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800">
                <p className="text-[11px] text-slate-400">Origen y cierre</p>
                <p className="text-xs font-semibold text-slate-100 mt-1">
                  {SOURCE_LABELS[inspectedDeal.source]}
                </p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {inspectedDeal.expected_close_date
                    ? `Est. ${formatDateShort(inspectedDeal.expected_close_date)}`
                    : 'Sin fecha estimada'}
                </p>
              </div>
            </div>

            {getDealRottingInfo(inspectedDeal).isRotting && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
                <Flame className="h-4 w-4 shrink-0" />
                Estancado {getDealRottingInfo(inspectedDeal).daysInStage} días en
                esta etapa (límite {inspectedDeal.rotting_days} días).
              </div>
            )}

            {/* Alternativa 100% accesible por teclado / 1 clic para mover entre etapas */}
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Mover oportunidad a etapa
              </p>
              <div className="grid grid-cols-1 gap-1.5">
                {stages.map((st) => {
                  const isCurrent = st.id === inspectedDeal.stage_id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      disabled={isCurrent || moveMutation.isPending}
                      onClick={() => handleMoveToStage(inspectedDeal, st.id)}
                      aria-current={isCurrent ? 'step' : undefined}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-left text-xs transition-colors ${
                        isCurrent
                          ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-200 font-semibold cursor-default'
                          : 'bg-slate-950/70 border-slate-800 text-slate-200 hover:border-indigo-500/40 hover:bg-slate-800/70'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: st.color }}
                        />
                        <span className="truncate">{st.name}</span>
                      </span>
                      <span className="text-[10px] text-slate-400 shrink-0">
                        {isCurrent ? 'Etapa actual' : `${st.probability_pct}%`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </Sheet>

      <WonOfferSaleModal
        open={Boolean(pendingWonMove)}
        onClose={() => setPendingWonMove(null)}
        dealTitle={pendingWonMove?.deal.title ?? ''}
        currency={pendingWonMove?.deal.currency || currency}
        submitting={moveMutation.isPending}
        onConfirm={(wonSale) => {
          if (!pendingWonMove) return;
          moveMutation.mutate({
            dealId: pendingWonMove.deal.id,
            targetStageId: pendingWonMove.stageId,
            wonSale,
          });
        }}
      />
    </div>
  );
};
