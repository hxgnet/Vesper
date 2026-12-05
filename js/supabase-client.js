import { config } from './config.js?v=20261205c';

const { createClient } = window.supabase;

export const supabase = createClient(config.supabase.url, config.supabase.publishableKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
