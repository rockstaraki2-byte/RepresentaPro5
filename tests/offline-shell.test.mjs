import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';

const serviceWorker = await readFile('dist/sw.js', 'utf8');
const indexHtml = await readFile('dist/index.html', 'utf8');
const manifest = JSON.parse(await readFile('dist/.vite/manifest.json', 'utf8'));
const buildAssets = serviceWorker.match(/const BUILD_ASSETS = (\[[^\n]*\]);/);

assert.ok(buildAssets, 'o service worker precisa receber o manifesto do build');
const precache = new Set(JSON.parse(buildAssets[1]));
const manifestEntries = Object.entries(manifest);
const entryKeyFor = (source) => manifestEntries.find(([, entry]) => entry.src === source)?.[0];
const appEntryKey = entryKeyFor('src/App.tsx')
  || (manifest['index.html']?.dynamicImports || []).find((key) => manifest[key]?.name === 'App');
assert.ok(appEntryKey, 'o manifesto precisa conter o entry do App');
const appEntry = manifest[appEntryKey];
const loginEntryKey = (appEntry.dynamicImports || [])
  .find((key) => manifest[key]?.src === 'src/components/LoginScreen.tsx');
assert.ok(loginEntryKey, 'o App precisa declarar a tela inicial de login');

const startupAssets = new Set();
const visitedEntries = new Set();
function collectStartupAssets(entryKey) {
  if (visitedEntries.has(entryKey)) return;
  visitedEntries.add(entryKey);
  const entry = manifest[entryKey];
  assert.ok(entry, 'entrada do manifesto ausente: ' + entryKey);
  for (const importedKey of entry.imports || []) collectStartupAssets(importedKey);
  for (const file of [entry.file, ...(entry.css || []), ...(entry.assets || [])]) {
    if (file?.startsWith('assets/')) startupAssets.add('/' + file);
  }
}
[appEntryKey, loginEntryKey].forEach(collectStartupAssets);

assert.ok(precache.size > 0, 'o manifesto offline não pode ficar vazio');
assert.ok([...precache].some((asset) => asset.endsWith('.js')), 'o shell precisa pré-carregar JavaScript');
assert.ok([...precache].some((asset) => asset.endsWith('.css')), 'o shell precisa pré-carregar CSS');
const shellAssets = [...indexHtml.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]);
for (const asset of shellAssets) assert.ok(precache.has(asset), 'o asset inicial ' + asset + ' precisa estar no precache');
for (const asset of startupAssets) assert.ok(precache.has(asset), 'o módulo inicial ' + asset + ' precisa estar no precache');

const expectedPrecache = new Set([...shellAssets, ...startupAssets]);
assert.deepEqual(
  [...precache].sort(),
  [...expectedPrecache].sort(),
  'o precache deve incluir shell, App e login sem incluir todas as telas sob demanda',
);

const lazyEntryKey = (appEntry.dynamicImports || []).find((key) =>
  manifest[key]?.src !== 'src/components/LoginScreen.tsx'
  && !precache.has('/' + manifest[key]?.file));
assert.ok(lazyEntryKey, 'outras telas do App devem continuar sob demanda');
assert.ok(serviceWorker.includes('if (!isPrecached && !isStaticAsset) return'), 'recursos solicitados devem continuar elegíveis ao cache durante o uso');
assert.ok(serviceWorker.includes('await cache.put(request, response.clone())'), 'recursos solicitados devem ser guardados para acesso offline posterior');
assert.ok(serviceWorker.includes("'/index.html'"), 'o fallback de navegação precisa guardar index.html');
assert.equal(precache.has('/server.cjs'), false, 'o bundle do servidor nunca deve ser armazenado no cache do app');

const cacheName = serviceWorker.match(/const CACHE_NAME = '([^']+)'/)?.[1];
assert.ok(cacheName, 'o service worker precisa ter um nome de cache versionado');
const cachesByName = new Map([
  ['representapro-cache-before-update', new Map([['/index.html', new Response('stale shell')]])],
]);
const listeners = new Map();
let skipWaitingCalls = 0;
let clientClaimCalls = 0;
let offlineNetworkRequests = 0;

const cacheKey = (request) => {
  const raw = typeof request === 'string' ? request : request.url;
  return raw.startsWith('http') ? new URL(raw).pathname : raw;
};
const cacheFor = (name) => {
  if (!cachesByName.has(name)) cachesByName.set(name, new Map());
  const entries = cachesByName.get(name);
  return {
    async addAll(requests) {
      for (const request of requests) {
        const key = cacheKey(request);
        const filePath = key === '/' || key === '/index.html'
          ? path.join('dist', 'index.html')
          : path.join('dist', key.replace(/^\//, ''));
        entries.set(key, new Response(await readFile(filePath)));
      }
    },
    async match(request) { return entries.get(cacheKey(request))?.clone(); },
    async put(request, response) { entries.set(cacheKey(request), response.clone()); },
  };
};
const cacheStorage = {
  async open(name) { return cacheFor(name); },
  async keys() { return [...cachesByName.keys()]; },
  async delete(name) { return cachesByName.delete(name); },
  async match(request) {
    for (const name of [...cachesByName.keys()].reverse()) {
      const response = await cacheFor(name).match(request);
      if (response) return response;
    }
    return undefined;
  },
};
const self = {
  location: { origin: 'https://offline.test' },
  clients: { async claim() { clientClaimCalls += 1; } },
  async skipWaiting() { skipWaitingCalls += 1; },
  addEventListener(type, listener) { listeners.set(type, listener); },
};
vm.runInNewContext(serviceWorker, {
  self,
  caches: cacheStorage,
  URL,
  Response,
  fetch: async () => {
    offlineNetworkRequests += 1;
    throw new Error('offline test network');
  },
});

let installPromise;
listeners.get('install')({ waitUntil(promise) { installPromise = promise; } });
await installPromise;
assert.equal(skipWaitingCalls, 1, 'a nova versão deve instalar e aguardar ativação');
const updatedCache = cachesByName.get(cacheName);
assert.ok(updatedCache?.has('/' + appEntry.file), 'o App deve estar no cache novo');
assert.ok(updatedCache?.has('/' + manifest[loginEntryKey].file), 'a tela inicial de login deve estar no cache novo');

let activatePromise;
listeners.get('activate')({ waitUntil(promise) { activatePromise = promise; } });
await activatePromise;
assert.equal(cachesByName.has('representapro-cache-before-update'), false, 'a ativação deve remover o cache antigo');
assert.equal(clientClaimCalls, 1, 'a versão nova deve assumir as páginas abertas');

async function requestOffline(request) {
  let responsePromise;
  listeners.get('fetch')({
    request,
    respondWith(promise) { responsePromise = Promise.resolve(promise); },
  });
  assert.ok(responsePromise, 'a rota ' + request.url + ' deve ser atendida pelo cache offline');
  const response = await responsePromise;
  assert.equal(response.status, 200, 'a rota ' + request.url + ' deve abrir sem rede');
  return response;
}

const offlineShell = await requestOffline({
  method: 'GET',
  mode: 'navigate',
  destination: 'document',
  url: 'https://offline.test/?demo=1',
});
assert.equal(await offlineShell.text(), indexHtml, 'a navegação da demo fictícia deve usar o shell recém-atualizado');

const mainScript = shellAssets.find((asset) => asset.endsWith('.js'));
for (const asset of [mainScript, '/' + appEntry.file, '/' + manifest[loginEntryKey].file]) {
  await requestOffline({
    method: 'GET',
    mode: 'cors',
    destination: 'script',
    url: 'https://offline.test' + asset,
  });
}
assert.equal(offlineNetworkRequests, 1, 'a abertura deve funcionar sem chamadas a serviços externos');

console.log('Abertura offline após atualização validada: ' + precache.size + ' arquivos iniciais; App e LoginScreen no cache novo.');
