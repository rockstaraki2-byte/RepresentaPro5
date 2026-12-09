export const MAX_ORDER_EMAIL_REQUEST_BYTES = 32_000;
export const MAX_ORDER_EMAIL_PDF_BYTES = 3_000_000;

export function createOrderEmailPayload({ orderId, recipientType, subject, body }) {
  return { orderId, recipientType, subject, body };
}

export function createOrderEmailPdfPayload({ orderId }) {
  return { orderId };
}

export function measureSerializedRequestBytes(payload) {
  return new TextEncoder().encode(JSON.stringify(payload)).length;
}

export function buildOrderEmailMailtoUrl({ recipient, subject, body }) {
  return `mailto:${encodeURIComponent(recipient || '')}?subject=${encodeURIComponent(subject || '')}&body=${encodeURIComponent(body || '')}`;
}

export function safeOrderEmailPdfFilename(orderNumber) {
  const safeNumber = String(orderNumber || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || 'Pedido';
  return `Pedido_${safeNumber}.pdf`;
}
