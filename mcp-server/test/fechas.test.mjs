import test from 'node:test';
import assert from 'node:assert/strict';

import { desdeHoraLocal, interpretarFecha, finDelDia, formatearFechaHora } from '../src/fechas.mjs';

const ZONA = 'America/Argentina/Buenos_Aires';

test('una fecha sin hora se toma a medianoche de Buenos Aires (03:00 UTC)', () => {
  const fecha = desdeHoraLocal('2026-12-05', ZONA);
  assert.equal(fecha.toISOString(), '2026-12-05T03:00:00.000Z');
});

test('una fecha con hora sin offset se interpreta en la zona configurada', () => {
  const fecha = desdeHoraLocal('2026-12-05T08:30', ZONA);
  assert.equal(fecha.toISOString(), '2026-12-05T11:30:00.000Z');
});

test('el fin de un rango pedido por fecha incluye el día completo', () => {
  const fin = finDelDia('2026-12-05', ZONA);
  assert.equal(fin.toISOString(), '2026-12-06T03:00:00.000Z');
});

test('un ISO completo con Z no se corre', () => {
  const fecha = interpretarFecha('2026-12-05T11:30:00.000Z', ZONA);
  assert.equal(fecha.toISOString(), '2026-12-05T11:30:00.000Z');
});

test('un ISO con offset tampoco se corre', () => {
  const fecha = interpretarFecha('2026-12-05T08:30:00-03:00', ZONA);
  assert.equal(fecha.toISOString(), '2026-12-05T11:30:00.000Z');
});

test('lo que no es fecha devuelve null', () => {
  assert.equal(interpretarFecha('el martes pasado', ZONA), null);
  assert.equal(interpretarFecha('', ZONA), null);
  assert.equal(interpretarFecha(null, ZONA), null);
});

test('la fecha y hora se muestra en la zona del usuario', () => {
  const texto = formatearFechaHora('2026-12-05T11:30:00.000Z', ZONA);
  assert.match(texto, /05\/12\/2026/);
  assert.match(texto, /08:30/);
});
