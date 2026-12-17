/* Configuración del servidor MCP de Medida Diaria.

   Todo entra por variables de entorno:

   - MEDIDA_DIARIA_BACKEND_URL (o AMPLIFY_BACKEND_URL, el nombre que usa
     Amplify en las funciones): la URL del backend, la misma que usa la app.
   - MEDIDA_DIARIA_PUBLISHABLE_KEY (o AMPLIFY_BACKEND_PUBLISHABLE_KEY): la
     clave publicable del backend. No da permisos: solo identifica al backend y
     da el rol anon, que las reglas por fila dejan sin datos.
   - MEDIDA_DIARIA_SESION o MEDIDA_DIARIA_TOKEN: la credencial del usuario.
     La sesión es la que dura (el cliente saca tokens nuevos solo); el token de
     15 minutos sirve para probar. Nunca va una clave de servicio.
   - MEDIDA_DIARIA_ZONA: zona horaria para interpretar las fechas sin hora
     (opcional; por defecto la de Buenos Aires).

   Por stdio la credencial viene en el entorno y el servidor no arranca sin
   ella: mejor un error claro que un servidor que consulta como anónimo y
   devuelve listas vacías. Como función HTTP la credencial llega en cada pedido,
   así que ahí no se exige en el entorno. */

import { leerCredencial } from './sesion.mjs';

export class ConfigIncompleta extends Error {}

function texto(valor) {
  if (typeof valor !== 'string') return '';
  return valor.trim();
}

export function leerConfig(env = process.env, { requerirCredencial = true } = {}) {
  const backendUrl = texto(env.MEDIDA_DIARIA_BACKEND_URL) || texto(env.AMPLIFY_BACKEND_URL);
  const publishableKey =
    texto(env.MEDIDA_DIARIA_PUBLISHABLE_KEY) || texto(env.AMPLIFY_BACKEND_PUBLISHABLE_KEY);
  const zona = texto(env.MEDIDA_DIARIA_ZONA) || 'America/Argentina/Buenos_Aires';

  /* Servidor de autorización OAuth. Las tres primeras son las que lo prenden:
     sin tabla, clave o URL pública no se atiende ninguna ruta OAuth y el
     servidor sigue funcionando como hasta ahora, solo con la sesión. */
  const oauthTabla = texto(env.MEDIDA_DIARIA_OAUTH_TABLA);
  const oauthClaveKms = texto(env.MEDIDA_DIARIA_OAUTH_KMS_KEY);
  const oauthIssuer = texto(env.MEDIDA_DIARIA_OAUTH_ISSUER).replace(/\/+$/, '');
  const oauthCacheMs = Number(texto(env.MEDIDA_DIARIA_OAUTH_CACHE_MS) || 30000);

  /* La sesión gana sobre el token: si están las dos, se usa la que dura. */
  const sesion = texto(env.MEDIDA_DIARIA_SESION);
  const token = texto(env.MEDIDA_DIARIA_TOKEN);
  const credencial = sesion ? leerCredencial(sesion) : token ? leerCredencial(token) : null;

  const faltan = [];
  if (!backendUrl) faltan.push('MEDIDA_DIARIA_BACKEND_URL (o AMPLIFY_BACKEND_URL)');
  if (!publishableKey) faltan.push('MEDIDA_DIARIA_PUBLISHABLE_KEY (o AMPLIFY_BACKEND_PUBLISHABLE_KEY)');
  if (requerirCredencial && !credencial) faltan.push('MEDIDA_DIARIA_SESION (o MEDIDA_DIARIA_TOKEN)');

  if (faltan.length) {
    throw new ConfigIncompleta('Faltan variables de entorno: ' + faltan.join(', ') + '. Ver mcp-server/README.md.');
  }

  return {
    backendUrl,
    publishableKey,
    credencial,
    zona,
    oauthTabla,
    oauthClaveKms,
    oauthIssuer,
    oauthCacheMs: Number.isFinite(oauthCacheMs) ? oauthCacheMs : 30000,
  };
}
