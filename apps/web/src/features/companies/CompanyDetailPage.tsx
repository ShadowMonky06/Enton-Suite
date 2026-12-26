import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Building2,
  Globe,
  Handshake,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { apiClient } from '../../lib/apiClient';
import {
  ACCOUNT_STATUS_META,
  buildWhatsAppHref,
  BUYING_ROLE_META,
  formatDateShort,
  formatMoneyFromCents,
} from '../../lib/formatters';
import { AccountStatus, BuyingRole } from '../../types/api';
import { ActivityTimeline } from '../activities/ActivityTimeline';

export const CompanyDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState<'timeline' | 'contacts' | 'deals'>(
    'timeline'
  );
  const [contactModalOpen, setContactModalOpen] = useState(false);
  const [dealModalOpen, setDealModalOpen] = useState(false);

  // Quick Contact Form
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [buyingRole, setBuyingRole] = useState<BuyingRole>('decision_maker');

  // Quick Deal Form
  const [dealTitle, setDealTitle] = useState('');
  const [dealAmount, setDealAmount] = useState('');
  const [dealContactId, setDealContactId] = useState('');
  const [dealCloseDate, setDealCloseDate] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['company-360', id],
    queryFn: () => apiClient.getCompany360(id!),
    enabled: Boolean(id),
  });

  const statusMutation = useMutation({
    mutationFn: (account_status: AccountStatus) =>
      apiClient.patchCompany(id!, { account_status }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['company-360', id] });
      qc.invalidateQueries({ queryKey: ['companies'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => apiClient.deleteCompany(id!),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['companies'] });
      navigate('/companies');
    },
  });

  const addContactMutation = useMutation({
    mutationFn: () =>
      apiClient.createContact({
        company_id: id!,
        first_name: firstName,
        last_name: lastName,
        email: email || null,
        phone: phone || null,
        job_title: jobTitle || null,
        buying_role: buyingRole,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['company-360', id] });
      qc.invalidateQueries({ queryKey: ['contacts'] });
      setContactModalOpen(false);
      setFirstName('');
      setLastName('');
      setEmail('');
      setPhone('');
      setJobTitle('');
    },
  });

  const addDealMutation = useMutation({
    mutationFn: () =>
      apiClient.createDeal({
        title: dealTitle,
        company_id: id!,
        primary_contact_id: dealContactId || null,
        amount_cents: Math.round((Number(dealAmount) || 0) * 100),
        expected_close_date: dealCloseDate || null,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['company-360', id] });
      qc.invalidateQueries({ queryKey: ['deals'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      setDealModalOpen(false);
      setDealTitle('');
      setDealAmount('');
      setDealContactId('');
      setDealCloseDate('');
    },
  });

  if (isLoading || !data) {
    return (
      <div className="py-12 text-center text-sm text-slate-400">
        Cargando ficha 360° de empresa...
      </div>
    );
  }

  const { company, summary, contacts, deals, timeline, tags } = data;
  const statusMeta = ACCOUNT_STATUS_META[company.account_status];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <Link
          to="/companies"
          className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-100"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Volver a Empresas
        </Link>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setContactModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs font-medium text-slate-200"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Añadir contacto
          </button>
          <button
            type="button"
            onClick={() => setDealModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Nuevo negocio
          </button>
          <button
            type="button"
            onClick={() => {
              if (window.confirm(`¿Archivar la empresa ${company.name}?`)) {
                deleteMutation.mutate();
              }
            }}
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-rose-400 hover:border-rose-500/40"
            title="Archivar empresa"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Cabecera Cuenta B2B */}
      <div className="p-5 rounded-2xl border border-slate-800 bg-slate-900/75 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="flex items-start gap-4">
          <div className="h-14 w-14 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-300 shrink-0">
            <Building2 className="h-7 w-7" />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl font-bold text-slate-100">{company.name}</h1>
              <select
                value={company.account_status}
                onChange={(e) =>
                  statusMutation.mutate(e.target.value as AccountStatus)
                }
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border bg-transparent cursor-pointer ${statusMeta.className}`}
              >
                <option value="prospect" className="bg-slate-900 text-slate-100">
                  Prospecto B2B
                </option>
                <option
                  value="active_client"
                  className="bg-slate-900 text-slate-100"
                >
                  Cliente Activo
                </option>
                <option value="inactive" className="bg-slate-900 text-slate-100">
                  Inactiva
                </option>
                <option value="churned" className="bg-slate-900 text-slate-100">
                  Ex-cliente
                </option>
              </select>
            </div>
            {company.legal_name && (
              <p className="text-xs text-slate-400 mt-0.5">
                {company.legal_name} {company.tax_id ? `· ID Fiscal: ${company.tax_id}` : ''}
              </p>
            )}
            <div className="mt-2 flex items-center gap-4 flex-wrap text-xs text-slate-400">
              {company.domain && (
                <span className="inline-flex items-center gap-1">
                  <Globe className="h-3.5 w-3.5 text-slate-500" />
                  {company.domain}
                </span>
              )}
              {company.phone && (
                <span className="inline-flex items-center gap-1">
                  <Phone className="h-3.5 w-3.5 text-slate-500" />
                  {company.phone}
                </span>
              )}
              {(company.city || company.country) && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5 text-slate-500" />
                  {[company.city, company.country].filter(Boolean).join(', ')}
                </span>
              )}
            </div>
            {tags.length > 0 && (
              <div className="mt-2.5 flex items-center gap-1.5 flex-wrap">
                {tags.map((t) => (
                  <span
                    key={t.id}
                    className="px-2 py-0.5 rounded-full text-[10px] font-semibold border"
                    style={{
                      borderColor: `${t.color}55`,
                      backgroundColor: `${t.color}20`,
                      color: t.color,
                    }}
                  >
                    {t.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Mini KPIs 360 */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 shrink-0 w-full sm:w-auto">
          <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-center">
            <p className="text-[11px] text-slate-400">Contactos</p>
            <p className="text-lg font-bold text-slate-100 mt-0.5">
              {summary.contacts_count}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-center">
            <p className="text-[11px] text-slate-400">Pipeline Abierto</p>
            <p className="text-sm font-bold text-indigo-400 mt-1">
              {formatMoneyFromCents(summary.open_pipeline_cents)}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-center">
            <p className="text-[11px] text-slate-400">Cerrado Ganado</p>
            <p className="text-sm font-bold text-emerald-400 mt-1">
              {formatMoneyFromCents(summary.won_revenue_cents)}
            </p>
          </div>
        </div>
      </div>

      {/* Tabs 360° */}
      <div className="flex items-center gap-1 border-b border-slate-800 pb-2 overflow-x-auto no-scrollbar max-w-full">
        {(
          [
            { key: 'timeline', label: `Timeline Consolidado (${timeline.length})` },
            { key: 'contacts', label: `Contactos (${contacts.length})` },
            { key: 'deals', label: `Negocios (${deals.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              activeTab === tab.key
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'timeline' && (
        <ActivityTimeline
          activities={timeline}
          companyId={company.id}
          invalidateKeys={[['company-360', id]]}
        />
      )}

      {activeTab === 'contacts' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {contacts.length === 0 ? (
            <p className="col-span-full py-10 text-center text-xs text-slate-500 rounded-2xl border border-dashed border-slate-800">
              No hay contactos registrados en esta empresa aún.
            </p>
          ) : (
            contacts.map((ct) => {
              const roleMeta = BUYING_ROLE_META[ct.buying_role];
              const waHref = buildWhatsAppHref(ct.phone);
              return (
                <div
                  key={ct.id}
                  className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Link
                        to={`/contacts/${ct.id}`}
                        className="text-sm font-semibold text-slate-100 hover:text-indigo-400"
                      >
                        {ct.first_name} {ct.last_name}
                      </Link>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${roleMeta.className}`}
                      >
                        {roleMeta.label}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {ct.job_title || 'Sin cargo especificado'}
                    </p>
                    <div className="mt-2 flex items-center gap-3 flex-wrap text-xs text-slate-400">
                      {ct.email && (
                        <a
                          href={`mailto:${ct.email}`}
                          className="inline-flex items-center gap-1 hover:text-slate-200"
                        >
                          <Mail className="h-3.5 w-3.5" />
                          {ct.email}
                        </a>
                      )}
                      {waHref && (
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          WhatsApp
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {activeTab === 'deals' && (
        <div className="space-y-2.5">
          {deals.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500 rounded-2xl border border-dashed border-slate-800">
              Esta cuenta aún no tiene negocios en el pipeline.
            </p>
          ) : (
            deals.map((dl) => (
              <Link
                key={dl.id}
                to={`/deals/${dl.id}`}
                className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70 hover:border-indigo-500/40 flex items-center justify-between gap-4 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Handshake className="h-5 w-5 text-indigo-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-100 truncate">
                      {dl.title}
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {dl.stage_name} ({dl.probability_pct ?? 0}%) · Contacto:{' '}
                      {dl.primary_contact_name?.trim() || 'No asignado'} · Cierre:{' '}
                      {formatDateShort(dl.expected_close_date)}
                    </p>
                  </div>
                </div>
                <span className="text-sm font-bold text-emerald-400 shrink-0">
                  {formatMoneyFromCents(dl.amount_cents, dl.currency)}
                </span>
              </Link>
            ))
          )}
        </div>
      )}

      {/* Modal Añadir Contacto */}
      <Modal
        open={contactModalOpen}
        onClose={() => setContactModalOpen(false)}
        title={`Añadir contacto a ${company.name}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            addContactMutation.mutate();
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
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Apellido</label>
              <input
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Cargo</label>
              <input
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                placeholder="Ej. CTO, Jefe de Compras"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Rol de compra B2B
              </label>
              <select
                value={buyingRole}
                onChange={(e) => setBuyingRole(e.target.value as BuyingRole)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              >
                <option value="decision_maker">Decisor</option>
                <option value="champion">Campeón interno</option>
                <option value="procurement">Compras / Legal</option>
                <option value="influencer">Influenciador</option>
                <option value="end_user">Usuario Final</option>
                <option value="other">Otro</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Correo</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Teléfono / WhatsApp
              </label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setContactModalOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={addContactMutation.isPending}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              Guardar contacto
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Nuevo Negocio */}
      <Modal
        open={dealModalOpen}
        onClose={() => setDealModalOpen(false)}
        title={`Nuevo negocio para ${company.name}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            addDealMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Título del negocio *
            </label>
            <input
              required
              value={dealTitle}
              onChange={(e) => setDealTitle(e.target.value)}
              placeholder="Ej. Licencia Corporativa Anual"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Monto estimado (USD)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={dealAmount}
                onChange={(e) => setDealAmount(e.target.value)}
                placeholder="15000"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Fecha estimada de cierre
              </label>
              <input
                type="date"
                value={dealCloseDate}
                onChange={(e) => setDealCloseDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
          </div>
          {contacts.length > 0 && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Contacto principal
              </label>
              <select
                value={dealContactId}
                onChange={(e) => setDealContactId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              >
                <option value="">Seleccionar contacto...</option>
                {contacts.map((ct) => (
                  <option key={ct.id} value={ct.id}>
                    {ct.first_name} {ct.last_name} ({ct.job_title || 'Contacto'})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setDealModalOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={addDealMutation.isPending}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              Crear negocio
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
