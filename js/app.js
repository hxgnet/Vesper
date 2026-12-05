import { config } from './config.js';
import { Store } from './store.js';
import { adapter } from './adapter.js';

const THEME_KEY = 'chatframe.theme';

const store = new Store({ key: config.storageKey, welcome: config.welcome });

const els = {
  brand: document.querySelector('#brandName'),
  convList: document.querySelector('#convList'),
  messages: document.querySelector('#messages'),
  chatTitle: document.querySelector('#chatTitle'),
  chatSub: document.querySelector('#chatSub'),
  input: document.querySelector('#input'),
  sendBtn: document.querySelector('#sendBtn'),
  composer: document.querySelector('#composer'),
  sidebar: document.querySelector('#sidebar'),
  backdrop: document.querySelector('#backdrop'),
};

let pendingConvId = null;
let abortController = null;

/* ---------- 渲染 ---------- */

function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function render(state) {
  renderConvList(state);
  renderMessages(state);
  els.chatTitle.textContent = store.active?.title ?? '新会话';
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

    const last = conv.messages[conv.messages.length - 1];
    const preview = document.createElement('div');
    preview.className = 'conv__preview';
    preview.textContent = last ? last.content : '暂无消息';

    btn.append(title, preview);
    els.convList.append(btn);
  }
}

function renderMessages(state) {
  const conv = store.active;
  els.messages.replaceChildren();

  if (!conv || conv.messages.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = '发一条消息，开始对话';
    els.messages.append(empty);
  } else {
    for (const msg of conv.messages) {
      els.messages.append(createMessageEl(msg));
    }
  }

  if (pendingConvId && conv && pendingConvId === conv.id) {
    const row = document.createElement('div');
    row.className = 'msg msg--assistant';
    row.innerHTML =
      '<div class="msg__avatar">AI</div><div class="msg__body"><div class="msg__bubble typing"><span></span><span></span><span></span></div></div>';
    els.messages.append(row);
  }

  els.messages.scrollTop = els.messages.scrollHeight;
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
  meta.textContent = fmtTime(msg.ts);

  body.append(bubble, meta);
  row.append(avatar, body);
  return row;
}

/* ---------- 发送 ---------- */

async function handleSend() {
  const text = els.input.value.trim();
  if (!text || pendingConvId) return;

  const convId = store.state.activeId;
  els.input.value = '';
  autoResize();
  syncSendState();

  store.addMessage(convId, { role: 'user', content: text });

  pendingConvId = convId;
  abortController = new AbortController();
  render(store.state);

  try {
    const conv = store.state.conversations.find((c) => c.id === convId);
    const reply = await adapter.send({
      conversation: conv,
      messages: conv.messages.slice(),
      signal: abortController.signal,
    });
    if (reply && typeof reply.content === 'string' && reply.content) {
      store.addMessage(convId, { role: 'assistant', content: reply.content });
    }
  } catch (err) {
    if (err?.name !== 'AbortError') {
      store.addMessage(convId, {
        role: 'assistant',
        content: `请求失败：${err?.message || err}`,
      });
    }
  } finally {
    pendingConvId = null;
    abortController = null;
    render(store.state);
    syncSendState();
    els.input.focus();
  }
}

/* ---------- 交互 ---------- */

function autoResize() {
  els.input.style.height = 'auto';
  els.input.style.height = Math.min(els.input.scrollHeight, 160) + 'px';
}

function syncSendState() {
  els.sendBtn.disabled = els.input.value.trim().length === 0 || pendingConvId !== null;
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

  document.querySelector('#newChatBtn').addEventListener('click', () => {
    store.createConversation();
    closeSidebar();
    els.input.focus();
  });

  document.querySelector('#deleteChatBtn').addEventListener('click', () => {
    if (!store.state.activeId) return;
    abortController?.abort();
    pendingConvId = null;
    store.deleteConversation(store.state.activeId);
  });

  document.querySelector('#clearBtn').addEventListener('click', () => {
    abortController?.abort();
    pendingConvId = null;
    store.clearAll();
  });

  document.querySelector('#themeBtn').addEventListener('click', () => {
    const current = document.documentElement.dataset.theme;
    applyTheme(current === 'dark' ? 'light' : 'dark');
  });

  els.convList.addEventListener('click', (e) => {
    const item = e.target.closest('.conv');
    if (!item) return;
    store.selectConversation(item.dataset.id);
    closeSidebar();
  });

  document.querySelector('#menuBtn').addEventListener('click', () => {
    els.sidebar.classList.add('is-open');
    els.backdrop.classList.add('is-open');
  });

  els.backdrop.addEventListener('click', closeSidebar);
}

/* ---------- 启动 ---------- */

function init() {
  els.brand.textContent = config.appName;
  document.title = config.appName;
  els.chatSub.textContent = '本地演示 · 未接入模型';

  const savedTheme = localStorage.getItem(THEME_KEY);
  const prefersDark = matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(savedTheme || (prefersDark ? 'dark' : 'light'));

  store.subscribe(render);
  render(store.state);
  bindEvents();
  autoResize();
  syncSendState();
  els.input.focus();
}

init();
