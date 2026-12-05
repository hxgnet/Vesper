import { config } from './config.js';
import { RoomStore } from './store.js';

const THEME_KEY = 'vesper.theme';
const store = new RoomStore();

const $ = (sel) => document.querySelector(sel);

const els = {
  auth: $('#authScreen'),
  authBrand: $('#authBrand'),
  authForm: $('#authForm'),
  authEmail: $('#authEmail'),
  authPassword: $('#authPassword'),
  authMsg: $('#authMsg'),
  loginBtn: $('#loginBtn'),
  signupBtn: $('#signupBtn'),
  lobbyView: $('#lobbyView'),
  lobbyBrand: $('#lobbyBrand'),
  lobbyEmail: $('#lobbyEmail'),
  themeBtn: $('#themeBtn'),
  logoutBtn: $('#logoutBtn'),
  createForm: $('#createForm'),
  createMax: $('#createMax'),
  joinForm: $('#joinForm'),
  joinCode: $('#joinCode'),
  lobbyMsg: $('#lobbyMsg'),
  roomList: $('#roomList'),
  roomView: $('#roomView'),
  roomCode: $('#roomCode'),
  roomMeta: $('#roomMeta'),
  copyCodeBtn: $('#copyCodeBtn'),
  endRoomBtn: $('#endRoomBtn'),
  leaveRoomBtn: $('#leaveRoomBtn'),
  messages: $('#messages'),
  replyBar: $('#replyBar'),
  replyName: $('#replyName'),
  cancelReplyBtn: $('#cancelReplyBtn'),
  composer: $('#composer'),
  mentionBtn: $('#mentionBtn'),
  mentionPicker: $('#mentionPicker'),
  input: $('#input'),
  sendBtn: $('#sendBtn'),
};

let replyTarget = null;
let pendingMentions = [];
let lastRoomId = null;
let lastMessageCount = 0;
let lastNoticeAt = 0;
let uiLobbyMessage = { text: '', error: false };

/* ---------- 渲染 ---------- */

function fmtTime(value) {
  return new Date(value).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function render(state) {
  const loggedIn = state.ready && Boolean(state.user);
  els.auth.hidden = loggedIn;
  els.lobbyView.hidden = !loggedIn || Boolean(state.room);
  els.roomView.hidden = !loggedIn || !state.room;
  if (!loggedIn) return;

  els.lobbyEmail.textContent = state.user.email ?? '';

  if (state.room) {
    if (state.room.id !== lastRoomId) {
      lastRoomId = state.room.id;
      lastMessageCount = 0;
      pendingMentions = [];
      clearReply();
      closeMentionPicker();
      els.input.value = '';
      autoResize();
      els.input.focus();
    }
    renderRoom(state);
  } else {
    lastRoomId = null;
    renderLobby(state);
  }
}

function renderLobby(state) {
  const message = state.error || uiLobbyMessage.text;
  els.lobbyMsg.textContent = message;
  els.lobbyMsg.classList.toggle('is-error', Boolean(state.error) || uiLobbyMessage.error);

  els.roomList.replaceChildren();

  if (!state.rooms.length) {
    const p = document.createElement('p');
    p.className = 'rooms__empty';
    p.textContent = '暂无进行中的聊天，创建或加入一个吧。';
    els.roomList.append(p);
    return;
  }

  const title = document.createElement('h3');
  title.className = 'rooms__title';
  title.textContent = '进行中的聊天';
  els.roomList.append(title);

  for (const room of state.rooms) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'room-item';
    btn.dataset.id = room.id;

    const code = document.createElement('span');
    code.className = 'room-item__code';
    code.textContent = room.code;

    const meta = document.createElement('span');
    meta.className = 'room-item__meta';
    meta.textContent = `${room.owner_id === state.user.id ? '我创建的' : '已加入'} · 上限 ${room.max_members} 人`;

    const enter = document.createElement('span');
    enter.className = 'room-item__enter';
    enter.textContent = '进入';

    btn.append(code, meta, enter);
    els.roomList.append(btn);
  }
}

function renderRoom(state) {
  const room = state.room;
  const isOwner = room.owner_id === state.user.id;
  els.roomCode.textContent = room.code;
  els.roomMeta.textContent =
    `${state.members.length}/${room.max_members} 人` +
    (isOwner ? ' · 你是创建者' : '') +
    (state.error ? ` · ${state.error}` : '');
  els.endRoomBtn.hidden = !isOwner;
  renderMessages(state);
  syncSendState();
}

function renderMessages(state) {
  const nearBottom =
    els.messages.scrollHeight - els.messages.scrollTop - els.messages.clientHeight < 80;
  const prevScroll = els.messages.scrollTop;
  const grew = state.messages.length > lastMessageCount;
  lastMessageCount = state.messages.length;

  els.messages.replaceChildren();

  if (!state.messages.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = '还没有消息，发一条开始聊天';
    els.messages.append(empty);
  } else {
    for (const msg of state.messages) {
      els.messages.append(createMessageEl(state, msg));
    }
  }

  if (grew || nearBottom) {
    els.messages.scrollTop = els.messages.scrollHeight;
  } else {
    els.messages.scrollTop = prevScroll;
  }
}

function nameOf(state, userId) {
  if (userId === state.user.id) return '你';
  const member = state.members.find((m) => m.user_id === userId);
  return member?.display_name || '用户';
}

function memberInitial(state, userId) {
  const member = state.members.find((m) => m.user_id === userId);
  return (member?.display_name || '用').slice(0, 1).toUpperCase();
}

function createMessageEl(state, msg) {
  if (msg.kind === 'screenshot') {
    const notice = document.createElement('div');
    notice.className = 'notice';
    notice.textContent = `${nameOf(state, msg.user_id)} ${msg.content}`;
    return notice;
  }

  const isSelf = msg.user_id === state.user.id;
  const row = document.createElement('div');
  row.className = 'msg ' + (isSelf ? 'msg--user' : 'msg--assistant');
  if (!isSelf && Array.isArray(msg.mentions) && msg.mentions.includes(state.user.id)) {
    row.classList.add('msg--mentioned');
  }

  const avatar = document.createElement('div');
  avatar.className = 'msg__avatar';
  avatar.textContent = memberInitial(state, msg.user_id);

  const body = document.createElement('div');
  body.className = 'msg__body';

  const name = document.createElement('div');
  name.className = 'msg__name';
  name.textContent = nameOf(state, msg.user_id);
  body.append(name);

  if (msg.reply_to) {
    const original = state.messages.find((m) => m.id === msg.reply_to);
    if (original) {
      const quote = document.createElement('div');
      quote.className = 'msg__quote';
      quote.textContent = `回复 ${nameOf(state, original.user_id)}：${original.content.slice(0, 80)}`;
      body.append(quote);
    }
  }

  const bubble = document.createElement('div');
  bubble.className = 'msg__bubble';
  bubble.textContent = msg.content;

  const meta = document.createElement('div');
  meta.className = 'msg__meta';
  const time = document.createElement('span');
  time.textContent = fmtTime(msg.created_at);
  const replyBtn = document.createElement('button');
  replyBtn.type = 'button';
  replyBtn.className = 'msg__reply';
  replyBtn.dataset.id = msg.id;
  replyBtn.textContent = '回复';
  meta.append(time, replyBtn);

  body.append(bubble, meta);
  row.append(avatar, body);
  return row;
}

/* ---------- 发送与引用 ---------- */

function setReply(msg) {
  replyTarget = msg;
  els.replyName.textContent = nameOf(store.state, msg.user_id);
  els.replyBar.hidden = false;
  els.input.focus();
}

function clearReply() {
  replyTarget = null;
  els.replyBar.hidden = true;
  els.replyName.textContent = '';
}

async function sendCurrent() {
  const text = els.input.value.trim();
  if (!text || !store.state.room) return;

  const payload = {
    content: text,
    replyTo: replyTarget?.id ?? null,
    mentions: pendingMentions.slice(),
  };

  els.input.value = '';
  autoResize();
  clearReply();
  pendingMentions = [];
  syncSendState();

  const saved = await store.sendMessage(payload);
  if (!saved) {
    els.input.value = text;
    autoResize();
    syncSendState();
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

function validatePassword(password) {
  if (password.length < 8) return '密码至少 8 位';
  if (!/[a-z]/.test(password)) return '密码需包含小写字母';
  if (!/[A-Z]/.test(password)) return '密码需包含大写字母';
  if (!/\d/.test(password)) return '密码需包含数字';
  return null;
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

/* ---------- 房间操作 ---------- */

function friendlyError(err) {
  const message = err?.message || String(err);
  const map = {
    ROOM_NOT_FOUND: '找不到这个聊天 ID',
    ROOM_FULL: '聊天人数已满',
    NOT_MEMBER: '你已不在这个聊天中',
    NOT_OWNER: '只有创建者可以结束聊天',
    NOT_AUTHENTICATED: '登录状态已失效，请重新登录',
  };
  for (const key of Object.keys(map)) {
    if (message.includes(key)) return map[key];
  }
  return message;
}

async function handleCreate(e) {
  e.preventDefault();
  const max = Math.max(2, Math.min(50, Number(els.createMax.value) || 2));
  uiLobbyMessage = { text: '创建中…', error: false };
  render(store.state);
  try {
    await store.createRoom(max);
    uiLobbyMessage = { text: '', error: false };
  } catch (err) {
    uiLobbyMessage = { text: friendlyError(err), error: true };
    render(store.state);
  }
}

async function handleJoin(e) {
  e.preventDefault();
  const code = els.joinCode.value.trim().toUpperCase();
  if (!code) {
    uiLobbyMessage = { text: '请输入聊天 ID', error: true };
    render(store.state);
    return;
  }
  uiLobbyMessage = { text: '加入中…', error: false };
  render(store.state);
  try {
    await store.joinRoom(code);
    els.joinCode.value = '';
    uiLobbyMessage = { text: '', error: false };
  } catch (err) {
    uiLobbyMessage = { text: friendlyError(err), error: true };
    render(store.state);
  }
}

async function handleLeave() {
  if (
    !confirm('退出后，你发的消息以及引用、@ 你的消息会被删除，且不可恢复。确定退出？')
  ) {
    return;
  }
  try {
    await store.leaveRoom();
    uiLobbyMessage = { text: '已退出聊天，相关消息已删除', error: false };
  } catch (err) {
    uiLobbyMessage = { text: friendlyError(err), error: true };
  }
  render(store.state);
}

async function handleEnd() {
  if (!confirm('结束聊天会删除全部消息和成员，所有人都会退出。确定结束？')) return;
  try {
    await store.endRoom();
    uiLobbyMessage = { text: '聊天已结束，所有内容已删除', error: false };
  } catch (err) {
    uiLobbyMessage = { text: friendlyError(err), error: true };
  }
  render(store.state);
}

/* ---------- 提及 ---------- */

function toggleMentionPicker() {
  if (!els.mentionPicker.hidden) {
    closeMentionPicker();
    return;
  }

  const state = store.state;
  const others = state.members.filter((m) => m.user_id !== state.user.id);
  if (!others.length) return;

  els.mentionPicker.replaceChildren();
  for (const member of others) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'picker__item';
    btn.textContent = '@' + member.display_name;
    btn.addEventListener('click', () => insertMention(member));
    els.mentionPicker.append(btn);
  }
  els.mentionPicker.hidden = false;
}

function closeMentionPicker() {
  els.mentionPicker.hidden = true;
}

function insertMention(member) {
  const token = '@' + member.display_name + ' ';
  const input = els.input;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? start;
  input.value = input.value.slice(0, start) + token + input.value.slice(end);
  const pos = start + token.length;
  input.focus();
  input.selectionStart = input.selectionEnd = pos;
  if (!pendingMentions.includes(member.user_id)) {
    pendingMentions.push(member.user_id);
  }
  closeMentionPicker();
  autoResize();
  syncSendState();
}

/* ---------- 截屏提示 ---------- */

function maybeNotifyScreenshot(text) {
  if (!store.state.room) return;
  const now = Date.now();
  if (now - lastNoticeAt < 60000) return;
  lastNoticeAt = now;
  store.sendMessage({ content: text, kind: 'screenshot' });
}

/* ---------- 交互 ---------- */

function autoResize() {
  els.input.style.height = 'auto';
  els.input.style.height = Math.min(els.input.scrollHeight, 160) + 'px';
}

function syncSendState() {
  els.sendBtn.disabled =
    els.input.value.trim().length === 0 || !store.state.user || !store.state.room;
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(THEME_KEY, theme);
}

function bindEvents() {
  els.authForm.addEventListener('submit', handleLogin);
  els.signupBtn.addEventListener('click', handleSignup);
  els.logoutBtn.addEventListener('click', () => store.signOut());
  els.themeBtn.addEventListener('click', () => {
    const current = document.documentElement.dataset.theme;
    applyTheme(current === 'dark' ? 'light' : 'dark');
  });

  els.createForm.addEventListener('submit', handleCreate);
  els.joinForm.addEventListener('submit', handleJoin);

  els.roomList.addEventListener('click', async (e) => {
    const item = e.target.closest('.room-item');
    if (!item) return;
    const room = store.state.rooms.find((r) => r.id === item.dataset.id);
    if (room) await store.enterRoom(room);
  });

  els.copyCodeBtn.addEventListener('click', async () => {
    const code = store.state.room?.code;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      const old = els.copyCodeBtn.textContent;
      els.copyCodeBtn.textContent = '已复制';
      setTimeout(() => {
        els.copyCodeBtn.textContent = old;
      }, 1200);
    } catch {
      els.roomMeta.textContent = `聊天 ID：${code}`;
    }
  });

  els.leaveRoomBtn.addEventListener('click', handleLeave);
  els.endRoomBtn.addEventListener('click', handleEnd);

  els.composer.addEventListener('submit', (e) => {
    e.preventDefault();
    sendCurrent();
  });

  els.input.addEventListener('input', () => {
    autoResize();
    syncSendState();
  });

  els.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendCurrent();
    }
  });

  els.messages.addEventListener('click', (e) => {
    const btn = e.target.closest('.msg__reply');
    if (!btn) return;
    const msg = store.state.messages.find((m) => m.id === btn.dataset.id);
    if (msg) setReply(msg);
  });

  els.cancelReplyBtn.addEventListener('click', clearReply);

  els.mentionBtn.addEventListener('click', toggleMentionPicker);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'PrintScreen') {
      maybeNotifyScreenshot('可能进行了截屏');
    }
  });

  document.addEventListener('visibilitychange', () => {
    document.body.classList.toggle('is-away', document.hidden);
    if (document.hidden) maybeNotifyScreenshot('切出页面，可能进行了截屏');
  });

  window.addEventListener('blur', () => document.body.classList.add('is-away'));
  window.addEventListener('focus', () => document.body.classList.remove('is-away'));
}

/* ---------- 启动 ---------- */

async function init() {
  els.authBrand.textContent = config.appName;
  els.lobbyBrand.textContent = config.appName;
  document.title = config.appName;

  const savedTheme = localStorage.getItem(THEME_KEY);
  const prefersDark = matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(savedTheme || (prefersDark ? 'dark' : 'light'));

  store.subscribe(render);
  bindEvents();
  autoResize();
  await store.init();
  render(store.state);
}

init();
