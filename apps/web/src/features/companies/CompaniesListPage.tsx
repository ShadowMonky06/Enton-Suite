import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  SortingState,
  useReactTable,
} from '@tanstack/react-table';
import { ArrowUpDown, Building2, Globe, Plus, Search } from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { apiClient } from '../../lib/apiClient';
import {
  ACCOUNT_STATUS_META,
  formatMoneyFromCents,
} from '../../lib/formatters';
import { AccountStatus, Company, CompanySize } from '../../types/api';

const columnHelper = createColumnHelper<Company>();

export const CompaniesListPage: React.FC = () => {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [createOpen, setCreateOpen] = useState(false);

  // Form state
  const [name, setName] = useState('');
  const [legalName, setLegalName] = useState('');
  const [taxId, setTaxId] = useState('');
  const [domain, setDomain] = useState('');
  const [industry, setIndustry] = useState('Servicios B2B');
  const [companySize, setCompanySize] = useState<CompanySize>('11-50');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [country, setCountry] = useState('Perú');
  const [accountStatus, setAccountStatus] = useState<AccountStatus>('prospect');

  const { data, isLoading } = useQuery({
    queryKey: ['companies', { q: search, account_status: statusFilter }],
    queryFn: () =>
      apiClient.getCompanies({
        q: search || undefined,
        account_status: statusFilter || undefined,
        page_size: 100,
      }),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiClient.createCompany({
        name,
        legal_name: legalName || null,
        tax_id: taxId || null,
        domain: domain || null,
        industry,
        company_size: companySize,
        phone: phone || null,
        city: city || null,
        country: country || null,
        account_status: accountStatus,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['companies'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      setCreateOpen(false);
      setName('');
      setLegalName('');
      setTaxId('');
      setDomain('');
      setPhone('');
      setCity('');
    },
  });

  const columns = useMemo(
    () => [
      columnHelper.accessor('name', {
        header: 'Empresa / Cuenta',
        cell: (info) => {
          const row = info.row.original;
          return (
            <Link
              to={`/companies/${row.id}`}
              className="group flex items-center gap-2.5"
            >
              <div className="h-8 w-8 rounded-lg bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-300 shrink-0">
                <Building2 className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="font-semibold text-slate-100 group-hover:text-indigo-400 transition-colors truncate">
                  {row.name}
                </p>
                <p className="text-[11px] text-slate-400 truncate flex items-center gap-1">
                  {row.domain ? (
                    <>
                      <Globe className="h-3 w-3 shrink-0" />
                      {row.domain}
                    </>
                  ) : (
                    row.tax_id || row.industry
                  )}
                </p>
              </div>
            </Link>
          );
        },
      }),
      columnHelper.accessor('industry', {
        header: 'Industria / Tamaño',
        cell: (info) => (
          <div>
            <p className="text-slate-200">{info.getValue()}</p>
            <p className="text-[11px] text-slate-500">
              {info.row.original.company_size} colaboradores
            </p>
          </div>
        ),
      }),
      columnHelper.accessor('account_status', {
        header: 'Estado',
        cell: (info) => {
          const meta = ACCOUNT_STATUS_META[info.getValue()];
          return (
            <span
              className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold border ${meta.className}`}
            >
              {meta.label}
            </span>
          );
        },
      }),
      columnHelper.accessor('contacts_count', {
        header: 'Contactos',
        cell: (info) => (
          <span className="text-slate-300 font-medium">
            {info.getValue() ?? 0}
          </span>
        ),
      }),
      columnHelper.accessor('open_pipeline_cents', {
        header: 'Pipeline Abierto',
        cell: (info) => (
          <span className="font-semibold text-emerald-400">
            {formatMoneyFromCents(info.getValue(), 'USD')}
          </span>
        ),
      }),
      columnHelper.accessor('owner_name', {
        header: 'Ejecutivo',
        cell: (info) => (
          <span className="text-slate-300">{info.getValue() || 'Sin asignar'}</span>
        ),
      }),
    ],
    []
  );

  const table = useReactTable({
    data: data?.companies ?? [],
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
          <h1 className="text-xl font-bold text-slate-100">Empresas B2B</h1>
          <p className="text-xs text-slate-400 mt-1">
            Directorio maestro de cuentas corporativas, decisores y pipeline por cuenta.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
        >
          <Plus className="h-4 w-4" />
          Nueva empresa
        </button>
      </div>

      {/* Filtros */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar por nombre, razón social, dominio o RUC/NIT..."
            className="w-full pl-10 pr-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
        >
          <option value="">Todos los estados</option>
          <option value="prospect">Prospecto B2B</option>
          <option value="active_client">Cliente Activo</option>
          <option value="inactive">Inactiva</option>
          <option value="churned">Ex-cliente</option>
        </select>
      </div>

      {/* Tabla TanStack */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 overflow-hidden">
        <div className="overflow-x-auto">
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
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                    Cargando empresas B2B...
                  </td>
                </tr>
              ) : table.getRowModel().rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    No se encontraron empresas con estos filtros.
                  </td>
                </tr>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <tr
                    key={row.id}
                    className="hover:bg-slate-800/35 transition-colors"
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="px-4 py-3">
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext()
                        )}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Crear Empresa */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Nueva Empresa B2B"
        subtitle="Registrar dominio corporativo permite auto-asociar futuros contactos por correo."
        size="lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Nombre comercial *
              </label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej. Corporación Andina"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Razón social
              </label>
              <input
                value={legalName}
                onChange={(e) => setLegalName(e.target.value)}
                placeholder="Corporación Andina S.A.C."
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Dominio web
              </label>
              <input
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="empresa.com"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                RUC / NIT / RFC
              </label>
              <input
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Teléfono central
              </label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+51 1 ..."
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Industria
              </label>
              <input
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Tamaño
              </label>
              <select
                value={companySize}
                onChange={(e) => setCompanySize(e.target.value as CompanySize)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              >
                <option value="1-10">1-10</option>
                <option value="11-50">11-50</option>
                <option value="51-200">51-200</option>
                <option value="201-500">201-500</option>
                <option value="500+">500+</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Estado cuenta
              </label>
              <select
                value={accountStatus}
                onChange={(e) =>
                  setAccountStatus(e.target.value as AccountStatus)
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              >
                <option value="prospect">Prospecto B2B</option>
                <option value="active_client">Cliente Activo</option>
                <option value="inactive">Inactiva</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">País</label>
              <input
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Ciudad</label>
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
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
              {createMutation.isPending ? 'Guardando...' : 'Crear empresa'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
