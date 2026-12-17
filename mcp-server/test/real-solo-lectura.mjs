#!/usr/bin/env node
/* Prueba de solo lectura contra el backend real.

   Dos modos:

   - Sin credencial: comprueba que sin sesión no se ve ningún dato
     (las reglas por fila dejan afuera al rol anónimo). Eso es lo que tiene que
     pasar: el servidor no puede leer nada sin el token del usuario.
   - Con MEDIDA_DIARIA_SESION (o MEDIDA_DIARIA_TOKEN): hace las consultas de lectura de las herramientas
     y muestra qué devuelve. No escribe nada: no llama a guardarMedicion.

   Uso:
     MEDIDA_DIARIA_BACKEND_URL=... MEDIDA_DIARIA_PUBLISHABLE_KEY=... \
       node test/real-solo-lectura.mjs

   Nunca imprime el token. */

import { createClient } from '@aws-amplifygen3/backend-client-js';

import { crearBackend } from '../src/backend.mjs';
import { leerCredencial } from '../src/sesion.mjs';
import { leerTipos, leerMediciones, resumen, estadoRecordatorio } from '../src/mediciones.mjs';
import { formatearFechaHora } from '../src/fechas.mjs';

const backendUrl = (process.env.MEDIDA_DIARIA_BACKEND_URL || '').trim();
const publishableKey = (process.env.MEDIDA_DIARIA_PUBLISHABLE_KEY || '').trim();
const sesion = (process.env.MEDIDA_DIARIA_SESION || '').trim();
const token = (process.env.MEDIDA_DIARIA_TOKEN || '').trim();
const credencial = sesion ? leerCredencial(sesion) : token ? leerCredencial(token) : null;
const zona = (process.env.MEDIDA_DIARIA_ZONA || '').trim() || 'America/Argentina/Buenos_Aires';

if (!backendUrl || !publishableKey) {
  console.error('Faltan MEDIDA_DIARIA_BACKEND_URL y MEDIDA_DIARIA_PUBLISHABLE_KEY.');
  process.exit(1);
}

console.log(`Backend: ${backendUrl}`);
console.log(`Credencial: ${credencial ? `${credencial.tipo} (presente, no se muestra)` : 'no'}`);
console.log('');

async function probarAnonimo() {
  const anonimo = createClient(backendUrl, publishableKey);

  for (const tabla of ['mediciones', 'tipos_medicion', 'push_subscriptions', 'recordatorios']) {
    const { data, error } = await anonimo.from(tabla).select('*').limit(1);
    if (error) {
      console.log(`sin sesión · ${tabla}: rechazado (${error.code || 'sin código'}: ${error.message})`);
    } else {
      const filas = (data || []).length;
      console.log(`sin sesión · ${tabla}: ${filas} fila(s) visible(s)${filas ? '  <-- ATENCIÓN: no debería ver nada' : ''}`);
    }
  }
}

async function probarConSesion() {
  const backend = crearBackend({ backendUrl, publishableKey, credencial });

  const tipos = await leerTipos(backend);
  console.log(`tipos de medición: ${tipos.map((t) => `${t.id} (${t.unidad})`).join(', ') || 'ninguno'}`);

  const mediciones = await leerMediciones(backend, { limite: 5 });
  console.log(`últimas mediciones: ${mediciones.length}`);
  for (const m of mediciones) {
    const valores = m.valor2 != null ? `${m.valor}/${m.valor2} ${m.unidad}` : `${m.valor} ${m.unidad}`;
    console.log(`  - ${formatearFechaHora(m.fecha_hora, zona)} · ${m.tipo_id}: ${valores}`);
  }

  const datos = await resumen(backend, { dias: 30, zona });
  for (const tipo of datos.tipos) {
    console.log(`resumen 30 días · ${tipo.nombre}: ${tipo.cantidad} medición(es), promedio ${tipo.promedio ?? '—'}`);
  }

  const push = await estadoRecordatorio(backend);
  console.log(
    `recordatorio: ${push.activo ? 'prendido' : 'apagado'} a las ${push.hora}, ${push.cantidad} dispositivo(s) suscripto(s)`
  );
}

try {
  if (credencial) await probarConSesion();
  else await probarAnonimo();
} catch (error) {
  console.error('Falló: ' + (error?.message || error));
  process.exit(2);
}
