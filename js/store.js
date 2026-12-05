import { supabase } from './supabase-client.js';

function nameFromEmail(email) {
  const base = (email || '').split('@')[0].trim();
  return base.slice(0, 24) || '用户';
}

function normalizeRoom(data) {
  return Array.isArray(data) ? data[0] : data;
}

/**
 * 数据层：Supabase Auth + 临时房间（rooms / room_members / messages）。
 * 退出、结束的删除逻辑都在数据库 RPC 里完成。
 */
export class RoomStore {
  constructor() {
    this.client = supabase;
    this.listeners = new Set();
    this.channel = null;
    this.pollTimer = null;
    this.readTimer = null;
    this.state = {
      ready: false,
      user: null,
      rooms: [],
      room: null,
      members: [],
      messages: [],
      error: null,
    };
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  #emit() {
    this.listeners.forEach((fn) => fn(this.state));
  }

  async init() {
    const { data } = await this.client.auth.getSession();
    this.state.user = data.session?.user ?? null;
    if (this.state.user) {
      this.client.rpc('mark_signed_in').then(
        () => {},
        () => {}
      );
      await this.loadRooms();
    }
    this.state.ready = true;
    this.#emit();

    this.client.auth.onAuthStateChange(async (event, session) => {
      if (event === 'INITIAL_SESSION') return;
      this.state.user = session?.user ?? null;
      this.state.error = null;
      if (this.state.user) {
        if (event === 'SIGNED_IN') {
          this.client.rpc('mark_signed_in').then(
            () => {},
            () => {}
          );
        }
        await this.loadRooms();
      } else {
        this._teardownRoom();
        this.state.rooms = [];
      }
      this.#emit();
    });
  }

  async signIn(email, password) {
    const { error } = await this.client.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }

  async signUp(email, password) {
    const { data, error } = await this.client.auth.signUp({ email, password });
    if (error) throw error;
    return data;
  }

  async signOut() {
    this._teardownRoom();
    try {
      await this.client.rpc('mark_signed_out');
    } catch {
      // 记录失败不影响退出登录
    }
    await this.client.auth.signOut();
  }

  async loadRooms() {
    if (!this.state.user) return;
    const { data, error } = await this.client
      .from('rooms')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) {
      this.state.error = error.message;
    } else {
      this.state.rooms = data ?? [];
      this.state.error = null;
    }
    this.#emit();
  }

  async createRoom(maxMembers, ttlHours = 24) {
    const { data, error } = await this.client.rpc('create_room', {
      p_max: maxMembers,
      p_name: nameFromEmail(this.state.user?.email),
      p_ttl_hours: ttlHours,
    });
    if (error) throw error;

    const room = normalizeRoom(data);
    this.state.rooms = [room, ...this.state.rooms.filter((r) => r.id !== room.id)];
    await this.enterRoom(room);
    return room;
  }

  async joinRoom(code) {
    const { data, error } = await this.client.rpc('join_room', {
      p_code: code,
      p_name: nameFromEmail(this.state.user?.email),
    });
    if (error) throw error;

    const room = normalizeRoom(data);
    this.state.rooms = [room, ...this.state.rooms.filter((r) => r.id !== room.id)];
    await this.enterRoom(room);
    return room;
  }

  async enterRoom(room) {
    if (!room) return;
    this._teardownRoom();
    this.state.room = room;
    this.state.error = null;
    this.#emit();

    // 先订阅再拉取，避免漏消息；重复消息由 id 去重
    this.#subscribe(room.id);
    await Promise.all([this.loadMessages(room.id), this.loadMembers(room.id)]);
    await this.markRead();
    this._startPolling(room.id);
  }

  async markRead() {
    const room = this.state.room;
    if (!room || !this.state.user) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

    const { error } = await this.client.rpc('mark_read', { p_room: room.id });
    if (error) return;

    const me = this.state.members.find((m) => m.user_id === this.state.user.id);
    if (me) {
      me.last_read_at = new Date().toISOString();
      this.#emit();
    }
  }

  _markReadSoon() {
    clearTimeout(this.readTimer);
    this.readTimer = setTimeout(() => this.markRead(), 600);
  }

  async loadMessages(roomId) {
    const { data, error } = await this.client
      .from('messages')
      .select('*')
      .eq('room_id', roomId)
      .order('created_at', { ascending: true });

    if (error) {
      this.state.error = error.message;
    } else {
      this.state.messages = data ?? [];
    }
    this.#emit();
  }

  async loadMembers(roomId) {
    const { data, error } = await this.client
      .from('room_members')
      .select('*')
      .eq('room_id', roomId)
      .order('joined_at', { ascending: true });

    if (error) return;
    if (JSON.stringify(data) !== JSON.stringify(this.state.members)) {
      this.state.members = data ?? [];
      this.#emit();
    }
  }

  async sendMessage({ content, kind = 'text', replyTo = null, mentions = [] }) {
    const room = this.state.room;
    if (!room || !this.state.user) return null;

    const { data, error } = await this.client
      .from('messages')
      .insert({
        room_id: room.id,
        user_id: this.state.user.id,
        content,
        kind,
        reply_to: replyTo,
        mentions,
      })
      .select()
      .single();

    if (error) {
      this.state.error = error.message;
      this.#emit();
      return null;
    }

    if (!this.state.messages.some((m) => m.id === data.id)) {
      this.state.messages.push(data);
      this.#emit();
    }
    return data;
  }

  async sendMedia({ kind, fileName, mime, base64, replyTo = null, mentions = [] }) {
    const room = this.state.room;
    if (!room || !this.state.user) return null;

    const { data, error } = await this.client.rpc('send_media', {
      p_room: room.id,
      p_kind: kind,
      p_file_name: fileName,
      p_mime: mime,
      p_data_base64: base64,
      p_reply_to: replyTo,
      p_mentions: mentions,
    });
    if (error) throw error;

    const msg = normalizeRoom(data);
    if (msg && !this.state.messages.some((m) => m.id === msg.id)) {
      this.state.messages.push(msg);
      this.#emit();
    }
    return msg;
  }

  async sendLink({ url, replyTo = null, mentions = [] }) {
    const room = this.state.room;
    if (!room || !this.state.user) return null;

    const { data, error } = await this.client.rpc('send_link', {
      p_room: room.id,
      p_url: url,
      p_reply_to: replyTo,
      p_mentions: mentions,
    });
    if (error) throw error;

    const msg = normalizeRoom(data);
    if (msg && !this.state.messages.some((m) => m.id === msg.id)) {
      this.state.messages.push(msg);
      this.#emit();
    }
    return msg;
  }

  async sendPersistentLink({ url, replyTo = null, mentions = [] }) {
    const room = this.state.room;
    if (!room || !this.state.user) return null;

    const { data, error } = await this.client.rpc('send_persistent_link', {
      p_room: room.id,
      p_url: url,
      p_reply_to: replyTo,
      p_mentions: mentions,
    });
    if (error) throw error;

    const msg = normalizeRoom(data);
    if (msg && !this.state.messages.some((m) => m.id === msg.id)) {
      this.state.messages.push(msg);
      this.#emit();
    }
    return msg;
  }

  async fetchMedia(messageId) {
    const { data, error } = await this.client.rpc('fetch_media', {
      p_message: messageId,
    });
    if (error) throw error;
    return data;
  }

  async consumeMessage(messageId) {
    const { data, error } = await this.client.rpc('consume_message', {
      p_message: messageId,
    });
    if (error) throw error;

    this.state.messages = this.state.messages.filter((m) => m.id !== messageId);
    this.#emit();
    return data;
  }

  async leaveRoom() {
    const room = this.state.room;
    if (!room) return;

    const { error } = await this.client.rpc('leave_room', { p_room: room.id });
    if (error) throw error;

    this._teardownRoom();
    this.state.rooms = this.state.rooms.filter((r) => r.id !== room.id);
    this.#emit();
  }

  async endRoom() {
    const room = this.state.room;
    if (!room) return;

    const { error } = await this.client.rpc('end_room', { p_room: room.id });
    if (error) throw error;

    this._teardownRoom();
    this.state.rooms = this.state.rooms.filter((r) => r.id !== room.id);
    this.#emit();
  }

  _teardownRoom() {
    if (this.channel) {
      this.client.removeChannel(this.channel);
      this.channel = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.readTimer) {
      clearTimeout(this.readTimer);
      this.readTimer = null;
    }
    this.state.room = null;
    this.state.messages = [];
    this.state.members = [];
  }

  #subscribe(roomId) {
    this.channel = this.client
      .channel('room-' + roomId + '-' + Math.random().toString(36).slice(2, 7))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (payload) => {
        const msg = payload.new;
        if (!msg || msg.room_id !== roomId) return;
        if (!this.state.messages.some((m) => m.id === msg.id)) {
          this.state.messages.push(msg);
          this.#emit();
          this._markReadSoon();
        }
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, (payload) => {
        const id = payload.old?.id;
        if (!id) return;
        const next = this.state.messages.filter((m) => m.id !== id);
        if (next.length !== this.state.messages.length) {
          this.state.messages = next;
          this.#emit();
        }
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'room_members' }, (payload) => {
        const row = payload.new;
        if (!row || row.room_id !== roomId) return;
        const idx = this.state.members.findIndex((m) => m.user_id === row.user_id);
        if (idx === -1) return;
        if (this.state.members[idx].last_read_at === row.last_read_at) return;
        this.state.members[idx] = { ...this.state.members[idx], last_read_at: row.last_read_at };
        this.#emit();
      })
      .subscribe();
  }

  _startPolling(roomId) {
    this.pollTimer = setInterval(async () => {
      if (!this.state.room || this.state.room.id !== roomId) return;

      const { data, error } = await this.client.from('rooms').select('id').eq('id', roomId);
      if (error) return;

      if (!data || data.length === 0) {
        this._teardownRoom();
        this.state.rooms = this.state.rooms.filter((r) => r.id !== roomId);
        this.state.error = '聊天已结束';
        this.#emit();
        return;
      }

      await this.loadMembers(roomId);
    }, 5000);
  }
}
