import { config } from './config.js?v=20261206b';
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
  createTtl: $('#createTtl'),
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
  attachBtn: $('#attachBtn'),
  attachMenu: $('#attachMenu'),
  imageInput: $('#imageInput'),
  fileInput: $('#fileInput'),
  viewer: $('#viewer'),
  viewerBody: $('#viewerBody'),
  viewerHead: $('#viewerHead'),
  viewerHint: $('#viewerHint'),
  viewerClose: $('#viewerClose'),
  input: $('#input'),
  sendBtn: $('#sendBtn'),
  downApkAuth: $('#downApkAuth'),
  downWebAuth: $('#downWebAuth'),
  downApkLobby: $('#downApkLobby'),
  downWebLobby: $('#downWebLobby'),
};

const VERSION_KEY = 'vesper.version';

let replyTarget = null;
let pendingMentions = [];
let lastRoomId = null;
let lastMessageCount = 0;
let lastNoticeAt = 0;
let uiLobbyMessage = { text: '', error: false };
const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const consuming = new Set();
let toastTimer = null;
let viewerObjectUrl = null;
let pendingUploadKind = 'image';

/* ---------- 渲染 ---------- */

function fmtTime(value) {
  return new Date(value).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtDateTime(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function render(state) {
  const loggedIn = state.ready && Boolean(state.user);
  els.auth.hidden = loggedIn;
  els.lobbyView.hidden = !loggedIn || Boolean(state.room);
  els.roomView.hidden = !loggedIn || !state.room;
  if (!loggedIn) {
    closeViewer();
    els.attachMenu.hidden = true;
    return;
  }

  els.lobbyEmail.textContent = state.user.email ?? '';

  if (state.room) {
    if (state.room.id !== lastRoomId) {
      lastRoomId = state.room.id;
      lastMessageCount = 0;
      pendingMentions = [];
      clearReply();
      closeMentionPicker();
      closeViewer();
      els.attachMenu.hidden = true;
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
    meta.textContent =
      `${room.owner_id === state.user.id ? '我创建的' : '已加入'} · 上限 ${room.max_members} 人` +
      (room.expires_at ? ` · 有效至 ${fmtDateTime(room.expires_at)}` : '');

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
    (room.expires_at ? ` · 有效至 ${fmtDateTime(room.expires_at)}` : '') +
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

function createReadStatus(state, msg) {
  if (!Array.isArray(state.members) || state.members.length < 2) return null;

  const isSelf = msg.user_id === state.user.id;
  const created = new Date(msg.created_at).getTime();
  const readers = state.members.filter(
    (m) =>
      m.user_id !== msg.user_id &&
      m.last_read_at &&
      new Date(m.last_read_at).getTime() >= created
  );

  if (!readers.length && !isSelf) return null;

  const el = document.createElement('span');
  el.className = 'msg__read';

  if (!readers.length) {
    el.textContent = '未读';
    el.classList.add('msg__read--unread');
    return el;
  }

  const names = readers.map((m) => m.display_name || '用户');
  if (state.members.length > 2) {
    const shown = names.slice(0, 3).join('、');
    el.textContent = `已读 ${readers.length} 人 · ${shown}${names.length > 3 ? ' 等' : ''}`;
  } else {
    el.textContent = '已读';
  }
  el.title = `已读：${names.join('、')}`;
  return el;
}

/* ---------- 阅后即焚媒体 ---------- */

function isMediaKind(kind) {
  return ['image', 'file', 'link', 'image_keep', 'file_keep', 'link_keep'].includes(kind);
}

function isKeepKind(kind) {
  return kind.endsWith('_keep');
}

function mediaLabel(msg) {
  if (msg.kind.startsWith('image')) return '图片';
  if (msg.kind.startsWith('file')) return '文件';
  if (msg.kind.startsWith('link')) return '链接';
  return '内容';
}

function previewOf(msg) {
  if (!msg) return '';
  if (isMediaKind(msg.kind)) {
    return `[${mediaLabel(msg)}] ${msg.content.slice(0, 60)}`;
  }
  return msg.content.slice(0, 80);
}

function fmtSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function linkHost(url) {
  try {
    return new URL(url).host;
  } catch {
    return '链接';
  }
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error || new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

async function prepareImage(file) {
  if (!file.type.startsWith('image/')) throw new Error('请选择图片文件');
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') return file;
  try {
    const bitmap = await createImageBitmap(file);
    const max = 1600;
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    bitmap.close?.();
    if (!blob) return file;
    const name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
    return new File([blob], name, { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

async function sendMediaFile(file, kind) {
  if (!store.state.room) return;
  if (file.size > MAX_MEDIA_BYTES) {
    toast('文件不能超过 25MB');
    return;
  }

  const keep = isKeepKind(kind);
  let prepared = file;
  if (kind.startsWith('image')) prepared = await prepareImage(file);
  if (prepared.size > MAX_MEDIA_BYTES) {
    toast('图片压缩后仍超过 25MB，请换一张');
    return;
  }

  toast('正在上传…');
  try {
    const base64 = await fileToBase64(prepared);
    await store.sendMedia({
      kind,
      fileName: prepared.name || (kind.startsWith('image') ? 'image.jpg' : '文件'),
      mime: prepared.type || 'application/octet-stream',
      base64,
      replyTo: replyTarget?.id ?? null,
      mentions: pendingMentions.slice(),
    });
    clearReply();
    pendingMentions = [];
    syncSendState();
    toast(keep ? '已发送，内容会长期保留' : '已发送，打开一次后自动销毁');
  } catch (err) {
    toast(friendlyError(err));
  }
}

async function sendLinkFromPrompt(persist = false) {
  if (!store.state.room) return;
  const url = prompt(
    persist ? '粘贴视频或网页链接（长期有效）' : '粘贴视频或网页链接（仅可查看一次）'
  );
  if (!url) return;

  const payload = {
    url: url.trim(),
    replyTo: replyTarget?.id ?? null,
    mentions: pendingMentions.slice(),
  };

  try {
    if (persist) await store.sendPersistentLink(payload);
    else await store.sendLink(payload);
    clearReply();
    pendingMentions = [];
    syncSendState();
    toast(persist ? '链接已发送，长期有效' : '链接已发送，打开一次后自动销毁');
  } catch (err) {
    toast(friendlyError(err));
  }
}

async function openMedia(msg) {
  if (!msg || consuming.has(msg.id)) return;
  const keep = isKeepKind(msg.kind);
  if (!keep && !confirm('打开后内容会立即销毁，且只能查看一次。确定打开？')) return;

  consuming.add(msg.id);
  try {
    const data = keep
      ? await store.fetchMedia(msg.id)
      : await store.consumeMessage(msg.id);
    showViewer(data, !keep);
  } catch (err) {
    toast(friendlyError(err));
  } finally {
    consuming.delete(msg.id);
  }
}

function showViewer(data, ephemeral) {
  closeViewer();
  if (!data) return;

  els.viewerHead.textContent = ephemeral ? '阅后即焚 · 仅可查看一次' : '媒体内容 · 长期有效';
  els.viewerHead.classList.toggle('viewer__head--keep', !ephemeral);
  els.viewerHint.textContent = ephemeral
    ? '内容已从服务器删除，关闭后无法再次查看。'
    : '内容会保留在聊天中，关闭后可以再次打开。';

  const body = els.viewerBody;
  body.replaceChildren();

  if (data.kind === 'link') {
    const a = document.createElement('a');
    a.className = 'send-btn viewer__action';
    a.href = data.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = '打开链接';
    a.addEventListener('click', closeViewer);
    body.append(a);
  } else if (data.kind.startsWith('image')) {
    const img = document.createElement('img');
    img.className = 'viewer__media';
    img.alt = data.file_name || '图片';
    img.src = `data:${data.mime};base64,${data.data}`;
    body.append(img);
  } else {
    const name = document.createElement('div');
    name.className = 'viewer__file';
    name.textContent = `${data.file_name} · ${fmtSize(data.size)}`;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'send-btn viewer__action';
    btn.textContent = '下载文件';
    btn.addEventListener('click', () => {
      const bytes = Uint8Array.from(atob(data.data), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: data.mime || 'application/octet-stream' });
      viewerObjectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = viewerObjectUrl;
      a.download = data.file_name || '文件';
      a.click();
      btn.disabled = true;
      btn.textContent = '已下载';
    });

    body.append(name, btn);
  }

  els.viewer.hidden = false;
}

function closeViewer() {
  els.viewer.hidden = true;
  els.viewerBody.replaceChildren();
  if (viewerObjectUrl) {
    URL.revokeObjectURL(viewerObjectUrl);
    viewerObjectUrl = null;
  }
}

function toast(text) {
  let el = document.querySelector('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    document.body.append(el);
  }
  el.textContent = text;
  el.classList.add('toast--show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('toast--show'), 2600);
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
      quote.textContent = `回复 ${nameOf(state, original.user_id)}：${previewOf(original)}`;
      body.append(quote);
    }
  }

  let bubble;
  if (msg.kind === 'link_keep') {
    bubble = document.createElement('div');
    bubble.className = 'msg__bubble';
    const a = document.createElement('a');
    a.className = 'msg__link';
    a.href = msg.content;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = msg.content;
    bubble.append(a);
  } else if (isMediaKind(msg.kind)) {
    bubble = document.createElement('button');
    bubble.type = 'button';
    bubble.className = 'msg__bubble msg__media';
    bubble.dataset.mediaId = msg.id;

    const title = document.createElement('span');
    title.className = 'msg__media-title';
    title.textContent = msg.kind.startsWith('image')
      ? '图片'
      : msg.kind.startsWith('file')
        ? '文件'
        : '视频链接';

    const sub = document.createElement('span');
    sub.className = 'msg__media-sub';
    sub.textContent = msg.kind.startsWith('link') ? linkHost(msg.content) : msg.content;

    const tip = document.createElement('span');
    tip.className = 'msg__media-tip';
    tip.textContent = isKeepKind(msg.kind) ? '点击查看 · 长期有效' : '点击查看 · 仅一次';

    bubble.append(title, sub, tip);
  } else {
    bubble = document.createElement('div');
    bubble.className = 'msg__bubble';
    bubble.textContent = msg.content;
  }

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
  const readEl = createReadStatus(state, msg);
  if (readEl) meta.append(readEl);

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
    MESSAGE_GONE: '内容已被查看并销毁',
    FILE_TOO_LARGE: '文件不能超过 25MB',
    EMPTY_FILE: '文件为空',
    INVALID_URL: '链接必须以 http:// 或 https:// 开头',
    INVALID_KIND: '不支持的消息类型',
    INVALID_REPLY: '引用的消息已失效',
    NOT_PERSISTENT: '该内容不是长期媒体',
    NOT_CONSUMABLE: '该内容不支持直接打开',
  };
  for (const key of Object.keys(map)) {
    if (message.includes(key)) return map[key];
  }
  return message;
}

async function handleCreate(e) {
  e.preventDefault();
  const max = Math.max(2, Math.min(50, Number(els.createMax.value) || 2));
  const ttl = Math.max(1, Math.min(720, Number(els.createTtl.value) || 24));
  uiLobbyMessage = { text: '创建中…', error: false };
  render(store.state);
  try {
    await store.createRoom(max, ttl);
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
    const media = e.target.closest('.msg__media');
    if (media) {
      const msg = store.state.messages.find((m) => m.id === media.dataset.mediaId);
      if (msg) openMedia(msg);
      return;
    }

    const btn = e.target.closest('.msg__reply');
    if (!btn) return;
    const msg = store.state.messages.find((m) => m.id === btn.dataset.id);
    if (msg) setReply(msg);
  });

  els.cancelReplyBtn.addEventListener('click', clearReply);

  els.mentionBtn.addEventListener('click', toggleMentionPicker);

  els.attachBtn.addEventListener('click', () => {
    closeMentionPicker();
    els.attachMenu.hidden = !els.attachMenu.hidden;
  });

  els.attachMenu.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    els.attachMenu.hidden = true;
    const action = btn.dataset.action;
    if (action.startsWith('image')) {
      pendingUploadKind = action;
      els.imageInput.click();
    } else if (action.startsWith('file')) {
      pendingUploadKind = action;
      els.fileInput.click();
    } else if (action === 'link') {
      sendLinkFromPrompt(false);
    } else if (action === 'link_keep') {
      sendLinkFromPrompt(true);
    }
  });

  els.imageInput.addEventListener('change', () => {
    const file = els.imageInput.files?.[0];
    els.imageInput.value = '';
    if (file) sendMediaFile(file, pendingUploadKind);
  });

  els.fileInput.addEventListener('change', () => {
    const file = els.fileInput.files?.[0];
    els.fileInput.value = '';
    if (file) sendMediaFile(file, pendingUploadKind);
  });

  els.viewerClose.addEventListener('click', closeViewer);
  els.viewer.addEventListener('click', (e) => {
    if (e.target === els.viewer) closeViewer();
  });

  document.addEventListener('click', (e) => {
    if (
      !els.attachMenu.hidden &&
      !e.target.closest('#attachMenu') &&
      !e.target.closest('#attachBtn')
    ) {
      els.attachMenu.hidden = true;
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'PrintScreen') {
      maybeNotifyScreenshot('可能进行了截屏');
    }
  });

  document.addEventListener('visibilitychange', () => {
    document.body.classList.toggle('is-away', document.hidden);
    if (document.hidden) maybeNotifyScreenshot('切出页面，可能进行了截屏');
    else store.markRead();
  });

  window.addEventListener('blur', () => document.body.classList.add('is-away'));
  window.addEventListener('focus', () => document.body.classList.remove('is-away'));
}

/* ---------- 版本同步（APK WebView 与网站保持一致） ---------- */

// APK 本质是加载本网址的 WebView。为避免 WebView 缓存旧页面，
// 每次启动拉取根目录 version.json：若版本号变化，则带版本参数刷新，
// 强制加载最新构建，从而实现“网站更新即 APK 同步更新”。
async function checkVersion() {
  try {
    if (sessionStorage.getItem('vesper.reloading')) return;
    const res = await fetch(config.versionUrl + '?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    const latest = String(data.v || '');
    if (!latest) return;
    const last = localStorage.getItem(VERSION_KEY);
    if (last && last !== latest) {
      localStorage.setItem(VERSION_KEY, latest);
      sessionStorage.setItem('vesper.reloading', '1');
      const url = new URL(location.href);
      url.searchParams.set('v', latest);
      location.replace(url.toString());
      return;
    }
    localStorage.setItem(VERSION_KEY, latest);
  } catch (_) {
    /* 离线或请求失败时静默跳过，不影响正常使用 */
  }
}

function applyDownloadLinks() {
  [els.downApkAuth, els.downApkLobby].forEach((el) => {
    if (el) el.href = config.apkUrl;
  });
  let host = '网页版';
  try {
    host = '网页版 ' + new URL(config.webUrl).host + new URL(config.webUrl).pathname.replace(/\/$/, '');
  } catch (_) {}
  [els.downWebAuth, els.downWebLobby].forEach((el) => {
    if (!el) return;
    el.href = config.webUrl;
  });
  if (els.downWebAuth) els.downWebAuth.textContent = host;
}

/* ---------- 启动 ---------- */

async function init() {
  els.authBrand.textContent = config.appName;
  els.lobbyBrand.textContent = config.appName;
  document.title = config.appName;
  applyDownloadLinks();

  const savedTheme = localStorage.getItem(THEME_KEY);
  applyTheme(savedTheme || 'dark');

  // 非阻塞：检测网站新版本，有更新则自动刷新到最新构建
  checkVersion();

  store.subscribe(render);
  bindEvents();
  autoResize();
  await store.init();
  render(store.state);
}

init();
