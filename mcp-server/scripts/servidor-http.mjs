#!/usr/bin/env node
/* El mismo handler de la función, servido por HTTP en la máquina.

   Sirve para probar el camino HTTP completo (header Authorization, respuestas,
   herramientas) antes de desplegar nada. Convierte cada pedido de node:http en
   un evento de Function URL y le pasa la respuesta del handler tal cual: el
   código que se prueba es el mismo que va a correr en Lambda.

   Uso:
     MEDIDA_DIARIA_BACKEND_URL='https://...' \
     MEDIDA_DIARIA_PUBLISHABLE_KEY='...' \
       node scripts/servidor-http.mjs

   El token no va acá: va en cada pedido, como en la función desplegada.

     curl -s http://localhost:8787/salud
     curl -s -X POST http://localhost:8787/ \
       -H 'content-type: application/json' \
       -H 'accept: application/json, text/event-stream' \
       -H "authorization: Bearer $MEDIDA_DIARIA_TOKEN" \
       -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'
*/

import { createServer } from 'node:http';

import { handler } from '../src/lambda.mjs';

const puerto = Number(process.env.PORT || 8787);

function eventoDe(req, cuerpo) {
  const url = new URL(req.url, `http://localhost:${puerto}`);
  const headers = {};
  for (const [nombre, valor] of Object.entries(req.headers)) {
    headers[nombre.toLowerCase()] = Array.isArray(valor) ? valor.join(',') : String(valor ?? '');
  }

  return {
    version: '2.0',
    rawPath: url.pathname,
    rawQueryString: url.search.replace(/^\?/, ''),
    headers,
    requestContext: {
      http: { method: req.method, path: url.pathname },
      domainName: `localhost:${puerto}`,
    },
    body: cuerpo || null,
    isBase64Encoded: false,
  };
}

const servidor = createServer(async (req, res) => {
  const trozos = [];
  for await (const trozo of req) trozos.push(trozo);
  const cuerpo = Buffer.concat(trozos).toString('utf8');

  let salida;
  try {
    salida = await handler(eventoDe(req, cuerpo));
  } catch (error) {
    console.error(error);
    salida = { statusCode: 500, headers: { 'content-type': 'application/json' }, body: '{"error":"error interno"}' };
  }

  res.writeHead(salida.statusCode, salida.headers);
  res.end(salida.isBase64Encoded ? Buffer.from(salida.body, 'base64') : salida.body);
});

servidor.listen(puerto, () => {
  console.error(`medida-diaria-mcp (HTTP) en http://localhost:${puerto} — chequeo de vida: GET /salud`);
});
