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
