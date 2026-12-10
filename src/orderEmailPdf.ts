import { gerarPedidoPDF } from './lib/pdfGenerator.js';

const MAX_ORDER_ITEMS_FOR_EMAIL_PDF = 300;
const MAX_EMBEDDED_IMAGE_CHARS = 500_000;
const SAFE_IMAGE_DATA_URL = /^data:image\/(?:png|jpe?g);base64,[a-z0-9+/]+=*$/i;

function safeEmbeddedImage(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > MAX_EMBEDDED_IMAGE_CHARS || !SAFE_IMAGE_DATA_URL.test(value)) {
    return undefined;
  }
  return value;
}

/** Generate the order attachment only from documents loaded and authorized by the server. */
export function generateCanonicalOrderPdf({ order, client, represented, company }: {
  order: Record<string, any>;
  client: Record<string, any>;
  represented: Record<string, any>;
  company: Record<string, any>;
}): Buffer {
  if (!order || !Array.isArray(order.itens) || order.itens.length === 0 || order.itens.length > MAX_ORDER_ITEMS_FOR_EMAIL_PDF) {
    throw new Error('The authorized order has an unsupported item count.');
  }

  const canonicalOrder = {
    ...order,
    itens: order.itens.map((item) => ({ ...item, fotoUrl: safeEmbeddedImage(item?.fotoUrl) })),
  };
  const canonicalRepresented = { ...represented, logoUrl: safeEmbeddedImage(represented.logoUrl) };
  const canonicalCompany = { ...company, logoUrl: safeEmbeddedImage(company.logoUrl) };
  const document = gerarPedidoPDF(canonicalOrder as any, client as any, canonicalRepresented as any, canonicalCompany, true);
  return Buffer.from(document.output('arraybuffer'));
}
