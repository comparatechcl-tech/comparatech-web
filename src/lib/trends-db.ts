import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { TRENDS_MAX_AGE_MS } from '@/lib/trends';

/** Dónde se guarda lo más buscado (admin_private_settings: no es pública). */
export const TRENDS_KEY = 'ml_trends';

/** Lo más buscado guardado, si es de los últimos días; [] si no hay, es viejo o falla la lectura. */
export async function readTrendKeywords(admin: SupabaseClient, now: Date): Promise<string[]> {
  try {
    const { data, error } = await admin.from('admin_private_settings').select('value').eq('key', TRENDS_KEY).maybeSingle();
    if (error || !data) return [];
    const value = data.value as { at?: unknown; keywords?: unknown } | null;
    const at = typeof value?.at === 'string' ? Date.parse(value.at) : NaN;
    if (!Number.isFinite(at) || now.getTime() - at > TRENDS_MAX_AGE_MS) return [];
    return Array.isArray(value?.keywords) ? value.keywords.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

export async function saveTrendKeywords(admin: SupabaseClient, keywords: string[], now: Date): Promise<string | null> {
  if (keywords.length === 0) return 'sin búsquedas';
  const { error } = await admin.from('admin_private_settings').upsert({
    key: TRENDS_KEY,
    value: { at: now.toISOString(), keywords },
    updated_at: now.toISOString(),
  });
  return error ? error.message : null;
}
