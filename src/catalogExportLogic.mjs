function text(value) {
  return value === undefined || value === null ? '' : String(value);
}

export function scopeRecordsForSelectedCompany(records, activeEmpresaId) {
  if (!activeEmpresaId || activeEmpresaId === 'all') return [];
  return records.filter((record) => record.empresaRepresentacaoId === activeEmpresaId);
}

function formatDocument(value, type) {
  const original = text(value);
  const digits = original.replace(/\D/g, '');
  if (type === 'PF' || digits.length === 11) {
    return digits.length === 11 ? digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : original;
  }
  return digits.length === 14 ? digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : original;
}

export function extractExplicitCep(address) {
  const match = /\bCEP\s*[:\-]?\s*(\d{5})-?(\d{3})\b/i.exec(text(address));
  return match ? `${match[1]}-${match[2]}` : '';
}

function explicitValue(value) {
  return value === undefined || value === null ? '' : String(value).trim();
}

function explicitRecordCep(record) {
  const cep = explicitValue(record.cep);
  if (cep) {
    const digits = cep.replace(/\D/g, '');
    return digits.length === 8 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : cep;
  }
  return extractExplicitCep(record.endereco);
}

export function buildProductPdfRows(products) {
  return products.map((product) => [
    text(product.codigo),
    text(product.nome || product.descricao),
    text(product.variacao),
  ]);
}

export function buildClientPdfRows(clients) {
  return clients.map((client) => [
    explicitValue(client.codigoComercial) || explicitValue(client.codigo),
    formatDocument(client.cnpj, client.tipoPessoa),
    text(client.nomeFantasia || client.razaoSocial),
    explicitRecordCep(client),
  ]);
}

export function buildRepresentadaPdfRows(representadas) {
  return representadas.map((represented) => [
    explicitValue(represented.codigoComercial) || explicitValue(represented.codigo),
    formatDocument(represented.cnpj, 'PJ'),
    text(represented.nomeFantasia || represented.razaoSocial),
    explicitRecordCep(represented),
  ]);
}
