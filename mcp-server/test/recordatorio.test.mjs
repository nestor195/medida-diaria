/* Pruebas del recordatorio: leer el estado y cambiarlo, sin red y sin tocar la
   cuenta de nadie. El backend simulado imita lo justo (select, insert, update)
   y registra lo que se pidió, así se puede comprobar que sin confirmación no se
   escribe nada. */

import test from 'node:test';
import assert from 'node:assert/strict';

import { crearBackendFalso } from './ayudas/backend-falso.mjs';
import { cambiarRecordatorio, leerRecordatorio, normalizarHora, horaDeFila } from '../src/recordatorio.mjs';

test('normalizarHora acepta las formas en que la gente escribe una hora', () => {
  assert.equal(normalizarHora('21:00'), '21:00');
  assert.equal(normalizarHora('7:30'), '07:30');
  assert.equal(normalizarHora('07.30'), '07:30');
  assert.equal(normalizarHora('0730'), '07:30');
  assert.equal(normalizarHora('21'), '21:00');
  assert.equal(normalizarHora('21h'), '21:00');
  assert.equal(normalizarHora(' 9:05 '), '09:05');
});

test('normalizarHora rechaza lo que no es una hora', () => {
  assert.equal(normalizarHora('25:00'), null);
  assert.equal(normalizarHora('21:70'), null);
  assert.equal(normalizarHora('noche'), null);
  assert.equal(normalizarHora(''), null);
  assert.equal(normalizarHora(null), null);
  assert.equal(normalizarHora(undefined), null);
});

test('la hora que viene de la base puede traer segundos', () => {
  assert.equal(horaDeFila('07:30:00'), '07:30');
  assert.equal(horaDeFila('21:00'), '21:00');
  assert.equal(horaDeFila(null), null);
});

test('sin fila guardada, el recordatorio viene prendido a las 21:00', async () => {
  const backend = crearBackendFalso();
  const estado = await leerRecordatorio(backend);

  assert.equal(estado.guardado, false);
  assert.equal(estado.activo, true);
  assert.equal(estado.hora, '21:00');
  assert.equal(estado.ultimo_envio, null);
});

test('leer el recordatorio no escribe nada', async () => {
  const backend = crearBackendFalso();
  await leerRecordatorio(backend);

  assert.equal(backend.registro.inserciones.length, 0);
  assert.equal(backend.registro.actualizaciones.length, 0);
});

test('una fila apagada a las 07:30 se lee tal cual', async () => {
  const backend = crearBackendFalso({
    recordatorios: [{ owner_id: 'u-1', activo: false, hora: '07:30:00', ultimo_envio: '2026-12-16' }],
  });

  const estado = await leerRecordatorio(backend);
  assert.equal(estado.guardado, true);
  assert.equal(estado.activo, false);
  assert.equal(estado.hora, '07:30');
  assert.equal(estado.ultimo_envio, '2026-12-16');
});

test('sin confirmación no se escribe: solo se muestra cómo quedaría', async () => {
  const backend = crearBackendFalso();

  const resultado = await cambiarRecordatorio(backend, { hora: '07:30' }, { confirmado: false });

  assert.equal(resultado.guardado, false);
  assert.deepEqual(resultado.anterior, { activo: true, hora: '21:00' });
  assert.deepEqual(resultado.recordatorio, { activo: true, hora: '07:30' });
  assert.equal(backend.registro.inserciones.length, 0);
  assert.equal(backend.registro.actualizaciones.length, 0);
});

test('con confirmación y sin fila previa, se crea la fila', async () => {
  const backend = crearBackendFalso();

  const resultado = await cambiarRecordatorio(backend, { hora: '07:30' }, { confirmado: true });

  assert.equal(resultado.guardado, true);
  assert.deepEqual(resultado.recordatorio, { activo: true, hora: '07:30' });
  assert.equal(backend.registro.inserciones.length, 1);
  assert.equal(backend.registro.inserciones[0].tabla, 'recordatorios');
  assert.equal(backend.registro.inserciones[0].fila.hora, '07:30');
  assert.equal(backend.registro.actualizaciones.length, 0);
});

test('con confirmación y fila previa, se actualiza la fila de esa persona', async () => {
  const backend = crearBackendFalso({
    recordatorios: [{ owner_id: 'u-1', activo: true, hora: '21:00:00', ultimo_envio: '2026-12-16' }],
  });

  const resultado = await cambiarRecordatorio(
    backend,
    { activo: false, hora: '06:15' },
    { confirmado: true }
  );

  assert.equal(resultado.guardado, true);
  assert.deepEqual(resultado.anterior, { activo: true, hora: '21:00' });
  assert.deepEqual(resultado.recordatorio, { activo: false, hora: '06:15' });

  const cambio = backend.registro.actualizaciones[0];
  assert.equal(cambio.tabla, 'recordatorios');
  assert.equal(cambio.fila.activo, false);
  assert.equal(cambio.fila.hora, '06:15');
  assert.equal(cambio.alcanzadas, 1);
  assert.equal(backend.registro.inserciones.length, 0);
});

test('la actualización va filtrada por el dueño que devolvió la base', async () => {
  const backend = crearBackendFalso({
    recordatorios: [{ owner_id: 'u-1', activo: true, hora: '21:00:00', ultimo_envio: null }],
  });

  await cambiarRecordatorio(backend, { hora: '08:00' }, { confirmado: true });

  const consulta = backend.registro.consultas.find((c) => c.accion === 'update');
  assert.ok(consulta.filtros.some((f) => f.tipo === 'eq' && f.columna === 'owner_id' && f.valor === 'u-1'));
});

test('cambiar la hora deja el resto como estaba', async () => {
  const backend = crearBackendFalso({
    recordatorios: [{ owner_id: 'u-1', activo: false, hora: '21:00:00', ultimo_envio: null }],
  });

  const resultado = await cambiarRecordatorio(backend, { hora: '07:00' }, { confirmado: true });
  assert.deepEqual(resultado.recordatorio, { activo: false, hora: '07:00' });
});

test('una hora inválida no se escribe ni con confirmación', async () => {
  const backend = crearBackendFalso();

  await assert.rejects(
    () => cambiarRecordatorio(backend, { hora: '25:10' }, { confirmado: true }),
    /No entiendo la hora/
  );
  assert.equal(backend.registro.inserciones.length, 0);
  assert.equal(backend.registro.actualizaciones.length, 0);
});

test('sin ningún cambio pedido, no se escribe nada', async () => {
  const backend = crearBackendFalso();
  await assert.rejects(() => cambiarRecordatorio(backend, {}, { confirmado: true }), /No pediste ningún cambio/);
});

test('activo tiene que ser un booleano de verdad', async () => {
  const backend = crearBackendFalso();
  await assert.rejects(
    () => cambiarRecordatorio(backend, { activo: 'sí' }, { confirmado: true }),
    /true \(prender\) o false \(apagar\)/
  );
});

test('una sesión vencida se cuenta como sesión vencida', async () => {
  const { crearBackendConError } = await import('./ayudas/backend-falso.mjs');
  const backend = crearBackendConError({ code: 'invalid_credential', message: 'token vencido' });
  await assert.rejects(() => leerRecordatorio(backend), /La sesión venció o no es válida/);
});
