export const FISCAL_DEMO_PROJECT = "demo-millenium-fiscal";
export const AUTH_EMULATOR_HOST = "127.0.0.1:9099";
export const FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
export const FIRESTORE_EMULATOR_PORT = 8080;
export const RESALE = "revenda_propria" as const;

export interface FiscalSimulation {
  state: "simulado" | "resultado_desconhecido";
  reference: string | null;
  orderVersion: number;
}
