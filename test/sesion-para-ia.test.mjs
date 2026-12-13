/* Pruebas del módulo que copia la sesión para conectar una IA.
   Sin navegador: el almacén y el portapapeles se simulan. */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buscarClaveDeSesion,
  leerSesion,
  vencimientoDeSesion,
  formatearVencimiento,
  copiarTexto,
} from '../sesion-para-ia.js';

const SESION = JSON.stringify({
  '__Host-amplifygen3.session_token': { value: 'valor-de-sesion', expires: 1797202994000 },
});

function almacenFalso(entradas = {}) {
  const mapa = new Map(Object.entries(entradas));
  return {
    get length() {
      return mapa.size;
    },
    key: (indice) => [...mapa.keys()][indice] ?? null,
    getItem: (clave) => (mapa.has(clave) ? mapa.get(clave) : null),
    setItem: (clave, valor) => mapa.set(clave, valor),
    removeItem: (clave) => mapa.delete(clave),
  };
}

test('encuentra la clave de la sesión entre otras claves', () => {
  const almacen = almacenFalso({
    'medida-diaria-tipo': 'presion',
    'backend-medida-diaria-auth-token:session': SESION,
    otra: 'x',
  });
  assert.equal(buscarClaveDeSesion(almacen), 'backend-medida-diaria-auth-token:session');
});

test('sin sesión guardada devuelve null', () => {
  assert.equal(buscarClaveDeSesion(almacenFalso({ 'medida-diaria-tipo': 'presion' })), null);
  assert.equal(buscarClaveDeSesion(null), null);
  assert.equal(buscarClaveDeSesion({}), null);
});

test('lee el valor de la sesión', () => {
  const almacen = almacenFalso({ 'algo:session': SESION });
  assert.equal(leerSesion(almacen), SESION);
});

test('si el almacén falla, no rompe', () => {
  const roto = {
    length: 1,
    key: () => {
      throw new Error('sin acceso');
    },
    getItem: () => SESION,
  };
  assert.equal(leerSesion(roto), null);

  const fallaAlLeer = {
    length: 1,
    key: () => 'x:session',
    getItem: () => {
      throw new Error('sin acceso');
    },
  };
  assert.equal(leerSesion(fallaAlLeer), null);
});

test('el vencimiento es el de la cookie que vence primero', () => {
  const sesion = JSON.stringify({
    'a.session_token': { value: 'uno', expires: 1797202994000 },
    'b.session_token': { value: 'dos', expires: 1797000000000 },
  });
  assert.equal(vencimientoDeSesion(sesion).getTime(), 1797000000000);
});

test('una sesión sin vencimiento o rota no devuelve fecha', () => {
  assert.equal(vencimientoDeSesion(JSON.stringify({ 'a.session_token': { value: 'uno' } })), null);
  assert.equal(vencimientoDeSesion('no es json'), null);
  assert.equal(vencimientoDeSesion(null), null);
});

test('el vencimiento se muestra en formato de fecha y hora', () => {
  const texto = formatearVencimiento(new Date('2026-12-20T22:48:51.000Z'), {
    timeZone: 'America/Argentina/Buenos_Aires',
  });
  assert.match(texto, /20/);
  assert.match(texto, /dic/);
  assert.match(texto, /2026/);
  assert.match(texto, /07:48/);
  assert.equal(formatearVencimiento(new Date('no es fecha')), '');
});

test('copia con la API del portapapeles cuando está disponible', async () => {
  const copiado = [];
  const navegador = { clipboard: { writeText: async (texto) => copiado.push(texto) } };

  assert.equal(await copiarTexto('hola', { navegador }), true);
  assert.deepEqual(copiado, ['hola']);
});

test('si el portapapeles falla, usa el textarea', async () => {
  const navegador = {
    clipboard: {
      writeText: async () => {
        throw new Error('permiso denegado');
      },
    },
  };

  let seleccionado = null;
  let ejecutado = null;
  const documento = {
    createElement: () => ({
      style: {},
      setAttribute: () => {},
      select() {
        seleccionado = this.value;
      },
    }),
    body: { appendChild: () => {}, removeChild: () => {} },
    execCommand: (comando) => {
      ejecutado = comando;
      return true;
    },
  };

  assert.equal(await copiarTexto('sesion', { navegador, documento }), true);
  assert.equal(seleccionado, 'sesion');
  assert.equal(ejecutado, 'copy');
});

test('sin portapapeles ni documento no copia y lo dice', async () => {
  assert.equal(await copiarTexto('sesion', { navegador: {}, documento: null }), false);
  assert.equal(await copiarTexto('', { navegador: {} }), false);
});
