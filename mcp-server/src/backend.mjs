/* Cliente del backend, siempre con la credencial del usuario.

   Dos formas de credencial, las dos con las reglas por fila de por medio:

   - token: el JWT de 15 minutos que devuelve la app. Sirve para probar, pero
     vence enseguida.
   - sesion: la sesión durable, de la que el cliente saca tokens nuevos solo.
     Es la que conviene para uso diario.

   Mismo camino que usa la app y que usa la función de push: la clave publicable
   viaja en el header apikey y la credencial del usuario en Authorization: Bearer.
   Las reglas por fila son las que deciden qué se ve: el servidor MCP no filtra
   por dueño ni confía en nada de lo que le manda el modelo. */

import { createClient } from '@aws-amplifygen3/backend-client-js';

import { SesionInvalida } from './errores.mjs';
import { crearBackendConSesion, leerCredencial } from './sesion.mjs';

export const CODIGO_CREDENCIAL_RECHAZADA = 'invalid_credential';

export { SesionInvalida };

export function crearBackendDelUsuario({ backendUrl, publishableKey, token, fetch } = {}) {
  if (!token) {
    throw new SesionInvalida(
      'Falta la credencial del usuario (MEDIDA_DIARIA_SESION o MEDIDA_DIARIA_TOKEN). Sin credencial no se consulta nada.'
    );
  }

  const opciones = { webTokenProvider: () => token };
  if (fetch) opciones.global = { fetch };

  return createClient(backendUrl, publishableKey, opciones);
}

/* Arma el cliente según lo que haya llegado: sesión durable o token. */
export function crearBackend({ backendUrl, publishableKey, credencial, fetch, crearCliente = createClient } = {}) {
  if (!credencial) {
    throw new SesionInvalida(
      'Falta la credencial del usuario: la sesión de Medida Diaria o un token. Sin eso no se consulta nada.'
    );
  }

  if (credencial.tipo === 'sesion') {
    const opciones = { backendUrl, publishableKey, sesion: credencial.valor };
    if (fetch) opciones.crearCliente = (url, clave, config) => crearCliente(url, clave, { ...config, global: { fetch } });
    else opciones.crearCliente = crearCliente;
    return crearBackendConSesion(opciones);
  }

  return crearBackendDelUsuario({ backendUrl, publishableKey, token: credencial.valor, fetch, crearCliente });
}

export { leerCredencial };

export function esCredencialRechazada(error) {
  if (!error) return false;
  const codigo = String(error.code || '').toLowerCase();
  const estado = Number(error.status || error.statusCode || 0);
  return codigo === CODIGO_CREDENCIAL_RECHAZADA || estado === 401;
}

/* La base contesta esto cuando la consulta llegó como anónima: la credencial no
   sirvió. Es el síntoma de una sesión pegada mal, y conviene decirlo así y no
   como un error de permisos de la tabla. */
export function esConsultaAnonima(error) {
  return String(error?.code || '') === '42501';
}

/* Espera el resultado de una consulta del SDK y traduce los errores a algo que
   el modelo pueda contarle a la persona: sesión vencida, o el motivo real. */
export async function consultar(consulta) {
  let resultado;
  try {
    resultado = await consulta;
  } catch (error) {
    if (esCredencialRechazada(error)) {
      throw new SesionInvalida(
        'La sesión venció o no es válida. Volvé a entrar a Medida Diaria y actualizá la credencial del servidor MCP.'
      );
    }
    if (esConsultaAnonima(error)) {
      throw new SesionInvalida(
        'El backend no reconoció la credencial y contestó como anónimo. Volvé a generar la sesión y actualizala.'
      );
    }
    throw new Error('No se pudo hablar con el backend: ' + (error?.message || 'error de red'));
  }

  const { data, error } = resultado || {};
  if (error) {
    if (esCredencialRechazada(error)) {
      throw new SesionInvalida(
        'La sesión venció o no es válida. Volvé a entrar a Medida Diaria y actualizá la credencial del servidor MCP.'
      );
    }
    if (esConsultaAnonima(error)) {
      throw new SesionInvalida(
        'El backend no reconoció la credencial y contestó como anónimo. Volvé a generar la sesión y actualizala.'
      );
    }
    throw new Error('El backend rechazó la consulta: ' + (error.message || error.code || 'error'));
  }
  return data;
}
