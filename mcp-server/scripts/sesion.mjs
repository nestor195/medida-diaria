#!/usr/bin/env node
/* Saca la sesión de Medida Diaria para el servidor MCP.

   Entra con email y contraseña como lo haría la app y escribe la sesión en
   stdout (los mensajes van a stderr, así se puede capturar en una variable).
   Es la credencial durable: el servidor saca de ella tokens nuevos cada vez
   que el de 15 minutos vence, así que no hay que volver a correr esto todos
   los días.

   Uso:
     MEDIDA_DIARIA_BACKEND_URL=... \
     MEDIDA_DIARIA_PUBLISHABLE_KEY=... \
     MEDIDA_DIARIA_EMAIL=... \
     MEDIDA_DIARIA_PASSWORD=... \
       node scripts/sesion.mjs

   La sesión es un secreto: no se comparte ni se pega en una conversación. */

import { createClient } from '@aws-amplifygen3/backend-client-js';

const backendUrl = (process.env.MEDIDA_DIARIA_BACKEND_URL || '').trim();
const publishableKey = (process.env.MEDIDA_DIARIA_PUBLISHABLE_KEY || '').trim();
const email = (process.env.MEDIDA_DIARIA_EMAIL || '').trim();
const password = process.env.MEDIDA_DIARIA_PASSWORD || '';

if (!backendUrl || !publishableKey || !email || !password) {
  console.error(
    'Faltan MEDIDA_DIARIA_BACKEND_URL, MEDIDA_DIARIA_PUBLISHABLE_KEY, MEDIDA_DIARIA_EMAIL o MEDIDA_DIARIA_PASSWORD.'
  );
  process.exit(1);
}

/* Almacén propio: en vez de localStorage, una tabla en memoria que después
   podemos leer. Ahí es donde el cliente guarda la sesión. */
const guardado = new Map();
const almacen = {
  getItem: (clave) => (guardado.has(clave) ? guardado.get(clave) : null),
  setItem: (clave, valor) => guardado.set(clave, valor),
  removeItem: (clave) => guardado.delete(clave),
};

const backend = createClient(backendUrl, publishableKey, {
  auth: { authMode: 'token', sessionStore: almacen, crossTabSync: false, locale: 'es' },
});

const { error } = await backend.auth.signIn.email({ email, password });
if (error) {
  console.error('No se pudo entrar: ' + (error.code || error.message || 'error'));
  process.exit(1);
}

const entrada = [...guardado.entries()].find(([clave]) => clave.endsWith(':session'));
if (!entrada) {
  console.error('El cliente no guardó ninguna sesión después de entrar.');
  process.exit(1);
}

const sesion = entrada[1];

/* Se comprueba que la sesión sirva de verdad: se pide un token y se hace una
   lectura mínima. Si esto falla, mejor saberlo ahora. */
const { data: datosSesion, error: errorSesion } = await backend.auth.getSession();
if (errorSesion || !datosSesion?.session?.access_token) {
  console.error('La sesión no sirve para pedir un token: ' + (errorSesion?.message || 'sin datos'));
  process.exit(1);
}

const lectura = await backend.from('mediciones').select('id').limit(1);
if (lectura.error) {
  console.error('La sesión no puede leer las mediciones: ' + (lectura.error.message || lectura.error.code));
  process.exit(1);
}

let vence = 'sin dato';
try {
  const cookies = JSON.parse(sesion);
  const conVencimiento = Object.values(cookies).find((entrada) => entrada && entrada.expires);
  if (conVencimiento) vence = new Date(conVencimiento.expires).toISOString();
} catch {}

console.error(`Sesión de ${datosSesion.session.user?.email || email}. Vence: ${vence}.`);
console.error('Va en MEDIDA_DIARIA_SESION (o en el header Authorization del servidor desplegado). No la pegues en un chat.');

console.log(sesion);
