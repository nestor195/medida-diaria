import test from 'node:test';
import assert from 'node:assert/strict';

import { crearBackendFalso, crearBackendConError } from './ayudas/backend-falso.mjs';
import {
  leerMediciones,
  guardarMedicion,
  resumen,
  estadoRecordatorio,
  rangoAPartirDeTexto,
} from '../src/mediciones.mjs';
import { SesionInvalida } from '../src/backend.mjs';

const ZONA = 'America/Argentina/Buenos_Aires';

/* La última consulta a una tabla: leer las mediciones ahora también lee el
   catálogo de tipos, para mostrar el nombre. */
function ultimaConsulta(backend, tabla) {
  return [...backend.registro.consultas].reverse().find((consulta) => consulta.tabla === tabla);
}
const AHORA = new Date('2026-12-13T22:00:00.000Z');

const MEDICIONES = [
  { id: 1, tipo_id: 'presion', valor: 120, valor2: 80, pulso: 68, unidad: 'mmHg', fecha_hora: '2026-12-11T11:00:00.000Z', observacion: 'en ayunas', created_at: '2026-12-11T11:00:00.000Z' },
  { id: 2, tipo_id: 'presion', valor: 130, valor2: 85, pulso: 72, unidad: 'mmHg', fecha_hora: '2026-12-12T23:00:00.000Z', observacion: null, created_at: '2026-12-12T23:00:00.000Z' },
  { id: 3, tipo_id: 'glucosa', valor: 95, valor2: null, pulso: null, unidad: 'mg/dL', fecha_hora: '2026-12-13T10:00:00.000Z', observacion: 'antes de la cena', created_at: '2026-12-13T10:00:00.000Z' },
  { id: 4, tipo_id: 'peso', valor: 82.5, valor2: null, pulso: null, unidad: 'kg', fecha_hora: '2026-11-01T10:00:00.000Z', observacion: null, created_at: '2026-11-01T10:00:00.000Z' },
];

test('el rango pedido por texto se convierte a instantes UTC', () => {
  const rango = rangoAPartirDeTexto({ desde: '2026-12-01', hasta: '2026-12-07', zona: ZONA });
  assert.equal(rango.desde, '2026-12-01T03:00:00.000Z');
  assert.equal(rango.hasta, '2026-12-08T03:00:00.000Z');
});

test('un rango al revés se rechaza antes de consultar', () => {
  assert.throws(
    () => rangoAPartirDeTexto({ desde: '2026-12-10', hasta: '2026-12-01', zona: ZONA }),
    /al revés/
  );
});

test('leer_mediciones filtra por tipo y rango, y devuelve lo más nuevo primero', async () => {
  const backend = crearBackendFalso({ mediciones: MEDICIONES });

  const filas = await leerMediciones(backend, {
    tipo: 'presion',
    desde: '2026-12-01T00:00:00.000Z',
    hasta: '2026-12-12T00:00:00.000Z',
    limite: 10,
  });

  assert.equal(filas.length, 1);
  assert.equal(filas[0].id, 1);
  assert.equal(filas[0].nombre, 'Presión arterial', 'trae el nombre del tipo para mostrar');

  const consulta = ultimaConsulta(backend, 'mediciones');
  assert.ok(consulta, 'tiene que haber consultado las mediciones');
  assert.deepEqual(
    consulta.filtros.map((f) => [f.tipo, f.columna, f.valor]),
    [
      ['eq', 'tipo_id', 'presion'],
      ['gte', 'fecha_hora', '2026-12-01T00:00:00.000Z'],
      ['lte', 'fecha_hora', '2026-12-12T00:00:00.000Z'],
    ]
  );
  assert.deepEqual(consulta.orden, { columna: 'fecha_hora', ascending: false });
});

test('leer_mediciones sin filtros devuelve todo, con el límite aplicado', async () => {
  const backend = crearBackendFalso({ mediciones: MEDICIONES });
  const filas = await leerMediciones(backend, { limite: 2 });

  assert.equal(filas.length, 2);
  assert.deepEqual(filas.map((f) => f.id), [3, 2], 'de la más nueva a la más vieja');
});

test('leer_mediciones no acepta un límite fuera de rango', async () => {
  const backend = crearBackendFalso({ mediciones: MEDICIONES });
  const filas = await leerMediciones(backend, { limite: 5000 });
  assert.equal(ultimaConsulta(backend, 'mediciones').limite, 200);
  assert.ok(filas.length <= 200);
});

test('guardar_medicion sin confirmar no escribe nada y muestra cómo quedaría', async () => {
  const backend = crearBackendFalso({ mediciones: MEDICIONES });

  const resultado = await guardarMedicion(
    backend,
    { tipo: 'presion', valor: 118, valor2: 78, pulso: 66, observacion: 'después de caminar' },
    { zona: ZONA, ahora: AHORA }
  );

  assert.equal(resultado.guardado, false);
  assert.equal(resultado.id, undefined);
  assert.equal(backend.registro.inserciones.length, 0, 'no tiene que insertar sin confirmación');
  assert.equal(resultado.medicion.nombre, 'Presión arterial');
  assert.equal(resultado.medicion.unidad, 'mmHg');
  assert.equal(resultado.medicion.valor2, 78);
  assert.equal(resultado.medicion.observacion, 'después de caminar');
  assert.equal(resultado.medicion.fecha_hora, AHORA.toISOString());
});

test('guardar_medicion con confirmación inserta la fila con los datos de la app', async () => {
  const backend = crearBackendFalso({ mediciones: MEDICIONES });

  const resultado = await guardarMedicion(
    backend,
    { tipo: 'presion', valor: 118, valor2: 78, pulso: 66, fecha_hora: '2026-12-13T08:15', observacion: '  en ayunas  ' },
    { confirmado: true, zona: ZONA, ahora: AHORA }
  );

  assert.equal(resultado.guardado, true);
  assert.equal(resultado.id, 500);
  assert.equal(backend.registro.inserciones.length, 1);

  const fila = backend.registro.inserciones[0].fila;
  assert.equal(fila.tipo_id, 'presion');
  assert.equal(fila.valor, 118);
  assert.equal(fila.valor2, 78);
  assert.equal(fila.pulso, 66);
  assert.equal(fila.unidad, 'mmHg');
  assert.equal(fila.observacion, 'en ayunas');
  assert.equal(fila.fecha_hora, '2026-12-13T11:15:00.000Z');
});

test('una glucosa se guarda sin segundo valor y sin pulso, aunque vengan vacíos', async () => {
  const backend = crearBackendFalso();

  const resultado = await guardarMedicion(
    backend,
    { tipo: 'glucosa', valor: '92' },
    { confirmado: true, zona: ZONA, ahora: AHORA }
  );

  const fila = backend.registro.inserciones[0].fila;
  assert.equal(fila.valor, 92);
  assert.equal(fila.valor2, null);
  assert.equal(fila.pulso, null);
  assert.equal(fila.observacion, null);
  assert.equal(fila.unidad, 'mg/dL');
  assert.equal(resultado.id, 500);
});

test('guardar_medicion rechaza un tipo que no existe y dice cuáles hay', async () => {
  const backend = crearBackendFalso();
  await assert.rejects(
    () => guardarMedicion(backend, { tipo: 'temperatura', valor: 36.5 }, { confirmado: true, zona: ZONA }),
    /presion, glucosa, peso/
  );
  assert.equal(backend.registro.inserciones.length, 0);
});

test('guardar_medicion rechaza una presión sin diastólica', async () => {
  const backend = crearBackendFalso();
  await assert.rejects(
    () => guardarMedicion(backend, { tipo: 'presion', valor: 120 }, { confirmado: true, zona: ZONA }),
    /dos valores/
  );
});

test('guardar_medicion rechaza pulso en un tipo que no lo registra', async () => {
  const backend = crearBackendFalso();
  await assert.rejects(
    () => guardarMedicion(backend, { tipo: 'glucosa', valor: 92, pulso: 70 }, { confirmado: true, zona: ZONA }),
    /no registra pulso/
  );
});

test('guardar_medicion rechaza valores en cero o negativos', async () => {
  const backend = crearBackendFalso();
  await assert.rejects(
    () => guardarMedicion(backend, { tipo: 'peso', valor: 0 }, { confirmado: true, zona: ZONA }),
    /mayor que cero/
  );
});

test('guardar_medicion avisa cuando la sistólica quedó más baja que la diastólica', async () => {
  const backend = crearBackendFalso();
  const resultado = await guardarMedicion(
    backend,
    { tipo: 'presion', valor: 78, valor2: 120 },
    { zona: ZONA, ahora: AHORA }
  );
  assert.equal(resultado.advertencias.length, 1);
  assert.match(resultado.advertencias[0], /sistólica/);
});

test('resumen promedia por tipo y cuenta solo los últimos días', async () => {
  const backend = crearBackendFalso({ mediciones: MEDICIONES });

  const datos = await resumen(backend, { dias: 7, zona: ZONA, ahora: AHORA });

  assert.equal(datos.dias, 7);
  assert.equal(datos.desde, '2026-12-06T22:00:00.000Z');

  const presion = datos.tipos.find((t) => t.tipo_id === 'presion');
  assert.equal(presion.cantidad, 2);
  assert.equal(presion.promedio, 125);
  assert.equal(presion.promedio_valor2, 82.5);
  assert.equal(presion.promedio_pulso, 70);
  assert.equal(presion.minimo, 120);
  assert.equal(presion.maximo, 130);
  assert.equal(presion.ultima, '2026-12-12T23:00:00.000Z');

  const glucosa = datos.tipos.find((t) => t.tipo_id === 'glucosa');
  assert.equal(glucosa.cantidad, 1);
  assert.equal(glucosa.promedio, 95);
  assert.equal(glucosa.promedio_valor2, null);
  assert.equal(glucosa.promedio_pulso, null);

  const peso = datos.tipos.find((t) => t.tipo_id === 'peso');
  assert.equal(peso.cantidad, 0, 'la medición de noviembre queda fuera del rango');
  assert.equal(peso.promedio, null);
});

test('resumen devuelve todos los tipos aunque no haya mediciones', async () => {
  const backend = crearBackendFalso();
  const datos = await resumen(backend, { dias: 30, zona: ZONA, ahora: AHORA });

  assert.deepEqual(datos.tipos.map((t) => t.tipo_id), ['presion', 'glucosa', 'peso']);
  assert.ok(datos.tipos.every((t) => t.cantidad === 0));
});

test('estado_recordatorio sin suscripciones', async () => {
  const backend = crearBackendFalso();
  const datos = await estadoRecordatorio(backend);

  /* Sin fila en recordatorios el recordatorio viene prendido a las 21:00: es
     como venía funcionando la función de push antes de que se pudiera cambiar. */
  assert.equal(datos.activo, true);
  assert.equal(datos.hora, '21:00');
  assert.equal(datos.cantidad, 0);
  assert.equal(datos.ultima_prueba, null);
  assert.equal(datos.ultimo_envio, null);
});

test('estado_recordatorio con dos navegadores y la última prueba', async () => {
  const backend = crearBackendFalso({
    push_subscriptions: [
      { id: 7, user_agent: 'Android Chrome', created_at: '2026-12-10T12:00:00.000Z', last_test_at: '2026-12-12T21:00:00.000Z' },
      { id: 8, user_agent: 'Desktop Firefox', created_at: '2026-12-11T12:00:00.000Z', last_test_at: null },
    ],
  });

  const datos = await estadoRecordatorio(backend);

  assert.equal(datos.activo, true);
  assert.equal(datos.cantidad, 2);
  assert.equal(datos.ultima_prueba, '2026-12-12T21:00:00.000Z');
  assert.equal(datos.dispositivos[1].ultima_prueba, null);
});

test('un token rechazado se cuenta como sesión vencida, no como error raro', async () => {
  const backend = crearBackendConError({ code: 'invalid_credential', message: 'token vencido' });
  await assert.rejects(() => leerMediciones(backend, {}), SesionInvalida);
});

test('una consulta que llega como anónima se cuenta como credencial inválida', async () => {
  const backend = crearBackendConError({ code: '42501', message: 'permission denied for table mediciones' });
  await assert.rejects(() => leerMediciones(backend, {}), /anónimo/);
});

test('un error de la base que no es de sesión se muestra tal cual', async () => {
  const backend = crearBackendConError({ code: '42P01', message: 'relation does not exist' });
  await assert.rejects(() => leerMediciones(backend, {}), /relation does not exist/);
});
