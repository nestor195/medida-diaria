#!/usr/bin/env node
/* Arranque del servidor MCP por stdio: es lo que lanza Claude Desktop.

   stdout es el canal del protocolo: acá solo se escribe con console.error. */

import { serveStdio } from '@modelcontextprotocol/server/stdio';

import { leerConfig } from './config.mjs';
import { crearBackend } from './backend.mjs';
import { crearServidor } from './server.mjs';

let config;
try {
  config = leerConfig();
} catch (error) {
  console.error('medida-diaria-mcp: ' + error.message);
  process.exit(1);
}

const backend = crearBackend(config);

/* Con sesión durable conviene fallar acá y no en la primera consulta: si la
   sesión está vencida o mal copiada, mejor un mensaje claro al arrancar. */
if (config.credencial?.tipo === 'sesion') {
  const { data, error } = await backend.auth.getSession();
  if (error || !data?.session?.access_token) {
    console.error(
      'medida-diaria-mcp: la sesión no sirve (' + (error?.message || 'sin sesión') + '). Generá una nueva con `npm run sesion`.'
    );
    process.exit(1);
  }
  console.error('medida-diaria-mcp: sesión verificada contra el backend.');
}

serveStdio(() => crearServidor({ backend, zona: config.zona }));

const como = config.credencial?.tipo === 'sesion' ? 'sesión durable' : 'token';
console.error(`medida-diaria-mcp v0.1.0 escuchando por stdio (backend ${config.backendUrl}, ${como}).`);
