/* Configuración del servidor MCP de Medida Diaria.

   Todo entra por variables de entorno:

   - MEDIDA_DIARIA_BACKEND_URL (o AMPLIFY_BACKEND_URL, el nombre que usa
     Amplify en las funciones): la URL del backend, la misma que usa la app.
   - MEDIDA_DIARIA_PUBLISHABLE_KEY (o AMPLIFY_BACKEND_PUBLISHABLE_KEY): la
     clave publicable del backend. No da permisos: solo identifica al backend y
     da el rol anon, que las reglas por fila dejan sin datos.
   - MEDIDA_DIARIA_TOKEN: la sesión del usuario. Con este token, las reglas por
     fila devuelven solo sus mediciones. Nunca va una clave de servicio.
   - MEDIDA_DIARIA_ZONA: zona horaria para interpretar las fechas sin hora
     (opcional; por defecto la de Buenos Aires).

   Por stdio la sesión viene en la variable de entorno y el servidor no arranca
   sin ella: mejor un error claro que un servidor que consulta como anónimo y
   devuelve listas vacías. Como función HTTP la sesión llega en cada pedido, así
   que ahí el token no se exige en el entorno. */

export class ConfigIncompleta extends Error {}

function texto(valor) {
  if (typeof valor !== 'string') return '';
  return valor.trim();
}

export function leerConfig(env = process.env, { requerirToken = true } = {}) {
  const backendUrl = texto(env.MEDIDA_DIARIA_BACKEND_URL) || texto(env.AMPLIFY_BACKEND_URL);
  const publishableKey =
    texto(env.MEDIDA_DIARIA_PUBLISHABLE_KEY) || texto(env.AMPLIFY_BACKEND_PUBLISHABLE_KEY);
  const token = texto(env.MEDIDA_DIARIA_TOKEN);
  const zona = texto(env.MEDIDA_DIARIA_ZONA) || 'America/Argentina/Buenos_Aires';

  const faltan = [];
  if (!backendUrl) faltan.push('MEDIDA_DIARIA_BACKEND_URL (o AMPLIFY_BACKEND_URL)');
  if (!publishableKey) faltan.push('MEDIDA_DIARIA_PUBLISHABLE_KEY (o AMPLIFY_BACKEND_PUBLISHABLE_KEY)');
  if (requerirToken && !token) faltan.push('MEDIDA_DIARIA_TOKEN');

  if (faltan.length) {
    throw new ConfigIncompleta('Faltan variables de entorno: ' + faltan.join(', ') + '. Ver mcp-server/README.md.');
  }

  return { backendUrl, publishableKey, token, zona };
}
