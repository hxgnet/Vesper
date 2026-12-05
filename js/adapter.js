import { config } from './config.js';

/**
 * 适配器是「框架」与「如何得到回复」之间唯一的边界。
 * 后续接入真实后端 / 大模型时，只需要改这里，UI 与数据层不用动。
 *
 * send(ctx) 入参：
 *   ctx.conversation  当前会话快照 { id, title, createdAt, messages }
 *   ctx.messages      当前会话消息数组快照 [{ id, role, content, ts }]
 *   ctx.signal        AbortSignal，可用于取消请求
 * 返回：Promise<{ content: string }>
 */
export const localAdapter = {
  async send({ messages, signal }) {
    const last = messages[messages.length - 1];

    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, config.replyDelay);
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        },
        { once: true },
      );
    });

    return {
      content: `（本地演示回显）你刚说：“${last?.content ?? ''}”\n\n接入真实接口的方式：编辑 js/adapter.js，把 localAdapter 换成你自己的实现，例如 fetch('/api/chat', ...)。`,
    };
  },
};

/**
 * 示例：接入一个 OpenAI 兼容的接口（默认注释掉，需要时启用并填写地址）。
 *
 * export const httpAdapter = {
 *   async send({ messages, signal }) {
 *     const res = await fetch('https://your-api.example.com/v1/chat/completions', {
 *       method: 'POST',
 *       signal,
 *       headers: {
 *         'Content-Type': 'application/json',
 *         // 注意：密钥不要写在前端，应由后端代理持有
 *       },
 *       body: JSON.stringify({
 *         model: 'your-model',
 *         messages: messages.map(({ role, content }) => ({ role, content })),
 *       }),
 *     });
 *     if (!res.ok) throw new Error(`HTTP ${res.status}`);
 *     const data = await res.json();
 *     return { content: data.choices?.[0]?.message?.content ?? '' };
 *   },
 * };
 */

export const adapter = localAdapter;
