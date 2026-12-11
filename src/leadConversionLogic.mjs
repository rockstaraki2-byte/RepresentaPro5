/** Reuse an already linked customer without modifying legacy fields. */
export function resolveLeadConversionClient(existingClient, lead, candidate) {
  if (existingClient) {
    const isSameLeadAndTenant = existingClient.id === lead.id
      && existingClient.leadOrigemId === lead.id
      && existingClient.empresaRepresentacaoId === lead.empresaRepresentacaoId;

    if (!isSameLeadAndTenant) {
      throw new Error('Já existe um cliente diferente vinculado a este lead. Confira o cadastro antes de tentar novamente.');
    }

    return existingClient;
  }

  return {
    ...candidate,
    id: lead.id,
    empresaRepresentacaoId: lead.empresaRepresentacaoId,
    leadOrigemId: lead.id,
  };
}

export class LeadConversionError extends Error {
  constructor(message, clientSaved, savedClient) {
    super(message);
    this.name = 'LeadConversionError';
    this.clientSaved = clientSaved;
    this.savedClient = savedClient;
  }
}

/** Run the lead conversion flow against the supplied persistence operations. */
export async function convertLeadToCliente(lead, candidate, persistence) {
  if (!persistence || typeof persistence.readLinkedClient !== 'function'
    || typeof persistence.createClient !== 'function'
    || typeof persistence.finalizeLead !== 'function') {
    throw new TypeError('Lead conversion persistence operations are required.');
  }

  const existingLinkedClient = await persistence.readLinkedClient(lead.id);
  const linkedClient = resolveLeadConversionClient(existingLinkedClient, lead, candidate);
  const savedClient = existingLinkedClient
    ? linkedClient
    : await persistence.createClient(linkedClient);

  try {
    await persistence.finalizeLead(lead);
  } catch (error) {
    persistence.onFinalizeError?.(error);
    throw new LeadConversionError('O cliente foi salvo, mas o lead ainda não foi finalizado.', true, savedClient);
  }

  return savedClient;
}
