/* Servidor MCP de Medida Diaria.

   Cuatro herramientas, todas con la sesión del usuario que llega por entorno:

   - leer_mediciones: consulta el historial.
   - guardar_medicion: carga una medición, pero solo con confirmación explícita.
   - resumen: promedios y cantidades por tipo en los últimos N días.
   - estado_recordatorio: si el usuario tiene notificaciones activas.

   No hay ninguna clave de servicio ni forma de saltear las reglas por fila:
   todo se consulta con el token del usuario. */

import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { SesionInvalida } from './backend.mjs';
import {
  leerMediciones,
  guardarMedicion,
  resumen,
  estadoRecordatorio,
  rangoAPartirDeTexto,
} from './mediciones.mjs';
import { formatearFechaHora, formatearFecha } from './fechas.mjs';
import { ALCANCE_ESCRITURA } from './oauth/constantes.mjs';

const NOMBRE = 'medida-diaria';
const VERSION = '0.1.0';

const esquemaMedicion = z.object({
  id: z.string(),
  tipo_id: z.string(),
  nombre: z.string(),
  valor: z.number(),
  valor2: z.number().nullable(),
  pulso: z.number().nullable(),
  unidad: z.string(),
  fecha_hora: z.string(),
  fecha_hora_local: z.string(),
  observacion: z.string().nullable(),
});

const esquemaResumenTipo = z.object({
  tipo_id: z.string(),
  nombre: z.string(),
  unidad: z.string(),
  cantidad: z.number(),
  promedio: z.number().nullable(),
  promedio_valor2: z.number().nullable(),
  promedio_pulso: z.number().nullable(),
  minimo: z.number().nullable(),
  maximo: z.number().nullable(),
  ultima: z.string().nullable(),
});

const esquemaVistaMedicion = z.object({
  tipo_id: z.string(),
  nombre: z.string(),
  unidad: z.string(),
  valor: z.number(),
  valor2: z.number().nullable(),
  pulso: z.number().nullable(),
  fecha_hora: z.string(),
  fecha_hora_local: z.string(),
  observacion: z.string().nullable(),
});

/* ---------- texto para la conversación ---------- */

function textoMedicion(m) {
  let valores;
  if (m.valor2 !== null && m.valor2 !== undefined) valores = `${m.valor}/${m.valor2} ${m.unidad}`;
  else valores = `${m.valor} ${m.unidad}`;
  if (m.pulso !== null && m.pulso !== undefined) valores += ` · pulso ${m.pulso}`;
  const observacion = m.observacion ? ` · «${m.observacion}»` : '';
  return `${m.fecha_hora_local} · ${m.nombre}: ${valores}${observacion}`;
}

function textoGuardar(resultado) {
  const m = resultado.medicion;
  const lineas = [];

  if (!resultado.guardado) {
    lineas.push('No guardé nada todavía.');
    lineas.push('');
    lineas.push('Así quedaría la medición:');
    lineas.push('- ' + textoMedicion(m));
    lineas.push('');
    lineas.push(
      'Para guardarla, pedile al usuario que lo confirme en la conversación y volvé a llamar a guardar_medicion con confirmado: true.'
    );
  } else {
    lineas.push('Medición guardada.');
    lineas.push('- ' + textoMedicion(m));
    if (resultado.id) lineas.push(`(id ${resultado.id})`);
  }

  if (resultado.advertencias && resultado.advertencias.length) {
    lineas.push('');
    for (const aviso of resultado.advertencias) lineas.push('Ojo: ' + aviso);
  }

  return lineas.join('\n');
}

function textoResumen(datos, zona) {
  const conDatos = datos.tipos.filter((t) => t.cantidad > 0);
  const sinDatos = datos.tipos.filter((t) => t.cantidad === 0);

  if (!conDatos.length) {
    return `No hay mediciones cargadas en los últimos ${datos.dias} días.`;
  }

  const lineas = [`Últimos ${datos.dias} días (desde el ${formatearFecha(datos.desde, zona)}):`];
  for (const tipo of conDatos) {
    let linea = `- ${tipo.nombre}: ${tipo.cantidad} ${tipo.cantidad === 1 ? 'medición' : 'mediciones'}`;
    if (tipo.promedio !== null && tipo.promedio_valor2 !== null) {
      linea += `, promedio ${tipo.promedio}/${tipo.promedio_valor2} ${tipo.unidad}`;
    } else if (tipo.promedio !== null) {
      linea += `, promedio ${tipo.promedio} ${tipo.unidad}`;
    }
    if (tipo.promedio_pulso !== null) linea += `, pulso promedio ${tipo.promedio_pulso}`;
    if (tipo.minimo !== null && tipo.maximo !== null && tipo.minimo !== tipo.maximo) {
      linea += `, rango ${tipo.minimo}–${tipo.maximo}`;
    }
    if (tipo.ultima) linea += `, última ${formatearFechaHora(tipo.ultima, zona)}`;
    lineas.push(linea);
  }

  if (sinDatos.length) {
    lineas.push('Sin mediciones de: ' + sinDatos.map((t) => t.nombre).join(', ') + '.');
  }

  return lineas.join('\n');
}

function textoRecordatorio(datos, zona) {
  if (!datos.activo) {
    return 'No hay ningún navegador suscripto a las notificaciones: no va a recibir el recordatorio. Se activa desde la pestaña Ajustes de la app, en cada dispositivo.';
  }

  const lineas = [
    `Notificaciones activas en ${datos.cantidad} dispositivo${datos.cantidad === 1 ? '' : 's'}.`,
  ];
  for (const dispositivo of datos.dispositivos) {
    let linea = '- ' + (dispositivo.navegador || 'navegador sin identificar');
    if (dispositivo.desde) linea += ` (suscripto el ${formatearFechaHora(dispositivo.desde, zona)})`;
    linea += dispositivo.ultima_prueba
      ? `, última prueba ${formatearFechaHora(dispositivo.ultima_prueba, zona)}`
      : ', sin pruebas todavía';
    lineas.push(linea);
  }
  if (datos.ultima_prueba) {
    lineas.push(`Última prueba enviada: ${formatearFechaHora(datos.ultima_prueba, zona)}.`);
  }
  return lineas.join('\n');
}

/* ---------- servidor ---------- */

function errorDeHerramienta(error) {
  const mensaje =
    error instanceof SesionInvalida
      ? error.message
      : error instanceof Error
        ? error.message
        : 'Error inesperado.';
  return { content: [{ type: 'text', text: mensaje }], isError: true };
}

/* `alcance` dice qué puede hacer la credencial con la que se entró. Con la
   sesión de la cuenta viene en null y se puede todo, como hasta ahora. Con un
   token OAuth viene la lista de alcances: si no incluye escritura, la
   herramienta de guardar ni siquiera se registra, así el cliente no la ve. */
export function crearServidor({ backend, zona, alcance = null }) {
  const servidor = new McpServer({ name: NOMBRE, version: VERSION });
  const puedeEscribir = !alcance || alcance.includes(ALCANCE_ESCRITURA);

  servidor.registerTool(
    'leer_mediciones',
    {
      title: 'Leer mediciones',
      description:
        'Devuelve las mediciones del usuario, de la más nueva a la más vieja. Se puede filtrar por rango de fechas y por tipo. Solo lectura.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: z.object({
        desde: z
          .string()
          .optional()
          .describe('Inicio del rango: 2026-12-05, 2026-12-05T08:30 o un ISO completo. Sin valor, sin límite.'),
        hasta: z
          .string()
          .optional()
          .describe('Fin del rango, inclusive. Si es solo una fecha, incluye ese día completo.'),
        tipo: z
          .string()
          .optional()
          .describe('Tipo de medición: presion, glucosa o peso. Sin valor, todos los tipos.'),
        limite: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe('Cuántas mediciones devolver como máximo (por defecto 50).'),
      }),
      outputSchema: z.object({
        cantidad: z.number(),
        mediciones: z.array(esquemaMedicion),
      }),
    },
    async ({ desde, hasta, tipo, limite }) => {
      try {
        const rango = rangoAPartirDeTexto({ desde, hasta, zona });
        const filas = await leerMediciones(backend, { ...rango, tipo, limite });

        const mediciones = filas.map((fila) => ({
          id: String(fila.id),
          tipo_id: fila.tipo_id,
          nombre: fila.nombre,
          valor: Number(fila.valor),
          valor2: fila.valor2 === null || fila.valor2 === undefined ? null : Number(fila.valor2),
          pulso: fila.pulso === null || fila.pulso === undefined ? null : Number(fila.pulso),
          unidad: fila.unidad,
          fecha_hora: fila.fecha_hora,
          fecha_hora_local: formatearFechaHora(fila.fecha_hora, zona),
          observacion: fila.observacion || null,
        }));

        const texto = mediciones.length
          ? [`${mediciones.length} ${mediciones.length === 1 ? 'medición' : 'mediciones'}:`]
              .concat(mediciones.map((m) => '- ' + textoMedicion(m)))
              .join('\n')
          : 'No hay mediciones en ese rango.';

        return {
          content: [{ type: 'text', text: texto }],
          structuredContent: { cantidad: mediciones.length, mediciones },
        };
      } catch (error) {
        return errorDeHerramienta(error);
      }
    }
  );

  if (puedeEscribir) {
  servidor.registerTool(
    'guardar_medicion',
    {
      title: 'Guardar medición',
      description:
        'Carga una medición nueva. NO escribe nada si se llama sin confirmado: true: en ese caso devuelve cómo quedaría la medición. Llamala primero sin confirmado para mostrarle al usuario qué se va a guardar, y volvé a llamarla con confirmado: true solo cuando el usuario lo haya confirmado explícitamente en la conversación.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      inputSchema: z.object({
        tipo: z.string().describe('Tipo de medición: presion, glucosa o peso.'),
        valor: z.number().describe('Valor principal. En presión, la sistólica.'),
        valor2: z
          .number()
          .optional()
          .describe('Segundo valor. Solo para los tipos que lo piden (en presión, la diastólica).'),
        pulso: z.number().int().optional().describe('Pulso en latidos por minuto. Solo si el tipo lo permite.'),
        fecha_hora: z
          .string()
          .optional()
          .describe('Cuándo se tomó la medición: 2026-12-05T08:30 o ISO completo. Sin valor, ahora.'),
        observacion: z.string().optional().describe('Nota corta, por ejemplo «en ayunas» o «después de caminar».'),
        confirmado: z
          .boolean()
          .optional()
          .describe('true solo si el usuario confirmó explícitamente en la conversación que se guarde.'),
      }),
      outputSchema: z.object({
        guardado: z.boolean(),
        id: z.string().nullable(),
        medicion: esquemaVistaMedicion,
        advertencias: z.array(z.string()),
      }),
    },
    async ({ tipo, valor, valor2, pulso, fecha_hora, observacion, confirmado }) => {
      try {
        const resultado = await guardarMedicion(
          backend,
          { tipo, valor, valor2, pulso, fecha_hora, observacion },
          { confirmado: confirmado === true, zona }
        );

        return {
          content: [{ type: 'text', text: textoGuardar(resultado) }],
          structuredContent: {
            guardado: resultado.guardado,
            id: resultado.id === null || resultado.id === undefined ? null : String(resultado.id),
            medicion: resultado.medicion,
            advertencias: resultado.advertencias || [],
          },
        };
      } catch (error) {
        return errorDeHerramienta(error);
      }
    }
  );
  }

  servidor.registerTool(
    'resumen',
    {
      title: 'Resumen de los últimos días',
      description:
        'Promedios, cantidades y último valor por tipo de medición en los últimos N días. Solo lectura.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: z.object({
        dias: z.number().int().min(1).max(365).optional().describe('Cuántos días hacia atrás mirar (por defecto 7).'),
      }),
      outputSchema: z.object({
        dias: z.number(),
        desde: z.string(),
        tipos: z.array(esquemaResumenTipo),
      }),
    },
    async ({ dias }) => {
      try {
        const datos = await resumen(backend, { dias, zona });
        return {
          content: [{ type: 'text', text: textoResumen(datos, zona) }],
          structuredContent: datos,
        };
      } catch (error) {
        return errorDeHerramienta(error);
      }
    }
  );

  servidor.registerTool(
    'estado_recordatorio',
    {
      title: 'Estado del recordatorio',
      description:
        'Dice si el usuario tiene notificaciones push activas, en cuántos dispositivos y cuándo fue la última prueba. Solo lectura.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      outputSchema: z.object({
        activo: z.boolean(),
        cantidad: z.number(),
        ultima_prueba: z.string().nullable(),
        dispositivos: z.array(
          z.object({
            id: z.string(),
            navegador: z.string(),
            desde: z.string().nullable(),
            ultima_prueba: z.string().nullable(),
          })
        ),
      }),
    },
    async () => {
      try {
        const datos = await estadoRecordatorio(backend);
        return {
          content: [{ type: 'text', text: textoRecordatorio(datos, zona) }],
          structuredContent: datos,
        };
      } catch (error) {
        return errorDeHerramienta(error);
      }
    }
  );

  return servidor;
}
