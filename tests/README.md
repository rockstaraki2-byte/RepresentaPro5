# Simulação fiscal local de revenda própria

O simulador é habilitado somente em desenvolvimento com `VITE_FISCAL_SIMULATION=true` e projeto `demo-millenium-fiscal`. O servidor exige Auth e Firestore Emulators em `127.0.0.1:9099` e `127.0.0.1:8080`; no modo fiscal, as rotas de e-mail, PDF, Gemini, leitura de CNPJ e rascunho por texto ficam bloqueadas. O adaptador de simulação grava apenas uma referência `SIM-…` fictícia no emulador.

Rode `npm run test:fiscal-simulation` para os 14 cenários de API, autorização, idempotência e conciliação. Para o smoke test em Chromium, rode `npm run test:fiscal-simulation-browser`; o script cria apenas conta e pedido sintéticos no emulador, inicia o servidor local e restringe as requisições do navegador a localhost. A liberação de operador usada nos testes é `fiscal_demo_operators/{uid}` com `enabled: true` e `empresaRepresentacaoId` igual ao tenant da conta. Nenhuma regra ou dado de produção é alterado.
