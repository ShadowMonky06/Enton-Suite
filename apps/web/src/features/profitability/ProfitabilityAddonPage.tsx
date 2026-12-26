import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Building2,
  Megaphone,
  Package,
  PieChart,
  Receipt,
  Settings2,
  Tag,
  Truck,
  Wallet,
} from 'lucide-react';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../lib/apiClient';
import {
  getTenantEnabledModules,
  isGrowthStandaloneTenant,
} from '../../lib/modules';
import { ProfitabilityTaxConfig } from '../../types/api';
import { CommissionsPanel } from './CommissionsPanel';
import { FixedExpensesModal } from './FixedExpensesModal';
import { FulfillmentQueueView } from './FulfillmentQueueView';
import { OfferProfitabilityView } from './OfferProfitabilityView';
import { OffersBuilderView } from './OffersBuilderView';
import { ProductsVariantsView } from './ProductsVariantsView';
import { RepurchaseBroadcastsView } from './RepurchaseBroadcastsView';
import { TaxConfigModal } from './TaxConfigModal';

type ProfitabilityTab =
  | 'overview'
  | 'offers'
  | 'products'
  | 'fulfillment'
  | 'repurchase'
  | 'commissions';

const DEFAULT_TAX_CONFIG: ProfitabilityTaxConfig = {
  tax_regime: 'MYPE',
  igv_rate_pct: 18,
  prices_include_igv: true,
  costs_include_igv: true,
  tax_configured: false,
  require_offer_on_won: true,
  niche_preset: 'fashion',
  manual_ad_spend_cents: 0,
  auto_deliver_on_won: true,
  capi_purchase_trigger: 'on_won',
};

/**
 * Módulo unificado «Rentabilidad» dentro de Enton Suite (MVP de 3 pantallas):
 * 1. Rentabilidad por Oferta (/profitability)
 * 2. Ofertas (/profitability/offers)
 * 3. Productos y Variantes por SKU (/profitability/products)
 */
export const ProfitabilityAddonPage: React.FC<{ embeddedInGrowth?: boolean }> = ({
  embeddedInGrowth = false,
}) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, activeTenant } = useAuth();
  const canManage =
    user?.role === 'AGENCY_ADMIN' || user?.role === 'CLIENT_OWNER';
  const growthActive = getTenantEnabledModules(activeTenant).has('growth');
  const isGrowthStandalone = isGrowthStandaloneTenant(activeTenant);

  const [embeddedTab, setEmbeddedTab] = useState<ProfitabilityTab>('overview');
  const [taxModalOpen, setTaxModalOpen] = useState(false);
  const [expensesModalOpen, setExpensesModalOpen] = useState(false);

  const rawActiveTab: ProfitabilityTab = embeddedInGrowth
    ? embeddedTab
    : location.pathname.includes('/profitability/products')
      ? 'products'
      : location.pathname.includes('/profitability/offers')
        ? 'offers'
        : location.pathname.includes('/profitability/fulfillment')
          ? 'fulfillment'
          : location.pathname.includes('/profitability/repurchase')
            ? 'repurchase'
            : location.pathname.includes('/profitability/commissions')
              ? 'commissions'
              : 'overview';

  // Privacidad estricta: CLIENT_MEMBER solo accede a sus Entregas y Mis Comisiones (cero COGS, márgenes ni IGV)
  const activeTab: ProfitabilityTab =
    !canManage &&
    rawActiveTab !== 'fulfillment' &&
    rawActiveTab !== 'commissions'
      ? 'commissions'
      : rawActiveTab;

  const switchTab = (tab: ProfitabilityTab) => {
    if (embeddedInGrowth) {
      setEmbeddedTab(tab);
      return;
    }
    if (tab === 'overview') navigate('/profitability');
    else if (tab === 'offers') navigate('/profitability/offers');
    else if (tab === 'fulfillment') navigate('/profitability/fulfillment');
    else if (tab === 'repurchase') navigate('/profitability/repurchase');
    else if (tab === 'commissions') navigate('/profitability/commissions');
    else navigate('/profitability/products');
  };

  const { data: cfgData } = useQuery({
    queryKey: ['profitability-config'],
    queryFn: apiClient.getProfitabilityConfig,
  });

  const { data: fulfillCountsData } = useQuery({
    queryKey: ['profitability-fulfillment', 'all', ''],
    queryFn: () => apiClient.getProfitabilityFulfillment({ status: 'all' }),
    enabled: !isGrowthStandalone,
    staleTime: 30_000,
  });
  const pendingShipBadge =
    (fulfillCountsData?.counts.pending ?? 0) +
    (fulfillCountsData?.counts.shipped ?? 0);

  const { data: commBadgeData } = useQuery({
    queryKey: ['commissions-summary', new Date().toISOString().slice(0, 7)],
    queryFn: () =>
      apiClient.getCommissionsSummary(new Date().toISOString().slice(0, 7)),
    enabled: !isGrowthStandalone,
    staleTime: 30_000,
  });
  const readySettleBadge = commBadgeData?.totals.reps_ready_to_settle ?? 0;

  const currency = cfgData?.currency || activeTenant?.currency || 'PEN';
  const taxConfig = cfgData?.config ?? DEFAULT_TAX_CONFIG;

  return (
    <div className="space-y-5">
      {/* Cabecera unificada del módulo Rentabilidad */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-lg sm:text-xl font-semibold text-slate-100 tracking-tight">
              {!canManage
                ? 'Entregas y Mis Comisiones'
                : embeddedInGrowth
                  ? 'Rentabilidad por Oferta y Productos'
                  : 'Rentabilidad'}
            </h1>
            {canManage && (
              <StatusBadge
                label={`${taxConfig.tax_regime}${
                  taxConfig.igv_rate_pct > 0 &&
                  taxConfig.tax_regime !== 'NRUS' &&
                  taxConfig.tax_regime !== 'EXEMPT'
                    ? ` · IGV ${taxConfig.igv_rate_pct}%`
                    : ' · Sin IGV'
                }`}
                variant="amber"
              />
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {canManage ? (
              <>
                Costo real por variante SKU, 5 modalidades de oferta (incl. Pack Libre), IGV desde el día 1 y{' '}
                <strong className="text-emerald-400">CPA Máximo por Oferta</strong>.
              </>
            ) : (
              'Seguimiento de tus entregas COD asignadas, metas y liquidación de tus comisiones.'
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => setExpensesModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-indigo-500/40 text-xs font-medium text-slate-200 transition-colors"
              >
                <Building2 className="h-3.5 w-3.5 text-indigo-400" />
                Gastos Fijos
              </button>
              <button
                type="button"
                onClick={() => setTaxModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-indigo-500/40 text-xs font-medium text-slate-200 transition-colors"
              >
                <Receipt className="h-3.5 w-3.5 text-amber-400" />
                Régimen e IGV
                <Settings2 className="h-3.5 w-3.5 text-slate-500" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Navegación horizontal deslizable en móvil */}
      <nav
        aria-label="Secciones de Rentabilidad"
        className="flex items-center gap-1 p-1 rounded-xl bg-slate-900 border border-slate-800 overflow-x-auto no-scrollbar max-w-full"
      >
        {(
          canManage
            ? isGrowthStandalone
              ? ([
                  {
                    id: 'overview',
                    label: 'Rentabilidad por Oferta',
                    icon: PieChart,
                  },
                  {
                    id: 'offers',
                    label: 'Ofertas',
                    icon: Tag,
                  },
                  {
                    id: 'products',
                    label: 'Productos y Variantes',
                    icon: Package,
                  },
                ] as const)
              : ([
                  {
                    id: 'overview',
                    label: 'Rentabilidad por Oferta',
                    icon: PieChart,
                  },
                  {
                    id: 'offers',
                    label: 'Ofertas',
                    icon: Tag,
                  },
                  {
                    id: 'products',
                    label: 'Productos y Variantes',
                    icon: Package,
                  },
                  {
                    id: 'fulfillment',
                    label: 'Entregas',
                    icon: Truck,
                  },
                  {
                    id: 'repurchase',
                    label: 'Recompra (CPA 0)',
                    icon: Megaphone,
                  },
                  {
                    id: 'commissions',
                    label: 'Comisiones',
                    icon: Wallet,
                  },
                ] as const)
            : ([
                {
                  id: 'commissions',
                  label: 'Mis Comisiones',
                  icon: Wallet,
                },
                {
                  id: 'fulfillment',
                  label: 'Entregas',
                  icon: Truck,
                },
              ] as const)
        ).map((tab) => {
          const Icon = tab.icon;
          const isCurrent = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-current={isCurrent ? 'page' : undefined}
              onClick={() => switchTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                isCurrent
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
              {tab.id === 'fulfillment' && pendingShipBadge > 0 && (
                <span className="ml-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/25 text-amber-200 border border-amber-400/40 leading-none">
                  {pendingShipBadge}
                </span>
              )}
              {tab.id === 'commissions' && readySettleBadge > 0 && (
                <span className="ml-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/25 text-emerald-200 border border-emerald-400/40 leading-none">
                  {readySettleBadge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Contenido de la pantalla activa */}
      {activeTab === 'products' ? (
        <ProductsVariantsView currency={currency} taxConfig={taxConfig} />
      ) : activeTab === 'offers' ? (
        <OffersBuilderView
          currency={currency}
          taxConfig={taxConfig}
          onGoToProducts={() => switchTab('products')}
        />
      ) : activeTab === 'fulfillment' ? (
        <FulfillmentQueueView
          currency={currency}
          taxConfig={taxConfig}
          onOpenTaxModal={() => setTaxModalOpen(true)}
        />
      ) : activeTab === 'repurchase' ? (
        <RepurchaseBroadcastsView currency={currency} />
      ) : activeTab === 'commissions' ? (
        <CommissionsPanel />
      ) : (
        <OfferProfitabilityView
          onOpenTaxModal={() => setTaxModalOpen(true)}
          onOpenExpensesModal={
            canManage ? () => setExpensesModalOpen(true) : undefined
          }
          onGoToOffers={() => switchTab('offers')}
          onGoToProducts={() => switchTab('products')}
          onGoToFulfillment={() => switchTab('fulfillment')}
        />
      )}

      <TaxConfigModal
        open={taxModalOpen}
        onClose={() => setTaxModalOpen(false)}
        config={taxConfig}
        currency={currency}
        growthActive={growthActive}
      />

      <FixedExpensesModal
        open={expensesModalOpen}
        onClose={() => setExpensesModalOpen(false)}
        currency={currency}
      />
    </div>
  );
};
