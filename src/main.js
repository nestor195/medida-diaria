import { createClient } from '@aws-amplifygen3/backend-client-js';

const backendUrl = process.env.AMPLIFY_BACKEND_URL || '';
const publishableKey = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY || '';

const backend = createClient(backendUrl, publishableKey, { auth: { locale: 'es' } });

const el = (id) => document.getElementById(id);
const authCard = el('auth-card');
const appCard = el('app-card');
const authMsg = el('auth-msg');
const appMsg = el('app-msg');
const userBox = el('user-box');
const rows = el('rows');

function say(node, text, kind) {
  node.textContent = text || '';
  node.className = 'msg' + (kind ? ' ' + kind : '');
}

function showApp(email) {
  authCard.classList.add('hidden');
  appCard.classList.remove('hidden');
  userBox.classList.remove('hidden');
  el('user-email').textContent = email || '';
  loadTareas();
}

function showAuth() {
  appCard.classList.add('hidden');
  authCard.classList.remove('hidden');
  userBox.classList.add('hidden');
}

async function loadTareas() {
  const { data, error } = await backend
    .from('tareas')
    .select('id, texto, hecha, created_at')
    .order('created_at', { ascending: false });
  if (error) return say(appMsg, 'Error al leer: ' + (error.message || error.code), 'err');
  render(data || []);
}

function render(tareas) {
  rows.innerHTML = '';
  if (!tareas.length) {
    rows.innerHTML = '<tr><td colspan="4" class="small">Todavia no hay tareas. Agrega la primera.</td></tr>';
    return;
  }
  for (const t of tareas) {
    const tr = document.createElement('tr');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = !!t.hecha;
    check.addEventListener('change', () => toggle(t));
    const tdCheck = document.createElement('td');
    tdCheck.appendChild(check);
    const tdTexto = document.createElement('td');
    tdTexto.textContent = t.texto;
    if (t.hecha) tdTexto.className = 'done';
    const tdFecha = document.createElement('td');
    tdFecha.className = 'small';
    tdFecha.textContent = t.created_at ? new Date(t.created_at).toLocaleString('es-AR') : '';
    const tdBorrar = document.createElement('td');
    const del = document.createElement('button');
    del.className = 'ghost';
    del.textContent = 'Borrar';
    del.addEventListener('click', () => borrar(t.id));
    tdBorrar.appendChild(del);
    tr.append(tdCheck, tdTexto, tdFecha, tdBorrar);
    rows.appendChild(tr);
  }
}

async function toggle(t) {
  const { error } = await backend.from('tareas').update({ hecha: !t.hecha }).eq('id', t.id);
  if (error) say(appMsg, 'Error al actualizar: ' + (error.message || error.code), 'err');
  loadTareas();
}

async function borrar(id) {
  const { error } = await backend.from('tareas').delete().eq('id', id);
  if (error) say(appMsg, 'Error al borrar: ' + (error.message || error.code), 'err');
  loadTareas();
}

el('signup').addEventListener('click', async () => {
  const email = el('email').value.trim();
  const password = el('password').value;
  say(authMsg, 'Creando cuenta...');
  const { error } = await backend.auth.signUp.email({ email, password });
  if (error) return say(authMsg, 'No se pudo crear: ' + (error.code || error.message || 'error'), 'err');
  say(authMsg, 'Cuenta creada. Ya podés entrar con ese email y contraseña.', 'ok');
});

el('signin').addEventListener('click', async () => {
  const email = el('email').value.trim();
  const password = el('password').value;
  say(authMsg, 'Entrando...');
  const { error } = await backend.auth.signIn.email({ email, password });
  if (error) return say(authMsg, 'No se pudo entrar: ' + (error.code || error.message || 'error'), 'err');
  say(authMsg, '');
  const { data } = await backend.auth.getSession();
  showApp(data?.session?.user?.email || email);
});

el('signout').addEventListener('click', async () => {
  await backend.auth.signOut();
  showAuth();
});

el('add').addEventListener('click', async () => {
  const texto = el('texto').value.trim();
  if (!texto) return;
  const { error } = await backend.from('tareas').insert({ texto });
  if (error) return say(appMsg, 'Error al guardar: ' + (error.message || error.code), 'err');
  el('texto').value = '';
  say(appMsg, '');
  loadTareas();
});

el('texto').addEventListener('keydown', (e) => { if (e.key === 'Enter') el('add').click(); });

backend.auth.getSession().then(({ data }) => {
  if (data?.session) showApp(data.session.user?.email);
  else showAuth();
});
