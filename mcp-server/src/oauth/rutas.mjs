/* Servidor de autorización OAuth 2.1 del servidor MCP.

   Endpoints, todos en la misma Function URL que el servidor MCP:

     GET  /.well-known/oauth-protected-resource   qué recurso protege y quién autoriza
     GET  /.well-known/oauth-authorization-server  metadata del servidor de autorización
     POST /register                                registro dinámico de clientes
     GET  /authorize                               formulario de consentimiento
     POST /authorize                               entra a Medida Diaria y autoriza
     POST /token                                   canje del código y refresh
     POST /revoke                                  corta el acceso de un cliente

   Solo se aceptan clientes públicos con PKCE (S256): un cliente de escritorio no
   puede guardar un secreto, así que el secreto no aportaría nada y PKCE es lo
   que impide que un código robado se canjee. */

import {
  ALCANCES,
  ALCANCE_LECTURA,
  ALCANCE_ESCRITURA,
  NOMBRE_SERVICIO,
  VIDA_ACCESO,
  VIDA_PEDIDO,
  VIDA_REFRESCO,
  ACCESO_PREFIJO,
  REFRESCO_PREFIJO,
} from './constantes.mjs';
import { azar, huella, normalizarAlcances, segundosAhora, textoAlcances, vencido } from './tokens.mjs';
import { paginaAutorizar, paginaError, paginaHecho } from './html.mjs';

function json(estado, cuerpo, headers = {}) {
  return {
    statusCode: estado,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
    body: JSON.stringify(cuerpo),
  };
}

/* Chrome aplica form-action tambien a los redirects que siguen a un POST de
   formulario. Con "form-action 'self'" el 302 al callback del cliente (por
   ejemplo http://127.0.0.1:19876/...) queda bloqueado y el boton "Autorizar"
   parece no hacer nada. Por eso la pantalla de consentimiento suma el origen
   del redirect_uri ya validado contra el cliente registrado. */
function origenDe(uri) {
  try {
    return new URL(uri).origin;
  } catch {
    return '';
  }
}

function html(estado, texto, extra = {}) {
  const formAction = extra.formAction ? " form-action 'self' " + extra.formAction : " form-action 'self'";
  return {
    statusCode: estado,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline';" + formAction + "; base-uri 'none'",
    },
    body: texto,
  };
}

function redirigir(location) {
  return { statusCode: 302, headers: { location, 'cache-control': 'no-store' }, body: '' };
}

function cuerpoCrudo(event) {
  if (!event?.body) return '';
  return event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : String(event.body);
}

function formulario(event) {
  const crudo = cuerpoCrudo(event);
  const tipo = String(event?.headers?.['content-type'] || event?.headers?.['Content-Type'] || '').toLowerCase();
  if (tipo.includes('application/json')) {
    try {
      return new URLSearchParams(Object.entries(JSON.parse(crudo)).map(([k, v]) => [k, String(v)]));
    } catch {
      return new URLSearchParams();
    }
  }
  return new URLSearchParams(crudo);
}

function consulta(event) {
  const crudo = event?.rawQueryString || '';
  return new URLSearchParams(crudo);
}

export function valorBearer(event) {
  for (const [clave, valor] of Object.entries(event?.headers || {})) {
    if (clave.toLowerCase() !== 'authorization' || valor == null) continue;
    const coincidencia = String(valor).match(/^Bearer\s+(.+)$/i);
    if (coincidencia) return coincidencia[1].trim();
  }
  return '';
}

export function esTokenOauth(valor) {
  return typeof valor === 'string' && (valor.startsWith(ACCESO_PREFIJO) || valor.startsWith(REFRESCO_PREFIJO));
}

function uriValida(texto) {
  try {
    const url = new URL(texto);
    if (url.protocol === 'https:') return true;
    if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return true;
    return false;
  } catch {
    return false;
  }
}

function dominioDe(uri) {
  try {
    return new URL(uri).host;
  } catch {
    return uri;
  }
}

export function crearRouterOauth({
  config,
  almacen,
  sobre,
  emisor,
  iniciarSesion,
  cerrarSesion,
  ahora = () => Date.now(),
  registrar = (mensaje) => console.log(mensaje),
} = {}) {
  const emisorUrl = String(config.issuer || '').replace(/\/+$/, '');
  const recurso = emisorUrl + '/';
  const metadataRecurso = `${emisorUrl}/.well-known/oauth-protected-resource`;

  function metadataDelRecurso() {
    return {
      resource: recurso,
      resource_name: NOMBRE_SERVICIO,
      authorization_servers: [emisorUrl],
      scopes_supported: ALCANCES,
      bearer_methods_supported: ['header'],
      resource_documentation: 'https://medida-diaria.amplify.app',
    };
  }

  function metadataDelServidor() {
    return {
      issuer: emisorUrl,
      service_documentation: 'https://medida-diaria.amplify.app',
      authorization_endpoint: emisorUrl + '/authorize',
      token_endpoint: emisorUrl + '/token',
      registration_endpoint: emisorUrl + '/register',
      revocation_endpoint: emisorUrl + '/revoke',
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ALCANCES,
    };
  }

  async function registrarCliente(event) {
    let datos;
    try {
      datos = JSON.parse(cuerpoCrudo(event) || '{}');
    } catch {
      return json(400, { error: 'invalid_client_metadata', error_description: 'El cuerpo no es JSON.' });
    }

    const uris = Array.isArray(datos.redirect_uris) ? datos.redirect_uris.map(String) : [];
    if (!uris.length) {
      return json(400, { error: 'invalid_redirect_uri', error_description: 'Falta redirect_uris.' });
    }
    const malas = uris.filter((u) => !uriValida(u));
    if (malas.length) {
      return json(400, {
        error: 'invalid_redirect_uri',
        error_description: 'Solo se aceptan https o http en localhost: ' + malas.join(', '),
      });
    }

    const id = 'mdc_' + azar(16);
    const nombre = String(datos.client_name || datos.client_id || 'Cliente MCP').slice(0, 120);
    const creado = segundosAhora(ahora);

    await almacen.guardar({
      pk: 'client#' + id,
      tipo: 'cliente',
      client_id: id,
      nombre,
      redirect_uris: uris,
      creado,
      exp: creado + 365 * 24 * 60 * 60,
    });
    registrar('oauth: cliente registrado ' + id);

    return json(
      201,
      {
        client_id: id,
        client_id_issued_at: creado,
        client_name: nombre,
        redirect_uris: uris,
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        scope: textoAlcances(ALCANCES),
      },
      { pragma: 'no-cache' }
    );
  }

  async function mostrarConsentimiento(event) {
    const q = consulta(event);
    const clienteId = q.get('client_id') || '';
    const redirectUri = q.get('redirect_uri') || '';
    const desafio = q.get('code_challenge') || '';
    const metodo = q.get('code_challenge_method') || '';
    const tipoRespuesta = q.get('response_type') || '';
    const estado = q.get('state') || '';

    const cliente = clienteId ? await almacen.traer('client#' + clienteId) : null;
    if (!cliente) {
      return html(400, paginaError({ titulo: 'Cliente desconocido', mensaje: 'La aplicación que pide el acceso no está registrada.' }));
    }
    if (!Array.isArray(cliente.redirect_uris) || !cliente.redirect_uris.includes(redirectUri)) {
      return html(400, paginaError({ titulo: 'Dirección no permitida', mensaje: 'La dirección de vuelta no coincide con la registrada para esa aplicación.' }));
    }
    if (tipoRespuesta !== 'code') {
      const u = new URL(redirectUri);
      u.searchParams.set('error', 'unsupported_response_type');
      if (estado) u.searchParams.set('state', estado);
      return redirigir(u.toString());
    }
    if (!desafio || metodo !== 'S256') {
      const u = new URL(redirectUri);
      u.searchParams.set('error', 'invalid_request');
      u.searchParams.set('error_description', 'Hace falta PKCE con S256.');
      if (estado) u.searchParams.set('state', estado);
      return redirigir(u.toString());
    }

    const pedidos = normalizarAlcances(q.get('scope'), ALCANCES);
    const requestId = azar(18);
    const creado = segundosAhora(ahora);
    await almacen.guardar({
      pk: 'req#' + requestId,
      tipo: 'pedido',
      client_id: clienteId,
      redirect_uri: redirectUri,
      state: estado,
      desafio,
      alcances: pedidos,
      creado,
      exp: creado + VIDA_PEDIDO,
    });

    return html(
      200,
      paginaAutorizar({
        cliente: cliente.nombre,
        dominio: dominioDe(redirectUri),
        requestId,
        pideEscritura: pedidos.includes(ALCANCE_ESCRITURA),
      }),
      { formAction: origenDe(redirectUri) }
    );
  }

  async function resolverConsentimiento(event) {
    const f = formulario(event);
    const requestId = f.get('request_id') || '';
    const email = (f.get('email') || '').trim();
    const password = f.get('password') || '';
    const eleccion = f.get('alcance') === 'lectura_escritura' ? 'lectura_escritura' : 'lectura';

    const pedido = requestId ? await almacen.traer('req#' + requestId) : null;
    if (!pedido || vencido(pedido, ahora)) {
      return html(
        400,
        paginaError({
          titulo: 'Se venció el pedido',
          mensaje: 'El formulario quedó abierto demasiado tiempo. Volvé a empezar desde la aplicación.',
        })
      );
    }

    const cliente = await almacen.traer('client#' + pedido.client_id);
    if (!cliente) {
      return html(400, paginaError({ titulo: 'Cliente desconocido', mensaje: 'La aplicación ya no está registrada.' }));
    }

    if (!email || !password) {
      return html(
        400,
        paginaAutorizar({
          cliente: cliente.nombre,
          dominio: dominioDe(pedido.redirect_uri),
          requestId,
          pideEscritura: pedido.alcances.includes(ALCANCE_ESCRITURA),
          error: 'Completá el email y la contraseña.',
        }),
        { formAction: origenDe(pedido.redirect_uri) }
      );
    }

    const ingreso = await iniciarSesion({ email, password });
    if (ingreso.error) {
      registrar('oauth: ingreso rechazado (' + ingreso.error + ')');
      return html(
        401,
        paginaAutorizar({
          cliente: cliente.nombre,
          dominio: dominioDe(pedido.redirect_uri),
          requestId,
          pideEscritura: pedido.alcances.includes(ALCANCE_ESCRITURA),
          error: 'No pudimos entrar con ese email y contraseña. Probá de nuevo.',
          email,
        }),
        { formAction: origenDe(pedido.redirect_uri) }
      );
    }

    const alcances = pedido.alcances.includes(ALCANCE_ESCRITURA) && eleccion === 'lectura_escritura'
      ? [ALCANCE_LECTURA, ALCANCE_ESCRITURA]
      : [ALCANCE_LECTURA];

    const sesionCifrada = await sobre.cifrar(ingreso.sesion);
    const codigo = await emisor.emitirCodigo({
      clienteId: pedido.client_id,
      redirectUri: pedido.redirect_uri,
      desafio: pedido.desafio,
      alcance: alcances,
      sesionCifrada,
      usuario: { email },
    });
    await almacen.borrar('req#' + requestId);

    const u = new URL(pedido.redirect_uri);
    u.searchParams.set('code', codigo);
    if (pedido.state) u.searchParams.set('state', pedido.state);
    registrar('oauth: código emitido para ' + pedido.client_id + ' alcance ' + textoAlcances(alcances));
    return redirigir(u.toString());
  }

  function errorToken(estado, error, descripcion) {
    return json(estado, { error, ...(descripcion ? { error_description: descripcion } : {}) });
  }

  async function canjear(event) {
    const f = formulario(event);
    const tipo = f.get('grant_type') || '';
    const clienteId = f.get('client_id') || '';

    if (tipo === 'authorization_code') {
      const codigo = f.get('code') || '';
      const redirectUri = f.get('redirect_uri') || '';
      const verificador = f.get('code_verifier') || '';
      if (!codigo || !clienteId) return errorToken(400, 'invalid_request', 'Faltan code o client_id.');

      const canje = await emisor.canjearCodigo({ codigo, clienteId, redirectUri, verificador });
      if (canje.error === 'invalid_pkce') return errorToken(400, 'invalid_grant', 'El code_verifier no corresponde al code_challenge.');
      if (canje.error) return errorToken(400, 'invalid_grant', 'El código no sirve, venció o ya se usó.');

      const { item } = canje;
      const alcances = String(item.alcance || '').split(' ').filter(Boolean);
      const emitido = await emisor.emitir({
        clienteId,
        alcance: alcances,
        sesionCifrada: item.sesion,
        usuario: item.usuario,
      });
      registrar('oauth: token emitido para ' + clienteId);
      return json(200, {
        access_token: emitido.acceso,
        token_type: 'Bearer',
        expires_in: VIDA_ACCESO,
        refresh_token: emitido.refresco,
        scope: textoAlcances(alcances),
      });
    }

    if (tipo === 'refresh_token') {
      const refresco = f.get('refresh_token') || '';
      if (!refresco || !clienteId) return errorToken(400, 'invalid_request', 'Faltan refresh_token o client_id.');

      const canje = await emisor.canjearRefresco({ refresco, clienteId });
      if (canje.error) return errorToken(400, 'invalid_grant', 'El refresh token no sirve, venció o ya se usó.');

      const { item } = canje;
      const alcances = String(item.alcance || '').split(' ').filter(Boolean);
      const emitido = await emisor.emitir({
        clienteId,
        alcance: alcances,
        sesionCifrada: item.sesion,
        usuario: item.usuario,
        grantId: item.grant_id,
      });
      registrar('oauth: token renovado para ' + clienteId);
      return json(200, {
        access_token: emitido.acceso,
        token_type: 'Bearer',
        expires_in: VIDA_ACCESO,
        refresh_token: emitido.refresco,
        scope: textoAlcances(alcances),
      });
    }

    return errorToken(400, 'unsupported_grant_type', 'Solo authorization_code y refresh_token.');
  }

  async function revocar(event) {
    const f = formulario(event);
    const token = f.get('token') || '';
    const resultado = await emisor.revocar(token);

    /* Si el token existía, se cierra también la sesión del backend que se había
       creado para ese cliente: así desaparece de la lista de sesiones de la
       cuenta y no queda nada vivo del otro lado. */
    if (resultado.revocado && resultado.item?.sesion) {
      try {
        const sesion = await sobre.descifrar(resultado.item.sesion);
        await cerrarSesion({ sesion });
      } catch (error) {
        registrar('oauth: no se pudo cerrar la sesión del backend (' + (error?.message || error) + ')');
      }
    }
    registrar('oauth: revocación pedida (' + (resultado.revocado ? 'token encontrado' : 'sin token') + ')');
    return { statusCode: 200, headers: { 'cache-control': 'no-store' }, body: '' };
  }

  /* Devuelve la respuesta, o null si la ruta no es de este servidor. */
  return async function atender(event) {
    const metodo = String(event?.requestContext?.http?.method || event?.httpMethod || 'POST').toUpperCase();
    const ruta = String(event?.rawPath || '/');

    if (metodo === 'GET' && ruta.startsWith('/.well-known/oauth-protected-resource')) {
      return json(200, metadataDelRecurso());
    }
    if (metodo === 'GET' && ruta.startsWith('/.well-known/oauth-authorization-server')) {
      return json(200, metadataDelServidor());
    }
    if (metodo === 'POST' && /^\/register\/?$/.test(ruta)) return registrarCliente(event);
    if (metodo === 'GET' && /^\/authorize\/?$/.test(ruta)) return mostrarConsentimiento(event);
    if (metodo === 'POST' && /^\/authorize\/?$/.test(ruta)) return resolverConsentimiento(event);
    if (metodo === 'POST' && /^\/token\/?$/.test(ruta)) return canjear(event);
    if (metodo === 'POST' && /^\/revoke\/?$/.test(ruta)) return revocar(event);

    return null;
  };
}

