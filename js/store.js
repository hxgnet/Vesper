import { supabase } from './supabase-client.js';

/**
 * 数据层：Supabase Auth + 私有会话表。
 * UI 只读 state，所有写操作都通过这里的方法完成（异步）。
 */
export class ChatStore {
  constructor() {
    this.client = supabase;
    this.listeners = new Set();
    this.state = {
      ready: false,
      user: null,
      conversations: [],
      activeId: null,
      messages: {},
      loadingMessages: false,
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
    if (this.state.user) await this.#loadConversations();
    this.state.ready = true;
    this.#emit();

    this.client.auth.onAuthStateChange(async (event, session) => {
      if (event === 'INITIAL_SESSION') return;
      this.state.user = session?.user ?? null;
      this.state.error = null;
      if (this.state.user) {
        await this.#loadConversations();
      } else {
        this.state.conversations = [];
        this.state.activeId = null;
        this.state.messages = {};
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
    await this.client.auth.signOut();
  }

  async #loadConversations() {
    const { data, error } = await this.client
      .from('conversations')
      .select('*')
      .order('updated_at', { ascending: false });

    if (error) {
      this.state.error = error.message;
      this.#emit();
      return;
    }

    this.state.error = null;
    this.state.conversations = data ?? [];
    this.state.messages = {};

    if (!this.state.conversations.length) {
      await this.createConversation();
      return;
    }

    if (!this.state.conversations.some((c) => c.id === this.state.activeId)) {
      this.state.activeId = this.state.conversations[0].id;
    }
    this.#emit();
    await this.loadMessages(this.state.activeId);
  }

  async loadMessages(conversationId) {
    if (!conversationId || this.state.messages[conversationId]) return;

    this.state.loadingMessages = true;
    this.#emit();

    const { data, error } = await this.client
      .from('messages')
      .select('*')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true });

    this.state.loadingMessages = false;
    if (error) {
      this.state.error = error.message;
    } else {
      this.state.messages[conversationId] = data ?? [];
    }
    this.#emit();
  }

  async selectConversation(id) {
    if (id === this.state.activeId && this.state.messages[id]) return;
    this.state.activeId = id;
    this.#emit();
    await this.loadMessages(id);
  }

  async createConversation() {
    if (!this.state.user) return null;

    const { data, error } = await this.client
      .from('conversations')
      .insert({ user_id: this.state.user.id, title: '新会话' })
      .select()
      .single();

    if (error) {
      this.state.error = error.message;
      this.#emit();
      return null;
    }

    this.state.error = null;
    this.state.conversations.unshift(data);
    this.state.activeId = data.id;
    this.state.messages[data.id] = [];
    this.#emit();
    return data;
  }

  async deleteConversation(id) {
    const { error } = await this.client.from('conversations').delete().eq('id', id);
    if (error) {
      this.state.error = error.message;
      this.#emit();
      return;
    }

    this.state.conversations = this.state.conversations.filter((c) => c.id !== id);
    delete this.state.messages[id];

    if (!this.state.conversations.length) {
      this.state.activeId = null;
      await this.createConversation();
      return;
    }

    if (this.state.activeId === id) {
      this.state.activeId = this.state.conversations[0].id;
      await this.loadMessages(this.state.activeId);
    }
    this.#emit();
  }

  async clearAll() {
    const { error } = await this.client
      .from('conversations')
      .delete()
      .eq('user_id', this.state.user.id);

    if (error) {
      this.state.error = error.message;
      this.#emit();
      return;
    }

    this.state.conversations = [];
    this.state.messages = {};
    this.state.activeId = null;
    await this.createConversation();
  }

  async addMessage(conversationId, { role, content }) {
    if (!this.state.user) return null;

    const { data, error } = await this.client
      .from('messages')
      .insert({
        conversation_id: conversationId,
        user_id: this.state.user.id,
        role,
        content,
      })
      .select()
      .single();

    if (error) {
      this.state.error = error.message;
      this.#emit();
      return null;
    }

    this.state.error = null;
    (this.state.messages[conversationId] ||= []).push(data);

    const conv = this.state.conversations.find((c) => c.id === conversationId);
    const patch = { updated_at: new Date().toISOString() };
    if (conv && role === 'user' && conv.title === '新会话') {
      patch.title = content.slice(0, 18) || '新会话';
    }

    const { error: updateError } = await this.client
      .from('conversations')
      .update(patch)
      .eq('id', conversationId);
    if (!updateError && conv) Object.assign(conv, patch);

    this.#emit();
    return data;
  }
}
