/* Sesión para conectar una IA (servidor MCP).

   El cliente del backend guarda la sesión en el navegador con una clave que
   termina en ":session". El nombre exacto depende del backend, así que se busca
   por el sufijo en vez de fijarlo.

   Este módulo no toca la pantalla: lee, interpreta y copia. Así se puede probar
   sin navegador, que es justo lo que hace `npm test`. */

const SUFIJO_DE_SESION = ':session';

/* La clave donde el cliente guardó la sesión, o null si no hay ninguna. */
export function buscarClaveDeSesion(almacen) {
  if (!almacen || typeof almacen.key !== 'function') return null;
  try {
    const total = Number(almacen.length) || 0;
    for (let i = 0; i < total; i += 1) {
      const clave = almacen.key(i);
      if (typeof clave === 'string' && clave.endsWith(SUFIJO_DE_SESION)) return clave;
    }
  } catch {
    return null;
  }
  return null;
}

/* La sesión tal cual la guardó el cliente (el JSON con las cookies), o null. */
export function leerSesion(almacen) {
  const clave = buscarClaveDeSesion(almacen);
  if (!clave) return null;
  try {
    const valor = almacen.getItem(clave);
    return typeof valor === 'string' && valor ? valor : null;
  } catch {
    return null;
  }
}

/* Cuándo vence la sesión: la fecha más temprana entre las cookies que la
   componen, porque la sesión dura lo que dura la primera que se vence. */
export function vencimientoDeSesion(texto) {
  let datos;
  try {
    datos = JSON.parse(texto);
  } catch {
    return null;
  }
  if (!datos || typeof datos !== 'object') return null;

  const vencimientos = Object.values(datos)
    .map((entrada) => (entrada && typeof entrada === 'object' ? entrada.expires : undefined))
    .filter((valor) => typeof valor === 'number' && Number.isFinite(valor));

  if (!vencimientos.length) return null;
  return new Date(Math.min(...vencimientos));
}

/* En la app se muestra en la zona del navegador; el `timeZone` existe para
   poder probarlo sin depender de dónde corre la prueba. */
export function formatearVencimiento(fecha, { locale = 'es-AR', timeZone } = {}) {
  if (!(fecha instanceof Date) || Number.isNaN(fecha.getTime())) return '';
  /* Mismo formato que el resto de la app: día, mes corto, año y hora. */
  const opciones = {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  };
  if (timeZone) opciones.timeZone = timeZone;
  return new Intl.DateTimeFormat(locale, opciones).format(fecha);
}

/* Copia al portapapeles. Usa la API moderna y, si el navegador la niega o no
   está (contextos sin HTTPS), cae al truco del textarea. Devuelve si pudo. */
export async function copiarTexto(texto, { navegador, documento } = {}) {
  const nav = navegador || (typeof navigator !== 'undefined' ? navigator : null);
  const doc = documento || (typeof document !== 'undefined' ? document : null);

  if (!texto) return false;

  if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
    try {
      await nav.clipboard.writeText(texto);
      return true;
    } catch {
      /* sigue con el plan B */
    }
  }

  if (!doc || typeof doc.createElement !== 'function') return false;

  try {
    const area = doc.createElement('textarea');
    area.value = texto;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    doc.body.appendChild(area);
    area.select();
    const copiado = typeof doc.execCommand === 'function' ? doc.execCommand('copy') : false;
    doc.body.removeChild(area);
    return copiado === true;
  } catch {
    return false;
  }
}
