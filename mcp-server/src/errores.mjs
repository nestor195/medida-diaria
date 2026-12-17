/* Errores propios del servidor MCP.

   Van en un módulo aparte para que sesion.mjs y backend.mjs puedan usarlos sin
   importarse entre sí. */

export class SesionInvalida extends Error {}
