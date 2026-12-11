import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import './index.css';

const root = createRoot(document.getElementById('root')!);
const isRaiPoCMode = import.meta.env.DEV
  && new URLSearchParams(window.location.search).get('rai-poc') === '1';
const isFiscalSimulationMode = import.meta.env.DEV
  && import.meta.env.VITE_FISCAL_SIMULATION === 'true';

if (isRaiPoCMode) {
  void import('./rai/RaiPoCHarness').then(({ default: RaiPoCHarness }) => {
    root.render(
      <StrictMode>
        <RaiPoCHarness />
      </StrictMode>,
    );
  });
} else {
  void import('./App').then(({ default: App }) => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  });
}

// Register Service Worker for PWA support
if (!isRaiPoCMode && !isFiscalSimulationMode && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then((reg) => {
        console.log('Service Worker registrado com sucesso no escopo:', reg.scope);
      })
      .catch((err) => {
        console.error('Erro ao registrar Service Worker:', err);
      });
  });
}
