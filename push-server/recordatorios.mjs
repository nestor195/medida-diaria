/* A quién le toca el recordatorio en esta corrida.

   La función de push corre cada cuarto de hora y manda el aviso a las
   suscripciones cuyo dueño ya llegó a su hora. Las reglas, en orden:

   - Si el usuario apagó el recordatorio, no se manda nada.
   - Si ya se le mandó hoy (la fecha local del último envío es la de hoy), no se
     repite: así una corrida cada cuarto de hora no manda catorce avisos.
   - Si todavía no llegó su hora, se espera a la próxima corrida.

   Todo se calcula en la zona de la app (Argentina, UTC-3, sin horario de
   verano), porque la hora que elige la persona es la de su reloj. */

export const ZONA_POR_DEFECTO = 'America/Argentina/Cordoba';
export const HORA_POR_DEFECTO = '21:00';

/* "21:00", "7:30", "0730", "21h" → "HH:MM". null si no es una hora válida. */
export function normalizarHora(texto) {
  if (typeof texto === 'number' && Number.isFinite(texto)) texto = String(texto);
  if (typeof texto !== 'string') return null;

  let limpio = texto.trim().toLowerCase().replace(/hs?$/, '').replace(/[.h]/g, ':').trim();
  /* La columna `time` de la base devuelve "07:30:00": los segundos no cambian nada. */
  limpio = limpio.replace(/^(\d{1,2}:\d{2}):\d{2}(\.\d+)?$/, '$1');
  if (/^\d{1,2}$/.test(limpio)) limpio = limpio + ':00';
  if (/^\d{3,4}$/.test(limpio)) limpio = limpio.slice(0, -2) + ':' + limpio.slice(-2);

  const partes = limpio.match(/^(\d{1,2}):(\d{2})$/);
  if (!partes) return null;

  const horas = Number(partes[1]);
  const minutos = Number(partes[2]);
  if (horas > 23 || minutos > 59) return null;

  return String(horas).padStart(2, '0') + ':' + String(minutos).padStart(2, '0');
}

export function horaEnMinutos(hora) {
  const normalizada = normalizarHora(hora) || HORA_POR_DEFECTO;
  const [horas, minutos] = normalizada.split(':').map(Number);
  return horas * 60 + minutos;
}

/* La fecha (YYYY-MM-DD) y los minutos desde la medianoche de un instante, en la
   zona de la app. */
export function partesLocales(instante = new Date(), zona = ZONA_POR_DEFECTO) {
  const formato = new Intl.DateTimeFormat('en-CA', {
    timeZone: zona,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

  const partes = {};
  for (const parte of formato.formatToParts(instante)) partes[parte.type] = parte.value;

  return {
    fecha: `${partes.year}-${partes.month}-${partes.day}`,
    minutos: Number(partes.hour) * 60 + Number(partes.minute),
  };
}

/* La fecha de `ultimo_envio`, que puede venir como date ("2026-12-16") o como
   timestamp completo si la columna cambia de tipo. */
export function fechaDeEnvio(valor) {
  if (!valor) return null;
  return String(valor).slice(0, 10);
}

/* Devuelve las suscripciones que hay que atender ahora, con la hora de su
   dueño, y un resumen de lo que quedó afuera y por qué. */
export function recordatoriosAVencer({
  suscripciones = [],
  recordatorios = [],
  ahora = new Date(),
  zona = ZONA_POR_DEFECTO,
} = {}) {
  const { fecha, minutos } = partesLocales(ahora, zona);
  const porDueno = new Map();
  for (const fila of recordatorios) {
    if (fila && fila.owner_id) porDueno.set(fila.owner_id, fila);
  }

  const aEnviar = [];
  const resumen = { fecha, total: suscripciones.length, apagados: 0, yaEnviados: 0, masTarde: 0, sinDueno: 0 };

  for (const suscripcion of suscripciones) {
    if (!suscripcion || !suscripcion.owner_id) {
      /* Una suscripción sin dueño no se puede asociar a nadie: no se manda. */
      resumen.sinDueno += 1;
      continue;
    }

    const config = porDueno.get(suscripcion.owner_id);
    if (config && config.activo === false) {
      resumen.apagados += 1;
      continue;
    }
    if (config && fechaDeEnvio(config.ultimo_envio) === fecha) {
      resumen.yaEnviados += 1;
      continue;
    }

    const hora = normalizarHora(config && config.hora) || HORA_POR_DEFECTO;
    if (minutos < horaEnMinutos(hora)) {
      resumen.masTarde += 1;
      continue;
    }

    aEnviar.push({ ...suscripcion, hora });
  }

  return { fecha, aEnviar, resumen };
}
