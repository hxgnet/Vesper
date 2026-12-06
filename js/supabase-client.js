import { config } from './config.js?v=20261206a';

const { createClient } = window.supabase;

export const supabase = createClient(config.supabase.url, config.supabase.publishableKey, {
  auth: {
    // 持久化登录态到 localStorage，关闭时不会被清除；autoRefreshToken 到期自动续期。
    persistSession: true,
    autoRefreshToken: true,
    // 本应用不用邮件魔法链接，关闭可避免与版本刷新参数冲突。
    detectSessionInUrl: false,
    // 显式指定存储，避免某些 WebView 默认内存存储导致每次都要重新登录。
    storage: window.localStorage,
  },
});
