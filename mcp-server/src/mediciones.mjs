/* Lo que el servidor MCP sabe hacer con las mediciones.

   Estas funciones reciben un cliente del backend (el real o uno simulado en las
   pruebas) y devuelven objetos planos. Acá no hay transporte MCP: el servidor
   (src/server.mjs) se encarga de eso. */

import { consultar } from './backend.mjs';
import { leerRecordatorio } from './recordatorio.mjs';
import { interpretarFecha, finDelDia, formatearFechaHora } from './fechas.mjs';

const CAMPOS_MEDICION = 'id, tipo_id, valor, valor2, pulso, unidad, fecha_hora, observacion, created_at';
const CAMPOS_TIPO = 'id, nombre, unidad, requiere_dos_valores, permite_pulso, orden';

const LIMITE_POR_DEFECTO = 50;
const LIMITE_MAXIMO = 200;

export function numero(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
}

export function redondear(valor, decimales = 1) {
  if (valor == null) return null;
  const factor = 10 ** decimales;
  return Math.round(valor * factor) / factor;
}

export function promedio(numeros) {
  const validos = numeros.filter((n) => Number.isFinite(n));
  if (!validos.length) return null;
  return redondear(validos.reduce((suma, n) => suma + n, 0) / validos.length);
}

export async function leerTipos(backend) {
  const filas = await consultar(
    backend
      .from('tipos_medicion')
      .select(CAMPOS_TIPO)
      .eq('activo', true)
      .order('orden', { ascending: true })
  );
  return filas || [];
}

/* Mediciones del usuario entre dos instantes (opcionales), de un tipo
   (opcional), de la más nueva a la más vieja. */
export async function leerMediciones(backend, { desde, hasta, tipo, limite } = {}) {
  const cuantas = Math.min(Math.max(Number(limite) || LIMITE_POR_DEFECTO, 1), LIMITE_MAXIMO);

  let consulta = backend.from('mediciones').select(CAMPOS_MEDICION);
  if (tipo) consulta = consulta.eq('tipo_id', tipo);
  if (desde) consulta = consulta.gte('fecha_hora', desde);
  if (hasta) consulta = consulta.lte('fecha_hora', hasta);

  const filas = await consultar(consulta.order('fecha_hora', { ascending: false }).limit(cuantas));
  if (!filas || !filas.length) return [];

  /* El nombre del tipo se muestra en la conversación: "Presión arterial" dice
     más que "presion". Se resuelve con el catálogo, que también leen todos. */
  const tipos = await leerTipos(backend);
  const nombres = new Map(tipos.map((tipo) => [tipo.id, tipo.nombre]));

  return filas.map((fila) => ({ ...fila, nombre: nombres.get(fila.tipo_id) || fila.tipo_id }));
}

/* Rango pedido por el usuario, en instantes UTC listos para la consulta. */
export function rangoAPartirDeTexto({ desde, hasta, zona }) {
  const inicio = desde ? interpretarFecha(desde, zona) : null;
  if (desde && !inicio) {
    throw new Error(`No entiendo la fecha de inicio "${desde}". Usá 2026-12-05 o 2026-12-05T08:30.`);
  }
  const fin = hasta ? finDelDia(hasta, zona) : null;
  if (hasta && !fin) {
    throw new Error(`No entiendo la fecha de fin "${hasta}". Usá 2026-12-05 o 2026-12-05T08:30.`);
  }
  if (inicio && fin && fin <= inicio) {
    throw new Error('El rango está al revés: el fin es anterior al inicio.');
  }
  return { desde: inicio ? inicio.toISOString() : null, hasta: fin ? fin.toISOString() : null };
}

/* Promedios y cantidades por tipo en los últimos N días. Se devuelven todos los
   tipos activos, incluso los que no tienen mediciones: "no cargó peso" también
   es una respuesta. */
export async function resumen(backend, { dias = 7, zona, ahora = new Date() } = {}) {
  const cuantosDias = Math.min(Math.max(Number(dias) || 7, 1), 365);
  const desde = new Date(ahora.getTime() - cuantosDias * 24 * 60 * 60 * 1000);

  const tipos = await leerTipos(backend);
  const filas = await consultar(
    backend
      .from('mediciones')
      .select('tipo_id, valor, valor2, pulso, fecha_hora')
      .gte('fecha_hora', desde.toISOString())
      .order('fecha_hora', { ascending: false })
  );

  const porTipo = new Map();
  for (const fila of filas || []) {
    if (!porTipo.has(fila.tipo_id)) porTipo.set(fila.tipo_id, []);
    porTipo.get(fila.tipo_id).push(fila);
  }

  const resultado = tipos.map((tipo) => {
    const suyas = porTipo.get(tipo.id) || [];
    const valores = suyas.map((f) => numero(f.valor)).filter((n) => n !== null);
    const segundos = suyas.map((f) => numero(f.valor2)).filter((n) => n !== null);
    const pulsos = suyas.map((f) => numero(f.pulso)).filter((n) => n !== null);
    const ultima = suyas.length
      ? suyas.reduce((nueva, f) => (new Date(f.fecha_hora) > new Date(nueva) ? f.fecha_hora : nueva), suyas[0].fecha_hora)
      : null;

    return {
      tipo_id: tipo.id,
      nombre: tipo.nombre,
      unidad: tipo.unidad,
      cantidad: suyas.length,
      promedio: promedio(valores),
      promedio_valor2: promedio(segundos),
      promedio_pulso: promedio(pulsos),
      minimo: valores.length ? Math.min(...valores) : null,
      maximo: valores.length ? Math.max(...valores) : null,
      ultima: ultima,
    };
  });

  return {
    dias: cuantosDias,
    desde: desde.toISOString(),
    tipos: resultado,
  };
}

/* Guarda una medición. Sin `confirmado: true` no escribe nada: devuelve la fila
   tal como quedaría, para que el usuario la confirme en la conversación. */
export async function guardarMedicion(backend, entrada = {}, { confirmado = false, zona, ahora = new Date() } = {}) {
  const tipos = await leerTipos(backend);
  const tipo = tipos.find((t) => t.id === entrada.tipo);

  if (!tipo) {
    const disponibles = tipos.map((t) => t.id).join(', ') || '(no hay tipos cargados)';
    throw new Error(`No existe el tipo de medición "${entrada.tipo ?? ''}". Los tipos disponibles son: ${disponibles}.`);
  }

  const valor = numero(entrada.valor);
  if (valor === null) throw new Error('Falta el valor de la medición, o no es un número.');
  if (valor <= 0) throw new Error('El valor de la medición tiene que ser mayor que cero.');

  let valor2 = null;
  if (tipo.requiere_dos_valores) {
    valor2 = numero(entrada.valor2);
    if (valor2 === null) {
      throw new Error(`El tipo ${tipo.id} lleva dos valores (por ejemplo sistólica y diastólica): falta el segundo.`);
    }
    if (valor2 <= 0) throw new Error('El segundo valor tiene que ser mayor que cero.');
  } else if (numero(entrada.valor2) !== null) {
    throw new Error(`El tipo ${tipo.id} no lleva segundo valor.`);
  }

  let pulso = null;
  const pulsoPedido = numero(entrada.pulso);
  if (pulsoPedido !== null) {
    if (!tipo.permite_pulso) throw new Error(`El tipo ${tipo.id} no registra pulso.`);
    if (!Number.isInteger(pulsoPedido)) throw new Error('El pulso tiene que ser un número entero.');
    if (pulsoPedido < 20 || pulsoPedido > 250) throw new Error('El pulso tiene que estar entre 20 y 250.');
    pulso = pulsoPedido;
  }

  const fecha = entrada.fecha_hora ? interpretarFecha(entrada.fecha_hora, zona) : ahora;
  if (!fecha || Number.isNaN(fecha.getTime())) {
    throw new Error(`No entiendo la fecha "${entrada.fecha_hora}". Usá 2026-12-05T08:30 o un ISO completo.`);
  }

  const observacion = typeof entrada.observacion === 'string' ? entrada.observacion.trim() : '';
  const advertencias = [];
  if (fecha.getTime() > ahora.getTime() + 24 * 60 * 60 * 1000) {
    advertencias.push('La fecha es más de un día posterior a hoy: revisá que no sea un error de tipeo.');
  }
  if (tipo.requiere_dos_valores && valor2 >= valor) {
    advertencias.push('El segundo valor es mayor o igual que el primero: en la presión, la sistólica va primero y es la más alta.');
  }

  const fila = {
    tipo_id: tipo.id,
    valor,
    valor2: tipo.requiere_dos_valores ? valor2 : null,
    pulso,
    unidad: tipo.unidad,
    fecha_hora: fecha.toISOString(),
    observacion: observacion || null,
  };

  const vista = {
    tipo_id: tipo.id,
    nombre: tipo.nombre,
    unidad: tipo.unidad,
    valor,
    valor2: fila.valor2,
    pulso,
    fecha_hora: fila.fecha_hora,
    fecha_hora_local: formatearFechaHora(fila.fecha_hora, zona),
    observacion: fila.observacion,
  };

  if (!confirmado) {
    return { guardado: false, medicion: vista, advertencias };
  }

  const insertadas = await consultar(backend.from('mediciones').insert(fila).select('id'));
  const id = insertadas && insertadas[0] ? insertadas[0].id : null;

  return { guardado: true, id, medicion: vista, advertencias };
}

/* Estado de las notificaciones: si este usuario tiene algún navegador suscripto
   y cuándo fue la última prueba. */
export async function estadoRecordatorio(backend) {
  const filas = await consultar(
    backend
      .from('push_subscriptions')
      .select('id, user_agent, created_at, last_test_at')
      .order('created_at', { ascending: true })
  );

  const dispositivos = (filas || []).map((fila) => ({
    id: String(fila.id),
    navegador: fila.user_agent || '',
    desde: fila.created_at || null,
    ultima_prueba: fila.last_test_at || null,
  }));

  const pruebas = dispositivos.map((d) => d.ultima_prueba).filter(Boolean).sort();
  const config = await leerRecordatorio(backend);

  return {
    activo: config.activo,
    hora: config.hora,
    ultimo_envio: config.ultimo_envio,
    cantidad: dispositivos.length,
    ultima_prueba: pruebas.length ? pruebas[pruebas.length - 1] : null,
    dispositivos,
  };
}
