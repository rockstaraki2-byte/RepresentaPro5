import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { build } from 'esbuild';
import { test } from 'node:test';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

test('server PDF and email API entrypoints bundle and load with Node ESM imports', async () => {
  const outputDir = await mkdtemp(join(process.cwd(), '.tmp-order-email-api-'));
  try {
    await build({
      entryPoints: {
        pdf: resolve('api/email/pdf.ts'),
        send: resolve('api/email/send.ts'),
      },
      outdir: outputDir,
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      target: 'node24',
      outExtension: { '.js': '.mjs' },
    });

    const [pdfRoute, emailRoute] = await Promise.all([
      import(pathToFileURL(join(outputDir, 'pdf.mjs')).href),
      import(pathToFileURL(join(outputDir, 'send.mjs')).href),
    ]);

    assert.equal(typeof pdfRoute.default, 'function');
    assert.equal(typeof emailRoute.default, 'function');

    const handlerCases = [
      [pdfRoute.default, { orderId: 'fixture-order' }],
      [emailRoute.default, { orderId: 'fixture-order', recipientType: 'cliente', subject: 'Teste', body: 'Pedido fictício' }],
    ];
    for (const [handler, body] of handlerCases) {
      const response = {
        statusCode: 200,
        headers: {},
        body: '',
        setHeader(name, value) { this.headers[name] = value; },
        end(body) { this.body = body; },
      };
      await handler({ method: 'POST', headers: {}, body }, response);
      assert.equal(response.statusCode, 401);
      assert.match(response.body, /Entre novamente|sessão/i);
    }
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});
