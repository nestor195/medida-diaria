# push-server

Función AWS Lambda que manda las notificaciones push de Medida Diaria. La app es
estática (Vite), así que firmar un Web Push necesita un servidor: esta función
busca las suscripciones en la base y envía el aviso con las claves VAPID.

## Los dos modos

1. **Prueba manual** (`POST` desde la app): recibe
   `{ "endpoint": "https://...", "token": "<sesión del usuario>" }`, busca esa
   suscripción **con el token del usuario** y le manda el aviso de prueba.
   Responde `{ sent: true, status: 201 }` cuando el servicio de push lo acepta,
   429 si se pide otra prueba dentro del mismo minuto (el cuerpo trae `espera`,
   los segundos que faltan), 410 si la suscripción
   venció, 401 si falta la sesión o el token no vale, y 404 si esa suscripción no
   es de ese usuario. La búsqueda la hace la base con los permisos del usuario
   (RLS): la función nunca compara dueños a mano ni le cree al navegador. El
   límite de una prueba por minuto se reserva con un `update` condicional sobre
   `last_test_at`, así que es atómico: dos pedidos a la vez no pueden mandar los
   dos, y el estado vive en la fila, no en la memoria del proceso.
2. **Recordatorio diario** (invocación programada): cuando el evento **no** es un
   request HTTP (lo dispara EventBridge Scheduler), manda el recordatorio a
   **todas** las suscripciones guardadas y devuelve un resumen:

   ```json
   { "modo": "recordatorio", "ok": true, "total": 3, "aceptadas": 3, "fallidas": 0, "borradas": 0 }
   ```

   Las suscripciones que el servicio de push da por vencidas (404/410) se borran
   de la tabla, así no se reintentan todos los días.

   El aviso va con urgencia **alta** y una hora de vida útil. Con urgencia normal
   Android retiene el aviso mientras el teléfono está dormido y lo muestra horas
   después: un recordatorio de las 21:00 tiene que sonar a las 21:00.

El modo programado no se puede alcanzar por HTTP: la Function URL es pública y
solo atiende la prueba de un endpoint puntual.

## Programación diaria

EventBridge Scheduler invoca la función con este payload:

```json
{ "task": "recordatorio" }
```

| Dato | Valor |
| --- | --- |
| Nombre | `medida-diaria-recordatorio-diario` |
| Tipo | Programación periódica |
| Expresión | `cron(0 21 * * ? *)` (todos los días a las 21:00) |
| Zona horaria | `America/Argentina/Cordoba` |
| Destino | Lambda `medida-diaria-push` |
| Payload | `{"task":"recordatorio"}` |

La función decide el modo por la forma del evento, así que el contenido del
payload no cambia el comportamiento: sirve para identificarlo en los logs.

## Variables de entorno

| Variable | Para qué |
| --- | --- |
| `AMPLIFY_BACKEND_URL` | URL del backend de Amplify (la imprime `aws amplifygen3 backend info`) |
| `AMPLIFY_BACKEND_PUBLISHABLE_KEY` | Clave publicable de la rama, la misma que usa la app en el navegador. Es pública (no es un secreto): la función la necesita para identificarse contra el backend cuando consulta con el token del usuario |
| `VAPID_PUBLIC_KEY` | Clave pública VAPID (la misma que usa la app) |
| `VAPID_PRIVATE_KEY` | Clave privada VAPID. Secreto: solo acá y en el vault |
| `VAPID_SUBJECT` | Contacto para el servicio de push (`mailto:...`) |
| `APP_ORIGIN` | Origen permitido en CORS (por defecto `*`) |

## Desplegar

La función necesita el permiso `amplifygen3:Connect` sobre el branch del backend
y un Function URL público (`AuthType: NONE`). El paquete se arma con
`npm install --omit=dev` en esta carpeta y se sube con
`aws lambda update-function-code`.

El CORS lo pone la Function URL, no la función: si la función agregara
`Access-Control-Allow-Origin`, el navegador recibiría el header duplicado y
descartaría la respuesta entera.

Después de desplegarla, la URL del Function URL se guarda en la app como
`VITE_PUSH_API_URL` (`aws amplifygen3 var set VITE_PUSH_API_URL <url> --env production`)
y la app la lee en el próximo deploy.

El token del usuario va en el cuerpo del `POST`, no en un header `Authorization`,
porque el CORS de la Function URL solo permite el header `content-type`. Si algún
día se agrega `authorization` a los headers permitidos, se puede mover al header
sin tocar la lógica de la función.
