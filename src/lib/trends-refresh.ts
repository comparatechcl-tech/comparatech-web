import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ROOT_CATEGORIES, getTrendKeywords, mapWithConcurrency } from '@/lib/ml-catalog';
import { getMlToken } from '@/lib/ml-enrichment';
import { mergeTrendLists } from '@/lib/trends';
import { saveTrendKeywords } from '@/lib/trends-db';

/** De cada lista, las primeras: más abajo ya son búsquedas de nicho. */
const PER_LIST = 20;

/**
 * Lee lo más buscado en Mercado Libre (/trends, que sigue respondiendo): la
 * lista general y las primeras búsquedas de cada categoría principal que
 * sigue el sitio, y lo guarda. Las subcategorías se probaron el 13-12-2026 y
 * traían sobre todo repuestos y cables. Lo llama una vez al día la corrida
 * de candidatos: 8 consultas, sin reintentos; si ML no responde, queda la
 * lista del día anterior.
 */
export async function refreshTrends(
  admin: SupabaseClient,
  now = new Date()
): Promise<{ ok: boolean; busquedas?: number; error?: string }> {
  try {
    const token = await getMlToken();
    if (!token) return { ok: false, error: 'sin token de ML' };
    const lists = await mapWithConcurrency(['', ...ROOT_CATEGORIES], 4, async (id) => {
      const r = await getTrendKeywords(id, token);
      return r.status === 'ok' ? r.items.slice(0, PER_LIST) : [];
    });
    const keywords = mergeTrendLists(lists);
    const error = await saveTrendKeywords(admin, keywords, now);
    return error ? { ok: false, error } : { ok: true, busquedas: keywords.length };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
