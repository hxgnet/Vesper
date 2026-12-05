/**
 * 会话数据层：负责状态、localStorage 持久化与变更订阅。
 * UI 只读 state，所有写操作都通过这里的方法完成。
 */
const uid = () => Math.random().toString(36).slice(2, 10);

export class Store {
  constructor({ key, welcome }) {
    this.key = key;
    this.welcome = welcome;
    this.listeners = new Set();
    this.state = this.#load();
  }

  #load() {
    try {
      const raw = localStorage.getItem(this.key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.conversations) && parsed.conversations.length) {
          if (!parsed.conversations.some((c) => c.id === parsed.activeId)) {
            parsed.activeId = parsed.conversations[0].id;
          }
          return parsed;
        }
      }
    } catch {
      // 数据损坏时回退到初始状态
    }
    return this.#initial();
  }

  #initial() {
    const conv = this.#newConversation('欢迎');
    conv.messages.push({ id: uid(), role: 'assistant', content: this.welcome, ts: Date.now() });
    return { conversations: [conv], activeId: conv.id };
  }

  #newConversation(title = '新会话') {
    return { id: uid(), title, createdAt: Date.now(), messages: [] };
  }

  #persist() {
    try {
      localStorage.setItem(this.key, JSON.stringify(this.state));
    } catch {
      // 隐私模式等场景下写入失败，忽略即可
    }
    this.listeners.forEach((fn) => fn(this.state));
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get active() {
    return this.state.conversations.find((c) => c.id === this.state.activeId);
  }

  createConversation() {
    const conv = this.#newConversation();
    this.state.conversations.unshift(conv);
    this.state.activeId = conv.id;
    this.#persist();
    return conv;
  }

  selectConversation(id) {
    if (!this.state.conversations.some((c) => c.id === id)) return;
    this.state.activeId = id;
    this.#persist();
  }

  deleteConversation(id) {
    this.state.conversations = this.state.conversations.filter((c) => c.id !== id);
    if (!this.state.conversations.length) {
      const conv = this.#newConversation('欢迎');
      conv.messages.push({ id: uid(), role: 'assistant', content: this.welcome, ts: Date.now() });
      this.state.conversations.push(conv);
    }
    if (this.state.activeId === id) {
      this.state.activeId = this.state.conversations[0].id;
    }
    this.#persist();
  }

  clearAll() {
    this.state = this.#initial();
    this.#persist();
  }

  addMessage(conversationId, message) {
    const conv = this.state.conversations.find((c) => c.id === conversationId);
    if (!conv) return null;
    const msg = { id: uid(), ts: Date.now(), ...message };
    conv.messages.push(msg);
    // 用第一条用户消息自动命名会话，便于在侧栏识别
    if (msg.role === 'user' && conv.title === '新会话') {
      conv.title = msg.content.slice(0, 18) || '新会话';
    }
    this.#persist();
    return msg;
  }
}
