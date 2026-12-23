import { createId, generateSecretToken } from './ids';

export type BusinessModel = 'B2C' | 'B2B' | 'HYBRID';

export const DEFAULT_LOST_REASONS: string[] = [
  'Precio / Presupuesto',
  'No respondió / Sin contacto',
  'Eligió competencia',
  'No califica / Curioso',
  'Sin stock o cobertura',
  'Otro',
];

export interface DefaultStageSpec {
  name: string;
  color: string;
  position: number;
  probabilityPct: number;
  stageType: 'open' | 'won' | 'lost';
  rottingDays: number;
}

export const DEFAULT_B2C_STAGES: DefaultStageSpec[] = [
  {
    name: 'Nuevo Lead',
    color: '#64748b',
    position: 0,
    probabilityPct: 10,
    stageType: 'open',
    rottingDays: 2,
  },
  {
    name: 'Contactado',
    color: '#0ea5e9',
    position: 1,
    probabilityPct: 25,
    stageType: 'open',
    rottingDays: 3,
  },
  {
    name: 'En Seguimiento',
    color: '#6366f1',
    position: 2,
    probabilityPct: 50,
    stageType: 'open',
    rottingDays: 5,
  },
  {
    name: 'Por Cerrar / Pago',
    color: '#f59e0b',
    position: 3,
    probabilityPct: 80,
    stageType: 'open',
    rottingDays: 3,
  },
  {
    name: 'Venta Ganada',
    color: '#10b981',
    position: 4,
    probabilityPct: 100,
    stageType: 'won',
    rottingDays: 0,
  },
  {
    name: 'No Concretado',
    color: '#f43f5e',
    position: 5,
    probabilityPct: 0,
    stageType: 'lost',
    rottingDays: 0,
  },
];

export const DEFAULT_B2B_STAGES: DefaultStageSpec[] = [
  {
    name: 'Prospección',
    color: '#64748b',
    position: 0,
    probabilityPct: 10,
    stageType: 'open',
    rottingDays: 3,
  },
  {
    name: 'Descubrimiento',
    color: '#0ea5e9',
    position: 1,
    probabilityPct: 25,
    stageType: 'open',
    rottingDays: 5,
  },
  {
    name: 'Propuesta Enviada',
    color: '#6366f1',
    position: 2,
    probabilityPct: 50,
    stageType: 'open',
    rottingDays: 7,
  },
  {
    name: 'Negociación',
    color: '#f59e0b',
    position: 3,
    probabilityPct: 75,
    stageType: 'open',
    rottingDays: 5,
  },
  {
    name: 'Cerrado Ganado',
    color: '#10b981',
    position: 4,
    probabilityPct: 100,
    stageType: 'won',
    rottingDays: 0,
  },
  {
    name: 'Cerrado Perdido',
    color: '#f43f5e',
    position: 5,
    probabilityPct: 0,
    stageType: 'lost',
    rottingDays: 0,
  },
];

export function defaultModulesForBusinessModel(
  model: BusinessModel
): string[] {
  if (model === 'B2C') {
    return [
      'dashboard',
      'inbox',
      'contacts',
      'pipeline',
      'tasks',
      'reports',
      'catalog',
      'appointments',
      'settings',
    ];
  }
  return [
    'dashboard',
    'inbox',
    'contacts',
    'companies',
    'pipeline',
    'tasks',
    'reports',
    'catalog',
    'appointments',
    'settings',
  ];
}

export function buildTenantPhase2DefaultsStatements(
  db: D1Database,
  tenantId: string
): D1PreparedStatement[] {
  const leadSecret = generateSecretToken('whsec');
  const waSecret = generateSecretToken('wa');
  const waVerify = generateSecretToken('verify');
  const emailSecret = generateSecretToken('mail');
  const emailVerify = generateSecretToken('verify');

  return [
    db
      .prepare(
        `INSERT OR IGNORE INTO tenant_settings
           (tenant_id, lead_webhook_secret, round_robin_enabled, restrict_reps_to_own_records, allow_member_csv_export, lost_reasons_json)
         VALUES (?, ?, 1, 0, 0, ?)`
      )
      .bind(tenantId, leadSecret, JSON.stringify(DEFAULT_LOST_REASONS)),
    db
      .prepare(
        `INSERT OR IGNORE INTO tenant_channels (id, tenant_id, channel, provider, status, display_name, webhook_secret, verify_token)
         VALUES (?, ?, 'WHATSAPP', 'SANDBOX', 'sandbox', 'WhatsApp Principal (Sandbox)', ?, ?)`
      )
      .bind(createId('chn'), tenantId, waSecret, waVerify),
    db
      .prepare(
        `INSERT OR IGNORE INTO tenant_channels (id, tenant_id, channel, provider, status, display_name, webhook_secret, verify_token)
         VALUES (?, ?, 'EMAIL', 'SANDBOX', 'sandbox', 'Correo Comercial (Sandbox)', ?, ?)`
      )
      .bind(createId('chn'), tenantId, emailSecret, emailVerify),
    db
      .prepare(
        `INSERT OR IGNORE INTO quick_replies (id, tenant_id, shortcut, title, body, channel)
         VALUES (?, ?, 'saludo', 'Saludo inicial', '¡Hola {{nombre}}! Gracias por escribirnos. ¿En qué podemos ayudarte hoy?', 'ALL')`
      )
      .bind(createId('qr'), tenantId),
    db
      .prepare(
        `INSERT OR IGNORE INTO quick_replies (id, tenant_id, shortcut, title, body, channel)
         VALUES (?, ?, 'seguimiento', 'Seguimiento amable', 'Hola {{nombre}}, te escribo para saber si pudiste revisar la información que te enviamos. Quedo atento a cualquier duda.', 'ALL')`
      )
      .bind(createId('qr'), tenantId),
  ];
}

export function buildDefaultPipelineStatements(
  db: D1Database,
  tenantId: string,
  options?: {
    pipelineName?: string;
    businessModel?: BusinessModel;
  }
): { pipelineId: string; statements: D1PreparedStatement[] } {
  const model = options?.businessModel ?? 'B2C';
  const pipelineName =
    options?.pipelineName ??
    (model === 'B2B' ? 'Pipeline Comercial B2B' : 'Embudo de Ventas');
  const stages = model === 'B2B' ? DEFAULT_B2B_STAGES : DEFAULT_B2C_STAGES;

  const pipelineId = createId('pip');
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO pipelines (id, tenant_id, name, is_default)
         VALUES (?, ?, ?, 1)`
      )
      .bind(pipelineId, tenantId, pipelineName),
  ];

  for (const stg of stages) {
    statements.push(
      db
        .prepare(
          `INSERT INTO pipeline_stages (id, tenant_id, pipeline_id, name, color, position, probability_pct, stage_type, rotting_days)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          createId('stg'),
          tenantId,
          pipelineId,
          stg.name,
          stg.color,
          stg.position,
          stg.probabilityPct,
          stg.stageType,
          stg.rottingDays
        )
    );
  }

  return { pipelineId, statements };
}
