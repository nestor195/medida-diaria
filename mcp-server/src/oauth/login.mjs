/* Entrada a Medida Diaria desde la pantalla de consentimiento.

   Se entra con el mismo cliente del backend que usa la app. La sesión que sale
   de acá es la de ESTE cliente OAuth: queda guardada cifrada y es la que usa el
   servidor para consultar. Como es una sesión aparte, aparece en la lista de
   sesiones de la cuenta y se puede revocar sin tocar las demás. */

import { createClient } from '@aws-amplifygen3/backend-client-js';

const CLAVE = 'medida-diaria-oauth';

export async function iniciarSesion({ backendUrl, publishableKey, email, password, crearCliente = createClient }) {
  const datos = new Map();
  const almacen = {
    getItem: (clave) => (datos.has(clave) ? datos.get(clave) : null),
    setItem: (clave, valor) => datos.set(clave, valor),
    removeItem: (clave) => datos.delete(clave),
  };

  const backend = crearCliente(backendUrl, publishableKey, {
    auth: { authMode: 'token', storageKey: CLAVE, sessionStore: almacen, crossTabSync: false, locale: 'es' },
  });

  const { error } = await backend.auth.signIn.email({ email, password });
  if (error) return { error: error.code || error.message || 'no se pudo entrar' };

  const entrada = [...datos.entries()].find(([clave]) => clave.endsWith(':session'));
  if (!entrada) return { error: 'el backend no devolvió sesión' };

  /* Comprobación mínima: que la sesión sirva para leer. Si no, mejor fallar acá
     que dejar un token que no funciona. */
  const prueba = await backend.from('mediciones').select('id').limit(1);
  if (prueba.error) return { error: prueba.error.code || prueba.error.message || 'la sesión no puede leer' };

  return { sesion: entrada[1] };
}

/* Cierra la sesión del backend que quedó guardada con un token revocado, para
   que también desaparezca de la lista de sesiones de la cuenta. */
export async function cerrarSesion({ backendUrl, publishableKey, sesion, crearCliente = createClient }) {
  const { crearBackendConSesion } = await import('../sesion.mjs');
  try {
    const backend = crearBackendConSesion({ backendUrl, publishableKey, sesion, crearCliente });
    await backend.auth.signOut();
    return true;
  } catch {
    return false;
  }
}
