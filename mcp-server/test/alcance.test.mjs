/* Pruebas de alcance: con un token OAuth de solo lectura el servidor no expone
   la herramienta de guardar, y la sesión de la cuenta sigue viendo las cuatro. */

import test from 'node:test';
import assert from 'node:assert/strict';

import { crearHandler } from '../src/lambda.mjs';
import { crearBackendFalso } from './ayudas/backend-falso.mjs';
import { ALCANCE_ESCRITURA, ALCANCE_LECTURA } from '../src/oauth/constantes.mjs';

const SESION = JSON.stringify({ '__Host-amplifygen3.session_token': { value: 'sesion-de-prueba' } });
const EMISOR = 'https://mcp.invalido';

function evento({ metodo = 'POST', ruta = '/', token, cuerpo, headers = {} } = {}) {
  const cabeceras = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers };
  if (token) cabeceras.authorization = `Bearer ${token}`;
  return {
    version: '2.0',
    rawPath: ruta,
    rawQueryString: '',
    headers: cabeceras,
    requestContext: { http: { method: metodo, path: ruta }, domainName: 'mcp.invalido' },
    body: cuerpo === undefined ? null : typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo),
    isBase64Encoded: false,
  };
}

function mensaje(salida) {
  const tipo = String(salida.headers['content-type'] || '');
  if (!tipo.includes('text/event-stream')) return JSON.parse(salida.body);
  const eventos = salida.body
    .split('\n\n')
    .map((bloque) => bloque.trim())
    .filter(Boolean)
    .map((bloque) =>
      bloque
        .split('\n')
        .filter((linea) => linea.startsWith('data:'))
        .map((linea) => linea.slice(5).trim())
        .join('')
    )
    .filter(Boolean)
    .map((dato) => JSON.parse(dato));
  return eventos.filter((e) => e.result || e.error).at(-1);
}

function config(extra = {}) {
  return {
    backendUrl: 'https://backend.invalido',
    publishableKey: 'clave',
    zona: 'America/Argentina/Buenos_Aires',
    oauthTabla: 'tabla-de-prueba',
    oauthClaveKms: 'clave-kms-de-prueba',
    oauthIssuer: EMISOR,
    oauthCacheMs: 30000,
    ...extra,
  };
}

function handlerCon({ accesos }) {
  const oauth = {
    atender: async () => null,
    resolverAcceso: async (token) => accesos[token] || null,
  };
  return crearHandler({
    obtenerConfig: () => config(),
    crearBackend: () => crearBackendFalso(),
    crearOauth: () => oauth,
  });
}

async function listar(handler, token) {
  const init = await handler(
    evento({
      token,
      cuerpo: {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } },
      },
    })
  );
  assert.equal(init.statusCode, 200);
  const lista = await handler(
    evento({ token, cuerpo: { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} } })
  );
  const respuesta = mensaje(lista);
  return (respuesta.result?.tools || []).map((t) => t.name);
}

test('un token de solo lectura no expone las herramientas que escriben', async () => {
  const handler = handlerCon({
    accesos: { 'mdat_lectura': { alcance: [ALCANCE_LECTURA], sesion: SESION } },
  });
  const nombres = await listar(handler, 'mdat_lectura');
  assert.equal(nombres.length, 3);
  assert.ok(!nombres.includes('guardar_medicion'));
  assert.ok(!nombres.includes('cambiar_recordatorio'));
  assert.ok(nombres.includes('leer_mediciones'));
  assert.ok(nombres.includes('resumen'));
  assert.ok(nombres.includes('estado_recordatorio'));
});

test('un token de lectura y escritura ve las cinco herramientas', async () => {
  const handler = handlerCon({
    accesos: { 'mdat_total': { alcance: [ALCANCE_LECTURA, ALCANCE_ESCRITURA], sesion: SESION } },
  });
  const nombres = await listar(handler, 'mdat_total');
  assert.equal(nombres.length, 5);
  assert.ok(nombres.includes('guardar_medicion'));
  assert.ok(nombres.includes('cambiar_recordatorio'));
});

test('la sesión de la cuenta sigue viendo las cinco herramientas', async () => {
  const handler = handlerCon({ accesos: {} });
  const nombres = await listar(handler, SESION);
  assert.equal(nombres.length, 5);
});

test('un token OAuth inválido devuelve 401 y dice dónde autorizarse', async () => {
  const handler = handlerCon({ accesos: {} });
  const salida = await handler(evento({ token: 'mdat_vencido', cuerpo: { jsonrpc: '2.0', id: 1, method: 'tools/list' } }));
  assert.equal(salida.statusCode, 401);
  assert.match(salida.headers['www-authenticate'], /resource_metadata="https:\/\/mcp\.invalido\/\.well-known\/oauth-protected-resource"/);
});

test('sin credencial el 401 también apunta al descubrimiento', async () => {
  const handler = handlerCon({ accesos: {} });
  const salida = await handler(evento({ cuerpo: { jsonrpc: '2.0', id: 1, method: 'tools/list' } }));
  assert.equal(salida.statusCode, 401);
  assert.ok(salida.headers['www-authenticate']);
  assert.match(salida.headers['www-authenticate'], /resource_metadata=/);
  /* La Function URL renombra el header, así que el dato también va en el
     cuerpo: sin eso, el primer pedido de un conector no encuentra cómo
     autorizarse. */
  assert.match(JSON.parse(salida.body).resource_metadata, /\/\.well-known\/oauth-protected-resource$/);
});

test('sin OAuth configurado el servidor sigue igual y no atiende /authorize', async () => {
  const handler = crearHandler({
    obtenerConfig: () => config({ oauthTabla: '', oauthClaveKms: '', oauthIssuer: '' }),
    crearBackend: () => crearBackendFalso(),
    crearOauth: ({ config }) =>
      config.oauthTabla && config.oauthClaveKms && config.oauthIssuer
        ? { atender: async () => ({ statusCode: 200, headers: {}, body: 'no debería llegar acá' }), resolverAcceso: async () => null }
        : null,
  });
  const salida = await handler(evento({ metodo: 'GET', ruta: '/authorize' }));
  assert.equal(salida.statusCode, 405);
  assert.equal(salida.headers['www-authenticate'], undefined);
});
