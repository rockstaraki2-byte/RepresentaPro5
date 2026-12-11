export function isRepresentaProLabEnvironment(environment = {}) {
  return environment.VITE_REPRESENTAPRO_ENVIRONMENT === 'lab'
    || environment.VERCEL_PROJECT_NAME === 'representapro-lab';
}

export function assertCnpjLookupAllowed(environment = {}) {
  if (isRepresentaProLabEnvironment(environment)) {
    throw new Error('A consulta externa de CNPJ está desativada no laboratório. Preencha os dados fictícios manualmente.');
  }
}

export async function runCnpjLookup(environment, lookup) {
  assertCnpjLookupAllowed(environment);
  return lookup();
}
