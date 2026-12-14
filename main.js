import { createClient } from '@aws-amplifygen3/backend-client-js';
import './styles.css';
import { leerSesion, vencimientoDeSesion, formatearVencimiento, copiarTexto } from './sesion-para-ia.js';

/* ============================================================
   Medida Diaria — registro de mediciones de salud
   Presión arterial, glucosa y peso, por usuario (RLS en Postgres).
   ============================================================ */

const APP_VERSION = '1.3.0';

const backendUrl = process.env.AMPLIFY_BACKEND_URL || '';
const publishableKey = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY || '';
const backend = createClient(backendUrl, publishableKey, { auth: { locale: 'es' } });

const $ = (id) => document.getElementById(id);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const state = {
  user: null,
  tipos: [],
  authMode: 'entrar',
  hist: { tipoId: null, rango: 'semana', offset: 0, vista: 'lista', rows: [] },
  editando: null,
  quick: { key: null },
  toastTimer: null,
};

const CLAVE_TIPO = 'medida-diaria-filtro-tipo';
const CLAVE_RANGO = 'medida-diaria-filtro-rango';
const CLAVE_VISTA = 'medida-diaria-vista';
const CLAVE_TEMA = 'medida-diaria-tema';

/* ---------------- utilidades ---------------- */

function esc(text) {
  return String(text == null ? '' : text).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function pad(n) { return String(n).padStart(2, '0'); }

function toLocalInput(date) {
  const d = new Date(date);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function fmtCorto(fecha, conAnio) {
  const d = new Date(fecha);
  return `${d.getDate()} ${MESES[d.getMonth()]}${conAnio ? ' ' + String(d.getFullYear()).slice(2) : ''}`;
}

function fmtLargo(iso) {
  const d = new Date(iso);
  return d.toLocaleString('es-AR', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function fmtDia(iso) {
  return fmtCorto(iso, true);
}

function fmtHora(iso) {
  return new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

function fmtEje(iso, conAnio) {
  return fmtCorto(iso, conAnio);
}

function num(v) {
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) && String(v).trim() !== '' ? n : null;
}

function say(node, text, kind) {
  if (!node) return;
  node.textContent = text || '';
  node.className = 'msg' + (kind ? ' ' + kind : '');
}

function showToast(text, actionLabel, action) {
  const box = $('toast');
  $('toast-text').textContent = text;
  const btn = $('toast-action');
  if (actionLabel && action) {
    btn.textContent = actionLabel;
    btn.classList.remove('hidden');
    btn.onclick = () => { hideToast(); action(); };
  } else {
    btn.classList.add('hidden');
    btn.onclick = null;
  }
  box.classList.remove('hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(hideToast, actionLabel ? 8000 : 3500);
}

function hideToast() {
  $('toast').classList.add('hidden');
  clearTimeout(state.toastTimer);
}

/* ---------------- tipos de medición ---------------- */

function tipoPorId(id) {
  return state.tipos.find((t) => t.id === id) || null;
}

function nombreTipo(tipo) {
  if (!tipo) return '';
  return tipo.id === 'presion' ? 'Presión arterial' : tipo.nombre;
}

/* Rangos de referencia (criterios generales para adultos). */
function estadoDe(tipoId, v, v2) {
  const valor = Number(v);
  const valor2 = v2 == null ? null : Number(v2);
  if (!Number.isFinite(valor)) return { nivel: 'none', texto: '' };
  if (tipoId === 'presion') {
    const alto = valor >= 140 || (valor2 != null && valor2 >= 90);
    const bajo = valor < 90 || (valor2 != null && valor2 < 60);
    if (alto) return { nivel: 'alert', texto: 'Alta' };
    if (bajo) return { nivel: 'alert', texto: 'Baja' };
    if (valor >= 120 || (valor2 != null && valor2 >= 80)) return { nivel: 'warn', texto: 'Elevada' };
    return { nivel: 'ok', texto: 'Normal' };
  }
  if (tipoId === 'glucosa') {
    if (valor >= 126) return { nivel: 'alert', texto: 'Alta' };
    if (valor < 70) return { nivel: 'alert', texto: 'Baja' };
    if (valor >= 100) return { nivel: 'warn', texto: 'Elevada' };
    return { nivel: 'ok', texto: 'Normal' };
  }
  return { nivel: 'none', texto: '' };
}

function textoValor(m, tipo) {
  const unidad = m.unidad || (tipo && tipo.unidad) || '';
  if (tipo && tipo.requiere_dos_valores) {
    const extra = m.pulso ? ` · pulso ${m.pulso}` : '';
    return { principal: `${m.valor}/${m.valor2}`, unidad, extra };
  }
  return { principal: String(m.valor), unidad, extra: m.pulso ? ` · pulso ${m.pulso}` : '' };
}

/* ---------------- sesión ---------------- */

function mostrarAuth() {
  $('app').classList.add('hidden');
  $('auth-screen').classList.remove('hidden');
  $('reset-screen').classList.add('hidden');
  $('reset-password-screen').classList.add('hidden');
  $('splash').classList.add('hidden');
  state.user = null;
}

async function mostrarApp(email) {
  state.user = email || '';
  $('auth-screen').classList.add('hidden');
  $('app').classList.remove('hidden');
  $('splash').classList.add('hidden');
  $('user-email').textContent = email || '';
  $('menu-email').textContent = email || '';
  await cargarTipos();
  prepararFormulario();
  await cargarHistorial();
  await actualizarPush();
}

async function cargarTipos() {
  const { data, error } = await backend
    .from('tipos_medicion')
    .select('id, nombre, descripcion, unidad, requiere_dos_valores, permite_pulso, orden')
    .eq('activo', true)
    .order('orden', { ascending: true });
  if (error) {
    state.tipos = [];
    showToast('No se pudieron leer los tipos de medición');
    return;
  }
  state.tipos = data || [];
  llenarSelectTipos($('tipo-select'), state.hist.tipoId);
  llenarSelectTipos($('filtro-tipo'), state.hist.tipoId);
}

function llenarSelectTipos(select, preferido) {
  if (!select) return;
  const anterior = preferido || select.value;
  select.innerHTML = '';
  for (const t of state.tipos) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = nombreTipo(t);
    select.appendChild(opt);
  }
  if (anterior && state.tipos.some((t) => t.id === anterior)) select.value = anterior;
}

/* ---------------- formulario nueva medición ---------------- */

function prepararFormulario() {
  const tipoId = leerClave(CLAVE_TIPO) || (state.tipos[0] && state.tipos[0].id);
  if (tipoId) $('tipo-select').value = tipoId;
  renderValores($('valores'), tipoPorId($('tipo-select').value), {}, 'f');
  $('fecha').value = toLocalInput(new Date());
}

function renderValores(host, tipo, valores, prefijo) {
  if (!host) return;
  host.innerHTML = '';
  if (!tipo) return;
  const v = valores || {};
  const pre = prefijo || 'f';
  if (tipo.requiere_dos_valores) {
    host.className = 'values three';
    host.appendChild(campoNumero(pre + '-v1', 'Sistólica', tipo.unidad, v.valor, '120'));
    host.appendChild(campoNumero(pre + '-v2', 'Diastólica', tipo.unidad, v.valor2, '80'));
    host.appendChild(campoNumero(pre + '-pulso', 'Pulso (opcional)', 'lpm', v.pulso, '70'));
  } else {
    host.className = 'values';
    host.appendChild(campoNumero(pre + '-v1', `Valor (${tipo.unidad})`, '', v.valor, tipo.id === 'glucosa' ? '95' : '75'));
  }
}

function campoNumero(id, label, unidad, valor, placeholder) {
  const wrap = document.createElement('div');
  wrap.className = 'field';
  const lab = document.createElement('label');
  lab.setAttribute('for', id);
  lab.textContent = unidad ? `${label} — ${unidad}` : label;
  const input = document.createElement('input');
  input.id = id;
  input.type = 'number';
  input.inputMode = 'decimal';
  input.step = 'any';
  input.min = '0';
  input.placeholder = placeholder || '';
  if (valor != null && valor !== '') input.value = valor;
  wrap.append(lab, input);
  return wrap;
}

async function guardarMedicion(event) {
  event.preventDefault();
  const tipo = tipoPorId($('tipo-select').value);
  const msg = $('form-msg');
  if (!tipo) return say(msg, 'Elegí un tipo de medición.', 'err');

  const valor = num($('f-v1') ? $('f-v1').value : '');
  const valor2 = tipo.requiere_dos_valores ? num($('f-v2') ? $('f-v2').value : '') : null;
  const pulso = $('f-pulso') ? num($('f-pulso').value) : null;
  const fecha = $('fecha').value;

  if (valor == null) return say(msg, 'Falta el valor de la medición.', 'err');
  if (tipo.requiere_dos_valores && valor2 == null) return say(msg, 'Faltan la sistólica o la diastólica.', 'err');
  if (!fecha) return say(msg, 'Falta la fecha y la hora.', 'err');

  const row = {
    tipo_id: tipo.id,
    valor,
    valor2: tipo.requiere_dos_valores ? valor2 : null,
    pulso: pulso != null ? Math.round(pulso) : null,
    unidad: tipo.unidad,
    fecha_hora: new Date(fecha).toISOString(),
    observacion: $('obs').value.trim() || null,
  };

  say(msg, 'Guardando...');
  const { error } = await backend.from('mediciones').insert(row);
  if (error) return say(msg, 'No se pudo guardar: ' + (error.message || error.code || 'error'), 'err');

  say(msg, 'Medición guardada.', 'ok');
  $('obs').value = '';
  $('fecha').value = toLocalInput(new Date());
  renderValores($('valores'), tipo, {}, 'f');
  guardarClave(CLAVE_TIPO, tipo.id);
  showToast('Medición guardada');
  await cargarHistorial();
}

/* ---------------- carga rápida ---------------- */

function abrirQuick(key) {
  const tipo = tipoPorId(key);
  if (!tipo) return;
  state.quick.key = key;
  $$('.quick-btn').forEach((b) => b.classList.toggle('active', b.dataset.quick === key));
  const panel = $('quick-panel');
  panel.classList.remove('hidden');

  const dos = key === 'presion';
  panel.innerHTML =
    '<div class="quick-last" id="q-last"></div>' +
    '<div class="quick-fields' + (dos ? ' three' : '') + '">' +
    (dos
      ? '<div><label for="q-sys">Sistólica</label><input id="q-sys" type="number" inputmode="numeric" placeholder="120"></div>' +
        '<div><label for="q-dia">Diastólica</label><input id="q-dia" type="number" inputmode="numeric" placeholder="80"></div>' +
        '<div><label for="q-pul">Pulso</label><input id="q-pul" type="number" inputmode="numeric" placeholder="70"></div>'
      : '<div><label for="q-val">Glucosa (mg/dL)</label><input id="q-val" type="number" inputmode="decimal" placeholder="95"></div>') +
    '</div>' +
    '<div class="quick-when"><span>Hora: <b id="q-when-txt">ahora</b></span>' +
    '<button type="button" id="q-when-btn">Cambiar</button>' +
    '<input type="datetime-local" id="q-when" class="hidden"></div>' +
    '<button type="button" class="btn primary block quick-save" id="q-save">Guardar</button>' +
    '<p id="q-msg" class="msg"></p>';

  const when = $('q-when');
  $('q-when-btn').addEventListener('click', () => {
    const oculto = when.classList.toggle('hidden');
    if (!oculto) { when.value = toLocalInput(new Date()); $('q-when-txt').textContent = 'elegida'; }
    else { $('q-when-txt').textContent = 'ahora'; }
  });
  $('q-save').addEventListener('click', () => guardarQuick(tipo));
  [dos ? 'q-sys' : 'q-val', 'q-dia', 'q-pul', 'q-val'].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); guardarQuick(tipo); } });
  });
  cargarUltima(tipo);
}

async function cargarUltima(tipo) {
  const box = $('q-last');
  if (!box) return;
  const { data, error } = await backend
    .from('mediciones')
    .select('id, valor, valor2, pulso, unidad, fecha_hora')
    .eq('tipo_id', tipo.id)
    .order('fecha_hora', { ascending: false })
    .limit(1);
  if (error || !data || !data.length) {
    box.textContent = 'Todavía no hay mediciones de este tipo.';
    return;
  }
  const u = data[0];
  const txt = tipo.requiere_dos_valores
    ? `${u.valor}/${u.valor2}` + (u.pulso ? ` · pulso ${u.pulso}` : '')
    : `${u.valor} ${u.unidad}`;
  box.innerHTML = `<span>Última: <b>${esc(txt)}</b> (${esc(fmtLargo(u.fecha_hora))})</span>` +
    '<button type="button" id="q-repeat">Repetir</button>';
  $('q-repeat').addEventListener('click', () => {
    if (tipo.requiere_dos_valores) {
      $('q-sys').value = u.valor; $('q-dia').value = u.valor2; $('q-pul').value = u.pulso || '';
      $('q-sys').focus();
    } else {
      $('q-val').value = u.valor; $('q-val').focus();
    }
  });
}

async function guardarQuick(tipo) {
  const msg = $('q-msg');
  const dos = tipo.requiere_dos_valores;
  const valor = num(dos ? $('q-sys').value : $('q-val').value);
  const valor2 = dos ? num($('q-dia').value) : null;
  const pulso = dos && $('q-pul') ? num($('q-pul').value) : null;
  if (valor == null) return say(msg, 'Falta el valor.', 'err');
  if (dos && valor2 == null) return say(msg, 'Faltan la sistólica o la diastólica.', 'err');

  const when = $('q-when').value;
  const row = {
    tipo_id: tipo.id,
    valor,
    valor2: dos ? valor2 : null,
    pulso: pulso != null ? Math.round(pulso) : null,
    unidad: tipo.unidad,
    fecha_hora: new Date(when || new Date()).toISOString(),
    observacion: null,
  };

  say(msg, 'Guardando...');
  const { data, error } = await backend.from('mediciones').insert(row).select('id');
  if (error) return say(msg, 'No se pudo guardar: ' + (error.message || error.code || 'error'), 'err');
  const id = data && data[0] ? data[0].id : null;

  say(msg, '');
  const texto = dos ? `${valor}/${valor2}` : `${valor} ${tipo.unidad}`;
  showToast(`Guardado: ${texto}`, id ? 'Deshacer' : null, id ? () => deshacer(id) : null);

  if (dos) { ['q-sys', 'q-dia', 'q-pul'].forEach((i) => { if ($(i)) $(i).value = ''; }); $('q-sys').focus(); }
  else { $('q-val').value = ''; $('q-val').focus(); }
  $('q-when').classList.add('hidden');
  $('q-when').value = '';
  if ($('q-when-txt')) $('q-when-txt').textContent = 'ahora';

  await cargarUltima(tipo);
  await cargarHistorial();
}

async function deshacer(id) {
  const { error } = await backend.from('mediciones').delete().eq('id', id);
  if (error) return showToast('No se pudo deshacer');
  showToast('Medición eliminada');
  const tipo = tipoPorId(state.quick.key);
  if (tipo) await cargarUltima(tipo);
  await cargarHistorial();
}

/* ---------------- historial ---------------- */

const RANGOS = {
  semana: { dias: 7 },
  mes: { meses: 1 },
  seisMeses: { meses: 6 },
};

function leerClave(k) {
  try { return localStorage.getItem(k); } catch (e) { return null; }
}
function guardarClave(k, v) {
  try { localStorage.setItem(k, v); } catch (e) { /* sin localStorage no se recuerda */ }
}

function restarPeriodo(fecha, rango, veces) {
  const f = new Date(fecha);
  if (rango.dias) f.setDate(f.getDate() - rango.dias * veces);
  else f.setMonth(f.getMonth() - rango.meses * veces);
  return f;
}

function ventana() {
  const rango = RANGOS[state.hist.rango] || RANGOS.semana;
  const ahora = new Date();
  const fin = state.hist.offset ? restarPeriodo(ahora, rango, state.hist.offset) : ahora;
  const inicio = restarPeriodo(fin, rango, 1);
  return { inicio, fin, rango };
}

function etiquetaRango(inicio, fin) {
  return `${fmtCorto(inicio)} – ${fmtCorto(fin, true)}`;
}

function actualizarControlesRango() {
  const { inicio, fin } = ventana();
  $('rango-label').textContent = etiquetaRango(inicio, fin);
  $$('.range-btn').forEach((b) => b.classList.toggle('active', b.dataset.rango === state.hist.rango));
  $('btn-next').disabled = state.hist.offset === 0;
}

function tipoHistorial() {
  return tipoPorId(state.hist.tipoId) || state.tipos[0] || null;
}

async function cargarHistorial() {
  const tipo = tipoHistorial();
  if (!tipo) return;
  const { inicio, fin } = ventana();
  const { data, error } = await backend
    .from('mediciones')
    .select('id, tipo_id, valor, valor2, pulso, unidad, fecha_hora, observacion, created_at')
    .eq('tipo_id', tipo.id)
    .gte('fecha_hora', inicio.toISOString())
    .lte('fecha_hora', fin.toISOString())
    .order('fecha_hora', { ascending: false })
    .limit(200);

  if (error) {
    showToast('No se pudo leer el historial');
    state.hist.rows = [];
  } else {
    state.hist.rows = data || [];
  }
  renderHistorial(tipo);
}

function renderHistorial(tipo) {
  const rows = state.hist.rows;
  const enLista = state.hist.vista === 'lista';
  $('lista-view').classList.toggle('hidden', !enLista);
  $('grafico-view').classList.toggle('hidden', enLista);

  if (enLista) {
    const host = $('mediciones-list');
    host.innerHTML = '';
    const vacio = rows.length === 0;
    $('empty-state').classList.toggle('hidden', !vacio);
    $('empty-text').textContent = vacio
      ? `No hay mediciones de ${nombreTipo(tipo).toLowerCase()} en el rango ${etiquetaRango(ventana().inicio, ventana().fin)}. Probá con otro rango o volvé con la flecha de la izquierda.`
      : '';
    for (const m of rows) host.appendChild(itemMedicion(m, tipo));
  } else {
    renderChart(rows, tipo);
  }
}

function itemMedicion(m, tipo) {
  const e = estadoDe(tipo.id, m.valor, m.valor2);
  const v = textoValor(m, tipo);
  const div = document.createElement('div');
  div.className = 'med-item ' + (e.nivel === 'none' ? '' : e.nivel);
  div.innerHTML =
    '<div class="med-main">' +
      `<div class="med-value">${esc(v.principal)}<span class="unit">${esc(v.unidad)}${esc(v.extra)}</span></div>` +
      `<div class="med-when">${esc(fmtDia(m.fecha_hora))} · ${esc(fmtHora(m.fecha_hora))}</div>` +
      (m.observacion ? `<div class="med-obs">${esc(m.observacion)}</div>` : '') +
    '</div>' +
    '<div class="med-side">' +
      (e.texto ? `<span class="badge ${e.nivel}">${esc(e.texto)}</span>` : '') +
      '<div class="med-actions">' +
        '<button type="button" data-accion="editar" title="Editar" aria-label="Editar">' +
          '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4z"></path></svg>' +
        '</button>' +
        '<button type="button" data-accion="borrar" title="Eliminar" aria-label="Eliminar">' +
          '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h18M8 6V4h8v2M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"></path></svg>' +
        '</button>' +
      '</div>' +
    '</div>';
  div.querySelector('[data-accion="editar"]').addEventListener('click', () => abrirEdicion(m, tipo));
  div.querySelector('[data-accion="borrar"]').addEventListener('click', () => pedirBorrar(m, tipo));
  return div;
}

/* ---------------- gráfico ---------------- */

function renderChart(rows, tipo) {
  const host = $('chart');
  const vacio = rows.length === 0;
  $('chart-empty').classList.toggle('hidden', !vacio);
  host.classList.toggle('hidden', vacio);
  $('chart-tip').classList.add('hidden');
  if (vacio) {
    $('chart-empty-text').textContent =
      `No hay mediciones de ${nombreTipo(tipo).toLowerCase()} en el rango ${etiquetaRango(ventana().inicio, ventana().fin)}.`;
    host.innerHTML = '';
    return;
  }

  const pts = rows.slice().sort((a, b) => new Date(a.fecha_hora) - new Date(b.fecha_hora));
  const series = [];
  if (tipo.requiere_dos_valores) {
    series.push({ label: 'Sistólica', color: 'var(--alert)', get: (m) => Number(m.valor) });
    series.push({ label: 'Diastólica', color: 'var(--primary)', get: (m) => Number(m.valor2) });
  } else {
    series.push({ label: nombreTipo(tipo), color: 'var(--primary)', get: (m) => Number(m.valor) });
  }

  const W = 640, H = 250;
  const P = { l: 44, r: 14, t: 16, b: 34 };
  const todos = series.flatMap((s) => pts.map(s.get)).filter((v) => Number.isFinite(v));
  let min = Math.min(...todos), max = Math.max(...todos);
  if (min === max) { min -= 5; max += 5; }
  const aire = (max - min) * 0.18;
  min -= aire; max += aire;

  const t0 = new Date(pts[0].fecha_hora).getTime();
  const t1 = new Date(pts[pts.length - 1].fecha_hora).getTime();
  const ancho = W - P.l - P.r;
  const alto = H - P.t - P.b;
  const x = (t) => P.l + (t1 === t0 ? ancho / 2 : ((t - t0) / (t1 - t0)) * ancho);
  const y = (v) => P.t + (1 - (v - min) / (max - min)) * alto;

  const marcasY = 4;
  let grid = '';
  for (let i = 0; i <= marcasY; i++) {
    const valor = min + ((max - min) * i) / marcasY;
    const yy = y(valor);
    grid += `<line x1="${P.l}" y1="${yy.toFixed(1)}" x2="${W - P.r}" y2="${yy.toFixed(1)}" style="stroke: var(--border)" stroke-width="1" />`;
    grid += `<text x="${P.l - 8}" y="${(yy + 3.5).toFixed(1)}" text-anchor="end" style="fill: var(--text-faint); font-size: 10px">${Math.round(valor)}</text>`;
  }

  const conAnio = new Date(pts[pts.length - 1].fecha_hora).getFullYear() !== new Date(pts[0].fecha_hora).getFullYear();
  const marcas = pts.length === 1 ? [0] : [0, Math.floor((pts.length - 1) / 2), pts.length - 1];
  let ejeX = '';
  for (const i of marcas) {
    const px = x(new Date(pts[i].fecha_hora).getTime());
    ejeX += `<text x="${px.toFixed(1)}" y="${H - 12}" text-anchor="middle" style="fill: var(--text-faint); font-size: 10px">${esc(fmtEje(pts[i].fecha_hora, conAnio))}</text>`;
  }

  let lineas = '';
  let puntos = '';
  for (const s of series) {
    const coords = pts
      .map((m, i) => ({ cx: x(new Date(m.fecha_hora).getTime()), cy: y(s.get(m)), i, m }))
      .filter((p) => Number.isFinite(p.cy));
    if (!coords.length) continue;
    const d = coords.map((p, k) => `${k === 0 ? 'M' : 'L'}${p.cx.toFixed(1)},${p.cy.toFixed(1)}`).join(' ');
    lineas += `<path d="${d}" fill="none" style="stroke: ${s.color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />`;
    for (const p of coords) {
      const e = estadoDe(tipo.id, p.m.valor, p.m.valor2);
      const color = series.length > 1
        ? s.color
        : e.nivel === 'alert' ? 'var(--alert)' : e.nivel === 'warn' ? 'var(--warn)' : e.nivel === 'ok' ? 'var(--ok)' : s.color;
      puntos += `<circle cx="${p.cx.toFixed(1)}" cy="${p.cy.toFixed(1)}" r="4" style="fill: ${color}; stroke: var(--surface)" stroke-width="2" />`;
    }
  }

  const leyenda = series.length > 1
    ? '<div class="chart-legend">' + series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.label)}</span>`).join('') + '</div>'
    : '';

  host.innerHTML = leyenda +
    `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfico de ${esc(nombreTipo(tipo))}">` +
      grid +
      `<line id="guia" x1="0" y1="${P.t}" x2="0" y2="${H - P.b}" style="stroke: var(--text-faint)" stroke-width="1" stroke-dasharray="4 4" opacity="0" />` +
      lineas + puntos + ejeX +
      `<rect id="zona" x="${P.l}" y="${P.t}" width="${ancho}" height="${alto}" fill="transparent" style="cursor: crosshair" />` +
    '</svg>';

  const svg = host.querySelector('svg');
  const zona = host.querySelector('#zona');
  const guia = host.querySelector('#guia');
  const tip = $('chart-tip');
  const card = host.closest('.chart-card');

  const mostrar = (evento) => {
    const caja = svg.getBoundingClientRect();
    const rel = ((evento.clientX - caja.left) / caja.width) * W;
    let mejor = null, dist = Infinity;
    for (const m of pts) {
      const px = x(new Date(m.fecha_hora).getTime());
      const d = Math.abs(px - rel);
      if (d < dist) { dist = d; mejor = { m, px }; }
    }
    if (!mejor) return;
    guia.setAttribute('x1', mejor.px);
    guia.setAttribute('x2', mejor.px);
    guia.setAttribute('opacity', '1');

    const m = mejor.m;
    const partes = tipo.requiere_dos_valores
      ? [`<strong>${esc(m.valor)}/${esc(m.valor2)} ${esc(m.unidad)}</strong>`, m.pulso ? `<span>Pulso ${esc(m.pulso)}</span>` : '']
      : [`<strong>${esc(m.valor)} ${esc(m.unidad)}</strong>`];
    tip.innerHTML = `<div class="tip-when">${esc(fmtLargo(m.fecha_hora))}</div>${partes.filter(Boolean).join('')}`;
    tip.classList.remove('hidden');

    const proporcion = caja.width / W;
    const izq = mejor.px * proporcion;
    const cajaCard = card.getBoundingClientRect();
    tip.style.left = `${Math.min(Math.max(izq, 60), cajaCard.width - 60)}px`;
    tip.style.top = `${(caja.top - cajaCard.top) + P.t * proporcion + 8}px`;
  };

  const ocultar = () => {
    guia.setAttribute('opacity', '0');
    tip.classList.add('hidden');
  };

  zona.addEventListener('pointermove', mostrar);
  zona.addEventListener('pointerdown', mostrar);
  zona.addEventListener('pointerleave', ocultar);
  zona.addEventListener('pointerup', () => setTimeout(ocultar, 2500));
}

/* ---------------- editar / eliminar ---------------- */

function abrirEdicion(m, tipo) {
  state.editando = { m, tipo };
  renderValores($('edit-valores'), tipo, m, 'e');
  $('edit-fecha').value = toLocalInput(m.fecha_hora);
  $('edit-obs').value = m.observacion || '';
  say($('edit-msg'), '');
  $('modal-edit').classList.remove('hidden');
}

async function guardarEdicion() {
  const { m, tipo } = state.editando || {};
  if (!m || !tipo) return;
  const valor = num($('e-v1') ? $('e-v1').value : '');
  const valor2 = tipo.requiere_dos_valores ? num($('e-v2') ? $('e-v2').value : '') : null;
  const pulso = $('e-pulso') ? num($('e-pulso').value) : null;
  const fecha = $('edit-fecha').value;
  if (valor == null) return say($('edit-msg'), 'Falta el valor.', 'err');
  if (tipo.requiere_dos_valores && valor2 == null) return say($('edit-msg'), 'Faltan la sistólica o la diastólica.', 'err');
  if (!fecha) return say($('edit-msg'), 'Falta la fecha y la hora.', 'err');

  const cambios = {
    valor,
    valor2: tipo.requiere_dos_valores ? valor2 : null,
    pulso: pulso != null ? Math.round(pulso) : null,
    fecha_hora: new Date(fecha).toISOString(),
    observacion: $('edit-obs').value.trim() || null,
  };
  say($('edit-msg'), 'Guardando...');
  const { error } = await backend.from('mediciones').update(cambios).eq('id', m.id);
  if (error) return say($('edit-msg'), 'No se pudo guardar: ' + (error.message || error.code || 'error'), 'err');
  $('modal-edit').classList.add('hidden');
  state.editando = null;
  showToast('Cambios guardados');
  await cargarHistorial();
}

function pedirBorrar(m, tipo) {
  state.editando = { m, tipo };
  $('confirm-text').textContent = `¿Eliminar la medición de ${textoValor(m, tipo).principal} del ${fmtLargo(m.fecha_hora)}? No se puede deshacer.`;
  $('modal-confirm').classList.remove('hidden');
}

async function borrarConfirmado() {
  const { m } = state.editando || {};
  if (!m) return;
  const { error } = await backend.from('mediciones').delete().eq('id', m.id);
  $('modal-confirm').classList.add('hidden');
  state.editando = null;
  if (error) return showToast('No se pudo eliminar');
  showToast('Medición eliminada');
  await cargarHistorial();
}

/* ---------------- tema ---------------- */

function aplicarTema(tema) {
  if (tema === 'dark' || tema === 'light') document.documentElement.setAttribute('data-theme', tema);
  else document.documentElement.removeAttribute('data-theme');
}

function alternarTema() {
  const actual = document.documentElement.getAttribute('data-theme');
  const oscuroPorSistema = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const nuevo = actual ? (actual === 'dark' ? 'light' : 'dark') : (oscuroPorSistema ? 'light' : 'dark');
  aplicarTema(nuevo);
  guardarClave(CLAVE_TEMA, nuevo);
}

/* ---------------- notificaciones push ---------------- */

const VAPID_PUBLIC_KEY = process.env.VITE_VAPID_PUBLIC_KEY || '';
const PUSH_API_URL = process.env.VITE_PUSH_API_URL || '';

const push = { estado: 'revisando', sub: null };

/* Una prueba por vez y una sola espera a la vista. Después de un envío (o de un
   429) el botón queda bloqueado con la cuenta regresiva, así no se encima un
   error viejo con un éxito nuevo. */
const estadoPrueba = { enCurso: false, hasta: 0, timer: null };

function pushSoportado() {
  return (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    !!VAPID_PUBLIC_KEY &&
    !!PUSH_API_URL
  );
}

/* La clave VAPID viaja en base64url; el navegador la quiere como bytes. */
function base64UrlABytes(base64Url) {
  const relleno = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + relleno).replace(/-/g, '+').replace(/_/g, '/');
  const binario = atob(base64);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i += 1) bytes[i] = binario.charCodeAt(i);
  return bytes;
}

async function suscripcionActual() {
  if (!pushSoportado()) return null;
  try {
    const reg = await navigator.serviceWorker.ready;
    return await reg.pushManager.getSubscription();
  } catch (e) {
    return null;
  }
}

/* Guarda (o refresca) la suscripción del navegador en la base, ligada al usuario. */
async function guardarSuscripcion(sub) {
  const json = sub.toJSON();
  const fila = {
    endpoint: json.endpoint,
    p256dh_key: json.keys.p256dh,
    auth_key: json.keys.auth,
    user_agent: String(navigator.userAgent || '').slice(0, 200),
  };
  await backend.from('push_subscriptions').delete().eq('endpoint', fila.endpoint);
  const { error } = await backend.from('push_subscriptions').insert(fila);
  return error || null;
}

function pintarPush() {
  const toggle = $('push-toggle');
  const estado = $('push-estado');
  const prueba = $('push-test');
  if (!toggle || !estado || !prueba) return;
  const textos = {
    activado: ['Activadas en este dispositivo.', 'estado-ok'],
    desactivado: ['Desactivadas.', ''],
    bloqueado: ['Bloqueadas por el navegador. Habilitalas en los ajustes del sitio.', 'estado-error'],
    'no-soportado': ['Este navegador no admite notificaciones push.', 'estado-alerta'],
    'sin-permiso': ['No diste permiso para mostrar notificaciones.', 'estado-alerta'],
    revisando: ['Revisando el estado...', ''],
  };
  const par = textos[push.estado] || textos.revisando;
  estado.textContent = par[0];
  estado.className = 'small muted ' + par[1];
  toggle.checked = push.estado === 'activado';
  toggle.disabled = push.estado === 'no-soportado' || push.estado === 'bloqueado';
  pintarBotonPrueba();
}

/* Estado del botón de prueba: enviando, esperando con cuenta regresiva, o
   disponible. Es el único lugar que lo habilita y le cambia el texto. */
function pintarBotonPrueba() {
  const boton = $('push-test');
  if (!boton) return;
  const faltan = Math.ceil((estadoPrueba.hasta - Date.now()) / 1000);
  if (estadoPrueba.enCurso) {
    boton.disabled = true;
    boton.textContent = 'Enviando...';
    return;
  }
  if (faltan > 0) {
    boton.disabled = true;
    boton.textContent = 'Esperá ' + faltan + ' s';
    return;
  }
  boton.disabled = push.estado !== 'activado';
  boton.textContent = 'Enviarme una prueba';
  if (estadoPrueba.timer) {
    clearInterval(estadoPrueba.timer);
    estadoPrueba.timer = null;
  }
}

function bloquearPrueba(segundos) {
  estadoPrueba.hasta = Date.now() + Math.max(1, Number(segundos) || 1) * 1000;
  pintarBotonPrueba();
  if (!estadoPrueba.timer) estadoPrueba.timer = setInterval(pintarBotonPrueba, 1000);
}

async function actualizarPush() {
  if (!pushSoportado()) {
    push.estado = 'no-soportado';
    return pintarPush();
  }
  if (Notification.permission === 'denied') {
    push.estado = 'bloqueado';
    return pintarPush();
  }
  const sub = await suscripcionActual();
  push.sub = sub;
  push.estado = sub ? 'activado' : 'desactivado';
  pintarPush();
  if (sub) {
    const error = await guardarSuscripcion(sub);
    if (error) {
      say($('push-msg'), 'No se pudo guardar la suscripción en la base: ' + (error.message || error.code || 'error'), 'err');
    }
  }
}

async function activarPush() {
  say($('push-msg'), '');
  if (!pushSoportado()) return pintarPush();
  try {
    const permiso = await Notification.requestPermission();
    if (permiso !== 'granted') {
      push.estado = permiso === 'denied' ? 'bloqueado' : 'sin-permiso';
      return pintarPush();
    }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlABytes(VAPID_PUBLIC_KEY),
      });
    }
    const error = await guardarSuscripcion(sub);
    push.sub = sub;
    push.estado = 'activado';
    pintarPush();
    if (error) {
      say($('push-msg'), 'El navegador quedó suscripto pero no se pudo guardar en la base: ' + (error.message || error.code || 'error'), 'err');
    } else {
      say($('push-msg'), 'Listo, activadas en este dispositivo.', 'ok');
    }
  } catch (e) {
    push.estado = 'desactivado';
    pintarPush();
    say($('push-msg'), 'No se pudieron activar: ' + (e && e.message ? e.message : 'error del navegador'), 'err');
  }
}

async function desactivarPush() {
  say($('push-msg'), '');
  const sub = push.sub || (await suscripcionActual());
  try {
    if (sub) {
      await backend.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
      await sub.unsubscribe();
    }
    push.sub = null;
    push.estado = 'desactivado';
    pintarPush();
    say($('push-msg'), 'Desactivadas en este dispositivo.', 'ok');
  } catch (e) {
    say($('push-msg'), 'No se pudieron desactivar: ' + (e && e.message ? e.message : 'error'), 'err');
  }
}

async function enviarPruebaPush() {
  /* Un toque mientras hay un envío en curso, o durante la espera, no hace nada:
     así no salen dos pedidos ni dos mensajes que se contradicen. */
  if (estadoPrueba.enCurso || Date.now() < estadoPrueba.hasta) return;
  const msg = $('push-msg');
  estadoPrueba.enCurso = true;
  pintarBotonPrueba();
  say(msg, 'Enviando la prueba...');
  try {
    const sub = push.sub || (await suscripcionActual());
    if (!sub) {
      say(msg, 'Primero activá las notificaciones.', 'err');
      return;
    }
    /* La función comprueba del lado del servidor que la suscripción sea de tu
       usuario, así que la prueba viaja con la sesión: el token se lo pedimos a
       la base en cada click, nunca se guarda en el código de la app. Va en el
       cuerpo y no en un header Authorization porque el CORS de la Function URL
       solo deja pasar el header content-type. */
    const { data: sesion, error: errorSesion } = await backend.auth.getSession();
    const token = sesion && sesion.session && sesion.session.access_token;
    if (errorSesion || !token) {
      say(msg, 'Tu sesión venció: volvé a entrar y probá de nuevo.', 'err');
      return;
    }
    const respuesta = await fetch(PUSH_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: sub.endpoint, token }),
    });
    const datos = await respuesta.json().catch(() => ({}));
    if (respuesta.ok && datos.sent) {
      say(msg, 'El servicio de push aceptó la notificación (' + datos.status + '). Debería llegarte en unos segundos.', 'ok');
      bloquearPrueba(60);
    } else if (respuesta.status === 429) {
      /* No es un error: la prueba anterior ya salió. Se le dice cuánto falta. */
      const faltan = Number(datos.espera) > 0 ? Number(datos.espera) : 60;
      say(msg, 'Ya mandamos una prueba hace un momento. Podés mandar otra en ' + faltan + ' segundos.');
      bloquearPrueba(faltan);
    } else {
      say(msg, 'No se pudo enviar: ' + (datos.error || ('error ' + respuesta.status)), 'err');
    }
  } catch (e) {
    say(msg, 'No se pudo enviar: no hay conexión con el servidor de notificaciones.', 'err');
  } finally {
    estadoPrueba.enCurso = false;
    pintarBotonPrueba();
  }
}

/* ---------------- conectar una IA ---------------- */

/* La sesión es la credencial que dura: el servidor MCP saca de ella tokens
   nuevos cada vez que el de 15 minutos vence. Se copia al portapapeles y nunca
   se muestra en pantalla. */
async function copiarDireccion() {
  const msg = $('url-msg');
  const boton = $('url-copiar');
  const direccion = ($('mcp-url') ? $('mcp-url').textContent : '').trim();

  if (!direccion) return say(msg, 'No encontré la dirección del servidor.', 'err');

  boton.disabled = true;
  const copiada = await copiarTexto(direccion);
  boton.disabled = false;

  if (!copiada) return say(msg, 'El navegador no dejó copiar. Copiala a mano: es la dirección que está arriba.', 'err');
  say(msg, 'Dirección copiada.', 'ok');
}

async function copiarSesion() {
  const msg = $('sesion-msg');
  const boton = $('sesion-copiar');

  const sesion = leerSesion(window.localStorage);
  if (!sesion) {
    return say(msg, 'No encontré la sesión en este navegador. Cerrá sesión y volvé a entrar acá, o copiala desde el dispositivo donde entraste.', 'err');
  }

  boton.disabled = true;
  const copiada = await copiarTexto(sesion);
  boton.disabled = false;

  if (!copiada) {
    return say(msg, 'El navegador no dejó copiar. Probá desde otro navegador o desde el mismo teléfono con la app abierta.', 'err');
  }

  const vence = vencimientoDeSesion(sesion);
  /* Sin punto al final: la fecha ya termina en «p. m.» o «a. m.». */
  say(
    msg,
    'Sesión copiada. No la compartas: es una credencial.' + (vence ? ' Vence el ' + formatearVencimiento(vence) : ''),
    'ok'
  );
}

/* ---------------- eventos ---------------- */


function esMailSinVerificar(error) {
  const code = String((error && (error.code || error.status || error.message)) || '').toLowerCase();
  return code.includes('verif') || code.includes('403');
}

function ocultarReenvio() {
  const btn = $('auth-resend');
  if (btn) btn.classList.add('hidden');
}

function pedirVerificacion(email, msg) {
  state.authMode = 'entrar';
  $$('.auth-tab').forEach((x) => x.classList.toggle('active', x.dataset.authTab === 'entrar'));
  $('auth-submit').textContent = 'Entrar';
  say(msg, 'Te mandamos un mail a ' + email + ' para confirmar la cuenta. Abrí el link y después entrá. Si no llega, revisá spam o pedí otro.', 'ok');
  const btn = $('auth-resend');
  if (!btn) return;
  btn.classList.remove('hidden');
  btn.disabled = false;
  btn.onclick = async () => {
    btn.disabled = true;
    say(msg, 'Mandando de nuevo...');
    const { error } = await backend.auth.resendVerificationEmail({ email, callbackURL: location.origin + '/' });
    btn.disabled = false;
    if (error) return say(msg, 'No se pudo reenviar: ' + (error.code || error.message || 'error'), 'err');
    say(msg, 'Listo, mandamos otro mail a ' + email + '.', 'ok');
  };
}

function cambiarTab(tab) {
  $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $('pane-registro').classList.toggle('active', tab === 'registro');
  $('pane-historial').classList.toggle('active', tab === 'historial');
  $('pane-ajustes').classList.toggle('active', tab === 'ajustes');
  if (tab === 'historial') cargarHistorial();
  if (tab === 'ajustes') {
    say($('sesion-msg'), '');
    say($('url-msg'), '');
    actualizarPush();
  }
}

function conectarEventos() {
  // login
  $$('.auth-tab').forEach((b) => b.addEventListener('click', () => {
    state.authMode = b.dataset.authTab;
    $$('.auth-tab').forEach((x) => x.classList.toggle('active', x === b));
    $('auth-submit').textContent = state.authMode === 'crear' ? 'Crear cuenta' : 'Entrar';
    $('auth-password').autocomplete = state.authMode === 'crear' ? 'new-password' : 'current-password';
    say($('auth-msg'), '');
  }));

  $('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('auth-email').value.trim();
    const password = $('auth-password').value;
    const msg = $('auth-msg');
    if (!email || !password) return say(msg, 'Completá email y contraseña.', 'err');
    $('auth-submit').disabled = true;
    ocultarReenvio();
    say(msg, state.authMode === 'crear' ? 'Creando cuenta...' : 'Entrando...');
    try {
      if (state.authMode === 'crear') {
        const { error } = await backend.auth.signUp.email({ email, password, callbackURL: location.origin + '/' });
        if (error) return say(msg, 'No se pudo crear la cuenta: ' + (error.code || error.message || 'error'), 'err');
        // Con la verificación por mail activa, el registro no abre sesión: falta confirmar el mail.
        const { data } = await backend.auth.getSession();
        if (!(data && data.session)) return pedirVerificacion(email, msg);
      } else {
        const { error } = await backend.auth.signIn.email({ email, password });
        if (error) {
          if (esMailSinVerificar(error)) return pedirVerificacion(email, msg);
          return say(msg, 'No se pudo entrar: ' + (error.code || error.message || 'error'), 'err');
        }
      }
      say(msg, '');
      $('auth-password').value = '';
      const { data } = await backend.auth.getSession();
      await mostrarApp((data && data.session && data.session.user && data.session.user.email) || email);
    } finally {
      $('auth-submit').disabled = false;
    }
  });

  $('forgot-password-link').addEventListener('click', () => {
    $('auth-screen').classList.add('hidden');
    $('reset-password-screen').classList.add('hidden');
    $('reset-screen').classList.remove('hidden');
    $('reset-email').value = $('auth-email').value.trim();
    say($('reset-request-msg'), '');
  });
  $('reset-back').addEventListener('click', mostrarAuth);

  $('reset-request-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('reset-email').value.trim();
    const btn = $('reset-request-submit');
    btn.disabled = true;
    say($('reset-request-msg'), 'Enviando instrucciones...');
    try {
      const { error } = await backend.auth.requestPasswordReset({ email, redirectTo: location.origin + '/' });
      // Mismo mensaje para éxito y fallos que puedan indicar si la cuenta existe.
      say($('reset-request-msg'), 'Si existe una cuenta con ese email, te enviaremos un enlace para cambiar la contraseña. Revisá tu correo y la carpeta de spam.', 'ok');
      if (error) console.warn('No se pudo solicitar la recuperación de contraseña.', error.code || error.message || 'error');
    } catch (error) {
      say($('reset-request-msg'), 'Si existe una cuenta con ese email, te enviaremos un enlace para cambiar la contraseña. Revisá tu correo y la carpeta de spam.', 'ok');
      console.warn('No se pudo solicitar la recuperación de contraseña.', error && (error.code || error.message) || 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $('reset-password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = $('new-password').value;
    const confirmation = $('new-password-confirm').value;
    const btn = $('reset-password-submit');
    const token = new URLSearchParams(location.search).get('token') || '';
    if (!token) return say($('reset-password-msg'), 'El enlace no es válido o ya venció. Pedí uno nuevo desde “Olvidé mi contraseña”.', 'err');
    if (password.length < 8) return say($('reset-password-msg'), 'La contraseña debe tener al menos 8 caracteres.', 'err');
    if (password !== confirmation) return say($('reset-password-msg'), 'Las contraseñas no coinciden.', 'err');
    btn.disabled = true;
    say($('reset-password-msg'), 'Guardando contraseña...');
    try {
      const { error } = await backend.auth.resetPassword({ token, newPassword: password });
      if (error) return say($('reset-password-msg'), 'No se pudo cambiar la contraseña. El enlace puede haber vencido; pedí uno nuevo e intentá otra vez.', 'err');
      history.replaceState({}, '', location.pathname);
      $('new-password').value = '';
      $('new-password-confirm').value = '';
      mostrarAuth();
      say($('auth-msg'), 'Contraseña actualizada. Ya podés entrar con la nueva contraseña.', 'ok');
      $('auth-email').focus();
    } catch (error) {
      say($('reset-password-msg'), 'No se pudo cambiar la contraseña. El enlace puede haber vencido; pedí uno nuevo e intentá otra vez.', 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('logout-btn').addEventListener('click', async () => {
    $('user-menu').classList.add('hidden');
    await backend.auth.signOut();
    state.hist.rows = [];
    mostrarAuth();
  });

  $('menu-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    $('user-menu').classList.toggle('hidden');
  });
  document.addEventListener('click', (e) => {
    if (!$('user-menu').contains(e.target) && e.target !== $('menu-btn')) $('user-menu').classList.add('hidden');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      $$('.modal').forEach((m) => m.classList.add('hidden'));
      $('user-menu').classList.add('hidden');
    }
  });

  $('about-btn').addEventListener('click', () => {
    $('user-menu').classList.add('hidden');
    $('modal-about').classList.remove('hidden');
  });

  $('theme-btn').addEventListener('click', alternarTema);

  // ajustes: notificaciones
  $('push-toggle').addEventListener('change', (e) => {
    if (e.target.checked) activarPush();
    else desactivarPush();
  });
  $('push-test').addEventListener('click', enviarPruebaPush);
  $('sesion-copiar').addEventListener('click', copiarSesion);
  $('url-copiar').addEventListener('click', copiarDireccion);

  // tabs
  $$('.tab').forEach((b) => b.addEventListener('click', () => cambiarTab(b.dataset.tab)));
  $$('[data-goto]').forEach((b) => b.addEventListener('click', () => cambiarTab(b.dataset.goto)));

  // formulario
  $('tipo-select').addEventListener('change', () => {
    const tipo = tipoPorId($('tipo-select').value);
    renderValores($('valores'), tipo, {}, 'f');
    guardarClave(CLAVE_TIPO, $('tipo-select').value);
  });
  $('form-medicion').addEventListener('submit', guardarMedicion);

  // carga rápida
  $$('.quick-btn').forEach((b) => b.addEventListener('click', () => abrirQuick(b.dataset.quick)));

  // historial
  $('filtro-tipo').addEventListener('change', () => {
    state.hist.tipoId = $('filtro-tipo').value;
    state.hist.offset = 0;
    guardarClave(CLAVE_TIPO, state.hist.tipoId);
    actualizarControlesRango();
    cargarHistorial();
  });
  $$('.range-btn').forEach((b) => b.addEventListener('click', () => {
    if (state.hist.rango === b.dataset.rango) return;
    state.hist.rango = b.dataset.rango;
    state.hist.offset = 0;
    guardarClave(CLAVE_RANGO, state.hist.rango);
    actualizarControlesRango();
    cargarHistorial();
  }));
  $('btn-prev').addEventListener('click', () => {
    state.hist.offset += 1;
    actualizarControlesRango();
    cargarHistorial();
  });
  $('btn-next').addEventListener('click', () => {
    if (state.hist.offset === 0) return;
    state.hist.offset -= 1;
    actualizarControlesRango();
    cargarHistorial();
  });
  $$('.view-btn').forEach((b) => b.addEventListener('click', () => {
    state.hist.vista = b.dataset.view;
    $$('.view-btn').forEach((x) => x.classList.toggle('active', x === b));
    guardarClave(CLAVE_VISTA, state.hist.vista);
    renderHistorial(tipoHistorial());
  }));

  // modales
  $$('[data-close]').forEach((b) => b.addEventListener('click', () => $(b.dataset.close).classList.add('hidden')));
  $$('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) m.classList.add('hidden'); }));
  $('edit-save').addEventListener('click', guardarEdicion);
  $('confirm-delete').addEventListener('click', borrarConfirmado);
}

/* ---------------- arranque ---------------- */

async function iniciar() {
  $$('[data-version]').forEach((n) => { n.textContent = APP_VERSION; });
  aplicarTema(leerClave(CLAVE_TEMA));

  state.hist.rango = RANGOS[leerClave(CLAVE_RANGO)] ? leerClave(CLAVE_RANGO) : 'semana';
  state.hist.vista = leerClave(CLAVE_VISTA) === 'grafico' ? 'grafico' : 'lista';
  state.hist.tipoId = leerClave(CLAVE_TIPO) || null;
  $$('.range-btn').forEach((b) => b.classList.toggle('active', b.dataset.rango === state.hist.rango));
  $$('.view-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === state.hist.vista));

  conectarEventos();
  actualizarControlesRango();

  if (new URLSearchParams(location.search).has('token')) {
    $('splash').classList.add('hidden');
    $('auth-screen').classList.add('hidden');
    $('reset-screen').classList.add('hidden');
    $('reset-password-screen').classList.remove('hidden');
    return;
  }

  try {
    const { data } = await backend.auth.getSession();
    const sesion = data && data.session;
    if (sesion) {
      await mostrarApp((sesion.user && sesion.user.email) || '');
    } else {
      mostrarAuth();
    }
  } catch (e) {
    mostrarAuth();
  }
}

iniciar();
