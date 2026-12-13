# mcp-server — servidor MCP de Medida Diaria

Servidor [MCP](https://modelcontextprotocol.io) para que una IA de confianza (Claude Desktop, Claude Code, la que uses) consulte y cargue las mediciones de Medida Diaria **con la sesión de cada usuario**.

No hay ninguna clave de servicio: el servidor consulta siempre con el token del usuario y las reglas por fila de PostgreSQL son las que deciden qué se ve. Si el token no es de nadie, no hay datos.

## Herramientas

| Herramienta | Qué hace | ¿Escribe? |
| --- | --- | --- |
| `leer_mediciones` | Historial por rango de fechas y tipo, de la más nueva a la más vieja. | No |
| `guardar_medicion` | Carga una medición. Sin `confirmado: true` no escribe: devuelve cómo quedaría. | Sí, con confirmación |
| `resumen` | Promedios, cantidades, mínimo, máximo y última medición por tipo en los últimos N días. | No |
| `estado_recordatorio` | Si el usuario tiene notificaciones push activas, en cuántos dispositivos y cuándo fue la última prueba. | No |

`guardar_medicion` funciona en dos pasos a propósito. La primera llamada (sin `confirmado`) devuelve la medición armada, con tipo, unidad, fecha y observación, para mostrársela a la persona. La segunda, con `confirmado: true`, es la única que inserta. La descripción de la herramienta le pide al modelo que no pase `confirmado: true` sin que el usuario lo haya confirmado en la conversación.

Los ids de medición son enteros: para borrar o editar hace falta el id, y eso todavía no está entre las herramientas (ver [Lo que falta](#lo-que-falta)).

## Cómo se autentica

Tres variables de entorno:

- `MEDIDA_DIARIA_BACKEND_URL`: la URL del backend, la misma que usa la app.
- `MEDIDA_DIARIA_PUBLISHABLE_KEY`: la clave publicable del backend. No da permisos: solo identifica al backend y da el rol `anon`, que las reglas por fila dejan sin datos.
- `MEDIDA_DIARIA_TOKEN`: la sesión del usuario (`access_token`). Con ese token, las reglas por fila devuelven solo sus mediciones.

Es el mismo camino que usa la función de push del repo: clave publicable en el header `apikey`, token del usuario en `Authorization: Bearer`. El servidor no filtra por dueño ni le cree a nada de lo que le manda el modelo; consulta y la base recorta.

## Requisitos

Node.js 22.12 o superior (lo pide el cliente del backend).

## Instalación

```bash
cd mcp-server
npm install
npm test
```

## Cómo obtener el token

La app todavía no muestra el token en pantalla. Mientras tanto, el script `scripts/token.mjs` entra con email y contraseña como lo haría la app y lo imprime:

```bash
MEDIDA_DIARIA_BACKEND_URL='https://...' \
MEDIDA_DIARIA_PUBLISHABLE_KEY='...' \
MEDIDA_DIARIA_EMAIL='tu@email.com' \
MEDIDA_DIARIA_PASSWORD='...' \
  node scripts/token.mjs
```

Imprime el token en stdout y el vencimiento en stderr. **El token es un secreto**: no va en un chat, ni en un issue, ni en el repositorio.

El token vence. Cuando el servidor contesta que la sesión venció, se corre el script de nuevo y se actualiza la variable. Si el vencimiento resulta corto para el uso diario, lo que corresponde es guardar la sesión (no el token) y dejar que el cliente del backend saque tokens nuevos solo; está anotado abajo.

## Correrlo a mano

```bash
export MEDIDA_DIARIA_BACKEND_URL='https://...'
export MEDIDA_DIARIA_PUBLISHABLE_KEY='...'
export MEDIDA_DIARIA_TOKEN='...'

node src/index.mjs
```

Habla MCP por stdio. Los mensajes de estado van a stderr: stdout es el canal del protocolo y no se toca.

Para probarlo sin configurar un cliente:

```bash
npx @modelcontextprotocol/inspector node src/index.mjs
```

## Conectarlo a Claude

### Claude Desktop

Editá `claude_desktop_config.json`:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- Linux: `~/.config/Claude/claude_desktop_config.json`

```json
{
  "mcpServers": {
    "medida-diaria": {
      "command": "node",
      "args": ["/ruta/absoluta/a/medida-diaria/mcp-server/src/index.mjs"],
      "env": {
        "MEDIDA_DIARIA_BACKEND_URL": "https://...",
        "MEDIDA_DIARIA_PUBLISHABLE_KEY": "...",
        "MEDIDA_DIARIA_TOKEN": "..."
      }
    }
  }
}
```

Reiniciá Claude Desktop. Las herramientas aparecen en el menú de herramientas de la conversación.

### Claude Code

```bash
claude mcp add medida-diaria \
  --env MEDIDA_DIARIA_BACKEND_URL='https://...' \
  --env MEDIDA_DIARIA_PUBLISHABLE_KEY='...' \
  --env MEDIDA_DIARIA_TOKEN='...' \
  -- node /ruta/absoluta/a/medida-diaria/mcp-server/src/index.mjs
```

## Pruebas

```bash
npm test
```

Son 37 pruebas con datos simulados, sin red y sin tocar la cuenta de nadie:

- `test/fechas.test.mjs`: una fecha sin hora se interpreta en la zona del usuario (Buenos Aires), no en UTC; un ISO completo no se corre; el fin de un rango por fecha incluye el día entero.
- `test/mediciones.test.mjs`: filtros, orden y límite de la lectura; la vista previa no escribe; la confirmación inserta exactamente la fila que arma la app (unidad, `valor2` y pulso según el tipo); rechazos (tipo inexistente, presión sin diastólica, pulso en un tipo que no lo registra, valores en cero); advertencia cuando la sistólica queda más baja que la diastólica; promedios del resumen; estado del recordatorio; sesión vencida.
- `test/servidor.test.mjs`: un cliente MCP real se conecta al servidor por un transporte en memoria, lista las herramientas y las llama, y comprueba que `guardar_medicion` no escribe sin confirmación.
- `test/stdio.test.mjs`: lanza `src/index.mjs` como proceso hijo, igual que Claude Desktop, y pide la lista de herramientas; también comprueba que sin variables de entorno el proceso no arranca y dice qué falta.

## Prueba de solo lectura contra el backend real

```bash
MEDIDA_DIARIA_BACKEND_URL='https://...' \
MEDIDA_DIARIA_PUBLISHABLE_KEY='...' \
  node test/real-solo-lectura.mjs
```

Sin token, comprueba lo que tiene que pasar: que sin sesión no se ve nada. Corrida contra el backend desplegado, las tres tablas contestan `42501: permission denied`.

Con `MEDIDA_DIARIA_TOKEN` hace las consultas de lectura de las herramientas y muestra qué devuelve. No escribe nada: no llama a `guardar_medicion`.

## Lo que falta

- **Hosting.** Hoy corre local. El paso siguiente es un Worker de Cloudflare o una función del proyecto, con el token en el header `Authorization` en vez de una variable de entorno. Todavía no está desplegado.
- **El token en la app.** Un botón en Ajustes que copie la sesión para conectar una IA. Sin eso, cada persona depende del script.
- **Duración del token.** Si el `access_token` dura poco, guardar la sesión (el `SessionJar` del cliente, no el JWT) y dejar que el backend saque tokens nuevos solo.
- **Editar y borrar.** Las herramientas de escritura de hoy son solo `guardar_medicion`. Editar y borrar necesitan el id, y las dos tendrían que pedir confirmación igual que guardar.
- **La hora del recordatorio.** El envío diario es un cron global de las 21:00, igual para todas las cuentas. Una hora por usuario es una decisión aparte, no una herramienta de este servidor.
