import { useState } from 'react';
import {
  RAI_DEMO_ACCOUNT_ID,
  RAI_DEMO_INTERNAL_CHANNEL_ID,
  RAI_DEMO_TENANT_ID,
  RAI_DEMO_WHATSAPP_CHANNEL_ID,
  createRaiDemoEnvironment,
} from './demo';
import type { RaiExecutionResult } from './core';

const SAMPLE_QUERY = 'Quantos pedidos pendentes?';

function ResultCard({ title, result }: { title: string; result: RaiExecutionResult | null }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" aria-live="polite">
      <h3 className="text-sm font-bold text-slate-800">{title}</h3>
      {result ? (
        <div className="mt-3 space-y-2">
          <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${
            result.status === 'answered' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
          }`}>
            {result.status}
          </span>
          <p className="text-sm text-slate-700">{result.message}</p>
          {result.intent && <p className="text-xs text-slate-400">Intenção: {result.intent}</p>}
        </div>
      ) : (
        <p className="mt-3 text-sm text-slate-400">Aguardando uma consulta de teste.</p>
      )}
    </section>
  );
}

export default function RaiPoCHarness() {
  const [environment] = useState(createRaiDemoEnvironment);
  const [query, setQuery] = useState(SAMPLE_QUERY);
  const [internalResult, setInternalResult] = useState<RaiExecutionResult | null>(null);
  const [whatsappResult, setWhatsappResult] = useState<RaiExecutionResult | null>(null);
  const [channelActive, setChannelActive] = useState(true);
  const [notice, setNotice] = useState('');

  const runInternal = async () => {
    setInternalResult(await environment.runInternalQuery(query));
  };

  const simulateWhatsApp = async () => {
    const reply = await environment.whatsapp.receive({ fromAccountId: RAI_DEMO_ACCOUNT_ID, text: query });
    setWhatsappResult(reply.response);
    setNotice(`Evento recebido no simulador; entrega externa: ${reply.delivery}.`);
  };

  const toggleBinding = () => {
    if (channelActive) {
      const revoked = environment.bindings.revoke(
        RAI_DEMO_ACCOUNT_ID,
        'whatsapp-simulated',
        RAI_DEMO_WHATSAPP_CHANNEL_ID,
      );
      setChannelActive(!revoked);
      setNotice(revoked ? 'Vínculo do canal simulado revogado.' : 'Não foi possível revogar este vínculo.');
      return;
    }

    environment.bindings.bind({
      accountId: RAI_DEMO_ACCOUNT_ID,
      tenantId: RAI_DEMO_TENANT_ID,
      channel: 'whatsapp-simulated',
      channelId: RAI_DEMO_WHATSAPP_CHANNEL_ID,
    });
    setChannelActive(true);
    setNotice('Vínculo de teste restabelecido localmente.');
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-900 sm:px-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="rounded-2xl bg-[#0B3259] p-6 text-white shadow-sm sm:p-8">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-200">RepresentaPRO · RAI-01</p>
          <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h1 className="text-2xl font-extrabold sm:text-3xl">Rai — prova de conceito</h1>
              <p className="mt-2 max-w-2xl text-sm text-slate-200">
                Mesmo motor de consulta, acessado pelo console interno e por um evento de WhatsApp simulado.
              </p>
            </div>
            <span className="w-fit rounded-full bg-amber-300 px-3 py-1.5 text-xs font-extrabold text-amber-950">
              LOCAL · DADOS FICTÍCIOS
            </span>
          </div>
          <p className="mt-4 text-xs text-slate-300">
            Sem Firebase, modelo de IA, credenciais, conexão oficial ou envio de mensagens externas.
            Fixture esperada: 2 pedidos pendentes nesta empresa fictícia; a segunda empresa fictícia tem 1.
          </p>
        </header>

        <section className="grid gap-3 sm:grid-cols-3" aria-label="Contexto simulado">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-semibold uppercase text-slate-400">Conta fictícia</p>
            <p className="mt-1 break-all font-mono text-sm">{RAI_DEMO_ACCOUNT_ID}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-semibold uppercase text-slate-400">Empresa fictícia</p>
            <p className="mt-1 break-all font-mono text-sm">{RAI_DEMO_TENANT_ID}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-semibold uppercase text-slate-400">Vínculo do canal simulado</p>
            <div className="mt-1 flex items-center justify-between gap-2">
              <span className={`text-sm font-bold ${channelActive ? 'text-emerald-700' : 'text-red-700'}`}>
                {channelActive ? 'Ativo' : 'Revogado'}
              </span>
              <button
                type="button"
                onClick={toggleBinding}
                className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-bold hover:bg-slate-50"
              >
                {channelActive ? 'Revogar' : 'Vincular novamente'}
              </button>
            </div>
            <p className="mt-1 break-all font-mono text-[10px] text-slate-400">{RAI_DEMO_WHATSAPP_CHANNEL_ID}</p>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <label htmlFor="rai-query" className="block text-sm font-bold text-slate-800">
            Consulta de demonstração
          </label>
          <p className="mt-1 text-xs text-slate-500">Única consulta habilitada: quantidade de pedidos pendentes.</p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input
              id="rai-query"
              value={query}
              maxLength={240}
              onChange={(event) => setQuery(event.target.value)}
              className="min-h-11 min-w-0 flex-1 rounded-lg border border-slate-300 px-3 text-sm focus:border-emerald-600 focus:outline-none"
              placeholder={SAMPLE_QUERY}
            />
            <button
              type="button"
              onClick={() => void runInternal()}
              className="min-h-11 rounded-lg bg-[#0B3259] px-4 text-sm font-bold text-white hover:bg-[#164570]"
            >
              Consultar no console
            </button>
            <button
              type="button"
              onClick={() => void simulateWhatsApp()}
              className="min-h-11 rounded-lg bg-emerald-700 px-4 text-sm font-bold text-white hover:bg-emerald-800"
            >
              Simular WhatsApp
            </button>
          </div>
          {notice && <p className="mt-3 text-xs text-slate-500" role="status">{notice}</p>}
        </section>

        <section className="grid gap-3 md:grid-cols-2" aria-label="Resultados das interfaces">
          <ResultCard title="Console interno" result={internalResult} />
          <ResultCard title="Adaptador WhatsApp simulado" result={whatsappResult} />
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-bold text-slate-800">Auditoria local, sem conteúdo da conversa</h2>
          <p className="mt-1 text-xs text-slate-500">
            Eventos registram canal, resultado e intenção. Texto, conta e identificador do canal não são gravados.
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-400">
                <tr><th className="py-2 pr-3">Horário</th><th className="py-2 pr-3">Canal</th><th className="py-2 pr-3">Resultado</th><th className="py-2">Intenção</th></tr>
              </thead>
              <tbody>
                {environment.audit.events.slice().reverse().map((event, index) => (
                  <tr key={`${event.occurredAt}-${index}`} className="border-b border-slate-100 last:border-0">
                    <td className="py-2 pr-3 font-mono text-slate-500">{new Date(event.occurredAt).toLocaleTimeString()}</td>
                    <td className="py-2 pr-3">{event.channel}</td>
                    <td className="py-2 pr-3">{event.outcome}</td>
                    <td className="py-2">{event.intent || '—'}</td>
                  </tr>
                ))}
                {environment.audit.events.length === 0 && (
                  <tr><td colSpan={4} className="py-3 text-slate-400">Nenhuma consulta executada nesta sessão.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <footer className="rounded-xl bg-slate-100 p-4 text-xs leading-relaxed text-slate-600">
          A interface está disponível apenas com Vite em modo desenvolvimento, usando <code>?rai-poc=1</code>.
          O vínculo é volátil e local; identidade de webhook, persistência, API oficial do WhatsApp e autenticação real
          continuam pendentes de revisão e implementação próprias.
          <span className="sr-only">Canal interno: {RAI_DEMO_INTERNAL_CHANNEL_ID}.</span>
        </footer>
      </div>
    </main>
  );
}
