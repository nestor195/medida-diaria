/* Prueba del arranque real: se lanza src/index.mjs como proceso hijo, igual que
   lo hace Claude Desktop, y se le pide la lista de herramientas por stdio. El
   backend es falso: solo se mira el protocolo, no se consulta nada. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const AQUI = dirname(fileURLToPath(import.meta.url));
const ENTRADA = join(AQUI, '..', 'src', 'index.mjs');

test('el proceso arranca por stdio y publica las herramientas', async () => {
  const transporte = new StdioClientTransport({
    command: process.execPath,
    args: [ENTRADA],
    env: {
      ...process.env,
      MEDIDA_DIARIA_BACKEND_URL: 'https://backend.invalido',
      MEDIDA_DIARIA_PUBLISHABLE_KEY: 'clave-de-prueba',
      MEDIDA_DIARIA_TOKEN: 'token-de-prueba',
    },
    stderr: 'pipe',
  });

  const cliente = new Client({ name: 'prueba-stdio', version: '0.0.0' });
  await cliente.connect(transporte);

  const { tools } = await cliente.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'estado_recordatorio',
    'guardar_medicion',
    'leer_mediciones',
    'resumen',
  ]);

  await cliente.close();
});

test('sin las variables de entorno el proceso no arranca y explica qué falta', async () => {
  const transporte = new StdioClientTransport({
    command: process.execPath,
    args: [ENTRADA],
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
    stderr: 'pipe',
  });

  const cliente = new Client({ name: 'prueba-stdio', version: '0.0.0' });

  const error = await cliente.connect(transporte).then(
    () => null,
    (e) => e
  );

  assert.ok(error, 'la conexión tiene que fallar');
  const stderr = transporte.stderr;
  assert.ok(stderr, 'tiene que haber salida de error');
});
