import { config } from './config.js';
import { ChatStore } from './store.js';
import { adapter } from './adapter.js';

const THEME_KEY = 'chatframe.theme';
const store = new ChatStore();

const $ = (sel) => document.querySelector(sel);

const els = {
  app: $('.app'),
  auth: $('#authScreen'),
  authBrand: $('#authBrand'),
  authForm: $('#authForm'),
  authEmail: $('#authEmail'),
  authPassword: $('#authPassword'),
  authMsg: $('#authMsg'),
  loginBtn: $('#loginBtn'),
  signupBtn: $('#signupBtn'),
  brand: $('#brandName'),
  convList: $('#convList'),
  messages: $('#messages'),
  chatTitle: $('#chatTitle'),
  chatSub: $('#chatSub'),
  input: $('#input'),
  sendBtn: $('#sendBtn'),
  composer: $('#composer'),
  sidebar: $('#sidebar'),
  backdrop: $('#backdrop'),
  logoutBtn: $('#logoutBtn'),
};

let pendingConvId = null;
let abortController = null;

/* ---------- 渲染 ---------- */

function fmtTime(value) {
  return new Date(value).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function render(state) {
  const showApp = state.ready && Boolean(state.user);
  els.app.hidden = !showApp;
  els.auth.hidden = state.ready && Boolean(state.user);
  if (!showApp) return;

  renderConvList(state);
  renderMessages(state);

  const conv = state.conversations.find((c) => c.id === state.activeId);
  els.chatTitle.textContent = conv?.title ?? '新会话';
  els.chatSub.textContent = state.error
    ? `数据库错误：${state.error}`
    : (state.user.email ?? '已登录');
  syncSendState();
}

function renderConvList(state) {
  els.convList.replaceChildren();

  for (const conv of state.conversations) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'conv' + (conv.id === state.activeId ? ' is-active' : '');
    btn.dataset.id = conv.id;

    const title = document.createElement('div');
    title.className = 'conv__title';
    title.textContent = conv.title;

    const last = (state.messages[conv.id] || []).slice(-1)[0];
    const preview = document.createElement('div');
    preview.className = 'conv__preview';
    preview.textContent = last ? last.content : '暂无消息';

    btn.append(title, preview);
    els.convList.append(btn);
  }
}

function renderMessages(state) {
  const conv = state.conversations.find((c) => c.id === state.activeId);
  const messages = state.messages[state.activeId] || [];
  els.messages.replaceChildren();

  if (!conv) {
    appendEmpty('点击左上角 ＋ 新建会话');
  } else if (state.loadingMessages && messages.length === 0) {
    appendEmpty('加载中…');
  } else if (messages.length === 0) {
    appendEmpty('发一条消息，开始对话');
  } else {
    for (const msg of messages) {
      els.messages.append(createMessageEl(msg));
    }
  }

  if (pendingConvId && pendingConvId === state.activeId) {
    const row = document.createElement('div');
    row.className = 'msg msg--assistant';
    row.innerHTML =
      '<div class="msg__avatar">AI</div><div class="msg__body"><div class="msg__bubble typing"><span></span><span></span><span></span></div></div>';
    els.messages.append(row);
  }

  els.messages.scrollTop = els.messages.scrollHeight;
}

function appendEmpty(text) {
  const div = document.createElement('div');
  div.className = 'empty';
  div.textContent = text;
  els.messages.append(div);
}

function createMessageEl(msg) {
  const isUser = msg.role === 'user';

  const row = document.createElement('div');
  row.className = 'msg ' + (isUser ? 'msg--user' : 'msg--assistant');

  const avatar = document.createElement('div');
  avatar.className = 'msg__avatar';
  avatar.textContent = isUser ? '你' : config.botName.slice(0, 1);

  const body = document.createElement('div');
  body.className = 'msg__body';

  const bubble = document.createElement('div');
  bubble.className = 'msg__bubble';
  bubble.textContent = msg.content;

  const meta = document.createElement('div');
  meta.className = 'msg__meta';
  meta.textContent = fmtTime(msg.created_at);

  body.append(bubble, meta);
  row.append(avatar, body);
  return row;
}

/* ---------- 发送 ---------- */

async function handleSend() {
  const text = els.input.value.trim();
  const convId = store.state.activeId;
  if (!text || pendingConvId || !convId || !store.state.user) return;

  els.input.value = '';
  autoResize();
  syncSendState();

  const saved = await store.addMessage(convId, { role: 'user', content: text });
  if (!saved) return;

  pendingConvId = convId;
  abortController = new AbortController();
  render(store.state);

  try {
    const conv = store.state.conversations.find((c) => c.id === convId);
    const messages = store.state.messages[convId] || [];
    const reply = await adapter.send({
      conversation: conv,
      messages: messages.slice(),
      signal: abortController.signal,
    });
    if (reply && typeof reply.content === 'string' && reply.content) {
      await store.addMessage(convId, { role: 'assistant', content: reply.content });
    }
  } catch (err) {
    if (err?.name !== 'AbortError') {
      await store.addMessage(convId, {
        role: 'assistant',
        content: `请求失败：${err?.message || err}`,
      });
    }
  } finally {
    pendingConvId = null;
    abortController = null;
    render(store.state);
    els.input.focus();
  }
}

/* ---------- 登录 ---------- */

function setAuthMsg(text, isError = false) {
  els.authMsg.textContent = text;
  els.authMsg.classList.toggle('is-error', isError);
}

function setAuthBusy(busy) {
  els.loginBtn.disabled = busy;
  els.signupBtn.disabled = busy;
  els.authEmail.disabled = busy;
  els.authPassword.disabled = busy;
}

async function handleLogin(e) {
  e.preventDefault();
  const email = els.authEmail.value.trim();
  const password = els.authPassword.value;
  if (!email || !password) {
    setAuthMsg('请输入邮箱和密码', true);
    return;
  }

  setAuthBusy(true);
  setAuthMsg('登录中…');
  try {
    await store.signIn(email, password);
    els.authPassword.value = '';
    setAuthMsg('');
  } catch (err) {
    setAuthMsg(`登录失败：${err.message}`, true);
  } finally {
    setAuthBusy(false);
  }
}

function validatePassword(password) {
  if (password.length < 8) return '密码至少 8 位';
  if (!/[a-z]/.test(password)) return '密码需包含小写字母';
  if (!/[A-Z]/.test(password)) return '密码需包含大写字母';
  if (!/\d/.test(password)) return '密码需包含数字';
  return null;
}

async function handleSignup() {
  const email = els.authEmail.value.trim();
  const password = els.authPassword.value;
  if (!email) {
    setAuthMsg('请输入邮箱', true);
    return;
  }
  const passwordError = validatePassword(password);
  if (passwordError) {
    setAuthMsg(passwordError, true);
    return;
  }

  setAuthBusy(true);
  setAuthMsg('注册中…');
  try {
    const data = await store.signUp(email, password);
    if (data.session) {
      setAuthMsg('注册成功，已自动登录');
    } else {
      setAuthMsg('注册成功，请到邮箱点击确认链接后再登录');
    }
  } catch (err) {
    setAuthMsg(`注册失败：${err.message}`, true);
  } finally {
    setAuthBusy(false);
  }
}

/* ---------- 交互 ---------- */

function autoResize() {
  els.input.style.height = 'auto';
  els.input.style.height = Math.min(els.input.scrollHeight, 160) + 'px';
}

function syncSendState() {
  els.sendBtn.disabled =
    els.input.value.trim().length === 0 || pendingConvId !== null || !store.state.user;
}

function closeSidebar() {
  els.sidebar.classList.remove('is-open');
  els.backdrop.classList.remove('is-open');
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(THEME_KEY, theme);
}

function bindEvents() {
  els.authForm.addEventListener('submit', handleLogin);
  els.signupBtn.addEventListener('click', handleSignup);

  els.logoutBtn.addEventListener('click', async () => {
    abortController?.abort();
    pendingConvId = null;
    await store.signOut();
  });

  els.composer.addEventListener('submit', (e) => {
    e.preventDefault();
    handleSend();
  });

  els.input.addEventListener('input', () => {
    autoResize();
    syncSendState();
  });

  els.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      handleSend();
    }
  });

  document.querySelector('#newChatBtn').addEventListener('click', async () => {
    closeSidebar();
    await store.createConversation();
    els.input.focus();
  });

  document.querySelector('#deleteChatBtn').addEventListener('click', async () => {
    if (!store.state.activeId) return;
    abortController?.abort();
    pendingConvId = null;
    await store.deleteConversation(store.state.activeId);
  });

  document.querySelector('#clearBtn').addEventListener('click', async () => {
    abortController?.abort();
    pendingConvId = null;
    await store.clearAll();
  });

  document.querySelector('#themeBtn').addEventListener('click', () => {
    const current = document.documentElement.dataset.theme;
    applyTheme(current === 'dark' ? 'light' : 'dark');
  });

  els.convList.addEventListener('click', (e) => {
    const item = e.target.closest('.conv');
    if (!item) return;
    closeSidebar();
    store.selectConversation(item.dataset.id);
  });

  document.querySelector('#menuBtn').addEventListener('click', () => {
    els.sidebar.classList.add('is-open');
    els.backdrop.classList.add('is-open');
  });

  els.backdrop.addEventListener('click', closeSidebar);
}

/* ---------- 启动 ---------- */

async function init() {
  els.brand.textContent = config.appName;
  els.authBrand.textContent = config.appName;
  document.title = config.appName;

  const savedTheme = localStorage.getItem(THEME_KEY);
  const prefersDark = matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(savedTheme || (prefersDark ? 'dark' : 'light'));

  store.subscribe(render);
  bindEvents();
  autoResize();
  await store.init();
  render(store.state);
  els.input.focus();
}

init();
