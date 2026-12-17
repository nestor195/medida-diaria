import { createClient } from '@aws-amplifygen3/backend-client-js';
import './styles.css';
import { leerSesion, vencimientoDeSesion, formatearVencimiento, copiarTexto } from './sesion-para-ia.js';
import { ico } from './iconos.js';

/* ============================================================
   Medida Diaria — registro de mediciones de salud
   Presión arterial, glucosa y peso, por usuario (RLS en Postgres).
   ============================================================ */

const APP_VERSION = '1.3.1';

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
  formTipo: null,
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
const MESES_LARGOS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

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

/* En el filtro y en los botones de tipo no entra el nombre largo. */
/* El icono de la izquierda del filtro sigue al tipo elegido. */
function pintarIconoFiltro(tipo) {
  const lead = document.querySelector('.sel .i.lead');
  if (!lead || !tipo) return;
  const caja = document.createElement('div');
  caja.innerHTML = ico(iconoTipo(tipo.id), 16, 1.8);
  const svg = caja.querySelector('svg');
  if (!svg) return;
  lead.setAttribute('viewBox', svg.getAttribute('viewBox') || '0 0 24 24');
  lead.innerHTML = svg.innerHTML;
}

function nombreCorto(tipo) {
  if (!tipo) return '';
  return tipo.id === 'presion' ? 'Presión' : tipo.nombre;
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
  const cuenta = $('menu-email');
  if (cuenta) cuenta.textContent = email || '';
  await cargarTipos();
  prepararHoja();
  await cargarHistorial();
  await pintarHero(tipoHistorial());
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
  renderChips();
  llenarSelectTipos($('filtro-tipo'), state.hist.tipoId);
  pintarIconoFiltro(tipoPorId($('filtro-tipo').value));
}

function llenarSelectTipos(select, preferido) {
  if (!select) return;
  const anterior = preferido || select.value;
  select.innerHTML = '';
  for (const t of state.tipos) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = nombreCorto(t);
    select.appendChild(opt);
  }
  if (anterior && state.tipos.some((t) => t.id === anterior)) select.value = anterior;
}

/* ---------------- formulario nueva medición ---------------- */

function iconoTipo(id) {
  if (id === 'presion') return 'heart-pulse';
  if (id === 'glucosa') return 'droplet';
  if (id === 'peso') return 'scale';
  return 'activity';
}

function renderChips() {
  const host = $('tipo-chips');
  if (!host) return;
  host.innerHTML = '';
  for (const t of state.tipos) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.dataset.tipo = t.id;
    b.setAttribute('aria-pressed', String(t.id === state.formTipo));
    b.innerHTML = ico(iconoTipo(t.id), 15, 1.8) + esc(nombreCorto(t));
    b.addEventListener('click', () => elegirTipoForm(t.id));
    host.appendChild(b);
  }
}

function elegirTipoForm(id) {
  state.formTipo = id;
  $$('.chip').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tipo === id)));
  renderValores($('valores'), tipoPorId(id), {}, 'f');
  guardarClave(CLAVE_TIPO, id);
  say($('form-msg'), '');
}

function prepararHoja() {
  const guardado = leerClave(CLAVE_TIPO) || state.formTipo;
  const valido = state.tipos.some((t) => t.id === guardado) ? guardado : (state.tipos[0] && state.tipos[0].id) || null;
  state.formTipo = valido;
  renderChips();
  renderValores($('valores'), tipoPorId(state.formTipo), {}, 'f');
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
    host.appendChild(campoNumero(pre + '-v1', 'Sistólica', tipo.unidad, v.valor));
    host.appendChild(campoNumero(pre + '-v2', 'Diastólica', tipo.unidad, v.valor2));
    host.appendChild(campoNumero(pre + '-pulso', 'Pulso', 'lpm', v.pulso));
  } else {
    host.className = 'values';
    host.appendChild(campoNumero(pre + '-v1', 'Valor', tipo.unidad, v.valor));
  }
}

function campoNumero(id, label, unidad, valor) {
  const wrap = document.createElement('div');
  wrap.className = 'field';
  const lab = document.createElement('label');
  lab.setAttribute('for', id);
  lab.textContent = unidad ? `${label}, ${unidad}` : label;
  const input = document.createElement('input');
  input.id = id;
  input.type = 'number';
  input.inputMode = 'decimal';
  input.step = 'any';
  input.min = '0';
  if (valor != null && valor !== '') input.value = valor;
  wrap.append(lab, input);
  return wrap;
}

async function guardarMedicion(event) {
  event.preventDefault();
  const tipo = tipoPorId(state.formTipo);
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
  const { data, error } = await backend.from('mediciones').insert(row).select('id');
  if (error) return say(msg, 'No se pudo guardar: ' + (error.message || error.code || 'error'), 'err');
  const id = data && data[0] ? data[0].id : null;

  say(msg, '');
  cerrarAgregar();
  const texto = tipo.requiere_dos_valores ? `${valor}/${valor2}` : `${valor} ${tipo.unidad}`;
  showToast(`Guardado: ${texto}`, id ? 'Deshacer' : null, id ? () => deshacer(id) : null);
  guardarClave(CLAVE_TIPO, tipo.id);
  await cargarHistorial();
  await pintarHero(tipo);
}

/* ---------------- carga rápida ---------------- */

function fechaLarga(fecha) {
  return new Date(fecha).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
}

function abrirAgregar() {
  prepararHoja();
  say($('form-msg'), '');
  $('obs').value = '';
  const sub = $('ag-sub');
  if (sub) sub.textContent = fechaLarga(new Date());
  $('sheet-agregar').classList.remove('hidden');
  const primero = $('f-v1');
  if (primero) setTimeout(() => primero.focus(), 120);
}

function cerrarAgregar() {
  $('sheet-agregar').classList.add('hidden');
}

async function usarUltima() {
  const tipo = tipoPorId(state.formTipo);
  if (!tipo) return;
  const { data, error } = await backend
    .from('mediciones')
    .select('valor, valor2, pulso')
    .eq('tipo_id', tipo.id)
    .order('fecha_hora', { ascending: false })
    .limit(1);
  if (error || !data || !data.length) return say($('form-msg'), 'Todavía no hay mediciones de este tipo.', 'err');
  const u = data[0];
  if ($('f-v1')) $('f-v1').value = u.valor;
  if (tipo.requiere_dos_valores && $('f-v2')) $('f-v2').value = u.valor2;
  if ($('f-pulso') && u.pulso) $('f-pulso').value = u.pulso;
  if ($('f-v1')) $('f-v1').focus();
  say($('form-msg'), '');
}

/* --------- última medición del tipo (cabecera de Hoy) --------- */

function iconoEstado(nivel, texto) {
  if (nivel === 'ok') return ico('check', 11, 2.4);
  if (texto === 'Baja') return ico('trending-down', 11, 2.4);
  if (nivel === 'alert') return ico('triangle-alert', 11, 2.4);
  return ico('trending-up', 11, 2.4);
}

function badgeEstado(nivel, texto) {
  return '<span class="badge ' + nivel + '">' + iconoEstado(nivel, texto) + esc(texto) + '</span>';
}

/* Barra de referencia: ubica la sistólica entre 90 y 160, con 120 y 140 marcados. */
function gaugeSVG(valor) {
  const min = 90;
  const max = 160;
  const W = 354;
  const x = (v) => Math.min(Math.max((v - min) / (max - min), 0), 1) * W;
  let s = '<svg viewBox="0 0 354 36" role="img" aria-label="' + esc(String(valor)) + ' de sistólica, con los límites de 120 y 140 marcados">';
  s += '<line x1="0" y1="22" x2="' + W + '" y2="22" stroke="var(--rule-strong)" stroke-width="1" />';
  for (let v = min; v <= max; v += 10) {
    const alto = v === 120 || v === 140 ? 14 : 8;
    s += '<line x1="' + x(v).toFixed(1) + '" y1="' + (30 - alto) + '" x2="' + x(v).toFixed(1) + '" y2="26" stroke="var(--rule-strong)" stroke-width="1" />';
  }
  s += '<g font-size="10" fill="var(--ink-2)" font-family="Archivo, sans-serif" text-anchor="middle">';
  s += '<text x="' + x(120).toFixed(1) + '" y="9">120</text>';
  s += '<text x="' + x(140).toFixed(1) + '" y="9">140</text></g>';
  const px = x(valor).toFixed(1);
  s += '<circle cx="' + px + '" cy="22" r="9" fill="none" stroke="var(--accent)" stroke-opacity="0.28" stroke-width="1" />';
  s += '<circle cx="' + px + '" cy="22" r="5" fill="var(--accent)" />';
  return s + '</svg>';
}

async function pintarHero(tipo) {
  if (!tipo) return;
  const kicker = $('hero-kicker');
  if (kicker) kicker.innerHTML = ico(iconoTipo(tipo.id), 13) + 'Última medición · ' + esc(nombreCorto(tipo).toLowerCase());
  const numEl = $('hero-num');
  const badgeEl = $('hero-badge');
  const metaEl = $('hero-meta');
  const gaugeEl = $('hero-gauge');
  if (!numEl || !badgeEl || !metaEl || !gaugeEl) return;

  const { data } = await backend
    .from('mediciones')
    .select('id, valor, valor2, pulso, unidad, fecha_hora')
    .eq('tipo_id', tipo.id)
    .order('fecha_hora', { ascending: false })
    .limit(1);
  const m = data && data[0];

  numEl.classList.toggle('vacio', !m);
  if (!m) {
    numEl.textContent = '';
    badgeEl.hidden = true;
    metaEl.innerHTML = ico('clock', 12) + 'Todavía no cargaste mediciones de este tipo.';
    gaugeEl.innerHTML = '';
  } else {
    const e = estadoDe(tipo.id, m.valor, m.valor2);
    const v = textoValor(m, tipo);
    numEl.innerHTML = esc(v.principal) + ' <span class="u">' + esc(v.unidad) + '</span>';
    if (e.texto) {
      badgeEl.className = 'badge ' + e.nivel;
      badgeEl.innerHTML = iconoEstado(e.nivel, e.texto) + esc(e.texto);
      badgeEl.hidden = false;
    } else {
      badgeEl.hidden = true;
    }
    const cuando = nombreDia(m.fecha_hora) + ', ' + fmtHora(m.fecha_hora) + (m.pulso ? ' · pulso ' + m.pulso : '');
    metaEl.innerHTML = ico('clock', 12) + esc(cuando);
    gaugeEl.innerHTML = tipo.id === 'presion' ? gaugeSVG(Number(m.valor)) : '';
  }

  const desde = new Date();
  desde.setHours(0, 0, 0, 0);
  const { data: hoy } = await backend
    .from('mediciones')
    .select('id')
    .eq('tipo_id', tipo.id)
    .gte('fecha_hora', desde.toISOString())
    .lte('fecha_hora', new Date().toISOString());
  const n = (hoy || []).length;
  const cuenta = $('hoy-count');
  if (cuenta) cuenta.textContent = n === 0 ? 'Sin mediciones hoy' : n === 1 ? '1 medición hoy' : n + ' mediciones hoy';
}

async function deshacer(id) {
  const { error } = await backend.from('mediciones').delete().eq('id', id);
  if (error) return showToast('No se pudo deshacer');
  showToast('Medición eliminada');
  await cargarHistorial();
  await pintarHero(tipoHistorial());
}

/* ---------------- historial ---------------- */

const RANGOS = {
  semana: { dias: 7, texto: '7 días' },
  mes: { meses: 1, texto: '1 mes' },
  seisMeses: { meses: 6, texto: '6 meses' },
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
  const txt = $('rango-txt');
  if (txt) txt.textContent = etiquetaRango(inicio, fin);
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

function nombreDia(iso) {
  const d = new Date(iso);
  const hoy = new Date();
  const ayer = new Date();
  ayer.setDate(ayer.getDate() - 1);
  const mismo = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (mismo(d, hoy)) return 'Hoy';
  if (mismo(d, ayer)) return 'Ayer';
  return d.getDate() + ' de ' + MESES_LARGOS[d.getMonth()];
}

function pintarResumen(rows, tipo) {
  const el = $('resumen-txt');
  if (!el) return;
  if (!rows.length || !tipo) {
    el.textContent = 'Sin datos en este rango.';
    return;
  }
  const periodo = esc((RANGOS[state.hist.rango] || RANGOS.semana).texto);
  const fuera = rows.filter((r) => {
    const e = estadoDe(tipo.id, r.valor, r.valor2);
    return e.nivel === 'warn' || e.nivel === 'alert';
  }).length;
  const prom = (valores) => {
    const nums = valores.map(Number).filter((n) => Number.isFinite(n));
    if (!nums.length) return null;
    return Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
  };
  if (tipo.requiere_dos_valores) {
    const s = prom(rows.map((r) => r.valor));
    const d = prom(rows.map((r) => r.valor2));
    el.innerHTML = 'Promedio ' + periodo + ' <b>' + (s == null ? '—' : s + '/' + d) + '</b> · <b>' + fuera + '</b> fuera de rango';
  } else {
    const p = prom(rows.map((r) => r.valor));
    el.innerHTML = 'Promedio ' + periodo + ' <b>' + (p == null ? '—' : p + ' ' + esc(tipo.unidad)) + '</b> · <b>' + fuera + '</b> fuera de rango';
  }
}

function renderHistorial(tipo) {
  const rows = state.hist.rows;
  const enLista = state.hist.vista === 'lista';
  $('lista-view').classList.toggle('hidden', !enLista);
  $('grafico-view').classList.toggle('hidden', enLista);
  $$('.view-btn').forEach((b) => {
    const on = b.dataset.view === state.hist.vista;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  pintarResumen(rows, tipo);
  const refs = $('nota-refs');
  if (refs) refs.classList.toggle('hidden', !enLista);

  if (enLista) {
    const host = $('mediciones-list');
    host.innerHTML = '';
    const vacio = rows.length === 0;
    $('empty-state').classList.toggle('hidden', !vacio);
    if (vacio) {
      $('empty-text').textContent = 'No hay mediciones de ' + nombreTipo(tipo).toLowerCase() + ' en ' + etiquetaRango(ventana().inicio, ventana().fin) + '. Probá con otro rango o cargá la primera.';
    }
    const cuenta = new Map();
    for (const m of rows) {
      const d = nombreDia(m.fecha_hora);
      cuenta.set(d, (cuenta.get(d) || 0) + 1);
    }
    let dia = null;
    for (const m of rows) {
      const d = nombreDia(m.fecha_hora);
      if (d !== dia) {
        dia = d;
        const cabecera = document.createElement('div');
        cabecera.className = 'day';
        cabecera.innerHTML = '<span class="d">' + esc(d) + '</span><span class="n">' + cuenta.get(d) + '</span>';
        host.appendChild(cabecera);
      }
      host.appendChild(itemMedicion(m, tipo));
    }
  } else {
    renderChart(rows, tipo);
  }
}

function itemMedicion(m, tipo) {
  const e = estadoDe(tipo.id, m.valor, m.valor2);
  const v = textoValor(m, tipo);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'item';
  btn.innerHTML =
    '<span class="ico">' + ico(iconoTipo(tipo.id), 17) + '</span>' +
    '<span class="body">' +
      '<span class="val">' + esc(v.principal) + ' <span class="u">' + esc(v.unidad) + '</span></span>' +
      '<span class="sub">' + esc(fmtHora(m.fecha_hora)) + esc(v.extra) + '</span>' +
      (m.observacion ? '<span class="note">' + esc(m.observacion) + '</span>' : '') +
    '</span>' +
    '<span class="end">' +
      (e.texto ? badgeEstado(e.nivel, e.texto) : '') +
      '<span class="chev">' + ico('chevron-right', 13, 1.9) + '</span>' +
    '</span>';
  btn.addEventListener('click', () => abrirEdicion(m, tipo));
  return btn;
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
    series.push({ label: 'Sistólica', color: 'var(--accent)', get: (m) => Number(m.valor) });
    series.push({ label: 'Diastólica', color: 'var(--ink-3)', get: (m) => Number(m.valor2) });
  } else {
    series.push({ label: nombreTipo(tipo), color: 'var(--accent)', get: (m) => Number(m.valor) });
  }

  const W = 640, H = 250;
  const P = { l: 44, r: 14, t: 16, b: 34 };
  const todos = series.flatMap((s) => pts.map(s.get)).filter((v) => Number.isFinite(v));
  /* La presión se lee siempre en la misma escala clínica: así dos semanas se
     comparan de un vistazo. Glucosa y peso escalan a sus propios valores. */
  const escalaFija = tipo.id === 'presion';
  let min, max;
  if (escalaFija) {
    min = 50;
    max = 160;
  } else {
    min = Math.min(...todos);
    max = Math.max(...todos);
    if (min === max) { min -= 5; max += 5; }
    const aire = (max - min) * 0.18;
    min -= aire;
    max += aire;
  }

  /* El eje X cubre el rango elegido completo (7 días, 1 mes o 6 meses),
     aunque no haya mediciones en todo el rango. */
  const { inicio: rangoInicio, fin: rangoFin } = ventana();
  const t0 = rangoInicio.getTime();
  const t1 = rangoFin.getTime();
  const ancho = W - P.l - P.r;
  const alto = H - P.t - P.b;
  const x = (t) => P.l + (t1 === t0 ? ancho / 2 : ((t - t0) / (t1 - t0)) * ancho);
  const y = (v) => P.t + (1 - (v - min) / (max - min)) * alto;

  const valoresEje = escalaFija
    ? [60, 80, 100, 120, 140, 160]
    : Array.from({ length: 5 }, (_, i) => min + ((max - min) * i) / 4);
  let grid = '';
  for (const valor of valoresEje) {
    const yy = y(valor);
    const limite = escalaFija && (valor === 120 || valor === 140);
    grid += `<line x1="${P.l}" y1="${yy.toFixed(1)}" x2="${W - P.r}" y2="${yy.toFixed(1)}" stroke-dasharray="${limite ? '3 3' : ''}" style="stroke: var(--${limite ? 'ink-3' : 'rule'})" stroke-width="1" />`;
    grid += `<text x="${P.l - 8}" y="${(yy + 3.5).toFixed(1)}" text-anchor="end" style="fill: var(--${limite ? 'ink-2' : 'ink-3'}); font-size: 10px">${Math.round(valor)}</text>`;
  }

  /* Marcas del eje X repartidas por el rango, no por las mediciones: así se ve
     el hueco de los días sin datos. */
  const conAnio = new Date(t1).getFullYear() !== new Date(t0).getFullYear();
  const diasRango = (t1 - t0) / 86400000;
  const pasoDias = diasRango <= 10 ? 1 : diasRango <= 45 ? 7 : 30;
  const marcas = [];
  const cursor = new Date(t0);
  cursor.setHours(0, 0, 0, 0);
  while (cursor.getTime() < t0) cursor.setDate(cursor.getDate() + 1);
  while (cursor.getTime() <= t1) {
    marcas.push(cursor.getTime());
    cursor.setDate(cursor.getDate() + pasoDias);
  }
  let ejeX = '';
  let ultimaMarca = '';
  for (const t of marcas) {
    const txt = fmtEje(new Date(t), conAnio);
    if (txt === ultimaMarca) continue;
    ultimaMarca = txt;
    const px = Math.min(Math.max(x(t), P.l + 14), W - P.r - 14);
    ejeX += `<text x="${px.toFixed(1)}" y="${H - 12}" text-anchor="middle" style="fill: var(--ink-3); font-size: 10px">${esc(txt)}</text>`;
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
      puntos += `<circle cx="${p.cx.toFixed(1)}" cy="${p.cy.toFixed(1)}" r="3.6" style="fill: ${s.color}; stroke: var(--paper)" stroke-width="1.5" />`;
    }
  }

  const leyenda = series.length > 1
    ? '<div class="chart-legend">' + series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.label)}</span>`).join('') + '</div>'
    : '';

  const banda = escalaFija
    ? `<rect x="${P.l}" y="${y(160).toFixed(1)}" width="${ancho}" height="${(y(140) - y(160)).toFixed(1)}" style="fill: var(--alert-bg)" opacity="0.7" />`
    : '';
  const nota = escalaFija
    ? 'Las líneas punteadas marcan 120 y 140: el límite de presión elevada y el de alta.'
    : 'Cada punto es una medición. La escala se ajusta a tus valores.';
  const notaEl = $('chart-nota');
  if (notaEl) notaEl.textContent = nota;

  host.innerHTML = leyenda +
    `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfico de ${esc(nombreTipo(tipo))}">` +
      banda + grid +
      `<line id="guia" x1="0" y1="${P.t}" x2="0" y2="${H - P.b}" style="stroke: var(--ink-3)" stroke-width="1" stroke-dasharray="4 4" opacity="0" />` +
      lineas + puntos + ejeX +
      `<rect id="zona" x="${P.l}" y="${P.t}" width="${ancho}" height="${alto}" fill="transparent" style="cursor: crosshair" />` +
    '</svg>';

  const svg = host.querySelector('svg');
  const zona = host.querySelector('#zona');
  const guia = host.querySelector('#guia');
  const tip = $('chart-tip');
  const card = host.closest('.chart-card');

  let dedoActivo = null;      // pointerId del dedo apoyado sobre el gráfico
  let temporizadorTip = null; // ocultado diferido, después de levantar el dedo

  const cancelarOcultado = () => {
    if (temporizadorTip) { clearTimeout(temporizadorTip); temporizadorTip = null; }
  };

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

  /* El detalle se queda mientras el dedo está apoyado y unos segundos después
     de levantarlo, como en la otra app: si desaparece al toque no se llega a leer. */
  const soltar = (evento) => {
    if (dedoActivo === null || evento.pointerId !== dedoActivo) return;
    dedoActivo = null;
    if (zona.hasPointerCapture && zona.hasPointerCapture(evento.pointerId)) {
      zona.releasePointerCapture(evento.pointerId);
    }
    cancelarOcultado();
    temporizadorTip = setTimeout(ocultar, 2500);
  };

  zona.addEventListener('pointerdown', (evento) => {
    cancelarOcultado();
    if (evento.pointerType !== 'mouse') {
      dedoActivo = evento.pointerId;
      /* Capturar el puntero deja que el arrastre siga llegando aunque el dedo
         se salga de la zona del gráfico. */
      if (zona.setPointerCapture) {
        try { zona.setPointerCapture(evento.pointerId); } catch (e) { /* sin captura igual funciona */ }
      }
    }
    mostrar(evento);
  });

  zona.addEventListener('pointermove', (evento) => {
    if (dedoActivo !== null && evento.pointerId !== dedoActivo) return;
    if (dedoActivo !== null) cancelarOcultado();
    mostrar(evento);
  });

  zona.addEventListener('pointerup', soltar);
  zona.addEventListener('pointercancel', soltar);

  zona.addEventListener('pointerleave', (evento) => {
    /* Con el dedo apoyado, o al levantarlo, el detalle se queda; con el mouse
       se oculta apenas sale del gráfico. */
    if (dedoActivo !== null || evento.pointerType !== 'mouse') return;
    cancelarOcultado();
    ocultar();
  });
}

/* ---------------- editar / eliminar ---------------- */

function abrirEdicion(m, tipo) {
  state.editando = { m, tipo };
  renderValores($('edit-valores'), tipo, m, 'e');
  $('edit-fecha').value = toLocalInput(m.fecha_hora);
  $('edit-obs').value = m.observacion || '';
  const sub = $('ed-sub');
  if (sub) sub.textContent = textoValor(m, tipo).principal + ' del ' + fmtDia(m.fecha_hora);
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
  await pintarHero(tipo);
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
  await pintarHero(tipoHistorial());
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
  const fila = $('aj-push-estado');
  if (fila) {
    fila.textContent = push.estado === 'activado' ? 'Activadas en este dispositivo'
      : push.estado === 'desactivado' ? 'Desactivadas'
      : push.estado === 'revisando' ? 'Revisando...' : 'Requieren atención';
  }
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

function mostrarSubAjustes(id) {
  ['aj-lista', 'aj-notificaciones', 'aj-conectar', 'aj-cuenta', 'aj-acerca'].forEach((k) => {
    const el = $(k);
    if (el) el.classList.toggle('hidden', id ? k !== id : k !== 'aj-lista');
  });
  window.scrollTo(0, 0);
}

function pintarTema() {
  const el = $('tema-txt');
  if (!el) return;
  const t = document.documentElement.getAttribute('data-theme');
  el.textContent = t === 'dark' ? 'Oscuro' : t === 'light' ? 'Claro' : 'Según el sistema';
}

function cambiarTab(tab) {
  $$('.tab').forEach((b) => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  $('pane-hoy').classList.toggle('active', tab === 'hoy');
  $('pane-ajustes').classList.toggle('active', tab === 'ajustes');
  mostrarSubAjustes(null);
  window.scrollTo(0, 0);
  if (tab === 'hoy') cargarHistorial();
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
    $$('.auth-tab').forEach((x) => {
      x.classList.toggle('active', x === b);
      x.setAttribute('aria-selected', String(x === b));
    });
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
    await backend.auth.signOut();
    state.hist.rows = [];
    mostrarAuth();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $$('.sheet-bg').forEach((m) => m.classList.add('hidden'));
  });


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

  // formulario de la hoja
  $('form-medicion').addEventListener('submit', guardarMedicion);

  // agregar: la hoja es el único formulario
  $('btn-agregar').addEventListener('click', abrirAgregar);
  $('empty-add').addEventListener('click', abrirAgregar);
  $('ag-cerrar').addEventListener('click', cerrarAgregar);
  $('ag-cancelar').addEventListener('click', cerrarAgregar);
  $('btn-ultima').addEventListener('click', usarUltima);
  $('sheet-agregar').addEventListener('click', (e) => { if (e.target === $('sheet-agregar')) cerrarAgregar(); });

  // ajustes: sub-pantallas
  $$('[data-aj]').forEach((b) => b.addEventListener('click', () => mostrarSubAjustes('aj-' + b.dataset.aj)));
  $$('[data-aj-back]').forEach((b) => b.addEventListener('click', () => mostrarSubAjustes(null)));
  $('tema-row').addEventListener('click', () => { alternarTema(); pintarTema(); });

  // mostrar la contraseña mientras se escribe
  ['pw-toggle', 'pw-toggle-1', 'pw-toggle-2'].forEach((id) => {
    const b = $(id);
    if (!b) return;
    b.addEventListener('click', () => {
      const input = b.parentElement.querySelector('input');
      if (!input) return;
      const ver = input.type === 'password';
      input.type = ver ? 'text' : 'password';
      b.textContent = ver ? 'Ocultar' : 'Mostrar';
      b.setAttribute('aria-label', ver ? 'Ocultar la contraseña' : 'Mostrar la contraseña');
    });
  });

  // eliminar desde la hoja de edición
  $('edit-borrar').addEventListener('click', () => {
    const { m, tipo } = state.editando || {};
    if (!m || !tipo) return;
    $('modal-edit').classList.add('hidden');
    pedirBorrar(m, tipo);
  });

  // historial
  $('filtro-tipo').addEventListener('change', () => {
    state.hist.tipoId = $('filtro-tipo').value;
    pintarIconoFiltro(tipoPorId(state.hist.tipoId));
    state.hist.offset = 0;
    guardarClave(CLAVE_TIPO, state.hist.tipoId);
    actualizarControlesRango();
    cargarHistorial();
    pintarHero(tipoPorId(state.hist.tipoId));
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
  $$('.sheet-bg').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) m.classList.add('hidden'); }));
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
  const hoyFecha = $('hoy-fecha');
  if (hoyFecha) hoyFecha.textContent = fechaLarga(new Date());
  pintarTema();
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
