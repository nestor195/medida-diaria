/* Pruebas de la credencial durable: qué formas se aceptan y cómo se arma el
   cliente con la sesión sembrada. Sin red. */

import test from 'node:test';
import assert from 'node:assert/strict';

import { leerCredencial, crearBackendConSesion, CLAVE_DE_ALMACEN } from '../src/sesion.mjs';
import { SesionInvalida } from '../src/errores.mjs';

const JAR = JSON.stringify({
  '__Host-amplifygen3.session_token': { value: 'sesion-de-prueba', expires: 1797202994000 },
});

const JWT =
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhYmMifQ.firma-de-prueba';

test('sin credencial no hay nada', () => {
  assert.equal(leerCredencial(''), null);
  assert.equal(leerCredencial('   '), null);
  assert.equal(leerCredencial(null), null);
});

test('un JSON con la cookie de sesión es una sesión durable', () => {
  const credencial = leerCredencial(JAR);
  assert.equal(credencial.tipo, 'sesion');
  const datos = JSON.parse(credencial.valor);
  assert.equal(datos['__Host-amplifygen3.session_token'].value, 'sesion-de-prueba');
  assert.equal(datos['__Host-amplifygen3.session_token'].expires, 1797202994000);
});

test('un JSON con solo la entrada de la cookie también vale', () => {
  const credencial = leerCredencial(JSON.stringify({ value: 'solo-el-valor' }));
  assert.equal(credencial.tipo, 'sesion');
  assert.equal(JSON.parse(credencial.valor)['__Host-amplifygen3.session_token'].value, 'solo-el-valor');
});

test('un JSON que no trae ninguna cookie de sesión se rechaza', () => {
  assert.throws(() => leerCredencial('{"otra":"cosa"}'), SesionInvalida);
  assert.throws(() => leerCredencial('{ esto no es json'), SesionInvalida);
});

test('el valor pelado de la cookie se envuelve con el nombre que corresponde', () => {
  const credencial = leerCredencial('valor-opaco-de-sesion');
  assert.equal(credencial.tipo, 'sesion');
  assert.equal(JSON.parse(credencial.valor)['__Host-amplifygen3.session_token'].value, 'valor-opaco-de-sesion');
});

test('un nombre=valor con nombre conocido conserva el nombre', () => {
  const credencial = leerCredencial('__Secure-amplifygen3.session_token=otro-valor');
  assert.equal(credencial.tipo, 'sesion');
  assert.equal(JSON.parse(credencial.valor)['__Secure-amplifygen3.session_token'].value, 'otro-valor');
});

test('un token de tres partes se reconoce como token, no como sesión', () => {
  const credencial = leerCredencial(JWT);
  assert.equal(credencial.tipo, 'token');
  assert.equal(credencial.valor, JWT);
});

test('el cliente se arma en modo token con la sesión sembrada', () => {
  let capturado;
  const crearCliente = (url, clave, opciones) => {
    capturado = { url, clave, opciones };
    return { marcador: true };
  };

  const cliente = crearBackendConSesion({
    backendUrl: 'https://backend.invalido',
    publishableKey: 'clave-de-prueba',
    sesion: JAR,
    crearCliente,
  });

  assert.deepEqual(cliente, { marcador: true });
  assert.equal(capturado.url, 'https://backend.invalido');
  assert.equal(capturado.clave, 'clave-de-prueba');
  assert.equal(capturado.opciones.auth.authMode, 'token');
  assert.equal(capturado.opciones.auth.storageKey, CLAVE_DE_ALMACEN, 'el almacén y el cliente tienen que usar la misma clave');
  assert.equal(capturado.opciones.auth.crossTabSync, false);

  const almacen = capturado.opciones.auth.sessionStore;
  const guardado = almacen.getItem(`${CLAVE_DE_ALMACEN}:session`);
  assert.equal(guardado, JAR, 'la sesión tiene que quedar sembrada en el almacén');
  assert.equal(almacen.getItem('otra-clave'), null);

  almacen.setItem('x', '1');
  assert.equal(almacen.getItem('x'), '1');
  almacen.removeItem('x');
  assert.equal(almacen.getItem('x'), null);
});
