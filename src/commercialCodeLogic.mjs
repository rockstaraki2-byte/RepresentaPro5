export const COMMERCIAL_CODE_MIN_LENGTH = 6;
export const COMMERCIAL_CREATE_OFFLINE_MESSAGE = 'É necessário estar conectado para cadastrar.';
export const COMMERCIAL_SEQUENCE_PREPARATION_MESSAGE = 'A sequência comercial desta empresa precisa ser preparada pela administração antes de novos cadastros.';

export function resolveCommercialCodeTenant({ systemAdmin, activeEmpresaId, userEmpresaId }) {
  const tenantId = systemAdmin ? activeEmpresaId : (userEmpresaId || activeEmpresaId);
  if (!tenantId || tenantId === 'all') {
    throw new Error('Selecione uma empresa específica antes de cadastrar.');
  }
  return tenantId;
}

export function createCommercialRecordId(collectionName) {
  const prefix = collectionName === 'representadas' ? 'rep' : 'cli';
  const randomPart = globalThis.crypto?.randomUUID?.()
    || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${randomPart}`;
}

function explicitSequence(value) {
  const text = value === undefined || value === null ? '' : String(value).trim();
  if (!/^\d+$/.test(text)) return 0;
  const number = Number(text);
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
}

export function formatCommercialCode(sequence) {
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new RangeError('A sequência do código comercial deve ser um inteiro positivo.');
  }
  return String(sequence).padStart(COMMERCIAL_CODE_MIN_LENGTH, '0');
}

export function getNextCommercialSequence(records, tenantId, currentSequence = 0) {
  if (!tenantId || tenantId === 'all') {
    throw new Error('Selecione uma empresa antes de gerar o código comercial.');
  }
  let highest = Number.isSafeInteger(currentSequence) && currentSequence > 0 ? currentSequence : 0;
  for (const record of records || []) {
    if (record?.empresaRepresentacaoId !== tenantId) continue;
    highest = Math.max(
      highest,
      explicitSequence(record.codigoComercial),
      explicitSequence(record.codigo),
    );
  }
  if (highest >= Number.MAX_SAFE_INTEGER) {
    throw new RangeError('A sequência do código comercial atingiu o limite suportado.');
  }
  return highest + 1;
}

export function nextCommercialCode(records, tenantId) {
  return formatCommercialCode(getNextCommercialSequence(records, tenantId));
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
  }
  return value;
}

export async function fingerprintCommercialRecord(record) {
  if (!globalThis.crypto?.subtle || typeof TextEncoder === 'undefined') {
    throw new Error('Este navegador não oferece a proteção necessária para salvar o cadastro.');
  }
  const payload = new TextEncoder().encode(JSON.stringify(canonicalize(record)));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', payload);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function formatCepInput(value) {
  const digits = String(value ?? '').replace(/\D/g, '').slice(0, 8);
  return digits.length > 5 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits;
}

export function hasValidCep(value) {
  return /^\d{5}-?\d{3}$/.test(String(value ?? '').trim());
}
