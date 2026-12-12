# push-server

Función AWS Lambda que manda las notificaciones push de Medida Diaria. La app es
estática (Vite), así que firmar un Web Push necesita un servidor: esta función
recibe el pedido de prueba de la app, busca la suscripción en la base y envía el
aviso con las claves VAPID.

## Qué hace

- `POST` con `{ "endpoint": "https://..." }` en el cuerpo.
- Busca esa suscripción en `public.push_subscriptions` (con permisos de
  `service_role`, firmando con el rol de la función).
- Manda el aviso con `web-push`. Devuelve `{ sent: true, status: 201 }` cuando el
  servicio de push lo acepta.
- Si la suscripción venció (404/410), borra la fila. Si se pide otra prueba
  dentro del mismo minuto, responde 429.

## Variables de entorno

| Variable | Para qué |
| --- | --- |
| `AMPLIFY_BACKEND_URL` | URL del backend de Amplify (la imprime `aws amplifygen3 backend info`) |
| `VAPID_PUBLIC_KEY` | Clave pública VAPID (la misma que usa la app) |
| `VAPID_PRIVATE_KEY` | Clave privada VAPID. Secreto: solo acá y en el vault |
| `VAPID_SUBJECT` | Contacto para el servicio de push (`mailto:...`) |
| `APP_ORIGIN` | Origen permitido en CORS (por defecto `*`) |

## Desplegar

La función necesita el permiso `amplifygen3:Connect` sobre el branch del backend
y un Function URL público (`AuthType: NONE`) con CORS configurado ahí mismo
(`AllowOrigins: *`, `AllowMethods: POST`, `AllowHeaders: content-type`). El CORS
lo resuelve la Function URL: la función no repite los headers de CORS en sus
respuestas porque el navegador recibiría `Access-Control-Allow-Origin`
duplicado y descartaría la respuesta. El paquete se arma con
`npm install --omit=dev` en esta carpeta y se sube con
`aws lambda update-function-code`.

Después de desplegarla, la URL del Function URL se guarda en la app como
`VITE_PUSH_API_URL` (`aws amplifygen3 var set VITE_PUSH_API_URL <url> --env production`)
y la app la lee en el próximo deploy.
