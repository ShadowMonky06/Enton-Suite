-- ============================================================================
-- Enton CRM — Datos Semilla Realistas (B2C Principal + Híbrido/B2B Opcional)
-- Contraseña demo local para todas las cuentas semilla: EntonDemo2026!
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Empresas Clientes (Tenants B2B de la Agencia, operando principalmente en B2C)
INSERT OR IGNORE INTO tenants (
  id, slug, name, industry, currency, timezone, plan, status, business_model,
  enabled_modules, logo_url, brand_primary, brand_secondary, login_motion, tagline, email_domain
) VALUES
  (
    'ten_lumia_b2c', 'lumia-skincare', 'Lumia Skincare', 'Belleza y E-commerce B2C', 'USD', 'America/Lima', 'Escala', 'active', 'B2C',
    '["dashboard","contacts","pipeline","tasks","settings"]',
    NULL, '#a855f7', '#ec4899', 'aurora',
    'Convierte cada consulta de Meta, TikTok y WhatsApp en clienta recurrente', 'lumiaskincare.com'
  ),
  (
    'ten_aura_clinic', 'clinica-aura', 'Clínica Estética Aura', 'Salud y Estética B2C', 'USD', 'America/Lima', 'Pro', 'active', 'B2C',
    '["dashboard","contacts","pipeline","tasks","settings"]',
    NULL, '#10b981', '#06b6d4', 'pulse-grid',
    'Seguimiento cercano de pacientes y agendamiento sin fugas', 'clinicaaura.pe'
  ),
  (
    'ten_nova_cloud', 'nova-cloud', 'NovaCloud Soluciones', 'Software y Consultoría (Híbrido)', 'USD', 'America/Lima', 'Escala', 'active', 'HYBRID',
    '["dashboard","contacts","companies","pipeline","tasks","settings"]',
    NULL, '#6366f1', '#0ea5e9', 'diagonal-beams',
    'Ventas a clientes finales y cuentas corporativas en un solo lugar', 'novacloud.io'
  ),
  (
    'ten_andes_logistica', 'andes-logistica', 'Andes Logística Industrial', 'Logística B2B', 'USD', 'America/Lima', 'Pro', 'active', 'B2B',
    '["dashboard","contacts","companies","pipeline","tasks","settings"]',
    NULL, '#f59e0b', '#f97316', 'floating-orbs',
    'Relaciones comerciales sólidas para cadena de suministro', 'andeslogistica.pe'
  );

-- 2. Usuarios (Agencia + Empresas Clientes) — Clave local demo: EntonDemo2026!
INSERT OR IGNORE INTO users (
  id, email, password_hash, name, role, role_label, tenant_id, active, allowed_modules
) VALUES
  (
    'usr_agency_1', 'admin@entoncrm.com',
    'pbkdf2_sha256$100000$facef8aee1c7a458a59fb1221d8bee61$afbda97196add323bcc0e82799af4659a2cbe63425280b4b8719cf4a4680729c',
    'Moisés Echevarría', 'AGENCY_ADMIN', 'Administrador de Agencia', NULL, 1,
    '["dashboard","contacts","companies","pipeline","tasks","settings"]'
  ),
  (
    'usr_lumia_owner', 'daniela@lumiaskincare.com',
    'pbkdf2_sha256$100000$facef8aee1c7a458a59fb1221d8bee61$afbda97196add323bcc0e82799af4659a2cbe63425280b4b8719cf4a4680729c',
    'Daniela Paredes', 'CLIENT_OWNER', 'Jefa de Ventas B2C', 'ten_lumia_b2c', 1,
    '["dashboard","contacts","pipeline","tasks","settings"]'
  ),
  (
    'usr_lumia_rep', 'sofia@lumiaskincare.com',
    'pbkdf2_sha256$100000$facef8aee1c7a458a59fb1221d8bee61$afbda97196add323bcc0e82799af4659a2cbe63425280b4b8719cf4a4680729c',
    'Sofía Quispe', 'CLIENT_MEMBER', 'Asesora de WhatsApp', 'ten_lumia_b2c', 1,
    '["dashboard","contacts","pipeline","tasks"]'
  ),
  (
    'usr_aura_owner', 'andrea@clinicaaura.pe',
    'pbkdf2_sha256$100000$facef8aee1c7a458a59fb1221d8bee61$afbda97196add323bcc0e82799af4659a2cbe63425280b4b8719cf4a4680729c',
    'Andrea Morales', 'CLIENT_OWNER', 'Coordinadora Comercial', 'ten_aura_clinic', 1,
    '["dashboard","contacts","pipeline","tasks","settings"]'
  ),
  (
    'usr_nova_owner', 'valeria@novacloud.io',
    'pbkdf2_sha256$100000$facef8aee1c7a458a59fb1221d8bee61$afbda97196add323bcc0e82799af4659a2cbe63425280b4b8719cf4a4680729c',
    'Valeria Méndez', 'CLIENT_OWNER', 'Directora Comercial', 'ten_nova_cloud', 1,
    '["dashboard","contacts","companies","pipeline","tasks","settings"]'
  ),
  (
    'usr_nova_rep', 'mateo@novacloud.io',
    'pbkdf2_sha256$100000$facef8aee1c7a458a59fb1221d8bee61$afbda97196add323bcc0e82799af4659a2cbe63425280b4b8719cf4a4680729c',
    'Mateo Vargas', 'CLIENT_MEMBER', 'Ejecutivo Comercial', 'ten_nova_cloud', 1,
    '["dashboard","contacts","companies","pipeline","tasks"]'
  ),
  (
    'usr_andes_owner', 'camila@andeslogistica.pe',
    'pbkdf2_sha256$100000$facef8aee1c7a458a59fb1221d8bee61$afbda97196add323bcc0e82799af4659a2cbe63425280b4b8719cf4a4680729c',
    'Camila Rojas', 'CLIENT_OWNER', 'Gerente Comercial', 'ten_andes_logistica', 1,
    '["dashboard","contacts","companies","pipeline","tasks","settings"]'
  );

-- 3. Pipelines por defecto (B2C y B2B)
INSERT OR IGNORE INTO pipelines (id, tenant_id, name, is_default) VALUES
  ('pip_lumia_main', 'ten_lumia_b2c', 'Embudo de Ventas WhatsApp & Web', 1),
  ('pip_aura_main', 'ten_aura_clinic', 'Embudo de Pacientes y Evaluaciones', 1),
  ('pip_nova_main', 'ten_nova_cloud', 'Embudo Comercial Principal', 1),
  ('pip_andes_main', 'ten_andes_logistica', 'Pipeline Cuentas Corporativas', 1);

INSERT OR IGNORE INTO pipeline_stages (id, tenant_id, pipeline_id, name, color, position, probability_pct, stage_type) VALUES
  -- Lumia Skincare (B2C)
  ('stg_lumia_1', 'ten_lumia_b2c', 'pip_lumia_main', 'Nuevo Lead', '#64748b', 0, 10, 'open'),
  ('stg_lumia_2', 'ten_lumia_b2c', 'pip_lumia_main', 'Contactado', '#0ea5e9', 1, 25, 'open'),
  ('stg_lumia_3', 'ten_lumia_b2c', 'pip_lumia_main', 'En Seguimiento', '#a855f7', 2, 50, 'open'),
  ('stg_lumia_4', 'ten_lumia_b2c', 'pip_lumia_main', 'Por Cerrar / Pago', '#f59e0b', 3, 80, 'open'),
  ('stg_lumia_5', 'ten_lumia_b2c', 'pip_lumia_main', 'Venta Ganada', '#10b981', 4, 100, 'won'),
  ('stg_lumia_6', 'ten_lumia_b2c', 'pip_lumia_main', 'No Concretado', '#f43f5e', 5, 0, 'lost'),
  -- Clínica Aura (B2C)
  ('stg_aura_1', 'ten_aura_clinic', 'pip_aura_main', 'Lead Nuevo', '#64748b', 0, 15, 'open'),
  ('stg_aura_2', 'ten_aura_clinic', 'pip_aura_main', 'Evaluación Agendada', '#0ea5e9', 1, 40, 'open'),
  ('stg_aura_3', 'ten_aura_clinic', 'pip_aura_main', 'Presupuesto Entregado', '#6366f1', 2, 65, 'open'),
  ('stg_aura_4', 'ten_aura_clinic', 'pip_aura_main', 'Reserva / Pago', '#f59e0b', 3, 85, 'open'),
  ('stg_aura_5', 'ten_aura_clinic', 'pip_aura_main', 'Tratamiento Cerrado', '#10b981', 4, 100, 'won'),
  ('stg_aura_6', 'ten_aura_clinic', 'pip_aura_main', 'Descartado', '#f43f5e', 5, 0, 'lost'),
  -- NovaCloud (Híbrido)
  ('stg_nova_1', 'ten_nova_cloud', 'pip_nova_main', 'Prospección', '#64748b', 0, 10, 'open'),
  ('stg_nova_2', 'ten_nova_cloud', 'pip_nova_main', 'Descubrimiento', '#0ea5e9', 1, 25, 'open'),
  ('stg_nova_3', 'ten_nova_cloud', 'pip_nova_main', 'Propuesta Enviada', '#6366f1', 2, 50, 'open'),
  ('stg_nova_4', 'ten_nova_cloud', 'pip_nova_main', 'Negociación', '#f59e0b', 3, 75, 'open'),
  ('stg_nova_5', 'ten_nova_cloud', 'pip_nova_main', 'Cerrado Ganado', '#10b981', 4, 100, 'won'),
  ('stg_nova_6', 'ten_nova_cloud', 'pip_nova_main', 'Cerrado Perdido', '#f43f5e', 5, 0, 'lost'),
  -- Andes Logística (B2B)
  ('stg_andes_1', 'ten_andes_logistica', 'pip_andes_main', 'Prospección', '#64748b', 0, 10, 'open'),
  ('stg_andes_2', 'ten_andes_logistica', 'pip_andes_main', 'Relevamiento Operativo', '#0ea5e9', 1, 30, 'open'),
  ('stg_andes_3', 'ten_andes_logistica', 'pip_andes_main', 'Cotización Formal', '#6366f1', 2, 55, 'open'),
  ('stg_andes_4', 'ten_andes_logistica', 'pip_andes_main', 'Aprobación Compras', '#f59e0b', 3, 80, 'open'),
  ('stg_andes_5', 'ten_andes_logistica', 'pip_andes_main', 'Cerrado Ganado', '#10b981', 4, 100, 'won'),
  ('stg_andes_6', 'ten_andes_logistica', 'pip_andes_main', 'Cerrado Perdido', '#f43f5e', 5, 0, 'lost');

-- 4. Contactos B2C — Lumia Skincare (consumidores finales sin empresa obligatoria)
INSERT OR IGNORE INTO contacts (
  id, tenant_id, company_id, first_name, last_name, email, phone, document_id,
  instagram_handle, city, country, interest, lifecycle_stage, source, utm_campaign, owner_id
) VALUES
  (
    'con_lumia_1', 'ten_lumia_b2c', NULL, 'Gabriela', 'Torres',
    'gaby.torres@gmail.com', '+51 987 412 890', '47829104',
    '@gabytorres.pe', 'Lima', 'Perú', 'Kit Rutina Glow Completo + Serum Vitamina C',
    'qualified', 'META', 'meta_bof_kitglow_dic', 'usr_lumia_owner'
  ),
  (
    'con_lumia_2', 'ten_lumia_b2c', NULL, 'Mariana', 'Céspedes',
    'mariana.cespedes@hotmail.com', '+51 992 103 445', '72910384',
    '@maricespedes', 'Arequipa', 'Perú', 'Tratamiento antimanchas 3 meses',
    'lead', 'TIKTOK', 'tiktok_ugc_dermatologa', 'usr_lumia_rep'
  ),
  (
    'con_lumia_3', 'ten_lumia_b2c', NULL, 'Paola', 'Ríos',
    'paola.rios.m@gmail.com', '+51 945 881 209', '44192837',
    '@paoríos', 'Lima', 'Perú', 'Suscripción Colágeno + Crema Barrera',
    'customer', 'WHATSAPP', NULL, 'usr_lumia_owner'
  ),
  (
    'con_lumia_4', 'ten_lumia_b2c', NULL, 'Fernanda', 'Lozano',
    'fer.lozano@gmail.com', '+51 966 302 118', NULL,
    '@ferlozano_', 'Trujillo', 'Perú', 'Pack Regalo Navidad x2',
    'qualified', 'META', 'meta_navidad_bundles', 'usr_lumia_rep'
  );

-- Contactos B2C — Clínica Aura
INSERT OR IGNORE INTO contacts (
  id, tenant_id, company_id, first_name, last_name, email, phone,
  city, country, interest, lifecycle_stage, source, utm_campaign, owner_id
) VALUES
  (
    'con_aura_1', 'ten_aura_clinic', NULL, 'Claudia', 'Benavides',
    'cbenavides@gmail.com', '+51 998 441 720', 'Lima', 'Perú',
    'Diseño de sonrisa + blanqueamiento láser', 'qualified', 'GOOGLE', 'search_diseno_sonrisa', 'usr_aura_owner'
  ),
  (
    'con_aura_2', 'ten_aura_clinic', NULL, 'Rodrigo', 'Pacheco',
    'rpacheco88@gmail.com', '+51 981 774 330', 'Lima', 'Perú',
    'Ortodoncia invisible alineadores', 'lead', 'META', 'meta_alineadores_lima', 'usr_aura_owner'
  );

-- 5. Empresas y Contactos Híbrido/B2B (NovaCloud y Andes Logística)
INSERT OR IGNORE INTO companies (
  id, tenant_id, name, legal_name, tax_id, domain, industry, company_size,
  website, phone, country, city, account_status, owner_id
) VALUES
  (
    'cmp_nova_1', 'ten_nova_cloud', 'Grupo Pacífico Retail', 'Corporación Pacífico Retail S.A.C.', '20548912341',
    'grupopacifico.pe', 'Retail Multi-Tienda', '201-500',
    'https://grupopacifico.pe', '+51 1 422 8900', 'Perú', 'Lima', 'prospect', 'usr_nova_owner'
  ),
  (
    'cmp_nova_2', 'ten_nova_cloud', 'Clínica San Gabriel', 'Servicios Médicos San Gabriel S.A.', '20419876542',
    'clinicasangabriel.com', 'Salud y Clínicas', '51-200',
    'https://clinicasangabriel.com', '+51 1 614 2200', 'Perú', 'Lima', 'active_client', 'usr_nova_owner'
  ),
  (
    'cmp_nova_3', 'ten_nova_cloud', 'FinTech Solis', 'Solis Pagos Digitales S.A.S.', '901442819-3',
    'solispagos.co', 'Fintech y Medios de Pago', '11-50',
    'https://solispagos.co', '+57 601 742 1190', 'Colombia', 'Bogotá', 'prospect', 'usr_nova_rep'
  ),
  (
    'cmp_nova_4', 'ten_nova_cloud', 'AgroExport del Sur', 'AgroExportadora del Sur S.A.', '20601234987',
    'agroexportsur.pe', 'Agroindustria', '51-200',
    'https://agroexportsur.pe', '+51 54 281 450', 'Perú', 'Arequipa', 'prospect', 'usr_nova_rep'
  ),
  (
    'cmp_andes_1', 'ten_andes_logistica', 'Minera Cumbre Blanca', 'Compañía Minera Cumbre Blanca S.A.', '20509182736',
    'cumbreblanca.pe', 'Minería', '500+',
    'https://cumbreblanca.pe', '+51 1 315 7000', 'Perú', 'Lima', 'prospect', 'usr_andes_owner'
  );

INSERT OR IGNORE INTO contacts (
  id, tenant_id, company_id, first_name, last_name, email, phone, job_title,
  buying_role, lifecycle_stage, source, utm_campaign, owner_id
) VALUES
  (
    'con_nova_1', 'ten_nova_cloud', 'cmp_nova_1', 'Ricardo', 'Salazar',
    'rsalazar@grupopacifico.pe', '+51 987 654 321', 'Gerente de Tecnología (CTO)',
    'decision_maker', 'qualified', 'LINKEDIN', 'b2b_cto_q4', 'usr_nova_owner'
  ),
  (
    'con_nova_2', 'ten_nova_cloud', 'cmp_nova_1', 'Lucía', 'Fernández',
    'lfernandez@grupopacifico.pe', '+51 981 223 445', 'Jefa de Compras Corporativas',
    'procurement', 'qualified', 'LINKEDIN', 'b2b_cto_q4', 'usr_nova_owner'
  ),
  (
    'con_nova_3', 'ten_nova_cloud', 'cmp_nova_2', 'Dr. Ernesto', 'Paredes',
    'eparedes@clinicasangabriel.com', '+51 994 551 009', 'Director de Operaciones',
    'decision_maker', 'customer', 'REFERRAL', NULL, 'usr_nova_owner'
  ),
  (
    'con_nova_4', 'ten_nova_cloud', 'cmp_nova_3', 'Sofía', 'Quintero',
    'squintero@solispagos.co', '+57 310 442 8891', 'VP de Producto',
    'champion', 'qualified', 'META', 'meta_leads_b2b_col', 'usr_nova_rep'
  ),
  (
    'con_nova_5', 'ten_nova_cloud', 'cmp_nova_4', 'Jorge', 'Alarcón',
    'jalarcon@agroexportsur.pe', '+51 959 331 872', 'Gerente General',
    'decision_maker', 'lead', 'GOOGLE', 'search_erp_cloud', 'usr_nova_rep'
  ),
  (
    'con_andes_1', 'ten_andes_logistica', 'cmp_andes_1', 'Héctor', 'Valdivia',
    'hvaldivia@cumbreblanca.pe', '+51 998 112 304', 'Superintendente de Logística',
    'decision_maker', 'qualified', 'OUTBOUND', NULL, 'usr_andes_owner'
  );

-- 6. Oportunidades / Ventas (Deals B2C sin empresa + Deals Híbrido/B2B)
INSERT OR IGNORE INTO deals (
  id, tenant_id, pipeline_id, stage_id, company_id, primary_contact_id, owner_id,
  title, amount_cents, currency, position, status, expected_close_date, closed_at, source
) VALUES
  -- Lumia Skincare (B2C)
  (
    'dl_lumia_1', 'ten_lumia_b2c', 'pip_lumia_main', 'stg_lumia_4', NULL, 'con_lumia_1', 'usr_lumia_owner',
    'Kit Rutina Glow + Serum Vit C (Pago Yape/Tarjeta)', 17000, 'USD', 0, 'open', '2026-12-22', NULL, 'META'
  ),
  (
    'dl_lumia_2', 'ten_lumia_b2c', 'pip_lumia_main', 'stg_lumia_2', NULL, 'con_lumia_2', 'usr_lumia_rep',
    'Pack Antimanchas 3 Meses · Consulta TikTok', 24500, 'USD', 0, 'open', '2026-12-24', NULL, 'TIKTOK'
  ),
  (
    'dl_lumia_3', 'ten_lumia_b2c', 'pip_lumia_main', 'stg_lumia_3', NULL, 'con_lumia_4', 'usr_lumia_rep',
    'Pack Regalo Navidad x2 (Envío Provincia)', 22400, 'USD', 0, 'open', '2026-12-23', NULL, 'META'
  ),
  (
    'dl_lumia_4', 'ten_lumia_b2c', 'pip_lumia_main', 'stg_lumia_5', NULL, 'con_lumia_3', 'usr_lumia_owner',
    'Suscripción Trimestral Colágeno + Crema Barrera', 34000, 'USD', 0, 'won', '2026-12-18', '2026-12-18 19:20:00', 'WHATSAPP'
  ),
  -- Clínica Aura (B2C)
  (
    'dl_aura_1', 'ten_aura_clinic', 'pip_aura_main', 'stg_aura_3', NULL, 'con_aura_1', 'usr_aura_owner',
    'Plan Diseño de Sonrisa + Blanqueamiento Láser', 185000, 'USD', 0, 'open', '2026-12-28', NULL, 'GOOGLE'
  ),
  (
    'dl_aura_2', 'ten_aura_clinic', 'pip_aura_main', 'stg_aura_2', NULL, 'con_aura_2', 'usr_aura_owner',
    'Evaluación Ortodoncia Invisible (12 cuotas)', 260000, 'USD', 0, 'open', '2027-01-05', NULL, 'META'
  ),
  -- NovaCloud (Híbrido)
  (
    'dl_nova_1', 'ten_nova_cloud', 'pip_nova_main', 'stg_nova_4', 'cmp_nova_1', 'con_nova_1', 'usr_nova_owner',
    'Licencia Enterprise Cloud · 12 Tiendas', 4800000, 'USD', 0, 'open', '2027-01-15', NULL, 'LINKEDIN'
  ),
  (
    'dl_nova_2', 'ten_nova_cloud', 'pip_nova_main', 'stg_nova_3', 'cmp_nova_3', 'con_nova_4', 'usr_nova_rep',
    'Suite Analítica y API Core · Plan Anual', 2400000, 'USD', 0, 'open', '2027-01-28', NULL, 'META'
  ),
  (
    'dl_nova_3', 'ten_nova_cloud', 'pip_nova_main', 'stg_nova_2', 'cmp_nova_4', 'con_nova_5', 'usr_nova_rep',
    'Migración ERP + Automatización Exportaciones', 1850000, 'USD', 0, 'open', '2027-02-12', NULL, 'GOOGLE'
  ),
  (
    'dl_nova_4', 'ten_nova_cloud', 'pip_nova_main', 'stg_nova_5', 'cmp_nova_2', 'con_nova_3', 'usr_nova_owner',
    'Renovación Multi-Sede + Soporte 24/7', 3200000, 'USD', 0, 'won', '2026-12-10', '2026-12-14 16:30:00', 'REFERRAL'
  ),
  -- Andes Logística (B2B)
  (
    'dl_andes_1', 'ten_andes_logistica', 'pip_andes_main', 'stg_andes_3', 'cmp_andes_1', 'con_andes_1', 'usr_andes_owner',
    'Contrato Flota Ruta Sur 2027', 9500000, 'USD', 0, 'open', '2027-01-20', NULL, 'OUTBOUND'
  );

-- 7. Etiquetas
INSERT OR IGNORE INTO tags (id, tenant_id, name, color) VALUES
  ('tag_lumia_1', 'ten_lumia_b2c', 'Clienta VIP', '#ec4899'),
  ('tag_lumia_2', 'ten_lumia_b2c', 'WhatsApp Caliente', '#10b981'),
  ('tag_lumia_3', 'ten_lumia_b2c', 'Envío Provincia', '#f59e0b'),
  ('tag_nova_1', 'ten_nova_cloud', 'Cuenta Estratégica', '#6366f1'),
  ('tag_nova_2', 'ten_nova_cloud', 'Renovación Anual', '#10b981'),
  ('tag_nova_3', 'ten_nova_cloud', 'Urgente Q1', '#f59e0b');

INSERT OR IGNORE INTO entity_tags (tenant_id, tag_id, entity_type, entity_id) VALUES
  ('ten_lumia_b2c', 'tag_lumia_2', 'contact', 'con_lumia_1'),
  ('ten_lumia_b2c', 'tag_lumia_1', 'contact', 'con_lumia_3'),
  ('ten_lumia_b2c', 'tag_lumia_3', 'deal', 'dl_lumia_3'),
  ('ten_nova_cloud', 'tag_nova_1', 'company', 'cmp_nova_1'),
  ('ten_nova_cloud', 'tag_nova_3', 'deal', 'dl_nova_1'),
  ('ten_nova_cloud', 'tag_nova_2', 'company', 'cmp_nova_2');

-- 8. Actividades, Seguimientos WhatsApp y Tareas
INSERT OR IGNORE INTO activities (
  id, tenant_id, type, title, body, due_at, completed_at, priority,
  actor_user_id, assigned_to_user_id, company_id, contact_id, deal_id
) VALUES
  (
    'act_lumia_1', 'ten_lumia_b2c', 'whatsapp', 'Asesoría de rutina facial por WhatsApp',
    'Gabriela envió foto de su rutina actual. Se recomendó Kit Glow + Vitamina C y pidió link de pago.',
    NULL, '2026-12-20 19:15:00', 'high',
    'usr_lumia_owner', 'usr_lumia_owner', NULL, 'con_lumia_1', 'dl_lumia_1'
  ),
  (
    'act_lumia_2', 'ten_lumia_b2c', 'task', 'Confirmar pago y dirección de entrega con Gabriela',
    'Enviar enlace de pago con descuento 10% hoy antes de las 5pm para despacho mañana.',
    '2026-12-21 16:00:00', NULL, 'high',
    'usr_lumia_owner', 'usr_lumia_owner', NULL, 'con_lumia_1', 'dl_lumia_1'
  ),
  (
    'act_lumia_3', 'ten_lumia_b2c', 'task', 'Responder consulta de envío a Arequipa (Mariana)',
    'Confirmar tarifa Olva Courier y tiempo estimado de 48h.',
    '2026-12-20 14:00:00', NULL, 'medium',
    'usr_lumia_rep', 'usr_lumia_rep', NULL, 'con_lumia_2', 'dl_lumia_2'
  ),
  (
    'act_nova_1', 'ten_nova_cloud', 'meeting', 'Demo técnica con CTO y Compras',
    'Validaron integración SSO y SLA 99.9%. Solicitan anexo de seguridad para pasar a firma legal.',
    NULL, '2026-12-19 15:00:00', 'high',
    'usr_nova_owner', 'usr_nova_owner', 'cmp_nova_1', 'con_nova_1', 'dl_nova_1'
  ),
  (
    'act_nova_2', 'ten_nova_cloud', 'task', 'Enviar anexo de seguridad y contrato final a Lucía',
    'Confirmar cláusula de penalidad y facturación anual en USD con Compras.',
    '2026-12-21 17:00:00', NULL, 'high',
    'usr_nova_owner', 'usr_nova_owner', 'cmp_nova_1', 'con_nova_2', 'dl_nova_1'
  ),
  (
    'act_nova_3', 'ten_nova_cloud', 'task', 'Seguimiento de propuesta enviada a FinTech Solis',
    'Revisar si el comité de arquitectura aprobó el estimado de 24k USD.',
    '2026-12-20 12:00:00', NULL, 'medium',
    'usr_nova_rep', 'usr_nova_rep', 'cmp_nova_3', 'con_nova_4', 'dl_nova_2'
  ),
  (
    'act_nova_5', 'ten_nova_cloud', 'system_event', 'Negocio marcado como Cerrado Ganado',
    'Valeria Méndez movió el negocio a la etapa Cerrado Ganado ($32,000 USD).',
    NULL, '2026-12-14 16:30:00', 'low',
    'usr_nova_owner', NULL, 'cmp_nova_2', 'con_nova_3', 'dl_nova_4'
  );

-- 9. Log inicial de auditoría de Agencia
INSERT OR IGNORE INTO audit_logs (id, tenant_id, actor_user_id, category, event, message) VALUES
  ('aud_init_0', 'ten_lumia_b2c', 'usr_agency_1', 'TENANT', 'TENANT_PROVISIONED', 'Empresa cliente Lumia Skincare (B2C) aprovisionada con embudo WhatsApp & Web.'),
  ('aud_init_0b', 'ten_aura_clinic', 'usr_agency_1', 'TENANT', 'TENANT_PROVISIONED', 'Empresa cliente Clínica Estética Aura (B2C) aprovisionada en plan Pro.'),
  ('aud_init_1', 'ten_nova_cloud', 'usr_agency_1', 'TENANT', 'TENANT_PROVISIONED', 'Empresa cliente NovaCloud Soluciones (Híbrido) aprovisionada.'),
  ('aud_init_2', 'ten_andes_logistica', 'usr_agency_1', 'TENANT', 'TENANT_PROVISIONED', 'Empresa cliente Andes Logística Industrial (B2B) aprovisionada.');


-- ----------------------------------------------------------------------------
-- 10. FASE 2: CANALES, CONFIGURACIÓN, BANDEJA OMNICANAL Y RESPUESTAS RÁPIDAS
-- ----------------------------------------------------------------------------

UPDATE tenants
SET enabled_modules = REPLACE(enabled_modules, '"dashboard"', '"dashboard","inbox"')
WHERE instr(enabled_modules, '"inbox"') = 0;

UPDATE users
SET allowed_modules = REPLACE(allowed_modules, '"dashboard"', '"dashboard","inbox"')
WHERE instr(allowed_modules, '"inbox"') = 0;

INSERT OR IGNORE INTO tenant_settings (tenant_id, lead_webhook_secret, round_robin_enabled) VALUES
  ('ten_lumia_b2c', 'whsec_lumia_leads_demo_2026', 1),
  ('ten_aura_clinic', 'whsec_aura_leads_demo_2026', 1),
  ('ten_nova_cloud', 'whsec_nova_leads_demo_2026', 1),
  ('ten_andes_logistica', 'whsec_andes_leads_demo_2026', 1);

INSERT OR IGNORE INTO tenant_channels (id, tenant_id, channel, provider, status, display_name, external_id, webhook_secret, verify_token) VALUES
  ('chn_lumia_wa', 'ten_lumia_b2c', 'WHATSAPP', 'SANDBOX', 'sandbox', 'WhatsApp Ventas Lumia', '+51 999 881 200', 'whsec_lumia_wa_demo', 'verify_lumia_wa'),
  ('chn_lumia_ig', 'ten_lumia_b2c', 'INSTAGRAM', 'SANDBOX', 'sandbox', 'Instagram DM @lumiaskincare', '@lumiaskincare', 'whsec_lumia_ig_demo', 'verify_lumia_ig'),
  ('chn_lumia_em', 'ten_lumia_b2c', 'EMAIL', 'SANDBOX', 'sandbox', 'hola@lumiaskincare.com', 'hola@lumiaskincare.com', 'whsec_lumia_em_demo', 'verify_lumia_em'),
  ('chn_aura_wa', 'ten_aura_clinic', 'WHATSAPP', 'SANDBOX', 'sandbox', 'WhatsApp Citas Aura', '+51 991 330 400', 'whsec_aura_wa_demo', 'verify_aura_wa'),
  ('chn_nova_em', 'ten_nova_cloud', 'EMAIL', 'SANDBOX', 'sandbox', 'ventas@novacloud.io', 'ventas@novacloud.io', 'whsec_nova_em_demo', 'verify_nova_em'),
  ('chn_nova_wa', 'ten_nova_cloud', 'WHATSAPP', 'SANDBOX', 'sandbox', 'WhatsApp Comercial NovaCloud', '+51 980 221 900', 'whsec_nova_wa_demo', 'verify_nova_wa');

INSERT OR IGNORE INTO quick_replies (id, tenant_id, shortcut, title, body, channel) VALUES
  ('qr_lumia_1', 'ten_lumia_b2c', 'saludo', 'Saludo cálido B2C', '¡Hola {{nombre}}! Qué gusto saludarte desde Lumia Skincare. Cuéntame qué tipo de piel tienes para recomendarte la rutina ideal.', 'ALL'),
  ('qr_lumia_2', 'ten_lumia_b2c', 'envio', 'Info de envíos', 'Hacemos envíos a todo Lima en 24h y a provincias vía Olva/Shalom en 48h. En pedidos mayores a $80 el envío es gratis.', 'WHATSAPP'),
  ('qr_lumia_3', 'ten_lumia_b2c', 'pago', 'Link de pago Yape / Tarjeta', '¡Genial {{nombre}}! Puedes confirmar tu pedido con Yape/Plin o tarjeta aquí. Apenas nos envíes la constancia coordinamos el despacho.', 'WHATSAPP'),
  ('qr_nova_1', 'ten_nova_cloud', 'demo', 'Agendar demo B2B', 'Hola {{nombre}}, gracias por el interés de {{empresa}}. ¿Te acomoda agendar una sesión técnica de 25 minutos este jueves?', 'ALL'),
  ('qr_nova_2', 'ten_nova_cloud', 'propuesta', 'Envío de propuesta formal', 'Hola {{nombre}}, te comparto la propuesta técnica y comercial revisada para {{empresa}}. Quedo atento a los comentarios del equipo.', 'EMAIL');

-- Conversaciones de ejemplo (Lumia B2C WhatsApp/Instagram + NovaCloud B2B Email/WhatsApp)
INSERT OR IGNORE INTO conversations (
  id, tenant_id, contact_id, company_id, deal_id, channel, external_thread_id, subject,
  status, assigned_to_user_id, unread_count, last_message_preview, last_message_at, last_inbound_at
) VALUES
  (
    'cnv_lumia_1', 'ten_lumia_b2c', 'con_lumia_1', NULL, 'dl_lumia_1', 'WHATSAPP', '+51987412890', NULL,
    'open', 'usr_lumia_owner', 1, '¿Me puedes mandar el link para pagar hoy con tarjeta y que llegue mañana?', '2026-12-21 01:45:00', '2026-12-21 01:45:00'
  ),
  (
    'cnv_lumia_2', 'ten_lumia_b2c', 'con_lumia_2', NULL, 'dl_lumia_2', 'INSTAGRAM', '@maricespedes', NULL,
    'open', 'usr_lumia_rep', 2, 'Hola! Vi el video en TikTok del kit antimanchas, ¿hacen envíos a Arequipa?', '2026-12-21 01:10:00', '2026-12-21 01:10:00'
  ),
  (
    'cnv_aura_1', 'ten_aura_clinic', 'con_aura_1', NULL, 'dl_aura_1', 'WHATSAPP', '+51998441720', NULL,
    'open', 'usr_aura_owner', 1, 'Quisiera confirmar horario disponible para evaluación este sábado por la mañana.', '2026-12-21 00:55:00', '2026-12-21 00:55:00'
  ),
  (
    'cnv_nova_1', 'ten_nova_cloud', 'con_nova_1', 'cmp_nova_1', 'dl_nova_1', 'EMAIL', 'rsalazar@grupopacifico.pe', 'Re: Anexo de seguridad y licencia Enterprise 12 tiendas',
    'open', 'usr_nova_owner', 1, 'Valeria, nuestro equipo legal revisó el SLA. ¿Podemos incluir firma digital para cerrar esta semana?', '2026-12-21 01:20:00', '2026-12-21 01:20:00'
  ),
  (
    'cnv_nova_2', 'ten_nova_cloud', 'con_nova_4', 'cmp_nova_3', 'dl_nova_2', 'WHATSAPP', '+573104428891', NULL,
    'open', 'usr_nova_rep', 0, 'Perfecto Sofía, te confirmo que el plan anual incluye soporte prioritario para la API.', '2026-12-20 22:15:00', '2026-12-20 21:50:00'
  );

INSERT OR IGNORE INTO messages (
  id, tenant_id, conversation_id, direction, sender_type, sender_user_id, body, subject, delivery_status, created_at
) VALUES
  ('msg_lumia_1', 'ten_lumia_b2c', 'cnv_lumia_1', 'inbound', 'contact', NULL, 'Hola! Vi el anuncio del Kit Rutina Glow en Instagram. ¿Sirve para piel mixta?', NULL, 'received', '2026-12-21 01:12:00'),
  ('msg_lumia_2', 'ten_lumia_b2c', 'cnv_lumia_1', 'outbound', 'agent', 'usr_lumia_owner', '¡Hola Gabriela! Sí, es ideal para piel mixta porque el Serum Vitamina C es oil-free y el gel equilibra sin resecar.', NULL, 'read', '2026-12-21 01:18:00'),
  ('msg_lumia_3', 'ten_lumia_b2c', 'cnv_lumia_1', 'internal_note', 'agent', 'usr_lumia_owner', 'Lead caliente de Meta BOF. Ofrecer 10% si cierra hoy antes de las 5pm.', NULL, 'sent', '2026-12-21 01:20:00'),
  ('msg_lumia_4', 'ten_lumia_b2c', 'cnv_lumia_1', 'inbound', 'contact', NULL, '¿Me puedes mandar el link para pagar hoy con tarjeta y que llegue mañana?', NULL, 'received', '2026-12-21 01:45:00'),
  ('msg_lumia_5', 'ten_lumia_b2c', 'cnv_lumia_2', 'inbound', 'contact', NULL, 'Hola! Vi el video en TikTok del kit antimanchas, ¿hacen envíos a Arequipa?', NULL, 'received', '2026-12-21 01:10:00'),
  ('msg_aura_1', 'ten_aura_clinic', 'cnv_aura_1', 'inbound', 'contact', NULL, 'Quisiera confirmar horario disponible para evaluación este sábado por la mañana.', NULL, 'received', '2026-12-21 00:55:00'),
  ('msg_nova_1', 'ten_nova_cloud', 'cnv_nova_1', 'outbound', 'agent', 'usr_nova_owner', 'Hola Ricardo, adjunto el resumen del SLA 99.9% y el anexo de seguridad que revisamos con Compras.', 'Anexo de seguridad y licencia Enterprise 12 tiendas', 'delivered', '2026-12-20 20:30:00'),
  ('msg_nova_2', 'ten_nova_cloud', 'cnv_nova_1', 'inbound', 'contact', NULL, 'Valeria, nuestro equipo legal revisó el SLA. ¿Podemos incluir firma digital para cerrar esta semana?', 'Re: Anexo de seguridad y licencia Enterprise 12 tiendas', 'received', '2026-12-21 01:20:00'),
  ('msg_nova_3', 'ten_nova_cloud', 'cnv_nova_2', 'inbound', 'contact', NULL, 'Hola Mateo, ¿el plan anual de la suite analítica incluye soporte prioritario en producción?', NULL, 'received', '2026-12-20 21:50:00'),
  ('msg_nova_4', 'ten_nova_cloud', 'cnv_nova_2', 'outbound', 'agent', 'usr_nova_rep', 'Perfecto Sofía, te confirmo que el plan anual incluye soporte prioritario para la API.', NULL, 'read', '2026-12-20 22:15:00');


-- ----------------------------------------------------------------------------
-- 11. FASE 3: MÓDULOS ESENCIALES, DEAL ROTTING, REPORTES, CAMPOS, CATÁLOGO Y CITAS
-- ----------------------------------------------------------------------------

UPDATE tenants
SET enabled_modules = REPLACE(enabled_modules, '"settings"', '"reports","catalog","appointments","settings"')
WHERE instr(enabled_modules, '"reports"') = 0;

UPDATE users
SET allowed_modules = REPLACE(allowed_modules, '"tasks"', '"tasks","reports","catalog","appointments"')
WHERE instr(allowed_modules, '"reports"') = 0;

-- Configurar días de estancamiento (Deal Rotting) por etapa
UPDATE pipeline_stages SET rotting_days = 2 WHERE id IN ('stg_lumia_1', 'stg_aura_1');
UPDATE pipeline_stages SET rotting_days = 3 WHERE id IN ('stg_lumia_2', 'stg_lumia_4', 'stg_aura_2', 'stg_aura_4', 'stg_nova_1', 'stg_andes_1');
UPDATE pipeline_stages SET rotting_days = 5 WHERE id IN ('stg_lumia_3', 'stg_aura_3', 'stg_nova_2', 'stg_nova_4', 'stg_andes_2', 'stg_andes_4');
UPDATE pipeline_stages SET rotting_days = 7 WHERE id IN ('stg_nova_3', 'stg_andes_3');

-- Marcar algunos negocios con entrada antigua a su etapa para demostrar alertas de Deal Rotting
UPDATE deals SET stage_entered_at = datetime('now', '-6 days') WHERE id IN ('dl_lumia_2', 'dl_nova_3');
UPDATE deals SET stage_entered_at = datetime('now', '-4 days') WHERE id IN ('dl_lumia_1', 'dl_aura_1');
UPDATE deals SET stage_entered_at = datetime('now') WHERE stage_entered_at IS NULL;

-- Negocios perdidos con motivo estructurado para Reportes Comerciales y Diario
INSERT OR IGNORE INTO deals (
  id, tenant_id, pipeline_id, stage_id, company_id, primary_contact_id, owner_id,
  title, amount_cents, currency, position, status, lost_reason, expected_close_date, closed_at, stage_entered_at, source
) VALUES
  (
    'dl_lumia_5', 'ten_lumia_b2c', 'pip_lumia_main', 'stg_lumia_6', NULL, 'con_lumia_4', 'usr_lumia_rep',
    'Pack Regalo Corporativo x5 (Descartado)', 49000, 'USD', 0, 'lost', 'Precio / Presupuesto',
    date('now'), datetime('now', '-1 day'), datetime('now', '-1 day'), 'META'
  ),
  (
    'dl_nova_5', 'ten_nova_cloud', 'pip_nova_main', 'stg_nova_6', 'cmp_nova_4', 'con_nova_5', 'usr_nova_rep',
    'Módulo BI Avanzado Adicional', 950000, 'USD', 0, 'lost', 'Eligió competencia',
    date('now'), datetime('now', '-2 days'), datetime('now', '-2 days'), 'GOOGLE'
  );

-- Campos Personalizados por Rubro
INSERT OR IGNORE INTO custom_field_definitions (
  id, tenant_id, entity_type, field_key, label, field_type, options_json, required, position, active
) VALUES
  ('cfd_lumia_1', 'ten_lumia_b2c', 'contact', 'tipo_piel', 'Tipo de piel', 'select', '["Grasa","Mixta","Seca","Sensible","Normal"]', 0, 0, 1),
  ('cfd_lumia_2', 'ten_lumia_b2c', 'contact', 'distrito_entrega', 'Distrito / Dirección', 'text', '[]', 0, 1, 1),
  ('cfd_lumia_3', 'ten_lumia_b2c', 'deal', 'canal_despacho', 'Modalidad de entrega', 'select', '["Motorizado Lima 24h","Olva Provincia","Shalom","Recojo en tienda"]', 0, 0, 1),
  ('cfd_aura_1', 'ten_aura_clinic', 'contact', 'sede_preferida', 'Sede preferida', 'select', '["Miraflores","San Isidro","Surco"]', 0, 0, 1),
  ('cfd_aura_2', 'ten_aura_clinic', 'contact', 'alergias', 'Alergias / Notas médicas', 'text', '[]', 0, 1, 1),
  ('cfd_nova_1', 'ten_nova_cloud', 'contact', 'erp_actual', 'ERP / Sistema actual', 'text', '[]', 0, 0, 1),
  ('cfd_nova_2', 'ten_nova_cloud', 'deal', 'usuarios_licencia', 'Usuarios estimados', 'number', '[]', 0, 0, 1);

UPDATE contacts SET custom_fields_json = '{"tipo_piel":"Mixta","distrito_entrega":"Miraflores, Lima"}' WHERE id = 'con_lumia_1';
UPDATE contacts SET custom_fields_json = '{"tipo_piel":"Sensible","distrito_entrega":"Cayma, Arequipa"}' WHERE id = 'con_lumia_2';
UPDATE contacts SET custom_fields_json = '{"sede_preferida":"Miraflores","alergias":"Ninguna reportada"}' WHERE id = 'con_aura_1';
UPDATE contacts SET custom_fields_json = '{"erp_actual":"SAP Business One"}' WHERE id = 'con_nova_1';

-- Catálogo de Productos / Servicios
INSERT OR IGNORE INTO products (
  id, tenant_id, sku, name, description, category, unit_price_cents, currency, active
) VALUES
  ('prd_lumia_1', 'ten_lumia_b2c', 'LUM-GLOW-01', 'Kit Rutina Glow Completo', 'Limpiador + Serum Vitamina C 15% + Crema Barrera Hidratante', 'Kits B2C', 12000, 'USD', 1),
  ('prd_lumia_2', 'ten_lumia_b2c', 'LUM-VITC-30', 'Serum Vitamina C 30ml', 'Fórmula antioxidante oil-free para piel mixta y grasa', 'Serums', 5000, 'USD', 1),
  ('prd_lumia_3', 'ten_lumia_b2c', 'LUM-MANCH-3M', 'Pack Antimanchas 3 Meses', 'Tratamiento completo con niacinamida y protector SPF50', 'Tratamientos', 24500, 'USD', 1),
  ('prd_aura_1', 'ten_aura_clinic', 'AUR-SON-01', 'Diseño de Sonrisa + Blanqueamiento', 'Evaluación 3D + blanqueamiento láser + carillas resina alta estética', 'Odontología Estética', 185000, 'USD', 1),
  ('prd_aura_2', 'ten_aura_clinic', 'AUR-EVAL-00', 'Evaluación Diagnóstica Integral', 'Escaneo digital + plan de tratamiento personalizado', 'Evaluaciones', 4500, 'USD', 1),
  ('prd_nova_1', 'ten_nova_cloud', 'NVC-ENT-YR', 'Licencia Enterprise Cloud (Anual)', 'Hasta 15 sedes, SSO corporativo y SLA 99.9%', 'Licencias SaaS', 4200000, 'USD', 1),
  ('prd_nova_2', 'ten_nova_cloud', 'NVC-IMP-01', 'Implementación y Migración ERP', 'Onboarding técnico dedicado y capacitación de equipos', 'Servicios', 600000, 'USD', 1);

-- Ítems cotizados en Negocios
INSERT OR IGNORE INTO deal_items (
  id, tenant_id, deal_id, product_id, description, quantity, unit_price_cents, discount_pct, line_total_cents, position
) VALUES
  ('di_lumia_1', 'ten_lumia_b2c', 'dl_lumia_1', 'prd_lumia_1', 'Kit Rutina Glow Completo', 1, 12000, 0, 12000, 0),
  ('di_lumia_2', 'ten_lumia_b2c', 'dl_lumia_1', 'prd_lumia_2', 'Serum Vitamina C 30ml', 1, 5000, 0, 5000, 1),
  ('di_aura_1', 'ten_aura_clinic', 'dl_aura_1', 'prd_aura_1', 'Diseño de Sonrisa + Blanqueamiento', 1, 185000, 0, 185000, 0),
  ('di_nova_1', 'ten_nova_cloud', 'dl_nova_1', 'prd_nova_1', 'Licencia Enterprise Cloud (Anual)', 1, 4200000, 0, 4200000, 0),
  ('di_nova_2', 'ten_nova_cloud', 'dl_nova_1', 'prd_nova_2', 'Implementación y Migración ERP', 1, 600000, 0, 600000, 1);

-- Abonos y Pagos Parciales (incluye abono del día actual para Reporte Diario)
INSERT OR IGNORE INTO deal_payments (
  id, tenant_id, deal_id, amount_cents, currency, payment_method, reference_code, paid_at, notes, recorded_by_user_id
) VALUES
  ('pay_lumia_1', 'ten_lumia_b2c', 'dl_lumia_1', 8500, 'USD', 'YAPE_PLIN', 'YAPE-894120', datetime('now'), 'Adelanto 50% para separar despacho Lima 24h', 'usr_lumia_owner'),
  ('pay_lumia_2', 'ten_lumia_b2c', 'dl_lumia_4', 34000, 'USD', 'CARD', 'NIUBIZ-44109', '2026-12-18 19:20:00', 'Pago total suscripción trimestral', 'usr_lumia_owner'),
  ('pay_aura_1', 'ten_aura_clinic', 'dl_aura_1', 50000, 'USD', 'TRANSFER', 'BCP-209184', datetime('now'), 'Reserva inicial de tratamiento diseño de sonrisa', 'usr_aura_owner'),
  ('pay_nova_1', 'ten_nova_cloud', 'dl_nova_4', 3200000, 'USD', 'TRANSFER', 'WIRE-88412', '2026-12-14 16:30:00', 'Facturación anual renovada', 'usr_nova_owner');

-- Agenda y Citas (incluye citas de hoy, confirmadas, completadas y no-show para Reportes)
INSERT OR IGNORE INTO appointments (
  id, tenant_id, title, contact_id, deal_id, assigned_to_user_id, starts_at, ends_at, status, location_or_link, notes, created_by_user_id
) VALUES
  (
    'apt_lumia_1', 'ten_lumia_b2c', 'Asesoría Dermatológica Express · Gabriela',
    'con_lumia_1', 'dl_lumia_1', 'usr_lumia_owner',
    date('now') || ' 16:00:00', date('now') || ' 16:30:00', 'confirmed',
    'Videollamada WhatsApp', 'Revisar rutina nocturna y cerrar pedido hoy.', 'usr_lumia_owner'
  ),
  (
    'apt_lumia_2', 'ten_lumia_b2c', 'Seguimiento Pack Antimanchas · Mariana',
    'con_lumia_2', 'dl_lumia_2', 'usr_lumia_rep',
    date('now', '+1 day') || ' 11:00:00', date('now', '+1 day') || ' 11:30:00', 'scheduled',
    'Llamada telefónica', 'Confirmar dirección de Olva en Arequipa.', 'usr_lumia_rep'
  ),
  (
    'apt_aura_1', 'ten_aura_clinic', 'Evaluación Diseño de Sonrisa · Claudia',
    'con_aura_1', 'dl_aura_1', 'usr_aura_owner',
    date('now') || ' 15:00:00', date('now') || ' 16:00:00', 'confirmed',
    'Sede Miraflores · Consultorio 2', 'Traer radiografía panorámica previa.', 'usr_aura_owner'
  ),
  (
    'apt_aura_2', 'ten_aura_clinic', 'Control Ortodoncia Invisible · Rodrigo',
    'con_aura_2', 'dl_aura_2', 'usr_aura_owner',
    date('now', '-1 day') || ' 10:00:00', date('now', '-1 day') || ' 10:45:00', 'no_show',
    'Sede Miraflores · Consultorio 1', 'Paciente no asistió; reprogramar por WhatsApp.', 'usr_aura_owner'
  ),
  (
    'apt_nova_1', 'ten_nova_cloud', 'Revisión Legal y Firma SLA · Grupo Pacífico',
    'con_nova_1', 'dl_nova_1', 'usr_nova_owner',
    date('now') || ' 17:00:00', date('now') || ' 17:45:00', 'confirmed',
    'https://meet.google.com/novacloud-pacifico', 'Participan CTO y Compras para cierre final.', 'usr_nova_owner'
  );


-- ----------------------------------------------------------------------------
-- 12. FASE 4: ENTON SUITE — ADD-ONS MODULARES, PLANTILLAS EDITABLES Y ENTONGROWTH
-- ----------------------------------------------------------------------------

-- Habilitar el módulo Growth en Lumia Skincare y NovaCloud para demo inmediata
UPDATE tenants
SET enabled_modules = REPLACE(enabled_modules, '"settings"', '"growth","settings"')
WHERE id IN ('ten_lumia_b2c', 'ten_nova_cloud') AND instr(enabled_modules, '"growth"') = 0;

UPDATE users
SET allowed_modules = REPLACE(allowed_modules, '"tasks"', '"tasks","growth"')
WHERE tenant_id IN ('ten_lumia_b2c', 'ten_nova_cloud') AND instr(allowed_modules, '"growth"') = 0;

-- Add-Ons activos por empresa cliente
INSERT OR IGNORE INTO tenant_addons (tenant_id, addon_id, status, billing_mode) VALUES
  ('ten_lumia_b2c', 'addon_inbox', 'active', 'addon'),
  ('ten_lumia_b2c', 'addon_catalog', 'active', 'addon'),
  ('ten_lumia_b2c', 'addon_appointments', 'active', 'addon'),
  ('ten_lumia_b2c', 'addon_growth_profit', 'active', 'addon'),
  ('ten_lumia_b2c', 'addon_growth_capi', 'active', 'addon'),
  ('ten_lumia_b2c', 'addon_growth_commissions', 'trial', 'addon'),
  ('ten_lumia_b2c', 'addon_growth_recommendations', 'active', 'addon'),
  ('ten_aura_clinic', 'addon_inbox', 'active', 'addon'),
  ('ten_aura_clinic', 'addon_appointments', 'active', 'addon'),
  ('ten_aura_clinic', 'addon_catalog', 'active', 'addon'),
  ('ten_nova_cloud', 'addon_inbox', 'active', 'addon'),
  ('ten_nova_cloud', 'addon_companies', 'active', 'addon'),
  ('ten_nova_cloud', 'addon_catalog', 'active', 'addon'),
  ('ten_nova_cloud', 'addon_appointments', 'active', 'addon'),
  ('ten_nova_cloud', 'addon_growth_profit', 'active', 'addon'),
  ('ten_nova_cloud', 'addon_growth_capi', 'active', 'addon'),
  ('ten_nova_cloud', 'addon_growth_recommendations', 'active', 'addon'),
  ('ten_andes_logistica', 'addon_inbox', 'active', 'addon'),
  ('ten_andes_logistica', 'addon_companies', 'active', 'addon'),
  ('ten_andes_logistica', 'addon_catalog', 'active', 'addon');

-- Plantillas de Negocio Iniciales (todas 100% editables y renombrables desde Vista de Agencia)
INSERT OR IGNORE INTO agency_templates (
  id, name, description, target_tenant_id, business_model, workspace_mode, standalone_addon_id,
  enabled_modules_json, addons_json, default_stages_json, default_custom_fields_json,
  restrict_reps_to_own_records, allow_member_csv_export
) VALUES
  (
    'tpl_b2c_essential',
    'B2C Esencial (E-commerce / Retail)',
    'Base Enton Suite + Bandeja Omnicanal, Catálogo/Abonos y Reportes Diario/Operacional.',
    NULL, 'B2C', 'suite', NULL,
    '["dashboard","inbox","pipeline","contacts","reports","catalog","tasks","settings"]',
    '[{"addon_id":"addon_inbox","status":"active"},{"addon_id":"addon_catalog","status":"active"}]',
    NULL,
    '[{"entity_type":"contact","label":"Distrito / Ciudad de entrega","field_type":"text","options":[]},{"entity_type":"deal","label":"Modalidad de despacho","field_type":"select","options":["Motorizado 24h","Envío Provincia","Recojo en tienda"]}]',
    0, 0
  ),
  (
    'tpl_b2c_clinics',
    'Clínicas y Servicios (Con Agenda & Booking)',
    'Ideal para clínicas estéticas, dentales o consultorías: incluye Agenda de Citas, control No-Show, Booking público y Cotizador PDF.',
    NULL, 'B2C', 'suite', NULL,
    '["dashboard","inbox","pipeline","contacts","reports","appointments","catalog","tasks","settings"]',
    '[{"addon_id":"addon_inbox","status":"active"},{"addon_id":"addon_appointments","status":"active"},{"addon_id":"addon_catalog","status":"active"}]',
    '[{"name":"Lead Nuevo","color":"#64748b","probability_pct":15,"stage_type":"open","rotting_days":2},{"name":"Evaluación Agendada","color":"#0ea5e9","probability_pct":40,"stage_type":"open","rotting_days":3},{"name":"Presupuesto Entregado","color":"#6366f1","probability_pct":65,"stage_type":"open","rotting_days":5},{"name":"Reserva / Pago","color":"#f59e0b","probability_pct":85,"stage_type":"open","rotting_days":3},{"name":"Tratamiento Cerrado","color":"#10b981","probability_pct":100,"stage_type":"won","rotting_days":0},{"name":"Descartado","color":"#f43f5e","probability_pct":0,"stage_type":"lost","rotting_days":0}]',
    '[{"entity_type":"contact","label":"Sede preferida","field_type":"select","options":["Sede Principal","Sede Norte","Sede Sur"]},{"entity_type":"contact","label":"Notas médicas / Alergias","field_type":"text","options":[]}]',
    0, 0
  ),
  (
    'tpl_standalone_inbox',
    'Solo Enton Inbox (Modo Standalone)',
    'Producto vendido aparte: el cliente entra directo a su Bandeja WhatsApp/IG/Email y Contactos sin ver el resto de Enton Suite.',
    NULL, 'B2C', 'standalone', 'addon_inbox',
    '["inbox","contacts","settings"]',
    '[{"addon_id":"addon_inbox","status":"active"}]',
    NULL,
    NULL,
    1, 0
  ),
  (
    'tpl_full_growth_suite',
    'Enton Suite Full + EntonGrowth (ROAS, CAPI y LTA)',
    'Paquete completo para empresas con pauta digital activa: CRM Híbrido + todos los Add-Ons + módulos federados de EntonGrowth.',
    NULL, 'HYBRID', 'suite', NULL,
    '["dashboard","inbox","pipeline","contacts","companies","reports","appointments","catalog","tasks","growth","settings"]',
    '[{"addon_id":"addon_inbox","status":"active"},{"addon_id":"addon_companies","status":"active"},{"addon_id":"addon_appointments","status":"active"},{"addon_id":"addon_catalog","status":"active"},{"addon_id":"addon_growth_profit","status":"active"},{"addon_id":"addon_growth_capi","status":"active"},{"addon_id":"addon_growth_commissions","status":"active"},{"addon_id":"addon_growth_recommendations","status":"active"}]',
    NULL,
    NULL,
    0, 0
  );


-- ----------------------------------------------------------------------------
-- 13. CONSOLIDACIÓN ENTON SUITE: BANDEJA ESTÁNDAR, ADD-ON RENTABILIDAD,
--     ENTONGROWTH NATIVO EN D1 Y PETICIONES DE EXTENSIONES
-- ----------------------------------------------------------------------------

-- Asegurar Bandeja ("inbox") en TODOS los tenants como Base Estándar
UPDATE tenants
SET enabled_modules = REPLACE(enabled_modules, '"dashboard"', '"dashboard","inbox"')
WHERE instr(enabled_modules, '"inbox"') = 0;

UPDATE tenant_addons
SET billing_mode = 'included', status = 'active'
WHERE addon_id = 'addon_inbox';

-- Clínica Aura recibe SOLO el Add-On independiente de Rentabilidad (SIN extensión EntonGrowth!)
UPDATE tenants
SET enabled_modules = REPLACE(enabled_modules, '"settings"', '"profitability","settings"')
WHERE id = 'ten_aura_clinic' AND instr(enabled_modules, '"profitability"') = 0;

INSERT OR IGNORE INTO tenant_addons (tenant_id, addon_id, status, billing_mode) VALUES
  ('ten_aura_clinic', 'addon_profitability', 'active', 'addon'),
  ('ten_lumia_b2c', 'addon_profitability', 'active', 'included');

-- Extensión oficial EntonGrowth activa en Lumia Skincare y NovaCloud
INSERT OR IGNORE INTO tenant_extensions (tenant_id, extension_id, status, notes) VALUES
  ('ten_lumia_b2c', 'ext_entongrowth', 'active', 'Extensión completa EntonGrowth habilitada por Agencia'),
  ('ten_nova_cloud', 'ext_entongrowth', 'active', 'Extensión completa EntonGrowth habilitada por Agencia');

-- Metas mensuales nativas de EntonGrowth
INSERT OR IGNORE INTO growth_goals (
  id, tenant_id, period_label, channel, revenue_target, net_profit_target, roas_target, max_cpa_target, min_emq_target
) VALUES
  ('ggr_lumia_2026_12', 'ten_lumia_b2c', '2026-12', 'ALL', 185000, 44000, 3.20, 32.0, 7.5),
  ('ggr_nova_2026_12', 'ten_nova_cloud', '2026-12', 'ALL', 95000, 38000, 3.50, 90.0, 7.5);

-- Reglas versionadas de comisiones
INSERT OR IGNORE INTO growth_commission_rules (
  id, tenant_id, name, scope_type, scope_value, rate_pct, fixed_fee, effective_from, notes
) VALUES
  ('gcr_lumia_1', 'ten_lumia_b2c', 'Pasarela Stripe Tarjeta Internacional', 'PAYMENT_GATEWAY', 'STRIPE', 3.40, 0.30, '2026-01-01', 'Tarifa base vigente para cobros web'),
  ('gcr_lumia_2', 'ten_lumia_b2c', 'Comisión Culqi / Niubiz Local', 'PAYMENT_GATEWAY', 'CULQI', 2.95, 0.25, '2026-01-01', 'Tarjetas locales Perú'),
  ('gcr_lumia_3', 'ten_lumia_b2c', 'Comisión Vendedor WhatsApp', 'CHANNEL', 'WHATSAPP', 4.00, 0.00, '2026-06-01', 'Bono variable por cierre asistido'),
  ('gcr_aura_1', 'ten_aura_clinic', 'Pasarela POS / Link de Pago Clínica', 'PAYMENT_GATEWAY', 'POS_LINK', 3.10, 0.20, '2026-01-01', 'Comisión bancaria promedio');

-- Rentabilidad real por producto/canal (compartida entre Add-On Rentabilidad y EntonGrowth)
INSERT OR IGNORE INTO growth_product_economics (
  id, tenant_id, sku, product_name, channel, units_sold, avg_sale_price, unit_cost, shipping_cost, commission_cost, ad_spend, refund_rate_pct, period_label
) VALUES
  ('gpe_lumia_1', 'ten_lumia_b2c', 'KIT-GLOW-DUO', 'Kit Rutina Glow Completo', 'META', 432, 112.00, 24.00, 7.20, 4.78, 12398.40, 1.8, '2026-12'),
  ('gpe_lumia_2', 'ten_lumia_b2c', 'KIT-GLOW-DUO', 'Kit Rutina Glow Completo', 'GOOGLE', 342, 112.00, 24.00, 7.20, 4.78, 8898.84, 1.4, '2026-12'),
  ('gpe_lumia_3', 'ten_lumia_b2c', 'SERUM-VITC-30', 'Serum Vitamina C 20% Pro', 'META', 466, 58.00, 17.30, 0.00, 2.62, 11901.64, 2.1, '2026-12'),
  ('gpe_lumia_4', 'ten_lumia_b2c', 'COLAGENO-PRO', 'Colágeno Hidrolizado 300g', 'TIKTOK', 430, 68.00, 22.20, 0.00, 5.78, 10500.60, 1.9, '2026-12'),
  ('gpe_lumia_5', 'ten_lumia_b2c', 'CREMA-BARRERA', 'Crema Reparadora Ceramidas', 'META', 160, 46.00, 15.70, 0.00, 2.14, 5449.60, 4.2, '2026-12'),
  -- Clínica Aura (solo Add-On Rentabilidad, SIN EntonGrowth)
  ('gpe_aura_1', 'ten_aura_clinic', 'EVAL-FACIAL', 'Evaluación Facial + Limpieza Profunda', 'META', 84, 95.00, 18.00, 0.00, 3.15, 1680.00, 0.5, '2026-12'),
  ('gpe_aura_2', 'ten_aura_clinic', 'PAQ-LASER-6', 'Paquete Láser 6 Sesiones', 'WHATSAPP', 28, 420.00, 95.00, 0.00, 13.02, 1960.00, 0.0, '2026-12'),
  ('gpe_aura_3', 'ten_aura_clinic', 'BOTOX-TERCIO', 'Toxina Botulínica 3 Zonas', 'GOOGLE', 35, 310.00, 125.00, 0.00, 9.61, 2100.00, 1.0, '2026-12');

-- Eventos CAPI & Calidad EMQ
INSERT OR IGNORE INTO growth_capi_events (
  id, tenant_id, event_id, event_name, channel, source, deduplicated, emq_score, value, event_time
) VALUES
  ('gce_lumia_1', 'ten_lumia_b2c', 'evt_lumia_001', 'Purchase', 'META', 'PIXEL_AND_CAPI', 1, 8.6, 112.00, datetime('now', '-2 hours')),
  ('gce_lumia_2', 'ten_lumia_b2c', 'evt_lumia_002', 'Purchase', 'GOOGLE', 'PIXEL_AND_CAPI', 1, 8.4, 224.00, datetime('now', '-4 hours')),
  ('gce_lumia_3', 'ten_lumia_b2c', 'evt_lumia_003', 'InitiateCheckout', 'TIKTOK', 'PIXEL_ONLY', 0, 6.1, 68.00, datetime('now', '-5 hours')),
  ('gce_lumia_4', 'ten_lumia_b2c', 'evt_lumia_004', 'Purchase', 'META', 'PIXEL_AND_CAPI', 1, 8.9, 170.00, datetime('now', '-8 hours')),
  ('gce_lumia_5', 'ten_lumia_b2c', 'evt_lumia_005', 'Purchase', 'TIKTOK', 'CAPI_ONLY', 1, 6.3, 68.00, datetime('now', '-12 hours'));

-- Anuncios y Videos (Creativos)
INSERT OR IGNORE INTO growth_ad_creatives (
  id, tenant_id, ad_name, campaign_name, channel, creative_format, angle, tag, spend, impressions, clicks, hook_rate_pct, purchases, attributed_revenue, notes
) VALUES
  ('gad_lumia_1', 'ten_lumia_b2c', 'UGC_Dermatóloga_3Errores_V2', 'BOF · Kit Glow Escala', 'META', 'Video UGC 9:16', 'Autoridad dermatológica + antes/después', 'scale', 8420, 412000, 11950, 38.4, 312, 34944, 'Ganador sostenido; listo para subir +20% presupuesto.'),
  ('gad_lumia_2', 'ten_lumia_b2c', 'BeforeAfter_Manchas_14Dias', 'TOF · Serum Vitamina C', 'META', 'Carrusel Comparativo', 'Resultados rápidos 14 días', 'fatigue', 6120, 492000, 7620, 21.2, 153, 8874, 'Frecuencia alta (4.8); grabar 2 hooks nuevos esta semana.'),
  ('gad_lumia_3', 'ten_lumia_b2c', 'TikTok_RutinaNoche_Colageno', 'TOF · Colágeno Viral', 'TIKTOK', 'Video Corto 18s', 'Rutina nocturna real en casa', 'winner', 5400, 385000, 9820, 34.1, 215, 14620, 'Alto hook rate; mejorar velocidad de landing móvil.'),
  ('gad_lumia_4', 'ten_lumia_b2c', 'Search_Brand_KitGlow', 'Google Search · Alta Intención', 'GOOGLE', 'Anuncio Búsqueda', 'Compra directa con envío 24h', 'winner', 4950, 128000, 8940, 0, 240, 26880, 'CPA estable bajo $21.');

-- Cohortes LTA (30 / 60 / 90 / 180 días)
INSERT OR IGNORE INTO growth_cohorts_lta (
  id, tenant_id, cohort_month, channel, customers_acquired, avg_cpa, lta_30d, lta_60d, lta_90d, lta_180d, repeat_rate_90d_pct
) VALUES
  ('gch_lumia_1', 'ten_lumia_b2c', '2026-06', 'META', 380, 27.40, 118, 149, 184, 242, 41.2),
  ('gch_lumia_2', 'ten_lumia_b2c', '2026-07', 'GOOGLE', 265, 20.10, 72, 114, 152, 211, 46.5),
  ('gch_lumia_3', 'ten_lumia_b2c', '2026-08', 'META', 310, 31.20, 61, 74, 86, 110, 24.8),
  ('gch_lumia_4', 'ten_lumia_b2c', '2026-09', 'TIKTOK', 290, 28.90, 69, 79, 88, 96, 16.8),
  ('gch_lumia_5', 'ten_lumia_b2c', '2026-10', 'GOOGLE', 325, 25.60, 115, 144, 171, 0, 44.1);

-- Motor de Recomendaciones Priorizadas (P1 → P4)
INSERT OR IGNORE INTO growth_recommendations (
  id, tenant_id, rule_code, priority_tier, tier_label, severity, title, summary, recommended_action, channel, entity_ref, status, current_sample, min_sample, cooldown_hours, is_blocked
) VALUES
  (
    'grec_lumia_1', 'ten_lumia_b2c', 'CAPI_EMQ_LOW', 1, 'Revisar Datos', 'critical',
    'Medición incompleta en TikTok (Calidad 6.1 / 10)',
    'El 25.9% de las visitas y compras desde TikTok se están registrando sin deduplicación completa. Mientras no se corrija, no conviene subir presupuesto en este canal.',
    'Verificar el token de Events API de TikTok y enviar email/teléfono hasheados en cada venta ganada.',
    'TIKTOK', 'Conexión TikTok', 'pending', 2290, 500, 24, 0
  ),
  (
    'grec_lumia_2', 'ten_lumia_b2c', 'COMMISSION_DRIFT', 1, 'Revisar Datos', 'critical',
    'Stripe está cobrando 0.65% más de comisión que lo configurado',
    'En los últimos 142 pedidos con tarjeta internacional se cobró un 4.05% real frente al 3.40% registrado en Configuración.',
    'Registrar la nueva tarifa desde mañana en Comisiones y Reglas (tus ventas pasadas quedan intactas).',
    'ALL', 'Tarifa Stripe', 'pending', 142, 100, 72, 0
  ),
  (
    'grec_lumia_3', 'ten_lumia_b2c', 'MOBILE_BOUNCE_HIGH', 2, 'Página y Pago', 'high',
    '66.4% de las personas en celular salen rápido de /lp/colageno-rutina',
    'El video principal tarda 4.3 segundos en cargar en 4G y hace que los interesados cierren antes de ver el precio.',
    'Reducir el peso del video principal a menos de 2.5 MB para bajar el tiempo de carga por debajo de 2.5s.',
    'TIKTOK', '/lp/colageno-rutina', 'pending', 11440, 1000, 48, 0
  ),
  (
    'grec_lumia_4', 'ten_lumia_b2c', 'CREATIVE_FATIGUE', 3, 'Ganancia y Anuncios', 'medium',
    'Anuncio desgastado: BeforeAfter_Manchas_14Dias perdió clics',
    'El CTR bajó 24% frente a la semana pasada (2.04% a 1.55%) y el costo por venta subió a $40.00 frente al máximo permitido de $38.08.',
    'Grabar 2 versiones nuevas cambiando los primeros 3 segundos del video y pausar la variación fatigada.',
    'META', 'BeforeAfter_Manchas_14Dias', 'pending', 492000, 20000, 72, 0
  ),
  (
    'grec_lumia_5', 'ten_lumia_b2c', 'SCALE_OPPORTUNITY', 4, 'Crecimiento y Recompra', 'opportunity',
    'Oportunidad: subir +20% la inversión en Kit Rutina Glow (Meta)',
    'Deja $47.32 de ganancia neta por venta (42.3%), los clientes recompran y el seguimiento está sano con 432 ventas confirmadas.',
    'Aumentar 20% el presupuesto diario de la campaña BOF · Kit Glow Escala durante las próximas 48 horas.',
    'META', 'UGC_Dermatóloga_3Errores_V2', 'pending', 432, 100, 48, 0
  );

-- Peticiones de Extensiones iniciales para el Panel de Agencia (Peticiones)
INSERT OR IGNORE INTO extension_requests (
  id, tenant_id, item_type, item_id, item_name, requested_by_user_id, requested_by_name,
  client_notes, priority, status, quoted_setup_cents, quoted_monthly_cents, currency, agency_notes
) VALUES
  (
    'req_demo_1', 'ten_aura_clinic', 'extension', 'ext_entongrowth', 'EntonGrowth',
    'usr_aura_owner', 'Andrea Morales',
    'Actualmente usamos el Add-On de Rentabilidad y nos encanta; queremos cotizar la extensión completa EntonGrowth para medir nuestros anuncios de Meta y Google Ads.',
    'high', 'pending', NULL, NULL, 'USD', ''
  ),
  (
    'req_demo_2', 'ten_lumia_b2c', 'extension', 'ext_ai_agent', 'Enton AI Agent',
    'usr_lumia_owner', 'Daniela Paredes',
    'Recibimos ~120 mensajes diarios de WhatsApp fuera de horario. Queremos evaluar costos de implementación de un Agente IA conectado a nuestro catálogo.',
    'medium', 'quoted', 85000, 14900, 'USD', 'Propuesta enviada: incluye entrenamiento con 25 SKUs + agendamiento + pase a asesor humano.'
  );
