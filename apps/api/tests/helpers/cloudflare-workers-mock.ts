/**
 * Stub liviano de `cloudflare:workers` únicamente para ejecutar las pruebas
 * Vitest en Node.js sin alterar el bundling nativo de Wrangler en producción.
 */
export class DurableObject<TEnv = unknown> {
  protected ctx: DurableObjectState;
  protected env: TEnv;

  constructor(ctx: DurableObjectState, env: TEnv) {
    this.ctx = ctx;
    this.env = env;
  }
}
