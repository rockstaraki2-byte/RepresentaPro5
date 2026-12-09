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

export function buildOrderEmailGreeting(recipientType, clientContact, representedContact) {
  if (recipientType === 'fornecedor') return `Prezado(a) ${String(representedContact || '').trim() || 'Fornecedor'}`;
  if (recipientType === 'ambos') return 'Prezados,';
  return `Prezado(a) ${String(clientContact || '').trim() || 'Cliente'}`;
}

/** @param {{ failureReason?: string, status?: number, uncertain?: boolean }} options */
export function orderEmailSendFailureMessage({ failureReason, status, uncertain = false } = {}) {
  switch (failureReason) {
    case 'transport-not-configured':
      return 'O transporte ou as credenciais de e-mail desta empresa não estão configurados neste ambiente. Baixe o PDF e anexe-o ao rascunho manual.';
    case 'gmail-auth':
      return 'O Gmail recusou a autenticação. Peça ao administrador para conferir a configuração da empresa; nenhum segredo foi exposto. Use o PDF e o rascunho manual.';
    case 'environment-blocked':
      return 'O envio automático está bloqueado neste ambiente. Nenhuma mensagem foi encaminhada; use o PDF e o rascunho manual.';
    case 'transient':
      return 'O serviço de e-mail ou a rede não confirmou o envio. Confira a pasta Enviados antes de tentar novamente; você pode usar o PDF e o rascunho manual.';
    case 'partial-recipient':
      return 'O transporte confirmou apenas parte dos destinatários. O sistema bloqueou novos envios para evitar duplicidade. Confira a pasta Enviados e contate somente quem não recebeu; o rascunho automático ficou bloqueado.';
    case 'duplicate':
      return 'Esta tentativa já foi processada ou está sem confirmação. Confira a pasta Enviados antes de qualquer nova tentativa.';
    case 'rate-limit':
      return 'O limite temporário de envios foi atingido. Aguarde alguns minutos ou use o fluxo manual.';
    case 'authorization':
      return 'Seu perfil não tem permissão para enviar este pedido.';
    case 'session':
      return 'Sua sessão não está válida. Entre novamente ou use o fluxo manual.';
    case 'recipient':
      return 'O destinatário escolhido não tem um e-mail válido cadastrado.';
    case 'order-data':
      return 'Não foi possível validar os dados vinculados ao pedido. Nenhum envio foi iniciado.';
    default:
      if (status === 503) return 'O serviço de e-mail está indisponível ou sem configuração neste ambiente. Nenhum pedido será marcado como enviado; use o PDF e o rascunho manual.';
      if (status === 429) return 'O limite temporário de envios foi atingido. Aguarde alguns minutos ou use o fluxo manual.';
      if (uncertain) return 'Não foi possível confirmar o resultado do envio. Confira a pasta Enviados antes de tentar novamente.';
      return 'Não foi possível concluir o envio automático. Confira a conexão e use o fluxo manual, se necessário.';
  }
}

export async function fetchAuthorizedOrderPdf({ orderId, idToken, fetchImpl = globalThis.fetch }) {
  if (typeof fetchImpl !== 'function') throw new Error('O download do PDF não está disponível neste navegador.');
  if (typeof idToken !== 'string' || !idToken) throw new Error('Sua sessão expirou. Entre novamente para baixar o PDF.');
  const payload = createOrderEmailPdfPayload({ orderId });
  if (measureSerializedRequestBytes(payload) > MAX_ORDER_EMAIL_REQUEST_BYTES) {
    throw new Error('A solicitação excede o limite seguro para gerar o PDF.');
  }
  const response = await fetchImpl('/api/email/pdf', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(typeof error?.error === 'string' ? error.error : 'Não foi possível gerar o PDF autorizado do pedido.');
  }
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/pdf')) {
    throw new Error('O servidor retornou um arquivo inválido para o pedido.');
  }
  const blob = await response.blob();
  if (blob.size < 10 || blob.size > MAX_ORDER_EMAIL_PDF_BYTES) {
    throw new Error('O PDF gerado está vazio ou excede o limite seguro de 3 MB.');
  }
  const head = await blob.slice(0, 5).text();
  const tail = await blob.slice(Math.max(0, blob.size - 1024)).text();
  if (head !== '%PDF-' || !tail.includes('%%EOF')) {
    throw new Error('O PDF gerado não passou na verificação de integridade.');
  }
  return blob;
}
