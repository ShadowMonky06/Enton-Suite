import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const API_ROOT = resolve(__dirname, '../..');

const SQL_TEXT = Symbol('SQL_TEXT');

function createPreparedStatement(
  sqlite: DatabaseSync,
  sql: string,
  boundParams: SQLInputValue[] = []
): D1PreparedStatement {
  const stmt: D1PreparedStatement = {
    [SQL_TEXT]: sql,
    bind(...values: unknown[]) {
      const normalized = values.map((v) =>
        v === undefined ? null : (v as SQLInputValue)
      );
      return createPreparedStatement(sqlite, sql, normalized);
    },
    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      const prepared = sqlite.prepare(sql);
      const row = prepared.get(...boundParams) as Record<string, unknown> | undefined;
      if (!row) return null;
      if (colName) {
        return (row[colName] as T) ?? null;
      }
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
      const prepared = sqlite.prepare(sql);
      const rows = prepared.all(...boundParams) as Record<string, unknown>[];
      return {
        results: rows.map((r) => ({ ...r })) as T[],
        success: true,
        meta: {
          duration: 0,
          size_after: 0,
          rows_read: rows.length,
          rows_written: 0,
          last_row_id: 0,
          changed_db: false,
          changes: 0,
        },
      };
    },
    async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
      const prepared = sqlite.prepare(sql);
      const info = prepared.run(...boundParams);
      return {
        results: [] as T[],
        success: true,
        meta: {
          duration: 0,
          size_after: 0,
          rows_read: 0,
          rows_written: Number(info.changes ?? 0),
          last_row_id: Number(info.lastInsertRowid ?? 0),
          changed_db: Number(info.changes ?? 0) > 0,
          changes: Number(info.changes ?? 0),
        },
      };
    },
    async raw(): Promise<unknown[]> {
      const prepared = sqlite.prepare(sql);
      const rows = prepared.all(...boundParams) as Record<string, unknown>[];
      return rows.map((r) => Object.values(r));
    },
  } as unknown as D1PreparedStatement;
  return stmt;
}

/**
 * Crea una instancia en memoria compatible con Cloudflare D1 respaldada por
 * SQLite real (node:sqlite) con todas las migraciones + triggers FTS5 + seeds.
 */
export function createTestD1(withSeed = true): {
  db: D1Database;
  close: () => void;
} {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');

  const m1 = readFileSync(
    resolve(API_ROOT, 'migrations/0001_initial_schema.sql'),
    'utf8'
  );
  const m2 = readFileSync(
    resolve(API_ROOT, 'migrations/0002_fts5_search.sql'),
    'utf8'
  );
  const m3 = readFileSync(
    resolve(API_ROOT, 'migrations/0003_b2c_and_hybrid_support.sql'),
    'utf8'
  );
  const m4 = readFileSync(
    resolve(API_ROOT, 'migrations/0004_inbox_webhooks_phase2.sql'),
    'utf8'
  );
  const m5 = readFileSync(
    resolve(API_ROOT, 'migrations/0005_phase3_essential_modules.sql'),
    'utf8'
  );
  const m6 = readFileSync(
    resolve(API_ROOT, 'migrations/0006_addons_and_growth_bridge.sql'),
    'utf8'
  );
  const m7 = readFileSync(
    resolve(API_ROOT, 'migrations/0007_unified_extensions_and_growth.sql'),
    'utf8'
  );
  const m8 = readFileSync(
    resolve(API_ROOT, 'migrations/0008_media_storage_r2.sql'),
    'utf8'
  );
  const m9 = readFileSync(
    resolve(API_ROOT, 'migrations/0009_inbox_sync_and_indexes.sql'),
    'utf8'
  );
  const m10 = readFileSync(
    resolve(API_ROOT, 'migrations/0010_meta_capi_and_ads.sql'),
    'utf8'
  );
  const m11 = readFileSync(
    resolve(API_ROOT, 'migrations/0011_ctwa_business_messaging_capi.sql'),
    'utf8'
  );
  const m12 = readFileSync(
    resolve(API_ROOT, 'migrations/0012_profitability_variants_offers_igv.sql'),
    'utf8'
  );
  const m13 = readFileSync(
    resolve(API_ROOT, 'migrations/0013_fulfillment_and_capi_trigger.sql'),
    'utf8'
  );
  const m14 = readFileSync(
    resolve(API_ROOT, 'migrations/0014_fixed_expenses_and_breakeven.sql'),
    'utf8'
  );
  const m15 = readFileSync(
    resolve(API_ROOT, 'migrations/0015_stock_kardex.sql'),
    'utf8'
  );
  const m16 = readFileSync(
    resolve(API_ROOT, 'migrations/0016_workflows_and_order_tracking.sql'),
    'utf8'
  );
  const m17 = readFileSync(
    resolve(API_ROOT, 'migrations/0017_workflow_multi_step_canvas.sql'),
    'utf8'
  );
  const m18 = readFileSync(
    resolve(API_ROOT, 'migrations/0018_sales_commissions.sql'),
    'utf8'
  );
  const m19 = readFileSync(
    resolve(API_ROOT, 'migrations/0019_ads_fx_and_period_sync.sql'),
    'utf8'
  );
  const m20 = readFileSync(
    resolve(API_ROOT, 'migrations/0020_contact_whatsapp_identity.sql'),
    'utf8'
  );
  const m21 = readFileSync(
    resolve(API_ROOT, 'migrations/0021_scale_indexes_and_retention.sql'),
    'utf8'
  );
  const m22 = readFileSync(
    resolve(
      API_ROOT,
      'migrations/0022_shipping_labels_and_repurchase_broadcasts.sql'
    ),
    'utf8'
  );
  const m23 = readFileSync(
    resolve(API_ROOT, 'migrations/0023_free_tier_ai_guardrails.sql'),
    'utf8'
  );
  const m24 = readFileSync(
    resolve(
      API_ROOT,
      'migrations/0024_saas_subscriptions_quotas_and_recovery.sql'
    ),
    'utf8'
  );
  const m25 = readFileSync(
    resolve(
      API_ROOT,
      'migrations/0025_order_confirmations_and_sla_business_hours.sql'
    ),
    'utf8'
  );
  const m26 = readFileSync(
    resolve(
      API_ROOT,
      'migrations/0026_notifications_push_and_instagram.sql'
    ),
    'utf8'
  );
  const m27 = readFileSync(
    resolve(
      API_ROOT,
      'migrations/0027_ai_preseller_and_commercial_audit.sql'
    ),
    'utf8'
  );
  const m28 = readFileSync(
    resolve(API_ROOT, 'migrations/0028_user_account_status.sql'),
    'utf8'
  );
  const m29 = readFileSync(
    resolve(API_ROOT, 'migrations/0029_auth_rate_limits.sql'),
    'utf8'
  );
  const m30 = readFileSync(
    resolve(API_ROOT, 'migrations/0030_whatsapp_template_variable_maps.sql'),
    'utf8'
  );
  const m31 = readFileSync(
    resolve(API_ROOT, 'migrations/0031_saas_plan_catalog.sql'),
    'utf8'
  );
  const m32 = readFileSync(
    resolve(API_ROOT, 'migrations/0032_tenant_plan_slug.sql'),
    'utf8'
  );
  sqlite.exec(m1);
  sqlite.exec(m2);
  sqlite.exec(m3);
  sqlite.exec(m4);
  sqlite.exec(m5);
  sqlite.exec(m6);
  sqlite.exec(m7);
  sqlite.exec(m8);
  sqlite.exec(m9);
  sqlite.exec(m10);
  sqlite.exec(m11);
  sqlite.exec(m12);
  sqlite.exec(m13);
  sqlite.exec(m14);
  sqlite.exec(m15);
  sqlite.exec(m16);
  sqlite.exec(m17);
  sqlite.exec(m18);
  sqlite.exec(m19);
  sqlite.exec(m20);
  sqlite.exec(m21);
  sqlite.exec(m22);
  sqlite.exec(m23);
  sqlite.exec(m24);
  sqlite.exec(m25);
  sqlite.exec(m26);
  sqlite.exec(m27);
  sqlite.exec(m28);
  sqlite.exec(m29);
  sqlite.exec(m30);
  sqlite.exec(m31);
  sqlite.exec(m32);

  if (withSeed) {
    const seed = readFileSync(resolve(API_ROOT, 'seeds/seed_demo.sql'), 'utf8');
    sqlite.exec(seed);
  }

  const db = {
    prepare(sql: string) {
      return createPreparedStatement(sqlite, sql);
    },
    async batch<T = unknown>(
      statements: D1PreparedStatement[]
    ): Promise<D1Result<T>[]> {
      sqlite.exec('BEGIN');
      try {
        const results: D1Result<T>[] = [];
        for (const st of statements) {
          const rawSql = String(
            (st as unknown as Record<symbol, unknown>)[SQL_TEXT] ?? ''
          )
            .trimStart()
            .toUpperCase();
          if (rawSql.startsWith('SELECT') || rawSql.startsWith('WITH')) {
            results.push(await st.all<T>());
          } else {
            results.push(await st.run<T>());
          }
        }
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
    async dump() {
      return new ArrayBuffer(0);
    },
    withSession() {
      throw new Error('Not implemented in memory test adapter');
    },
  } as unknown as D1Database;

  return {
    db,
    close: () => sqlite.close(),
  };
}

export const TEST_JWT_SECRET =
  'test-secret-key-with-more-than-32-chars-for-hmac-256';
