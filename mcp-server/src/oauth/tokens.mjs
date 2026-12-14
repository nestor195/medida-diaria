/* Emisión, validación y revocación de tokens.

   Los tokens son opacos (no son JWT) por una razón concreta: la revocación
   tiene que ser inmediata. Un JWT seguiría siendo válido hasta su vencimiento
   aunque el usuario lo cortara, y justamente lo que buscamos es que "revocar"
   corte en el acto. */

import crypto from 'node:crypto';

import {
  ACCESO_PREFIJO,
  REFRESCO_PREFIJO,
  VIDA_ACCESO,
  VIDA_REFRESCO,
  VIDA_CODIGO,
  TIPO_ACCESO,
  TIPO_REFRESCO,
  ALCANCE_LECTURA,
} from './constantes.mjs';

export function azar(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function huella(valor) {
  return crypto.createHash('sha256').update(String(valor)).digest('hex');
}

export function segundosAhora(ahora) {
  return Math.floor(ahora() / 1000);
}

export function vencido(item, ahora) {
  if (!item) return true;
  const exp = Number(item.exp);
  return Number.isFinite(exp) ? exp <= segundosAhora(ahora) : false;
}

/* PKCE S256. Solo se acepta S256: `plain` no protege nada. */
export function verificarPkce(verificador, desafio) {
  if (typeof verificador !== 'string' || typeof desafio !== 'string') return false;
  if (verificador.length < 43 || verificador.length > 128) return false;
  if (!/^[A-Za-z0-9\-._~]+$/.test(verificador)) return false;
  const calculado = crypto.createHash('sha256').update(verificador).digest('base64url');
  const a = Buffer.from(calculado);
  const b = Buffer.from(desafio);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* Alcances pedidos por el cliente, normalizados y limitados a los soportados.
   Si no pide ninguno, se da el mínimo: lectura. */
export function normalizarAlcances(pedido, soportados) {
  const lista = String(pedido || '')
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const validos = lista.filter((a) => soportados.includes(a));
  if (!validos.length) return [ALCANCE_LECTURA];
  return [...new Set(validos)];
}

export function textoAlcances(alcances) {
  return alcances.join(' ');
}

export function crearEmisor({ almacen, sobre, ahora = () => Date.now() }) {
  async function emitir({ clienteId, alcance, sesionCifrada, usuario, conRefresco = true, grantId }) {
    const t = segundosAhora(ahora);
    const acceso = ACCESO_PREFIJO + azar(32);
    const itemAcceso = {
      pk: 'at#' + huella(acceso),
      tipo: TIPO_ACCESO,
      client_id: clienteId,
      alcance: textoAlcances(alcance),
      sesion: sesionCifrada,
      usuario,
      creado: t,
      exp: t + VIDA_ACCESO,
      grant_id: grantId || azar(12),
    };

    let refresco = null;
    let itemRefresco = null;
    if (conRefresco) {
      refresco = REFRESCO_PREFIJO + azar(32);
      itemRefresco = {
        pk: 'rt#' + huella(refresco),
        tipo: TIPO_REFRESCO,
        client_id: clienteId,
        alcance: textoAlcances(alcance),
        sesion: sesionCifrada,
        usuario,
        creado: t,
        exp: t + VIDA_REFRESCO,
        grant_id: itemAcceso.grant_id,
      };
      /* Cada uno apunta al otro. Con eso, revocar cualquiera de los dos borra
         la pareja sin tener que buscar por grant_id: la tabla se consulta por
         clave y nada más. */
      itemAcceso.rt_pk = itemRefresco.pk;
      itemRefresco.at_pk = itemAcceso.pk;
    }

    await almacen.guardar(itemAcceso);
    if (itemRefresco) await almacen.guardar(itemRefresco);

    return { acceso, refresco, itemAcceso, itemRefresco };
  }

  async function emitirCodigo({ clienteId, redirectUri, desafio, alcance, sesionCifrada, usuario }) {
    const codigo = azar(32);
    const t = segundosAhora(ahora);
    await almacen.guardar({
      pk: 'code#' + huella(codigo),
      tipo: 'codigo',
      client_id: clienteId,
      redirect_uri: redirectUri,
      desafio,
      alcance: textoAlcances(alcance),
      sesion: sesionCifrada,
      usuario,
      creado: t,
      exp: t + VIDA_CODIGO,
    });
    return codigo;
  }

  /* Canje del código: se borra primero, así dos canjes simultáneos no pueden
     usar el mismo código. */
  async function canjearCodigo({ codigo, clienteId, redirectUri, verificador }) {
    const pk = 'code#' + huella(codigo);
    const item = await almacen.traer(pk);
    if (!item || vencido(item, ahora)) return { error: 'invalid_grant' };
    if (item.client_id !== clienteId) return { error: 'invalid_grant' };
    if (item.redirect_uri !== redirectUri) return { error: 'invalid_grant' };
    if (!verificarPkce(verificador, item.desafio)) return { error: 'invalid_pkce' };
    const borrado = await almacen.borrar(pk, { soloSiExiste: true });
    if (!borrado) return { error: 'invalid_grant' };
    return { item };
  }

  /* Devuelve los datos del token si sirve; null si no existe, venció o se
     revocó. Una sola lectura por clave. */
  async function validarAcceso(valor) {
    if (typeof valor !== 'string' || !valor.startsWith(ACCESO_PREFIJO)) return null;
    const item = await almacen.traer('at#' + huella(valor));
    if (!item || vencido(item, ahora)) return null;
    return {
      clienteId: item.client_id,
      alcance: String(item.alcance || '').split(' ').filter(Boolean),
      sesionCifrada: item.sesion,
      usuario: item.usuario,
      grantId: item.grant_id,
    };
  }

  async function canjearRefresco({ refresco, clienteId }) {
    const pk = 'rt#' + huella(refresco);
    const item = await almacen.traer(pk);
    if (!item || vencido(item, ahora)) return { error: 'invalid_grant' };
    if (item.client_id !== clienteId) return { error: 'invalid_grant' };
    const borrado = await almacen.borrar(pk, { soloSiExiste: true });
    if (!borrado) return { error: 'invalid_grant' };
    /* Al renovar, el access token anterior se tira: si no, quedaría vivo hasta
       una hora más y revocar el nuevo no lo alcanzaría. */
    if (item.at_pk) await almacen.borrar(item.at_pk);
    return { item };
  }

  async function revocar(valor) {
    if (typeof valor !== 'string' || !valor) return { revocado: false };
    const prefijo = valor.startsWith(REFRESCO_PREFIJO) ? 'rt#' : valor.startsWith(ACCESO_PREFIJO) ? 'at#' : null;
    if (!prefijo) return { revocado: false };
    const pk = prefijo + huella(valor);
    const item = await almacen.traer(pk);
    if (!item) return { revocado: false };
    await almacen.borrar(pk);
    /* Revocar cualquiera de los dos corta el permiso entero: si se revoca el
       access token, el refresh token se va con él (si no, el cliente pedía uno
       nuevo y seguía adentro); si se revoca el refresh, el access que estaba
       andando también. */
    const pareja = item.rt_pk || item.at_pk;
    if (pareja) await almacen.borrar(pareja);
    return { revocado: true, item };
  }

  return { emitir, emitirCodigo, canjearCodigo, validarAcceso, canjearRefresco, revocar };
}
