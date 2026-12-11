import express from 'express';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';
import { handleOrderTextDraftRequest } from './src/orderTextDraftApi';
import { handleOrderEmailSendRequest } from './api/email/send';
import { handleOrderEmailPdfRequest } from './api/email/pdf';
import { AUTH_EMULATOR_HOST, FIRESTORE_EMULATOR_HOST } from './src/fiscalSimulation';

dotenv.config();

async function startServer() {
  const app = express();
  const isFiscalSimulationMode = () => process.env.NODE_ENV === 'development'
    && process.env.VITE_FISCAL_SIMULATION === 'true';
  const blockExternalApisDuringFiscalSimulation = (_req: any, res: any, next: any) =>
    isFiscalSimulationMode() ? res.sendStatus(404) : next();

  // Parse this endpoint under its own effective byte cap before the general
  // development parser, which accepts larger payloads for unrelated routes.
  const orderEmailJsonParser = express.json({ limit: '32kb' });
  const parseOrderEmailRequest = (req: any, res: any, next: any) => {
    orderEmailJsonParser(req, res, (error) => {
      if (!error) return next();
      if (error.status === 413 || error.type === 'entity.too.large') return res.status(413).json({ error: 'A solicitação excede o limite seguro permitido.' });
      return res.status(400).json({ error: 'Não foi possível ler os dados do envio.' });
    });
  };
  app.post('/api/email/send', blockExternalApisDuringFiscalSimulation, parseOrderEmailRequest, handleOrderEmailSendRequest);
  app.post('/api/email/pdf', blockExternalApisDuringFiscalSimulation, parseOrderEmailRequest, handleOrderEmailPdfRequest);

  app.use('/api/fiscal-demo', async (req, res, next) => {
    const enabled = process.env.NODE_ENV === 'development'
      && !process.env.VERCEL
      && process.env.VITE_FISCAL_SIMULATION === 'true'
      && process.env.FIREBASE_AUTH_EMULATOR_HOST === AUTH_EMULATOR_HOST
      && process.env.FIRESTORE_EMULATOR_HOST === FIRESTORE_EMULATOR_HOST;
    if (!enabled) return res.sendStatus(404);
    try {
      const { default: fiscalRouter } = await import('./src/server/fiscal/api');
      return fiscalRouter(req, res, next);
    } catch (error) {
      return next(error);
    }
  });

  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ limit: '50mb', extended: true }));

  // Lazy-loaded Gemini Client helper
  let aiClient: GoogleGenAI | null = null;
  function getGeminiClient(): GoogleGenAI {
    if (!aiClient) {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        throw new Error('GEMINI_API_KEY environment variable is required but was not found.');
      }
      aiClient = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
    }
    return aiClient;
  }

  // --- API Endpoints ---

  // Main Gemini endpoint for writing assistance and content generation
  app.post('/api/gemini/generate', blockExternalApisDuringFiscalSimulation, async (req, res) => {
    try {
      const { prompt, systemInstruction, temperature, responseMimeType, responseSchema } = req.body;
      
      if (!prompt) {
        return res.status(400).json({ error: 'Prompt is required' });
      }

      const ai = getGeminiClient();

      // Configure generation parameters
      const config: any = {
        systemInstruction: systemInstruction || "You are a helpful, creative literary writing assistant.",
        temperature: temperature !== undefined ? temperature : 0.7,
      };

      if (responseMimeType) {
        config.responseMimeType = responseMimeType;
      }
      if (responseSchema) {
        config.responseSchema = responseSchema;
      }

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-flash',
        contents: prompt,
        config,
      });

      const text = response.text;
      return res.json({ text });
    } catch (error: any) {
      console.error('Gemini API Error:', error);
      return res.status(500).json({ 
        error: error.message || 'An error occurred during content generation.' 
      });
    }
  });

  // Convert pasted WhatsApp order text into a reviewable draft. This endpoint
  // never writes an order; the user must review and save it in the normal form.
  app.post('/api/orders/parse-text', blockExternalApisDuringFiscalSimulation, async (req, res) => {
    const result = await handleOrderTextDraftRequest(req.header('authorization') || '', req.body?.text);
    return res.status(result.status).json(result.body);
  });

  // Proxy CNPJ queries directly to BrasilAPI (Receita Federal)
  app.get('/api/cnpj/:cnpj', blockExternalApisDuringFiscalSimulation, async (req, res) => {
    try {
      const cnpj = req.params.cnpj.replace(/\D/g, '');
      if (cnpj.length !== 14) {
        return res.status(400).json({ error: 'CNPJ inválido. Deve conter exatamente 14 dígitos.' });
      }

      console.log(`Buscando CNPJ: ${cnpj} no BrasilAPI...`);
      const response = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`);
      
      if (!response.ok) {
        throw new Error(`BrasilAPI retornou status ${response.status}`);
      }

      const data = await response.json();
      const mapped = {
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
        cnae_fiscal_descricao: data.cnae_fiscal_descricao || ''
      };
      return res.json(mapped);
    } catch (error: any) {
      console.warn('Erro ao consultar CNPJ no BrasilAPI, tentando backup:', error.message);
      
      // Fallback API: CNPJ.ws
      try {
        const cnpj = req.params.cnpj.replace(/\D/g, '');
        const backupResponse = await fetch(`https://publica.cnpj.ws/cnpj/${cnpj}`);
        if (backupResponse.ok) {
          const backupData = await backupResponse.json();
          // Map to BrasilAPI-like structure so the frontend can read it transparently
          const mapped = {
            cnpj: backupData.cnpj,
            razao_social: backupData.razao_social,
            nome_fantasia: backupData.estabelecimento.nome_fantasia || backupData.razao_social,
            telefone1: (backupData.estabelecimento.ddd1 && backupData.estabelecimento.telefone1) 
              ? `${backupData.estabelecimento.ddd1}${backupData.estabelecimento.telefone1}` 
              : '',
            email: backupData.estabelecimento.email || '',
            logradouro: backupData.estabelecimento.logradouro || '',
            numero: backupData.estabelecimento.numero || '',
            bairro: backupData.estabelecimento.bairro || '',
            municipio: backupData.estabelecimento.cidade?.nome || '',
            uf: backupData.estabelecimento.estado?.sigla || '',
            cnae_fiscal_descricao: backupData.estabelecimento.atividade_principal?.descricao || ''
          };
          console.log('CNPJ retornado com sucesso da API de Backup.');
          return res.json(mapped);
        }
      } catch (backupError: any) {
        console.error('Erro no backup CNPJ:', backupError.message);
      }

      return res.status(500).json({ 
        error: 'Erro ao buscar o CNPJ na Receita Federal. Por favor, verifique o número ou tente preencher manualmente.' 
      });
    }
  });

  // --- Serve Frontend ---
  
  if (process.env.NODE_ENV === 'production') {
    // Serve static files from the built dist/ directory
    app.use(express.static(path.resolve(process.cwd(), 'dist')));
    
    // Fallback to index.html for Single Page Applications (SPA)
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(process.cwd(), 'dist', 'index.html'));
    });
  } else {
    // Vite Dev Server middleware mode
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });

    app.use(vite.middlewares);

    app.get('*', async (req, res, next) => {
      const url = req.originalUrl;
      try {
        let template = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
        // Apply Vite HTML transforms (injects HMR client if enabled, styling, etc.)
        template = await vite.transformIndexHtml(url, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (error) {
        vite.ssrFixStacktrace(error as Error);
        next(error);
      }
    });
  }

  const port = 3000;
  const fiscalDemo = process.env.NODE_ENV === 'development'
    && process.env.VITE_FISCAL_SIMULATION === 'true';
  const host = fiscalDemo ? '127.0.0.1' : '0.0.0.0';
  app.listen(port, host, () => {
    console.log(`Server is running at http://${host}:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start full-stack server:', err);
  process.exit(1);
});
