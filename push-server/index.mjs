/* Medida Diaria - envío de notificaciones push.
   Corre como AWS Lambda con Function URL. Tiene dos modos:

   1. Prueba manual (HTTP): la app manda POST { endpoint, token } con la sesión
      del usuario. La función no le cree al navegador sobre quién es el dueño
      de la suscripción: le pregunta a la base con el token del usuario, y la
      base solo le devuelve las filas que son de ese usuario. Si el endpoint es
      de otra persona, la fila no aparece y no se manda nada.
   2. Recordatorio diario (invocación programada): un evento sin HTTP y sin
      endpoint (EventBridge Scheduler) dispara el aviso a todas las
      suscripciones guardadas y devuelve un resumen de los envíos.

   El modo programado nunca se alcanza por HTTP: la Function URL es pública y
   solo atiende la prueba de un endpoint puntual. */

import { sendNotification, setVapidDetails } from 'web-push';
import { createClient } from '@aws-amplifygen3/backend-client-js';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';

import { HORA_POR_DEFECTO, ZONA_POR_DEFECTO, recordatoriosAVencer } from './recordatorios.mjs';

const { AMPLIFY_BACKEND_URL, AMPLIFY_BACKEND_PUBLISHABLE_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, APP_ORIGIN } = process.env;

const ESPERA_ENTRE_PRUEBAS_MS = 60 * 1000;

/* La hora del recordatorio es la del reloj de la persona: se interpreta en la
   zona de la app. Argentina no tiene horario de verano, así que el cálculo es
   estable todo el año. */
const ZONA = process.env.MEDIDA_DIARIA_ZONA || ZONA_POR_DEFECTO;
const ORIGEN = APP_ORIGIN || '*';

/* Un recordatorio diario no sirve si llega al día siguiente: una hora de vida. */
const TTL_RECORDATORIO = 60 * 60;

/* Urgencia alta a propósito: con urgencia normal Android retiene el aviso
   mientras el teléfono está dormido y lo muestra horas después, cuando lo
   despertás. Un recordatorio a las 21:00 tiene que sonar a las 21:00. */
const URGENCIA_RECORDATORIO = 'high';

setVapidDetails(
  VAPID_SUBJECT || 'mailto:contacto@example.com',
  VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY
);

/* Cliente con permisos totales (service_role): firma con el rol de la función,
   así puede leer todas las suscripciones sin depender de una sesión de usuario.
   Se usa solo para el recordatorio programado, que no tiene usuario. */
const backend = createClient(AMPLIFY_BACKEND_URL, {
  awsCredentialsProvider: fromNodeProviderChain(),
});

/* Cliente con la sesión del usuario: viaja con el token que manda la app y los
   permisos los pone la base (RLS), no el navegador. Con este cliente, la
   consulta a push_subscriptions solo puede devolver las filas del dueño del
   token: no hace falta comparar dueños a mano ni confiar en el endpoint que
   llega en el cuerpo. */
function backendDelUsuario(token) {
  return createClient(AMPLIFY_BACKEND_URL, AMPLIFY_BACKEND_PUBLISHABLE_KEY, {
    webTokenProvider: () => token,
  });
}

/* Código con el que la base contesta un token que no acepta (vencido, falso o de
   otra rama). El cliente usa el mismo código cuando se niega a mandarlo. */
const CODIGO_CREDENCIAL_RECHAZADA = 'invalid_credential';
const SESION_VENCIDA = 'Tu sesión venció: volvé a entrar y probá de nuevo.';

function esCredencialRechazada(error) {
  if (!error) return false;
  const codigo = String(error.code || '').toLowerCase();
  const estado = Number(error.status || error.statusCode || 0);
  return codigo === CODIGO_CREDENCIAL_RECHAZADA || estado === 401;
}

/* El CORS de la Function URL ya agrega Access-Control-Allow-Origin a cada
   respuesta. Si la función agregara el suyo, el navegador recibiría el header
   duplicado y rechazaría la respuesta entera. Por eso acá solo va el
   Content-Type; el preflight lo contesta la Function URL. */
const CORS_PREFLIGHT = {
  'Access-Control-Allow-Origin': ORIGEN,
  'Access-Control-Allow-Methods': 'POST,OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Max-Age': '600',
};

function responder(codigo, cuerpo) {
  return {
    statusCode: codigo,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(cuerpo),
  };
}

const AVISO_PRUEBA = {
  title: 'Medida Diaria',
  body: 'Notificación de prueba: si ves esto, las notificaciones funcionan.',
  url: '/',
  tag: 'medida-diaria-prueba',
};

const AVISO_RECORDATORIO = {
  title: 'Medida Diaria',
  body: 'Acordate de cargar tu medición de hoy.',
  url: '/',
  tag: 'medida-diaria-recordatorio',
};

/* Manda el recordatorio a quien le toca en esta corrida. La función corre cada
   cuarto de hora; `recordatoriosAVencer` decide a quién (su hora ya llegó, no se
   le mandó hoy y no lo apagó). Después de mandar, se anota la fecha del envío en
   la fila del usuario para no repetirlo en la corrida siguiente.

   Las suscripciones que el servicio de push da por vencidas (404/410) se borran:
   ese navegador ya no existe y no tiene sentido reintentar todos los días. */
async function enviarRecordatorios() {
  const { data: filas, error } = await backend
    .from('push_subscriptions')
    .select('id, owner_id, endpoint, p256dh_key, auth_key')
    .order('id', { ascending: true });

  if (error) throw new Error('No se pudieron leer las suscripciones: ' + (error.message || 'error'));

  const { data: configuraciones, error: errorConfiguraciones } = await backend
    .from('recordatorios')
    .select('owner_id, activo, hora, ultimo_envio');

  if (errorConfiguraciones) {
    throw new Error('No se pudieron leer los recordatorios: ' + (errorConfiguraciones.message || 'error'));
  }

  const lista = filas || [];
  const { fecha, aEnviar, resumen: conteo } = recordatoriosAVencer({
    suscripciones: lista,
    recordatorios: configuraciones || [],
    ahora: new Date(),
    zona: ZONA,
  });

  const resumen = {
    ...conteo,
    aEnviar: aEnviar.length,
    aceptadas: 0,
    fallidas: 0,
    borradas: 0,
    detalle: [],
  };

  const avisados = new Set();

  for (const fila of aEnviar) {
    try {
      const respuesta = await sendNotification(
        { endpoint: fila.endpoint, keys: { p256dh: fila.p256dh_key, auth: fila.auth_key } },
        JSON.stringify(AVISO_RECORDATORIO),
        { TTL: TTL_RECORDATORIO, urgency: URGENCIA_RECORDATORIO }
      );
      resumen.aceptadas += 1;
      avisados.add(fila.owner_id);
      resumen.detalle.push({ id: fila.id, estado: 'enviada', status: respuesta.statusCode });
    } catch (e) {
      const codigo = e && e.statusCode;
      if (codigo === 404 || codigo === 410) {
        await backend.from('push_subscriptions').delete().eq('id', fila.id);
        resumen.borradas += 1;
        resumen.detalle.push({ id: fila.id, estado: 'borrada', status: codigo });
      } else {
        resumen.fallidas += 1;
        resumen.detalle.push({ id: fila.id, estado: 'error', status: codigo || 0 });
      }
    }
  }

  /* Un envío aceptado por el servicio de push cuenta como el aviso del día para
     ese usuario, aunque tenga dos navegadores: la fecha se anota una sola vez. */
  for (const ownerId of avisados) {
    await marcarEnviado(ownerId, fecha);
  }

  return resumen;
}

/* Anota en la fila del usuario que hoy ya se le mandó. Si todavía no tiene fila
   (nunca cambió el recordatorio), se la crea con los valores por defecto: así la
   próxima corrida la encuentra y no repite el aviso. */
async function marcarEnviado(ownerId, fecha) {
  try {
    const { data, error } = await backend
      .from('recordatorios')
      .update({ ultimo_envio: fecha, actualizado_en: new Date().toISOString() })
      .eq('owner_id', ownerId)
      .select('owner_id');

    if (error) throw new Error(error.message || 'error');

    if (!data || !data.length) {
      const alta = await backend
        .from('recordatorios')
        .insert({ owner_id: ownerId, activo: true, hora: HORA_POR_DEFECTO, ultimo_envio: fecha });
      /* Si otra instancia la creó al mismo tiempo, la clave primaria la rechaza:
         no es un problema, la fila ya está. */
      if (alta.error) console.error('recordatorio: no se pudo crear la fila', alta.error.message || alta.error);
    }
  } catch (e) {
    console.error('recordatorio: no se pudo anotar el envío de ' + ownerId + ': ' + ((e && e.message) || e));
  }
}

/* Reserva el turno antes de mandar. La base acepta el cambio solo si esa
   suscripción no se probó en el último minuto, así que el update condicional es
   atómico: dos pedidos a la vez, o dos instancias de la función, no pueden
   mandar los dos. El estado vive en la fila (last_test_at), nunca en la memoria
   del proceso. Devuelve { tomada } o { error }. */
async function reservarTurno(cliente, id) {
  const ahora = new Date().toISOString();
  const desde = new Date(Date.now() - ESPERA_ENTRE_PRUEBAS_MS).toISOString();
  try {
    /* Suscripción que nunca se probó. */
    let { data, error } = await cliente
      .from('push_subscriptions')
      .update({ last_test_at: ahora })
      .eq('id', id)
      .is('last_test_at', null)
      .select('id');
    if (error) return { error: error.message || 'error' };
    if (data && data.length) return { tomada: true };

    /* Ya probada, pero hace más del minuto que se espera. */
    ({ data, error } = await cliente
      .from('push_subscriptions')
      .update({ last_test_at: ahora })
      .eq('id', id)
      .lt('last_test_at', desde)
      .select('id'));
    if (error) return { error: error.message || 'error' };
    return { tomada: Boolean(data && data.length) };
  } catch (e) {
    return { error: (e && e.message) || 'error' };
  }
}

/* Cuántos segundos faltan para poder pedir otra prueba, leído de la fila. */
async function segundosQueFaltan(cliente, id) {
  try {
    const { data } = await cliente
      .from('push_subscriptions')
      .select('last_test_at')
      .eq('id', id)
      .limit(1);
    const ultima = data && data[0] && data[0].last_test_at ? new Date(data[0].last_test_at).getTime() : 0;
    if (!ultima) return 1;
    return Math.max(1, Math.ceil((ESPERA_ENTRE_PRUEBAS_MS - (Date.now() - ultima)) / 1000));
  } catch (e) {
    return Math.ceil(ESPERA_ENTRE_PRUEBAS_MS / 1000);
  }
}

export const handler = async (event) => {
  const esHttp = Boolean(event && (event.requestContext || event.httpMethod));

  /* Invocación programada (EventBridge Scheduler): no hay request HTTP. */
  if (!esHttp) {
    const resumen = await enviarRecordatorios();
    console.log('recordatorio diario', JSON.stringify(resumen));
    return { modo: 'recordatorio', ok: true, ...resumen };
  }

  const metodo = (event.requestContext && event.requestContext.http && event.requestContext.http.method) || event.httpMethod || 'POST';
  if (metodo === 'OPTIONS') return { statusCode: 204, headers: CORS_PREFLIGHT, body: '' };
  if (metodo !== 'POST') return responder(405, { error: 'Método no permitido' });

  let cuerpo = {};
  try {
    cuerpo = JSON.parse(event.body || '{}');
  } catch (e) {
    return responder(400, { error: 'JSON inválido' });
  }

  const endpoint = String(cuerpo.endpoint || '').trim();
  if (!endpoint) return responder(400, { error: 'Falta el endpoint de la suscripción' });

  /* Sin sesión no hay prueba. El token lo pide la app a la base en cada click;
     acá se usa para consultar como ese usuario. */
  const token = String(cuerpo.token || '').trim();
  if (!token) return responder(401, { error: 'Falta la sesión del usuario' });
  if (!AMPLIFY_BACKEND_PUBLISHABLE_KEY) {
    return responder(500, { error: 'Falta configurar AMPLIFY_BACKEND_PUBLISHABLE_KEY en la función' });
  }

  const delUsuario = backendDelUsuario(token);
  let fila;
  try {
    const { data: filas, error } = await delUsuario
      .from('push_subscriptions')
      .select('id, endpoint, p256dh_key, auth_key')
      .eq('endpoint', endpoint)
      .limit(1);

    if (error) {
      if (esCredencialRechazada(error)) return responder(401, { error: SESION_VENCIDA });
      return responder(500, { error: 'No se pudo leer la suscripción: ' + (error.message || 'error') });
    }
    fila = filas && filas[0];
  } catch (e) {
    /* Un token con forma inválida ni siquiera llega a la base. */
    return responder(401, { error: SESION_VENCIDA });
  }

  /* La base ya filtró por dueño: si la fila no aparece, o esa suscripción no
     existe o es de otra persona. Las dos cosas son un 404 para quien llama. */
  if (!fila) return responder(404, { error: 'Esa suscripción no está registrada a tu usuario' });

  /* El turno se reserva en la base, con un update condicional: si ya hubo una
     prueba en el último minuto, la reserva no entra y no se manda nada. */
  const reserva = await reservarTurno(delUsuario, fila.id);
  if (reserva.error) {
    return responder(500, { error: 'No se pudo reservar la prueba: ' + reserva.error });
  }
  if (!reserva.tomada) {
    /* No es una falla: la prueba anterior ya salió. Se devuelve cuánto falta
       para que la app lo muestre en vez de un error que después se contradice. */
    const faltan = await segundosQueFaltan(delUsuario, fila.id);
    return responder(429, { error: 'Ya se mandó una prueba hace un momento', espera: faltan });
  }

  try {
    const respuesta = await sendNotification(
      { endpoint: fila.endpoint, keys: { p256dh: fila.p256dh_key, auth: fila.auth_key } },
      JSON.stringify(AVISO_PRUEBA),
      { TTL: 60, urgency: 'high' }
    );
    return responder(200, { sent: true, status: respuesta.statusCode });
  } catch (e) {
    const codigo = e && e.statusCode;
    if (codigo === 404 || codigo === 410) {
      await delUsuario.from('push_subscriptions').delete().eq('id', fila.id);
      return responder(410, {
        sent: false,
        status: codigo,
        error: 'La suscripción venció: volvé a activar las notificaciones',
      });
    }
    /* El envío falló de verdad: se libera el turno para que pueda reintentar en
       seguida, sin esperar el minuto. */
    await delUsuario.from('push_subscriptions').update({ last_test_at: null }).eq('id', fila.id);
    return responder(502, {
      sent: false,
      status: codigo || 0,
      error: (e && (e.body || e.message)) || 'Error del servicio de push',
    });
  }
};
