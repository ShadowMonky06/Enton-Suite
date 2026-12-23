# Enton Suite — Plataforma Multi-Tenant Unificada (CRM + Add-Ons + EntonGrowth)

Ecosistema SaaS multi-tenant para agencias y empresas B2C, B2B e Híbridas, 100% nativo sobre **Cloudflare Workers + Cloudflare D1**, con arquitectura unificada en **dos carpetas desacopladas** (`apps/api` y `apps/web`).

- **Producción Frontend:** https://entonsuite.monniagency.com (`enton-suite-web`)
- **Producción API:** https://api-entonsuite.monniagency.com (`enton-suite-api`)
- **Base de datos:** Cloudflare D1 (`enton-suite-db`)

## Estructura del Proyecto

- `apps/api`: Backend REST v1 en **Cloudflare Workers + Hono 4 + Zod + D1 (SQLite + FTS5)** con aislamiento estricto por `tenant_id`, PBKDF2-SHA256, JWT fail-closed + rotación atómica de refresh tokens, Bandeja Omnicanal, Reportes (diario/operacional/comercial), Add-On independiente de **Rentabilidad**, **EntonGrowth nativo** (Metas, Comisiones, Unit Economics, CAPI, Creativos, Cohortes y Recomendaciones), **Catálogo de Extensiones con Peticiones** y Panel de Agencia.
- `apps/web`: Frontend en **React 18.3 + TypeScript + Vite 6 + Tailwind CSS + React Router v7 + TanStack Query v5 + `@dnd-kit` + Recharts**, desplegado en **Cloudflare Workers Static Assets** (`wrangler.jsonc`), con branding dinámico por empresa, sidebar contextual drill-down (Suite ↔ EntonGrowth ↔ Configuración) y cumplimiento WCAG 2.2 AA.

## Desarrollo Local (PowerShell)

### 1. Backend API + D1 Local (`http://localhost:8787`)

```powershell
cd d:\Enton\CRM\apps\api
npm install
Copy-Item .dev.vars.example .dev.vars   # Solo la primera vez
npm run db:migrate:local
npm run db:seed:local
npm test
npm run dev
```

### 2. Frontend React + Vite (`http://localhost:5173`)

```powershell
cd d:\Enton\CRM\apps\web
npm install
npm run dev
```

### Cuentas Demo Locales (contraseña: `EntonDemo2026!`)

- **Vista de Agencia (Super Admin):** `admin@entoncrm.com`
- **Lumia Skincare (B2C · Owner):** `daniela@lumiaskincare.com`
- **Clínica Estética Aura (B2C · Owner):** `andrea@clinicaaura.pe`
- **NovaCloud Soluciones (Híbrido · Owner):** `valeria@novacloud.io`
- **Andes Logística (B2B · Owner):** `camila@andeslogistica.pe`

## Despliegue Manual a Producción

```powershell
# 1. API (migraciones + deploy)
cd d:\Enton\CRM\apps\api
npm run db:migrate:remote
npm run deploy

# 2. Frontend
cd d:\Enton\CRM\apps\web
npm run deploy
```

> **Secreto requerido en producción (solo primera vez o al rotarlo):**
> ```powershell
> cd d:\Enton\CRM\apps\api
> node -e "console.log(require('crypto').randomBytes(48).toString('hex'))" | npx wrangler secret put JWT_SECRET
> ```

## CI/CD Automático (GitHub Actions)

Este repositorio incluye dos workflows en `.github/workflows/`:

1. **`ci.yml`**: corre automáticamente en Pull Requests y ramas secundarias (`typecheck`, `vitest`, `vite build` y `wrangler deploy --dry-run`).
2. **`deploy-production.yml`**: corre en cada `push` a `main` (o disparo manual `workflow_dispatch`):
   - Verifica API + Web antes de publicar (fail-fast).
   - Aplica migraciones D1 pendientes (`enton-suite-db --remote`).
   - Despliega `enton-suite-api` y valida `https://api-entonsuite.monniagency.com/health`.
   - Compila y despliega `enton-suite-web` y valida `https://entonsuite.monniagency.com`.

### Secrets requeridos en GitHub (`Settings → Secrets and variables → Actions`)

| Secret | Valor |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | ID de tu cuenta de Cloudflare |
| `CLOUDFLARE_API_TOKEN` | API Token de Cloudflare con permisos: **Account → Workers Scripts: Edit**, **Account → D1: Edit**, **Account → Account Settings: Read**, **Zone → Workers Routes: Edit** (o plantilla *Edit Cloudflare Workers* + *D1: Edit*) |
