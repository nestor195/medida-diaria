#!/usr/bin/env node
/* Saca un token de sesión de Medida Diaria para probar el servidor MCP.

   Entra con email y contraseña como lo haría la app, pide la sesión y escribe
   el token en stdout (el resto de los mensajes van a stderr, así se puede
   capturar en una variable). El token es un secreto: no se comparte ni se pega
   en una conversación.

   Uso:
     MEDIDA_DIARIA_BACKEND_URL=... \
     MEDIDA_DIARIA_PUBLISHABLE_KEY=... \
     MEDIDA_DIARIA_EMAIL=... \
     MEDIDA_DIARIA_PASSWORD=... \
       node scripts/token.mjs

   Es para uso local. La app todavía no tiene un botón que muestre el token, y
   esa es la forma que le va a quedar cómoda a una persona. */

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

/* Modo token con la sesión en memoria: sin navegador no hay cookies de por
   medio, y así el cliente guarda la sesión él mismo. */
const backend = createClient(backendUrl, publishableKey, {
  auth: { authMode: 'token', sessionStore: 'memory', crossTabSync: false, locale: 'es' },
});

const { error } = await backend.auth.signIn.email({ email, password });
if (error) {
  console.error('No se pudo entrar: ' + (error.code || error.message || 'error'));
  process.exit(1);
}

const { data, error: errorSesion } = await backend.auth.getSession();
if (errorSesion || !data?.session?.access_token) {
  console.error('No hay sesión después de entrar: ' + (errorSesion?.message || 'sin datos'));
  process.exit(1);
}

const sesion = data.session;
const vence = sesion.expires_at ? new Date(sesion.expires_at * 1000).toISOString() : 'sin dato';

console.error(`Sesión de ${sesion.user?.email || email}. El token vence: ${vence}.`);
console.error('El token va en MEDIDA_DIARIA_TOKEN. No lo pegues en un chat.');
console.log(sesion.access_token);
