export interface TemplateVariableOption {
  token: string;
  label: string;
  group: 'native' | 'contact_field' | 'deal_field';
  sample: string;
}

export const NATIVE_TEMPLATE_VARIABLES: TemplateVariableOption[] = [
  {
    token: 'nombre',
    label: 'Nombre del cliente',
    group: 'native',
    sample: 'Valeria',
  },
  {
    token: 'cliente',
    label: 'Nombre completo',
    group: 'native',
    sample: 'Valeria Torres',
  },
  {
    token: 'empresa',
    label: 'Nombre de tu negocio',
    group: 'native',
    sample: 'Lumia Skincare',
  },
  {
    token: 'oferta',
    label: 'Oferta / producto',
    group: 'native',
    sample: 'Pack 3x100',
  },
  {
    token: 'variantes',
    label: 'Variantes',
    group: 'native',
    sample: 'Rosa, Talla M',
  },
  {
    token: 'total',
    label: 'Total de la venta',
    group: 'native',
    sample: 'PEN 189.90',
  },
  {
    token: 'saldo_cod',
    label: 'Saldo contraentrega',
    group: 'native',
    sample: '89.90',
  },
  {
    token: 'estado',
    label: 'Estado del pedido',
    group: 'native',
    sample: 'En camino',
  },
  {
    token: 'ciudad',
    label: 'Ciudad',
    group: 'native',
    sample: 'Lima',
  },
  {
    token: 'link_seguimiento',
    label: 'Link de seguimiento',
    group: 'native',
    sample: 'https://entonsuite.monniagency.com/track/abc123',
  },
];

export function normalizeVariableKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_');
}

export function customFieldToken(
  entity: 'contact' | 'deal',
  fieldKey: string
): string {
  return `cf_${entity}_${normalizeVariableKey(fieldKey)}`;
}
