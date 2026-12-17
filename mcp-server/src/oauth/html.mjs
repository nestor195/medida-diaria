/* Pantallas del servidor de autorización: el formulario de consentimiento y
   las páginas de error. Sin dependencias y sin recursos externos: se abre
   rápido y no filtra nada a terceros. */

const ESTILOS = `
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: #f4f6f8; color: #17222b; padding: 20px; }
  .tarjeta { width: 100%; max-width: 420px; background: #fff; border-radius: 14px; padding: 26px 24px 22px;
    box-shadow: 0 10px 30px rgba(16, 34, 48, .10); }
  h1 { font-size: 20px; margin: 0 0 6px; line-height: 1.25; }
  .sub { color: #55636f; font-size: 14px; margin: 0 0 18px; line-height: 1.45; }
  .cliente { font-weight: 600; color: #17222b; }
  .dominio { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; color: #55636f; }
  label { display: block; font-size: 13.5px; font-weight: 600; margin: 14px 0 5px; }
  input[type=email], input[type=password] { width: 100%; padding: 11px 12px; font-size: 16px; border: 1px solid #c9d3db;
    border-radius: 9px; background: #fff; color: inherit; }
  input[type=email]:focus, input[type=password]:focus { outline: 2px solid #2f6f9f; outline-offset: 1px; border-color: #2f6f9f; }
  fieldset { border: 1px solid #dde4ea; border-radius: 10px; padding: 10px 12px 12px; margin: 18px 0 6px; }
  legend { font-size: 13px; font-weight: 600; padding: 0 6px; color: #3a4a57; }
  .opcion { display: flex; gap: 9px; align-items: flex-start; margin: 7px 0; font-size: 14px; line-height: 1.35; font-weight: 400; }
  .opcion input { margin-top: 3px; }
  .nota { font-size: 12.5px; color: #55636f; margin: 14px 0 0; line-height: 1.45; }
  button { width: 100%; margin-top: 20px; padding: 13px 16px; font-size: 15.5px; font-weight: 600; color: #fff;
    background: #1f6f4a; border: 0; border-radius: 10px; cursor: pointer; }
  button:hover { background: #1a5c3d; }
  .error { background: #fdecea; color: #8a1c14; border: 1px solid #f5c6c1; border-radius: 9px; padding: 10px 12px;
    font-size: 13.5px; margin: 0 0 4px; line-height: 1.4; }
  .pie { margin-top: 16px; font-size: 12px; color: #6b7883; text-align: center; line-height: 1.45; }
`;

function escapar(texto) {
  return String(texto == null ? '' : texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function documento(titulo, cuerpo) {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapar(titulo)}</title>
<style>${ESTILOS}</style>
</head>
<body>
<div class="tarjeta">
${cuerpo}
</div>
</body>
</html>`;
}

export function paginaAutorizar({ cliente, dominio, requestId, pideEscritura, error, email }) {
  const aviso = error ? `<p class="error">${escapar(error)}</p>` : '';
  return documento(
    'Autorizar acceso · Medida Diaria',
    `<h1>Autorizar a <span class="cliente">${escapar(cliente)}</span></h1>
<p class="sub">Va a poder usar tus mediciones de Medida Diaria mientras no le quites el acceso. Después vuelve a <span class="dominio">${escapar(dominio)}</span>.</p>
${aviso}
<form method="post" action="authorize" autocomplete="on">
  <input type="hidden" name="request_id" value="${escapar(requestId)}">
  <label for="email">Email de Medida Diaria</label>
  <input id="email" name="email" type="email" required autocomplete="username" value="${escapar(email || '')}" placeholder="tu@email.com">
  <label for="password">Contraseña</label>
  <input id="password" name="password" type="password" required autocomplete="current-password">
  <fieldset>
    <legend>Qué le autorizás</legend>
    <label class="opcion"><input type="radio" name="alcance" value="lectura" checked>
      <span><strong>Solo lectura.</strong> Ver tus mediciones y tus resúmenes.</span></label>
    ${pideEscritura
      ? '<label class="opcion"><input type="radio" name="alcance" value="lectura_escritura"><span><strong>Lectura y escritura.</strong> Además, cargar mediciones (siempre con tu confirmación en la conversación).</span></label>'
      : ''}
  </fieldset>
  <button type="submit">Autorizar</button>
</form>
<p class="pie">Entrás con tu cuenta de Medida Diaria. La contraseña no se guarda: se usa una vez para crear una sesión propia de este cliente, que podés cerrar cuando quieras.</p>`
  );
}

export function paginaError({ titulo, mensaje }) {
  return documento(
    titulo + ' · Medida Diaria',
    `<h1>${escapar(titulo)}</h1>
<p class="sub">${escapar(mensaje)}</p>
<p class="pie">Podés cerrar esta ventana y volver a intentar desde la aplicación que te mandó acá.</p>`
  );
}

export function paginaHecho({ cliente }) {
  return documento(
    'Listo · Medida Diaria',
    `<h1>Listo</h1>
<p class="sub"><span class="cliente">${escapar(cliente)}</span> ya tiene acceso a tus mediciones. Podés cerrar esta ventana.</p>
<p class="pie">Si querés cortarlo, se revoca desde la aplicación o desde Medida Diaria en Ajustes.</p>`
  );
}
