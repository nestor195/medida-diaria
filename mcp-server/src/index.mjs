#!/usr/bin/env node
/* Arranque del servidor MCP por stdio: es lo que lanza Claude Desktop.

   stdout es el canal del protocolo: acá solo se escribe con console.error. */

import { serveStdio } from '@modelcontextprotocol/server/stdio';

import { leerConfig } from './config.mjs';
import { crearBackendDelUsuario } from './backend.mjs';
import { crearServidor } from './server.mjs';

let config;
try {
  config = leerConfig();
} catch (error) {
  console.error('medida-diaria-mcp: ' + error.message);
  process.exit(1);
}

const backend = crearBackendDelUsuario(config);

serveStdio(() => crearServidor({ backend, zona: config.zona }));

console.error(`medida-diaria-mcp v0.1.0 escuchando por stdio (backend ${config.backendUrl}).`);
