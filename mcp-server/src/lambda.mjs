/* Servidor MCP como función de AWS Lambda con Function URL.

   Cada pedido trae la sesión del usuario en el header Authorization (Bearer) y
   se consulta con ese token: las reglas por fila devuelven solo lo suyo. La
   función nunca usa una clave de servicio ni el rol service_role, así que no
   necesita el permiso amplifygen3:Connect que sí usa push-server para el
   recordatorio programado.

   El evento es el de una Function URL (payload 2.0). Se traduce a un Request
   web, se lo pasa al handler MCP y la respuesta vuelve como respuesta de
   Lambda. Sin estado entre pedidos: cada invocación arma su propio servidor. */

import { createMcpHandler } from '@modelcontextprotocol/server';

import { leerConfig } from './config.mjs';
import { crearBackend as armarBackend } from './backend.mjs';
import { leerCredencial } from './sesion.mjs';
import { crearServidor } from './server.mjs';
import { crearOauthDelEntorno } from './oauth/montaje.mjs';
import { esTokenOauth, valorBearer } from './oauth/rutas.mjs';

const SERVICIO = 'medida-diaria-mcp';
const VERSION = '0.1.0';

/* Headers que no se copian al Request web: los pone el runtime y, si vienen
   desalineados con el cuerpo, el cliente HTTP los rechaza. */
const HEADERS_QUE_NO_SE_COPIAN = new Set(['content-length', 'host', 'connection', 'transfer-encoding']);

function cabecera(event, nombre) {
  const buscado = nombre.toLowerCase();
  for (const [clave, valor] of Object.entries(event.headers || {})) {
    if (clave.toLowerCase() === buscado && valor != null) return String(valor);
  }
  return '';
}

/* La credencial del usuario viene en Authorization: Bearer. Puede ser la sesión
   durable (un JSON o el valor de la cookie) o un token de 15 minutos; se
   distingue sola y se valida en el mismo lugar. */
export function credencialDelPedido(event) {
  const autorizacion = cabecera(event, 'authorization').trim();
  const coincidencia = autorizacion.match(/^Bearer\s+(.+)$/i);
  if (!coincidencia) return null;
  try {
    return leerCredencial(coincidencia[1]);
  } catch {
    return null;
  }
}

/* El 401 de un cliente MCP tiene que decirle dónde autorizarse: con este
   header el cliente descubre el servidor de autorización solo (RFC 9728). Sin
   OAuth configurado no se manda, y todo sigue como antes. */
function cabeceraDeAutorizacion(config) {
  if (!config?.oauthIssuer) return {};
  const metadata = config.oauthIssuer.replace(/\/+$/, '') + '/.well-known/oauth-protected-resource';
  return { 'www-authenticate': `Bearer resource_metadata="${metadata}"` };
}

function respuestaJson(estado, cuerpo, headers = {}) {
  return {
    statusCode: estado,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
    body: JSON.stringify(cuerpo),
  };
}

/* La URL pública con la que el cliente llegó. Se usa como emisor del OAuth
   cuando no hay una fija configurada: el cliente descubre los endpoints con
   esta base, así que tiene que ser la misma por la que entró. */
function urlPublica(event) {
  const dominio = event?.requestContext?.domainName || '';
  if (!dominio) return '';
  return 'https://' + dominio;
}

function metodoDe(event) {
  return String(event?.requestContext?.http?.method || event?.httpMethod || 'POST').toUpperCase();
}

function pedidoWeb(event) {
  const metodo = metodoDe(event);
  const dominio = event?.requestContext?.domainName || 'localhost';
  const ruta = event?.rawPath || '/';
  const consulta = event?.rawQueryString ? '?' + event.rawQueryString : '';

  const headers = new Headers();
  for (const [nombre, valor] of Object.entries(event.headers || {})) {
    if (valor == null) continue;
    if (HEADERS_QUE_NO_SE_COPIAN.has(nombre.toLowerCase())) continue;
    headers.set(nombre, String(valor));
  }

  let cuerpo;
  if (metodo !== 'GET' && metodo !== 'HEAD' && event.body) {
    cuerpo = event.isBase64Encoded ? Buffer.from(event.body, 'base64') : event.body;
  }

  return new Request(`https://${dominio}${ruta}${consulta}`, { method: metodo, headers, body: cuerpo });
}

async function respuestaLambda(respuesta) {
  const headers = {};
  respuesta.headers.forEach((valor, nombre) => {
    headers[nombre] = valor;
  });

  const tipo = respuesta.headers.get('content-type') || '';
  const bytes = Buffer.from(await respuesta.arrayBuffer());

  /* Todo lo que produce el handler es texto (JSON o SSE). Si algún día
     devuelve otra cosa, se manda en base64 como pide Lambda. */
  const esTexto = tipo === '' || /^(text\/|application\/json|application\/.*\+json)/.test(tipo);
  if (esTexto) return { statusCode: respuesta.status, headers, body: bytes.toString('utf8') };

  return {
    statusCode: respuesta.status,
    headers,
    body: bytes.toString('base64'),
    isBase64Encoded: true,
  };
}

export function crearHandler({
  obtenerConfig = () => leerConfig(process.env, { requerirCredencial: false }),
  crearBackend = armarBackend,
  crearServidorMcp = crearServidor,
  crearOauth = crearOauthDelEntorno,
} = {}) {
  return async function handler(event) {
    const metodo = metodoDe(event);
    const ruta = event?.rawPath || '/';

    /* Chequeo de vida: sirve para probar el Function URL sin sesión y sin
       tocar datos. No dice nada del backend ni de la clave. */
    if (metodo === 'GET' && /^\/salud\/?$/.test(ruta)) {
      return respuestaJson(200, { ok: true, servicio: SERVICIO, version: VERSION });
    }

    /* El preflight del navegador lo contesta la Function URL cuando tiene CORS
       configurado. Si llega hasta acá, se contesta igual y sin tocar la base. */
    if (metodo === 'OPTIONS') return { statusCode: 204, headers: {}, body: '' };

    let config;
    try {
      config = obtenerConfig();
    } catch (error) {
      return respuestaJson(500, { error: 'La función no está configurada: ' + error.message });
    }

    /* Rutas del servidor de autorización (descubrimiento, registro, consentimiento,
       canje y revocación). Van antes del filtro de método porque varias son GET. */
    const emisor = config.oauthIssuer || urlPublica(event);
    const configOauth = { ...config, oauthIssuer: emisor };
    const oauth = crearOauth({ config: configOauth });
    if (oauth) {
      const respuesta = await oauth.atender(event);
      if (respuesta) return respuesta;
    }

    if (metodo !== 'POST') {
      return respuestaJson(
        405,
        { error: 'Este servidor MCP atiende POST. Para el chequeo de vida: GET /salud.' },
        { allow: 'POST' }
      );
    }

    /* Dos formas de entrar: un token OAuth emitido acá (mdat_...) o la sesión
       de Medida Diaria, que sigue funcionando igual que antes. */
    let backend;
    let alcance = null;
    const autorizacion = valorBearer(event);

    if (esTokenOauth(autorizacion)) {
      const acceso = oauth ? await oauth.resolverAcceso(autorizacion) : null;
      if (!acceso) {
        /* Las Function URLs renombran el header WWW-Authenticate, así que el
           dato también va en el cuerpo: un cliente que no lo lea del header
           puede descubrir el servidor de autorización igual. */
        return respuestaJson(
          401,
          {
            error: 'El token no sirve, venció o fue revocado. Volvé a autorizar el cliente.',
            resource_metadata: configOauth.oauthIssuer + '/.well-known/oauth-protected-resource',
          },
          cabeceraDeAutorizacion(configOauth)
        );
      }
      alcance = acceso.alcance;
      try {
        backend = crearBackend({ ...config, credencial: { tipo: 'sesion', valor: acceso.sesion } });
      } catch (error) {
        return respuestaJson(401, { error: error.message || 'Sesión inválida.' });
      }
    } else {
      const credencial = credencialDelPedido(event);
      if (!credencial) {
        return respuestaJson(
          401,
          {
            error:
              'Falta la credencial del usuario: mandá la sesión de Medida Diaria (o un token) en Authorization: Bearer <sesión>.',
            /* El primer pedido de un conector llega sin credencial: acá tiene
               que encontrar la dirección de descubrimiento, porque la Function
               URL renombra el header WWW-Authenticate. */
            resource_metadata: configOauth.oauthIssuer + '/.well-known/oauth-protected-resource',
          },
          cabeceraDeAutorizacion(configOauth)
        );
      }

      try {
        backend = crearBackend({ ...config, credencial });
      } catch (error) {
        return respuestaJson(401, { error: error.message || 'Sesión inválida.' });
      }
    }

    /* Respuesta por defecto del SDK: un cliente moderno recibe JSON y uno de
       2025 recibe un stream SSE. Las dos cosas llegan completas en el cuerpo de
       la Function URL, porque cada herramienta contesta en un solo mensaje. */
    const mcp = createMcpHandler(() => crearServidorMcp({ backend, zona: config.zona, alcance }), {
      onerror: (error) => console.error('mcp: ' + (error?.message || error)),
    });

    try {
      const respuesta = await mcp.fetch(pedidoWeb(event));
      return await respuestaLambda(respuesta);
    } catch (error) {
      console.error('mcp: ' + (error?.stack || error?.message || error));
      return respuestaJson(500, { error: 'Error interno del servidor MCP.' });
    } finally {
      await mcp.close();
    }
  };
}

export const handler = crearHandler();
