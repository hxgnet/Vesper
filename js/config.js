/**
 * 应用配置。改文案、名称、本地存储键都在这里。
 */
export const config = {
  appName: 'ChatFrame',
  botName: '助手',
  welcome:
    '你好，我是演示助手。\n当前是本地框架，未接入任何模型。\n把 js/adapter.js 里的适配器换成真实接口调用，就能接入后端或模型。',
  storageKey: 'chatframe.state.v1',
  // 本地演示回复的延迟（毫秒），接入真实接口后不再使用
  replyDelay: 500,
};
