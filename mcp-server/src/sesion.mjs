/* Sesión durable de Medida Diaria.

   El token de acceso dura 15 minutos, así que no sirve como credencial fija.
   Lo que dura es la sesión: el backend emite tokens cortos a partir de ella, y
   el cliente del backend sabe hacerlo solo. Acá se guarda la sesión en el mismo
   formato que usa la app en el navegador (un JSON con las cookies de sesión) y
   se le entrega al cliente, que pide un token nuevo cuando el anterior vence.

   Lo que se le pide a la persona es ese JSON, o el valor de la cookie de sesión
   a secas. Las dos formas valen y se normalizan acá. */

import { createClient } from '@aws-amplifygen3/backend-client-js';

import { SesionInvalida } from './errores.mjs';

/* Nombre con el que el cliente guarda la sesión en el almacén que le pasemos.
   No hace falta que coincida con el de la app: el almacén es nuestro. */
export const CLAVE_DE_ALMACEN = 'medida-diaria-mcp';

const NOMBRE_COOKIE = '__Host-amplifygen3.session_token';
const NOMBRES_DE_COOKIE = [
  '__Host-amplifygen3.session_token',
  '__Secure-amplifygen3.session_token',
  'amplifygen3.session_token',
];

const FORMA_DE_TOKEN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

function nombreDeCookieConocido(nombre) {
  return NOMBRES_DE_COOKIE.includes(nombre);
}

/* Un JSON con las cookies de sesión, tal como lo guarda la app. */
function normalizarJson(texto) {
  let datos;
  try {
    datos = JSON.parse(texto);
  } catch {
    throw new SesionInvalida('La sesión no es un JSON válido. Copiala de nuevo desde la app o desde el script.');
  }
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) {
    throw new SesionInvalida('La sesión no tiene la forma esperada.');
  }

  /* Si alguien pegó solo la entrada de la cookie, se envuelve. */
  if (typeof datos.value === 'string') {
    return JSON.stringify({ [NOMBRE_COOKIE]: { value: datos.value, ...(datos.expires ? { expires: datos.expires } : {}) } });
  }

  const entradas = Object.entries(datos).filter(
    ([nombre, entrada]) => entrada && typeof entrada === 'object' && typeof entrada.value === 'string' && (nombreDeCookieConocido(nombre) || nombre)
  );
  if (!entradas.length) {
    throw new SesionInvalida('La sesión no trae ninguna cookie de sesión. Copiala de nuevo desde la app o desde el script.');
  }
  return JSON.stringify(Object.fromEntries(entradas));
}

/* `nombre=valor` o el valor pelado de la cookie. */
function normalizarCookie(texto) {
  const limpio = texto.trim().replace(/^cookie:\s*/i, '');
  const corte = limpio.indexOf('=');
  if (corte > 0) {
    const nombre = limpio.slice(0, corte).trim();
    const valor = limpio.slice(corte + 1).trim();
    if (nombreDeCookieConocido(nombre) && valor) {
      return JSON.stringify({ [nombre]: { value: valor } });
    }
  }
  if (!limpio) throw new SesionInvalida('La sesión está vacía.');
  return JSON.stringify({ [NOMBRE_COOKIE]: { value: limpio } });
}

/* Qué es lo que llegó: la sesión durable o un token de 15 minutos. */
export function leerCredencial(texto) {
  const valor = String(texto ?? '').trim();
  if (!valor) return null;

  if (valor.startsWith('{')) return { tipo: 'sesion', valor: normalizarJson(valor) };
  if (FORMA_DE_TOKEN.test(valor)) return { tipo: 'token', valor };
  return { tipo: 'sesion', valor: normalizarCookie(valor) };
}

export function crearBackendConSesion({ backendUrl, publishableKey, sesion, crearCliente = createClient }) {
  const jar = String(sesion).trim().startsWith('{') ? normalizarJson(sesion) : normalizarCookie(sesion);
  const datos = new Map([[`${CLAVE_DE_ALMACEN}:session`, jar]]);

  const almacen = {
    getItem: (clave) => (datos.has(clave) ? datos.get(clave) : null),
    setItem: (clave, valor) => datos.set(clave, valor),
    removeItem: (clave) => datos.delete(clave),
  };

  /* authMode token: la sesión viaja en el header y no depende de cookies del
     navegador. El cliente pide el token corto cuando lo necesita y lo renueva
     solo cuando vence, así que el servidor puede quedar días con la misma
     sesión. */
  return crearCliente(backendUrl, publishableKey, {
    auth: {
      authMode: 'token',
      storageKey: CLAVE_DE_ALMACEN,
      sessionStore: almacen,
      crossTabSync: false,
      locale: 'es',
    },
  });
}
