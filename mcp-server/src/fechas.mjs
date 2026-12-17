/* Fechas del servidor MCP.

   La app guarda fecha_hora en UTC (ISO con Z). Las personas escriben "el 5 de
   diciembre" o "2026-12-05". Interpretar eso como medianoche UTC movería el día
   tres horas en Argentina, así que una fecha u hora sin offset se interpreta en
   la zona configurada (MEDIDA_DIARIA_ZONA). */

const MS_POR_DIA = 24 * 60 * 60 * 1000;

/* Diferencia entre la hora de pared de `zona` y UTC, en milisegundos, para un
   instante dado. Sirve para convertir "2026-12-05 08:00 en Buenos Aires" al
   instante UTC correcto sin traer una librería de zonas horarias. */
function desplazamientoZona(instante, zona) {
  const formato = new Intl.DateTimeFormat('en-US', {
    timeZone: zona,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const partes = {};
  for (const parte of formato.formatToParts(instante)) partes[parte.type] = parte.value;
  const hora = Number(partes.hour) % 24;
  const comoUtc = Date.UTC(
    Number(partes.year),
    Number(partes.month) - 1,
    Number(partes.day),
    hora,
    Number(partes.minute),
    Number(partes.second)
  );
  return comoUtc - instante.getTime();
}

/* "2026-12-05" o "2026-12-05T08:30" o "2026-12-05 08:30" (sin offset) → Date en
   UTC, interpretando la hora de pared en `zona`. Devuelve null si el texto no
   tiene esa forma. */
export function desdeHoraLocal(texto, zona) {
  const coincidencia = String(texto)
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!coincidencia) return null;

  const [, anio, mes, dia, hora = '00', minuto = '00', segundo = '00'] = coincidencia;
  const ingenuo = Date.UTC(Number(anio), Number(mes) - 1, Number(dia), Number(hora), Number(minuto), Number(segundo));

  /* Dos pasadas: si el primer cálculo cae justo en un cambio de horario, el
     desplazamiento del segundo intento es el que vale. */
  const primero = ingenuo - desplazamientoZona(new Date(ingenuo), zona);
  const ajustado = ingenuo - desplazamientoZona(new Date(primero), zona);
  return new Date(ajustado);
}

/* Acepta lo que llega de una IA o de una persona: ISO completo (con Z u
   offset), fecha y hora sin offset, o solo fecha. */
export function interpretarFecha(texto, zona) {
  if (texto == null || texto === '') return null;
  const limpio = String(texto).trim();
  if (!limpio) return null;

  const local = desdeHoraLocal(limpio, zona);
  if (local) return local;

  const instante = new Date(limpio);
  if (Number.isNaN(instante.getTime())) return null;
  return instante;
}

/* Para un rango pedido por fecha ("del 1 al 7 de diciembre"), el final incluye
   el día completo: se devuelve el inicio del día siguiente. */
export function finDelDia(texto, zona) {
  const inicio = interpretarFecha(texto, zona);
  if (!inicio) return null;
  const soloFecha = /^\d{4}-\d{2}-\d{2}$/.test(String(texto).trim());
  if (!soloFecha) return inicio;
  return new Date(inicio.getTime() + MS_POR_DIA);
}

export function sumarDias(instante, dias) {
  return new Date(instante.getTime() + dias * MS_POR_DIA);
}

export function formatearFechaHora(instante, zona) {
  if (!instante) return '';
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: zona,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(instante));
}

export function formatearFecha(instante, zona) {
  if (!instante) return '';
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: zona,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(instante));
}
