import { config } from './config.js?v=20261206a';
import { supabase } from './supabase-client.js';

const $ = (sel) => document.querySelector(sel);

const els = {
  auth: $('#adminAuth'),
  brand: $('#adminBrand'),
  title: $('#adminTitle'),
  loginForm: $('#adminLoginForm'),
  emailInput: $('#adminEmailInput'),
  passwordInput: $('#adminPasswordInput'),
  loginBtn: $('#adminLoginBtn'),
  authMsg: $('#adminAuthMsg'),
  view: $('#adminView'),
  userEmail: $('#adminUserEmail'),
  logoutBtn: $('#adminLogoutBtn'),
  search: $('#adminSearch'),
  refreshBtn: $('#adminRefreshBtn'),
  roomList: $('#adminRoomList'),
  roomMeta: $('#adminRoomMeta'),
  messages: $('#adminMessages'),
  toolbar: $('#adminToolbar'),
  selectAll: $('#adminSelectAll'),
  selCount: $('#adminSelCount'),
  exportBtn: $('#adminExportBtn'),
  deleteSelBtn: $('#adminDeleteSelBtn'),
  viewer: $('#adminViewer'),
  viewerHead: $('#adminViewerHead'),
  viewerBody: $('#adminViewerBody'),
  viewerHint: $('#adminViewerHint'),
  viewerClose: $('#adminViewerClose'),
};

let state = { user: null, rooms: [], room: null, messages: [], selected: new Set() };
let objectUrl = null;

function setAuthMsg(text, isError = false) {
  els.authMsg.textContent = text;
  els.authMsg.classList.toggle('is-error', isError);
}

function showAuth(message = '', isError = false) {
  els.auth.hidden = false;
  els.view.hidden = true;
  setAuthMsg(message, isError);
}

function showAdmin() {
  els.auth.hidden = true;
  els.view.hidden = false;
  els.userEmail.textContent = state.user?.email ?? '';
}

function friendly(err) {
  const msg = err?.message || String(err);
  if (msg.includes('FORBIDDEN')) return '当前账号不是超级管理员';
  if (msg.includes('NOT_FOUND')) return '内容不存在';
  return msg;
}

function fmtTime(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function kindLabel(kind) {
  const map = {
    text: '文本',
    screenshot: '截屏提示',
    image: '图片·阅后即焚',
    file: '文件·阅后即焚',
    link: '链接·阅后即焚',
    image_keep: '图片·长期',
    file_keep: '文件·长期',
    link_keep: '链接·长期',
  };
  return map[kind] || kind;
}

/* ---------- 登录 ---------- */

async function handleLogin(e) {
  e.preventDefault();
  const email = els.emailInput.value.trim();
  const password = els.passwordInput.value;
  if (!email || !password) {
    setAuthMsg('请输入邮箱和密码', true);
    return;
  }

  els.loginBtn.disabled = true;
  setAuthMsg('登录中…');
  try {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    els.passwordInput.value = '';
    const { data } = await supabase.auth.getSession();
    await enter(data.session?.user);
  } catch (err) {
    setAuthMsg(`登录失败：${err.message}`, true);
  } finally {
    els.loginBtn.disabled = false;
  }
}

async function enter(user) {
  state.user = user ?? null;
  if (!state.user) {
    showAuth();
    return;
  }

  const { data, error } = await supabase.rpc('is_admin');
  if (error || data !== true) {
    await supabase.auth.signOut();
    state.user = null;
    showAuth('该账号不是超级管理员', true);
    return;
  }

  showAdmin();
  await loadRooms();
}

async function logout() {
  closeViewer();
  await supabase.auth.signOut();
  state = { user: null, rooms: [], room: null, messages: [], selected: new Set() };
  els.roomList.replaceChildren();
  els.messages.replaceChildren();
  els.roomMeta.textContent = '选择左侧聊天查看归档记录';
  renderToolbar();
  showAuth();
}

/* ---------- 房间列表 ---------- */

async function loadRooms() {
  const search = els.search.value.trim();
  const { data, error } = await supabase.rpc('admin_list_rooms', {
    p_search: search,
    p_limit: 200,
  });

  if (error) {
    els.roomList.replaceChildren();
    const p = document.createElement('p');
    p.className = 'admin-empty';
    p.textContent = friendly(error);
    els.roomList.append(p);
    return;
  }

  state.rooms = data ?? [];
  renderRooms();

  if (state.room) {
    const still = state.rooms.find((r) => r.room_id === state.room.room_id);
    if (!still) clearRoom();
  }
}

function renderRooms() {
  els.roomList.replaceChildren();

  if (!state.rooms.length) {
    const p = document.createElement('p');
    p.className = 'admin-empty';
    p.textContent = '暂无归档聊天';
    els.roomList.append(p);
    return;
  }

  for (const room of state.rooms) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'admin-room';
    if (state.room?.room_id === room.room_id) btn.classList.add('is-active');

    const code = document.createElement('span');
    code.className = 'admin-room__code';
    code.textContent = room.code;

    const meta = document.createElement('span');
    meta.className = 'admin-room__meta';
    meta.textContent = `${room.owner_email || '未知用户'} · ${fmtTime(room.created_at)}`;

    const counts = document.createElement('span');
    counts.className = 'admin-room__counts';
    counts.textContent = `${room.message_count} 条消息 · ${room.media_count} 个媒体`;

    btn.append(code, meta, counts);
    btn.addEventListener('click', () => openRoom(room));
    els.roomList.append(btn);
  }
}

function renderRoomMeta() {
  const room = state.room;
  if (!room) {
    els.roomMeta.textContent = '选择左侧聊天查看归档记录';
    return;
  }

  els.roomMeta.replaceChildren();
  const text = document.createElement('span');
  text.textContent =
    `${room.code} · ${room.owner_email || '未知用户'} · 创建 ${fmtTime(room.created_at)}` +
    ` · 到期 ${fmtTime(room.expires_at)} · ${room.message_count} 条消息 / ${room.media_count} 个媒体`;

  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'admin-linkbtn admin-linkbtn--danger';
  del.textContent = '删除整个归档';
  del.addEventListener('click', () => deleteRoom(room));

  els.roomMeta.append(text, del);
}

function clearRoom() {
  state.room = null;
  state.messages = [];
  state.selected.clear();
  els.messages.replaceChildren();
  renderToolbar();
  renderRoomMeta();
}

/* ---------- 消息 ---------- */

async function openRoom(room) {
  state.room = room;
  state.messages = [];
  state.selected.clear();
  renderRooms();
  renderRoomMeta();
  renderToolbar();
  els.messages.replaceChildren();

  const { data, error } = await supabase.rpc('admin_list_messages', {
    p_room: room.room_id,
    p_limit: 2000,
  });

  if (error) {
    const p = document.createElement('p');
    p.className = 'admin-empty';
    p.textContent = friendly(error);
    els.messages.append(p);
    return;
  }

  state.messages = data ?? [];
  renderMessages();
}

function renderMessages() {
  els.messages.replaceChildren();

  if (!state.messages.length) {
    const p = document.createElement('p');
    p.className = 'admin-empty';
    p.textContent = '这个聊天没有归档消息';
    els.messages.append(p);
    renderToolbar();
    return;
  }

  for (const msg of state.messages) {
    const row = document.createElement('div');
    row.className = 'admin-msg';

    const head = document.createElement('div');
    head.className = 'admin-msg__head';

    const check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'admin-msg__check';
    check.checked = state.selected.has(msg.message_id);
    check.addEventListener('change', () => {
      if (check.checked) state.selected.add(msg.message_id);
      else state.selected.delete(msg.message_id);
      renderToolbar();
    });

    const email = document.createElement('span');
    email.className = 'admin-msg__email';
    email.textContent = msg.sender_email || '未知用户';

    const time = document.createElement('span');
    time.textContent = fmtTime(msg.created_at);

    const kind = document.createElement('span');
    kind.className = 'admin-badge';
    kind.textContent = kindLabel(msg.kind);

    head.append(check, email, time, kind);

    if (['image', 'file', 'link'].includes(msg.kind)) {
      const eph = document.createElement('span');
      eph.className = 'admin-badge admin-badge--danger';
      eph.textContent = '阅后即焚·已归档';
      head.append(eph);
    }

    const body = document.createElement('div');
    body.className = 'admin-msg__body';
    body.textContent = msg.content ?? '';

    const actions = document.createElement('div');
    actions.className = 'admin-msg__actions';

    if (msg.has_media) {
      const view = document.createElement('button');
      view.type = 'button';
      view.className = 'admin-linkbtn';
      view.textContent = '查看归档媒体';
      view.addEventListener('click', () => viewMedia(msg.message_id));
      actions.append(view);
    }

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'admin-linkbtn admin-linkbtn--danger';
    del.textContent = '删除记录';
    del.addEventListener('click', () => deleteMessage(msg));
    actions.append(del);

    row.append(head, body, actions);
    els.messages.append(row);
  }

  renderToolbar();
}

async function viewMedia(messageId) {
  const { data, error } = await supabase.rpc('admin_get_media', {
    p_message: messageId,
  });

  if (error) {
    alert(friendly(error));
    return;
  }

  closeViewer();
  els.viewerHead.textContent = '归档媒体';
  els.viewerHint.textContent = '管理员可重复查看该归档内容，不受用户端销毁影响。';
  els.viewerBody.replaceChildren();

  if (data.kind === 'image') {
    const img = document.createElement('img');
    img.className = 'viewer__media';
    img.alt = data.file_name || '图片';
    img.src = `data:${data.mime};base64,${data.data}`;
    els.viewerBody.append(img);
  } else {
    const info = document.createElement('div');
    info.className = 'viewer__file';
    info.textContent = `${data.file_name} · ${(data.size / 1024).toFixed(1)} KB`;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'send-btn viewer__action';
    btn.textContent = '下载文件';
    btn.addEventListener('click', () => {
      const bytes = Uint8Array.from(atob(data.data), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: data.mime || 'application/octet-stream' });
      objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = data.file_name || '文件';
      a.click();
    });

    els.viewerBody.append(info, btn);
  }

  els.viewer.hidden = false;
}

function closeViewer() {
  els.viewer.hidden = true;
  els.viewerBody.replaceChildren();
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }
}

async function deleteMessage(msg) {
  if (!confirm(`删除 ${msg.sender_email || '该用户'} 的这条归档记录？不可恢复。`)) return;

  const { error } = await supabase.rpc('admin_delete_message', { p_message: msg.message_id });
  if (error) {
    alert(friendly(error));
    return;
  }

  state.messages = state.messages.filter((m) => m.message_id !== msg.message_id);
  renderMessages();
  await loadRooms();
}

async function deleteRoom(room) {
  if (!confirm(`删除聊天 ${room.code} 的全部归档记录？不可恢复。`)) return;

  const { error } = await supabase.rpc('admin_delete_room', { p_room: room.room_id });
  if (error) {
    alert(friendly(error));
    return;
  }

  clearRoom();
  await loadRooms();
}

/* ---------- 选择 / 导出 / 批量删除 ---------- */

function renderToolbar() {
  if (!state.room) {
    els.toolbar.hidden = true;
    return;
  }

  els.toolbar.hidden = false;
  const count = state.selected.size;
  const total = state.messages.length;
  els.selCount.textContent = `已选 ${count} / ${total} 条`;
  els.exportBtn.disabled = count === 0;
  els.deleteSelBtn.disabled = count === 0;

  const all = total > 0 && count === total;
  els.selectAll.checked = all;
  els.selectAll.indeterminate = count > 0 && !all;
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportSelected() {
  const selected = state.messages.filter((m) => state.selected.has(m.message_id));
  if (!selected.length || !state.room) return;

  const original = els.exportBtn.textContent;
  els.exportBtn.disabled = true;

  try {
    const messages = [];

    for (const msg of selected) {
      const item = { ...msg };
      if (msg.has_media) {
        els.exportBtn.textContent = `导出中 ${messages.length + 1}/${selected.length}`;
        const { data, error } = await supabase.rpc('admin_get_media', {
          p_message: msg.message_id,
        });
        if (error) throw error;
        item.media = data;
      }
      messages.push(item);
    }

    const payload = {
      app: config.appName,
      type: 'vesper-archive-export',
      exported_at: new Date().toISOString(),
      exported_by: state.user?.email ?? null,
      room: {
        room_id: state.room.room_id,
        code: state.room.code,
        owner_email: state.room.owner_email,
        created_at: state.room.created_at,
        expires_at: state.room.expires_at,
      },
      messages,
    };

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    downloadBlob(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      `vesper-${state.room.code}-${stamp}.json`
    );

    els.exportBtn.textContent = `已导出 ${messages.length} 条`;
    setTimeout(() => {
      els.exportBtn.textContent = original;
      renderToolbar();
    }, 1800);
  } catch (err) {
    alert(`导出失败：${friendly(err)}`);
    els.exportBtn.textContent = original;
    renderToolbar();
  }
}

async function deleteSelected() {
  const ids = [...state.selected];
  if (!ids.length) return;

  if (!confirm(`删除选中的 ${ids.length} 条归档记录？删除后无法恢复，磁盘空间会在后台回收。`)) {
    return;
  }

  els.deleteSelBtn.disabled = true;
  const { error } = await supabase.rpc('admin_delete_messages', { p_ids: ids });
  if (error) {
    alert(friendly(error));
    renderToolbar();
    return;
  }

  state.selected.clear();
  await loadRooms();

  if (state.room) {
    const updated = state.rooms.find((r) => r.room_id === state.room.room_id);
    if (updated) await openRoom(updated);
    else clearRoom();
  }
}

/* ---------- 启动 ---------- */

async function init() {
  els.brand.textContent = config.appName;
  els.title.textContent = config.appName;
  document.title = `${config.appName} 管理后台`;

  els.loginForm.addEventListener('submit', handleLogin);
  els.logoutBtn.addEventListener('click', logout);
  els.refreshBtn.addEventListener('click', loadRooms);
  els.search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      loadRooms();
    }
  });
  els.selectAll.addEventListener('change', () => {
    if (els.selectAll.checked) {
      state.messages.forEach((m) => state.selected.add(m.message_id));
    } else {
      state.selected.clear();
    }
    renderMessages();
  });
  els.exportBtn.addEventListener('click', exportSelected);
  els.deleteSelBtn.addEventListener('click', deleteSelected);
  els.viewerClose.addEventListener('click', closeViewer);
  els.viewer.addEventListener('click', (e) => {
    if (e.target === els.viewer) closeViewer();
  });

  const { data } = await supabase.auth.getSession();
  if (data.session?.user) {
    await enter(data.session.user);
  } else {
    showAuth();
  }
}

init();
