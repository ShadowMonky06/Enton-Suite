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

export type ExtensionId =
  | 'ext_entongrowth'
  | 'ext_ai_agent'
  | 'ext_pay'
  | 'ext_retention'
  | 'ext_invoicing';

export type AddonStatus = 'active' | 'trial' | 'inactive';
export type WorkspaceMode = 'suite' | 'standalone';

export interface TenantAddonRecord {
  addon_id: AddonId;
  status: AddonStatus;
  billing_mode?: 'included' | 'addon' | 'standalone';
  trial_ends_at?: string | null;
}

export interface TenantExtensionRecord {
  extension_id: ExtensionId;
  status: AddonStatus;
  activated_at?: string;
  notes?: string;
}

export type ExtensionRequestStatus =
  | 'pending'
  | 'in_review'
  | 'quoted'
  | 'approved'
  | 'rejected';

export interface ExtensionRequest {
  id: string;
  tenant_id: string;
  tenant_name?: string;
  tenant_slug?: string;
  tenant_plan?: TenantPlan;
  tenant_industry?: string;
  item_type: 'extension' | 'addon';
  item_id: string;
  item_name: string;
  requested_by_user_id?: string | null;
  requested_by_name: string;
  client_notes: string;
  priority: 'low' | 'medium' | 'high';
  status: ExtensionRequestStatus;
  quoted_setup_cents: number | null;
  quoted_monthly_cents: number | null;
  currency: string;
  agency_notes: string;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CatalogExtensionItem {
  id: ExtensionId | AddonId;
  item_type: 'extension' | 'addon';
  name: string;
  tagline: string;
  description: string;
  category: string;
  availability: 'available' | 'custom_quote';
  highlights: string[];
  enables_modules: CrmModuleId[];
  enables_addons: AddonId[];
  enables_extension?: ExtensionId;
  suggested_tier: string;
  is_active: boolean;
  latest_request: ExtensionRequest | null;
}

export type TenantPlan = 'Prueba' | 'Crece' | 'Pro' | 'Escala' | 'Ascensión';
export type TenantStatus = 'active' | 'trial' | 'suspended';
export type BusinessModel = 'B2C' | 'B2B' | 'HYBRID';
export type LoginMotionStyle =
  | 'aurora'
  | 'pulse-grid'
  | 'floating-orbs'
  | 'diagonal-beams';

export interface TenantBrand {
  id: string;
  slug: string;
  name: string;
  industry: string;
  logo_url: string | null;
  brand_primary: string;
  brand_secondary: string;
  login_motion: LoginMotionStyle;
  tagline: string;
  email_domain: string | null;
}

export interface Tenant extends TenantBrand {
  currency: string;
  timezone: string;
  plan: TenantPlan;
  status: TenantStatus;
  business_model: BusinessModel;
  enabled_modules: CrmModuleId[];
  workspace_mode?: WorkspaceMode;
  standalone_addon_id?: AddonId | null;
  addons?: TenantAddonRecord[];
  has_growth_connection?: boolean;
  growth_api_url?: string | null;
  growth_tenant_id?: string | null;
  restrict_reps_to_own_records?: boolean;
  allow_member_csv_export?: boolean;
  active_users_count?: number;
  contacts_count?: number;
  companies_count?: number;
  open_deals_count?: number;
  open_pipeline_cents?: number;
  created_at?: string;
}

export type UserAccountStatus = 'active' | 'trial' | 'inactive';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  role_label: string;
  tenant_id: string | null;
  account_status?: UserAccountStatus;
  trial_ends_at?: string | null;
  allowed_modules: CrmModuleId[];
}

export interface AgencyUser extends AuthUser {
  active: boolean;
  account_status: UserAccountStatus;
  trial_ends_at: string | null;
  tenant_name: string | null;
  tenant_status?: TenantStatus | null;
  created_at: string;
}

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  role_label: string;
  active: boolean;
}

export interface AuditActivity {
  id: string;
  tenant_id: string | null;
  tenant_name: string;
  actor_name: string;
  category: 'AUTH' | 'TENANT' | 'USER' | 'PIPELINE' | 'CRM';
  event: string;
  message: string;
  created_at: string;
}

export type CompanySize = '1-10' | '11-50' | '51-200' | '201-500' | '500+';
export type AccountStatus = 'prospect' | 'active_client' | 'inactive' | 'churned';

export interface Company {
  id: string;
  tenant_id: string;
  name: string;
  legal_name: string | null;
  tax_id: string | null;
  domain: string | null;
  industry: string;
  company_size: CompanySize;
  website: string | null;
  phone: string | null;
  country: string | null;
  city: string | null;
  account_status: AccountStatus;
  owner_id: string | null;
  owner_name?: string | null;
  contacts_count?: number;
  open_deals_count?: number;
  open_pipeline_cents?: number;
  won_revenue_cents?: number;
  created_at: string;
  updated_at: string;
}

export type BuyingRole =
  | 'decision_maker'
  | 'champion'
  | 'influencer'
  | 'procurement'
  | 'end_user'
  | 'other';

export type LifecycleStage = 'lead' | 'qualified' | 'customer' | 'inactive';

export type LeadSource =
  | 'META'
  | 'GOOGLE'
  | 'TIKTOK'
  | 'WEB'
  | 'WHATSAPP'
  | 'LINKEDIN'
  | 'REFERRAL'
  | 'OUTBOUND'
  | 'MANUAL';

export interface Contact {
  id: string;
  tenant_id: string;
  company_id: string | null;
  company_name?: string | null;
  company_domain?: string | null;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  whatsapp_username?: string | null;
  whatsapp_bsuid?: string | null;
  document_id?: string | null;
  instagram_handle?: string | null;
  city?: string | null;
  country?: string | null;
  interest?: string | null;
  job_title: string | null;
  buying_role: BuyingRole;
  linkedin_url: string | null;
  lifecycle_stage: LifecycleStage;
  source: LeadSource;
  utm_campaign: string | null;
  external_lead_id: string | null;
  ctwa_clid?: string | null;
  ctwa_ad_id?: string | null;
  ctwa_headline?: string | null;
  ctwa_source_url?: string | null;
  ctwa_captured_at?: string | null;
  owner_id: string | null;
  owner_name?: string | null;
  open_deals_count?: number;
  won_revenue_cents?: number;
  custom_fields?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export type StageType = 'open' | 'won' | 'lost';

export interface PipelineStage {
  id: string;
  tenant_id: string;
  pipeline_id: string;
  name: string;
  color: string;
  position: number;
  probability_pct: number;
  stage_type: StageType;
  rotting_days?: number;
  deals_count?: number;
  total_amount_cents?: number;
}

export interface Pipeline {
  id: string;
  tenant_id: string;
  name: string;
  is_default: boolean;
  stages: PipelineStage[];
}

export interface Deal {
  id: string;
  tenant_id: string;
  pipeline_id: string;
  pipeline_name?: string;
  stage_id: string;
  stage_name?: string;
  stage_color?: string;
  probability_pct?: number;
  stage_type?: StageType;
  rotting_days?: number;
  company_id: string | null;
  company_name?: string | null;
  company_domain?: string | null;
  company_industry?: string | null;
  primary_contact_id: string | null;
  primary_contact_name?: string | null;
  primary_contact_email?: string | null;
  primary_contact_phone?: string | null;
  primary_contact_whatsapp_username?: string | null;
  primary_contact_whatsapp_bsuid?: string | null;
  primary_contact_job_title?: string | null;
  owner_id: string | null;
  owner_name?: string | null;
  title: string;
  amount_cents: number;
  currency: string;
  position: number;
  status: StageType;
  lost_reason: string | null;
  expected_close_date: string | null;
  stage_entered_at?: string | null;
  closed_at: string | null;
  paid_cents?: number;
  offer_sales_count?: number;
  custom_fields?: Record<string, unknown>;
  source: LeadSource;
  created_at: string;
  updated_at: string;
}

export type ActivityType =
  | 'note'
  | 'call'
  | 'meeting'
  | 'email'
  | 'whatsapp'
  | 'task'
  | 'system_event';

export type TaskPriority = 'low' | 'medium' | 'high';

export interface Activity {
  id: string;
  tenant_id: string;
  type: ActivityType;
  title: string;
  body: string;
  due_at: string | null;
  completed_at: string | null;
  priority: TaskPriority;
  actor_user_id: string | null;
  actor_name?: string | null;
  assigned_to_user_id: string | null;
  assigned_to_name?: string | null;
  company_id: string | null;
  company_name?: string | null;
  contact_id: string | null;
  contact_name?: string | null;
  deal_id: string | null;
  deal_title?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
  usage_count?: number;
}

export interface CompanyDetail360 {
  company: Company;
  summary: {
    contacts_count: number;
    open_deals_count: number;
    open_pipeline_cents: number;
    won_deals_count: number;
    won_revenue_cents: number;
  };
  tags: Tag[];
  contacts: Contact[];
  deals: Deal[];
  timeline: Activity[];
}

export interface ContactDetail {
  contact: Contact;
  summary: {
    open_deals_count: number;
    open_pipeline_cents: number;
    won_deals_count: number;
    won_revenue_cents: number;
  };
  deals: Deal[];
  tags: Tag[];
  timeline: Activity[];
}

export interface DealDetail {
  deal: Deal;
  tags: Tag[];
  timeline: Activity[];
  items?: DealItem[];
  payments?: DealPayment[];
  offer_sales?: DealOfferSale[];
}

export interface DashboardOnboardingStep {
  id: string;
  title: string;
  description: string;
  completed: boolean;
  route: string;
  cta: string;
}

export interface DashboardSummary {
  currency: string;
  business_model: BusinessModel;
  subscription?: {
    plan: string;
    status: TenantStatus;
    billing_status: string;
    trial_ends_at: string | null;
    next_billing_at: string | null;
    days_until_due: number | null;
    active_users: number;
    max_users: number;
  } | null;
  onboarding?: {
    dismissed: boolean;
    completed_count: number;
    total_count: number;
    progress_pct: number;
    steps: DashboardOnboardingStep[];
  } | null;
  kpis: {
    open_deals_count: number;
    open_pipeline_cents: number;
    weighted_forecast_cents: number;
    won_month_count: number;
    won_month_cents: number;
    win_rate_pct: number;
    overdue_tasks_count: number;
    today_tasks_count: number;
    total_pending_tasks_count: number;
    companies_count: number;
    contacts_count: number;
  };
  funnel: Array<{
    stage_id: string;
    stage_name: string;
    color: string;
    position: number;
    stage_type: StageType;
    probability_pct: number;
    deals_count: number;
    amount_cents: number;
  }>;
  upcoming_tasks: Array<{
    id: string;
    title: string;
    due_at: string | null;
    priority: TaskPriority;
    company_id: string | null;
    contact_id: string | null;
    deal_id: string | null;
    company_name: string | null;
    contact_name: string | null;
    deal_title: string | null;
    assigned_to_name: string | null;
  }>;
  recent_deals: Array<{
    id: string;
    title: string;
    amount_cents: number;
    currency: string;
    status: StageType;
    expected_close_date: string | null;
    stage_name: string;
    stage_color: string;
    company_name: string | null;
    primary_contact_name: string | null;
    owner_name: string | null;
  }>;
}

export interface GlobalSearchResults {
  companies: Array<{
    id: string;
    name: string;
    domain: string | null;
    industry: string;
    account_status: AccountStatus;
  }>;
  contacts: Array<{
    id: string;
    first_name: string;
    last_name: string;
    email: string | null;
    phone: string | null;
    whatsapp_username?: string | null;
    whatsapp_bsuid?: string | null;
    interest: string | null;
    job_title: string | null;
    company_id: string | null;
    company_name: string | null;
  }>;
  deals: Array<{
    id: string;
    title: string;
    amount_cents: number;
    currency: string;
    status: StageType;
    company_name: string | null;
    primary_contact_name: string | null;
    stage_name: string;
    stage_color: string;
  }>;
}

// --- FASE 2: BANDEJA OMNICANAL, CANALES Y AUTOMATIZACIÓN ---
export type InboxChannel = 'WHATSAPP' | 'EMAIL' | 'INSTAGRAM' | 'WEBCHAT';
export type ConversationStatus = 'open' | 'pending' | 'resolved';
export type MessageDirection = 'inbound' | 'outbound' | 'internal_note';
export type MessageDeliveryStatus =
  | 'received'
  | 'queued'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed';

export interface ConversationListItem {
  id: string;
  tenant_id: string;
  contact_id: string;
  company_id: string | null;
  deal_id: string | null;
  channel: InboxChannel;
  external_thread_id: string | null;
  subject: string | null;
  status: ConversationStatus;
  assigned_to_user_id: string | null;
  assigned_to_name?: string | null;
  unread_count: number;
  last_message_preview: string;
  last_message_at: string;
  last_inbound_at: string | null;
  last_outbound_at?: string | null;
  waiting_since?: string | null;
  waiting_minutes?: number | null;
  sla_state?: ConversationSlaState;
  first_response_seconds?: number | null;
  ai_preseller_paused?: number;
  ai_preseller_turns_used?: number;
  ai_preseller_handoff_reason?: string | null;
  updated_at?: string;
  contact_name: string;
  contact_phone: string | null;
  contact_whatsapp_username?: string | null;
  contact_whatsapp_bsuid?: string | null;
  contact_email: string | null;
  contact_source: LeadSource;
  contact_lifecycle: LifecycleStage;
  company_name?: string | null;
  deal_title?: string | null;
  deal_amount_cents?: number | null;
}

export type MediaCategory = 'logo' | 'voucher' | 'inbox_attachment' | 'deal_file';

export interface MediaFileSummary {
  id: string;
  category: MediaCategory;
  filename: string;
  content_type: string;
  size_bytes: number;
  storage_backend: 'r2' | 'd1';
  is_public: boolean;
  public_url: string | null;
  signed_url: string;
  created_at: string;
}

export interface MediaStorageStatus {
  backend: 'r2' | 'd1';
  r2_enabled: boolean;
  bucket_name: string;
  max_file_bytes: number;
  max_logo_bytes: number;
}

export interface MediaStorageStats {
  backend: 'r2' | 'd1';
  media_retention_days: number;
  total_files: number;
  total_bytes: number;
  by_category: Array<{
    category: string;
    files_count: number;
    total_bytes: number;
  }>;
}

export interface InboxRealtimeEvent {
  type:
    | 'message_inbound'
    | 'message_outbound'
    | 'status_update'
    | 'conversation_updated'
    | 'conversation_read';
  conversation_id: string;
  assigned_to_user_id?: string | null;
  preview?: string | null;
  contact_name?: string | null;
  channel?: string | null;
  ts: string;
}

export interface MessageReplySnapshot {
  id: string;
  body: string;
  sender_type: 'contact' | 'agent' | 'system' | string;
  sender_name?: string | null;
}

export interface MessageReaction {
  emoji: string;
  actor: 'agent' | 'contact';
  actor_id: string;
  actor_name?: string;
  ts?: string;
}

export interface InboxMessage {
  id: string;
  conversation_id: string;
  direction: MessageDirection;
  sender_type: 'contact' | 'agent' | 'system';
  sender_user_id: string | null;
  sender_user_name?: string | null;
  body: string;
  subject: string | null;
  delivery_status: MessageDeliveryStatus;
  external_message_id: string | null;
  error_message: string | null;
  metadata_json?: string | null;
  attachment_media_id?: string | null;
  attachment?: MediaFileSummary | null;
  created_at: string;
}

export interface WhatsAppWindowState {
  is_open: boolean;
  expires_at: string | null;
  remaining_minutes: number;
  requires_template: boolean;
  last_inbound_at: string | null;
}

export interface MetaWhatsAppTemplateButton {
  type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER';
  text: string;
  url?: string;
  phone_number?: string;
}

export interface MetaWhatsAppTemplate {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  body_text: string;
  variable_count: number;
  header_text?: string | null;
  footer_text?: string | null;
  buttons?: MetaWhatsAppTemplateButton[];
  rejected_reason?: string | null;
  body_examples?: string[];
  header_example?: string | null;
  variable_map?: {
    header: string | null;
    body: string[];
  } | null;
}

export interface ConversationDetail {
  conversation: ConversationListItem;
  messages: InboxMessage[];
  has_more_messages?: boolean;
  whatsapp_window?: WhatsAppWindowState | null;
  order_confirmations?: OrderConfirmationItem[];
  channel_status: {
    channel: InboxChannel;
    provider: string;
    status: 'connected' | 'sandbox' | 'disconnected';
    display_name: string;
    display_phone_number?: string | null;
    verified_name?: string | null;
    has_waba_id?: boolean;
  };
  crm_context: {
    contact: Contact;
    company: Pick<
      Company,
      'id' | 'name' | 'domain' | 'industry' | 'account_status' | 'phone'
    > | null;
    deals: Deal[];
    stages: PipelineStage[];
    tags?: Tag[];
  };
}

export interface MetaWebhookDiagnostic {
  received_at: string;
  fields: string[];
  raw_messages_count: number;
  raw_statuses_count: number;
  msg_types: string[];
  contact_fields_seen?: {
    has_wa_id: boolean;
    has_from: boolean;
    has_user_id: boolean;
    has_from_user_id: boolean;
    has_username: boolean;
    sample_country_prefix: string | null;
  };
  skipped_reasons?: string[];
}

export interface QuickReply {
  id: string;
  shortcut: string;
  title: string;
  body: string;
  channel: 'ALL' | InboxChannel;
}

export interface TenantChannelConfig {
  id: string;
  channel: InboxChannel;
  provider:
    | 'WHATSAPP_CLOUD'
    | 'RESEND_EMAIL'
    | 'META_MESSAGING'
    | 'CUSTOM_WEBHOOK'
    | 'SANDBOX';
  status: 'connected' | 'sandbox' | 'disconnected';
  display_name: string;
  external_id: string | null;
  webhook_secret: string;
  verify_token: string;
  from_email: string;
  outbound_webhook_url: string;
  waba_id?: string;
  has_access_token?: boolean;
  has_app_secret?: boolean;
  secrets_encrypted?: boolean;
  verified_name?: string | null;
  display_phone_number?: string | null;
  quality_rating?: string | null;
  code_verification_status?: string | null;
  waba_subscribed?: boolean;
  phone_registered?: boolean;
  meta_api_version?: string;
  verified_at?: string | null;
  last_webhook_at?: string | null;
  last_webhook_diagnostic?: MetaWebhookDiagnostic | null;
  has_credentials: boolean;
}

export interface TenantAutomationConfig {
  lead_webhook_secret: string;
  round_robin_enabled: boolean;
  conversion_webhook_url: string;
  has_conversion_secret: boolean;
  restrict_reps_to_own_records: boolean;
  allow_member_csv_export: boolean;
  lost_reasons: string[];
  sla_enabled?: boolean;
  sla_warning_minutes?: number;
  sla_breach_minutes?: number;
  sla_auto_reassign_enabled?: boolean;
  sla_auto_reassign_minutes?: number;
  business_hours_enabled?: boolean;
  business_hours?: BusinessHoursConfig;
  off_hours_auto_reply_enabled?: boolean;
  off_hours_auto_reply_text?: string;
}

// --- FASE 3: REPORTES, CAMPOS PERSONALIZADOS, CATÁLOGO Y CITAS ---
export type CustomFieldType = 'text' | 'number' | 'select' | 'date' | 'boolean';

export interface CustomFieldDefinition {
  id: string;
  entity_type: 'contact' | 'deal';
  field_key: string;
  label: string;
  field_type: CustomFieldType;
  options: string[];
  required: boolean;
  position: number;
  active: boolean;
}

export interface WorkspaceConfig {
  enabled_modules: CrmModuleId[];
  active_addons?: AddonId[];
  active_extensions?: ExtensionId[];
  addons?: TenantAddonRecord[];
  workspace_mode?: WorkspaceMode;
  standalone_addon_id?: AddonId | null;
  growth_connected?: boolean;
  restrict_reps_to_own_records: boolean;
  allow_member_csv_export: boolean;
  rep_restricted: boolean;
  can_export_csv: boolean;
  lost_reasons: string[];
  tax_config?: ProfitabilityTaxConfig;
  active_offers_count?: number;
  require_offer_on_won_active?: boolean;
  sla_config?: TenantSlaConfig;
  business_hours_status?: BusinessHoursLiveStatus;
  custom_fields: CustomFieldDefinition[];
}

// --- FASE 4: PLANTILLAS EDITABLES DE AGENCIA & ENTONGROWTH FEDERADO ---
export interface AgencyTemplate {
  id: string;
  name: string;
  description: string;
  target_tenant_id: string | null;
  target_tenant_name: string | null;
  business_model: BusinessModel;
  workspace_mode: WorkspaceMode;
  standalone_addon_id: AddonId | null;
  enabled_modules: CrmModuleId[];
  addons: TenantAddonRecord[];
  restrict_reps_to_own_records: boolean;
  allow_member_csv_export: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProductEconomicsChannel {
  id: string;
  channel: string;
  units_sold: number;
  avg_sale_price: number;
  unit_cost: number;
  shipping_cost: number;
  commission_cost: number;
  ad_spend: number;
  cpa: number;
  max_cpa: number;
  min_roas: number;
  roas: number;
  net_profit: number;
  margin_pct: number;
  refund_rate_pct: number;
  status: 'profitable' | 'tight' | 'loss';
}

export interface ProductEconomicsGroup {
  sku: string;
  product_name: string;
  units_sold: number;
  gross_revenue: number;
  avg_sale_price: number;
  avg_cost_shipping: number;
  avg_commission: number;
  cpa: number;
  max_cpa: number;
  min_roas: number;
  net_profit: number;
  margin_pct: number;
  status: 'profitable' | 'tight' | 'loss';
  channels: ProductEconomicsChannel[];
}

export interface ProfitabilityResponse {
  source: string;
  currency: string;
  channel: string;
  summary: {
    total_revenue: number;
    total_net_profit: number;
    total_spend: number;
    total_units: number;
    roas: number;
    poas: number;
    net_margin_pct: number;
    avg_cpa: number;
  };
  products: ProductEconomicsGroup[];
  commission_rules: GrowthCommissionsResponse['commission_rules'];
}

export interface GrowthCreativeItem {
  id: string;
  external_ad_id?: string | null;
  ad_name: string;
  campaign_name: string;
  channel: string;
  creative_format: string;
  angle: string;
  tag: 'winner' | 'fatigue' | 'pause' | 'scale' | 'testing';
  spend: number;
  impressions: number;
  clicks: number;
  hook_rate_pct: number;
  purchases: number;
  attributed_revenue: number;
  notes: string;
  ctr_pct: number;
  cpa: number;
  roas: number;
}

export interface GrowthMetaConfig {
  meta_api_version?: string;
  whatsapp_waba_id?: string | null;
  pixel_id: string;
  has_capi_token: boolean;
  capi_test_event_code: string;
  capi_enabled: boolean;
  ad_account_id: string;
  has_ads_token: boolean;
  has_dedicated_ads_token: boolean;
  ads_account_name: string | null;
  ads_currency: string | null;
  ads_sync_enabled: boolean;
  secrets_encrypted: boolean;
  last_capi_sent_at: string | null;
  last_capi_error: string | null;
  last_ads_sync_at: string | null;
  last_ads_sync_status: string | null;
  last_ads_sync_summary: string | null;
}

export interface GrowthMetaAdsSyncResponse {
  ok: boolean;
  synced_ads: number;
  total_spend: number;
  total_purchases: number;
  total_revenue: number;
  recommendations_generated: number;
  error?: string;
}

export interface GrowthOverviewResponse {
  source: 'enton-suite-native' | 'enton-growth-live' | 'suite-native';
  workspace_mode?: WorkspaceMode;
  standalone_addon_id?: AddonId | null;
  cohorts_source?: 'crm-live' | 'table';
  currency?: string;
  channel: string;
  summary: {
    total_revenue: number;
    total_net_profit: number;
    total_units: number;
    total_spend: number;
    roas: number;
    poas: number;
    net_margin_pct: number;
    avg_emq: number;
    capi_events_count: number;
    avg_cpa?: number;
    pending_recommendations_count?: number;
  };
  goal: {
    period_label: string;
    channel: string;
    revenue_target: number;
    net_profit_target: number;
    roas_target: number;
    max_cpa_target: number;
    min_emq_target: number;
  } | null;
  products?: ProductEconomicsGroup[];
  cohorts: Array<{
    id: string;
    cohort_month: string;
    channel: string;
    customers_acquired: number;
    avg_cpa: number;
    lta_30d: number;
    lta_60d: number;
    lta_90d: number;
    lta_180d: number;
    repeat_rate_90d_pct: number;
    lta90_to_cpa_ratio: number;
  }>;
  growth_onboarding?: {
    completed: number;
    total: number;
    pct: number;
    steps: Array<{
      id: string;
      label: string;
      done: boolean;
      route: string;
    }>;
  };
}

export interface GrowthCapiResponse {
  source: 'enton-suite-native' | 'enton-growth-live' | 'suite-native';
  meta_capi?: {
    connected: boolean;
    pixel_id: string | null;
    meta_api_version?: string;
    last_sent_at: string | null;
    last_error: string | null;
  };
  summary: {
    avg_emq: number;
    total_events: number;
    deduplicated_count: number;
    sent_to_meta_count?: number;
    failed_meta_count?: number;
    ctwa_attributed_count?: number;
    ctwa_purchase_value?: number;
    purchase_value: number;
  };
  by_channel: Array<{
    channel: string;
    events_count: number;
    avg_emq: number;
    purchases_count: number;
    purchase_value: number;
  }>;
  recent_events: Array<{
    id: string;
    event_id: string;
    event_name: string;
    channel: string;
    source: string;
    deduplicated: number;
    emq_score: number;
    value: number;
    event_time: string;
    action_source?: 'business_messaging' | 'chat' | 'website' | 'system_generated';
    messaging_channel?: 'whatsapp' | null;
    ctwa_ad_id?: string | null;
    ctwa_ad_name?: string | null;
    ctwa_campaign_name?: string | null;
    meta_delivery_status?: 'local_only' | 'sent' | 'failed';
    meta_fbtrace_id?: string | null;
    meta_error?: string | null;
    dispatched_at?: string | null;
  }>;
}

export interface GrowthCommissionsResponse {
  source: 'enton-suite-native' | 'enton-growth-live' | 'suite-native';
  commission_rules: Array<{
    id: string;
    name: string;
    scope_type: string;
    scope_value: string;
    rate_pct: number;
    fixed_fee: number;
    effective_from: string;
    effective_to: string | null;
    notes: string | null;
  }>;
  goal?: GrowthOverviewResponse['goal'];
}

export interface GrowthRecommendationsResponse {
  source: 'enton-suite-native' | 'enton-growth-live' | 'suite-native';
  recommendations: Array<{
    id: string;
    rule_code: string;
    priority_tier: number;
    tier_label: string;
    severity: string;
    title: string;
    summary: string;
    recommended_action: string;
    channel: string;
    entity_ref?: string;
    status: 'pending' | 'applied' | 'dismissed';
    current_sample?: number;
    min_sample?: number;
    cooldown_hours?: number;
    is_blocked: boolean;
    active_blockers: string[];
  }>;
}

export interface Product {
  id: string;
  sku: string | null;
  name: string;
  description: string;
  category: string;
  unit_price_cents: number;
  currency: string;
  active: boolean;
}

export interface DealItem {
  id: string;
  deal_id: string;
  product_id: string | null;
  product_sku?: string | null;
  product_name?: string | null;
  description: string;
  quantity: number;
  unit_price_cents: number;
  discount_pct: number;
  line_total_cents: number;
  position: number;
}

export type PaymentMethod =
  | 'YAPE_PLIN'
  | 'TRANSFER'
  | 'CARD'
  | 'CASH'
  | 'LINK'
  | 'OTHER';

export interface DealPayment {
  id: string;
  deal_id: string;
  amount_cents: number;
  currency: string;
  payment_method: PaymentMethod;
  reference_code: string | null;
  paid_at: string;
  notes: string;
  voucher_media_id?: string | null;
  voucher?: MediaFileSummary | null;
  recorded_by_name?: string | null;
}

export type AppointmentStatus =
  | 'scheduled'
  | 'confirmed'
  | 'completed'
  | 'no_show'
  | 'cancelled';

export interface Appointment {
  id: string;
  title: string;
  contact_id: string | null;
  contact_name?: string | null;
  contact_phone?: string | null;
  contact_whatsapp_username?: string | null;
  contact_whatsapp_bsuid?: string | null;
  contact_email?: string | null;
  deal_id: string | null;
  deal_title?: string | null;
  assigned_to_user_id: string | null;
  assigned_to_name?: string | null;
  starts_at: string;
  ends_at: string;
  status: AppointmentStatus;
  location_or_link: string | null;
  notes: string;
}

export interface DailyReportProfitability {
  enabled: boolean;
  can_see_financials: boolean;
  delivered_count: number;
  returned_count: number;
  gross_revenue_cents: number | null;
  net_revenue_cents: number | null;
  igv_net_payable_cents: number | null;
  cogs_net_cents: number | null;
  shipping_cents: number | null;
  commission_cents: number | null;
  return_shipping_loss_cents: number | null;
  contribution_margin_cents: number | null;
  net_operating_profit_cents: number | null;
  low_stock_variants: Array<{
    id: string;
    sku: string;
    product_name: string;
    variant_label: string;
    stock_qty: number;
    low_stock_threshold: number;
  }>;
}

export interface DailyReportResponse {
  date: string;
  currency: string;
  tenant_name: string;
  kpis: {
    leads_new_count: number;
    messages_inbound_count: number;
    messages_outbound_count: number;
    conversations_touched_count: number;
    open_unanswered_count: number;
    tasks_completed_today: number;
    tasks_due_today_pending: number;
    tasks_overdue_count: number;
    logged_activities_today: number;
    appointments_total: number;
    appointments_completed: number;
    appointments_no_show: number;
    appointments_confirmed: number;
    appointments_scheduled: number;
    deals_created_count: number;
    deals_created_cents: number;
    deals_won_count: number;
    deals_won_cents: number;
    deals_lost_count: number;
    deals_lost_cents: number;
    payments_collected_count: number;
    payments_collected_cents: number;
  };
  profitability_today?: DailyReportProfitability | null;
  leads_by_source: Array<{ source: string; count: number }>;
  lost_reasons_today: Array<{ reason: string; count: number; lost_cents: number }>;
  won_deals_today: Array<{
    id: string;
    title: string;
    amount_cents: number;
    currency: string;
    source: string;
    contact_name: string | null;
    owner_name: string | null;
  }>;
  by_rep: Array<{
    user_id: string;
    name: string;
    role_label: string;
    leads_assigned: number;
    messages_sent: number;
    tasks_completed: number;
    activities_logged: number;
    appointments_today: number;
    deals_won: number;
    won_cents: number;
    collected_cents: number;
  }>;
  whatsapp_summary: string;
}

export interface OperationalReportResponse {
  currency: string;
  summary: {
    avg_first_response_minutes: number | null;
    measured_conversations: number;
    waiting_conversations_count: number;
    uncontacted_leads_count: number;
    rotting_deals_count: number;
    deals_without_next_task_count: number;
    total_overdue_tasks_count: number;
  };
  waiting_conversations: Array<{
    id: string;
    channel: InboxChannel;
    unread_count: number;
    last_message_preview: string;
    contact_name: string;
    contact_phone: string | null;
    contact_whatsapp_username?: string | null;
    contact_whatsapp_bsuid?: string | null;
    assigned_to_name: string | null;
    waiting_minutes: number;
  }>;
  uncontacted_leads: Array<{
    id: string;
    contact_name: string;
    phone: string | null;
    whatsapp_username?: string | null;
    whatsapp_bsuid?: string | null;
    email: string | null;
    source: LeadSource;
    utm_campaign: string | null;
    owner_name: string | null;
    created_at: string;
    hours_waiting: number;
  }>;
  rotting_deals: Array<{
    id: string;
    title: string;
    amount_cents: number;
    currency: string;
    stage_name: string;
    stage_color: string;
    rotting_days: number;
    days_in_stage: number;
    contact_name: string | null;
    owner_name: string | null;
  }>;
  deals_without_next_task: Array<{
    id: string;
    title: string;
    amount_cents: number;
    currency: string;
    stage_name: string;
    stage_color: string;
    contact_name: string | null;
    owner_name: string | null;
  }>;
  workload_by_rep: Array<{
    user_id: string;
    name: string;
    role_label: string;
    active_leads_count: number;
    open_conversations_count: number;
    unread_messages_count: number;
    open_deals_count: number;
    open_pipeline_cents: number;
    rotting_deals_count: number;
    pending_tasks_count: number;
    overdue_tasks_count: number;
    avg_first_response_minutes: number | null;
  }>;
  appointments_health: {
    total_last_30d: number;
    completed_count: number;
    no_show_count: number;
    cancelled_count: number;
    attendance_rate_pct: number | null;
    no_show_rate_pct: number | null;
    by_rep: Array<{
      user_id: string | null;
      name: string | null;
      total: number;
      completed: number;
      no_show: number;
    }>;
  };
}

export interface CommercialReportResponse {
  currency: string;
  tenant_name: string;
  period: { range: string; from: string; to: string };
  summary: {
    leads_created: number;
    deals_created: number;
    deals_won: number;
    deals_lost: number;
    won_cents: number;
    lost_cents: number;
    collected_cents: number;
    avg_ticket_cents: number;
    win_rate_pct: number;
    avg_sales_cycle_days: number | null;
    avg_first_response_minutes: number | null;
  };
  daily_trend: Array<{
    date: string;
    leads_count: number;
    won_count: number;
    won_cents: number;
    collected_cents: number;
  }>;
  by_rep: Array<{
    user_id: string;
    name: string;
    role_label: string;
    leads_count: number;
    open_deals_count: number;
    won_count: number;
    lost_count: number;
    win_rate_pct: number;
    won_cents: number;
    collected_cents: number;
    avg_ticket_cents: number;
    avg_first_response_minutes: number | null;
  }>;
  attribution: Array<{
    source: string;
    utm_campaign: string;
    leads_count: number;
    won_count: number;
    won_cents: number;
    conversion_rate_pct: number;
  }>;
  lost_reasons: Array<{
    reason: string;
    deals_count: number;
    lost_cents: number;
    share_pct: number;
  }>;
  funnel_stages: Array<{
    stage_id: string;
    stage_name: string;
    color: string;
    position: number;
    stage_type: StageType;
    rotting_days: number;
    deals_count: number;
    amount_cents: number;
    rotting_count: number;
  }>;
}

// --- FASE 10: MÓDULO RENTABILIDAD (VARIANTES SKU, 5 MODALIDADES OFERTA, IGV PERÚ Y CRUCE CTWA) ---
export type TaxRegime = 'NRUS' | 'RER' | 'MYPE' | 'GENERAL' | 'EXEMPT';
export type OfferType =
  | 'single'
  | 'fixed_pack'
  | 'combo'
  | 'tiered_volume'
  | 'free_pack';
export type NichePreset =
  | 'fashion'
  | 'beauty'
  | 'food'
  | 'services'
  | 'retail'
  | 'custom';

export type CapiPurchaseTrigger = 'on_won' | 'on_delivered';

export interface ProfitabilityTaxConfig {
  tax_regime: TaxRegime;
  igv_rate_pct: number;
  prices_include_igv: boolean;
  costs_include_igv: boolean;
  tax_configured: boolean;
  require_offer_on_won: boolean;
  niche_preset: NichePreset;
  manual_ad_spend_cents: number;
  auto_deliver_on_won?: boolean;
  capi_purchase_trigger?: CapiPurchaseTrigger;
}

export interface ProductVariant {
  id: string;
  product_id: string;
  sku: string;
  variant_label: string;
  attributes: Record<string, string>;
  unit_price_cents: number | null;
  unit_cost_cents: number;
  stock_qty: number;
  low_stock_threshold: number;
  is_default: boolean;
  active: boolean;
}

export interface ProfitabilityProduct {
  id: string;
  sku: string | null;
  name: string;
  description: string;
  category: string;
  product_kind: 'physical' | 'service';
  unit_price_cents: number;
  unit_cost_cents: number;
  packaging_cost_cents: number;
  shipping_cost_cents: number;
  has_variants: boolean;
  track_inventory: boolean;
  stock_qty: number;
  low_stock_threshold: number;
  variant_axes: string[];
  currency: string;
  active: boolean;
  variants: ProductVariant[];
  variants_count: number;
  min_cost_cents: number;
  max_cost_cents: number;
  low_stock_variants_count: number;
  unit_max_cpa_cents: number;
  unit_margin_pct: number;
}

export interface OfferTierRule {
  min_qty: number;
  max_qty: number | null;
  unit_price_cents: number;
}

export interface OfferComponent {
  id?: string;
  product_id: string;
  variant_id?: string | null;
  quantity: number;
  product_name?: string;
  product_category?: string;
  variant_sku?: string | null;
  variant_label?: string | null;
}

export interface SalesOffer {
  id: string;
  code: string;
  name: string;
  description: string;
  offer_type: OfferType;
  sale_price_cents: number;
  currency: string;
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
  economics_preview: {
    reference_price_cents: number;
    net_revenue_cents: number;
    igv_net_min_cents: number;
    igv_net_max_cents: number;
    cogs_min_cents: number;
    cogs_max_cents: number;
    commission_cents: number;
    max_cpa_min_cents: number;
    max_cpa_max_cents: number;
    breakeven_roas: number;
    margin_pct_min: number;
    margin_pct_max: number;
  };
}

export interface WonSalePayload {
  items: Array<{
    offer_id: string;
    quantity_packs: number;
    override_gross_revenue_cents?: number | null;
    shipping_cents?: number | null;
    variants: Array<{ variant_id: string; quantity: number }>;
  }>;
}

export interface DealOfferSaleVariant {
  id: string;
  deal_offer_sale_id: string;
  product_id: string | null;
  variant_id: string | null;
  sku_snapshot: string;
  product_name_snapshot: string;
  variant_label_snapshot: string;
  quantity: number;
  unit_cost_cents_snapshot: number;
  line_cost_cents_snapshot: number;
  stock_deducted: number;
}

export interface DealOfferSale {
  id: string;
  deal_id: string;
  offer_id: string | null;
  offer_code_snapshot: string;
  offer_name_snapshot: string;
  offer_type_snapshot: OfferType;
  quantity_packs: number;
  total_units: number;
  gross_revenue_cents: number;
  net_revenue_cents: number;
  igv_sales_cents: number;
  igv_credit_cents: number;
  igv_net_payable_cents: number;
  cogs_gross_cents: number;
  cogs_net_cents: number;
  shipping_cents: number;
  commission_cents: number;
  contribution_margin_cents: number;
  tax_regime_snapshot: TaxRegime;
  igv_rate_snapshot: number;
  costs_include_igv_snapshot: number;
  fulfillment_status: string;
  ctwa_ad_id_snapshot: string | null;
  sold_at: string;
  variants: DealOfferSaleVariant[];
}

export interface ProfitabilityOfferRow {
  offer_id: string | null;
  offer_code: string;
  offer_name: string;
  offer_type: OfferType;
  deals_count: number;
  packs_sold: number;
  units_sold: number;
  avg_sale_price_cents: number;
  gross_revenue_cents: number;
  net_revenue_cents: number;
  igv_sales_cents: number;
  igv_credit_cents: number;
  igv_net_payable_cents: number;
  cogs_gross_cents: number;
  cogs_net_cents: number;
  avg_unit_cogs_cents: number;
  shipping_cents: number;
  commission_cents: number;
  contribution_margin_cents: number;
  max_cpa_cents: number;
  attributed_marketing_spend_cents: number;
  real_cpa_cents: number;
  return_shipping_loss_cents?: number;
  returned_count?: number;
  in_transit_count?: number;
  delivery_rate_pct?: number | null;
  net_profit_cents: number;
  net_margin_pct: number;
  status: 'star' | 'profitable' | 'tight' | 'loss';
  top_variants: Array<{
    sku: string;
    product_name: string;
    variant_label: string;
    units_sold: number;
    total_cost_cents: number;
  }>;
  source_ads: Array<{
    ad_id: string;
    ad_name: string;
    deals_count: number;
    attributed_spend_cents: number;
  }>;
}

export interface AdToOfferRow {
  ad_id: string;
  ad_name: string;
  campaign_name: string;
  channel: string;
  spend_cents: number;
  leads_count: number;
  cpl_cents: number;
  won_deals_count: number;
  returned_deals_count?: number;
  in_transit_deals_count?: number;
  delivery_rate_pct?: number | null;
  return_shipping_loss_cents?: number;
  cpa_cents: number;
  conversion_rate_pct: number;
  gross_revenue_cents: number;
  contribution_margin_cents: number;
  net_profit_cents: number;
  roas: number;
  poas: number;
  offers_sold: Array<{
    offer_id: string | null;
    offer_code: string;
    offer_name: string;
    deals_count: number;
    packs_sold: number;
    gross_revenue_cents: number;
    contribution_margin_cents: number;
    attributed_spend_cents: number;
    net_profit_cents: number;
  }>;
}

export interface ProfitabilityOverviewResponse {
  currency: string;
  tenant_name: string;
  period: { range: string; from: string | null; to: string | null };
  tax_config: ProfitabilityTaxConfig;
  catalog_counts: {
    products_count: number;
    active_offers_count: number;
  };
  growth_integration: {
    state: 'active' | 'quoted' | 'requested' | 'inactive';
    active: boolean;
    latest_request: {
      id: string;
      status: ExtensionRequestStatus;
      quoted_setup_cents: number | null;
      quoted_monthly_cents: number | null;
      currency: string;
      agency_notes: string;
      created_at: string;
      updated_at: string;
    } | null;
    meta_ads_connected: boolean;
    last_ads_sync_at: string | null;
  };
  summary: {
    deals_won_count: number;
    offers_sold_count: number;
    units_sold_count: number;
    gross_revenue_cents: number;
    net_revenue_cents: number;
    igv_sales_cents: number;
    igv_credit_cents: number;
    igv_net_payable_cents: number;
    cogs_gross_cents: number;
    cogs_net_cents: number;
    shipping_cents: number;
    return_shipping_loss_cents?: number;
    commission_cents: number;
    contribution_margin_cents: number;
    marketing_spend_cents: number;
    attributed_marketing_spend_cents: number;
    unattributed_ad_spend_cents: number;
    leads_count: number;
    cpl_cents: number;
    real_cpa_cents: number;
    avg_max_cpa_cents: number;
    net_profit_cents: number;
    net_margin_pct: number;
    roas: number;
    poas: number;
  };
  fulfillment_summary?: {
    pending_count: number;
    shipped_count: number;
    delivered_count: number;
    returned_count: number;
    in_transit_revenue_cents: number;
    return_shipping_loss_cents: number;
    delivery_rate_pct: number | null;
  };
  fixed_expenses_summary?: {
    period_month: string;
    expenses_count: number;
    total_fixed_expenses_cents: number;
    company_net_profit_cents: number;
    avg_contribution_per_order_cents: number;
    unit_operating_profit_cents: number;
    delivered_orders_count: number;
    breakeven_orders_needed: number | null;
    orders_remaining_for_breakeven: number | null;
    breakeven_progress_pct: number | null;
  };
  by_offer: ProfitabilityOfferRow[];
  ad_to_offers: AdToOfferRow[];
  recent_sales: Array<{
    id: string;
    deal_id: string;
    deal_title: string;
    contact_name: string | null;
    offer_code: string;
    offer_name: string;
    offer_type: OfferType;
    quantity_packs: number;
    total_units: number;
    gross_revenue_cents: number;
    net_revenue_cents: number;
    igv_net_payable_cents: number;
    cogs_gross_cents: number;
    contribution_margin_cents: number;
    attributed_marketing_spend_cents: number;
    tax_regime: TaxRegime;
    ctwa_ad_id: string | null;
    ctwa_ad_name: string | null;
    sold_at: string;
    variants: Array<{
      sku: string;
      product_name: string;
      variant_label: string;
      quantity: number;
      unit_cost_cents: number;
    }>;
  }>;
}

export type FulfillmentStatus = 'pending' | 'shipped' | 'delivered' | 'returned';

export interface FulfillmentItem {
  id: string;
  deal_id: string;
  deal_title: string;
  contact_id?: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_document_id?: string | null;
  contact_whatsapp_username?: string | null;
  contact_whatsapp_bsuid?: string | null;
  contact_city: string | null;
  courier_name?: string | null;
  shipping_address?: string | null;
  shipping_reference?: string | null;
  courier_tracking_code?: string | null;
  label_printed_at?: string | null;
  owner_name: string | null;
  offer_code: string;
  offer_name: string;
  offer_type: OfferType;
  quantity_packs: number;
  total_units: number;
  gross_revenue_cents: number;
  paid_cents?: number;
  balance_due_cents?: number;
  shipping_cents: number;
  actual_shipping_cents: number | null;
  return_shipping_loss_cents: number;
  return_reason: string | null;
  fulfillment_status: FulfillmentStatus;
  tracking_token?: string | null;
  capi_dispatched: boolean;
  ctwa_ad_id: string | null;
  sold_at: string;
  delivered_at: string | null;
  returned_at: string | null;
  variants: Array<{
    id: string;
    sku: string;
    product_name: string;
    variant_label: string;
    quantity: number;
    stock_deducted: boolean;
  }>;
  confirmation?: {
    id: string;
    token: string;
    status: string;
    confirmed_at: string | null;
    payment_mode: string | null;
    paid_amount_cents: number;
    payment_reference_code: string | null;
    payment_applied_id: string | null;
    voucher_signed_url: string | null;
    voucher_filename: string | null;
  } | null;
}

export interface FulfillmentQueueResponse {
  tenant_name?: string;
  currency: string;
  tax_config: ProfitabilityTaxConfig;
  counts: {
    pending: number;
    shipped: number;
    delivered: number;
    returned: number;
    return_shipping_loss_cents: number;
    in_transit_revenue_cents: number;
    delivered_unpaid_count?: number;
    delivered_unpaid_cents?: number;
    delivery_rate_pct: number | null;
  };
  items: FulfillmentItem[];
}

export interface FixedExpense {
  id: string;
  period_month: string;
  category: string;
  name: string;
  amount_cents: number;
  recurring: boolean;
  notes: string;
  created_at: string;
}

export interface FixedExpensesResponse {
  currency: string;
  period_month: string;
  previous_month: string;
  previous_month_recurring_count: number;
  expenses: FixedExpense[];
  summary: {
    total_fixed_expenses_cents: number;
    delivered_orders_month: number;
    contribution_margin_month_cents: number;
    marketing_spend_cents: number;
    return_shipping_loss_cents: number;
    operating_profit_month_cents: number;
    company_net_profit_cents: number;
    avg_contribution_per_order_cents: number;
    unit_operating_profit_cents: number;
    breakeven_orders_needed: number | null;
    orders_remaining_for_breakeven: number | null;
    breakeven_progress_pct: number | null;
  };
}

// --- FASE 13: MASCOTA COPILOTO «ENTON» (SIMULADOR + ASISTENTE DE CUENTA) ---
export interface AssistantQuickPrompt {
  label: string;
  intent: string;
  question: string;
}

export interface AssistantSimulatorOffer {
  id: string;
  code: string;
  name: string;
  offer_type: OfferType;
  has_real_sales: boolean;
  delivered_orders_30d: number;
  returned_orders_30d: number;
  return_rate_pct: number;
  avg_gross_price_cents: number;
  avg_cogs_gross_cents: number;
  avg_shipping_cents: number;
  avg_commission_cents: number;
  avg_max_cpa_cents: number;
  payment_fee_pct: number;
  sales_commission_pct: number;
}

export interface AssistantContextResponse {
  assistant_name: string;
  ai_engine_mode: string;
  ai_live?: boolean;
  can_see_financials: boolean;
  profitability_enabled: boolean;
  growth_active: boolean;
  currency: string;
  tenant_name: string;
  badges: {
    low_stock_count: number;
    delivered_unpaid_count: number;
    pending_recommendations_count: number;
    unread_chats_count: number;
    repurchase_candidates_count: number;
    total_attention_count: number;
  };
  quick_prompts: AssistantQuickPrompt[];
  simulator: {
    tax_config: {
      tax_regime: TaxRegime;
      igv_rate_pct: number;
      prices_include_igv: boolean;
      costs_include_igv: boolean;
    };
    period_days: number;
    current_month: string;
    fixed_expenses_month_cents: number;
    business_baseline: {
      has_real_sales: boolean;
      delivered_orders_30d: number;
      returned_orders_30d: number;
      return_rate_pct: number;
      avg_return_shipping_loss_cents: number;
      avg_gross_price_cents: number;
      avg_cogs_gross_cents: number;
      avg_shipping_cents: number;
      avg_commission_cents: number;
      marketing_spend_30d_cents: number;
      avg_real_cpa_cents: number;
      avg_max_cpa_cents: number;
    };
    offers: AssistantSimulatorOffer[];
  } | null;
}

export interface AssistantAskResponse {
  reply: string;
  intent: string;
  ai_powered?: boolean;
  ai_model?: string | null;
  metrics: Array<{
    label: string;
    value: string;
    tone?: 'emerald' | 'amber' | 'rose' | 'indigo' | 'slate';
  }>;
  items: Array<{
    title: string;
    subtitle?: string;
    badge?: string;
    badge_tone?: 'emerald' | 'amber' | 'rose' | 'indigo' | 'sky' | 'slate';
    route?: string;
    contact_id?: string | null;
    whatsapp_phone?: string | null;
    whatsapp_username?: string | null;
    whatsapp_bsuid?: string | null;
    whatsapp_text?: string | null;
  }>;
  actions: Array<{ label: string; route: string }>;
  follow_up_prompts: AssistantQuickPrompt[];
  ai_ready: boolean;
}

export interface InboxSuggestReplyResponse {
  suggestion: string;
  tone: 'friendly' | 'closing' | 'followup';
  source: 'workers_ai' | 'template_fallback';
  model: string | null;
  context_used: {
    messages_count: number;
    offers_count: number;
    variants_in_stock_count: number;
  };
}

// --- FASE 14: IMPORTADOR MASIVO EXCEL/CSV + KÁRDEX DE STOCK + REPOSICIÓN ---
export type StockMovementType =
  | 'initial'
  | 'import'
  | 'restock'
  | 'manual_adjustment'
  | 'sale_won'
  | 'sale_reverted'
  | 'return_restored'
  | 'return_re_shipped';

export interface StockMovement {
  id: string;
  product_id: string;
  variant_id: string;
  sku: string;
  product_name: string;
  variant_label: string;
  movement_type: StockMovementType;
  qty_delta: number;
  qty_before: number;
  qty_after: number;
  unit_cost_cents: number | null;
  reference_type: string | null;
  reference_id: string | null;
  notes: string;
  actor_name: string | null;
  created_at: string;
}

export interface StockKardexResponse {
  currency: string;
  can_see_costs: boolean;
  summary: {
    movements_count: number;
    total_in_qty: number;
    total_out_qty: number;
    net_delta_qty: number;
  };
  movements: StockMovement[];
}

export interface ReplenishmentItem {
  variant_id: string;
  product_id: string;
  sku: string;
  product_name: string;
  variant_label: string;
  category: string;
  stock_qty: number;
  low_stock_threshold: number;
  sold_30d: number;
  daily_velocity: number;
  days_of_cover: number | null;
  suggested_order_qty: number;
  unit_cost_cents: number | null;
  estimated_restock_cost_cents: number | null;
  urgency: 'critical' | 'high' | 'medium';
}

export interface ReplenishmentResponse {
  currency: string;
  can_see_costs: boolean;
  cover_days: number;
  summary: {
    skus_to_restock: number;
    critical_skus: number;
    total_units_to_order: number;
    total_estimated_capital_cents: number | null;
  };
  items: ReplenishmentItem[];
}

export interface BulkImportProductRow {
  row_number?: number;
  product_name: string;
  category?: string;
  product_kind?: 'physical' | 'service';
  sku?: string | null;
  variant_label?: string;
  axis1_name?: string;
  axis1_value?: string;
  axis2_name?: string;
  axis2_value?: string;
  unit_price_cents: number;
  unit_cost_cents?: number;
  packaging_cost_cents?: number;
  shipping_cost_cents?: number;
  stock_qty?: number;
  low_stock_threshold?: number;
  track_inventory?: boolean;
}

export interface BulkImportProductsResponse {
  ok: boolean;
  products_created: number;
  variants_created: number;
  variants_updated: number;
  skipped_count: number;
  errors: Array<{ row_number: number; sku: string; reason: string }>;
}

// --- FASE 15: FLUJOS DE TRABAJO (WORKFLOWS) + LINK PÚBLICO DE SEGUIMIENTO ---
export type WorkflowTriggerEvent =
  | 'deal_won'
  | 'fulfillment_shipped'
  | 'fulfillment_delivered'
  | 'fulfillment_returned'
  | 'lead_created'
  | 'repurchase_window';

export type WorkflowActionType = 'whatsapp_message' | 'create_task' | 'webhook';

export type WorkflowStepType =
  | 'whatsapp_message'
  | 'create_task'
  | 'wait_delay'
  | 'condition_check'
  | 'add_note'
  | 'notify_team'
  | 'webhook';

export type WorkflowConditionRule =
  | 'has_cod_balance'
  | 'is_fully_paid'
  | 'has_phone'
  | 'min_amount_cents'
  | 'city_contains';

export interface WorkflowStepNode {
  id: string;
  type: WorkflowStepType;
  label: string;
  whatsapp_mode?: 'text' | 'meta_template';
  message_template?: string;
  meta_template_name?: string | null;
  meta_template_language?: string;
  meta_template_params?: string[];
  auto_send_whatsapp?: boolean;
  task_title_template?: string;
  task_due_hours?: number;
  note_template?: string;
  wait_value?: number;
  wait_unit?: 'minutes' | 'hours' | 'days';
  condition_rule?: WorkflowConditionRule;
  condition_value?: string;
  webhook_url?: string | null;
}

export interface WorkflowStepTraceEntry {
  step_id: string;
  step_type: WorkflowStepType;
  label: string;
  status:
    | 'sent'
    | 'ready_manual'
    | 'task_created'
    | 'note_added'
    | 'waited'
    | 'condition_passed'
    | 'condition_stopped'
    | 'failed'
    | 'skipped';
  detail: string;
}

export interface AutomationWorkflow {
  id: string;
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
  executions_count: number;
  last_executed_at: string | null;
}

export interface WorkflowExecution {
  id: string;
  workflow_id: string;
  workflow_name: string;
  trigger_event: WorkflowTriggerEvent;
  entity_type: string;
  entity_id: string;
  contact_id: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_whatsapp_username?: string | null;
  contact_whatsapp_bsuid?: string | null;
  rendered_message: string;
  delivery_channel: string;
  status: 'sent' | 'ready_manual' | 'task_created' | 'failed' | 'skipped';
  external_message_id: string | null;
  error_message: string | null;
  steps_trace?: WorkflowStepTraceEntry[];
  created_at: string;
}

export interface WorkflowsListResponse {
  whatsapp_meta_connected: boolean;
  workflows: AutomationWorkflow[];
  executions: WorkflowExecution[];
}

export interface PublicOrderTrackingResponse {
  brand: {
    name: string;
    logo_url: string | null;
    brand_primary: string;
    brand_secondary: string;
    currency: string;
    tagline: string;
    support_whatsapp: string | null;
  };
  order: {
    code: string;
    customer_first_name: string | null;
    customer_city: string | null;
    offer_name: string;
    quantity_packs: number;
    total_units: number;
    fulfillment_status: FulfillmentStatus;
    gross_revenue_cents: number;
    paid_cents: number;
    balance_due_cents: number;
    sold_at: string;
    delivered_at: string | null;
    returned_at: string | null;
    courier_name?: string | null;
    courier_tracking_code?: string | null;
    variants: Array<{
      product_name: string;
      variant_label: string;
      quantity: number;
    }>;
  };
}

// --- FASE 16: LIQUIDACIÓN AUTOMÁTICA DE COMISIONES DE ASESORES ---
export type CommissionMode =
  | 'offer_default'
  | 'fixed_pct'
  | 'per_order_fixed'
  | 'hybrid';

export type CommissionEligibilityRule =
  | 'delivered_and_paid'
  | 'delivered_only'
  | 'won_any';

export type CommissionOrderState =
  | 'eligible'
  | 'pending_delivery'
  | 'pending_payment'
  | 'returned'
  | 'settled';

export interface RepCommissionRule {
  user_id: string;
  commission_mode: CommissionMode;
  rate_pct: number;
  fixed_per_order_cents: number;
  eligibility_rule: CommissionEligibilityRule;
  monthly_goal_cents: number;
  goal_bonus_cents: number;
  return_penalty_cents: number;
  active: boolean;
  notes: string;
  is_custom: boolean;
}

export interface CommissionOrderLine {
  sale_id: string;
  deal_id: string;
  deal_title: string;
  contact_name: string | null;
  offer_code: string;
  offer_name: string;
  quantity_packs: number;
  total_units: number;
  gross_revenue_cents: number;
  paid_cents: number;
  balance_due_cents: number;
  fulfillment_status: 'pending' | 'shipped' | 'delivered' | 'returned';
  sold_at: string;
  delivered_at: string | null;
  state: CommissionOrderState;
  state_reason: string;
  rate_applied_label: string;
  commission_cents: number;
  potential_commission_cents: number;
  penalty_cents: number;
  settlement_id: string | null;
  settlement_status: 'approved' | 'paid' | null;
}

export interface RepCommissionSummary {
  user_id: string;
  name: string;
  email: string;
  role: string;
  role_label: string;
  active: boolean;
  rule: RepCommissionRule;
  total_orders_count: number;
  eligible_orders_count: number;
  pending_delivery_count: number;
  pending_payment_count: number;
  returned_orders_count: number;
  unsettled_returned_count: number;
  settled_orders_count: number;
  eligible_sales_cents: number;
  settled_sales_cents: number;
  qualifying_goal_sales_cents: number;
  pending_sales_cents: number;
  goal_progress_pct: number | null;
  goal_reached: boolean;
  goal_bonus_already_paid: boolean;
  eligible_base_commission_cents: number;
  pending_bonus_cents: number;
  unsettled_penalties_cents: number;
  net_payable_now_cents: number;
  blocked_commission_cents: number;
  already_settled_payout_cents: number;
  already_paid_payout_cents: number;
  orders?: CommissionOrderLine[];
}

export interface CommissionSettlement {
  id: string;
  user_id: string;
  rep_name: string;
  rep_email: string;
  period_month: string;
  period_from: string;
  period_to: string;
  currency: string;
  eligibility_rule: CommissionEligibilityRule;
  eligible_orders_count: number;
  returned_orders_count: number;
  gross_sales_cents: number;
  base_commission_cents: number;
  bonus_cents: number;
  penalties_cents: number;
  manual_adjustment_cents: number;
  total_payout_cents: number;
  status: 'approved' | 'paid' | 'voided';
  payment_method: string | null;
  payment_reference: string | null;
  paid_at: string | null;
  notes: string;
  created_at: string;
}

export interface CommissionsSummaryResponse {
  scope: 'team' | 'self';
  currency: string;
  period_month: string;
  period_from: string;
  period_to: string;
  totals: {
    eligible_orders_count: number;
    pending_delivery_count: number;
    pending_payment_count: number;
    returned_orders_count: number;
    settled_orders_count: number;
    qualifying_sales_cents: number;
    net_payable_now_cents: number;
    blocked_commission_cents: number;
    already_settled_payout_cents: number;
    already_paid_payout_cents: number;
    reps_ready_to_settle: number;
  };
  unassigned_orders_count: number;
  unassigned_sales_cents: number;
  reps: RepCommissionSummary[];
  settlements: CommissionSettlement[];
}

export interface CommissionRepDetailResponse {
  currency: string;
  period_month: string;
  period_from: string;
  period_to: string;
  rep: RepCommissionSummary;
  settlements: CommissionSettlement[];
}

export interface CommissionSettlementDetailResponse {
  tenant_name: string;
  settlement: CommissionSettlement;
  items: Array<{
    id: string;
    deal_offer_sale_id: string;
    deal_id: string;
    deal_title: string;
    contact_name: string | null;
    offer_name: string;
    gross_revenue_cents: number;
    commission_cents: number;
    item_kind: 'earned' | 'return_penalty';
    sold_at: string | null;
    delivered_at: string | null;
  }>;
}

export interface RepurchaseAudienceContact {
  contact_id: string;
  first_name: string;
  last_name: string;
  contact_name: string;
  phone: string | null;
  whatsapp_username: string | null;
  whatsapp_bsuid: string | null;
  city: string | null;
  orders_count: number;
  lifetime_cents: number;
  last_offer_name: string;
  last_delivered_at: string;
  days_since: number;
  last_broadcast_sent_at: string | null;
  days_since_last_broadcast: number | null;
  has_whatsapp_target: boolean;
  in_cooldown: boolean;
}

export interface RepurchaseAudienceResponse {
  currency: string;
  tenant_name: string;
  whatsapp_connected: boolean;
  whatsapp_provider: string;
  min_days: number;
  cooldown_days: number;
  summary: {
    eligible_count: number;
    contactable_count: number;
    recently_messaged_count: number;
    potential_lifetime_cents: number;
  };
  audience: RepurchaseAudienceContact[];
}

export interface BroadcastCampaignSummary {
  id: string;
  name: string;
  template_name: string;
  template_language: string;
  template_body_preview: string;
  template_params: string[];
  min_days_since_delivery: number;
  status: 'draft' | 'sending' | 'completed' | 'partial' | 'failed';
  delivery_mode: 'live' | 'sandbox';
  total_recipients: number;
  sent_count: number;
  failed_count: number;
  skipped_count: number;
  replied_count: number;
  reply_rate_pct: number;
  repurchased_orders: number;
  delivered_repurchased_orders: number;
  conversion_rate_pct: number;
  attributed_revenue_cents: number;
  attributed_contribution_cents: number;
  ad_spend_cents: number;
  real_cpa_cents: number;
  created_by_name: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface BroadcastCampaignsResponse {
  currency: string;
  totals: {
    campaigns_count: number;
    total_sent: number;
    total_replied: number;
    total_repurchased_orders: number;
    total_attributed_revenue_cents: number;
    total_attributed_contribution_cents: number;
    benchmark_paid_cpa_cents: number;
    estimated_ad_savings_cents: number;
    real_cpa_cents: number;
  };
  campaigns: BroadcastCampaignSummary[];
}

export interface BroadcastCampaignDetailResponse {
  campaign: Record<string, unknown>;
  recipients: Array<{
    id: string;
    contact_id: string;
    contact_name: string;
    contact_phone: string | null;
    contact_whatsapp_username: string | null;
    contact_whatsapp_bsuid: string | null;
    contact_city: string | null;
    conversation_id: string | null;
    status: 'pending' | 'sent' | 'failed' | 'skipped';
    delivery_mode: 'live' | 'sandbox';
    rendered_body: string;
    external_message_id: string | null;
    error_message: string | null;
    sent_at: string | null;
    replied: boolean;
    repurchased_revenue_cents: number;
  }>;
}

export interface LaunchRepurchaseBroadcastResponse {
  campaign: {
    id: string;
    name: string;
    template_name: string;
    template_language: string;
    status: string;
    delivery_mode: 'live' | 'sandbox';
    total_recipients: number;
    sent_count: number;
    failed_count: number;
    skipped_count: number;
    completed_at: string;
  };
  recipients: Array<{
    id: string;
    contact_id: string;
    contact_name: string;
    conversation_id?: string;
    status: string;
    delivery_mode?: string;
    rendered_body?: string;
    error_message?: string | null;
  }>;
}

export type BillingCycle = 'monthly' | 'quarterly' | 'annual';
export type BillingStatus = 'trial' | 'current' | 'past_due' | 'suspended';

export interface SaasPlanPreset {
  plan: TenantPlan;
  suggested_monthly_price_pen_cents: number;
  max_users: number;
  max_monthly_conversations: number;
  max_storage_mb: number;
  ai_daily_limit: number;
  media_retention_days: number;
  default_trial_days: number;
}

export interface AgencySaasTenantRow {
  id: string;
  slug: string;
  name: string;
  industry: string;
  currency: string;
  plan: TenantPlan;
  status: TenantStatus;
  workspace_mode?: WorkspaceMode;
  standalone_addon_id?: AddonId | null;
  logo_url: string | null;
  brand_primary: string;
  brand_secondary: string;
  monthly_price_cents: number;
  billing_currency: string;
  billing_cycle: BillingCycle;
  billing_status: BillingStatus;
  trial_ends_at: string | null;
  next_billing_at: string | null;
  last_paid_at: string | null;
  days_until_due: number | null;
  billing_contact_phone: string | null;
  billing_notes: string;
  active_users_count: number;
  max_users: number;
  conversations_30d: number;
  max_monthly_conversations: number;
  messages_30d: number;
  messages_today: number;
  storage_mb: number;
  max_storage_mb: number;
  ai_used_today: number;
  ai_daily_limit: number;
  ai_suite_override?: boolean;
  ai_suite_allowed?: boolean;
  ai_preseller_enabled?: boolean;
  media_retention_days: number;
  wa_connected: boolean;
  onboarding_completed: number;
  onboarding_total: number;
  onboarding_pct: number;
  created_at: string;
}

export interface TenantBillingPayment {
  id: string;
  tenant_id: string;
  amount_cents: number;
  currency: string;
  payment_method: 'TRANSFER' | 'YAPE_PLIN' | 'CARD' | 'CASH' | 'OTHER';
  period_label: string;
  reference_code: string | null;
  notes: string;
  recorded_by_name: string | null;
  paid_at: string;
  created_at: string;
}

export interface SaasPlanCatalogItem {
  slug: string;
  name: string;
  sort_order: number;
  currency: string;
  monthly_price_cents: number;
  setup_fee_cents: number;
  extra_user_price_cents: number;
  max_users: number;
  max_monthly_conversations: number;
  max_storage_mb: number;
  ai_daily_limit: number;
  media_retention_days: number;
  default_trial_days: number;
  meta_ad_spend_limit_cents: number;
  ai_suite_included: boolean;
  is_featured: boolean;
  show_on_web: boolean;
  tax_note: string;
  objective: string;
  headline: string;
  target_audience: string;
  base_label: string;
  features: string[];
  updated_at: string;
}

export interface MetaSpendTier {
  label: string;
  addon_cents: number;
  note: string;
}

export interface PublicPlansResponse {
  plans: SaasPlanCatalogItem[];
  extras: {
    currency: string;
    tax_note: string;
    extra_user_price_cents: number;
    meta_spend_tiers: MetaSpendTier[];
  };
}

export interface AgencySaasOverviewResponse {
  period_month: string;
  plan_presets: Record<string, SaasPlanPreset>;
  plan_catalog?: SaasPlanCatalogItem[];
  summary: {
    total_tenants: number;
    active_tenants: number;
    trial_tenants: number;
    suspended_tenants: number;
    past_due_tenants: number;
    expiring_soon_count: number;
    total_seats_used: number;
    total_seats_limit: number;
    mrr_by_currency: Record<string, number>;
    collected_month_by_currency: Record<string, number>;
  };
  cloudflare_health: {
    status: 'free_safe' | 'watch_free' | 'upgrade_recommended';
    total_messages_30d: number;
    total_messages_today: number;
    total_conversations_30d: number;
    r2_used_gb: number;
    r2_free_limit_gb: number;
    r2_free_pct: number;
    ai_calls_today: number;
    ai_est_neurons_today: number;
    ai_free_limit_neurons: number;
    ai_free_pct: number;
    d1_est_mb: number;
    d1_free_limit_mb: number;
    d1_free_size_pct: number;
    d1_est_writes_today: number;
    d1_free_writes_limit: number;
    d1_free_writes_pct: number;
    recommendation: string;
  };
  tenants: AgencySaasTenantRow[];
}

// --- FASE 24: AUTO-CONFIRMACIÓN DE ENVÍO + VOUCHER (/confirm/:token), SLA Y HORARIO LABORAL ---

export type ConversationSlaState = 'none' | 'ok' | 'warning' | 'breach';

export interface BusinessHoursConfig {
  days: number[];
  start: string;
  end: string;
}

export interface TenantSlaConfig {
  sla_enabled: boolean;
  sla_warning_minutes: number;
  sla_breach_minutes: number;
  sla_auto_reassign_enabled: boolean;
  sla_auto_reassign_minutes: number;
  business_hours_enabled: boolean;
  business_hours: BusinessHoursConfig;
  off_hours_auto_reply_enabled: boolean;
  off_hours_auto_reply_text: string;
}

export interface BusinessHoursLiveStatus {
  enabled: boolean;
  is_open: boolean;
  timezone: string;
  local_time: string;
  local_day: number;
}

export type OrderConfirmationShippingType =
  | 'lima_delivery'
  | 'provincia_shalom'
  | 'provincia_olva'
  | 'pickup'
  | 'other';

export type OrderConfirmationPaymentMode =
  | 'cod'
  | 'yape_plin'
  | 'transfer'
  | 'card'
  | 'other';

export interface OrderConfirmationItem {
  id: string;
  tenant_id: string;
  token: string;
  confirm_path: string;
  public_url?: string;
  conversation_id: string | null;
  contact_id: string | null;
  deal_id: string | null;
  deal_offer_sale_id: string | null;
  status: 'pending' | 'confirmed' | 'expired' | 'cancelled';
  order_summary_text: string;
  expected_amount_cents: number;
  currency: string;
  customer_full_name: string | null;
  customer_document_id: string | null;
  customer_phone: string | null;
  shipping_type: OrderConfirmationShippingType | null;
  courier_name: string | null;
  city: string | null;
  district: string | null;
  shipping_address: string | null;
  shipping_reference: string | null;
  selected_variant_notes: string | null;
  payment_mode: OrderConfirmationPaymentMode | null;
  paid_amount_cents: number;
  payment_reference_code: string | null;
  voucher_media_id: string | null;
  payment_applied_id: string | null;
  customer_notes: string | null;
  confirmed_at: string | null;
  expires_at: string;
  created_at: string;
  voucher?: MediaFileSummary | null;
}

export interface PublicOrderConfirmResponse {
  brand: {
    name: string;
    logo_url: string | null;
    brand_primary: string;
    brand_secondary: string;
    currency: string;
    tagline: string;
    support_whatsapp: string | null;
  };
  confirmation: {
    id: string;
    token: string;
    status: 'pending' | 'confirmed' | 'expired' | 'cancelled';
    expires_at: string;
    confirmed_at: string | null;
    order_summary_text: string;
    expected_amount_cents: number;
    tracking_token: string | null;
    variants: Array<{
      product_name: string;
      variant_label: string;
      quantity: number;
    }>;
    prefill: {
      customer_full_name: string;
      customer_document_id: string;
      customer_phone: string;
      shipping_type: OrderConfirmationShippingType;
      courier_name: string;
      city: string;
      district: string;
      shipping_address: string;
      shipping_reference: string;
      selected_variant_notes: string;
      payment_mode: OrderConfirmationPaymentMode;
      paid_amount_cents: number;
      payment_reference_code: string;
      voucher_media_id: string | null;
      voucher_filename: string | null;
      customer_notes: string;
    };
  };
}

export interface SlaReportResponse {
  period: { range: string; from: string; to: string };
  sla_config: TenantSlaConfig;
  business_hours_status: BusinessHoursLiveStatus;
  summary: {
    avg_first_response_minutes: number | null;
    median_first_response_minutes: number | null;
    sla_compliance_pct: number | null;
    measured_conversations: number;
    auto_reassigned_count: number;
    waiting_ok: number;
    waiting_warning: number;
    waiting_breach: number;
    waiting_total: number;
  };
  by_rep: Array<{
    user_id: string;
    name: string;
    role_label: string;
    measured_chats: number;
    avg_frt_minutes: number | null;
    sla_compliance_pct: number | null;
    currently_waiting: number;
    currently_breached: number;
  }>;
}

// --- FASE 26: CENTRO DE NOTIFICACIONES DESKTOP/MÓVIL, WEB PUSH (VAPID) E INSTAGRAM DM ---
export type NotificationCategory =
  | 'inbox_message'
  | 'sla_breach'
  | 'order_confirmation'
  | 'automation'
  | 'deal_won'
  | 'system';

export type InboxNotificationScope =
  | 'assigned_only'
  | 'assigned_and_unassigned'
  | 'all'
  | 'none';

export interface UserNotificationPreferences {
  inbox_scope: InboxNotificationScope;
  notify_sla_breach: boolean;
  notify_order_confirmations: boolean;
  notify_automations: boolean;
  notify_deals_won: boolean;
  in_app_enabled: boolean;
  desktop_push_enabled: boolean;
  sound_enabled: boolean;
}

export interface UserNotificationItem {
  id: string;
  category: NotificationCategory;
  priority: 'normal' | 'high';
  title: string;
  body: string;
  action_url: string | null;
  entity_type: string | null;
  entity_id: string | null;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

export interface PushSubscriptionSummary {
  id: string;
  endpoint: string;
  device_label: string;
  last_sent_at: string | null;
  last_error: string | null;
  created_at: string;
}

export interface NotificationsListResponse {
  notifications: UserNotificationItem[];
  unread_count: number;
  preferences: UserNotificationPreferences;
  push_devices_count: number;
}

export interface NotificationPreferencesResponse {
  preferences: UserNotificationPreferences;
  subscriptions: PushSubscriptionSummary[];
}

export interface VerifyInstagramChannelResponse {
  ok: boolean;
  account_id: string;
  name: string | null;
  username: string | null;
  verified_at: string;
}

// --- FASE 27 (PRIORIDAD 4): PRE-VENDEDOR IA 24/7 + AUDITORÍA COMERCIAL IA (PLAN ESCALA) ---
export type AiPresellerMode = 'off_hours' | 'always_until_human';
export type AiPresellerTone = 'friendly' | 'consultative' | 'direct';

export interface AiSuiteAccessStatus {
  allowed: boolean;
  plan: string;
  ai_suite_override: boolean;
  reason: 'plan_escala' | 'agency_override' | 'requires_escala_plan';
}

export interface AiPresellerConfig {
  enabled: boolean;
  mode: AiPresellerMode;
  tone: AiPresellerTone;
  max_turns: number;
  include_stock: boolean;
  include_offers: boolean;
  handoff_keywords: string;
  custom_instructions: string;
  channels: Array<'WHATSAPP' | 'INSTAGRAM' | 'WEBCHAT'>;
}

export interface AiPresellerBundleResponse {
  access: AiSuiteAccessStatus;
  config: AiPresellerConfig;
  quota: { used: number; limit: number };
  business_hours_enabled: boolean;
  business_hours_status: BusinessHoursLiveStatus;
}

export interface AiPresellerSimulateResponse {
  ok: boolean;
  reply: string;
  handoff_triggered: boolean;
  matched_keyword: string | null;
  source: 'workers_ai' | 'catalog_fallback' | 'handoff';
  model: string | null;
}

export interface AuditObjectionItem {
  objection: string;
  count: number;
  tip: string;
}

export interface AuditRepCoachingItem {
  rep_name: string;
  chats_reviewed: number;
  score: number;
  strength: string;
  improvement: string;
}

export interface AuditConversationFinding {
  conversation_id: string;
  contact_name: string;
  rep_name: string;
  channel: string;
  deal_status: 'lost' | 'open_stalled' | 'no_deal';
  issue_category:
    | 'slow_response'
    | 'price_objection'
    | 'no_followup'
    | 'stock_or_shipping'
    | 'no_closing_question';
  severity: 'high' | 'medium';
  diagnosis: string;
  recommended_reply: string;
}

export interface AiCommercialAuditRecord {
  id: string;
  scope: 'batch' | 'conversation';
  conversation_id: string | null;
  period_days: number;
  analyzed_conversations: number;
  overall_score: number;
  summary_text: string;
  top_objections: AuditObjectionItem[];
  rep_coaching: AuditRepCoachingItem[];
  findings: AuditConversationFinding[];
  model_used: string | null;
  created_at: string;
}

export interface AiCommercialAuditOverviewResponse {
  access: AiSuiteAccessStatus;
  quota: { used: number; limit: number };
  period_days: number;
  candidate_count: number;
  audits: AiCommercialAuditRecord[];
}

export interface TenantUsageMetric {
  used: number;
  limit: number;
  pct: number;
  status: 'ok' | 'warning' | 'limit' | 'unlimited';
}

export interface TenantUsageAlert {
  key: 'users' | 'conversations_30d' | 'storage_mb' | 'ai_daily' | string;
  level: 'warning' | 'limit';
  message: string;
}

export interface TenantUsageResponse {
  plan: string;
  status: string;
  billing_status: string;
  billing_cycle: string;
  monthly_price_cents: number;
  billing_currency: string;
  trial_ends_at: string | null;
  next_billing_at: string | null;
  days_until_due: number | null;
  media_retention_days: number;
  messages_30d: number;
  messages_today: number;
  metrics: {
    users: TenantUsageMetric;
    conversations_30d: TenantUsageMetric;
    storage_mb: TenantUsageMetric;
    ai_daily: TenantUsageMetric;
  };
  alerts: TenantUsageAlert[];
}

export interface WhatsAppEmbeddedSignupConfig {
  enabled: boolean;
  app_id: string | null;
  config_id: string | null;
  has_app_secret: boolean;
  has_verify_token: boolean;
  graph_version: string;
  global_webhook_url: string;
}
