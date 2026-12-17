/* El recordatorio diario: si está prendido y a qué hora.

   Se guarda en la tabla `recordatorios`, una fila por usuario, y las reglas por
   fila de la base son las que deciden de quién es la fila que se lee y se
   escribe. Este módulo no filtra por dueño ni manda owner_id: la base lo pone
   sola con la credencial del pedido.

   Sin fila guardada el recordatorio está prendido a las 21:00, que es como
   venía funcionando la función de push. Leer el estado no crea la fila: recién
   cuando la persona cambia algo se escribe. */

import { consultar } from './backend.mjs';

export const HORA_POR_DEFECTO = '21:00';

const CAMPOS = 'owner_id, activo, hora, ultimo_envio, actualizado_en';

/* "21:00", "21.00", "21h", "9" o "0930" → "HH:MM". null si no es una hora. */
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

/* La hora tal como se guarda en la base: "21:00" o "21:00:00". */
export function horaDeFila(valor) {
  if (typeof valor !== 'string') return null;
  return normalizarHora(valor.slice(0, 5));
}

/* Lo que hay guardado, con los valores por defecto ya aplicados. */
export async function leerRecordatorio(backend) {
  const filas = await consultar(backend.from('recordatorios').select(CAMPOS).limit(1));
  const fila = filas && filas[0];

  return {
    guardado: Boolean(fila),
    owner_id: fila ? fila.owner_id : null,
    activo: fila ? fila.activo !== false : true,
    hora: (fila && horaDeFila(fila.hora)) || HORA_POR_DEFECTO,
    ultimo_envio: (fila && fila.ultimo_envio) || null,
  };
}

/* Cambia el recordatorio. Sin `confirmado` no escribe: devuelve cómo quedaría,
   igual que guardar_medicion, para que el modelo se lo muestre a la persona
   antes de tocar nada. */
export async function cambiarRecordatorio(backend, entrada = {}, { confirmado = false } = {}) {
  const actual = await leerRecordatorio(backend);

  const cambios = {};
  if (entrada.activo !== undefined && entrada.activo !== null) {
    if (typeof entrada.activo !== 'boolean') {
      throw new Error('`activo` tiene que ser true (prender) o false (apagar).');
    }
    cambios.activo = entrada.activo;
  }
  if (entrada.hora !== undefined && entrada.hora !== null) {
    const hora = normalizarHora(entrada.hora);
    if (!hora) {
      throw new Error(`No entiendo la hora "${entrada.hora}". Usá el formato de 24 horas, por ejemplo 21:00 o 07:30.`);
    }
    cambios.hora = hora;
  }
  if (!Object.keys(cambios).length) {
    throw new Error('No pediste ningún cambio: pasá `activo`, `hora` o los dos.');
  }

  const nuevo = {
    activo: cambios.activo === undefined ? actual.activo : cambios.activo,
    hora: cambios.hora === undefined ? actual.hora : cambios.hora,
  };

  if (!confirmado) {
    return {
      guardado: false,
      anterior: { activo: actual.activo, hora: actual.hora },
      recordatorio: nuevo,
    };
  }

  const fila = { activo: nuevo.activo, hora: nuevo.hora, actualizado_en: new Date().toISOString() };

  if (actual.guardado) {
    await consultar(backend.from('recordatorios').update(fila).eq('owner_id', actual.owner_id).select('owner_id'));
  } else {
    /* Sin fila todavía: la base completa owner_id con auth.uid() y el resto con
       los valores por defecto. */
    await consultar(backend.from('recordatorios').insert(fila).select('owner_id'));
  }

  return {
    guardado: true,
    anterior: { activo: actual.activo, hora: actual.hora },
    recordatorio: nuevo,
  };
}
