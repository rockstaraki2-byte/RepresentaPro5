import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const distDir = path.resolve('dist');
const templatePath = path.resolve('public/sw.js');
const outputPath = path.join(distDir, 'sw.js');
const html = await readFile(path.join(distDir, 'index.html'), 'utf8');
const htmlAssets = [...new Set(
  [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]),
)].sort();
if (!htmlAssets.some((asset) => asset.endsWith('.js')) || !htmlAssets.some((asset) => asset.endsWith('.css'))) {
  throw new Error('Não encontrei o JavaScript e o CSS iniciais do app em dist/index.html.');
}

const manifest = JSON.parse(await readFile(path.join(distDir, '.vite', 'manifest.json'), 'utf8'));
const findEntryKey = (source) => Object.entries(manifest)
  .find(([, entry]) => entry.src === source)?.[0];
const appEntryKey = findEntryKey('src/App.tsx')
  || (manifest['index.html']?.dynamicImports || []).find((key) => manifest[key]?.name === 'App');
if (!appEntryKey) throw new Error('Não encontrei src/App.tsx no manifesto do build.');

const appEntry = manifest[appEntryKey];
const loginEntryKey = (appEntry.dynamicImports || [])
  .find((key) => manifest[key]?.src === 'src/components/LoginScreen.tsx');
if (!loginEntryKey) throw new Error('Não encontrei LoginScreen entre os módulos iniciais do App.');

const startupAssets = new Set();
const visitedEntries = new Set();
function collectStartupAssets(entryKey) {
  if (visitedEntries.has(entryKey)) return;
  visitedEntries.add(entryKey);

  const entry = manifest[entryKey];
  if (!entry) throw new Error(`Entrada ausente no manifesto: ${entryKey}`);
  for (const importedKey of entry.imports || []) collectStartupAssets(importedKey);
  for (const file of [entry.file, ...(entry.css || []), ...(entry.assets || [])]) {
    if (file?.startsWith('assets/')) startupAssets.add(`/${file}`);
  }
}
[appEntryKey, loginEntryKey].forEach(collectStartupAssets);

const buildAssets = [...new Set([...htmlAssets, ...startupAssets])].sort();
const template = await readFile(templatePath, 'utf8');
const marker = 'const BUILD_ASSETS = []; // INJECT_BUILD_ASSETS';
if (!template.includes(marker)) throw new Error('Marcador do precache não encontrado em public/sw.js.');

const allAssets = ['/','/index.html','/manifest.json','/representapro-icon.svg', ...buildAssets];
const buildId = createHash('sha256').update(allAssets.join('\n')).digest('hex').slice(0, 12);
const serviceWorker = template
  .replace("const CACHE_NAME = 'representapro-cache-dev';", `const CACHE_NAME = 'representapro-cache-${buildId}';`)
  .replace(marker, `const BUILD_ASSETS = ${JSON.stringify(buildAssets)};`);

await writeFile(outputPath, serviceWorker);
console.log(`Service worker preparado: ${buildAssets.length} arquivos iniciais pré-carregados, incluindo App e LoginScreen; telas adicionais serão guardadas ao serem acessadas.`);
