// Cloudflare Worker：静态资源 + Supabase 同源反代
// 前端把 Supabase 地址指向本 Worker 的 /supabase 路径，
// 由 Worker 转发到真实 Supabase，避免浏览器直连被墙的 supabase.co。
// 同时覆盖 REST / Auth / Realtime(WebSocket) / Storage / Functions。

const SUPABASE_REF = 'zkxvxayjzxbxvmhwmnmy';
const UPSTREAM_HTTPS = `https://${SUPABASE_REF}.supabase.co`;
const UPSTREAM_WSS = `wss://${SUPABASE_REF}.supabase.co`;
const PROXY_PREFIX = '/supabase';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === PROXY_PREFIX || url.pathname.startsWith(PROXY_PREFIX + '/')) {
      return proxySupabase(request, url);
    }

    // 其余全部交给静态资源（[assets]）
    return env.ASSETS.fetch(request);
  },
};

async function proxySupabase(request, url) {
  // 去掉 /supabase 前缀，拼到上游
  let path = url.pathname.slice(PROXY_PREFIX.length);
  if (!path.startsWith('/')) path = '/' + path;
  const isWs = (request.headers.get('Upgrade') || '').toLowerCase() === 'websocket';
  const base = isWs ? UPSTREAM_WSS : UPSTREAM_HTTPS;
  const upstream = base + path + url.search;

  const headers = new Headers(request.headers);
  headers.set('host', `${SUPABASE_REF}.supabase.co`);
  // 去掉可能影响上游的 CF 头
  headers.delete('cf-connecting-ip');
  headers.delete('cf-ipcountry');
  headers.delete('cf-ray');
  headers.delete('cf-visitor');

  const init = {
    method: request.method,
    headers,
    redirect: 'follow',
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = request.body;
    init.duplex = 'half';
  }

  return fetch(upstream, init);
}
