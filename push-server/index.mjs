/* Medida Diaria - envío de la notificación push de prueba.
   Recibe POST { endpoint } desde la app, busca esa suscripción en la base y
   manda el aviso firmado con las claves VAPID. Corre como AWS Lambda con
   Function URL: la app es estática, así que el envío necesita un servidor. */

import { sendNotification, setVapidDetails } from 'web-push';
import { createClient } from '@aws-amplifygen3/backend-client-js';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';

const { AMPLIFY_BACKEND_URL, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, APP_ORIGIN } = process.env;

const ESPERA_ENTRE_PRUEBAS_MS = 60 * 1000;
const ORIGEN = APP_ORIGIN || '*';

setVapidDetails(
  VAPID_SUBJECT || 'mailto:contacto@example.com',
  VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY
);

/* Cliente con permisos totales (service_role): firma con el rol de la función,
   así puede leer las suscripciones sin depender de una sesión de usuario. */
const backend = createClient(AMPLIFY_BACKEND_URL, {
  awsCredentialsProvider: fromNodeProviderChain(),
});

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

export const handler = async (event) => {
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

  const { data: filas, error } = await backend
    .from('push_subscriptions')
    .select('id, endpoint, p256dh_key, auth_key, last_test_at')
    .eq('endpoint', endpoint)
    .limit(1);

  if (error) return responder(500, { error: 'No se pudo leer la suscripción: ' + (error.message || 'error') });

  const fila = filas && filas[0];
  if (!fila) return responder(404, { error: 'Esa suscripción no está registrada' });

  const ultima = fila.last_test_at ? new Date(fila.last_test_at).getTime() : 0;
  if (ultima && Date.now() - ultima < ESPERA_ENTRE_PRUEBAS_MS) {
    return responder(429, { error: 'Esperá un minuto antes de mandar otra prueba' });
  }

  const aviso = {
    title: 'Medida Diaria',
    body: 'Notificación de prueba: si ves esto, las notificaciones funcionan.',
    url: '/',
    tag: 'medida-diaria-prueba',
  };

  try {
    const respuesta = await sendNotification(
      { endpoint: fila.endpoint, keys: { p256dh: fila.p256dh_key, auth: fila.auth_key } },
      JSON.stringify(aviso),
      { TTL: 60, urgency: 'high' }
    );
    await backend.from('push_subscriptions').update({ last_test_at: new Date().toISOString() }).eq('id', fila.id);
    return responder(200, { sent: true, status: respuesta.statusCode });
  } catch (e) {
    const codigo = e && e.statusCode;
    if (codigo === 404 || codigo === 410) {
      await backend.from('push_subscriptions').delete().eq('id', fila.id);
      return responder(410, {
        sent: false,
        status: codigo,
        error: 'La suscripción venció: volvé a activar las notificaciones',
      });
    }
    return responder(502, {
      sent: false,
      status: codigo || 0,
      error: (e && (e.body || e.message)) || 'Error del servicio de push',
    });
  }
};
