import type { Backend } from './backend';
import { MemoryBackend, type KV } from './memoryBackend';
import { SupabaseBackend } from './supabaseBackend';

/** Supabase when configured (.env.local locally, repository variables on GitHub); otherwise the on-device demo. */
export function createBackend(storage: KV | null): Backend {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  return url && key ? new SupabaseBackend(url, key) : new MemoryBackend(storage);
}
