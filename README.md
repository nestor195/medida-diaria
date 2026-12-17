# Medida Diaria

[![AWS Amplify](https://img.shields.io/badge/Deploy-AWS%20Amplify-orange?logo=aws&logoColor=white)](https://aws.amazon.com/amplify/) [![Built with AWS](https://img.shields.io/badge/Built%20with-AWS-232F3E?logo=amazonaws&logoColor=white)](https://aws.amazon.com/)

**Demo de portfolio hecha con AWS Amplify:** app web para registrar y consultar mediciones de presión arterial, glucosa y peso. Cada cuenta tiene su propio espacio de datos y puede revisar un historial en lista o gráfico.

> **Aviso:** Es una app de prueba. Los datos pueden borrarse sin aviso: no la uses como historial clínico.

## Demo

[medida-diaria.amplify.app](https://medida-diaria.amplify.app)

## Qué incluye

- Registro e inicio de sesión con email y contraseña, con verificación de email.
- Recuperación de contraseña por email.
- Mediciones de presión arterial (sistólica, diastólica y pulso opcional), glucosa (mg/dL) y peso.
- Fecha, hora y observación por medición.
- Historial filtrable por tipo y período, con vistas de lista y gráfico.
- Edición y eliminación de mediciones.
- Modo claro y oscuro.
- PWA instalable. La interfaz puede abrir sin conexión luego de la primera carga; consultar o guardar mediciones requiere conexión.
- Notificaciones push: se activan por navegador en la pestaña Ajustes, con un botón para enviarse una notificación de prueba.
- Recordatorio diario, con una hora por usuario y la opción de apagarlo.
- Copiar la sesión desde Ajustes, para conectar una IA de confianza al servidor MCP de Medida Diaria.
- Servidor MCP con OAuth: un conector remoto entra con la cuenta, elige solo lectura o lectura y escritura, y se puede revocar.

## Hecho con AWS

[**AWS Amplify Gen 3**](https://aws.amazon.com/amplify/) reúne los servicios de la demo: hosting del frontend, autenticación de usuarios por email y contraseña (incluye verificación y recuperación) y backend conectado a una base PostgreSQL. Las notificaciones push las envía una función AWS Lambda (`push-server/`), porque firmar un Web Push necesita un servidor.

## Tecnologías

- Frontend: JavaScript y Vite.
- Backend y hosting: AWS Amplify Gen 3.
- Base de datos: PostgreSQL.
- PWA: Web App Manifest y service worker.

## Ejecutar localmente

Requiere Node.js y npm.

```bash
git clone https://github.com/nestor195/medida-diaria.git
cd medida-diaria
npm install
```

Vite usa `AMPLIFY_BACKEND_URL` y `AMPLIFY_BACKEND_PUBLISHABLE_KEY` durante el build. Para las notificaciones usa además `VITE_VAPID_PUBLIC_KEY` (clave pública VAPID) y `VITE_PUSH_API_URL` (URL de la función que envía). Para ejecutar contra un backend, configurá las variables con valores de tu propio entorno de Amplify. No guardes claves privadas ni credenciales en el repositorio.

```bash
export AMPLIFY_BACKEND_URL='...'
export AMPLIFY_BACKEND_PUBLISHABLE_KEY='...'
export VITE_VAPID_PUBLIC_KEY='...'
export VITE_PUSH_API_URL='...'
npm run dev
```

Para compilar y previsualizar la versión de producción:

```bash
npm run build
npm run preview
```

## Servidor MCP

La carpeta [`mcp-server/`](mcp-server/) tiene un servidor MCP para que una IA de confianza (Claude Desktop, Claude Code, la que uses) consulte y cargue mediciones y cambie el recordatorio. Se conecta de dos formas, y conviven:

- **Conector remoto con OAuth.** El cliente se registra solo, la persona entra con su cuenta y elige solo lectura o lectura y escritura. Cada cliente tiene su token, se renueva solo y se puede revocar.
- **Sesión copiada de la app.** Ajustes → Conectar una IA → Copiar mi sesión, y esa sesión va en el `Authorization` de cada pedido. Dura siete días. Sirve para el modo local (stdio) y para probar con `curl`.

Las dos formas usan las reglas por fila de PostgreSQL: el servidor no tiene ninguna clave de servicio y ve exactamente lo que ve esa cuenta. Instrucciones en [`mcp-server/README.md`](mcp-server/README.md).

## Alcance y advertencias

Medida Diaria es una demo de portfolio, no un servicio clínico. Los datos pueden borrarse sin aviso y no se garantiza su conservación ni su integridad: sirve para probar la app, no para guardar el único registro de tus mediciones. Si le das acceso a una IA, trabaja con tu propia sesión o con un token OAuth que le autorices y ve lo mismo que ves vos; no hay ninguna clave de servicio que le abra la base. Los valores y colores de referencia son orientativos y no reemplazan la opinión de tu médico.
