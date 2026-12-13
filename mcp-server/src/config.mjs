/* Configuración del servidor MCP de Medida Diaria.

   Todo entra por variables de entorno:

   - MEDIDA_DIARIA_BACKEND_URL: la URL del backend (la misma que usa la app).
   - MEDIDA_DIARIA_PUBLISHABLE_KEY: la clave publicable del backend. No da
     permisos: solo identifica al backend y da el rol anon, que las reglas por
     fila dejan sin datos.
   - MEDIDA_DIARIA_TOKEN: la sesión del usuario. Con este token, las reglas por
     fila devuelven solo sus mediciones. Nunca va una clave de servicio.
   - MEDIDA_DIARIA_ZONA: zona horaria para interpretar las fechas sin hora
     (opcional; por defecto la de Buenos Aires).

   Si falta alguna de las tres primeras, el servidor no arranca: mejor un error
   claro que un servidor que consulta como anónimo y devuelve listas vacías. */

export class ConfigIncompleta extends Error {}

function texto(valor) {
  if (typeof valor !== 'string') return '';
  return valor.trim();
}

export function leerConfig(env = process.env) {
  const backendUrl = texto(env.MEDIDA_DIARIA_BACKEND_URL);
  const publishableKey = texto(env.MEDIDA_DIARIA_PUBLISHABLE_KEY);
  const token = texto(env.MEDIDA_DIARIA_TOKEN);
  const zona = texto(env.MEDIDA_DIARIA_ZONA) || 'America/Argentina/Buenos_Aires';

  const faltan = [];
  if (!backendUrl) faltan.push('MEDIDA_DIARIA_BACKEND_URL');
  if (!publishableKey) faltan.push('MEDIDA_DIARIA_PUBLISHABLE_KEY');
  if (!token) faltan.push('MEDIDA_DIARIA_TOKEN');

  if (faltan.length) {
    throw new ConfigIncompleta(
      'Faltan variables de entorno: ' + faltan.join(', ') + '. Ver mcp-server/README.md.'
    );
  }

  return { backendUrl, publishableKey, token, zona };
}
