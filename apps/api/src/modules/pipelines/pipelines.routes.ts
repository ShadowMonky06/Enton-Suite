import { Hono } from 'hono';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit';
import { buildDefaultPipelineStatements } from '../../lib/defaults';
import { createId } from '../../lib/ids';
import {
  requireAuth,
  requireOwnerOrAgency,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const createPipelineSchema = z.object({
  name: z.string().min(2, 'Nombre de pipeline requerido.'),
  is_default: z.boolean().default(false),
});

const stageInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  color: z.string().default('#6366f1'),
  probability_pct: z.number().int().min(0).max(100).default(10),
  stage_type: z.enum(['open', 'won', 'lost']).default('open'),
  rotting_days: z.number().int().min(0).max(365).default(0),
});

const replaceStagesSchema = z.object({
  stages: z.array(stageInputSchema).min(2, 'Un pipeline necesita al menos 2 etapas.'),
});

export const pipelinesRoutes = new Hono<AppEnv>();

pipelinesRoutes.use('*', requireAuth, requireTenantContext);

pipelinesRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId');

  const [pipelinesRes, stagesRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, tenant_id, name, is_default, created_at, updated_at
       FROM pipelines
       WHERE tenant_id = ?
       ORDER BY is_default DESC, created_at ASC`
    )
      .bind(tenantId)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT ps.*,
              (SELECT COUNT(*) FROM deals d WHERE d.stage_id = ps.id AND d.tenant_id = ps.tenant_id AND d.deleted_at IS NULL) AS deals_count,
              (SELECT COALESCE(SUM(d.amount_cents), 0) FROM deals d WHERE d.stage_id = ps.id AND d.tenant_id = ps.tenant_id AND d.deleted_at IS NULL) AS total_amount_cents
       FROM pipeline_stages ps
       WHERE ps.tenant_id = ?
       ORDER BY ps.position ASC`
    )
      .bind(tenantId)
      .all<Record<string, unknown>>(),
  ]);

  const stagesByPipeline = new Map<string, Record<string, unknown>[]>();
  for (const stg of stagesRes.results) {
    const pid = String(stg.pipeline_id);
    const arr = stagesByPipeline.get(pid) ?? [];
    arr.push(stg);
    stagesByPipeline.set(pid, arr);
  }

  const pipelines = pipelinesRes.results.map((p) => ({
    ...p,
    is_default: p.is_default === 1,
    stages: stagesByPipeline.get(String(p.id)) ?? [],
  }));

  return c.json({ pipelines });
});

pipelinesRoutes.post('/', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const body = await c.req.json().catch(() => null);
  const parsed = createPipelineSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos de pipeline inválidos.', details: parsed.error.flatten() },
      400
    );
  }

  const tenantRow = await c.env.DB.prepare(
    'SELECT business_model FROM tenants WHERE id = ?'
  )
    .bind(tenantId)
    .first<{ business_model?: 'B2C' | 'B2B' | 'HYBRID' }>();

  const { pipelineId, statements } = buildDefaultPipelineStatements(
    c.env.DB,
    tenantId,
    {
      pipelineName: parsed.data.name.trim(),
      businessModel: tenantRow?.business_model ?? 'B2C',
    }
  );

  const batchStmts: D1PreparedStatement[] = [];
  if (parsed.data.is_default) {
    batchStmts.push(
      c.env.DB.prepare(
        `UPDATE pipelines SET is_default = 0, updated_at = datetime('now') WHERE tenant_id = ?`
      ).bind(tenantId)
    );
  } else {
    // Asegurar que la sentencia insertada respete is_default = 0
    statements[0] = c.env.DB.prepare(
      `INSERT INTO pipelines (id, tenant_id, name, is_default) VALUES (?, ?, ?, 0)`
    ).bind(pipelineId, tenantId, parsed.data.name.trim());
  }

  await c.env.DB.batch([...batchStmts, ...statements]);

  await recordAuditLog(c.env.DB, {
    tenantId,
    actorUserId: c.get('user').userId,
    category: 'PIPELINE',
    event: 'PIPELINE_CREATED',
    message: `Pipeline "${parsed.data.name.trim()}" creado.`,
  });

  return c.json({ id: pipelineId }, 201);
});

/**
 * Actualiza, reordena, crea o elimina etapas de un pipeline.
 * Protege contra borrado accidental de etapas que todavía tienen negocios activos.
 */
pipelinesRoutes.patch('/:id/stages', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const pipelineId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = replaceStagesSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error:
          parsed.error.issues[0]?.message || 'Configuración de etapas inválida.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const pipeline = await c.env.DB.prepare(
    'SELECT id, name FROM pipelines WHERE id = ? AND tenant_id = ?'
  )
    .bind(pipelineId, tenantId)
    .first<{ id: string; name: string }>();

  if (!pipeline) {
    return c.json({ error: 'Pipeline no encontrado.' }, 404);
  }

  const { results: currentStages } = await c.env.DB.prepare(
    `SELECT ps.id,
            (SELECT COUNT(*) FROM deals d WHERE d.stage_id = ps.id AND d.tenant_id = ps.tenant_id AND d.deleted_at IS NULL) AS active_deals
     FROM pipeline_stages ps
     WHERE ps.tenant_id = ? AND ps.pipeline_id = ?`
  )
    .bind(tenantId, pipelineId)
    .all<{ id: string; active_deals: number }>();

  const existingIds = new Set(currentStages.map((s) => s.id));
  const incomingIds = new Set(
    parsed.data.stages.map((s) => s.id).filter((id): id is string => Boolean(id))
  );

  for (const stg of currentStages) {
    if (!incomingIds.has(stg.id) && Number(stg.active_deals) > 0) {
      return c.json(
        {
          error:
            'No puedes eliminar una etapa que aún tiene negocios activos. Muévelos primero a otra etapa.',
        },
        409
      );
    }
  }

  const statements: D1PreparedStatement[] = [];

  // Eliminar etapas removidas (sin negocios activos)
  for (const stg of currentStages) {
    if (!incomingIds.has(stg.id)) {
      statements.push(
        c.env.DB.prepare(
          'DELETE FROM pipeline_stages WHERE id = ? AND tenant_id = ?'
        ).bind(stg.id, tenantId)
      );
    }
  }

  // Upsert / reordenar etapas
  parsed.data.stages.forEach((stg, idx) => {
    const rottingDays = stg.stage_type === 'open' ? stg.rotting_days : 0;
    if (stg.id && existingIds.has(stg.id)) {
      statements.push(
        c.env.DB.prepare(
          `UPDATE pipeline_stages
           SET name = ?, color = ?, position = ?, probability_pct = ?, stage_type = ?, rotting_days = ?
           WHERE id = ? AND tenant_id = ? AND pipeline_id = ?`
        ).bind(
          stg.name.trim(),
          stg.color,
          idx,
          stg.probability_pct,
          stg.stage_type,
          rottingDays,
          stg.id,
          tenantId,
          pipelineId
        )
      );
    } else {
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO pipeline_stages (id, tenant_id, pipeline_id, name, color, position, probability_pct, stage_type, rotting_days)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          createId('stg'),
          tenantId,
          pipelineId,
          stg.name.trim(),
          stg.color,
          idx,
          stg.probability_pct,
          stg.stage_type,
          rottingDays
        )
      );
    }
  });

  await c.env.DB.batch(statements);

  await recordAuditLog(c.env.DB, {
    tenantId,
    actorUserId: c.get('user').userId,
    category: 'PIPELINE',
    event: 'PIPELINE_STAGES_UPDATED',
    message: `Etapas del pipeline "${pipeline.name}" actualizadas (${parsed.data.stages.length} etapas).`,
  });

  const { results: updatedStages } = await c.env.DB.prepare(
    `SELECT * FROM pipeline_stages WHERE tenant_id = ? AND pipeline_id = ? ORDER BY position ASC`
  )
    .bind(tenantId, pipelineId)
    .all();

  return c.json({ ok: true, stages: updatedStages });
});
