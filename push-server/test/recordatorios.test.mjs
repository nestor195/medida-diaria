/* Pruebas de a quién le toca el recordatorio en cada corrida. Todo con datos
   armados a mano: no hay red, ni AWS, ni cuenta de nadie. */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HORA_POR_DEFECTO,
  fechaDeEnvio,
  horaEnMinutos,
  normalizarHora,
  partesLocales,
  recordatoriosAVencer,
} from '../recordatorios.mjs';

/* Las 21:00 del 16/12/2026 en Córdoba son las 00:00 UTC del 17. */
const A_LAS_21 = new Date('2026-12-17T00:00:00.000Z');
const A_LAS_2059 = new Date('2026-12-16T23:59:00.000Z');

function suscripcion(id, owner_id, extra = {}) {
  return { id, owner_id, endpoint: `https://push.invalido/${id}`, p256dh_key: 'k', auth_key: 'a', ...extra };
}

test('normalizarHora acepta las formas en que se escribe una hora', () => {
  assert.equal(normalizarHora('21:00'), '21:00');
  assert.equal(normalizarHora('7:30'), '07:30');
  assert.equal(normalizarHora('0730'), '07:30');
  assert.equal(normalizarHora('21'), '21:00');
  assert.equal(normalizarHora('21h'), '21:00');
  assert.equal(normalizarHora('25:00'), null);
  assert.equal(normalizarHora('21:70'), null);
  assert.equal(normalizarHora(null), null);
});

test('horaEnMinutos pasa la hora a minutos desde la medianoche', () => {
  assert.equal(horaEnMinutos('00:00'), 0);
  assert.equal(horaEnMinutos('21:00'), 21 * 60);
  assert.equal(horaEnMinutos('07:30'), 7 * 60 + 30);
  assert.equal(horaEnMinutos('cualquier cosa'), 21 * 60, 'sin hora válida se usa la de por defecto');
});

test('la zona manda: las 00:00 UTC todavía son el día anterior en Córdoba', () => {
  const partes = partesLocales(A_LAS_21, 'America/Argentina/Cordoba');
  assert.equal(partes.fecha, '2026-12-16');
  assert.equal(partes.minutos, 21 * 60);

  const medianoche = partesLocales(new Date('2026-12-17T03:00:00.000Z'), 'America/Argentina/Cordoba');
  assert.equal(medianoche.fecha, '2026-12-17');
  assert.equal(medianoche.minutos, 0);
});

test('la fecha del último envío se compara por día', () => {
  assert.equal(fechaDeEnvio('2026-12-16'), '2026-12-16');
  assert.equal(fechaDeEnvio('2026-12-16T21:00:00.000Z'), '2026-12-16');
  assert.equal(fechaDeEnvio(null), null);
});

test('sin fila guardada, el recordatorio de las 21:00 sale a las 21:00', () => {
  const suscripciones = [suscripcion(1, 'u-1')];

  const antes = recordatoriosAVencer({ suscripciones, recordatorios: [], ahora: A_LAS_2059 });
  assert.equal(antes.aEnviar.length, 0);
  assert.equal(antes.resumen.masTarde, 1);

  const justo = recordatoriosAVencer({ suscripciones, recordatorios: [], ahora: A_LAS_21 });
  assert.equal(justo.aEnviar.length, 1);
  assert.equal(justo.aEnviar[0].owner_id, 'u-1');
  assert.equal(justo.aEnviar[0].hora, HORA_POR_DEFECTO);
  assert.equal(justo.fecha, '2026-12-16');
});

test('el mismo día no se manda dos veces, aunque la función corra cada cuarto de hora', () => {
  const suscripciones = [suscripcion(1, 'u-1')];
  const recordatorios = [{ owner_id: 'u-1', activo: true, hora: '21:00:00', ultimo_envio: '2026-12-16' }];

  const otraVez = recordatoriosAVencer({
    suscripciones,
    recordatorios,
    ahora: new Date('2026-12-17T00:15:00.000Z'),
  });
  assert.equal(otraVez.aEnviar.length, 0);
  assert.equal(otraVez.resumen.yaEnviados, 1);

  /* Al día siguiente sí vuelve a tocar. */
  const manana = recordatoriosAVencer({
    suscripciones,
    recordatorios,
    ahora: new Date('2026-12-18T00:00:00.000Z'),
  });
  assert.equal(manana.aEnviar.length, 1);
});

test('un recordatorio apagado no manda nada', () => {
  const salida = recordatoriosAVencer({
    suscripciones: [suscripcion(1, 'u-1')],
    recordatorios: [{ owner_id: 'u-1', activo: false, hora: '21:00:00', ultimo_envio: null }],
    ahora: A_LAS_21,
  });
  assert.equal(salida.aEnviar.length, 0);
  assert.equal(salida.resumen.apagados, 1);
});

test('una hora más temprana que la corrida ya venció y se manda', () => {
  const salida = recordatoriosAVencer({
    suscripciones: [suscripcion(1, 'u-1')],
    recordatorios: [{ owner_id: 'u-1', activo: true, hora: '07:30:00', ultimo_envio: null }],
    ahora: A_LAS_21,
  });
  assert.equal(salida.aEnviar.length, 1);
  assert.equal(salida.aEnviar[0].hora, '07:30');
});

test('cada usuario tiene su hora: el de las 23:00 espera y el de las 07:00 ya recibió', () => {
  const salida = recordatoriosAVencer({
    suscripciones: [suscripcion(1, 'u-1'), suscripcion(2, 'u-2')],
    recordatorios: [
      { owner_id: 'u-1', activo: true, hora: '07:00:00', ultimo_envio: null },
      { owner_id: 'u-2', activo: true, hora: '23:00:00', ultimo_envio: null },
    ],
    ahora: A_LAS_21,
  });
  assert.deepEqual(salida.aEnviar.map((s) => s.owner_id), ['u-1']);
  assert.equal(salida.resumen.masTarde, 1);
});

test('dos navegadores del mismo usuario reciben los dos', () => {
  const salida = recordatoriosAVencer({
    suscripciones: [suscripcion(1, 'u-1'), suscripcion(2, 'u-1')],
    recordatorios: [],
    ahora: A_LAS_21,
  });
  assert.equal(salida.aEnviar.length, 2);
});

test('una suscripción sin dueño no se manda', () => {
  const salida = recordatoriosAVencer({
    suscripciones: [{ id: 9, endpoint: 'https://push.invalido/9' }],
    recordatorios: [],
    ahora: A_LAS_21,
  });
  assert.equal(salida.aEnviar.length, 0);
  assert.equal(salida.resumen.sinDueno, 1);
});

test('sin suscripciones no hay nada que hacer', () => {
  const salida = recordatoriosAVencer({ suscripciones: [], recordatorios: [], ahora: A_LAS_21 });
  assert.equal(salida.aEnviar.length, 0);
  assert.equal(salida.resumen.total, 0);
});
