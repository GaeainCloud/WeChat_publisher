const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const formatDate = value => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—';
let csrf = null, authenticated = false, setupRequired = false, toastTimer;
let setupToken = '';
function readSetupLink() {
  const token = new URLSearchParams(location.hash.slice(1)).get('setup');
  if (!token) return false;
  setupToken = token;
  history.replaceState(null, '', location.pathname + location.search);
  return true;
}
readSetupLink();
const views = { 'wechat-accounts': '公众号接入', 'wechat-deliveries': '入库记录' };
const currentView = () => Object.hasOwn(views, location.hash.slice(1)) ? location.hash.slice(1) : 'wechat-accounts';

function toast(message) {
  const node = $('#toast'); node.textContent = message; node.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => node.classList.remove('show'), 3500);
}
function showLogin(setup = false, allowed = true) {
  authenticated = false; csrf = null; setupRequired = setup;
  $$('dialog[open]').forEach(dialog => dialog.close());
  window.WechatAdmin.clear();
  $('#admin-shell').hidden = true; $('#login-screen').hidden = false;
  $('#confirm-password-field').hidden = !setup;
  $('#setup-intro').hidden = !setup;
  const form = $('#login-form'); form.reset();
  form.elements.confirmPassword.required = setup;
  form.elements.password.disabled = setup && !allowed;
  form.elements.confirmPassword.disabled = setup && !allowed;
  form.elements.password.minLength = setup ? 12 : 1;
  form.elements.password.autocomplete = setup ? 'new-password' : 'current-password';
  form.elements.password.placeholder = setup ? '至少 12 个字符' : '输入管理员密码';
  $('#login-submit').textContent = setup ? '创建管理员密码' : '登录';
  $('#login-submit').disabled = setup && !allowed;
  $('#login-error').textContent = setup && !allowed ? '请使用首次启动日志中的初始化链接打开此页面。' : '';
}
async function api(path, options = {}) {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (csrf) headers.set('X-CSRF-Token', csrf);
  if (setupToken && ['/api/session', '/api/setup'].includes(path)) headers.set('X-Setup-Token', setupToken);
  const response = await fetch(path, { ...options, headers });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && !['/api/login', '/api/session'].includes(path)) showLogin();
    throw new Error(data.error || '请求失败');
  }
  return data;
}
async function refresh() {
  if (!authenticated) return;
  const view = currentView();
  $('#page-title').textContent = views[view];
  $$('[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  $$('.view').forEach(section => section.classList.toggle('active', section.id === `view-${view}`));
  if (view === 'wechat-accounts') await window.WechatAdmin.loadAccounts();
  else await window.WechatAdmin.loadDeliveries();
}
async function enterWorkspace(token) {
  csrf = token; authenticated = true; setupToken = '';
  $('#login-form').reset(); $('#login-screen').hidden = true; $('#admin-shell').hidden = false;
  await refresh();
}
window.WechatAdmin.init({ api, toast, esc, formatDate });
$$('[data-close]').forEach(button => button.addEventListener('click', () => document.getElementById(button.dataset.close).close()));
$$('[data-view]').forEach(button => button.addEventListener('click', () => {
  if (currentView() === button.dataset.view) void refresh();
  else location.hash = button.dataset.view;
}));
window.addEventListener('hashchange', () => { if (readSetupLink()) void boot(); else void refresh(); });
$('#refresh').addEventListener('click', () => void refresh());
$('#login-form').addEventListener('submit', async event => {
  event.preventDefault(); const button = $('#login-submit'); button.disabled = true;
  const values = Object.fromEntries(new FormData(event.currentTarget));
  try {
    const session = await api(setupRequired ? '/api/setup' : '/api/login', { method: 'POST', body: JSON.stringify(values) });
    await enterWorkspace(session.csrf);
  } catch (error) { $('#login-error').textContent = error.message; }
  finally { button.disabled = false; }
});
$('#logout').addEventListener('click', async event => {
  event.currentTarget.disabled = true;
  try { await api('/api/logout', { method: 'POST', body: '{}' }); showLogin(); }
  catch (error) { toast(error.message); }
  finally { $('#logout').disabled = false; }
});
$('#password-settings').addEventListener('click', () => {
  $('#password-form').reset(); $('#password-error').textContent = ''; $('#password-dialog').showModal();
});
$('#password-dialog').addEventListener('close', () => $('#password-form').reset());
$('#password-form').addEventListener('submit', async event => {
  event.preventDefault(); const button = event.currentTarget.querySelector('[type=submit]'); button.disabled = true;
  const values = Object.fromEntries(new FormData(event.currentTarget));
  try {
    if (values.password !== values.confirmPassword) throw new Error('两次输入的新密码不一致');
    const result = await api('/api/password', { method: 'POST', body: JSON.stringify(values) });
    csrf = result.csrf; $('#password-dialog').close(); toast('管理员密码已更新');
  } catch (error) { $('#password-error').textContent = error.message; }
  finally { button.disabled = false; }
});
setInterval(() => {
  if (authenticated && !document.hidden && !document.querySelector('dialog[open]') && currentView() === 'wechat-deliveries') void window.WechatAdmin.loadDeliveries();
}, 15000);
async function boot() {
  try {
    const session = await api('/api/session');
    if (session.authenticated) await enterWorkspace(session.csrf);
    else showLogin(session.setupRequired, session.setupAllowed);
  } catch (error) { $('#login-error').textContent = `${error.message}，请刷新页面重试`; }
}
void boot();
