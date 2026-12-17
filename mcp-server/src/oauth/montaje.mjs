/* Arma las piezas del servidor de autorización con lo que trae el entorno y
   expone lo que necesita la función:

   - atender(event): resuelve las rutas OAuth y devuelve la respuesta, o null.
   - resolverAcceso(token): valida un access token y devuelve con qué sesión y
     con qué alcance se atiende el pedido.

   Validar un token cuesta una lectura a DynamoDB y un descifrado de KMS (unos
   pocos milisegundos). Para no repetirlo en ráfagas del mismo cliente hay una
   caché en memoria de 30 segundos por instancia: el mismo token, durante medio
   minuto, no vuelve a la tabla. La contra es que una revocación puede tardar
   hasta esos 30 segundos en notarse en la instancia que ya lo tenía cacheado;
   con MEDIDA_DIARIA_OAUTH_CACHE_MS=0 se corta en el acto a costa de una lectura
   por pedido. */

import { crearAlmacenDynamo } from './almacen.mjs';
import { crearSobreKms } from './sobre.mjs';
import { crearEmisor } from './tokens.mjs';
import { crearRouterOauth } from './rutas.mjs';
import { iniciarSesion as iniciarSesionReal, cerrarSesion as cerrarSesionReal } from './login.mjs';

const CACHE_POR_DEFECTO_MS = 30000;

export function crearOauthDelEntorno({
  config,
  ahora = () => Date.now(),
  almacen,
  sobre,
  iniciarSesion = iniciarSesionReal,
  cerrarSesion = cerrarSesionReal,
  registrar = (mensaje) => console.log(mensaje),
} = {}) {
  if (!config?.oauthTabla || !config?.oauthClaveKms || !config?.oauthIssuer) return null;

  const almacenReal = almacen || crearAlmacenDynamo({ tabla: config.oauthTabla });
  const sobreReal = sobre || crearSobreKms({ claveId: config.oauthClaveKms });
  const emisor = crearEmisor({ almacen: almacenReal, sobre: sobreReal, ahora });

  const router = crearRouterOauth({
    config: { issuer: config.oauthIssuer, backendUrl: config.backendUrl, publishableKey: config.publishableKey },
    almacen: almacenReal,
    sobre: sobreReal,
    emisor,
    iniciarSesion: ({ email, password }) =>
      iniciarSesion({
        backendUrl: config.backendUrl,
        publishableKey: config.publishableKey,
        email,
        password,
      }),
    cerrarSesion: ({ sesion }) =>
      cerrarSesion({ backendUrl: config.backendUrl, publishableKey: config.publishableKey, sesion }),
    ahora,
    registrar,
  });

  const cache = new Map();
  const vidaCache = Number.isFinite(config.oauthCacheMs) ? config.oauthCacheMs : CACHE_POR_DEFECTO_MS;

  async function resolverAcceso(token) {
    if (!token) return null;
    const guardado = cache.get(token);
    if (guardado && guardado.hasta > ahora()) return guardado.datos;

    const datos = await emisor.validarAcceso(token);
    if (!datos) {
      cache.delete(token);
      return null;
    }
    const sesion = await sobreReal.descifrar(datos.sesionCifrada);
    const resuelto = {
      alcance: datos.alcance,
      sesion,
      clienteId: datos.clienteId,
      usuario: datos.usuario,
      grantId: datos.grantId,
    };
    if (vidaCache > 0) {
      if (cache.size > 500) cache.clear();
      cache.set(token, { datos: resuelto, hasta: ahora() + vidaCache });
    }
    return resuelto;
  }

  return { atender: router, resolverAcceso };
}
