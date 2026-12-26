import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ColumnDef,
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  SortingState,
  useReactTable,
} from '@tanstack/react-table';
import {
  ArrowUpDown,
  Building2,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  Mail,
  MapPin,
  Phone,
  Plus,
  Search,
  Sparkles,
  Upload,
  Users,
} from 'lucide-react';
import { ContactWhatsAppButton } from '../../components/common/ContactWhatsAppButton';
import { EmptyState } from '../../components/ui/EmptyState';
import { Modal } from '../../components/ui/Modal';
import { Sheet } from '../../components/ui/Sheet';
import { PanelSkeleton } from '../../components/ui/Skeleton';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import {
  BUYING_ROLE_META,
  formatMoneyFromCents,
  getContactWhatsAppDisplay,
  LIFECYCLE_META,
  SOURCE_LABELS,
} from '../../lib/formatters';
import { BuyingRole, Contact, LeadSource, LifecycleStage } from '../../types/api';
import { ImportContactsModal } from './ImportContactsModal';

const columnHelper = createColumnHelper<Contact>();

export const ContactsListPage: React.FC = () => {
  const qc = useQueryClient();
  const { activeTenant } = useAuth();
  const { toast } = useToast();
  const businessModel = activeTenant?.business_model ?? 'B2C';
  const showB2bFields = businessModel !== 'B2C';

  const [search, setSearch] = useState('');
  const [ownerFilter, setOwnerFilter] = useState<'all' | 'me'>('all');
  const [lifecycleFilter, setLifecycleFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [inspectedContact, setInspectedContact] = useState<Contact | null>(null);
  const [showOptionalB2b, setShowOptionalB2b] = useState(showB2bFields);
  const [matchBanner, setMatchBanner] = useState<string | null>(null);

  // Form (B2C-first)
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [whatsappUsername, setWhatsappUsername] = useState('');
  const [email, setEmail] = useState('');
  const [interest, setInterest] = useState('');
  const [instagramHandle, setInstagramHandle] = useState('');
  const [city, setCity] = useState('');
  const [documentId, setDocumentId] = useState('');
  const [source, setSource] = useState<LeadSource>('META');
  const [utmCampaign, setUtmCampaign] = useState('');

  // Optional B2B fields
  const [companyId, setCompanyId] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [buyingRole, setBuyingRole] = useState<BuyingRole>('other');
  const [formError, setFormError] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: [
      'contacts',
      {
        q: search,
        owner_id: ownerFilter,
        lifecycle_stage: lifecycleFilter,
        source: sourceFilter,
      },
    ],
    queryFn: () =>
      apiClient.getContacts({
        q: search || undefined,
        owner_id: ownerFilter === 'me' ? 'me' : undefined,
        lifecycle_stage: lifecycleFilter || undefined,
        source: sourceFilter || undefined,
        page_size: 100,
      }),
  });

  const handleExportCsv = () => {
    const list = data?.contacts ?? [];
    if (list.length === 0) return;
    const esc = (v: string | null | undefined) =>
      `"${String(v ?? '').replace(/"/g, '""')}"`;
    const headers = [
      'Nombre',
      'Apellido',
      'WhatsApp / Telefono',
      'Usuario WhatsApp',
      'Correo',
      'Etapa',
      'Origen',
      'Interes',
      'Ciudad',
      'Instagram',
      'Empresa',
    ];
    const csvLines = [
      headers.join(','),
      ...list.map((c) => {
        const waDisp = getContactWhatsAppDisplay(c, activeTenant?.currency);
        return [
          esc(c.first_name),
          esc(c.last_name),
          esc(waDisp.kind === 'phone' ? waDisp.label : waDisp.label || c.phone),
          esc(c.whatsapp_username ? `@${c.whatsapp_username}` : ''),
          esc(c.email),
          esc(c.lifecycle_stage),
          esc(c.source),
          esc(c.interest),
          esc(c.city),
          esc(c.instagram_handle),
          esc(c.company_name),
        ].join(',');
      }),
    ];
    const blob = new Blob(['\uFEFF' + csvLines.join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `contactos-enton-suite-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast({
      title: 'CSV exportado',
      description: `${list.length} contactos descargados.`,
    });
  };

  const { data: workspaceConfig } = useQuery({
    queryKey: ['workspace-config'],
    queryFn: apiClient.getWorkspaceConfig,
  });

  const canExportCsv = workspaceConfig?.can_export_csv ?? true;
  const repRestricted = workspaceConfig?.rep_restricted ?? false;

  const { data: companiesData } = useQuery({
    queryKey: ['companies-options'],
    queryFn: () => apiClient.getCompanies({ page_size: 100 }),
    enabled: showB2bFields || showOptionalB2b,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiClient.createContact({
        first_name: firstName,
        last_name: lastName,
        phone: phone || null,
        whatsapp_username: whatsappUsername || null,
        email: email || null,
        interest: interest || null,
        instagram_handle: instagramHandle || null,
        city: city || null,
        document_id: documentId || null,
        source,
        utm_campaign: utmCampaign || null,
        company_id: companyId || null,
        job_title: jobTitle || null,
        buying_role: buyingRole,
        auto_match_company: showB2bFields,
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['contacts'] });
      qc.invalidateQueries({ queryKey: ['companies'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      toast({
        title: 'Contacto registrado',
        description: `${firstName} ${lastName}`.trim(),
      });
      setCreateOpen(false);
      setFirstName('');
      setLastName('');
      setPhone('');
      setWhatsappUsername('');
      setEmail('');
      setInterest('');
      setInstagramHandle('');
      setCity('');
      setDocumentId('');
      setUtmCampaign('');
      setCompanyId('');
      setJobTitle('');
      setFormError(null);
      if (res.auto_matched_company && res.contact.company_name) {
        setMatchBanner(
          `Contacto vinculado automáticamente a "${res.contact.company_name}" por su dominio de correo.`
        );
        window.setTimeout(() => setMatchBanner(null), 5000);
      }
    },
    onError: (err: Error) => setFormError(err.message),
  });

  const columns = useMemo<ColumnDef<Contact, unknown>[]>(() => {
    const base: ColumnDef<Contact, unknown>[] = [
      columnHelper.accessor('first_name', {
        header: 'Cliente / Lead',
        cell: (info) => {
          const row = info.row.original;
          return (
            <Link to={`/contacts/${row.id}`} className="group block">
              <p className="font-semibold text-slate-100 group-hover:text-indigo-400">
                {row.first_name} {row.last_name}
              </p>
              <p className="text-[11px] text-slate-400 truncate max-w-[260px]">
                {row.interest ||
                  row.job_title ||
                  row.instagram_handle ||
                  row.email ||
                  'Sin detalle'}
              </p>
            </Link>
          );
        },
      }) as ColumnDef<Contact, unknown>,
      columnHelper.accessor('phone', {
        header: 'WhatsApp / Teléfono',
        cell: (info) => {
          const row = info.row.original;
          const waDisp = getContactWhatsAppDisplay(row, activeTenant?.currency);
          return waDisp.canOpenWhatsApp ? (
            <div className="flex items-center gap-2">
              <ContactWhatsAppButton
                contactId={row.id}
                phone={row.phone}
                whatsappUsername={row.whatsapp_username}
                whatsappBsuid={row.whatsapp_bsuid}
                variant="pill"
                showSecondaryUsername
              />
            </div>
          ) : (
            <span className="text-slate-500">{row.email || '—'}</span>
          );
        },
      }) as ColumnDef<Contact, unknown>,
      ...(showB2bFields
        ? [
            columnHelper.accessor('company_name', {
              header: 'Empresa (B2B)',
              cell: (info) => {
                const row = info.row.original;
                const roleMeta = BUYING_ROLE_META[row.buying_role];
                return row.company_id && row.company_name ? (
                  <div>
                    <Link
                      to={`/companies/${row.company_id}`}
                      className="inline-flex items-center gap-1 text-indigo-300 hover:underline"
                    >
                      <Building2 className="h-3 w-3" />
                      {row.company_name}
                    </Link>
                    {row.buying_role !== 'other' && (
                      <p className="text-[10px] text-slate-500 mt-0.5">
                        {roleMeta.label}
                      </p>
                    )}
                  </div>
                ) : (
                  <span className="text-slate-500 text-[11px]">
                    Consumidor final
                  </span>
                );
              },
            }) as ColumnDef<Contact, unknown>,
          ]
        : []),
      columnHelper.accessor('lifecycle_stage', {
        header: 'Etapa',
        cell: (info) => {
          const meta = LIFECYCLE_META[info.getValue()];
          return (
            <span
              className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold border ${meta.className}`}
            >
              {meta.label}
            </span>
          );
        },
      }) as ColumnDef<Contact, unknown>,
      columnHelper.accessor('source', {
        header: 'Origen / Canal',
        cell: (info) => (
          <div>
            <p className="text-slate-200">
              {SOURCE_LABELS[info.getValue()] ?? info.getValue()}
            </p>
            {info.row.original.utm_campaign && (
              <p className="text-[10px] text-slate-500 truncate max-w-[140px]">
                {info.row.original.utm_campaign}
              </p>
            )}
          </div>
        ),
      }) as ColumnDef<Contact, unknown>,
      columnHelper.accessor('won_revenue_cents', {
        header: 'Ventas / Compras',
        cell: (info) => {
          const row = info.row.original;
          const won = Number(row.won_revenue_cents ?? 0);
          const openCount = Number(row.open_deals_count ?? 0);
          return (
            <div>
              {won > 0 ? (
                <p className="font-semibold text-emerald-400">
                  {formatMoneyFromCents(won, activeTenant?.currency || 'USD')}
                </p>
              ) : (
                <p className="text-slate-500">$0</p>
              )}
              {openCount > 0 && (
                <p className="text-[10px] text-indigo-300">
                  {openCount} en embudo
                </p>
              )}
            </div>
          );
        },
      }) as ColumnDef<Contact, unknown>,
    ];

    return base;
  }, [showB2bFields, activeTenant?.currency]);

  const table = useReactTable({
    data: data?.contacts ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-100">
            Contactos y Clientes
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            {showB2bFields
              ? 'Gestiona leads B2C y contactos corporativos con seguimiento por WhatsApp y atribución de origen.'
              : 'Tu cartera de leads y clientes B2C con WhatsApp en 1 clic, interés y origen de pauta.'}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs font-medium text-slate-200"
          >
            <Upload className="h-3.5 w-3.5" />
            Importar CSV
          </button>
          {canExportCsv && (
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={(data?.contacts.length ?? 0) === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs font-medium text-slate-200 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setShowOptionalB2b(businessModel === 'B2B');
              setCreateOpen(true);
            }}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
          >
            <Plus className="h-4 w-4" />
            Nuevo contacto
          </button>
        </div>
      </div>

      {matchBanner && (
        <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2">
          <Sparkles className="h-4 w-4 shrink-0" />
          {matchBanner}
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-3">
        {!repRestricted && (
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
              Mis leads
            </button>
          </div>
        )}
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nombre, WhatsApp, @instagram, DNI, correo o producto de interés..."
            className="w-full pl-10 pr-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>
        <select
          value={lifecycleFilter}
          onChange={(e) =>
            setLifecycleFilter(e.target.value as LifecycleStage | '')
          }
          className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
        >
          <option value="">Todas las etapas</option>
          <option value="lead">Lead</option>
          <option value="qualified">Calificado</option>
          <option value="customer">Cliente</option>
          <option value="inactive">Inactivo</option>
        </select>
        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
        >
          <option value="">Todos los canales</option>
          {(Object.keys(SOURCE_LABELS) as LeadSource[]).map((k) => (
            <option key={k} value={k}>
              {SOURCE_LABELS[k]}
            </option>
          ))}
        </select>
      </div>

      <div className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 overflow-hidden">
        {isLoading ? (
          <div className="p-4">
            <PanelSkeleton rows={6} />
          </div>
        ) : table.getRowModel().rows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              compact
              icon={<Users className="h-5 w-5" />}
              title="Sin contactos encontrados"
              description="Ajusta tus filtros o registra un nuevo lead para iniciar seguimiento comercial."
              action={
                <button
                  type="button"
                  onClick={() => {
                    setShowOptionalB2b(businessModel === 'B2B');
                    setCreateOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Nuevo contacto
                </button>
              }
            />
          </div>
        ) : (
          <>
            {/* Tabla Desktop */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/70 border-b border-slate-800 text-slate-400 uppercase text-[11px]">
                  {table.getHeaderGroups().map((hg) => (
                    <tr key={hg.id}>
                      {hg.headers.map((header) => (
                        <th
                          key={header.id}
                          onClick={header.column.getToggleSortingHandler()}
                          className="px-4 py-3 cursor-pointer select-none hover:text-slate-200"
                        >
                          <span className="inline-flex items-center gap-1">
                            {flexRender(
                              header.column.columnDef.header,
                              header.getContext()
                            )}
                            <ArrowUpDown className="h-3 w-3 opacity-50" />
                          </span>
                        </th>
                      ))}
                      <th className="px-3 py-3 text-right">Vista</th>
                    </tr>
                  ))}
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {table.getRowModel().rows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-800/35">
                      {row.getVisibleCells().map((cell) => (
                        <td key={cell.id} className="px-4 py-3">
                          {flexRender(
                            cell.column.columnDef.cell,
                            cell.getContext()
                          )}
                        </td>
                      ))}
                      <td className="px-3 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setInspectedContact(row.original)}
                          aria-label={`Vista rápida de ${row.original.first_name} ${row.original.last_name}`}
                          title="Vista rápida lateral"
                          className="h-7 w-7 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-indigo-300 hover:bg-indigo-500/15 transition-colors"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Tarjetas Mobile-First (paridad EntonGrowth 14_movil_ganancias_tarjetas.png) */}
            <div className="md:hidden divide-y divide-slate-800/80">
              {(data?.contacts ?? []).map((c) => {
                const meta = LIFECYCLE_META[c.lifecycle_stage];
                const waDisp = getContactWhatsAppDisplay(c, activeTenant?.currency);
                const won = Number(c.won_revenue_cents ?? 0);
                return (
                  <div key={c.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Link
                          to={`/contacts/${c.id}`}
                          className="text-sm font-semibold text-slate-100 hover:text-indigo-400 truncate block"
                        >
                          {c.first_name} {c.last_name}
                        </Link>
                        <p className="text-[11px] text-slate-400 truncate mt-0.5">
                          {c.interest || c.company_name || c.email || 'Lead comercial'}
                        </p>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${meta.className}`}
                      >
                        {meta.label}
                      </span>
                    </div>

                    {waDisp.canOpenWhatsApp && (
                      <div>
                        <ContactWhatsAppButton
                          contactId={c.id}
                          phone={c.phone}
                          whatsappUsername={c.whatsapp_username}
                          whatsappBsuid={c.whatsapp_bsuid}
                          variant="pill"
                          showSecondaryUsername
                        />
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span className="truncate">
                        {SOURCE_LABELS[c.source] ?? c.source}
                        {c.city ? ` · ${c.city}` : ''}
                      </span>
                      <span className="font-semibold tabular-nums text-emerald-400 shrink-0">
                        {won > 0
                          ? formatMoneyFromCents(
                              won,
                              activeTenant?.currency || 'USD'
                            )
                          : `${c.open_deals_count ?? 0} en embudo`}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setInspectedContact(c)}
                        className="flex-1 h-9 inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-950/90 border border-slate-800 text-xs font-medium text-slate-200"
                      >
                        <Eye className="h-3.5 w-3.5 text-indigo-400" />
                        Vista rápida
                      </button>
                      {waDisp.canOpenWhatsApp && (
                        <ContactWhatsAppButton
                          contactId={c.id}
                          phone={c.phone}
                          whatsappUsername={c.whatsapp_username}
                          whatsappBsuid={c.whatsapp_bsuid}
                          variant="outline"
                          label="Chat CRM"
                          ariaLabel={`Abrir conversación CRM de ${c.first_name}`}
                          className="h-9"
                        />
                      )}
                      <Link
                        to={`/contacts/${c.id}`}
                        aria-label={`Abrir ficha de ${c.first_name}`}
                        className="h-9 w-9 inline-flex items-center justify-center rounded-lg bg-indigo-600 text-white"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Sheet de Vista Rápida de Contacto (patrón Twenty CRM) */}
      <Sheet
        open={Boolean(inspectedContact)}
        onClose={() => setInspectedContact(null)}
        title={
          inspectedContact
            ? `${inspectedContact.first_name} ${inspectedContact.last_name}`.trim()
            : ''
        }
        subtitle={
          inspectedContact?.interest ||
          inspectedContact?.company_name ||
          'Ficha rápida de contacto'
        }
        footer={
          inspectedContact && (
            <div className="flex items-center gap-2">
              <ContactWhatsAppButton
                contactId={inspectedContact.id}
                phone={inspectedContact.phone}
                whatsappUsername={inspectedContact.whatsapp_username}
                whatsappBsuid={inspectedContact.whatsapp_bsuid}
                variant="solid"
                label="Abrir chat en CRM"
                className="flex-1 py-2.5 rounded-lg"
                onOpened={() => setInspectedContact(null)}
              />
              <Link
                to={`/contacts/${inspectedContact.id}`}
                onClick={() => setInspectedContact(null)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
              >
                Abrir ficha completa
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </div>
          )
        }
      >
        {inspectedContact && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${
                  LIFECYCLE_META[inspectedContact.lifecycle_stage].className
                }`}
              >
                {LIFECYCLE_META[inspectedContact.lifecycle_stage].label}
              </span>
              <span className="text-xs text-slate-400">
                Origen:{' '}
                <strong className="text-slate-200">
                  {SOURCE_LABELS[inspectedContact.source] ??
                    inspectedContact.source}
                </strong>
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800">
                <p className="text-[11px] text-slate-400">Compras ganadas</p>
                <p className="text-base font-bold tabular-nums text-emerald-400 mt-0.5">
                  {formatMoneyFromCents(
                    inspectedContact.won_revenue_cents ?? 0,
                    activeTenant?.currency || 'USD'
                  )}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800">
                <p className="text-[11px] text-slate-400">En embudo</p>
                <p className="text-base font-bold tabular-nums text-slate-100 mt-0.5">
                  {inspectedContact.open_deals_count ?? 0} negocios
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-slate-950/60 border border-slate-800 divide-y divide-slate-800/80 text-xs">
              {(() => {
                const waDisp = getContactWhatsAppDisplay(
                  inspectedContact,
                  activeTenant?.currency
                );
                if (!waDisp.canOpenWhatsApp) return null;
                return (
                  <div className="p-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Phone className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                      <div className="min-w-0">
                        <ContactWhatsAppButton
                          contactId={inspectedContact.id}
                          phone={inspectedContact.phone}
                          whatsappUsername={inspectedContact.whatsapp_username}
                          whatsappBsuid={inspectedContact.whatsapp_bsuid}
                          variant="inline"
                          onOpened={() => setInspectedContact(null)}
                        />
                        {waDisp.secondary && (
                          <p className="text-[11px] text-slate-400 truncate">
                            Usuario WA: {waDisp.secondary}
                          </p>
                        )}
                        {waDisp.kind === 'bsuid' && waDisp.fullBsuid && (
                          <p className="text-[10px] text-slate-500 font-mono truncate">
                            ID Meta: {waDisp.fullBsuid}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}
              {inspectedContact.email && (
                <div className="p-3 flex items-center gap-2.5">
                  <Mail className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                  <span className="text-slate-200 truncate">
                    {inspectedContact.email}
                  </span>
                </div>
              )}
              {inspectedContact.city && (
                <div className="p-3 flex items-center gap-2.5">
                  <MapPin className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                  <span className="text-slate-200">{inspectedContact.city}</span>
                </div>
              )}
              {inspectedContact.instagram_handle && (
                <div className="p-3 flex items-center gap-2.5">
                  <Sparkles className="h-3.5 w-3.5 text-pink-400 shrink-0" />
                  <span className="text-slate-200">
                    {inspectedContact.instagram_handle}
                  </span>
                </div>
              )}
              {inspectedContact.company_name && (
                <div className="p-3 flex items-center gap-2.5">
                  <Building2 className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                  <span className="text-slate-200">
                    {inspectedContact.company_name}
                  </span>
                </div>
              )}
            </div>

            {inspectedContact.utm_campaign && (
              <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/25 text-xs">
                <p className="text-[10px] uppercase tracking-wider text-indigo-300 font-semibold">
                  Atribución de campaña
                </p>
                <p className="text-slate-200 mt-0.5">
                  {inspectedContact.utm_campaign}
                </p>
              </div>
            )}
          </div>
        )}
      </Sheet>

      {/* Modal Nuevo Contacto (B2C-first + B2B opcional) */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Nuevo Contacto / Lead"
        subtitle="Registra rápidamente un lead o cliente final. Los datos de empresa son opcionales."
        size="lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Nombre *</label>
              <input
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="Ej. Gabriela"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Apellido</label>
              <input
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="Ej. Torres"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                WhatsApp / Teléfono (con código de país)
              </label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+51 987 654 321"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Usuario de WhatsApp (opcional)
              </label>
              <input
                value={whatsappUsername}
                onChange={(e) => setWhatsappUsername(e.target.value)}
                placeholder="@usuario_whatsapp"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Correo electrónico (opcional)
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="cliente@gmail.com"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">
              ¿Qué producto o servicio consultó? (Interés)
            </label>
            <input
              value={interest}
              onChange={(e) => setInterest(e.target.value)}
              placeholder="Ej. Kit Rutina Glow, Evaluación Ortodoncia, Plan Mensual..."
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Canal / Origen
              </label>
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
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Instagram / Usuario
              </label>
              <input
                value={instagramHandle}
                onChange={(e) => setInstagramHandle(e.target.value)}
                placeholder="@usuario"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Ciudad
              </label>
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Lima, Arequipa..."
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                DNI / Documento (opcional)
              </label>
              <input
                value={documentId}
                onChange={(e) => setDocumentId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Campaña / Anuncio (UTM)
              </label>
              <input
                value={utmCampaign}
                onChange={(e) => setUtmCampaign(e.target.value)}
                placeholder="meta_dic_promo"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
          </div>

          {/* Bloque opcional B2B */}
          <div className="rounded-xl border border-slate-800/90 bg-slate-950/50 p-3">
            <button
              type="button"
              onClick={() => setShowOptionalB2b((prev) => !prev)}
              className="w-full flex items-center justify-between text-xs font-medium text-slate-300"
            >
              <span className="inline-flex items-center gap-1.5">
                <Building2 className="h-3.5 w-3.5 text-indigo-400" />
                Datos corporativos / B2B (opcional)
              </span>
              {showOptionalB2b ? (
                <ChevronDown className="h-4 w-4 text-slate-400" />
              ) : (
                <ChevronRight className="h-4 w-4 text-slate-400" />
              )}
            </button>

            {showOptionalB2b && (
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Empresa
                  </label>
                  <select
                    value={companyId}
                    onChange={(e) => setCompanyId(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  >
                    <option value="">Sin empresa (persona natural)</option>
                    {(companiesData?.companies ?? []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Cargo
                  </label>
                  <input
                    value={jobTitle}
                    onChange={(e) => setJobTitle(e.target.value)}
                    placeholder="Ej. Gerente"
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Rol de compra
                  </label>
                  <select
                    value={buyingRole}
                    onChange={(e) => setBuyingRole(e.target.value as BuyingRole)}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  >
                    <option value="other">Contacto</option>
                    <option value="decision_maker">Decisor</option>
                    <option value="champion">Campeón</option>
                    <option value="procurement">Compras</option>
                    <option value="influencer">Influenciador</option>
                  </select>
                </div>
              </div>
            )}
          </div>

          {formError && <p className="text-xs text-rose-400">{formError}</p>}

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
              Guardar contacto
            </button>
          </div>
        </form>
      </Modal>

      <ImportContactsModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
      />
    </div>
  );
};
