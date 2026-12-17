/* Prueba de punta a punta del servidor MCP: un cliente real se conecta al
   servidor por un transporte en memoria, lista las herramientas y las llama.
   El backend es simulado: no se toca la cuenta de nadie. */

import test from 'node:test';
import assert from 'node:assert/strict';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';

import { crearServidor } from '../src/server.mjs';
import { crearBackendFalso } from './ayudas/backend-falso.mjs';

const ZONA = 'America/Argentina/Buenos_Aires';

const MEDICIONES = [
  { id: 1, tipo_id: 'presion', valor: 120, valor2: 80, pulso: 68, unidad: 'mmHg', fecha_hora: '2026-12-12T11:00:00.000Z', observacion: 'en ayunas', created_at: '2026-12-12T11:00:00.000Z' },
  { id: 2, tipo_id: 'glucosa', valor: 95, valor2: null, pulso: null, unidad: 'mg/dL', fecha_hora: '2026-12-13T10:00:00.000Z', observacion: null, created_at: '2026-12-13T10:00:00.000Z' },
];

async function conectar(datos = { mediciones: MEDICIONES, push_subscriptions: [] }) {
  const backend = crearBackendFalso(datos);
  const servidor = crearServidor({ backend, zona: ZONA });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  const cliente = new Client({ name: 'prueba', version: '0.0.0' });

  await Promise.all([servidor.connect(ladoServidor), cliente.connect(ladoCliente)]);

  return {
    backend,
    cliente,
    cerrar: async () => {
      await cliente.close();
      await servidor.close();
    },
  };
}

function texto(resultado) {
  return (resultado.content || [])
    .filter((bloque) => bloque.type === 'text')
    .map((bloque) => bloque.text)
    .join('\n');
}

test('el servidor publica las cinco herramientas con sus descripciones', async () => {
  const { cliente, cerrar } = await conectar();

  const { tools } = await cliente.listTools();
  const nombres = tools.map((t) => t.name).sort();

  assert.deepEqual(nombres, [
    'cambiar_recordatorio',
    'estado_recordatorio',
    'guardar_medicion',
    'leer_mediciones',
    'resumen',
  ]);

  const guardar = tools.find((t) => t.name === 'guardar_medicion');
  assert.equal(guardar.annotations?.readOnlyHint, false);
  assert.match(guardar.description, /confirmado: true/);

  const leer = tools.find((t) => t.name === 'leer_mediciones');
  assert.equal(leer.annotations?.readOnlyHint, true);
  assert.ok(leer.inputSchema, 'tiene que publicar el esquema de entrada');

  await cerrar();
});

test('leer_mediciones devuelve el historial en texto y en structuredContent', async () => {
  const { cliente, cerrar } = await conectar();

  const resultado = await cliente.callTool({ name: 'leer_mediciones', arguments: { tipo: 'presion' } });

  assert.ok(!resultado.isError, texto(resultado));
  assert.match(texto(resultado), /Presión arterial: 120\/80 mmHg · pulso 68/);
  assert.match(texto(resultado), /en ayunas/);
  assert.doesNotMatch(texto(resultado), /undefined/, 'el tipo tiene que mostrarse con su nombre');
  assert.equal(resultado.structuredContent.mediciones[0].nombre, 'Presión arterial');
  assert.equal(resultado.structuredContent.cantidad, 1);
  assert.equal(resultado.structuredContent.mediciones[0].tipo_id, 'presion');

  await cerrar();
});

test('leer_mediciones con dos mediciones del mismo tipo usa el plural correcto', async () => {
  const { cliente, cerrar } = await conectar({
    mediciones: [
      { id: 1, tipo_id: 'glucosa', valor: 95, valor2: null, pulso: null, unidad: 'mg/dL', fecha_hora: '2026-12-12T11:00:00.000Z', observacion: null, created_at: '2026-12-12T11:00:00.000Z' },
      { id: 2, tipo_id: 'glucosa', valor: 99, valor2: null, pulso: null, unidad: 'mg/dL', fecha_hora: '2026-12-13T11:00:00.000Z', observacion: null, created_at: '2026-12-13T11:00:00.000Z' },
    ],
    push_subscriptions: [],
  });

  const resultado = await cliente.callTool({ name: 'leer_mediciones', arguments: { tipo: 'glucosa' } });

  assert.match(texto(resultado), /^2 mediciones:/);
  assert.doesNotMatch(texto(resultado), /mediciónes/);

  await cerrar();
});

test('leer_mediciones con un rango que no tiene nada lo dice sin romperse', async () => {
  const { cliente, cerrar } = await conectar();

  const resultado = await cliente.callTool({
    name: 'leer_mediciones',
    arguments: { desde: '2026-01-01', hasta: '2026-01-31' },
  });

  assert.ok(!resultado.isError, texto(resultado));
  assert.match(texto(resultado), /No hay mediciones en ese rango/);
  assert.equal(resultado.structuredContent.cantidad, 0);

  await cerrar();
});

test('guardar_medicion sin confirmar no escribe y muestra la vista previa', async () => {
  const { cliente, backend, cerrar } = await conectar();

  const resultado = await cliente.callTool({
    name: 'guardar_medicion',
    arguments: { tipo: 'glucosa', valor: 92, observacion: 'en ayunas' },
  });

  assert.ok(!resultado.isError, texto(resultado));
  assert.equal(resultado.structuredContent.guardado, false);
  assert.match(texto(resultado), /No guardé nada todavía/);
  assert.match(texto(resultado), /confirmado: true/);
  assert.equal(backend.registro.inserciones.length, 0);

  await cerrar();
});

test('guardar_medicion con confirmado escribe una sola medición', async () => {
  const { cliente, backend, cerrar } = await conectar();

  const resultado = await cliente.callTool({
    name: 'guardar_medicion',
    arguments: { tipo: 'presion', valor: 118, valor2: 78, pulso: 66, confirmado: true },
  });

  assert.ok(!resultado.isError, texto(resultado));
  assert.equal(resultado.structuredContent.guardado, true);
  assert.equal(backend.registro.inserciones.length, 1);
  assert.match(texto(resultado), /Medición guardada/);

  await cerrar();
});

test('guardar_medicion devuelve un error legible si faltan datos', async () => {
  const { cliente, cerrar } = await conectar();

  const resultado = await cliente.callTool({
    name: 'guardar_medicion',
    arguments: { tipo: 'presion', valor: 120, confirmado: true },
  });

  assert.equal(resultado.isError, true);
  assert.match(texto(resultado), /dos valores/);

  await cerrar();
});

test('resumen contesta con promedios por tipo', async () => {
  const { cliente, cerrar } = await conectar();

  const resultado = await cliente.callTool({ name: 'resumen', arguments: { dias: 7 } });

  assert.ok(!resultado.isError, texto(resultado));
  assert.match(texto(resultado), /Presión arterial: 1 medición/);
  assert.match(texto(resultado), /Glucosa: 1 medición/);
  assert.match(texto(resultado), /Sin mediciones de: Peso/);
  assert.equal(resultado.structuredContent.tipos.length, 3);

  await cerrar();
});

test('estado_recordatorio dice que no hay notificaciones', async () => {
  const { cliente, cerrar } = await conectar();

  const resultado = await cliente.callTool({ name: 'estado_recordatorio', arguments: {} });

  assert.ok(!resultado.isError, texto(resultado));
  /* Sin fila guardada el recordatorio viene prendido a las 21:00, como estaba. */
  assert.equal(resultado.structuredContent.activo, true);
  assert.equal(resultado.structuredContent.hora, '21:00');
  assert.equal(resultado.structuredContent.cantidad, 0);
  assert.match(texto(resultado), /todos los días a las 21:00/);
  assert.match(texto(resultado), /No hay ningún navegador suscripto/);

  await cerrar();
});

test('estado_recordatorio lista los navegadores suscriptos', async () => {
  const { cliente, cerrar } = await conectar({
    mediciones: [],
    push_subscriptions: [
      { id: 7, user_agent: 'Android Chrome', created_at: '2026-12-10T12:00:00.000Z', last_test_at: '2026-12-12T21:00:00.000Z' },
    ],
  });

  const resultado = await cliente.callTool({ name: 'estado_recordatorio', arguments: {} });

  assert.ok(!resultado.isError, texto(resultado));
  assert.equal(resultado.structuredContent.activo, true);
  assert.equal(resultado.structuredContent.cantidad, 1);
  assert.match(texto(resultado), /Android Chrome/);

  await cerrar();
});

test('cambiar_recordatorio muestra cómo quedaría y no escribe hasta la confirmación', async () => {
  const { cliente, backend, cerrar } = await conectar({ mediciones: [], push_subscriptions: [] });

  const vista = await cliente.callTool({
    name: 'cambiar_recordatorio',
    arguments: { hora: '07:30' },
  });

  assert.ok(!vista.isError, texto(vista));
  assert.equal(vista.structuredContent.guardado, false);
  assert.match(texto(vista), /No cambié nada todavía/);
  assert.match(texto(vista), /a las 07:30/);
  assert.equal(backend.registro.inserciones.length, 0);
  assert.equal(backend.registro.actualizaciones.length, 0);

  const confirmado = await cliente.callTool({
    name: 'cambiar_recordatorio',
    arguments: { hora: '07:30', confirmado: true },
  });

  assert.ok(!confirmado.isError, texto(confirmado));
  assert.equal(confirmado.structuredContent.guardado, true);
  assert.deepEqual(confirmado.structuredContent.recordatorio, { activo: true, hora: '07:30' });
  assert.match(texto(confirmado), /Listo/);
  assert.equal(backend.registro.inserciones.length, 1);

  const estado = await cliente.callTool({ name: 'estado_recordatorio', arguments: {} });
  assert.equal(estado.structuredContent.hora, '07:30');

  await cerrar();
});

test('cambiar_recordatorio apaga el recordatorio y lo dice en el estado', async () => {
  const { cliente, cerrar } = await conectar({
    mediciones: [],
    push_subscriptions: [{ id: 7, user_agent: 'Android Chrome', created_at: '2026-12-10T12:00:00.000Z', last_test_at: null }],
    recordatorios: [{ owner_id: 'u-1', activo: true, hora: '21:00:00', ultimo_envio: null }],
  });

  const resultado = await cliente.callTool({
    name: 'cambiar_recordatorio',
    arguments: { activo: false, confirmado: true },
  });
  assert.ok(!resultado.isError, texto(resultado));
  assert.deepEqual(resultado.structuredContent.recordatorio, { activo: false, hora: '21:00' });

  const estado = await cliente.callTool({ name: 'estado_recordatorio', arguments: {} });
  assert.equal(estado.structuredContent.activo, false);
  assert.match(texto(estado), /Recordatorio diario apagado/);
  assert.match(texto(estado), /Android Chrome/);

  await cerrar();
});
