import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, ImagePlus, Sparkles, Trash2 } from 'lucide-react';
import {
  CompanyBrandEmblem,
  LOGIN_MOTION_LABELS,
  tenantToActiveBrand,
} from '../../components/auth/DynamicBrandBackdrop';
import { Modal } from '../../components/ui/Modal';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { processUploadedLogo } from '../../lib/colorExtractor';
import { BUSINESS_MODEL_META } from '../../lib/formatters';
import { BusinessModel, LoginMotionStyle, Tenant } from '../../types/api';

interface TenantBrandingModalProps {
  tenant: Tenant | null;
  onClose: () => void;
}

export const TenantBrandingModal: React.FC<TenantBrandingModalProps> = ({
  tenant,
  onClose,
}) => {
  const qc = useQueryClient();
  const { triggerSplash } = useAuth();
  const { toast } = useToast();
  const [logoUrl, setLogoUrl] = useState<string | null>(tenant?.logo_url ?? null);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [brandPrimary, setBrandPrimary] = useState(
    tenant?.brand_primary ?? '#6366f1'
  );
  const [brandSecondary, setBrandSecondary] = useState(
    tenant?.brand_secondary ?? '#8b5cf6'
  );
  const [loginMotion, setLoginMotion] = useState<LoginMotionStyle>(
    tenant?.login_motion ?? 'diagonal-beams'
  );
  const [tagline, setTagline] = useState(
    tenant?.tagline ?? 'Gestión comercial B2B inteligente'
  );
  const [emailDomain, setEmailDomain] = useState(tenant?.email_domain ?? '');
  const [businessModel, setBusinessModel] = useState<BusinessModel>(
    tenant?.business_model ?? 'B2C'
  );
  const [copied, setCopied] = useState(false);
  const [logoHint, setLogoHint] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      apiClient.patchAgencyTenant(tenant!.id, {
        business_model: businessModel,
        logo_url: logoUrl,
        brand_primary: brandPrimary,
        brand_secondary: brandSecondary,
        login_motion: loginMotion,
        tagline,
        email_domain: emailDomain.trim() || null,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['agency-tenants'] });
      onClose();
    },
  });

  if (!tenant) return null;

  const previewBrand = tenantToActiveBrand({
    ...tenant,
    logo_url: logoUrl,
    brand_primary: brandPrimary,
    brand_secondary: brandSecondary,
    login_motion: loginMotion,
    tagline,
    email_domain: emailDomain || null,
  });

  const loginLink = `${window.location.origin}/login?empresa=${tenant.slug}`;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !tenant) return;

    const reader = new FileReader();
    reader.onload = async () => {
      setUploadingLogo(true);
      try {
        const dataUrl = String(reader.result || '');
        const processed = await processUploadedLogo(dataUrl);
        let fileToUpload: File = file;

        if (processed) {
          setBrandPrimary(processed.primary);
          setBrandSecondary(processed.secondary);
          const blob = await (await fetch(processed.processedDataUrl)).blob();
          fileToUpload = new File(
            [blob],
            `${tenant.slug}-logo.png`,
            { type: 'image/png' }
          );
        }

        const { file: uploaded } = await apiClient.uploadMedia({
          file: fileToUpload,
          category: 'logo',
          entity_type: 'tenant',
          entity_id: tenant.id,
          tenant_id: tenant.id,
        });

        setLogoUrl(uploaded.public_url || uploaded.signed_url);
        const backendLabel =
          uploaded.storage_backend === 'r2' ? 'Cloudflare R2' : 'respaldo D1';
        setLogoHint(
          processed?.backgroundRemoved
            ? `Logo subido (${backendLabel}), fondo recortado y paleta extraída automáticamente.`
            : `Logo subido (${backendLabel}) y paleta de marca extraída.`
        );
        toast({
          title: 'Logo subido correctamente',
          description: `Guardado en ${backendLabel}. Haz clic en "Guardar branding" para aplicarlo.`,
          variant: 'success',
        });
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'No se pudo subir el logo.';
        setLogoHint(null);
        toast({
          title: 'Error subiendo logo',
          description: msg,
          variant: 'error',
        });
      } finally {
        setUploadingLogo(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(loginLink).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <Modal
      open={Boolean(tenant)}
      onClose={onClose}
      title={`Branding y Acceso · ${tenant.name}`}
      subtitle="Personaliza el inicio de sesión, colores, animación cinética y splash screen de este cliente."
      size="lg"
    >
      <div className="space-y-5">
        {/* Vista previa + carga de logo */}
        <div className="flex flex-col sm:flex-row items-center gap-5 p-4 rounded-2xl bg-slate-950/70 border border-slate-800">
          <CompanyBrandEmblem brand={previewBrand} size="lg" />
          <div className="flex-1 min-w-0 text-center sm:text-left">
            <p className="text-sm font-semibold text-slate-100">{tenant.name}</p>
            <p className="text-xs text-slate-400 mt-0.5">{tagline}</p>
            <div className="mt-3 flex flex-wrap items-center justify-center sm:justify-start gap-2">
              <label
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition-colors ${
                  uploadingLogo ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
                }`}
              >
                <ImagePlus className="h-3.5 w-3.5" />
                {uploadingLogo ? 'Subiendo logo...' : 'Subir logo'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={uploadingLogo}
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
              {logoUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setLogoUrl(null);
                    setLogoHint(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 hover:bg-rose-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Quitar
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  triggerSplash(previewBrand, 'Vista previa de Splash Screen')
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                Previsualizar Splash
              </button>
            </div>
            {logoHint && (
              <p className="text-[11px] text-emerald-400 mt-2">{logoHint}</p>
            )}
          </div>
        </div>

        {/* Enlace de acceso personalizado */}
        <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-slate-400">
              Enlace directo con branding del cliente
            </p>
            <p className="text-xs text-indigo-300 truncate">{loginLink}</p>
          </div>
          <button
            type="button"
            onClick={handleCopy}
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
          >
            <Copy className="h-3.5 w-3.5" />
            {copied ? 'Copiado' : 'Copiar'}
          </button>
        </div>

        {/* Paleta + Dominio */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Color primario
            </label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={brandPrimary}
                onChange={(e) => setBrandPrimary(e.target.value)}
                className="h-9 w-11 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer"
              />
              <input
                type="text"
                value={brandPrimary}
                onChange={(e) => setBrandPrimary(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Color secundario
            </label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={brandSecondary}
                onChange={(e) => setBrandSecondary(e.target.value)}
                className="h-9 w-11 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer"
              />
              <input
                type="text"
                value={brandSecondary}
                onChange={(e) => setBrandSecondary(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Dominio de correo (auto-detect)
            </label>
            <input
              type="text"
              value={emailDomain}
              onChange={(e) => setEmailDomain(e.target.value)}
              placeholder="empresa.com"
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1">
            Eslogan / Tagline en Login
          </label>
          <input
            type="text"
            value={tagline}
            onChange={(e) => setTagline(e.target.value)}
            className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm text-slate-100"
          />
        </div>

        {/* Modelo comercial del cliente */}
        <div>
          <label className="block text-xs text-slate-400 mb-1.5">
            Modelo comercial (activa o oculta el módulo de Empresas)
          </label>
          <div className="grid grid-cols-3 gap-2">
            {(['B2C', 'HYBRID', 'B2B'] as BusinessModel[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setBusinessModel(m)}
                className={`p-2.5 rounded-xl border text-left transition-colors ${
                  businessModel === m
                    ? 'border-indigo-500 bg-indigo-500/15'
                    : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                }`}
              >
                <p className="text-xs font-semibold text-slate-100">
                  {BUSINESS_MODEL_META[m].shortLabel}
                </p>
                <p className="text-[10px] text-slate-400 mt-0.5 leading-snug">
                  {BUSINESS_MODEL_META[m].desc}
                </p>
              </button>
            ))}
          </div>
        </div>

        {/* Selector de dinamismo */}
        <div>
          <label className="block text-xs text-slate-400 mb-2">
            Dinamismo cinético de fondo
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {(Object.keys(LOGIN_MOTION_LABELS) as LoginMotionStyle[]).map(
              (key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setLoginMotion(key)}
                  className={`p-3 rounded-xl border text-left transition-colors ${
                    loginMotion === key
                      ? 'border-indigo-500 bg-indigo-500/15'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-100">
                    {LOGIN_MOTION_LABELS[key].name}
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {LOGIN_MOTION_LABELS[key].desc}
                  </p>
                </button>
              )
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate()}
            className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-60"
          >
            {mutation.isPending ? 'Guardando...' : 'Guardar branding'}
          </button>
        </div>
      </div>
    </Modal>
  );
};
