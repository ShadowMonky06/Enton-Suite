import { sql } from 'drizzle-orm';
import {
  integer,
  primaryKey,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';

export const tenants = sqliteTable('tenants', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  industry: text('industry').notNull().default('Servicios B2B'),
  currency: text('currency').notNull().default('USD'),
  timezone: text('timezone').notNull().default('America/Lima'),
  plan: text('plan').notNull().default('Pro'),
  status: text('status').notNull().default('active'),
  businessModel: text('business_model').notNull().default('B2C'),
  enabledModules: text('enabled_modules')
    .notNull()
    .default('["dashboard","contacts","pipeline","tasks","settings"]'),
  logoUrl: text('logo_url'),
  brandPrimary: text('brand_primary').notNull().default('#6366f1'),
  brandSecondary: text('brand_secondary').notNull().default('#8b5cf6'),
  loginMotion: text('login_motion').notNull().default('diagonal-beams'),
  tagline: text('tagline').notNull().default('Gestión comercial B2B inteligente'),
  emailDomain: text('email_domain'),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  role: text('role').notNull(),
  roleLabel: text('role_label').notNull().default('Ejecutivo Comercial'),
  tenantId: text('tenant_id').references(() => tenants.id, {
    onDelete: 'set null',
  }),
  active: integer('active').notNull().default(1),
  allowedModules: text('allowed_modules')
    .notNull()
    .default('["dashboard","companies","contacts","pipeline","tasks","settings"]'),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const refreshTokens = sqliteTable('refresh_tokens', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: text('expires_at').notNull(),
  revokedAt: text('revoked_at'),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
});

export const auditLogs = sqliteTable('audit_logs', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').references(() => tenants.id, {
    onDelete: 'set null',
  }),
  actorUserId: text('actor_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  category: text('category').notNull(),
  event: text('event').notNull(),
  message: text('message').notNull(),
  payloadJson: text('payload_json'),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
});

export const companies = sqliteTable('companies', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  legalName: text('legal_name'),
  taxId: text('tax_id'),
  domain: text('domain'),
  industry: text('industry').notNull().default('General'),
  companySize: text('company_size').notNull().default('11-50'),
  website: text('website'),
  phone: text('phone'),
  country: text('country'),
  city: text('city'),
  accountStatus: text('account_status').notNull().default('prospect'),
  ownerId: text('owner_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  customFieldsJson: text('custom_fields_json').notNull().default('{}'),
  deletedAt: text('deleted_at'),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const contacts = sqliteTable('contacts', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  companyId: text('company_id').references(() => companies.id, {
    onDelete: 'set null',
  }),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull().default(''),
  email: text('email'),
  phone: text('phone'),
  whatsappUsername: text('whatsapp_username'),
  whatsappBsuid: text('whatsapp_bsuid'),
  jobTitle: text('job_title'),
  buyingRole: text('buying_role').notNull().default('other'),
  linkedinUrl: text('linkedin_url'),
  documentId: text('document_id'),
  instagramHandle: text('instagram_handle'),
  city: text('city'),
  country: text('country'),
  interest: text('interest'),
  lifecycleStage: text('lifecycle_stage').notNull().default('lead'),
  source: text('source').notNull().default('MANUAL'),
  utmCampaign: text('utm_campaign'),
  externalLeadId: text('external_lead_id'),
  ownerId: text('owner_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  customFieldsJson: text('custom_fields_json').notNull().default('{}'),
  deletedAt: text('deleted_at'),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const pipelines = sqliteTable('pipelines', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  isDefault: integer('is_default').notNull().default(0),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const pipelineStages = sqliteTable('pipeline_stages', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  pipelineId: text('pipeline_id')
    .notNull()
    .references(() => pipelines.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  color: text('color').notNull().default('#6366f1'),
  position: integer('position').notNull().default(0),
  probabilityPct: integer('probability_pct').notNull().default(10),
  stageType: text('stage_type').notNull().default('open'),
  rottingDays: integer('rotting_days').notNull().default(0),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
});

export const deals = sqliteTable('deals', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  pipelineId: text('pipeline_id')
    .notNull()
    .references(() => pipelines.id, { onDelete: 'restrict' }),
  stageId: text('stage_id')
    .notNull()
    .references(() => pipelineStages.id, { onDelete: 'restrict' }),
  companyId: text('company_id').references(() => companies.id, {
    onDelete: 'set null',
  }),
  primaryContactId: text('primary_contact_id').references(() => contacts.id, {
    onDelete: 'set null',
  }),
  ownerId: text('owner_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  title: text('title').notNull(),
  amountCents: integer('amount_cents').notNull().default(0),
  currency: text('currency').notNull().default('USD'),
  position: integer('position').notNull().default(0),
  status: text('status').notNull().default('open'),
  lostReason: text('lost_reason'),
  expectedCloseDate: text('expected_close_date'),
  stageEnteredAt: text('stage_entered_at'),
  closedAt: text('closed_at'),
  source: text('source').notNull().default('MANUAL'),
  customFieldsJson: text('custom_fields_json').notNull().default('{}'),
  deletedAt: text('deleted_at'),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const activities = sqliteTable('activities', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  title: text('title').notNull().default(''),
  body: text('body').notNull().default(''),
  dueAt: text('due_at'),
  completedAt: text('completed_at'),
  priority: text('priority').notNull().default('medium'),
  actorUserId: text('actor_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  assignedToUserId: text('assigned_to_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  companyId: text('company_id').references(() => companies.id, {
    onDelete: 'cascade',
  }),
  contactId: text('contact_id').references(() => contacts.id, {
    onDelete: 'cascade',
  }),
  dealId: text('deal_id').references(() => deals.id, {
    onDelete: 'cascade',
  }),
  metadataJson: text('metadata_json').notNull().default('{}'),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const tags = sqliteTable('tags', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  color: text('color').notNull().default('#6366f1'),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
});

export const entityTags = sqliteTable(
  'entity_tags',
  {
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  },
  (table) => [
    primaryKey({
      columns: [table.tenantId, table.tagId, table.entityType, table.entityId],
    }),
  ]
);

export const tenantChannels = sqliteTable('tenant_channels', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  channel: text('channel').notNull(),
  provider: text('provider').notNull().default('SANDBOX'),
  status: text('status').notNull().default('sandbox'),
  displayName: text('display_name').notNull().default(''),
  externalId: text('external_id'),
  webhookSecret: text('webhook_secret').notNull(),
  verifyToken: text('verify_token').notNull(),
  configJson: text('config_json').notNull().default('{}'),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const tenantSettings = sqliteTable('tenant_settings', {
  tenantId: text('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  leadWebhookSecret: text('lead_webhook_secret').notNull(),
  roundRobinEnabled: integer('round_robin_enabled').notNull().default(1),
  lastAssignedUserId: text('last_assigned_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  conversionWebhookUrl: text('conversion_webhook_url'),
  conversionWebhookSecret: text('conversion_webhook_secret'),
  restrictRepsToOwnRecords: integer('restrict_reps_to_own_records')
    .notNull()
    .default(0),
  allowMemberCsvExport: integer('allow_member_csv_export').notNull().default(0),
  lostReasonsJson: text('lost_reasons_json')
    .notNull()
    .default(
      '["Precio / Presupuesto","No respondió / Sin contacto","Eligió competencia","No califica / Curioso","Sin stock o cobertura","Otro"]'
    ),
  workspaceMode: text('workspace_mode').notNull().default('suite'),
  standaloneAddonId: text('standalone_addon_id'),
  growthApiUrl: text('growth_api_url'),
  growthTenantId: text('growth_tenant_id'),
  growthInteropSecret: text('growth_interop_secret'),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const conversations = sqliteTable('conversations', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  contactId: text('contact_id')
    .notNull()
    .references(() => contacts.id, { onDelete: 'cascade' }),
  companyId: text('company_id').references(() => companies.id, {
    onDelete: 'set null',
  }),
  dealId: text('deal_id').references(() => deals.id, {
    onDelete: 'set null',
  }),
  channel: text('channel').notNull(),
  externalThreadId: text('external_thread_id'),
  subject: text('subject'),
  status: text('status').notNull().default('open'),
  assignedToUserId: text('assigned_to_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  unreadCount: integer('unread_count').notNull().default(0),
  lastMessagePreview: text('last_message_preview').notNull().default(''),
  lastMessageAt: text('last_message_at').notNull().default(sql`(datetime('now'))`),
  lastInboundAt: text('last_inbound_at'),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const messages = sqliteTable('messages', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  conversationId: text('conversation_id')
    .notNull()
    .references(() => conversations.id, { onDelete: 'cascade' }),
  direction: text('direction').notNull(),
  senderType: text('sender_type').notNull(),
  senderUserId: text('sender_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  body: text('body').notNull(),
  subject: text('subject'),
  deliveryStatus: text('delivery_status').notNull().default('sent'),
  externalMessageId: text('external_message_id'),
  errorMessage: text('error_message'),
  metadataJson: text('metadata_json').notNull().default('{}'),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
});

export const quickReplies = sqliteTable('quick_replies', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  shortcut: text('shortcut').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  channel: text('channel').notNull().default('ALL'),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
});

export const customFieldDefinitions = sqliteTable('custom_field_definitions', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  entityType: text('entity_type').notNull(),
  fieldKey: text('field_key').notNull(),
  label: text('label').notNull(),
  fieldType: text('field_type').notNull(),
  optionsJson: text('options_json').notNull().default('[]'),
  required: integer('required').notNull().default(0),
  position: integer('position').notNull().default(0),
  active: integer('active').notNull().default(1),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const products = sqliteTable('products', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  sku: text('sku'),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  category: text('category').notNull().default('General'),
  unitPriceCents: integer('unit_price_cents').notNull().default(0),
  currency: text('currency').notNull().default('USD'),
  active: integer('active').notNull().default(1),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const dealItems = sqliteTable('deal_items', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  dealId: text('deal_id')
    .notNull()
    .references(() => deals.id, { onDelete: 'cascade' }),
  productId: text('product_id').references(() => products.id, {
    onDelete: 'set null',
  }),
  description: text('description').notNull(),
  quantity: integer('quantity').notNull().default(1),
  unitPriceCents: integer('unit_price_cents').notNull().default(0),
  discountPct: integer('discount_pct').notNull().default(0),
  lineTotalCents: integer('line_total_cents').notNull().default(0),
  position: integer('position').notNull().default(0),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
});

export const dealPayments = sqliteTable('deal_payments', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  dealId: text('deal_id')
    .notNull()
    .references(() => deals.id, { onDelete: 'cascade' }),
  amountCents: integer('amount_cents').notNull().default(0),
  currency: text('currency').notNull().default('USD'),
  paymentMethod: text('payment_method').notNull().default('TRANSFER'),
  referenceCode: text('reference_code'),
  paidAt: text('paid_at').notNull().default(sql`(datetime('now'))`),
  notes: text('notes').notNull().default(''),
  recordedByUserId: text('recorded_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
});

export const appointments = sqliteTable('appointments', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  contactId: text('contact_id').references(() => contacts.id, {
    onDelete: 'set null',
  }),
  dealId: text('deal_id').references(() => deals.id, {
    onDelete: 'set null',
  }),
  assignedToUserId: text('assigned_to_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  startsAt: text('starts_at').notNull(),
  endsAt: text('ends_at').notNull(),
  status: text('status').notNull().default('scheduled'),
  locationOrLink: text('location_or_link'),
  notes: text('notes').notNull().default(''),
  createdByUserId: text('created_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const tenantAddons = sqliteTable(
  'tenant_addons',
  {
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    addonId: text('addon_id').notNull(),
    status: text('status').notNull().default('active'),
    billingMode: text('billing_mode').notNull().default('addon'),
    trialEndsAt: text('trial_ends_at'),
    configJson: text('config_json').notNull().default('{}'),
    updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
  },
  (table) => [primaryKey({ columns: [table.tenantId, table.addonId] })]
);

export const agencyTemplates = sqliteTable('agency_templates', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  targetTenantId: text('target_tenant_id').references(() => tenants.id, {
    onDelete: 'set null',
  }),
  businessModel: text('business_model').notNull().default('B2C'),
  workspaceMode: text('workspace_mode').notNull().default('suite'),
  standaloneAddonId: text('standalone_addon_id'),
  enabledModulesJson: text('enabled_modules_json').notNull(),
  addonsJson: text('addons_json').notNull().default('[]'),
  defaultStagesJson: text('default_stages_json'),
  defaultCustomFieldsJson: text('default_custom_fields_json'),
  restrictRepsToOwnRecords: integer('restrict_reps_to_own_records')
    .notNull()
    .default(0),
  allowMemberCsvExport: integer('allow_member_csv_export').notNull().default(0),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});
