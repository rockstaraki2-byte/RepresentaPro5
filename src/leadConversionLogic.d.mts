import type { Cliente, Lead } from './types';

export function resolveLeadConversionClient(
  existingClient: Cliente | null,
  lead: Lead,
  candidate: Cliente,
): Cliente;

export class LeadConversionError extends Error {
  clientSaved: boolean;
  savedClient?: Cliente;

  constructor(message: string, clientSaved: boolean, savedClient?: Cliente);
}

export interface LeadConversionPersistence {
  readLinkedClient(id: string): Promise<Cliente | null>;
  createClient(cliente: Cliente): Promise<Cliente>;
  finalizeLead(lead: Lead): Promise<void>;
  onFinalizeError?(error: unknown): void;
}

export function convertLeadToCliente(
  lead: Lead,
  candidate: Cliente,
  persistence: LeadConversionPersistence,
): Promise<Cliente>;
