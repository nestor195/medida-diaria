/* Pruebas del servidor de autorización OAuth: descubrimiento, registro,
   consentimiento, canje, refresh y revocación.

   Todo corre contra un almacén en memoria y un cifrado de mentira; no hay red,
   ni AWS, ni cuenta de nadie. El ingreso a Medida Diaria está simulado: la
   contraseña buena es "buena". */

import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';

import { crearAlmacenEnMemoria } from '../src/oauth/almacen.mjs';
import { crearSobreEnMemoria } from '../src/oauth/sobre.mjs';
import { crearEmisor, huella } from '../src/oauth/tokens.mjs';
import { crearRouterOauth } from '../src/oauth/rutas.mjs';
import { ALCANCE_ESCRITURA, ALCANCE_LECTURA } from '../src/oauth/constantes.mjs';

const EMISOR = 'https://mcp.invalido';
const SESION = JSON.stringify({ '__Host-amplifygen3.session_token': { value: 'sesion-de-prueba' } });
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

function evento({ metodo = 'POST', ruta = '/', query = '', cuerpo, headers = {} } = {}) {
  return {
    version: '2.0',
    rawPath: ruta,
    rawQueryString: query,
    headers: { 'content-type': 'application/json', ...headers },
    requestContext: { http: { method: metodo, path: ruta }, domainName: 'mcp.invalido' },
    body: cuerpo === undefined ? null : typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo),
    isBase64Encoded: false,
  };
}

function armar() {
  const almacen = crearAlmacenEnMemoria();
  const sobre = crearSobreEnMemoria();
  let t = Date.parse('2026-12-14T00:00:00.000Z');
  const ahora = () => t;
  const emisor = crearEmisor({ almacen, sobre, ahora });
  const cerradas = [];
  const router = crearRouterOauth({
    config: { issuer: EMISOR, backendUrl: 'https://backend.invalido', publishableKey: 'clave' },
    almacen,
    sobre,
    emisor,
    ahora,
    iniciarSesion: async ({ email, password }) =>
      password === 'buena' ? { sesion: SESION } : { error: 'INVALID_EMAIL_OR_PASSWORD' },
    cerrarSesion: async ({ sesion }) => {
      cerradas.push(sesion);
      return true;
    },
    registrar: () => {},
  });
  return { router, almacen, emisor, sobre, cerradas, avanzar: (segundos) => (t += segundos * 1000) };
}

async function registrarCliente(router, { redirect = REDIRECT, nombre = 'Claude' } = {}) {
  const salida = await router(
    evento({
      ruta: '/register',
      cuerpo: { client_name: nombre, redirect_uris: [redirect], token_endpoint_auth_method: 'none' },
    })
  );
  assert.equal(salida.statusCode, 201);
  return JSON.parse(salida.body);
}

function desafioYVerificador() {
  const verificador = 'v'.repeat(43) + '1234567';
  const desafio = crypto.createHash('sha256').update(verificador).digest('base64url');
  return { verificador, desafio };
}

test('el descubrimiento del recurso dice quién autoriza y qué alcances hay', async () => {
  const { router } = armar();
  const salida = await router(evento({ metodo: 'GET', ruta: '/.well-known/oauth-protected-resource' }));
  assert.equal(salida.statusCode, 200);
  const datos = JSON.parse(salida.body);
  assert.equal(datos.resource, EMISOR + '/');
  assert.deepEqual(datos.authorization_servers, [EMISOR]);
  assert.deepEqual(datos.scopes_supported, [ALCANCE_LECTURA, ALCANCE_ESCRITURA]);
  assert.deepEqual(datos.bearer_methods_supported, ['header']);
});

test('el descubrimiento del servidor de autorización trae los endpoints', async () => {
  const { router } = armar();
  const salida = await router(evento({ metodo: 'GET', ruta: '/.well-known/oauth-authorization-server' }));
  const datos = JSON.parse(salida.body);
  assert.equal(datos.issuer, EMISOR);
  assert.equal(datos.authorization_endpoint, EMISOR + '/authorize');
  assert.equal(datos.token_endpoint, EMISOR + '/token');
  assert.equal(datos.registration_endpoint, EMISOR + '/register');
  assert.equal(datos.revocation_endpoint, EMISOR + '/revoke');
  assert.deepEqual(datos.code_challenge_methods_supported, ['S256']);
  assert.deepEqual(datos.token_endpoint_auth_methods_supported, ['none']);
});

test('el registro dinámico devuelve un cliente público sin secreto', async () => {
  const { router } = armar();
  const cliente = await registrarCliente(router);
  assert.match(cliente.client_id, /^mdc_/);
  assert.equal(cliente.token_endpoint_auth_method, 'none');
  assert.deepEqual(cliente.redirect_uris, [REDIRECT]);
  assert.deepEqual(cliente.grant_types, ['authorization_code', 'refresh_token']);
});

test('el registro rechaza direcciones que no son https ni localhost', async () => {
  const { router } = armar();
  const salida = await router(
    evento({ ruta: '/register', cuerpo: { redirect_uris: ['http://ejemplo.com/vuelta'] } })
  );
  assert.equal(salida.statusCode, 400);
  assert.equal(JSON.parse(salida.body).error, 'invalid_redirect_uri');

  const local = await router(
    evento({ ruta: '/register', cuerpo: { redirect_uris: ['http://localhost:3334/callback'] } })
  );
  assert.equal(local.statusCode, 201);
});

test('el consentimiento pide PKCE S256 y un cliente conocido', async () => {
  const { router } = armar();
  const cliente = await registrarCliente(router);
  const { desafio } = desafioYVerificador();

  const desconocido = await router(
    evento({
      metodo: 'GET',
      ruta: '/authorize',
      query: `response_type=code&client_id=mdc_noexiste&redirect_uri=${encodeURIComponent(REDIRECT)}&code_challenge=${desafio}&code_challenge_method=S256`,
    })
  );
  assert.equal(desconocido.statusCode, 400);
  /* La página de error tiene que traer el motivo: una respuesta 400 vacía deja
     a la persona mirando una pantalla en blanco sin saber qué pasó. */
  assert.match(desconocido.headers['content-type'], /text\/html/);
  assert.match(desconocido.body, /no está registrada/);

  const sinPkce = await router(
    evento({
      metodo: 'GET',
      ruta: '/authorize',
      query: `response_type=code&client_id=${cliente.client_id}&redirect_uri=${encodeURIComponent(REDIRECT)}`,
    })
  );
  assert.equal(sinPkce.statusCode, 302);
  assert.match(sinPkce.headers.location, /error=invalid_request/);

  const otraVuelta = await router(
    evento({
      metodo: 'GET',
      ruta: '/authorize',
      query: `response_type=code&client_id=${cliente.client_id}&redirect_uri=${encodeURIComponent('https://otro.invalido/cb')}&code_challenge=${desafio}&code_challenge_method=S256`,
    })
  );
  assert.equal(otraVuelta.statusCode, 400);
  assert.match(otraVuelta.body, /no coincide con la registrada/);
});

test('el formulario muestra el cliente y guarda el pedido', async () => {
  const { router } = armar();
  const cliente = await registrarCliente(router, { nombre: 'Claude Desktop' });
  const { desafio } = desafioYVerificador();
  const salida = await router(
    evento({
      metodo: 'GET',
      ruta: '/authorize',
      query: `response_type=code&client_id=${cliente.client_id}&redirect_uri=${encodeURIComponent(REDIRECT)}&code_challenge=${desafio}&code_challenge_method=S256&state=xyz&scope=${encodeURIComponent('mediciones:read mediciones:write')}`,
    })
  );
  assert.equal(salida.statusCode, 200);
  assert.match(salida.body, /Claude Desktop/);
  assert.match(salida.body, /name="request_id"/);
  assert.match(salida.body, /name="alcance"/);
  assert.match(salida.headers['content-security-policy'], /form-action 'self'/);
});

test('con la contraseña equivocada no se emite nada y se avisa', async () => {
  const { router, almacen } = armar();
  const cliente = await registrarCliente(router);
  const { desafio } = desafioYVerificador();
  const form = await router(
    evento({
      metodo: 'GET',
      ruta: '/authorize',
      query: `response_type=code&client_id=${cliente.client_id}&redirect_uri=${encodeURIComponent(REDIRECT)}&code_challenge=${desafio}&code_challenge_method=S256`,
    })
  );
  const requestId = /name="request_id" value="([^"]+)"/.exec(form.body)[1];

  const salida = await router(
    evento({
      ruta: '/authorize',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `request_id=${requestId}&email=nestor%40ejemplo.com&password=mala&alcance=lectura`,
    })
  );
  assert.equal(salida.statusCode, 401);
  assert.match(salida.body, /No pudimos entrar/);
  const codigos = [...almacen.datos.keys()].filter((k) => k.startsWith('code#'));
  assert.equal(codigos.length, 0);
});

test('el flujo completo: código, canje, token que sirve y código que no se repite', async () => {
  const { router, emisor } = armar();
  const cliente = await registrarCliente(router);
  const { verificador, desafio } = desafioYVerificador();

  const form = await router(
    evento({
      metodo: 'GET',
      ruta: '/authorize',
      query: `response_type=code&client_id=${cliente.client_id}&redirect_uri=${encodeURIComponent(REDIRECT)}&code_challenge=${desafio}&code_challenge_method=S256&state=abc123&scope=mediciones:read`,
    })
  );
  const requestId = /name="request_id" value="([^"]+)"/.exec(form.body)[1];

  const autorizado = await router(
    evento({
      ruta: '/authorize',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `request_id=${requestId}&email=nestor%40ejemplo.com&password=buena&alcance=lectura`,
    })
  );
  assert.equal(autorizado.statusCode, 302);
  const destino = new URL(autorizado.headers.location);
  assert.equal(destino.searchParams.get('state'), 'abc123');
  const codigo = destino.searchParams.get('code');
  assert.ok(codigo);

  const canje = await router(
    evento({
      ruta: '/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `grant_type=authorization_code&code=${codigo}&redirect_uri=${encodeURIComponent(REDIRECT)}&client_id=${cliente.client_id}&code_verifier=${verificador}`,
    })
  );
  assert.equal(canje.statusCode, 200);
  const tokens = JSON.parse(canje.body);
  assert.match(tokens.access_token, /^mdat_/);
  assert.match(tokens.refresh_token, /^mdrt_/);
  assert.equal(tokens.token_type, 'Bearer');
  assert.equal(tokens.expires_in, 3600);
  assert.equal(tokens.scope, ALCANCE_LECTURA);

  const acceso = await emisor.validarAcceso(tokens.access_token);
  assert.ok(acceso);
  assert.deepEqual(acceso.alcance, [ALCANCE_LECTURA]);
  assert.equal(acceso.sesionCifrada, Buffer.from(SESION).toString('base64'));

  const repetido = await router(
    evento({
      ruta: '/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `grant_type=authorization_code&code=${codigo}&redirect_uri=${encodeURIComponent(REDIRECT)}&client_id=${cliente.client_id}&code_verifier=${verificador}`,
    })
  );
  assert.equal(repetido.statusCode, 400);
  assert.equal(JSON.parse(repetido.body).error, 'invalid_grant');
});

test('un code_verifier que no corresponde no canjea el código', async () => {
  const { router } = armar();
  const cliente = await registrarCliente(router);
  const { desafio } = desafioYVerificador();
  const form = await router(
    evento({
      metodo: 'GET',
      ruta: '/authorize',
      query: `response_type=code&client_id=${cliente.client_id}&redirect_uri=${encodeURIComponent(REDIRECT)}&code_challenge=${desafio}&code_challenge_method=S256`,
    })
  );
  const requestId = /name="request_id" value="([^"]+)"/.exec(form.body)[1];
  const autorizado = await router(
    evento({
      ruta: '/authorize',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `request_id=${requestId}&email=a%40b.com&password=buena&alcance=lectura`,
    })
  );
  const codigo = new URL(autorizado.headers.location).searchParams.get('code');

  const canje = await router(
    evento({
      ruta: '/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `grant_type=authorization_code&code=${codigo}&redirect_uri=${encodeURIComponent(REDIRECT)}&client_id=${cliente.client_id}&code_verifier=${'z'.repeat(50)}`,
    })
  );
  assert.equal(canje.statusCode, 400);
  assert.equal(JSON.parse(canje.body).error, 'invalid_grant');
});

test('si el usuario elige lectura y escritura, el token lo dice', async () => {
  const { router, emisor } = armar();
  const cliente = await registrarCliente(router);
  const { verificador, desafio } = desafioYVerificador();
  const form = await router(
    evento({
      metodo: 'GET',
      ruta: '/authorize',
      query: `response_type=code&client_id=${cliente.client_id}&redirect_uri=${encodeURIComponent(REDIRECT)}&code_challenge=${desafio}&code_challenge_method=S256&scope=${encodeURIComponent('mediciones:read mediciones:write')}`,
    })
  );
  const requestId = /name="request_id" value="([^"]+)"/.exec(form.body)[1];
  const autorizado = await router(
    evento({
      ruta: '/authorize',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `request_id=${requestId}&email=a%40b.com&password=buena&alcance=lectura_escritura`,
    })
  );
  const codigo = new URL(autorizado.headers.location).searchParams.get('code');
  const canje = await router(
    evento({
      ruta: '/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `grant_type=authorization_code&code=${codigo}&redirect_uri=${encodeURIComponent(REDIRECT)}&client_id=${cliente.client_id}&code_verifier=${verificador}`,
    })
  );
  const tokens = JSON.parse(canje.body);
  assert.equal(tokens.scope, 'mediciones:read mediciones:write');
  const acceso = await emisor.validarAcceso(tokens.access_token);
  assert.deepEqual(acceso.alcance, [ALCANCE_LECTURA, ALCANCE_ESCRITURA]);
});

test('si el cliente pide escritura pero el usuario elige solo lectura, queda lectura', async () => {
  const { router } = armar();
  const cliente = await registrarCliente(router);
  const { verificador, desafio } = desafioYVerificador();
  const form = await router(
    evento({
      metodo: 'GET',
      ruta: '/authorize',
      query: `response_type=code&client_id=${cliente.client_id}&redirect_uri=${encodeURIComponent(REDIRECT)}&code_challenge=${desafio}&code_challenge_method=S256&scope=${encodeURIComponent('mediciones:read mediciones:write')}`,
    })
  );
  const requestId = /name="request_id" value="([^"]+)"/.exec(form.body)[1];
  const autorizado = await router(
    evento({
      ruta: '/authorize',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `request_id=${requestId}&email=a%40b.com&password=buena&alcance=lectura`,
    })
  );
  const codigo = new URL(autorizado.headers.location).searchParams.get('code');
  const canje = await router(
    evento({
      ruta: '/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `grant_type=authorization_code&code=${codigo}&redirect_uri=${encodeURIComponent(REDIRECT)}&client_id=${cliente.client_id}&code_verifier=${verificador}`,
    })
  );
  assert.equal(JSON.parse(canje.body).scope, ALCANCE_LECTURA);
});

test('el refresh token renueva y el viejo no sirve más', async () => {
  const { router, emisor } = armar();
  const cliente = await registrarCliente(router);
  const { verificador, desafio } = desafioYVerificador();
  const form = await router(
    evento({
      metodo: 'GET',
      ruta: '/authorize',
      query: `response_type=code&client_id=${cliente.client_id}&redirect_uri=${encodeURIComponent(REDIRECT)}&code_challenge=${desafio}&code_challenge_method=S256&scope=mediciones:read`,
    })
  );
  const requestId = /name="request_id" value="([^"]+)"/.exec(form.body)[1];
  const autorizado = await router(
    evento({
      ruta: '/authorize',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `request_id=${requestId}&email=a%40b.com&password=buena&alcance=lectura`,
    })
  );
  const codigo = new URL(autorizado.headers.location).searchParams.get('code');
  const tokens = JSON.parse(
    (
      await router(
        evento({
          ruta: '/token',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          cuerpo: `grant_type=authorization_code&code=${codigo}&redirect_uri=${encodeURIComponent(REDIRECT)}&client_id=${cliente.client_id}&code_verifier=${verificador}`,
        })
      )
    ).body
  );

  const renovado = await router(
    evento({
      ruta: '/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `grant_type=refresh_token&refresh_token=${tokens.refresh_token}&client_id=${cliente.client_id}`,
    })
  );
  assert.equal(renovado.statusCode, 200);
  const nuevos = JSON.parse(renovado.body);
  assert.notEqual(nuevos.access_token, tokens.access_token);
  assert.ok(await emisor.validarAcceso(nuevos.access_token));

  const otraVez = await router(
    evento({
      ruta: '/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `grant_type=refresh_token&refresh_token=${tokens.refresh_token}&client_id=${cliente.client_id}`,
    })
  );
  assert.equal(otraVez.statusCode, 400);
  assert.equal(JSON.parse(otraVez.body).error, 'invalid_grant');
});

test('revocar deja el token sin servir y cierra la sesión del backend', async () => {
  const { router, emisor, cerradas } = armar();
  const cliente = await registrarCliente(router);
  const { verificador, desafio } = desafioYVerificador();
  const form = await router(
    evento({
      metodo: 'GET',
      ruta: '/authorize',
      query: `response_type=code&client_id=${cliente.client_id}&redirect_uri=${encodeURIComponent(REDIRECT)}&code_challenge=${desafio}&code_challenge_method=S256&scope=mediciones:read`,
    })
  );
  const requestId = /name="request_id" value="([^"]+)"/.exec(form.body)[1];
  const autorizado = await router(
    evento({
      ruta: '/authorize',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `request_id=${requestId}&email=a%40b.com&password=buena&alcance=lectura`,
    })
  );
  const codigo = new URL(autorizado.headers.location).searchParams.get('code');
  const tokens = JSON.parse(
    (
      await router(
        evento({
          ruta: '/token',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          cuerpo: `grant_type=authorization_code&code=${codigo}&redirect_uri=${encodeURIComponent(REDIRECT)}&client_id=${cliente.client_id}&code_verifier=${verificador}`,
        })
      )
    ).body
  );
  assert.ok(await emisor.validarAcceso(tokens.access_token));

  const revocado = await router(
    evento({
      ruta: '/revoke',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `token=${tokens.access_token}`,
    })
  );
  assert.equal(revocado.statusCode, 200);
  assert.equal(await emisor.validarAcceso(tokens.access_token), null);
  assert.equal(cerradas.length, 1);
  assert.equal(cerradas[0], SESION);
});

test('el código vence a los cinco minutos y el access token a la hora', async () => {
  const { router, emisor, avanzar } = armar();
  const cliente = await registrarCliente(router);
  const { verificador, desafio } = desafioYVerificador();
  const form = await router(
    evento({
      metodo: 'GET',
      ruta: '/authorize',
      query: `response_type=code&client_id=${cliente.client_id}&redirect_uri=${encodeURIComponent(REDIRECT)}&code_challenge=${desafio}&code_challenge_method=S256`,
    })
  );
  const requestId = /name="request_id" value="([^"]+)"/.exec(form.body)[1];
  const autorizado = await router(
    evento({
      ruta: '/authorize',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `request_id=${requestId}&email=a%40b.com&password=buena&alcance=lectura`,
    })
  );
  const codigo = new URL(autorizado.headers.location).searchParams.get('code');

  avanzar(6 * 60);
  const tarde = await router(
    evento({
      ruta: '/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `grant_type=authorization_code&code=${codigo}&redirect_uri=${encodeURIComponent(REDIRECT)}&client_id=${cliente.client_id}&code_verifier=${verificador}`,
    })
  );
  assert.equal(tarde.statusCode, 400);

  /* Un código nuevo, canjeado en fecha, para mirar el vencimiento del token. */
  const form2 = await router(
    evento({
      metodo: 'GET',
      ruta: '/authorize',
      query: `response_type=code&client_id=${cliente.client_id}&redirect_uri=${encodeURIComponent(REDIRECT)}&code_challenge=${desafio}&code_challenge_method=S256`,
    })
  );
  const requestId2 = /name="request_id" value="([^"]+)"/.exec(form2.body)[1];
  const autorizado2 = await router(
    evento({
      ruta: '/authorize',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `request_id=${requestId2}&email=a%40b.com&password=buena&alcance=lectura`,
    })
  );
  const codigo2 = new URL(autorizado2.headers.location).searchParams.get('code');
  const tokens = JSON.parse(
    (
      await router(
        evento({
          ruta: '/token',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          cuerpo: `grant_type=authorization_code&code=${codigo2}&redirect_uri=${encodeURIComponent(REDIRECT)}&client_id=${cliente.client_id}&code_verifier=${verificador}`,
        })
      )
    ).body
  );
  assert.ok(await emisor.validarAcceso(tokens.access_token));
  avanzar(61 * 60);
  assert.equal(await emisor.validarAcceso(tokens.access_token), null);
});

test('un token que no existe no valida y una ruta desconocida no se atiende', async () => {
  const { router, emisor } = armar();
  assert.equal(await emisor.validarAcceso('mdat_inventado'), null);
  assert.equal(await emisor.validarAcceso('sesion-comun'), null);
  const ruta = await router(evento({ metodo: 'GET', ruta: '/otra-cosa' }));
  assert.equal(ruta, null);
});

test('la tabla guarda el hash del token, nunca el token', async () => {
  const { router, almacen } = armar();
  const cliente = await registrarCliente(router);
  const { verificador, desafio } = desafioYVerificador();
  const form = await router(
    evento({
      metodo: 'GET',
      ruta: '/authorize',
      query: `response_type=code&client_id=${cliente.client_id}&redirect_uri=${encodeURIComponent(REDIRECT)}&code_challenge=${desafio}&code_challenge_method=S256`,
    })
  );
  const requestId = /name="request_id" value="([^"]+)"/.exec(form.body)[1];
  const autorizado = await router(
    evento({
      ruta: '/authorize',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `request_id=${requestId}&email=a%40b.com&password=buena&alcance=lectura`,
    })
  );
  const codigo = new URL(autorizado.headers.location).searchParams.get('code');
  const tokens = JSON.parse(
    (
      await router(
        evento({
          ruta: '/token',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          cuerpo: `grant_type=authorization_code&code=${codigo}&redirect_uri=${encodeURIComponent(REDIRECT)}&client_id=${cliente.client_id}&code_verifier=${verificador}`,
        })
      )
    ).body
  );

  const texto = JSON.stringify([...almacen.datos.values()]);
  assert.ok(!texto.includes(tokens.access_token));
  assert.ok(!texto.includes(tokens.refresh_token));
  assert.ok(almacen.datos.has('at#' + huella(tokens.access_token)));
});

/* Recorre consentimiento + canje y devuelve los tokens. */
async function autorizarYCanjear(router, { alcance = 'lectura' } = {}) {
  const cliente = await registrarCliente(router);
  const { verificador, desafio } = desafioYVerificador();
  const form = await router(
    evento({
      metodo: 'GET',
      ruta: '/authorize',
      query: `response_type=code&client_id=${cliente.client_id}&redirect_uri=${encodeURIComponent(REDIRECT)}&code_challenge=${desafio}&code_challenge_method=S256&scope=mediciones:read`,
    })
  );
  const requestId = /name="request_id" value="([^"]+)"/.exec(form.body)[1];
  const autorizado = await router(
    evento({
      ruta: '/authorize',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `request_id=${requestId}&email=a%40b.com&password=buena&alcance=${alcance}`,
    })
  );
  const codigo = new URL(autorizado.headers.location).searchParams.get('code');
  const canje = await router(
    evento({
      ruta: '/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `grant_type=authorization_code&code=${codigo}&redirect_uri=${encodeURIComponent(REDIRECT)}&client_id=${cliente.client_id}&code_verifier=${verificador}`,
    })
  );
  assert.equal(canje.statusCode, 200);
  return { cliente, tokens: JSON.parse(canje.body) };
}

function renovar(router, cliente, refresco) {
  return router(
    evento({
      ruta: '/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `grant_type=refresh_token&refresh_token=${refresco}&client_id=${cliente.client_id}`,
    })
  );
}

test('revocar el access token corta también el refresh token', async () => {
  const { router, emisor } = armar();
  const { cliente, tokens } = await autorizarYCanjear(router);

  const revocado = await router(
    evento({
      ruta: '/revoke',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `token=${tokens.access_token}`,
    })
  );
  assert.equal(revocado.statusCode, 200);
  assert.equal(await emisor.validarAcceso(tokens.access_token), null);

  const intento = await renovar(router, cliente, tokens.refresh_token);
  assert.equal(intento.statusCode, 400);
  assert.equal(JSON.parse(intento.body).error, 'invalid_grant');
});

test('revocar el refresh token corta el access que estaba andando', async () => {
  const { router, emisor } = armar();
  const { tokens } = await autorizarYCanjear(router);
  assert.ok(await emisor.validarAcceso(tokens.access_token));

  await router(
    evento({
      ruta: '/revoke',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `token=${tokens.refresh_token}`,
    })
  );
  assert.equal(await emisor.validarAcceso(tokens.access_token), null);
});

test('al renovar, el access anterior deja de servir y el nuevo se puede revocar', async () => {
  const { router, emisor } = armar();
  const { cliente, tokens } = await autorizarYCanjear(router);

  const renovado = await renovar(router, cliente, tokens.refresh_token);
  assert.equal(renovado.statusCode, 200);
  const nuevos = JSON.parse(renovado.body);
  assert.equal(await emisor.validarAcceso(tokens.access_token), null);
  assert.ok(await emisor.validarAcceso(nuevos.access_token));

  await router(
    evento({
      ruta: '/revoke',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cuerpo: `token=${nuevos.access_token}`,
    })
  );
  assert.equal(await emisor.validarAcceso(nuevos.access_token), null);
  assert.equal((await renovar(router, cliente, nuevos.refresh_token)).statusCode, 400);
});
