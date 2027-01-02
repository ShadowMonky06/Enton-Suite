import {
  Activity,
  ActivityType,
  AddonId,
  AgencySaasOverviewResponse,
  AgencyTemplate,
  AgencyUser,
  AiCommercialAuditOverviewResponse,
  AiCommercialAuditRecord,
  AiPresellerBundleResponse,
  AiPresellerConfig,
  AiPresellerSimulateResponse,
  Appointment,
  AppointmentStatus,
  AssistantAskResponse,
  AssistantContextResponse,
  AuditActivity,
  AuthUser,
  AutomationWorkflow,
  BillingCycle,
  BillingStatus,
  BroadcastCampaignDetailResponse,
  BroadcastCampaignsResponse,
  BulkImportProductRow,
  BulkImportProductsResponse,
  BusinessHoursConfig,
  BusinessHoursLiveStatus,
  BusinessModel,
  CatalogExtensionItem,
  CommercialReportResponse,
  CommissionEligibilityRule,
  CommissionMode,
  CommissionRepDetailResponse,
  CommissionSettlementDetailResponse,
  CommissionsSummaryResponse,
  Company,
  CompanyDetail360,
  Contact,
  ContactDetail,
  ConversationDetail,
  ConversationListItem,
  ConversationStatus,
  CrmModuleId,
  CustomFieldDefinition,
  CustomFieldType,
  DailyReportResponse,
  DashboardSummary,
  Deal,
  DealDetail,
  DealItem,
  DealPayment,
  ExtensionId,
  ExtensionRequest,
  ExtensionRequestStatus,
  FixedExpense,
  FixedExpensesResponse,
  FulfillmentQueueResponse,
  FulfillmentStatus,
  GlobalSearchResults,
  GrowthCapiResponse,
  GrowthCommissionsResponse,
  GrowthCreativeItem,
  GrowthMetaAdsSyncResponse,
  GrowthMetaConfig,
  GrowthOverviewResponse,
  GrowthRecommendationsResponse,
  InboxChannel,
  InboxMessage,
  InboxSuggestReplyResponse,
  LaunchRepurchaseBroadcastResponse,
  LoginMotionStyle,
  MediaCategory,
  MediaFileSummary,
  MediaStorageStats,
  MediaStorageStatus,
  MessageDirection,
  MetaWhatsAppTemplate,
  NichePreset,
  NotificationPreferencesResponse,
  NotificationsListResponse,
  OfferComponent,
  OfferTierRule,
  OfferType,
  OperationalReportResponse,
  OrderConfirmationItem,
  OrderConfirmationPaymentMode,
  OrderConfirmationShippingType,
  PaymentMethod,
  Pipeline,
  PipelineStage,
  Product,
  ProfitabilityOverviewResponse,
  ProfitabilityProduct,
  ProfitabilityResponse,
  ProfitabilityTaxConfig,
  PublicOrderConfirmResponse,
  PublicOrderTrackingResponse,
  PublicPlansResponse,
  QuickReply,
  RepCommissionRule,
  ReplenishmentResponse,
  RepurchaseAudienceResponse,
  SaasPlanCatalogItem,
  SalesOffer,
  SlaReportResponse,
  StockKardexResponse,
  Tag,
  TaskPriority,
  TaxRegime,
  TeamMember,
  Tenant,
  TenantAddonRecord,
  TenantAutomationConfig,
  TenantBillingPayment,
  TenantBrand,
  TenantChannelConfig,
  TenantExtensionRecord,
  TenantPlan,
  TenantSlaConfig,
  TenantStatus,
  TenantUsageResponse,
  UserAccountStatus,
  UserNotificationPreferences,
  VerifyInstagramChannelResponse,
  WhatsAppEmbeddedSignupConfig,
  WonSalePayload,
  WorkflowActionType,
  WorkflowsListResponse,
  WorkflowStepNode,
  WorkflowTriggerEvent,
  WorkspaceConfig,
  WorkspaceMode,
} from '../types/api';

const API_BASE_URL =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ||
  'http://localhost:8787';

const ACCESS_TOKEN_KEY = 'enton-crm-access-token';
const REFRESH_TOKEN_KEY = 'enton-crm-refresh-token';
const ACTIVE_TENANT_KEY = 'enton-crm-active-tenant';

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export function getStoredAccessToken(): string | null {
  return typeof window !== 'undefined'
    ? window.localStorage.getItem(ACCESS_TOKEN_KEY)
    : null;
}

export function getStoredRefreshToken(): string | null {
  return typeof window !== 'undefined'
    ? window.localStorage.getItem(REFRESH_TOKEN_KEY)
    : null;
}

export function setSessionTokens(
  accessToken: string | null,
  refreshToken?: string | null
): void {
  if (typeof window === 'undefined') return;
  if (accessToken) {
    window.localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
  } else {
    window.localStorage.removeItem(ACCESS_TOKEN_KEY);
  }
  if (refreshToken !== undefined) {
    if (refreshToken) {
      window.localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
    } else {
      window.localStorage.removeItem(REFRESH_TOKEN_KEY);
    }
  }
}

export function getActiveTenantId(): string | null {
  return typeof window !== 'undefined'
    ? window.localStorage.getItem(ACTIVE_TENANT_KEY)
    : null;
}

export function setActiveTenantId(tenantId: string | null): void {
  if (typeof window === 'undefined') return;
  if (tenantId) {
    window.localStorage.setItem(ACTIVE_TENANT_KEY, tenantId);
  } else {
    window.localStorage.removeItem(ACTIVE_TENANT_KEY);
  }
}

let refreshPromise: Promise<boolean> | null = null;

async function tryRefreshSession(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;
  const rt = getStoredRefreshToken();
  if (!rt) return false;

  refreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: rt }),
      });
      if (!res.ok) {
        setSessionTokens(null, null);
        return false;
      }
      const data = (await res.json()) as {
        access_token: string;
        refresh_token: string;
      };
      setSessionTokens(data.access_token, data.refresh_token);
      return true;
    } catch {
      return false;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

async function request<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    tenantId?: string | null;
    skipAuth?: boolean;
    skipTenantHeader?: boolean;
    retried?: boolean;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (!options.skipAuth) {
    const token = getStoredAccessToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }

  if (!options.skipTenantHeader) {
    const effectiveTenant =
      options.tenantId !== undefined ? options.tenantId : getActiveTenantId();
    if (effectiveTenant) {
      headers['X-Tenant-Id'] = effectiveTenant;
    }
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (res.status === 401 && !options.skipAuth && !options.retried) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      return request<T>(path, { ...options, retried: true });
    }
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      res.status,
      (data as { error?: string }).error || `Error HTTP ${res.status}`,
      data
    );
  }
  return data as T;
}

function buildQuery(params: Record<string, string | number | undefined | null>) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      sp.set(k, String(v));
    }
  });
  const str = sp.toString();
  return str ? `?${str}` : '';
}

export const apiClient = {
  baseUrl: API_BASE_URL,

  health: () =>
    request<{ service: string; status: string }>('/health', {
      skipAuth: true,
      skipTenantHeader: true,
    }),

  // --- AUTH ---
  login: async (email: string, password: string) => {
    const res = await request<{
      access_token: string;
      refresh_token: string;
      expires_in: number;
      user: AuthUser;
      tenant: Tenant | null;
    }>('/api/v1/auth/login', {
      method: 'POST',
      body: { email, password },
      skipAuth: true,
      skipTenantHeader: true,
    });
    setSessionTokens(res.access_token, res.refresh_token);
    if (res.user.tenant_id) {
      setActiveTenantId(res.user.tenant_id);
    }
    return res;
  },

  logout: async () => {
    const rt = getStoredRefreshToken();
    try {
      if (rt) {
        await request('/api/v1/auth/logout', {
          method: 'POST',
          body: { refresh_token: rt },
          skipAuth: true,
          skipTenantHeader: true,
        });
      }
    } catch {
      // ignore network error on logout
    } finally {
      setSessionTokens(null, null);
      setActiveTenantId(null);
    }
  },

  me: () =>
    request<{ user: AuthUser; tenant: Tenant | null }>('/api/v1/auth/me', {
      skipTenantHeader: true,
    }),

  changePassword: async (current_password: string, new_password: string) => {
    const res = await request<{
      ok: boolean;
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      other_sessions_revoked?: boolean;
    }>('/api/v1/auth/change-password', {
      method: 'POST',
      body: { current_password, new_password },
      skipTenantHeader: true,
    });
    if (res.access_token && res.refresh_token) {
      setSessionTokens(res.access_token, res.refresh_token);
    }
    return res;
  },

  logoutAllOtherSessions: async () => {
    const res = await request<{
      ok: boolean;
      kept_current_session: boolean;
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    }>('/api/v1/auth/logout-all', {
      method: 'POST',
      body: { keep_current_session: true },
      skipTenantHeader: true,
    });
    if (res.access_token && res.refresh_token) {
      setSessionTokens(res.access_token, res.refresh_token);
    }
    return res;
  },

  getBrandBySlug: (slugOrDomain: string) =>
    request<{ brand: TenantBrand }>(
      `/api/v1/auth/brand/${encodeURIComponent(slugOrDomain)}`,
      { skipAuth: true, skipTenantHeader: true }
    ),

  // --- AGENCY ---
  getAgencyTenants: () =>
    request<{ tenants: Tenant[] }>('/api/v1/agency/tenants', {
      skipTenantHeader: true,
    }),

  createAgencyTenant: (payload: {
    name: string;
    industry: string;
    currency: string;
    plan: TenantPlan;
    status?: TenantStatus;
    business_model: BusinessModel;
    workspace_mode?: WorkspaceMode;
    standalone_addon_id?: AddonId | null;
    enabled_modules?: CrmModuleId[];
    logo_url?: string | null;
    brand_primary?: string;
    brand_secondary?: string;
    login_motion?: LoginMotionStyle;
    tagline?: string;
    email_domain?: string | null;
    template_id?: string | null;
  }) =>
    request<{
      id: string;
      slug: string;
      status: TenantStatus;
      business_model: BusinessModel;
      workspace_mode?: WorkspaceMode;
      standalone_addon_id?: AddonId | null;
    }>('/api/v1/agency/tenants', {
      method: 'POST',
      body: payload,
      skipTenantHeader: true,
    }),

  patchAgencyTenant: (
    tenantId: string,
    patch: Partial<{
      name: string;
      industry: string;
      currency: string;
      status: TenantStatus;
      plan: TenantPlan;
      business_model: BusinessModel;
      enabled_modules: CrmModuleId[];
      logo_url: string | null;
      brand_primary: string;
      brand_secondary: string;
      login_motion: LoginMotionStyle;
      tagline: string;
      email_domain: string | null;
      restrict_reps_to_own_records: boolean;
      allow_member_csv_export: boolean;
    }>
  ) =>
    request<{ ok: boolean }>(`/api/v1/agency/tenants/${tenantId}`, {
      method: 'PATCH',
      body: patch,
      skipTenantHeader: true,
    }),

  getAgencyUsers: () =>
    request<{ users: AgencyUser[] }>('/api/v1/agency/users', {
      skipTenantHeader: true,
    }),

  createAgencyUser: (payload: {
    name: string;
    email: string;
    password: string;
    role: 'CLIENT_OWNER' | 'CLIENT_MEMBER';
    role_label: string;
    tenant_id: string;
    account_status?: UserAccountStatus;
    trial_ends_at?: string | null;
  }) =>
    request<{ id: string; account_status?: UserAccountStatus }>('/api/v1/agency/users', {
      method: 'POST',
      body: payload,
      skipTenantHeader: true,
    }),

  patchAgencyUser: (
    userId: string,
    patch: Partial<{
      name: string;
      role: 'CLIENT_OWNER' | 'CLIENT_MEMBER';
      role_label: string;
      tenant_id: string;
      active: boolean;
      account_status: UserAccountStatus;
      trial_ends_at: string | null;
      allowed_modules: CrmModuleId[];
    }>
  ) =>
    request<{
      ok: boolean;
      active?: boolean;
      account_status?: UserAccountStatus;
      trial_ends_at?: string | null;
    }>(`/api/v1/agency/users/${userId}`, {
      method: 'PATCH',
      body: patch,
      skipTenantHeader: true,
    }),

  resetAgencyUserPassword: (userId: string, new_password: string) =>
    request<{ ok: boolean }>(`/api/v1/agency/users/${userId}/password`, {
      method: 'PATCH',
      body: { new_password },
      skipTenantHeader: true,
    }),

  getAgencyActivity: () =>
    request<{ activities: AuditActivity[] }>('/api/v1/agency/activity', {
      skipTenantHeader: true,
    }),

  // --- TEAM & DASHBOARD ---
  getTeam: (includeInactive = false) =>
    request<{ members: TeamMember[] }>(
      `/api/v1/team${buildQuery({ include_inactive: includeInactive ? 1 : undefined })}`
    ),

  createTeamMember: (payload: {
    name: string;
    email: string;
    password: string;
    role: 'CLIENT_OWNER' | 'CLIENT_MEMBER';
    role_label: string;
  }) =>
    request<{ id: string; email: string }>('/api/v1/team/members', {
      method: 'POST',
      body: payload,
    }),

  patchTeamMember: (
    memberId: string,
    patch: Partial<{
      name: string;
      role: 'CLIENT_OWNER' | 'CLIENT_MEMBER';
      role_label: string;
      active: boolean;
    }>
  ) =>
    request<{ ok: boolean }>(`/api/v1/team/members/${memberId}`, {
      method: 'PATCH',
      body: patch,
    }),

  resetTeamMemberPassword: (memberId: string, new_password: string) =>
    request<{ ok: boolean }>(`/api/v1/team/members/${memberId}/password`, {
      method: 'PATCH',
      body: { new_password },
    }),

  getDashboardSummary: () =>
    request<DashboardSummary>('/api/v1/dashboard/summary'),

  globalSearch: (q: string) =>
    request<GlobalSearchResults>(`/api/v1/search${buildQuery({ q })}`),

  // --- COMPANIES (B2B) ---
  getCompanies: (params?: {
    q?: string;
    account_status?: string;
    owner_id?: string;
    page?: number;
    page_size?: number;
  }) =>
    request<{
      companies: Company[];
      pagination: { page: number; page_size: number; total: number };
    }>(`/api/v1/companies${buildQuery(params ?? {})}`),

  getCompany360: (id: string) =>
    request<CompanyDetail360>(`/api/v1/companies/${id}`),

  createCompany: (payload: Partial<Company> & { name: string }) =>
    request<{ company: Company }>('/api/v1/companies', {
      method: 'POST',
      body: payload,
    }),

  patchCompany: (id: string, patch: Partial<Company>) =>
    request<{ ok: boolean }>(`/api/v1/companies/${id}`, {
      method: 'PATCH',
      body: patch,
    }),

  deleteCompany: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/companies/${id}`, {
      method: 'DELETE',
    }),

  // --- CONTACTS ---
  getContacts: (params?: {
    q?: string;
    company_id?: string;
    owner_id?: string;
    lifecycle_stage?: string;
    source?: string;
    page?: number;
    page_size?: number;
  }) =>
    request<{
      contacts: Contact[];
      pagination: { page: number; page_size: number; total: number };
    }>(`/api/v1/contacts${buildQuery(params ?? {})}`),

  importContactsCsv: (payload: {
    use_round_robin: boolean;
    rows: Array<{
      first_name: string;
      last_name?: string;
      phone?: string | null;
      email?: string | null;
      interest?: string | null;
      city?: string | null;
      instagram_handle?: string | null;
      document_id?: string | null;
      source?: string;
      utm_campaign?: string | null;
    }>;
  }) =>
    request<{ ok: boolean; created: number; skipped: number }>(
      '/api/v1/contacts/import',
      { method: 'POST', body: payload }
    ),

  getContactDetail: (id: string) =>
    request<ContactDetail>(`/api/v1/contacts/${id}`),

  createContact: (
    payload: Partial<Contact> & { first_name: string; auto_match_company?: boolean }
  ) =>
    request<{ contact: Contact; auto_matched_company: boolean }>(
      '/api/v1/contacts',
      {
        method: 'POST',
        body: payload,
      }
    ),

  patchContact: (id: string, patch: Partial<Contact>) =>
    request<{ ok: boolean }>(`/api/v1/contacts/${id}`, {
      method: 'PATCH',
      body: patch,
    }),

  deleteContact: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/contacts/${id}`, {
      method: 'DELETE',
    }),

  // --- PIPELINES & DEALS ---
  getPipelines: () => request<{ pipelines: Pipeline[] }>('/api/v1/pipelines'),

  replacePipelineStages: (
    pipelineId: string,
    stages: Array<{
      id?: string;
      name: string;
      color: string;
      probability_pct: number;
      stage_type: 'open' | 'won' | 'lost';
      rotting_days?: number;
    }>
  ) =>
    request<{ ok: boolean; stages: PipelineStage[] }>(
      `/api/v1/pipelines/${pipelineId}/stages`,
      {
        method: 'PATCH',
        body: { stages },
      }
    ),

  getDeals: (params?: {
    pipeline_id?: string;
    stage_id?: string;
    company_id?: string;
    owner_id?: string;
    status?: string;
    q?: string;
  }) => request<{ deals: Deal[] }>(`/api/v1/deals${buildQuery(params ?? {})}`),

  getDealDetail: (id: string) => request<DealDetail>(`/api/v1/deals/${id}`),

  createDeal: (payload: {
    title: string;
    pipeline_id?: string;
    stage_id?: string;
    company_id?: string | null;
    primary_contact_id?: string | null;
    owner_id?: string | null;
    amount_cents: number;
    currency?: string;
    expected_close_date?: string | null;
    source?: string;
    custom_fields?: Record<string, unknown>;
  }) =>
    request<{ deal: Deal }>('/api/v1/deals', {
      method: 'POST',
      body: payload,
    }),

  patchDeal: (id: string, patch: Partial<Deal>) =>
    request<{ ok: boolean }>(`/api/v1/deals/${id}`, {
      method: 'PATCH',
      body: patch,
    }),

  moveDeal: (
    id: string,
    payload: {
      stage_id: string;
      position: number;
      lost_reason?: string | null;
      won_sale?: WonSalePayload;
    }
  ) =>
    request<{
      ok: boolean;
      id: string;
      stage_id: string;
      status: string;
      amount_cents?: number;
      closed_at: string | null;
      offer_sale_ids?: string[];
    }>(`/api/v1/deals/${id}/move`, {
      method: 'PATCH',
      body: payload,
    }),

  saveDealOfferSales: (dealId: string, payload: WonSalePayload) =>
    request<{
      ok: boolean;
      deal_id: string;
      amount_cents: number;
      contribution_margin_cents: number;
      sale_ids: string[];
    }>(`/api/v1/deals/${dealId}/offer-sales`, {
      method: 'POST',
      body: payload,
    }),

  deleteDeal: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/deals/${id}`, {
      method: 'DELETE',
    }),

  // --- ACTIVITIES & TASKS ---
  getActivities: (params?: {
    view?: 'my_tasks' | 'tasks';
    bucket?: 'overdue' | 'today' | 'upcoming' | 'completed' | 'pending' | 'all';
    type?: ActivityType;
    company_id?: string;
    contact_id?: string;
    deal_id?: string;
  }) =>
    request<{ activities: Activity[] }>(
      `/api/v1/activities${buildQuery(params ?? {})}`
    ),

  createActivity: (payload: {
    type: Exclude<ActivityType, 'system_event'>;
    title: string;
    body?: string;
    due_at?: string | null;
    priority?: TaskPriority;
    assigned_to_user_id?: string | null;
    company_id?: string | null;
    contact_id?: string | null;
    deal_id?: string | null;
  }) =>
    request<{ activity: Activity }>('/api/v1/activities', {
      method: 'POST',
      body: payload,
    }),

  toggleActivityComplete: (id: string) =>
    request<{ ok: boolean; completed_at: string | null }>(
      `/api/v1/activities/${id}/complete`,
      { method: 'PATCH' }
    ),

  deleteActivity: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/activities/${id}`, {
      method: 'DELETE',
    }),

  // --- TAGS ---
  getTags: () => request<{ tags: Tag[] }>('/api/v1/tags'),

  createTag: (payload: { name: string; color: string }) =>
    request<{ tag: Tag }>('/api/v1/tags', { method: 'POST', body: payload }),

  deleteTag: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/tags/${id}`, { method: 'DELETE' }),

  assignTag: (payload: {
    tag_id: string;
    entity_type: 'company' | 'contact' | 'deal';
    entity_id: string;
  }) =>
    request<{ ok: boolean }>('/api/v1/tags/assign', {
      method: 'POST',
      body: payload,
    }),

  unassignTag: (payload: {
    tag_id: string;
    entity_type: 'company' | 'contact' | 'deal';
    entity_id: string;
  }) =>
    request<{ ok: boolean }>('/api/v1/tags/assign', {
      method: 'DELETE',
      body: payload,
    }),

  // --- FASE 2: INBOX OMNICANAL ---
  getInboxRealtimeTicket: () =>
    request<{
      ws_enabled: boolean;
      ticket: string | null;
      expires_in: number;
    }>('/api/v1/inbox/realtime-ticket', { method: 'POST' }),

  getInboxUnreadCount: () =>
    request<{ unread_total: number; open_count: number }>(
      '/api/v1/inbox/unread-count'
    ),

  getInboxPulse: (params?: {
    since_version?: number | null;
    conv_id?: string | null;
    since_conv_updated?: string | null;
  }) =>
    request<{
      changed: boolean;
      version: number;
      last_event_at: string | null;
      unread_total?: number;
      conv_changed?: boolean;
      conv_updated_at?: string | null;
    }>(
      `/api/v1/inbox/pulse${buildQuery({
        since_version: params?.since_version ?? undefined,
        conv_id: params?.conv_id ?? undefined,
        since_conv_updated: params?.since_conv_updated ?? undefined,
      })}`
    ),

  getConversations: (params?: {
    status?: ConversationStatus | 'all';
    channel?: InboxChannel | 'ALL';
    assigned?: 'me' | 'unassigned' | 'all';
    sla?: 'all' | 'waiting' | 'warning' | 'breach';
    q?: string;
    limit?: number;
    offset?: number;
  }) =>
    request<{
      conversations: ConversationListItem[];
      unread_total: number;
      inbox_version?: number;
      has_more?: boolean;
      next_offset?: number | null;
      sla_config?: TenantSlaConfig;
      business_hours_status?: BusinessHoursLiveStatus;
      sla_summary?: {
        waiting_count: number;
        warning_count: number;
        breach_count: number;
      };
    }>(`/api/v1/inbox/conversations${buildQuery(params ?? {})}`),

  checkInboxSlaReassign: () =>
    request<{
      ok: boolean;
      reassigned_count: number;
      reassigned_ids: string[];
      skipped_reason?: string;
    }>('/api/v1/inbox/sla/check-reassign', { method: 'POST' }),

  openConversation: (payload: {
    contact_id: string;
    channel: InboxChannel;
    subject?: string | null;
    deal_id?: string | null;
  }) =>
    request<{ id: string; reused: boolean }>('/api/v1/inbox/conversations', {
      method: 'POST',
      body: payload,
    }),

  getConversationDetail: (id: string, msgLimit = 80) =>
    request<ConversationDetail>(
      `/api/v1/inbox/conversations/${id}${buildQuery({ msg_limit: msgLimit })}`
    ),

  getConversationDelta: (id: string, afterCreatedAt?: string | null) =>
    request<{
      conversation: ConversationDetail['conversation'];
      new_messages: InboxMessage[];
      status_updates: Array<{
        id: string;
        delivery_status: InboxMessage['delivery_status'];
        error_message: string | null;
        metadata_json?: string | null;
      }>;
      whatsapp_window?: ConversationDetail['whatsapp_window'];
    }>(
      `/api/v1/inbox/conversations/${id}/delta${buildQuery({
        after_created_at: afterCreatedAt ?? undefined,
      })}`
    ),

  sendMessage: (
    conversationId: string,
    payload: {
      body?: string;
      direction: Exclude<MessageDirection, 'inbound'>;
      subject?: string | null;
      attachment_media_id?: string | null;
      reply_to_message_id?: string | null;
      message_type?: 'text' | 'template';
      template_name?: string;
      template_language?: string;
      template_params?: string[];
    }
  ) =>
    request<{ message: InboxMessage; mode: 'live' | 'sandbox' }>(
      `/api/v1/inbox/conversations/${conversationId}/messages`,
      { method: 'POST', body: payload }
    ),

  reactToMessage: (conversationId: string, messageId: string, emoji: string) =>
    request<{
      ok: boolean;
      message_id: string;
      emoji: string;
      reactions: Array<{
        emoji: string;
        actor: 'agent' | 'contact';
        actor_id: string;
        actor_name?: string;
        ts?: string;
      }>;
    }>(
      `/api/v1/inbox/conversations/${conversationId}/messages/${messageId}/react`,
      { method: 'POST', body: { emoji } }
    ),

  suggestConversationReply: (
    conversationId: string,
    payload?: {
      tone?: 'friendly' | 'closing' | 'followup';
      custom_hint?: string;
    }
  ) =>
    request<InboxSuggestReplyResponse>(
      `/api/v1/inbox/conversations/${conversationId}/suggest-reply`,
      { method: 'POST', body: payload ?? { tone: 'friendly' } }
    ),

  // --- MEDIA / CLOUDFLARE R2 ---
  getMediaStatus: () =>
    request<MediaStorageStatus>('/api/v1/media/status', {
      skipTenantHeader: true,
    }),

  getMediaStorageStats: () =>
    request<MediaStorageStats>('/api/v1/media/storage-stats'),

  updateMediaRetention: (media_retention_days: number) =>
    request<{ ok: boolean; media_retention_days: number }>(
      '/api/v1/media/retention',
      {
        method: 'PATCH',
        body: { media_retention_days },
      }
    ),

  uploadMedia: async (params: {
    file: File;
    category: MediaCategory;
    entity_type?: string;
    entity_id?: string;
    tenant_id?: string;
  }): Promise<{ file: MediaFileSummary }> => {
    const attempt = async (retried: boolean): Promise<{ file: MediaFileSummary }> => {
      const form = new FormData();
      form.append('file', params.file);
      form.append('category', params.category);
      if (params.entity_type) form.append('entity_type', params.entity_type);
      if (params.entity_id) form.append('entity_id', params.entity_id);
      if (params.tenant_id) form.append('tenant_id', params.tenant_id);

      const headers: Record<string, string> = {};
      const token = getStoredAccessToken();
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const effectiveTenant = params.tenant_id || getActiveTenantId();
      if (effectiveTenant) headers['X-Tenant-Id'] = effectiveTenant;

      const res = await fetch(`${API_BASE_URL}/api/v1/media/upload`, {
        method: 'POST',
        headers,
        body: form,
      });

      if (res.status === 401 && !retried) {
        const refreshed = await tryRefreshSession();
        if (refreshed) return attempt(true);
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new ApiError(
          res.status,
          (data as { error?: string }).error || `Error subiendo archivo (${res.status})`,
          data
        );
      }
      return data as { file: MediaFileSummary };
    };
    return attempt(false);
  },

  listMedia: (params: {
    entity_type?: string;
    entity_id?: string;
    category?: MediaCategory;
  }) =>
    request<{ files: MediaFileSummary[] }>(
      `/api/v1/media${buildQuery(params)}`
    ),

  deleteMedia: (id: string) =>
    request<{ ok: boolean; id: string }>(`/api/v1/media/${id}`, {
      method: 'DELETE',
    }),

  getInboxWhatsAppTemplates: () =>
    request<{
      connected: boolean;
      templates: MetaWhatsAppTemplate[];
      hint?: string;
      error?: string;
    }>('/api/v1/inbox/whatsapp-templates'),

  patchConversation: (
    conversationId: string,
    patch: Partial<{
      status: ConversationStatus;
      assigned_to_user_id: string | null;
      deal_id: string | null;
      subject: string | null;
    }>
  ) =>
    request<{ ok: boolean }>(`/api/v1/inbox/conversations/${conversationId}`, {
      method: 'PATCH',
      body: patch,
    }),

  simulateInboundMessage: (conversationId: string, body: string) =>
    request<{ ok: boolean; message_id: string }>(
      `/api/v1/inbox/conversations/${conversationId}/simulate-inbound`,
      { method: 'POST', body: { body } }
    ),

  getQuickReplies: () =>
    request<{ quick_replies: QuickReply[] }>('/api/v1/inbox/quick-replies'),

  createQuickReply: (payload: {
    shortcut: string;
    title: string;
    body: string;
    channel: 'ALL' | InboxChannel;
  }) =>
    request<{ quick_reply: QuickReply }>('/api/v1/inbox/quick-replies', {
      method: 'POST',
      body: payload,
    }),

  deleteQuickReply: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/inbox/quick-replies/${id}`, {
      method: 'DELETE',
    }),

  // --- FASE 2: SETTINGS CANALES & AUTOMATIZACIÓN ---
  getSettingsChannels: () =>
    request<{ tenant_slug: string; channels: TenantChannelConfig[] }>(
      '/api/v1/settings/channels'
    ),

  patchSettingsChannel: (
    channel: InboxChannel,
    payload: {
      provider?: TenantChannelConfig['provider'];
      status?: TenantChannelConfig['status'];
      display_name?: string;
      external_id?: string | null;
      config?: {
        access_token?: string;
        app_secret?: string;
        clear_app_secret?: boolean;
        waba_id?: string;
        api_key?: string;
        from_email?: string;
        outbound_webhook_url?: string;
      };
      regenerate_secret?: boolean;
      regenerate_verify_token?: boolean;
    }
  ) =>
    request<{ ok: boolean; verify_token?: string }>(
      `/api/v1/settings/channels/${channel}`,
      {
        method: 'PATCH',
        body: payload,
      }
    ),

  verifyWhatsAppMeta: (payload: {
    phone_number_id?: string;
    waba_id?: string;
    access_token?: string;
    app_secret?: string;
    display_name?: string;
  }) =>
    request<{
      ok: boolean;
      phone_number_id: string;
      display_phone_number: string | null;
      verified_name: string | null;
      quality_rating: string | null;
      code_verification_status?: string | null;
      waba_subscribed?: boolean;
      meta_api_version?: string;
      verified_at: string;
    }>('/api/v1/settings/channels/whatsapp/verify', {
      method: 'POST',
      body: payload,
    }),

  getWhatsAppEmbeddedSignupConfig: () =>
    request<WhatsAppEmbeddedSignupConfig>(
      '/api/v1/settings/channels/whatsapp/embedded-signup/config'
    ),

  exchangeWhatsAppEmbeddedSignup: (payload: {
    code: string;
    phone_number_id: string;
    waba_id: string;
    business_id?: string;
    pin?: string;
    display_name?: string;
  }) =>
    request<{
      ok: boolean;
      phone_number_id: string;
      waba_id: string;
      display_phone_number: string | null;
      verified_name: string | null;
      quality_rating: string | null;
      subscribed: boolean;
      registered: boolean;
    }>('/api/v1/settings/channels/whatsapp/embedded-signup/exchange', {
      method: 'POST',
      body: payload,
    }),

  subscribeWhatsAppMetaApp: () =>
    request<{
      ok: boolean;
      waba_id: string;
      waba_subscribed: boolean;
      error?: string;
    }>('/api/v1/settings/channels/whatsapp/subscribe-app', {
      method: 'POST',
    }),

  registerWhatsAppMetaPhone: (pin: string) =>
    request<{
      ok: boolean;
      phone_number_id: string;
      phone_registered: boolean;
      error?: string;
    }>('/api/v1/settings/channels/whatsapp/register-phone', {
      method: 'POST',
      body: { pin },
    }),

  testSendWhatsAppMeta: (payload: {
    to_phone: string;
    mode: 'template' | 'text';
    template_name?: string;
    template_language?: string;
    body?: string;
  }) =>
    request<{ ok: boolean; external_message_id: string | null }>(
      '/api/v1/settings/channels/whatsapp/test-send',
      {
        method: 'POST',
        body: payload,
      }
    ),

  getWhatsAppMetaTemplates: () =>
    request<{
      ok: boolean;
      templates: MetaWhatsAppTemplate[];
      error?: string;
    }>('/api/v1/settings/channels/whatsapp/templates'),

  getAllWhatsAppMetaTemplates: () =>
    request<{
      ok: boolean;
      templates: MetaWhatsAppTemplate[];
      error?: string;
    }>('/api/v1/settings/channels/whatsapp/templates?include_all=1'),

  createWhatsAppMetaTemplate: (payload: {
    name: string;
    language: string;
    category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
    header_text?: string | null;
    header_example?: string | null;
    body_text: string;
    body_examples?: string[];
    footer_text?: string | null;
    buttons?: Array<{
      type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER';
      text: string;
      url?: string;
      phone_number?: string;
    }>;
    variable_map?: {
      header?: string | null;
      body?: string[];
    };
  }) =>
    request<{
      ok: boolean;
      id?: string;
      name: string;
      language: string;
      status: string;
      category: string;
      error?: string;
    }>('/api/v1/settings/channels/whatsapp/templates', {
      method: 'POST',
      body: payload,
    }),

  updateWhatsAppMetaTemplate: (
    templateId: string,
    payload: {
      name?: string;
      language?: string;
      category?: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
      header_text?: string | null;
      header_example?: string | null;
      body_text: string;
      body_examples?: string[];
      footer_text?: string | null;
      buttons?: Array<{
        type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER';
        text: string;
        url?: string;
        phone_number?: string;
      }>;
      variable_map?: {
        header?: string | null;
        body?: string[];
      };
    }
  ) =>
    request<{ ok: boolean; id: string; error?: string }>(
      `/api/v1/settings/channels/whatsapp/templates/${encodeURIComponent(templateId)}`,
      {
        method: 'PATCH',
        body: payload,
      }
    ),

  deleteWhatsAppMetaTemplate: (name: string, hsmId?: string | null) =>
    request<{ ok: boolean; deleted: boolean; name: string; error?: string }>(
      `/api/v1/settings/channels/whatsapp/templates/${encodeURIComponent(name)}${
        hsmId ? `?hsm_id=${encodeURIComponent(hsmId)}` : ''
      }`,
      {
        method: 'DELETE',
      }
    ),

  getSettingsAutomation: () =>
    request<{
      tenant_slug: string;
      timezone?: string;
      business_hours_status?: BusinessHoursLiveStatus;
      automation: TenantAutomationConfig;
    }>('/api/v1/settings/automation'),

  patchSettingsAutomation: (payload: {
    round_robin_enabled?: boolean;
    conversion_webhook_url?: string | null;
    conversion_webhook_secret?: string | null;
    regenerate_lead_secret?: boolean;
    restrict_reps_to_own_records?: boolean;
    allow_member_csv_export?: boolean;
    lost_reasons?: string[];
    sla_enabled?: boolean;
    sla_warning_minutes?: number;
    sla_breach_minutes?: number;
    sla_auto_reassign_enabled?: boolean;
    sla_auto_reassign_minutes?: number;
    business_hours_enabled?: boolean;
    business_hours?: BusinessHoursConfig;
    off_hours_auto_reply_enabled?: boolean;
    off_hours_auto_reply_text?: string;
  }) =>
    request<{
      ok: boolean;
      lead_webhook_secret: string;
      round_robin_enabled: boolean;
      restrict_reps_to_own_records: boolean;
      allow_member_csv_export: boolean;
      lost_reasons: string[];
      business_hours_status?: BusinessHoursLiveStatus;
    }>('/api/v1/settings/automation', {
      method: 'PATCH',
      body: payload,
    }),

  // --- FASE 3: WORKSPACE CONFIG & CAMPOS PERSONALIZADOS ---
  getWorkspaceConfig: () =>
    request<WorkspaceConfig>('/api/v1/settings/workspace-config'),

  getCustomFields: (entityType?: 'contact' | 'deal') =>
    request<{ custom_fields: CustomFieldDefinition[] }>(
      `/api/v1/settings/custom-fields${buildQuery({ entity_type: entityType })}`
    ),

  createCustomField: (payload: {
    entity_type: 'contact' | 'deal';
    label: string;
    field_type: CustomFieldType;
    options?: string[];
    required?: boolean;
  }) =>
    request<{ id: string; field_key: string }>('/api/v1/settings/custom-fields', {
      method: 'POST',
      body: payload,
    }),

  deleteCustomField: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/settings/custom-fields/${id}`, {
      method: 'DELETE',
    }),

  // --- FASE 3: REPORTES (DIARIO, OPERACIONAL, COMERCIAL) ---
  getDailyReport: (date?: string) =>
    request<DailyReportResponse>(
      `/api/v1/reports/daily${buildQuery({ date })}`
    ),

  getOperationalReport: () =>
    request<OperationalReportResponse>('/api/v1/reports/operational'),

  getCommercialReport: (params?: {
    range?: '7d' | '30d' | '90d' | 'month' | 'all' | 'custom';
    from?: string;
    to?: string;
  }) =>
    request<CommercialReportResponse>(
      `/api/v1/reports/commercial${buildQuery(params ?? {})}`
    ),

  getSlaReport: (range: '7d' | '30d' | '90d' = '30d') =>
    request<SlaReportResponse>(`/api/v1/reports/sla${buildQuery({ range })}`),

  // --- FASE 3: CATÁLOGO, ÍTEMS Y ABONOS ---
  getProducts: (params?: { q?: string; include_inactive?: boolean }) =>
    request<{ products: Product[] }>(
      `/api/v1/catalog/products${buildQuery({
        q: params?.q,
        include_inactive: params?.include_inactive ? 1 : undefined,
      })}`
    ),

  createProduct: (payload: {
    sku?: string | null;
    name: string;
    description?: string;
    category?: string;
    unit_price_cents: number;
    currency?: string;
  }) =>
    request<{ id: string }>('/api/v1/catalog/products', {
      method: 'POST',
      body: payload,
    }),

  patchProduct: (
    id: string,
    patch: Partial<{
      sku: string | null;
      name: string;
      description: string;
      category: string;
      unit_price_cents: number;
      active: boolean;
    }>
  ) =>
    request<{ ok: boolean }>(`/api/v1/catalog/products/${id}`, {
      method: 'PATCH',
      body: patch,
    }),

  deleteProduct: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/catalog/products/${id}`, {
      method: 'DELETE',
    }),

  addDealItem: (
    dealId: string,
    payload: {
      product_id?: string | null;
      description: string;
      quantity: number;
      unit_price_cents: number;
      discount_pct?: number;
      sync_deal_amount?: boolean;
    }
  ) =>
    request<{
      id: string;
      line_total_cents: number;
      synced_amount_cents: number | null;
    }>(`/api/v1/catalog/deals/${dealId}/items`, {
      method: 'POST',
      body: payload,
    }),

  deleteDealItem: (dealId: string, itemId: string, syncDealAmount = true) =>
    request<{ ok: boolean }>(
      `/api/v1/catalog/deals/${dealId}/items/${itemId}?sync_deal_amount=${syncDealAmount ? '1' : '0'}`,
      { method: 'DELETE' }
    ),

  getDealItems: (dealId: string) =>
    request<{ items: DealItem[] }>(`/api/v1/catalog/deals/${dealId}/items`),

  getDealPayments: (dealId: string) =>
    request<{
      payments: DealPayment[];
      paid_cents: number;
      balance_cents: number;
    }>(`/api/v1/catalog/deals/${dealId}/payments`),

  addDealPayment: (
    dealId: string,
    payload: {
      amount_cents: number;
      payment_method: PaymentMethod;
      reference_code?: string | null;
      paid_at?: string;
      notes?: string;
      voucher_media_id?: string | null;
    }
  ) =>
    request<{ id: string }>(`/api/v1/catalog/deals/${dealId}/payments`, {
      method: 'POST',
      body: payload,
    }),

  deleteDealPayment: (dealId: string, paymentId: string) =>
    request<{ ok: boolean }>(
      `/api/v1/catalog/deals/${dealId}/payments/${paymentId}`,
      { method: 'DELETE' }
    ),

  // --- FASE 3: AGENDA DE CITAS & RESERVA PÚBLICA ---
  getAppointments: (params?: {
    from?: string;
    to?: string;
    status?: AppointmentStatus | 'all';
    assigned_to_user_id?: string;
  }) =>
    request<{
      tenant_slug: string;
      appointments: Appointment[];
      summary: {
        total: number;
        upcoming: number;
        completed: number;
        no_show: number;
        attendance_rate_pct: number | null;
      };
    }>(`/api/v1/appointments${buildQuery(params ?? {})}`),

  createAppointment: (payload: {
    title: string;
    contact_id?: string | null;
    deal_id?: string | null;
    assigned_to_user_id?: string | null;
    starts_at: string;
    ends_at?: string;
    status?: AppointmentStatus;
    location_or_link?: string | null;
    notes?: string;
  }) =>
    request<{ id: string }>('/api/v1/appointments', {
      method: 'POST',
      body: payload,
    }),

  updateAppointmentStatus: (id: string, status: AppointmentStatus) =>
    request<{ ok: boolean; status: AppointmentStatus }>(
      `/api/v1/appointments/${id}/status`,
      { method: 'PATCH', body: { status } }
    ),

  deleteAppointment: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/appointments/${id}`, {
      method: 'DELETE',
    }),

  getPublicBookingInfo: (tenantSlug: string) =>
    request<{
      brand: TenantBrand & { currency: string; timezone: string };
      services: Array<{
        id: string;
        name: string;
        category: string;
        unit_price_cents: number;
        currency: string;
      }>;
    }>(`/api/v1/public/booking/${encodeURIComponent(tenantSlug)}`, {
      skipAuth: true,
      skipTenantHeader: true,
    }),

  submitPublicBooking: (
    tenantSlug: string,
    payload: {
      first_name: string;
      last_name?: string;
      phone: string;
      email?: string | null;
      service_title: string;
      date: string;
      time: string;
      notes?: string;
    }
  ) =>
    request<{
      ok: boolean;
      appointment_id: string;
      starts_at: string;
      tenant_name: string;
    }>(`/api/v1/public/booking/${encodeURIComponent(tenantSlug)}`, {
      method: 'POST',
      body: payload,
      skipAuth: true,
      skipTenantHeader: true,
    }),

  // --- FASE 4: PLANTILLAS DE AGENCIA, ADD-ONS Y ENTONGROWTH ---
  getAgencyTemplates: () =>
    request<{ templates: AgencyTemplate[] }>('/api/v1/agency/templates', {
      skipTenantHeader: true,
    }),

  createAgencyTemplate: (payload: {
    name: string;
    description?: string;
    target_tenant_id?: string | null;
    business_model: BusinessModel;
    workspace_mode: WorkspaceMode;
    standalone_addon_id?: AddonId | null;
    enabled_modules: CrmModuleId[];
    addons: TenantAddonRecord[];
    restrict_reps_to_own_records?: boolean;
    allow_member_csv_export?: boolean;
  }) =>
    request<{ id: string; name: string }>('/api/v1/agency/templates', {
      method: 'POST',
      body: payload,
      skipTenantHeader: true,
    }),

  patchAgencyTemplate: (
    id: string,
    patch: Partial<{
      name: string;
      description: string;
      target_tenant_id: string | null;
      business_model: BusinessModel;
      workspace_mode: WorkspaceMode;
      standalone_addon_id: AddonId | null;
      enabled_modules: CrmModuleId[];
      addons: TenantAddonRecord[];
      restrict_reps_to_own_records: boolean;
      allow_member_csv_export: boolean;
    }>
  ) =>
    request<{ ok: boolean; id: string }>(`/api/v1/agency/templates/${id}`, {
      method: 'PATCH',
      body: patch,
      skipTenantHeader: true,
    }),

  deleteAgencyTemplate: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/agency/templates/${id}`, {
      method: 'DELETE',
      skipTenantHeader: true,
    }),

  getTenantAddons: (tenantId: string) =>
    request<{
      tenant_id: string;
      business_model: BusinessModel;
      enabled_modules: CrmModuleId[];
      workspace_mode: WorkspaceMode;
      standalone_addon_id: AddonId | null;
      restrict_reps_to_own_records: boolean;
      allow_member_csv_export: boolean;
      addons: TenantAddonRecord[];
      extensions?: TenantExtensionRecord[];
      growth_connection: {
        growth_api_url: string;
        growth_tenant_id: string;
        has_interop_secret: boolean;
      };
    }>(`/api/v1/agency/tenants/${tenantId}/addons`, {
      skipTenantHeader: true,
    }),

  patchTenantAddons: (
    tenantId: string,
    payload: {
      apply_template_id?: string;
      workspace_mode?: WorkspaceMode;
      standalone_addon_id?: AddonId | null;
      enabled_modules?: CrmModuleId[];
      addons?: TenantAddonRecord[];
      extensions?: TenantExtensionRecord[];
      restrict_reps_to_own_records?: boolean;
      allow_member_csv_export?: boolean;
      growth_api_url?: string | null;
      growth_tenant_id?: string | null;
      growth_interop_secret?: string | null;
    }
  ) =>
    request<{
      ok: boolean;
      tenant_id: string;
      workspace_mode: WorkspaceMode;
      enabled_modules: CrmModuleId[];
    }>(`/api/v1/agency/tenants/${tenantId}/addons`, {
      method: 'PATCH',
      body: payload,
      skipTenantHeader: true,
    }),

  testTenantGrowthConnection: (
    tenantId: string,
    payload?: {
      growth_api_url?: string;
      growth_tenant_id?: string;
      growth_interop_secret?: string;
    }
  ) =>
    request<{
      ok: boolean;
      remote?: { tenant_name: string; plan: string };
      error?: string;
    }>(`/api/v1/agency/tenants/${tenantId}/growth/test-connection`, {
      method: 'POST',
      body: payload ?? {},
      skipTenantHeader: true,
    }),

  // --- FASE 5: CATÁLOGO DE EXTENSIONES, PETICIONES, RENTABILIDAD Y ENTONGROWTH NATIVO ---
  getExtensionsCatalog: () =>
    request<{
      currency: string;
      active_extensions: ExtensionId[];
      active_addons: AddonId[];
      items: CatalogExtensionItem[];
      requests: ExtensionRequest[];
    }>('/api/v1/extensions/catalog'),

  getTenantUsage: () => request<TenantUsageResponse>('/api/v1/settings/usage'),

  getAgencyPlans: () =>
    request<{ plans: SaasPlanCatalogItem[] }>('/api/v1/agency/plans', {
      skipTenantHeader: true,
    }),

  updateAgencyPlan: (
    slug: string,
    payload: Partial<Omit<SaasPlanCatalogItem, 'slug' | 'sort_order' | 'updated_at'>> & {
      apply_to_existing_tenants?: boolean;
    }
  ) =>
    request<{
      ok: boolean;
      plan: SaasPlanCatalogItem;
      plans: SaasPlanCatalogItem[];
      updated_tenants_count: number;
    }>(`/api/v1/agency/plans/${encodeURIComponent(slug)}`, {
      method: 'PATCH',
      body: payload,
      skipTenantHeader: true,
    }),

  getPublicPlans: () => request<PublicPlansResponse>('/api/v1/public/plans', { skipTenantHeader: true }),

  createExtensionRequest: (payload: {
    item_id: string;
    client_notes?: string;
    priority?: 'low' | 'medium' | 'high';
  }) =>
    request<{ request: ExtensionRequest }>('/api/v1/extensions/requests', {
      method: 'POST',
      body: payload,
    }),

  getAgencyRequests: (status?: ExtensionRequestStatus | 'all') =>
    request<{
      requests: ExtensionRequest[];
      pending_count: number;
    }>(`/api/v1/agency/requests${buildQuery({ status })}`, {
      skipTenantHeader: true,
    }),

  patchAgencyRequest: (
    id: string,
    payload: {
      status?: ExtensionRequestStatus;
      quoted_setup_cents?: number | null;
      quoted_monthly_cents?: number | null;
      currency?: string;
      agency_notes?: string;
      priority?: 'low' | 'medium' | 'high';
    }
  ) =>
    request<{ request: ExtensionRequest }>(`/api/v1/agency/requests/${id}`, {
      method: 'PATCH',
      body: payload,
      skipTenantHeader: true,
    }),

  approveAgencyRequest: (
    id: string,
    payload?: {
      quoted_setup_cents?: number | null;
      quoted_monthly_cents?: number | null;
      agency_notes?: string;
    }
  ) =>
    request<{
      ok: boolean;
      request: ExtensionRequest;
      enabled_modules: CrmModuleId[];
    }>(`/api/v1/agency/requests/${id}/approve`, {
      method: 'POST',
      body: payload ?? {},
      skipTenantHeader: true,
    }),

  getProfitability: (channel = 'ALL') =>
    request<ProfitabilityResponse>(
      `/api/v1/addons/profitability${buildQuery({ channel })}`
    ),

  createProfitabilityItem: (payload: {
    sku: string;
    product_name: string;
    channel: string;
    units_sold: number;
    avg_sale_price: number;
    unit_cost: number;
    shipping_cost?: number;
    commission_cost?: number;
    ad_spend?: number;
    refund_rate_pct?: number;
    period_label?: string;
  }) =>
    request<{ item: Record<string, unknown> }>(
      '/api/v1/addons/profitability/items',
      { method: 'POST', body: payload }
    ),

  deleteProfitabilityItem: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/addons/profitability/items/${id}`, {
      method: 'DELETE',
    }),

  getGrowthOverview: (channel = 'ALL') =>
    request<GrowthOverviewResponse>(
      `/api/v1/addons/growth/overview${buildQuery({ channel })}`
    ),

  getGrowthCapi: () =>
    request<GrowthCapiResponse>('/api/v1/addons/growth/capi'),

  retryGrowthCapiEvent: (id: string) =>
    request<{
      ok: boolean;
      fbtrace_id: string | null;
      events_received?: number;
      error?: string;
    }>(`/api/v1/addons/growth/capi/${id}/retry`, { method: 'POST' }),

  getGrowthMetaConfig: () =>
    request<{ config: GrowthMetaConfig }>('/api/v1/addons/growth/meta-config'),

  patchGrowthMetaConfig: (payload: {
    capi_enabled?: boolean;
    ads_sync_enabled?: boolean;
    capi_test_event_code?: string | null;
  }) =>
    request<{ ok: boolean }>('/api/v1/addons/growth/meta-config', {
      method: 'PATCH',
      body: payload,
    }),

  verifyGrowthMetaCapi: (payload: {
    pixel_id: string;
    access_token?: string;
    test_event_code?: string | null;
  }) =>
    request<{
      ok: boolean;
      pixel_id: string;
      pixel_name: string | null;
      error?: string;
    }>('/api/v1/addons/growth/meta-config/verify-capi', {
      method: 'POST',
      body: payload,
    }),

  testGrowthMetaCapi: (payload?: {
    value?: number;
    test_event_code?: string | null;
  }) =>
    request<{
      ok: boolean;
      event_id: string;
      fbtrace_id: string | null;
      events_received?: number;
      error?: string;
    }>('/api/v1/addons/growth/meta-config/test-capi', {
      method: 'POST',
      body: payload ?? {},
    }),

  verifyGrowthMetaAds: (payload: {
    ad_account_id: string;
    access_token?: string;
  }) =>
    request<{
      ok: boolean;
      ad_account_id: string;
      account_name: string | null;
      currency: string;
      error?: string;
    }>('/api/v1/addons/growth/meta-config/verify-ads', {
      method: 'POST',
      body: payload,
    }),

  syncGrowthMetaAds: (
    date_preset: 'last_7d' | 'last_30d' | 'this_month' = 'last_30d'
  ) =>
    request<GrowthMetaAdsSyncResponse>(
      '/api/v1/addons/growth/meta-config/sync-ads',
      {
        method: 'POST',
        body: { date_preset },
      }
    ),

  getGrowthCreatives: (channel = 'ALL') =>
    request<{ source: string; creatives: GrowthCreativeItem[] }>(
      `/api/v1/addons/growth/creatives${buildQuery({ channel })}`
    ),

  patchGrowthCreative: (
    id: string,
    payload: {
      tag?: GrowthCreativeItem['tag'];
      notes?: string;
    }
  ) =>
    request<{ creative: GrowthCreativeItem }>(
      `/api/v1/addons/growth/creatives/${id}`,
      { method: 'PATCH', body: payload }
    ),

  getGrowthCommissions: () =>
    request<GrowthCommissionsResponse>('/api/v1/addons/growth/commissions'),

  createGrowthCommission: (payload: {
    name: string;
    scope_type: 'GLOBAL' | 'CHANNEL' | 'PAYMENT_GATEWAY' | 'PRODUCT';
    scope_value: string;
    rate_pct: number;
    fixed_fee?: number;
    effective_from: string;
    notes?: string;
  }) =>
    request<{ rule: Record<string, unknown> }>(
      '/api/v1/addons/growth/commissions',
      { method: 'POST', body: payload }
    ),

  patchGrowthGoals: (payload: {
    period_label?: string;
    channel?: string;
    revenue_target: number;
    net_profit_target: number;
    roas_target: number;
    max_cpa_target?: number;
    min_emq_target?: number;
  }) =>
    request<{ goal: GrowthOverviewResponse['goal'] }>(
      '/api/v1/addons/growth/goals',
      { method: 'PATCH', body: payload }
    ),

  getGrowthRecommendations: () =>
    request<GrowthRecommendationsResponse>(
      '/api/v1/addons/growth/recommendations'
    ),

  refreshGrowthRecommendations: () =>
    request<{
      ok: boolean;
      generated_count: number;
      p1_cpa_alerts: number;
      p2_return_alerts: number;
      p3_stock_alerts: number;
      p4_scale_alerts: number;
    }>('/api/v1/addons/growth/recommendations/refresh', {
      method: 'POST',
    }),

  patchGrowthRecommendation: (
    id: string,
    status: 'pending' | 'applied' | 'dismissed'
  ) =>
    request<{ ok: boolean; recommendation?: Record<string, unknown> }>(
      `/api/v1/addons/growth/recommendations/${id}`,
      { method: 'PATCH', body: { status } }
    ),

  // --- FASE 10: MÓDULO RENTABILIDAD (PRODUCTOS/VARIANTES, OFERTAS, IGV PERÚ Y CRUCE CTWA) ---
  getProfitabilityConfig: () =>
    request<{
      currency: string;
      industry: string;
      active_offers_count: number;
      config: ProfitabilityTaxConfig;
    }>('/api/v1/profitability/config'),

  patchProfitabilityConfig: (payload: {
    tax_regime?: TaxRegime;
    igv_rate_pct?: number;
    prices_include_igv?: boolean;
    costs_include_igv?: boolean;
    require_offer_on_won?: boolean;
    niche_preset?: NichePreset;
    manual_ad_spend_cents?: number;
    auto_deliver_on_won?: boolean;
    capi_purchase_trigger?: 'on_won' | 'on_delivered';
  }) =>
    request<{ ok: boolean; config: ProfitabilityTaxConfig }>(
      '/api/v1/profitability/config',
      { method: 'PATCH', body: payload }
    ),

  getProfitabilityProducts: (params?: {
    q?: string;
    category?: string;
    include_inactive?: boolean;
  }) =>
    request<{
      currency: string;
      categories: string[];
      products: ProfitabilityProduct[];
    }>(
      `/api/v1/profitability/products${buildQuery({
        q: params?.q,
        category: params?.category,
        include_inactive: params?.include_inactive ? '1' : undefined,
      })}`
    ),

  createProfitabilityProduct: (payload: {
    sku?: string | null;
    name: string;
    description?: string;
    category?: string;
    product_kind?: 'physical' | 'service';
    unit_price_cents: number;
    unit_cost_cents: number;
    packaging_cost_cents?: number;
    shipping_cost_cents?: number;
    has_variants?: boolean;
    track_inventory?: boolean;
    stock_qty?: number;
    low_stock_threshold?: number;
    variant_axes?: string[];
    variants?: Array<{
      sku: string;
      variant_label: string;
      attributes?: Record<string, string>;
      unit_price_cents?: number | null;
      unit_cost_cents: number;
      stock_qty: number;
      low_stock_threshold?: number;
      active?: boolean;
    }>;
    currency?: string;
    active?: boolean;
  }) =>
    request<{ id: string; variants_created: number; variant_ids: string[] }>(
      '/api/v1/profitability/products',
      { method: 'POST', body: payload }
    ),

  patchProfitabilityProduct: (
    id: string,
    payload: {
      sku?: string | null;
      name?: string;
      description?: string;
      category?: string;
      product_kind?: 'physical' | 'service';
      unit_price_cents?: number;
      unit_cost_cents?: number;
      packaging_cost_cents?: number;
      shipping_cost_cents?: number;
      has_variants?: boolean;
      track_inventory?: boolean;
      stock_qty?: number;
      low_stock_threshold?: number;
      variant_axes?: string[];
      active?: boolean;
    }
  ) =>
    request<{ ok: boolean; id: string }>(`/api/v1/profitability/products/${id}`, {
      method: 'PATCH',
      body: payload,
    }),

  deleteProfitabilityProduct: (id: string) =>
    request<{ ok: boolean; id: string }>(`/api/v1/profitability/products/${id}`, {
      method: 'DELETE',
    }),

  addProductVariants: (
    productId: string,
    variants: Array<{
      sku: string;
      variant_label: string;
      attributes?: Record<string, string>;
      unit_price_cents?: number | null;
      unit_cost_cents: number;
      stock_qty: number;
      low_stock_threshold?: number;
      active?: boolean;
    }>
  ) =>
    request<{ ok: boolean; created_count: number; variant_ids: string[] }>(
      `/api/v1/profitability/products/${productId}/variants`,
      { method: 'POST', body: { variants } }
    ),

  patchProductVariant: (
    variantId: string,
    payload: {
      sku?: string;
      variant_label?: string;
      attributes?: Record<string, string>;
      unit_price_cents?: number | null;
      unit_cost_cents?: number;
      stock_qty?: number;
      low_stock_threshold?: number;
      active?: boolean;
    }
  ) =>
    request<{ ok: boolean; id: string }>(
      `/api/v1/profitability/variants/${variantId}`,
      { method: 'PATCH', body: payload }
    ),

  deleteProductVariant: (variantId: string) =>
    request<{ ok: boolean; id: string }>(
      `/api/v1/profitability/variants/${variantId}`,
      { method: 'DELETE' }
    ),

  getProfitabilityOffers: (includeInactive = false) =>
    request<{
      currency: string;
      tax_config: ProfitabilityTaxConfig;
      offers: SalesOffer[];
    }>(
      `/api/v1/profitability/offers${buildQuery({
        include_inactive: includeInactive ? '1' : undefined,
      })}`
    ),

  createProfitabilityOffer: (payload: {
    code?: string;
    name: string;
    description?: string;
    offer_type: OfferType;
    sale_price_cents: number;
    required_qty: number;
    free_pack_scope?: 'all' | 'categories' | 'products';
    free_pack_categories?: string[];
    free_pack_product_ids?: string[];
    tiers?: OfferTierRule[];
    components?: OfferComponent[];
    allow_price_override?: boolean;
    min_margin_pct?: number;
    estimated_shipping_cents?: number;
    payment_fee_pct?: number;
    sales_commission_pct?: number;
    active?: boolean;
  }) =>
    request<{ id: string; code: string }>('/api/v1/profitability/offers', {
      method: 'POST',
      body: payload,
    }),

  patchProfitabilityOffer: (
    offerId: string,
    payload: Partial<{
      code: string;
      name: string;
      description: string;
      offer_type: OfferType;
      sale_price_cents: number;
      required_qty: number;
      free_pack_scope: 'all' | 'categories' | 'products';
      free_pack_categories: string[];
      free_pack_product_ids: string[];
      tiers: OfferTierRule[];
      components: OfferComponent[];
      allow_price_override: boolean;
      min_margin_pct: number;
      estimated_shipping_cents: number;
      payment_fee_pct: number;
      sales_commission_pct: number;
      active: boolean;
    }>
  ) =>
    request<{ ok: boolean; id: string }>(
      `/api/v1/profitability/offers/${offerId}`,
      { method: 'PATCH', body: payload }
    ),

  deleteProfitabilityOffer: (offerId: string) =>
    request<{ ok: boolean; id: string }>(
      `/api/v1/profitability/offers/${offerId}`,
      { method: 'DELETE' }
    ),

  getProfitabilityOverview: (params?: {
    range?: 'today' | '7d' | '30d' | 'this_month' | 'all' | 'custom';
    from?: string;
    to?: string;
  }) =>
    request<ProfitabilityOverviewResponse>(
      `/api/v1/profitability/overview${buildQuery({
        range: params?.range ?? '30d',
        from: params?.from,
        to: params?.to,
      })}`
    ),

  getProfitabilityFulfillment: (params?: {
    status?: 'all' | 'delivered_unpaid' | FulfillmentStatus;
    q?: string;
  }) =>
    request<FulfillmentQueueResponse>(
      `/api/v1/profitability/fulfillment${buildQuery({
        status: params?.status ?? 'all',
        q: params?.q,
      })}`
    ),

  patchProfitabilityFulfillment: (
    saleId: string,
    payload: {
      status: FulfillmentStatus;
      actual_shipping_cents?: number | null;
      return_shipping_loss_cents?: number;
      return_reason?: string | null;
    }
  ) =>
    request<{
      ok: boolean;
      id: string;
      fulfillment_status: FulfillmentStatus;
      stock_restored: boolean;
      capi_dispatched_now: boolean;
    }>(`/api/v1/profitability/fulfillment/${saleId}`, {
      method: 'PATCH',
      body: payload,
    }),

  collectFulfillmentPayment: (
    saleId: string,
    payload: {
      amount_cents: number;
      payment_method?: PaymentMethod;
      reference_code?: string | null;
      notes?: string;
    }
  ) =>
    request<{
      ok: boolean;
      payment_id: string;
      deal_id: string;
      total_paid_cents: number;
      balance_due_cents: number;
    }>(`/api/v1/profitability/fulfillment/${saleId}/collect`, {
      method: 'POST',
      body: payload,
    }),

  getFixedExpenses: (month?: string) =>
    request<FixedExpensesResponse>(
      `/api/v1/profitability/expenses${buildQuery({ month })}`
    ),

  createFixedExpense: (payload: {
    period_month: string;
    category: string;
    name: string;
    amount_cents: number;
    recurring?: boolean;
    notes?: string;
  }) =>
    request<{ expense: FixedExpense }>('/api/v1/profitability/expenses', {
      method: 'POST',
      body: payload,
    }),

  patchFixedExpense: (
    id: string,
    payload: Partial<{
      period_month: string;
      category: string;
      name: string;
      amount_cents: number;
      recurring: boolean;
      notes: string;
    }>
  ) =>
    request<{ ok: boolean; id: string }>(`/api/v1/profitability/expenses/${id}`, {
      method: 'PATCH',
      body: payload,
    }),

  deleteFixedExpense: (id: string) =>
    request<{ ok: boolean; id: string }>(`/api/v1/profitability/expenses/${id}`, {
      method: 'DELETE',
    }),

  duplicatePreviousFixedExpenses: (target_month: string) =>
    request<{
      ok: boolean;
      source_month: string;
      target_month: string;
      copied_count: number;
    }>('/api/v1/profitability/expenses/duplicate-previous', {
      method: 'POST',
      body: { target_month },
    }),

  // --- FASE 13: ASISTENTE COPILOTO ENTON (SIMULADOR + CONSULTAS EN VIVO) ---
  getAssistantContext: (repurchaseDays = 30) =>
    request<AssistantContextResponse>(
      `/api/v1/assistant/context${buildQuery({
        repurchase_days: repurchaseDays,
      })}`
    ),

  askAssistant: (payload: {
    question: string;
    intent?: string;
    repurchase_days?: number;
  }) =>
    request<AssistantAskResponse>('/api/v1/assistant/ask', {
      method: 'POST',
      body: payload,
    }),

  // --- FASE 14: IMPORTADOR MASIVO EXCEL/CSV + REPOSICIÓN + KÁRDEX ---
  importProfitabilityProducts: (payload: {
    mode: 'upsert' | 'create_only';
    update_stock_mode: 'set' | 'add';
    rows: BulkImportProductRow[];
  }) =>
    request<BulkImportProductsResponse>('/api/v1/profitability/products/import', {
      method: 'POST',
      body: payload,
    }),

  restockProductVariant: (
    variantId: string,
    payload: {
      qty_delta: number;
      movement_type?: 'restock' | 'manual_adjustment';
      new_unit_cost_cents?: number | null;
      notes?: string;
    }
  ) =>
    request<{
      ok: boolean;
      movement_id: string;
      variant_id: string;
      qty_before: number;
      qty_after: number;
      unit_cost_cents: number;
    }>(`/api/v1/profitability/variants/${variantId}/restock`, {
      method: 'POST',
      body: payload,
    }),

  getStockKardex: (params?: {
    variant_id?: string;
    movement_type?: string;
    q?: string;
    limit?: number;
  }) =>
    request<StockKardexResponse>(
      `/api/v1/profitability/kardex${buildQuery(params ?? {})}`
    ),

  getStockReplenishment: (coverDays = 30) =>
    request<ReplenishmentResponse>(
      `/api/v1/profitability/replenishment${buildQuery({
        cover_days: coverDays,
      })}`
    ),

  // --- FASE 15: FLUJOS DE TRABAJO (WORKFLOWS) + TRACKING PÚBLICO ---
  getWorkflows: () => request<WorkflowsListResponse>('/api/v1/workflows'),

  createWorkflow: (payload: {
    name: string;
    description?: string;
    trigger_event: WorkflowTriggerEvent;
    delay_days?: number;
    action_type: WorkflowActionType;
    whatsapp_mode?: 'text' | 'meta_template';
    message_template?: string;
    meta_template_name?: string | null;
    meta_template_language?: string;
    meta_template_params?: string[];
    task_title_template?: string;
    task_due_hours?: number;
    webhook_url?: string | null;
    steps?: WorkflowStepNode[];
    active?: boolean;
    auto_send_whatsapp?: boolean;
  }) =>
    request<{ workflow: AutomationWorkflow }>('/api/v1/workflows', {
      method: 'POST',
      body: payload,
    }),

  patchWorkflow: (
    id: string,
    payload: Partial<{
      name: string;
      description: string;
      trigger_event: WorkflowTriggerEvent;
      delay_days: number;
      action_type: WorkflowActionType;
      whatsapp_mode: 'text' | 'meta_template';
      message_template: string;
      meta_template_name: string | null;
      meta_template_language: string;
      meta_template_params: string[];
      task_title_template: string;
      task_due_hours: number;
      webhook_url: string | null;
      steps: WorkflowStepNode[];
      active: boolean;
      auto_send_whatsapp: boolean;
    }>
  ) =>
    request<{ ok: boolean; workflow: AutomationWorkflow }>(
      `/api/v1/workflows/${id}`,
      { method: 'PATCH', body: payload }
    ),

  deleteWorkflow: (id: string) =>
    request<{ ok: boolean; id: string }>(`/api/v1/workflows/${id}`, {
      method: 'DELETE',
    }),

  testWorkflow: (
    id: string,
    payload?: { contact_name?: string; contact_phone?: string | null }
  ) =>
    request<{
      ok: boolean;
      rendered_preview: string;
      executed: number;
      sent: number;
      ready_manual: number;
      tasks_created: number;
      failed: number;
    }>(`/api/v1/workflows/${id}/test`, {
      method: 'POST',
      body: payload ?? {},
    }),

  runRepurchaseWorkflow: (id: string) =>
    request<{
      ok: boolean;
      candidates_found: number;
      executed: number;
      sent: number;
      ready_manual: number;
    }>(`/api/v1/workflows/${id}/run-repurchase`, {
      method: 'POST',
    }),

  getPublicOrderTracking: (token: string) =>
    request<PublicOrderTrackingResponse>(
      `/api/v1/public/track/${encodeURIComponent(token)}`,
      {
        skipAuth: true,
        skipTenantHeader: true,
      }
    ),

  // --- FASE 16: LIQUIDACIÓN AUTOMÁTICA DE COMISIONES DE ASESORES ---
  getCommissionsSummary: (month?: string) =>
    request<CommissionsSummaryResponse>(
      `/api/v1/commissions/summary${buildQuery({ month })}`
    ),

  getRepCommissionsDetail: (userId: string, month?: string) =>
    request<CommissionRepDetailResponse>(
      `/api/v1/commissions/rep/${encodeURIComponent(userId)}${buildQuery({ month })}`
    ),

  upsertRepCommissionRule: (
    userId: string,
    payload: {
      commission_mode: CommissionMode;
      rate_pct: number;
      fixed_per_order_cents: number;
      eligibility_rule: CommissionEligibilityRule;
      monthly_goal_cents: number;
      goal_bonus_cents: number;
      return_penalty_cents: number;
      active?: boolean;
      notes?: string;
    }
  ) =>
    request<{ ok: boolean; rule: RepCommissionRule }>(
      `/api/v1/commissions/rules/${encodeURIComponent(userId)}`,
      { method: 'PUT', body: payload }
    ),

  createCommissionSettlement: (payload: {
    period_month: string;
    user_id?: string;
    settle_all?: boolean;
    manual_adjustment_cents?: number;
    notes?: string;
    mark_as_paid?: boolean;
    payment_method?: 'TRANSFER' | 'YAPE_PLIN' | 'CASH' | 'OTHER' | null;
    payment_reference?: string | null;
  }) =>
    request<{
      ok: boolean;
      created_count: number;
      total_payout_cents: number;
      settlements: Array<{
        id: string;
        user_id: string;
        rep_name: string;
        eligible_orders_count: number;
        total_payout_cents: number;
        status: string;
      }>;
    }>('/api/v1/commissions/settlements', {
      method: 'POST',
      body: payload,
    }),

  getCommissionSettlementDetail: (settlementId: string) =>
    request<CommissionSettlementDetailResponse>(
      `/api/v1/commissions/settlements/${encodeURIComponent(settlementId)}`
    ),

  patchCommissionSettlement: (
    settlementId: string,
    payload: {
      status: 'paid' | 'voided';
      payment_method?: 'TRANSFER' | 'YAPE_PLIN' | 'CASH' | 'OTHER' | null;
      payment_reference?: string | null;
      notes?: string;
    }
  ) =>
    request<{ ok: boolean; id: string; status: string }>(
      `/api/v1/commissions/settlements/${encodeURIComponent(settlementId)}`,
      { method: 'PATCH', body: payload }
    ),

  // --- Logística de Rótulos / Guías de Despacho (Fase 22) ---
  patchFulfillmentShipping: (
    saleId: string,
    payload: {
      courier_name?: string | null;
      shipping_address?: string | null;
      shipping_reference?: string | null;
      courier_tracking_code?: string | null;
      mark_printed?: boolean;
    }
  ) =>
    request<{
      ok: boolean;
      id: string;
      courier_name: string | null;
      shipping_address: string | null;
      shipping_reference: string | null;
      courier_tracking_code: string | null;
      label_printed_at: string | null;
    }>(`/api/v1/profitability/fulfillment/${encodeURIComponent(saleId)}/shipping`, {
      method: 'PATCH',
      body: payload,
    }),

  markFulfillmentLabelsPrinted: (saleIds: string[]) =>
    request<{ ok: boolean; marked_count: number; label_printed_at: string }>(
      '/api/v1/profitability/fulfillment/mark-printed',
      {
        method: 'POST',
        body: { sale_ids: saleIds },
      }
    ),

  // --- Campañas / Broadcasts de Recompra con Plantillas Meta (CPA S/ 0) ---
  getRepurchaseAudience: (params?: {
    min_days?: number;
    cooldown_days?: number;
    q?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.min_days != null) qs.set('min_days', String(params.min_days));
    if (params?.cooldown_days != null) {
      qs.set('cooldown_days', String(params.cooldown_days));
    }
    if (params?.q?.trim()) qs.set('q', params.q.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<RepurchaseAudienceResponse>(
      `/api/v1/broadcasts/repurchase-audience${suffix}`
    );
  },

  getBroadcastCampaigns: () =>
    request<BroadcastCampaignsResponse>('/api/v1/broadcasts/campaigns'),

  getBroadcastCampaignDetail: (campaignId: string) =>
    request<BroadcastCampaignDetailResponse>(
      `/api/v1/broadcasts/campaigns/${encodeURIComponent(campaignId)}`
    ),

  launchRepurchaseBroadcast: (payload: {
    name: string;
    template_name: string;
    template_language?: string;
    template_body_preview?: string;
    template_param_templates?: string[];
    contact_ids: string[];
    min_days_since_delivery?: number;
    skip_recent_cooldown_days?: number;
  }) =>
    request<LaunchRepurchaseBroadcastResponse>(
      '/api/v1/broadcasts/repurchase/launch',
      {
        method: 'POST',
        body: payload,
      }
    ),

  // --- Núcleo SaaS de Agencia (MRR, Cobranza, Límites, Monitor Cloudflare y Recuperación Clave) ---
  getAgencySaasOverview: () =>
    request<AgencySaasOverviewResponse>('/api/v1/agency/saas/overview', {
      skipTenantHeader: true,
    }),

  patchAgencyTenantSubscription: (
    tenantId: string,
    payload: {
      plan?: TenantPlan;
      status?: TenantStatus;
      monthly_price_cents?: number;
      billing_currency?: string;
      billing_cycle?: BillingCycle;
      billing_status?: BillingStatus;
      trial_ends_at?: string | null;
      next_billing_at?: string | null;
      billing_contact_phone?: string | null;
      billing_notes?: string;
      max_users?: number;
      max_monthly_conversations?: number;
      max_storage_mb?: number;
      ai_daily_limit?: number;
      media_retention_days?: number;
      ai_suite_override?: boolean;
      apply_plan_preset?: boolean;
    }
  ) =>
    request<{ ok: boolean; tenant_id: string }>(
      `/api/v1/agency/tenants/${encodeURIComponent(tenantId)}/subscription`,
      { method: 'PATCH', body: payload, skipTenantHeader: true }
    ),

  getAgencyTenantBillingPayments: (tenantId: string) =>
    request<{ payments: TenantBillingPayment[] }>(
      `/api/v1/agency/tenants/${encodeURIComponent(tenantId)}/billing-payments`,
      { skipTenantHeader: true }
    ),

  recordAgencyTenantBillingPayment: (
    tenantId: string,
    payload: {
      amount_cents: number;
      currency: string;
      payment_method: 'TRANSFER' | 'YAPE_PLIN' | 'CARD' | 'CASH' | 'OTHER';
      period_label: string;
      reference_code?: string | null;
      notes?: string;
      advance_next_billing?: boolean;
      reactivate_tenant?: boolean;
    }
  ) =>
    request<{
      ok: boolean;
      payment_id: string;
      next_billing_at: string | null;
      status: string;
    }>(
      `/api/v1/agency/tenants/${encodeURIComponent(tenantId)}/billing-payments`,
      { method: 'POST', body: payload, skipTenantHeader: true }
    ),

  issueAgencyUserResetLink: (userId: string) =>
    request<{
      ok: boolean;
      user_email: string;
      expires_at: string;
      reset_url: string;
    }>(`/api/v1/agency/users/${encodeURIComponent(userId)}/reset-link`, {
      method: 'POST',
      skipTenantHeader: true,
    }),

  dismissDashboardOnboarding: () =>
    request<{ ok: boolean }>('/api/v1/dashboard/onboarding/dismiss', {
      method: 'POST',
    }),

  forgotPassword: (email: string) =>
    request<{ ok: boolean; email_sent?: boolean; message: string }>(
      '/api/v1/auth/forgot-password',
      {
        method: 'POST',
        body: { email },
        skipAuth: true,
        skipTenantHeader: true,
      }
    ),

  resetPassword: (token: string, new_password: string) =>
    request<{ ok: boolean; email: string; message: string }>(
      '/api/v1/auth/reset-password',
      {
        method: 'POST',
        body: { token, new_password },
        skipAuth: true,
        skipTenantHeader: true,
      }
    ),

  // --- FASE 24: AUTO-CONFIRMACIÓN DE ENVÍO + VOUCHER (/confirm/:token) ---
  getOrderConfirmations: (params?: {
    conversation_id?: string;
    deal_id?: string;
    deal_offer_sale_id?: string;
    status?: string;
  }) =>
    request<{ confirmations: OrderConfirmationItem[] }>(
      `/api/v1/confirmations${buildQuery(params ?? {})}`
    ),

  createOrderConfirmation: (payload: {
    conversation_id?: string | null;
    contact_id?: string | null;
    deal_id?: string | null;
    deal_offer_sale_id?: string | null;
    order_summary_text?: string;
    expected_amount_cents?: number;
    expires_in_days?: number;
    send_to_conversation?: boolean;
    custom_message?: string;
    public_base_url?: string;
  }) =>
    request<{
      confirmation: OrderConfirmationItem;
      public_url: string;
      confirm_path: string;
      sent_message: { id: string; body: string; delivery_status: string; mode: string } | null;
      message_skipped_reason: string | null;
    }>('/api/v1/confirmations', {
      method: 'POST',
      body: {
        ...payload,
        public_base_url:
          payload.public_base_url ??
          (typeof window !== 'undefined' ? window.location.origin : undefined),
      },
    }),

  applyOrderConfirmationPayment: (
    id: string,
    payload?: {
      deal_id?: string;
      amount_cents?: number;
      payment_method?: PaymentMethod;
      reference_code?: string | null;
      notes?: string;
    }
  ) =>
    request<{
      ok: boolean;
      payment_id: string;
      deal_id: string;
      amount_cents: number;
      payment_method: PaymentMethod;
    }>(`/api/v1/confirmations/${encodeURIComponent(id)}/apply-payment`, {
      method: 'POST',
      body: payload ?? {},
    }),

  getPublicOrderConfirm: (token: string) =>
    request<PublicOrderConfirmResponse>(
      `/api/v1/public/confirm/${encodeURIComponent(token)}`,
      { skipAuth: true, skipTenantHeader: true }
    ),

  uploadPublicConfirmVoucher: async (
    token: string,
    file: File
  ): Promise<{
    voucher_media_id: string;
    filename: string;
    size_bytes: number;
    storage_backend: 'r2' | 'd1';
  }> => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(
      `${API_BASE_URL}/api/v1/public/confirm/${encodeURIComponent(token)}/voucher`,
      {
        method: 'POST',
        body: form,
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new ApiError(
        res.status,
        (data as { error?: string }).error || 'No se pudo subir el comprobante.',
        data
      );
    }
    return data as {
      voucher_media_id: string;
      filename: string;
      size_bytes: number;
      storage_backend: 'r2' | 'd1';
    };
  },

  submitPublicOrderConfirm: (
    token: string,
    payload: {
      customer_full_name: string;
      customer_document_id: string;
      customer_phone: string;
      shipping_type: OrderConfirmationShippingType;
      courier_name?: string | null;
      city: string;
      district?: string | null;
      shipping_address: string;
      shipping_reference?: string | null;
      selected_variant_notes?: string | null;
      payment_mode: OrderConfirmationPaymentMode;
      paid_amount_cents?: number;
      payment_reference_code?: string | null;
      voucher_media_id?: string | null;
      customer_notes?: string | null;
    }
  ) =>
    request<{
      ok: boolean;
      status: string;
      tracking_token: string | null;
      courier_name: string;
      shipping_address: string;
      has_voucher: boolean;
    }>(`/api/v1/public/confirm/${encodeURIComponent(token)}`, {
      method: 'POST',
      body: payload,
      skipAuth: true,
      skipTenantHeader: true,
    }),

  // --- FASE 26: NOTIFICACIONES DESKTOP/MÓVIL, WEB PUSH (VAPID) E INSTAGRAM DM ---
  getNotifications: (params?: { unread_only?: boolean; limit?: number }) =>
    request<NotificationsListResponse>(
      `/api/v1/notifications${buildQuery({
        unread_only: params?.unread_only ? 1 : undefined,
        limit: params?.limit,
      })}`
    ),

  markNotificationRead: (id: string) =>
    request<{ ok: boolean; id: string }>(
      `/api/v1/notifications/${encodeURIComponent(id)}/read`,
      { method: 'PATCH' }
    ),

  markAllNotificationsRead: () =>
    request<{ ok: boolean }>('/api/v1/notifications/read-all', {
      method: 'POST',
    }),

  getNotificationPreferences: () =>
    request<NotificationPreferencesResponse>('/api/v1/notifications/preferences'),

  patchNotificationPreferences: (
    payload: Partial<UserNotificationPreferences>
  ) =>
    request<{ ok: boolean; preferences: UserNotificationPreferences }>(
      '/api/v1/notifications/preferences',
      { method: 'PATCH', body: payload }
    ),

  getPushVapidKey: () =>
    request<{ public_key: string }>('/api/v1/notifications/push/vapid-key'),

  subscribePushDevice: (payload: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    device_label?: string;
  }) =>
    request<{ ok: boolean; device_label: string }>(
      '/api/v1/notifications/push/subscribe',
      { method: 'POST', body: payload }
    ),

  unsubscribePushDevice: (endpoint: string) =>
    request<{ ok: boolean }>('/api/v1/notifications/push/subscribe', {
      method: 'DELETE',
      body: { endpoint },
    }),

  sendTestNotification: () =>
    request<{
      ok: boolean;
      in_app_created: boolean;
      push_devices: number;
      push_sent: number;
    }>('/api/v1/notifications/test', {
      method: 'POST',
    }),

  verifyInstagramChannel: (payload: {
    account_id: string;
    access_token?: string;
    app_secret?: string;
    display_name?: string;
  }) =>
    request<VerifyInstagramChannelResponse>(
      '/api/v1/settings/channels/instagram/verify',
      { method: 'POST', body: payload }
    ),

  // --- FASE 27 (PRIORIDAD 4): PRE-VENDEDOR IA 24/7 + AUDITORÍA COMERCIAL IA ---
  getAiPresellerConfig: () =>
    request<AiPresellerBundleResponse>('/api/v1/settings/ai-preseller'),

  patchAiPresellerConfig: (payload: Partial<AiPresellerConfig>) =>
    request<{ ok: boolean } & AiPresellerBundleResponse>(
      '/api/v1/settings/ai-preseller',
      { method: 'PATCH', body: payload }
    ),

  simulateAiPreseller: (payload: { message: string; contact_name?: string }) =>
    request<AiPresellerSimulateResponse>(
      '/api/v1/settings/ai-preseller/simulate',
      { method: 'POST', body: payload }
    ),

  toggleConversationAiPreseller: (conversationId: string, paused: boolean) =>
    request<{ ok: boolean; id: string; ai_preseller_paused: boolean }>(
      `/api/v1/inbox/conversations/${encodeURIComponent(conversationId)}/ai-preseller`,
      { method: 'PATCH', body: { paused } }
    ),

  getAiCommercialAudits: (days = 30) =>
    request<AiCommercialAuditOverviewResponse>(
      `/api/v1/reports/ai-audit${buildQuery({ days })}`
    ),

  runAiCommercialAudit: (payload?: {
    days?: number;
    conversation_id?: string | null;
  }) =>
    request<{ ok: boolean; audit: AiCommercialAuditRecord }>(
      '/api/v1/reports/ai-audit/run',
      { method: 'POST', body: payload ?? {} }
    ),
};
