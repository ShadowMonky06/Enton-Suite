import type { TenantInboxHub } from '../durable-objects/tenant-inbox-hub';

export type UserRole = 'AGENCY_ADMIN' | 'CLIENT_OWNER' | 'CLIENT_MEMBER';

export type CrmModuleId =
  | 'dashboard'
  | 'inbox'
  | 'companies'
  | 'contacts'
  | 'pipeline'
  | 'tasks'
  | 'reports'
  | 'catalog'
  | 'appointments'
  | 'profitability'
  | 'growth'
  | 'settings';

export const ALL_CRM_MODULES: CrmModuleId[] = [
  'dashboard',
  'inbox',
  'companies',
  'contacts',
  'pipeline',
  'tasks',
  'reports',
  'catalog',
  'appointments',
  'profitability',
  'growth',
  'settings',
];

export type AddonId =
  | 'addon_inbox'
  | 'addon_appointments'
  | 'addon_catalog'
  | 'addon_companies'
  | 'addon_profitability'
  | 'addon_growth_profit'
  | 'addon_growth_capi'
  | 'addon_growth_commissions'
  | 'addon_growth_recommendations';

export const ALL_ADDON_IDS: AddonId[] = [
  'addon_inbox',
  'addon_appointments',
  'addon_catalog',
  'addon_companies',
  'addon_profitability',
  'addon_growth_profit',
  'addon_growth_capi',
  'addon_growth_commissions',
  'addon_growth_recommendations',
];

export const GROWTH_ADDON_IDS: AddonId[] = [
  'addon_growth_profit',
  'addon_growth_capi',
  'addon_growth_commissions',
  'addon_growth_recommendations',
];

export type ExtensionId =
  | 'ext_entongrowth'
  | 'ext_ai_agent'
  | 'ext_pay'
  | 'ext_retention'
  | 'ext_invoicing';

export const ALL_EXTENSION_IDS: ExtensionId[] = [
  'ext_entongrowth',
  'ext_ai_agent',
  'ext_pay',
  'ext_retention',
  'ext_invoicing',
];

export type AddonStatus = 'active' | 'trial' | 'inactive';
export type WorkspaceMode = 'suite' | 'standalone';

export interface AuthContext {
  userId: string;
  email: string;
  name: string;
  role: UserRole;
  roleLabel: string;
  tenantId: string | null;
  allowedModules: CrmModuleId[];
}

export type ApiBindings = Pick<Env, 'DB'> & {
  MEDIA?: R2Bucket;
  AI?: Ai;
  INBOX_HUB?: DurableObjectNamespace<TenantInboxHub>;
  JWT_SECRET?: string;
  ENCRYPTION_KEY?: string;
  APP_ENV?: string;
  CORS_ORIGINS?: string;
  GROWTH_API?: Fetcher;
  META_APP_ID?: string;
  META_APP_SECRET?: string;
  META_EMBEDDED_SIGNUP_CONFIG_ID?: string;
  META_WEBHOOK_VERIFY_TOKEN?: string;
};

export interface ApiVariables {
  user: AuthContext;
  tenantId: string;
  tenantEnabledModules: CrmModuleId[];
  tenantActiveAddons: AddonId[];
  tenantActiveExtensions: ExtensionId[];
  workspaceMode: WorkspaceMode;
  standaloneAddonId: AddonId | null;
  repRestricted: boolean;
  allowMemberCsvExport: boolean;
  requestId: string;
}

export interface AppEnv {
  Bindings: ApiBindings;
  Variables: ApiVariables;
}
