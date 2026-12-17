# mcp-server — servidor MCP de Medida Diaria

Servidor [MCP](https://modelcontextprotocol.io) para que una IA de confianza (Claude Desktop, Claude Code, la que uses) consulte y cargue las mediciones de Medida Diaria **con la sesión de cada usuario**.

Corre de dos formas con el mismo código:

- **stdio**, como proceso local. Es lo que lanza Claude Desktop.
- **Función de AWS Lambda con Function URL**, dentro del proyecto de Amplify, con la credencial del usuario en el header `Authorization: Bearer`. Es lo que sirve a clientes remotos.

No hay ninguna clave de servicio: el servidor consulta siempre con la credencial del usuario y las reglas por fila de PostgreSQL son las que deciden qué se ve. Si la credencial no es de nadie, no hay datos.

## Herramientas

| Herramienta | Qué hace | ¿Escribe? |
| --- | --- | --- |
| `leer_mediciones` | Historial por rango de fechas y tipo, de la más nueva a la más vieja. | No |
| `guardar_medicion` | Carga una medición. Sin `confirmado: true` no escribe: devuelve cómo quedaría. | Sí, con confirmación |
| `resumen` | Promedios, cantidades, mínimo, máximo y última medición por tipo en los últimos N días. | No |
| `estado_recordatorio` | Si el recordatorio está prendido, a qué hora se manda, en cuántos dispositivos y cuándo fue la última prueba o el último envío. | No |
| `cambiar_recordatorio` | Prende o apaga el recordatorio y cambia la hora. Sin `confirmado: true` no escribe: devuelve cómo quedaría. | Sí, con confirmación |

`guardar_medicion` y `cambiar_recordatorio` funcionan en dos pasos a propósito. La primera llamada (sin `confirmado`) devuelve la medición armada, con tipo, unidad, fecha y observación, para mostrársela a la persona. La segunda, con `confirmado: true`, es la única que inserta. La descripción de la herramienta le pide al modelo que no pase `confirmado: true` sin que el usuario lo haya confirmado en la conversación.

## Cómo se autentica

En los dos modos hacen falta la URL del backend y la clave publicable. La credencial del usuario cambia de lugar:

| Modo | Credencial |
| --- | --- |
| stdio | Variable de entorno `MEDIDA_DIARIA_SESION` (o `MEDIDA_DIARIA_TOKEN`). Sin credencial el proceso no arranca. |
| Función HTTP | Header `Authorization: Bearer <sesión>` en cada pedido. También acepta un token OAuth (`mdat_…`) del propio servidor. Sin credencial, `401` con la dirección de descubrimiento en el cuerpo. |

### La sesión es la credencial que sirve

El token de acceso de Medida Diaria dura **15 minutos** (medido: de `iat` a `exp`, 900 segundos). Una credencial fija con ese token deja de servir a los quince minutos.

La sesión, en cambio, dura días y el cliente del backend saca tokens nuevos solo. El servidor guarda la sesión en el mismo formato que usa la app en el navegador (un JSON con las cookies de sesión) y la usa como fuente de tokens: cada vez que el de 15 minutos vence, pide otro. Por eso lo que se configura es la sesión, no el token.

Se aceptan las tres formas, y se distinguen solas:

- El JSON completo que imprime `npm run sesion` (la forma recomendada).
- El valor pelado de la cookie de sesión.
- Un token de 15 minutos, para una prueba rápida.

### Variables

| Variable | Para qué |
| --- | --- |
| `MEDIDA_DIARIA_BACKEND_URL` o `AMPLIFY_BACKEND_URL` | URL del backend, la misma que usa la app. |
| `MEDIDA_DIARIA_PUBLISHABLE_KEY` o `AMPLIFY_BACKEND_PUBLISHABLE_KEY` | Clave publicable. No da permisos: identifica al backend y da el rol `anon`, que las reglas por fila dejan sin datos. |
| `MEDIDA_DIARIA_SESION` | Solo stdio: la sesión del usuario. Es la que conviene. |
| `MEDIDA_DIARIA_TOKEN` | Solo stdio: un token de 15 minutos, para probar. Si están las dos, gana la sesión. |
| `MEDIDA_DIARIA_ZONA` | Opcional. Zona horaria para las fechas sin hora. Por defecto `America/Argentina/Buenos_Aires`. |
| `MEDIDA_DIARIA_OAUTH_TABLA` | Tabla de clientes y tokens OAuth. Sin esto el OAuth queda apagado y el servidor atiende solo con sesión. |
| `MEDIDA_DIARIA_OAUTH_KMS_KEY` | Clave de KMS para cifrar la sesión que se guarda con cada token. |
| `MEDIDA_DIARIA_OAUTH_ISSUER` | Opcional. Dirección pública del servidor, la que va en la metadata. Si falta, se deduce del pedido. |
| `MEDIDA_DIARIA_OAUTH_CACHE_MS` | Opcional. Cuánto se recuerda un token válido antes de volver a la tabla. Por defecto `30000`. |

Es el mismo camino que ya usa `push-server/index.mjs`: clave publicable en `apikey`, credencial del usuario en `Authorization: Bearer`. El servidor no filtra por dueño ni le cree a nada de lo que le manda el modelo; consulta y la base recorta.

## Requisitos

Node.js 22.12 o superior (lo pide el cliente del backend).

## Instalación

```bash
cd mcp-server
npm install
npm test
```

## Cómo obtener la sesión

`scripts/sesion.mjs` entra con email y contraseña como lo haría la app, comprueba que la sesión sirva para leer y la imprime:

```bash
MEDIDA_DIARIA_BACKEND_URL='https://...' \
MEDIDA_DIARIA_PUBLISHABLE_KEY='...' \
MEDIDA_DIARIA_EMAIL='tu@email.com' \
MEDIDA_DIARIA_PASSWORD='...' \
  npm run sesion
```

Imprime la sesión en stdout y el vencimiento en stderr (por defecto, siete días). **La sesión es un secreto**: no va en un chat, ni en un issue, ni en el repositorio. Vale más que el token, porque dura.

En la app ese mismo valor está a mano: **Ajustes → Conectar una IA → Copiar mi sesión**. Copia la sesión (el valor que guarda en `localStorage` como `<clave>:session`), no el token de quince minutos, y avisa que dura siete días. El script queda para cuando no hay una sesión abierta en el navegador o para probar desde una terminal.

## El recordatorio diario

El recordatorio es un aviso push diario («Acordate de cargar tu medición de hoy»). Se prende o se apaga y tiene una hora por usuario, guardada en la tabla `recordatorios` (una fila por persona, con las reglas por fila de siempre). Sin fila guardada está prendido a las 21:00, que es como venía funcionando.

`estado_recordatorio` lo lee y `cambiar_recordatorio` lo cambia. Las dos trabajan con la credencial de la persona: el servidor no elige el dueño, la base lo pone.

Cómo llega el aviso: la función de `push-server/` corre cada cuarto de hora y manda a quien ya llegó a su hora y no lo recibió ese día. La fecha del último envío queda en `ultimo_envio`, así una corrida cada cuarto de hora no manda catorce avisos. La hora se interpreta en la zona de la app (`America/Argentina/Cordoba`, UTC-3 sin horario de verano).

Para que la hora por usuario sirva, la programación de EventBridge Scheduler tiene que pasar de una corrida diaria a cada cuarto de hora: `cron(0/15 * * * ? *)`. Con la programación vieja (`cron(0 21 * * ? *)`) el aviso sale una sola vez al día y solo les llega a los que eligieron una hora anterior a las 21:00. Está explicado en [`push-server/README.md`](../push-server/README.md).

## Modo stdio

```bash
export MEDIDA_DIARIA_BACKEND_URL='https://...'
export MEDIDA_DIARIA_PUBLISHABLE_KEY='...'
export MEDIDA_DIARIA_SESION='{"__Host-amplifygen3.session_token":{"value":"...","expires":...}}'

node src/index.mjs
```

Habla MCP por stdio. Los mensajes de estado van a stderr: stdout es el canal del protocolo y no se toca. Con sesión, el servidor la verifica contra el backend al arrancar y, si no sirve, lo dice y no arranca.

Para probarlo sin configurar un cliente:

```bash
npx @modelcontextprotocol/inspector node src/index.mjs
```

## Modo HTTP en local

`scripts/servidor-http.mjs` sirve el mismo handler de la función por HTTP en la máquina. Convierte cada pedido en un evento de Function URL, así que el código que se prueba es el que después corre en AWS.

```bash
MEDIDA_DIARIA_BACKEND_URL='https://...' \
MEDIDA_DIARIA_PUBLISHABLE_KEY='...' \
  npm run http
```

```bash
curl -s http://localhost:8787/salud

curl -s -X POST http://localhost:8787/ \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -H "authorization: Bearer $(cat ~/.medida-diaria-sesion)" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

El puerto sale de `PORT` (8787 por defecto). También se le puede apuntar el Inspector:

```bash
npx @modelcontextprotocol/inspector --url http://localhost:8787/
```

## Como función de AWS

El repo es un proyecto de Amplify Gen 3, que no usa `defineFunction` ni CDK: las funciones se despliegan como un stack de SAM por entorno, como documenta AWS en [Deploy functions with your app](https://docs.aws.amazon.com/amplify/latest/userguide/backend-lambda-deploy.html). `template.yaml` de esta carpeta es ese stack: una función, `nodejs22.x`, arquitectura arm64, con Function URL pública y CORS.

### Qué necesita

| Pieza | Valor |
| --- | --- |
| Código | Esta carpeta, con las dependencias de producción instaladas. |
| Handler | `src/lambda.handler` |
| Runtime | `nodejs22.x` (Node 24 también sirve) |
| Variables | `AMPLIFY_BACKEND_URL`, `AMPLIFY_BACKEND_PUBLISHABLE_KEY`, `MEDIDA_DIARIA_ZONA` |
| Function URL | `AuthType: NONE`, CORS con `authorization` y `content-type` en `AllowHeaders` y `GET, POST` en `AllowMethods` |
| Permisos | Ninguno sobre el backend. |

Sobre los permisos: la función **no** lleva la política `amplifygen3:Connect`. Esa política le da el rol `service_role`, que saltea las reglas por fila, y la usa `push-server` para el recordatorio programado, que no tiene usuario. Acá no hace falta: la función solo usa la clave publicable y la credencial de cada pedido, así que corre con el rol básico de ejecución que crea SAM.

### Desplegar

```bash
# 1. Los datos del entorno
aws amplifygen3 backend info --env production --output json
#    Anotá BackendUrl, PublishableKey y BranchArn.

# 2. Dependencias de producción
cd mcp-server
npm ci --omit=dev

# 3. El stack
sam deploy --template-file template.yaml \
  --stack-name medida-diaria-mcp-production \
  --resolve-s3 --capabilities CAPABILITY_IAM \
  --no-confirm-changeset --no-fail-on-empty-changeset \
  --parameter-overrides \
    BackendUrl='<BackendUrl>' \
    PublishableKey='<PublishableKey>' \
    AppOrigin='https://medida-diaria.amplify.app'
```

Si no hay SAM CLI instalado, el mismo template se despliega con CloudFormation del propio AWS CLI. Primero el bucket de artefactos, una sola vez:

```bash
aws s3api create-bucket --bucket medida-diaria-mcp-artifacts-<cuenta> --region us-east-2 \
  --create-bucket-configuration LocationConstraint=us-east-2

aws cloudformation package --template-file template.yaml \
  --s3-bucket medida-diaria-mcp-artifacts-<cuenta> --s3-prefix mcp-server \
  --output-template-file /tmp/packaged.yaml --region us-east-2

aws cloudformation deploy --template-file /tmp/packaged.yaml \
  --stack-name medida-diaria-mcp-production \
  --parameter-overrides BackendUrl='<BackendUrl>' 'PublishableKey=<PublishableKey>' \
    AppOrigin='https://medida-diaria.amplify.app' Zona='America/Argentina/Buenos_Aires' \
  --capabilities CAPABILITY_IAM --region us-east-2 --no-fail-on-empty-changeset
```

La clave publicable va escrita en el comando, no como `file://`: `cloudformation deploy` no expande `file://` en `--parameter-overrides` y la función termina con la ruta como valor. Pasó en el primer despliegue y se corrigió con un update.

Después de desplegar se prueba:

```bash
curl -s <FunctionUrl>salud
```

Y con una sesión real:

```bash
curl -s -X POST '<FunctionUrl>' \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -H "authorization: Bearer $(cat ~/.medida-diaria-sesion)" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

Orden de despliegue: primero la app (`aws amplifygen3 deploy`), después la función. Cada despliegue de la app aplica las migraciones, y así la función encuentra las tablas que lee. Vale también para la tabla `recordatorios`: si la función se despliega antes de la migración, `estado_recordatorio` y `cambiar_recordatorio` fallan con "no existe la tabla". 

### Estado del despliegue

Desplegado en la cuenta del proyecto:

| Dato | Valor |
| --- | --- |
| Región | `us-east-2` |
| Stack | `medida-diaria-mcp-production` |
| Función | `medida-diaria-mcp-production-ServidorMcp-2DuW5H1uxUVF` |
| Function URL | `https://ycawokn6tyvoq6xbm523euvwbi0masge.lambda-url.us-east-2.on.aws/` |
| Rol | solo `AWSLambdaBasicExecutionRole` (logs). Sin permisos sobre el backend. |
| Tabla OAuth | `TablaOauth` (DynamoDB, pago por uso, TTL en `exp`) |
| Clave de KMS | `ClaveOauth` (rotación anual) para cifrar la sesión que va con cada token |
| Artefactos | bucket `medida-diaria-mcp-artifacts-987303330174`, prefijo `mcp-server` |

El 13/12/2026 se desplegó el servidor con sesión; después se sumó el servidor OAuth al mismo stack. Verificado el 16/12/2026 contra la URL desplegada: `/.well-known/oauth-protected-resource` y `/.well-known/oauth-authorization-server` contestan `200`, un `POST` sin credencial contesta `401` con `resource_metadata` en el cuerpo y en el header, y `POST /token` con un código inventado contesta `invalid_grant` (o sea: la tabla de OAuth contesta).

Verificado contra la URL desplegada: `GET /salud` contesta `200`, un `POST` sin `Authorization` contesta `401`, `initialize` y `tools/list` funcionan, y `leer_mediciones` y `resumen` devuelven los datos reales de la cuenta de prueba usando la sesión en el header.

### Lo que hay que saber

- **La Function URL es pública.** No tiene autenticación de AWS: lo que protege los datos es la credencial del usuario en cada pedido y las reglas por fila. Sin credencial, la función contesta `401` y no consulta nada.
- **La sesión en el header dura.** Es la credencial durable; conviene tratarla como una contraseña. Una sesión mal copiada se ve como "el backend contestó como anónimo", y el servidor lo dice así en vez de mostrar un error de permisos de tabla.
- **Respuestas.** Un cliente MCP de 2025 pide JSON y SSE a la vez y recibe el resultado como un stream SSE; uno moderno recibe JSON. En los dos casos el cuerpo llega completo en la respuesta de Lambda, porque cada herramienta contesta en un solo mensaje. No hay streaming incremental.
- **Tiempo.** El stack pone 15 segundos de timeout, de sobra para estas consultas. La primera invocación después de un rato paga el arranque en frío (unos 400 ms).
- **La clave publicable no es un secreto.** Va en el template como parámetro porque cambia por entorno; es la misma que la app manda desde el navegador.

## OAuth para el conector remoto

Un conector remoto de Claude Desktop no manda una sesión: espera OAuth. El servidor ahora también emite sus propios tokens, para que cada cliente tenga el suyo, se pueda cortar solo y no vea la cuenta entera.

### El diseño, en seis líneas

1. El mismo servidor es servidor de autorización: publica `/.well-known/oauth-protected-resource` y `/.well-known/oauth-authorization-server`, y a un pedido sin credencial o con un token vencido le contesta `401` con la dirección de descubrimiento.
2. El cliente se registra solo en `/register`: cliente público, sin secreto, con PKCE obligatorio (solo S256).
3. `/authorize` muestra la pantalla de consentimiento propia: se entra con el mail y la contraseña de Medida Diaria (el mismo login de Amplify) y se elige el alcance.
4. El código se canjea en `/token` por un access token opaco (`mdat_…`, una hora) y un refresh token (`mdrt_…`, 30 días) que rota en cada uso.
5. Cada token lleva adentro, cifrada con KMS, la sesión del backend que se creó al autorizar: el servidor consulta con la sesión de esa persona y las reglas por fila siguen recortando. No hay clave de servicio en ningún lado.
6. `/revoke` borra el token y cierra esa sesión del backend, así el cliente desaparece de la lista de sesiones de la cuenta sin cambiar la contraseña ni tocar las otras sesiones.

### Las rutas

| Ruta | Qué hace |
| --- | --- |
| `GET /.well-known/oauth-protected-resource` | Qué recurso es y quién lo autoriza (el propio servidor). |
| `GET /.well-known/oauth-authorization-server` | Endpoints, `S256`, `authorization_code` y `refresh_token`. |
| `POST /register` | Registro dinámico de clientes. Los redirect tienen que ser `https` o `localhost`. |
| `GET /authorize` | Pantalla de consentimiento. |
| `POST /authorize` | Login y consentimiento: contesta `302` con `code` y `state`. |
| `POST /token` | Canje del código y renovación con `refresh_token`. |
| `POST /revoke` | Corta el acceso de un cliente. |

Sin `MEDIDA_DIARIA_OAUTH_TABLA` el OAuth queda apagado: esas rutas no existen y el servidor atiende solo con sesión, como hasta ahora.

### Dónde se guardan los clientes y los tokens

En DynamoDB, en la misma cuenta y el mismo stack: tabla `TablaOauth`, pago por uso, TTL en el atributo `exp` (DynamoDB borra solo lo vencido) y cifrado en reposo. Una sola tabla, con el tipo en el prefijo de la clave:

| Clave | Qué guarda | Dura |
| --- | --- | --- |
| `client#<id>` | cliente: nombre, redirects, alcance pedido | sin vencimiento |
| `req#<id>` | pedido de autorización en curso | 10 min |
| `code#<hash>` | código de autorización, un solo uso | 5 min |
| `at#<hash>` | access token: alcance, sesión cifrada, a qué refresh apunta | 1 hora |
| `rt#<hash>` | refresh token: a qué access apunta | 30 días |

Los tokens no se guardan enteros: se guarda su SHA-256. Quien lea la tabla no puede usar lo que encuentra. La sesión del backend que va con cada token está cifrada con una clave de KMS del stack (`ClaveOauth`, rotación anual) y un contexto de cifrado fijo, así que la tabla sola no alcanza para entrar a ninguna cuenta.

Access y refresh se apuntan entre sí, y al renovar se tira el access anterior. Por eso revocar cualquiera de los dos corta el permiso entero: no queda un token viejo ni una forma de pedir uno nuevo.

### Los alcances

Dos, y se pueden separar: `mediciones:read` y `mediciones:write`. El segundo cubre las dos herramientas que escriben: `guardar_medicion` y `cambiar_recordatorio`.

La pantalla arranca en **Solo lectura** y solo ofrece "Lectura y escritura" si el cliente la pidió. Con un token de solo lectura, las dos herramientas que escriben no existen para ese cliente: no aparecen en `tools/list` y llamarlas contesta "herramienta no encontrada". Escribir sigue necesitando `confirmado: true`, igual que con la sesión.

### Cuánto cuesta validar cada pedido

Un pedido con token hace una lectura a DynamoDB y un descifrado con KMS, y el resultado queda 30 segundos en la memoria de la instancia (`MEDIDA_DIARIA_OAUTH_CACHE_MS`). En una conversación seguida no vuelve a la tabla por cada mensaje. La contra es que un token recién revocado puede andar hasta 30 segundos más. Un pedido con sesión no cambia en nada: no toca DynamoDB.

### Desplegar

Los recursos nuevos los crea el mismo stack:

```bash
npm ci --omit=dev
sam deploy --template-file template.yaml --stack-name medida-diaria-mcp-production \
  --resolve-s3 --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset \
  --parameter-overrides BackendUrl='...' PublishableKey='...' AppOrigin='https://medida-diaria.amplify.app'
```

Agrega la tabla, la clave de KMS y los permisos de la función (`DynamoDBCrudPolicy` sobre la tabla y `kms:Encrypt`/`kms:Decrypt` sobre la clave). No toca la base de los usuarios ni la forma en que se autentican los pedidos que ya andan.

### Registrar un cliente a mano (para probar)

```bash
curl -sS -X POST '<FunctionUrl>/register' -H 'content-type: application/json' \
  -d '{"client_name":"Prueba","redirect_uris":["https://claude.ai/api/mcp/auth_callback"],"scope":"mediciones:read mediciones:write","token_endpoint_auth_method":"none"}'
```

Devuelve `client_id`. El `code_verifier` lo genera el cliente y manda el `code_challenge` (S256) en `/authorize`; el servidor no lo conoce hasta el canje.

### Revocar

```bash
curl -sS -X POST '<FunctionUrl>/revoke' -H 'content-type: application/x-www-form-urlencoded' \
  -d 'token=mdat_...'
```

Borra el access token, el refresh token y cierra la sesión del backend que había abierto ese cliente. El cliente deja de andar en el acto (salvo el cache de 30 segundos) y esa sesión desaparece de las sesiones activas de la cuenta. Funciona igual pasando el refresh token.

### Probado de punta a punta

Contra un stack de prueba (no producción), con la cuenta de prueba y un cliente registrado por `/register`: descubrimiento, registro, consentimiento, código, canje, `initialize`, `tools/list` con tres herramientas (sin `guardar_medicion`), `leer_mediciones` con datos reales, `guardar_medicion` rechazada por un token de solo lectura, renovación con refresh, y revocación. También: un redirect `http` que no es localhost se rechaza, un `client_id` desconocido contesta `400`, y un token inventado contesta `401` con la dirección de descubrimiento en el cuerpo y en el header.

## Conectarlo a Claude

### Claude Desktop, con el modo stdio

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
        "MEDIDA_DIARIA_SESION": "{\"__Host-amplifygen3.session_token\":{\"value\":\"...\",\"expires\":...}}"
      }
    }
  }
}
```

Reiniciá Claude Desktop. Las herramientas aparecen en el menú de herramientas de la conversación.

### Claude Code, con el modo stdio

```bash
claude mcp add medida-diaria \
  --env MEDIDA_DIARIA_BACKEND_URL='https://...' \
  --env MEDIDA_DIARIA_PUBLISHABLE_KEY='...' \
  --env MEDIDA_DIARIA_SESION='{"__Host-amplifygen3.session_token":{"value":"...","expires":...}}' \
  -- node /ruta/absoluta/a/medida-diaria/mcp-server/src/index.mjs
```

### Claude Code, contra la función desplegada

```bash
claude mcp add --transport http medida-diaria '<FunctionUrl>' \
  --header "Authorization: Bearer $(cat ~/.medida-diaria-sesion)"
```

Un conector remoto de Claude Desktop, en cambio, espera OAuth: se agrega como conector personalizado con la Function URL y sigue el camino del apartado anterior.

### Claude Desktop, con el conector remoto

1. Ajustes, Conectores, Agregar conector personalizado.
2. Nombre: Medida Diaria. Dirección: la Function URL.
3. Claude abre el navegador en la pantalla de consentimiento. Ahí se entra con el mail y la contraseña de Medida Diaria y se elige **Solo lectura** o **Lectura y escritura**.
4. Listo: el cliente guarda su token y lo renueva solo. Para cortarle el acceso, se revoca el token (ver "Revocar"); la cuenta y las otras sesiones quedan como estaban.

## Pruebas

```bash
npm test
```

103 pruebas con datos simulados, sin red y sin tocar la cuenta de nadie:

- `test/fechas.test.mjs`: una fecha sin hora se interpreta en la zona del usuario (Buenos Aires), no en UTC; un ISO completo no se corre; el fin de un rango por fecha incluye el día entero.
- `test/sesion.test.mjs`: qué formas de sesión se aceptan (JSON, cookie pelada, `nombre=valor`, token), cuáles se rechazan, y que el cliente quede armado en modo token con la sesión sembrada en el almacén que el propio cliente va a leer.
- `test/mediciones.test.mjs`: filtros, orden y límite de la lectura; la vista previa no escribe; la confirmación inserta exactamente la fila que arma la app (unidad, `valor2` y pulso según el tipo); rechazos (tipo inexistente, presión sin diastólica, pulso en un tipo que no lo registra, valores en cero); advertencia cuando la sistólica queda más baja que la diastólica; promedios del resumen; estado del recordatorio; sesión vencida; consulta que llega como anónima.
- `test/recordatorio.test.mjs`: qué horas se aceptan y cuáles no; el estado por defecto sin fila guardada; que sin confirmación no se escribe nada; que con confirmación se crea la fila o se actualiza la del dueño que devolvió la base; y que una hora inválida no se guarda ni con confirmación.
- `test/servidor.test.mjs`: un cliente MCP real se conecta al servidor por un transporte en memoria, lista las herramientas y las llama, y comprueba que `guardar_medicion` y `cambiar_recordatorio` no escriben sin confirmación.
- `test/stdio.test.mjs`: lanza `src/index.mjs` como proceso hijo, igual que Claude Desktop, y pide la lista de herramientas; sin variables de entorno avisa qué falta, y con una sesión que no sirve avisa al arrancar.
- `test/lambda.test.mjs`: eventos de Function URL armados a mano. Sin `Authorization` contesta `401` y ni siquiera crea el cliente; distingue sesión de token en el header; `initialize`, `tools/list` y `tools/call` andan con credencial; `guardar_medicion` no escribe sin confirmación; `GET /salud` contesta sin credencial; `GET /` contesta `405`; `OPTIONS` contesta `204`; si falta configuración, `500` con el detalle.
- `test/oauth.test.mjs`: descubrimiento, registro dinámico, consentimiento (contraseña mala, PKCE que no corresponde), canje, código que no se repite, alcance que elige el usuario, renovación, revocación (corta el access y el refresh, y cierra la sesión del backend), vencimientos, y que en la tabla quede el hash y no el token.
- `test/alcance.test.mjs`: qué herramientas ve cada credencial. Un token de solo lectura ve tres y no puede llamar a `guardar_medicion` ni a `cambiar_recordatorio`; uno de lectura y escritura ve cinco; la sesión de la cuenta sigue viendo las cinco; sin OAuth configurado el servidor anda igual y `/authorize` no existe.

## Prueba de solo lectura contra el backend real

```bash
MEDIDA_DIARIA_BACKEND_URL='https://...' \
MEDIDA_DIARIA_PUBLISHABLE_KEY='...' \
MEDIDA_DIARIA_SESION='...' \
  npm run prueba-real
```

Sin credencial, comprueba lo que tiene que pasar: que sin sesión no se ve nada. Corrida contra el backend desplegado, las tres tablas contestan `42501: permission denied`.

Con credencial hace las consultas de lectura de las herramientas y muestra qué devuelve. No escribe nada: no llama a `guardar_medicion`.

## Lo que falta

- **Editar y borrar.** Las herramientas de escritura de hoy son `guardar_medicion` y `cambiar_recordatorio`. Editar y borrar una medición necesitan el id, y las dos tendrían que pedir confirmación igual que guardar.
- **El recordatorio en la app.** La hora se cambia desde la IA; la app todavía no tiene una pantalla para elegirla. Tampoco tiene dónde ver que el aviso está apagado.
- **La programación cada cuarto de hora.** El código de `push-server/` ya la aprovecha, pero el cambio de la programación de EventBridge se hace en la consola de AWS.
