/* Cliente del backend, siempre con la sesión del usuario.

   Mismo camino que usa la app y que usa la función de push: la clave publicable
   viaja en el header apikey y el token del usuario en Authorization: Bearer. Las
   reglas por fila (RLS) son las que deciden qué se ve: el servidor MCP no filtra
   por dueño ni confía en nada de lo que le manda el modelo. */

import { createClient } from '@aws-amplifygen3/backend-client-js';

export const CODIGO_CREDENCIAL_RECHAZADA = 'invalid_credential';

export class SesionInvalida extends Error {}

export function crearBackendDelUsuario({ backendUrl, publishableKey, token, fetch } = {}) {
  if (!token) {
    throw new SesionInvalida(
      'Falta la sesión del usuario (MEDIDA_DIARIA_TOKEN). Sin sesión no se consulta nada.'
    );
  }

  const opciones = { webTokenProvider: () => token };
  if (fetch) opciones.global = { fetch };

  return createClient(backendUrl, publishableKey, opciones);
}

export function esCredencialRechazada(error) {
  if (!error) return false;
  const codigo = String(error.code || '').toLowerCase();
  const estado = Number(error.status || error.statusCode || 0);
  return codigo === CODIGO_CREDENCIAL_RECHAZADA || estado === 401;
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
        'La sesión venció o no es válida. Volvé a entrar a Medida Diaria y actualizá el token del servidor MCP.'
      );
    }
    throw new Error('No se pudo hablar con el backend: ' + (error?.message || 'error de red'));
  }

  const { data, error } = resultado || {};
  if (error) {
    if (esCredencialRechazada(error)) {
      throw new SesionInvalida(
        'La sesión venció o no es válida. Volvé a entrar a Medida Diaria y actualizá el token del servidor MCP.'
      );
    }
    throw new Error('El backend rechazó la consulta: ' + (error.message || error.code || 'error'));
  }
  return data;
}
