import type { Cliente, Lead } from './types';

export function resolveLeadConversionClient(
  existingClient: Cliente | null,
  lead: Lead,
  candidate: Cliente,
): Cliente;
