#!/usr/bin/env node
/**
 * Genera el archivo local ignorado por Git `seeds/.prod_bootstrap.local.sql`
 * con el usuario AGENCY_ADMIN real y las 4 plantillas base limpias de Enton Suite
 * (sin cuentas demo ni contraseñas públicas).
 *
 * Uso interactivo:
 *   npm run db:bootstrap:generate
 */

import { webcrypto } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT_PATH = resolve(__dirname, '../seeds/.prod_bootstrap.local.sql');

const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@tu-dominio.com';
const ADMIN_NAME = process.env.ADMIN_NAME || 'Administrador de Agencia';
const ITERATIONS = 100_000;

function toHex(bytes) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hashPassword(plainPassword) {
  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  const baseKey = await webcrypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(plainPassword),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await webcrypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
    baseKey,
    256
  );
  return `pbkdf2_sha256$${ITERATIONS}$${toHex(salt)}$${toHex(new Uint8Array(bits))}`;
}

function sqlStr(val) {
  return `'${String(val).replace(/'/g, "''")}'`;
}

async function main() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    console.log('\n=== Bootstrap Seguro de Producción — Enton Suite ===');
    console.log(`Cuenta Super Admin (Agencia): ${ADMIN_EMAIL}\n`);

    const pwd = (
      await rl.question(
        'Ingresa la contraseña fuerte para tu cuenta de Agencia (mín. 10 caracteres): '
      )
    ).trim();

    if (pwd.length < 10) {
      console.error(
        '\nError: La contraseña debe tener al menos 10 caracteres. Intenta nuevamente.'
      );
      process.exit(1);
    }

    const confirm = (await rl.question('Confirma la contraseña: ')).trim();
    if (pwd !== confirm) {
      console.error('\nError: Las contraseñas no coinciden.');
      process.exit(1);
    }

    const hash = await hashPassword(pwd);

    const allModulesJson = JSON.stringify([
      'dashboard',
      'inbox',
      'pipeline',
      'contacts',
      'companies',
      'reports',
      'catalog',
      'appointments',
      'profitability',
      'growth',
      'tasks',
      'settings',
    ]);

    const sql = `-- ============================================================================
-- Enton Suite — Bootstrap Limpio de Producción (Generado localmente · NO subir a Git)
-- Cuenta Super Admin: ${ADMIN_EMAIL}
-- ============================================================================

PRAGMA foreign_keys = ON;

INSERT INTO users (
  id, email, password_hash, name, role, role_label, tenant_id, active, allowed_modules
) VALUES (
  'usr_agency_prod_1',
  ${sqlStr(ADMIN_EMAIL)},
  ${sqlStr(hash)},
  ${sqlStr(ADMIN_NAME)},
  'AGENCY_ADMIN',
  'Administrador de Agencia',
  NULL,
  1,
  ${sqlStr(allModulesJson)}
)
ON CONFLICT(email) DO UPDATE SET
  password_hash = excluded.password_hash,
  active = 1,
  allowed_modules = excluded.allowed_modules,
  updated_at = datetime('now');

-- Plantillas Base Editables de Enton Suite (sin empresas demo)
INSERT OR IGNORE INTO agency_templates (
  id, name, description, target_tenant_id, business_model, workspace_mode, standalone_addon_id,
  enabled_modules_json, addons_json, default_stages_json, default_custom_fields_json,
  restrict_reps_to_own_records, allow_member_csv_export
) VALUES
  (
    'tpl_b2c_essential',
    'B2C Esencial (E-commerce / Retail)',
    'Base Estándar Enton Suite (con Bandeja incluida) + Productos/Cotizaciones y Reportes.',
    NULL, 'B2C', 'suite', NULL,
    '["dashboard","inbox","pipeline","contacts","reports","catalog","tasks","settings"]',
    '[{"addon_id":"addon_catalog","status":"active"}]',
    NULL,
    '[{"entity_type":"contact","label":"Distrito / Ciudad de entrega","field_type":"text","options":[]},{"entity_type":"deal","label":"Modalidad de despacho","field_type":"select","options":["Motorizado 24h","Envío Provincia","Recojo en tienda"]}]',
    0, 0
  ),
  (
    'tpl_b2c_clinics',
    'Clínicas y Servicios (Con Agenda & Booking)',
    'Ideal para clínicas y servicios: Base Estándar + Agenda de Citas, Booking público, Cotizador PDF y Rentabilidad.',
    NULL, 'B2C', 'suite', NULL,
    '["dashboard","inbox","pipeline","contacts","reports","appointments","catalog","profitability","tasks","settings"]',
    '[{"addon_id":"addon_appointments","status":"active"},{"addon_id":"addon_catalog","status":"active"},{"addon_id":"addon_profitability","status":"active"}]',
    '[{"name":"Lead Nuevo","color":"#64748b","probability_pct":15,"stage_type":"open","rotting_days":2},{"name":"Evaluación Agendada","color":"#0ea5e9","probability_pct":40,"stage_type":"open","rotting_days":3},{"name":"Presupuesto Entregado","color":"#6366f1","probability_pct":65,"stage_type":"open","rotting_days":5},{"name":"Reserva / Pago","color":"#f59e0b","probability_pct":85,"stage_type":"open","rotting_days":3},{"name":"Tratamiento Cerrado","color":"#10b981","probability_pct":100,"stage_type":"won","rotting_days":0},{"name":"Descartado","color":"#f43f5e","probability_pct":0,"stage_type":"lost","rotting_days":0}]',
    '[{"entity_type":"contact","label":"Sede preferida","field_type":"select","options":["Sede Principal","Sede Norte","Sede Sur"]},{"entity_type":"contact","label":"Notas / Alergias","field_type":"text","options":[]}]',
    0, 0
  ),
  (
    'tpl_b2b_hybrid',
    'Híbrido / B2B Corporativo',
    'Base Estándar + Empresas B2B, Cotizaciones PDF y control de abonos.',
    NULL, 'HYBRID', 'suite', NULL,
    '["dashboard","inbox","pipeline","contacts","companies","reports","catalog","tasks","settings"]',
    '[{"addon_id":"addon_companies","status":"active"},{"addon_id":"addon_catalog","status":"active"}]',
    NULL,
    NULL,
    0, 0
  ),
  (
    'tpl_full_entongrowth',
    'Enton Suite Full + Extensión EntonGrowth',
    'Paquete completo para empresas con pauta digital activa: Base Estándar + todos los Add-Ons + Extensión EntonGrowth.',
    NULL, 'HYBRID', 'suite', NULL,
    '["dashboard","inbox","pipeline","contacts","companies","reports","appointments","catalog","profitability","growth","tasks","settings"]',
    '[{"addon_id":"addon_companies","status":"active"},{"addon_id":"addon_appointments","status":"active"},{"addon_id":"addon_catalog","status":"active"},{"addon_id":"addon_profitability","status":"active"}]',
    NULL,
    NULL,
    0, 0
  );
`;

    writeFileSync(OUTPUT_PATH, sql, 'utf8');
    console.log(`\nArchivo generado con éxito en:\n  ${OUTPUT_PATH}`);
    console.log('\nSiguiente paso para aplicarlo a Cloudflare D1 remoto:');
    console.log('  npm run db:bootstrap:remote\n');
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
