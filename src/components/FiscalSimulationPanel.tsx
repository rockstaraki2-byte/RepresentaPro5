import { useEffect, useState } from 'react';
import { auth } from '../firebase';
import { RESALE, type FiscalSimulation } from '../fiscalSimulation';
import { Pedido } from '../types';

export default function FiscalSimulationPanel({ order }: { order: Pedido }) {
  const [record, setRecord] = useState<FiscalSimulation | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = `/api/fiscal-demo/pedidos/${encodeURIComponent(order.id)}`;

  async function request(url: string, method = 'GET') {
    const user = auth.currentUser;
    if (!user) throw new Error('Entre com a conta de operador fiscal do emulador.');
    const token = await user.getIdToken();
    return fetch(url, { method, headers: { Authorization: `Bearer ${token}` } });
  }

  useEffect(() => {
    const controller = new AbortController();
    void request(path).then(async (response) => {
      if (!response.ok) throw new Error('Falha ao consultar a simulação fiscal local.');
      const result = await response.json() as FiscalSimulation | null;
      if (controller.signal.aborted) return;
      setRecord(result);
      setReady(true);
      setError('');
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Falha ao consultar a simulação.');
    });
    return () => controller.abort();
  }, [path]);

  async function run(action: 'simulate' | 'simulate-unknown' | 'reconcile') {
    setBusy(true);
    setError('');
    try {
      const response = await request(`${path}/${action}`, 'POST');
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(payload.error || 'Falha na API da simulação fiscal.');
      }
      setRecord(await response.json() as FiscalSimulation);
      setReady(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Falha na simulação.');
    } finally {
      setBusy(false);
    }
  }

  const approved = order.operationType === RESALE && order.status === 'Aprovado';
  const buttonClass = 'rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold disabled:cursor-wait disabled:opacity-50';
  return (
    <section aria-label="Simulação fiscal local" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <h5 className="font-bold">Simulação fiscal de revenda própria</h5>
      <p className="text-xs text-slate-600">Emulador local, dados fictícios e adaptador sem integração externa.</p>
      {record?.state === 'simulado' && <p role="status">Simulado · {record.reference} · versão {record.orderVersion}</p>}
      {record?.state === 'resultado_desconhecido' && <p role="status">Resultado desconhecido. Conciliação obrigatória antes de repetir.</p>}
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      {!ready && !error && <p className="text-xs text-slate-500">Consultando o emulador…</p>}
      {ready && !record && !approved && <p className="text-xs">Aguardando aprovação do pedido.</p>}
      {ready && record?.state === 'resultado_desconhecido' && (
        <button className={buttonClass} disabled={busy} onClick={() => void run('reconcile')}>Conciliar simulação</button>
      )}
      {ready && approved && !record && (
        <div className="flex flex-wrap gap-2">
          <button className={buttonClass} disabled={busy} onClick={() => void run('simulate')}>Simular pedido</button>
          <button className={buttonClass} disabled={busy} onClick={() => void run('simulate-unknown')}>Testar resultado desconhecido</button>
        </div>
      )}
    </section>
  );
}
