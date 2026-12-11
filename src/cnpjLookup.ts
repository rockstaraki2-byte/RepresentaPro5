import { runCnpjLookup } from './labEnvironment.mjs';

/** Browser-only CNPJ lookup; the lab guard runs before every external fallback. */
export const consultarCNPJ = async (rawCnpj: string): Promise<any> => {
  const cnpj = rawCnpj.replace(/\D/g, '');
  if (cnpj.length !== 14) {
    throw new Error('CNPJ inválido. Deve conter exatamente 14 dígitos.');
  }
  return runCnpjLookup(import.meta.env, async () => {
    try {
      const response = await fetch(`/api/cnpj/${cnpj}`);
      if (response.ok) return await response.json();
    } catch (err) {
      console.warn('Endpoint do backend indisponível (ex: Vercel estático). Tentando consulta direta...', err);
    }

    try {
      const response = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`);
      if (response.ok) {
        const data = await response.json();
        return {
          ...data,
          razao_social: data.razao_social || data.razaoSocial || '',
          nome_fantasia: data.nome_fantasia || data.nomeFantasia || data.razao_social || '',
          telefone1: data.ddd_telefone_1 || data.telefone1 || '',
          telefone2: data.ddd_telefone_2 || '',
          email: data.email || '',
          logradouro: data.logradouro || '',
          numero: data.numero || '',
          bairro: data.bairro || '',
          municipio: data.municipio || '',
          uf: data.uf || '',
          cnae_fiscal_descricao: data.cnae_fiscal_descricao || '',
        };
      }
    } catch (err) {
      console.warn('Falha na consulta direta à BrasilAPI. Tentando API de backup CNPJ.ws...', err);
    }

    try {
      const backupResponse = await fetch(`https://publica.cnpj.ws/cnpj/${cnpj}`);
      if (backupResponse.ok) {
        const backupData = await backupResponse.json();
        return {
          cnpj: backupData.cnpj,
          razao_social: backupData.razao_social,
          nome_fantasia: backupData.estabelecimento?.nome_fantasia || backupData.razao_social,
          telefone1: (backupData.estabelecimento?.ddd1 && backupData.estabelecimento?.telefone1)
            ? `${backupData.estabelecimento.ddd1}${backupData.estabelecimento.telefone1}`
            : '',
          email: backupData.estabelecimento?.email || '',
          logradouro: backupData.estabelecimento?.logradouro || '',
          numero: backupData.estabelecimento?.numero || '',
          bairro: backupData.estabelecimento?.bairro || '',
          municipio: backupData.estabelecimento?.cidade?.nome || '',
          uf: backupData.estabelecimento?.estado?.sigla || '',
          cnae_fiscal_descricao: backupData.estabelecimento?.atividade_principal?.descricao || '',
        };
      }
    } catch (err) {
      console.error('Todas as tentativas de consulta de CNPJ falharam:', err);
    }

    throw new Error('Não foi possível encontrar este CNPJ ou as APIs públicas estão instáveis. Por favor, tente preencher os dados manualmente.');
  });
};
