import { afterEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { createTestD1, TEST_JWT_SECRET } from './helpers/d1-memory';

function createMockR2Bucket(): {
  bucket: R2Bucket;
  store: Map<string, Uint8Array>;
} {
  const store = new Map<string, Uint8Array>();
  const bucket = {
    async put(key: string, value: ArrayBuffer | ArrayBufferView | string) {
      if (typeof value === 'string') {
        store.set(key, new TextEncoder().encode(value));
      } else if (ArrayBuffer.isView(value)) {
        store.set(
          key,
          new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength))
        );
      } else {
        store.set(key, new Uint8Array(value.slice(0)));
      }
      return { key } as unknown as R2Object;
    },
    async get(key: string) {
      const bytes = store.get(key);
      if (!bytes) return null;
      return {
        key,
        size: bytes.byteLength,
        async arrayBuffer() {
          return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        },
      } as unknown as R2ObjectBody;
    },
    async delete(key: string | string[]) {
      const keys = Array.isArray(key) ? key : [key];
      for (const k of keys) store.delete(k);
    },
  } as unknown as R2Bucket;

  return { bucket, store };
}

async function loginAs(db: D1Database, email: string): Promise<string> {
  const res = await app.fetch(
    new Request('http://localhost/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'EntonDemo2026!' }),
    }),
    { DB: db, JWT_SECRET: TEST_JWT_SECRET }
  );
  if (res.status !== 200) {
    throw new Error(`Login falló para ${email}: ${res.status}`);
  }
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

describe('Fase 7: Almacenamiento de Archivos Cloudflare R2 (Logos, Vouchers y Adjuntos Inbox)', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    closeDb?.();
    closeDb = null;
  });

  it('almacena logos en Cloudflare R2, los sirve públicamente y rechaza archivos privados en /public', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const { bucket, store } = createMockR2Bucket();
    const env = { DB: db, MEDIA: bucket, JWT_SECRET: TEST_JWT_SECRET };

    const agencyToken = await loginAs(db, 'admin@entoncrm.com');

    // Estado debe reportar R2 activo
    const statusRes = await app.fetch(
      new Request('http://localhost/api/v1/media/status', {
        headers: { Authorization: `Bearer ${agencyToken}` },
      }),
      env
    );
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      backend: string;
      r2_enabled: boolean;
    };
    expect(statusJson.backend).toBe('r2');
    expect(statusJson.r2_enabled).toBe(true);

    // Subir logo de empresa como Super Admin para Lumia Skincare
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
    const logoForm = new FormData();
    logoForm.append(
      'file',
      new File([pngBytes], 'lumia-logo.png', { type: 'image/png' })
    );
    logoForm.append('category', 'logo');
    logoForm.append('tenant_id', 'ten_lumia_b2c');

    const upRes = await app.fetch(
      new Request('http://localhost/api/v1/media/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${agencyToken}` },
        body: logoForm,
      }),
      env
    );
    expect(upRes.status).toBe(201);
    const upJson = (await upRes.json()) as {
      file: {
        id: string;
        storage_backend: string;
        is_public: boolean;
        public_url: string;
      };
    };
    expect(upJson.file.storage_backend).toBe('r2');
    expect(upJson.file.is_public).toBe(true);
    expect(upJson.file.public_url).toContain(`/api/v1/media/public/${upJson.file.id}`);
    expect(store.size).toBe(1);

    // Logo accesible públicamente sin Authorization (para /login?empresa=...)
    const pubRes = await app.fetch(new Request(upJson.file.public_url), env);
    expect(pubRes.status).toBe(200);
    expect(pubRes.headers.get('content-type')).toBe('image/png');
    expect(pubRes.headers.get('cache-control')).toContain('immutable');
    const fetchedBytes = new Uint8Array(await pubRes.arrayBuffer());
    expect(Array.from(fetchedBytes)).toEqual(Array.from(pngBytes));

    // Eliminar archivo limpia también el objeto en R2
    const delRes = await app.fetch(
      new Request(`http://localhost/api/v1/media/${upJson.file.id}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${agencyToken}`,
          'X-Tenant-Id': 'ten_lumia_b2c',
        },
      }),
      env
    );
    expect(delRes.status).toBe(200);
    expect(store.size).toBe(0);
  });

  it('soporta respaldo D1, bloquea acceso cross-tenant, valida firmas HMAC y vincula vouchers + adjuntos Inbox', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    // Sin MEDIA binding -> usa respaldo automático D1
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const lumiaToken = await loginAs(db, 'daniela@lumiaskincare.com');
    const novaToken = await loginAs(db, 'valeria@novacloud.io');

    // 1. Subir comprobante PDF en Lumia
    const pdfBytes = new TextEncoder().encode('%PDF-1.4 voucher-yape-prueba');
    const voucherForm = new FormData();
    voucherForm.append(
      'file',
      new File([pdfBytes], 'voucher-yape.pdf', { type: 'application/pdf' })
    );
    voucherForm.append('category', 'voucher');
    voucherForm.append('entity_type', 'deal');
    voucherForm.append('entity_id', 'dl_lumia_1');

    const vUp = await app.fetch(
      new Request('http://localhost/api/v1/media/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${lumiaToken}` },
        body: voucherForm,
      }),
      env
    );
    expect(vUp.status).toBe(201);
    const vJson = (await vUp.json()) as {
      file: {
        id: string;
        storage_backend: string;
        is_public: boolean;
        public_url: string | null;
        signed_url: string;
      };
    };
    expect(vJson.file.storage_backend).toBe('d1');
    expect(vJson.file.is_public).toBe(false);
    expect(vJson.file.public_url).toBeNull();

    // Un voucher privado NUNCA se sirve en /public/:id
    const pubAttempt = await app.fetch(
      new Request(`http://localhost/api/v1/media/public/${vJson.file.id}`),
      env
    );
    expect(pubAttempt.status).toBe(404);

    // Otro tenant (NovaCloud) NO puede descargar el voucher de Lumia -> 404
    const crossTenantRes = await app.fetch(
      new Request(`http://localhost/api/v1/media/${vJson.file.id}`, {
        headers: { Authorization: `Bearer ${novaToken}` },
      }),
      env
    );
    expect(crossTenantRes.status).toBe(404);

    // URL firmada HMAC válida funciona; firma manipulada -> 401
    const signedOk = await app.fetch(new Request(vJson.file.signed_url), env);
    expect(signedOk.status).toBe(200);
    expect(signedOk.headers.get('content-type')).toBe('application/pdf');

    const tampered = await app.fetch(
      new Request(`${vJson.file.signed_url.slice(0, -4)}dead`),
      env
    );
    expect(tampered.status).toBe(401);

    // 2. Registrar abono con voucher_media_id y verificar que GET /deals/:id lo hidrata
    const payRes = await app.fetch(
      new Request('http://localhost/api/v1/catalog/deals/dl_lumia_1/payments', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lumiaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount_cents: 8500,
          payment_method: 'YAPE_PLIN',
          reference_code: 'YAPE-998811',
          voucher_media_id: vJson.file.id,
        }),
      }),
      env
    );
    expect(payRes.status).toBe(201);

    const dealDetailRes = await app.fetch(
      new Request('http://localhost/api/v1/deals/dl_lumia_1', {
        headers: { Authorization: `Bearer ${lumiaToken}` },
      }),
      env
    );
    expect(dealDetailRes.status).toBe(200);
    const dealDetail = (await dealDetailRes.json()) as {
      payments: Array<{
        reference_code: string;
        voucher?: { id: string; filename: string; signed_url: string } | null;
      }>;
    };
    const recorded = dealDetail.payments.find(
      (p) => p.reference_code === 'YAPE-998811'
    );
    expect(recorded?.voucher?.id).toBe(vJson.file.id);
    expect(recorded?.voucher?.filename).toBe('voucher-yape.pdf');

    // 3. Adjunto en Bandeja de Entrada (permite enviar incluso sin texto)
    const imgForm = new FormData();
    imgForm.append(
      'file',
      new File([new Uint8Array([137, 80, 78, 71])], 'catalogo-promo.png', {
        type: 'image/png',
      })
    );
    imgForm.append('category', 'inbox_attachment');
    const imgUp = await app.fetch(
      new Request('http://localhost/api/v1/media/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${lumiaToken}` },
        body: imgForm,
      }),
      env
    );
    expect(imgUp.status).toBe(201);
    const imgJson = (await imgUp.json()) as { file: { id: string } };

    const msgRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/inbox/conversations/cnv_lumia_1/messages',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${lumiaToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            direction: 'outbound',
            body: '',
            attachment_media_id: imgJson.file.id,
          }),
        }
      ),
      env
    );
    expect(msgRes.status).toBe(201);
    const msgJson = (await msgRes.json()) as {
      message: {
        body: string;
        attachment?: { id: string; filename: string; signed_url: string } | null;
      };
    };
    expect(msgJson.message.body).toBe('[Adjunto: catalogo-promo.png]');
    expect(msgJson.message.attachment?.id).toBe(imgJson.file.id);
  });
});
