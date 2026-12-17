/* Prueba del handler HTTP de la función: se le pasan eventos de Function URL
   armados a mano, con un backend simulado. No hay red ni cuenta de nadie. */

import test from 'node:test';
import assert from 'node:assert/strict';

import { crearHandler, credencialDelPedido } from '../src/lambda.mjs';
import { crearBackendFalso } from './ayudas/backend-falso.mjs';

const CONFIG = {
  backendUrl: 'https://backend.invalido',
  publishableKey: 'clave-de-prueba',
  zona: 'America/Argentina/Buenos_Aires',
};

const MEDICIONES = [
  { id: 1, tipo_id: 'presion', valor: 120, valor2: 80, pulso: 68, unidad: 'mmHg', fecha_hora: '2026-12-12T11:00:00.000Z', observacion: null, created_at: '2026-12-12T11:00:00.000Z' },
];

function evento({ metodo = 'POST', ruta = '/', token, cuerpo, headers = {} } = {}) {
  const cabeceras = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers };
  if (token) cabeceras.authorization = `Bearer ${token}`;

  return {
    version: '2.0',
    rawPath: ruta,
    rawQueryString: '',
    headers: cabeceras,
    requestContext: { http: { method: metodo, path: ruta }, domainName: 'abc.lambda-url.us-east-1.on.aws' },
    body: cuerpo === undefined ? null : typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo),
    isBase64Encoded: false,
  };
}

/* Un cliente MCP de 2025 pide JSON y SSE a la vez, así que la respuesta del
   POST puede venir como un stream SSE con el mensaje adentro. En una Function
   URL el cuerpo llega completo igual: se lee y se busca el mensaje. */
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

  const conResultado = eventos.filter((e) => e.result || e.error);
  assert.ok(conResultado.length, 'el stream tiene que traer un mensaje con result o error');
  return conResultado.at(-1);
}

function pedidoInicial(id = 1) {
  return {
    jsonrpc: '2.0',
    id,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'prueba-lambda', version: '0.0.0' },
    },
  };
}

function handlerDePrueba(datos = { mediciones: MEDICIONES, push_subscriptions: [] }) {
  const backend = crearBackendFalso(datos);
  const handler = crearHandler({
    obtenerConfig: () => CONFIG,
    crearBackend: () => backend,
  });
  return { handler, backend };
}

test('sin Authorization contesta 401 y no toca la base', async () => {
  let llamado = false;
  const handler = crearHandler({
    obtenerConfig: () => CONFIG,
    crearBackend: () => {
      llamado = true;
      return crearBackendFalso();
    },
  });

  const salida = await handler(evento({ cuerpo: pedidoInicial() }));

  assert.equal(salida.statusCode, 401);
  assert.match(JSON.parse(salida.body).error, /Authorization: Bearer/);
  assert.equal(llamado, false, 'no se tiene que crear el cliente sin token');
});

test('un Authorization que no es Bearer tampoco entra', async () => {
  const { handler } = handlerDePrueba();
  const salida = await handler(evento({ cuerpo: pedidoInicial(), headers: { authorization: 'Basic abc' } }));

  assert.equal(salida.statusCode, 401);
});

test('la credencial se lee del header, sin importar mayúsculas', async () => {
  const { handler } = handlerDePrueba();
  const salida = await handler(
    evento({ cuerpo: pedidoInicial(), headers: { Authorization: 'Bearer token-de-prueba' } })
  );

  assert.notEqual(salida.statusCode, 401);
  const credencial = credencialDelPedido({ headers: { AUTHORIZATION: 'Bearer  abc123 ' } });
  assert.equal(credencial.tipo, 'sesion', 'lo que no es un JWT se toma como sesión');
  assert.equal(JSON.parse(credencial.valor)['__Host-amplifygen3.session_token'].value, 'abc123');
});

test('el header acepta la sesión durable y la distingue de un token', async () => {
  const sesion = JSON.stringify({ '__Host-amplifygen3.session_token': { value: 'sesion-de-prueba' } });

  assert.equal(credencialDelPedido({ headers: { authorization: `Bearer ${sesion}` } }).tipo, 'sesion');

  const token = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhYmMifQ.firma';
  assert.equal(credencialDelPedido({ headers: { authorization: `Bearer ${token}` } }).tipo, 'token');

  assert.equal(credencialDelPedido({ headers: { authorization: 'Bearer { roto' } }), null);
});

test('initialize contesta por el protocolo MCP', async () => {
  const { handler } = handlerDePrueba();
  const salida = await handler(evento({ cuerpo: pedidoInicial(), token: 'token-de-prueba' }));

  assert.equal(salida.statusCode, 200);
  assert.match(salida.headers['content-type'], /application\/json|text\/event-stream/);

  const cuerpo = mensaje(salida);
  assert.equal(cuerpo.jsonrpc, '2.0');
  assert.equal(cuerpo.id, 1);
  assert.ok(cuerpo.result, 'tiene que traer result');
  assert.match(cuerpo.result.serverInfo.name, /medida-diaria/);
});

test('tools/list devuelve las cuatro herramientas', async () => {
  const { handler } = handlerDePrueba();
  const salida = await handler(
    evento({
      cuerpo: { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      token: 'token-de-prueba',
    })
  );

  assert.equal(salida.statusCode, 200);
  const nombres = mensaje(salida).result.tools.map((t) => t.name).sort();
  assert.deepEqual(nombres, [
    'cambiar_recordatorio',
    'estado_recordatorio',
    'guardar_medicion',
    'leer_mediciones',
    'resumen',
  ]);
});

test('tools/call lee las mediciones con el token del pedido', async () => {
  const { handler, backend } = handlerDePrueba();

  const salida = await handler(
    evento({
      cuerpo: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'leer_mediciones', arguments: { tipo: 'presion' } },
      },
      token: 'token-de-prueba',
    })
  );

  assert.equal(salida.statusCode, 200);
  const resultado = mensaje(salida).result;
  assert.equal(resultado.structuredContent.cantidad, 1);
  assert.match(resultado.content[0].text, /120\/80/);
  assert.ok(
    backend.registro.consultas.some((consulta) => consulta.tabla === 'mediciones'),
    'tiene que haber leído las mediciones'
  );
});

test('guardar_medicion sin confirmar no escribe a través del handler HTTP', async () => {
  const { handler, backend } = handlerDePrueba();

  const salida = await handler(
    evento({
      cuerpo: {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'guardar_medicion', arguments: { tipo: 'glucosa', valor: 92 } },
      },
      token: 'token-de-prueba',
    })
  );

  const resultado = mensaje(salida).result;
  assert.equal(resultado.structuredContent.guardado, false);
  assert.equal(backend.registro.inserciones.length, 0);
});

test('GET /salud contesta sin sesión y sin datos', async () => {
  const { handler } = handlerDePrueba();
  const salida = await handler(evento({ metodo: 'GET', ruta: '/salud' }));

  assert.equal(salida.statusCode, 200);
  const cuerpo = JSON.parse(salida.body);
  assert.equal(cuerpo.ok, true);
  assert.equal(cuerpo.servicio, 'medida-diaria-mcp');
});

test('GET a la raíz contesta 405 y dice cómo se usa', async () => {
  const { handler } = handlerDePrueba();
  const salida = await handler(evento({ metodo: 'GET', ruta: '/' }));

  assert.equal(salida.statusCode, 405);
  assert.equal(salida.headers.allow, 'POST');
});

test('OPTIONS se contesta sin tocar la base', async () => {
  const { handler } = handlerDePrueba();
  const salida = await handler(evento({ metodo: 'OPTIONS', ruta: '/' }));

  assert.equal(salida.statusCode, 204);
});

test('si falta configuración contesta 500 con el detalle', async () => {
  const handler = crearHandler({
    obtenerConfig: () => {
      throw new Error('Faltan variables de entorno: AMPLIFY_BACKEND_URL');
    },
  });

  const salida = await handler(evento({ cuerpo: pedidoInicial(), token: 'token-de-prueba' }));

  assert.equal(salida.statusCode, 500);
  assert.match(JSON.parse(salida.body).error, /AMPLIFY_BACKEND_URL/);
});

test('un token rechazado por la base se ve como error de la herramienta', async () => {
  const handler = crearHandler({
    obtenerConfig: () => CONFIG,
    crearBackend: () => ({
      from() {
        const consulta = {
          select: () => consulta,
          eq: () => consulta,
          gte: () => consulta,
          lte: () => consulta,
          order: () => consulta,
          limit: () => consulta,
          insert: () => consulta,
          then: (resolver) => resolver({ data: null, error: { code: 'invalid_credential', message: 'token vencido' } }),
        };
        return consulta;
      },
    }),
  });

  const salida = await handler(
    evento({
      cuerpo: {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'resumen', arguments: { dias: 7 } },
      },
      token: 'token-vencido',
    })
  );

  assert.equal(salida.statusCode, 200);
  const resultado = mensaje(salida).result;
  assert.equal(resultado.isError, true);
  assert.match(resultado.content[0].text, /sesión venció/);
});
