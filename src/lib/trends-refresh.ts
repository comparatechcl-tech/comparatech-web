import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ROOT_CATEGORIES, getSubcategories, getTrendKeywords, mapWithConcurrency } from '@/lib/ml-catalog';
import { getMlToken } from '@/lib/ml-enrichment';
import { mergeTrendLists } from '@/lib/trends';
import { saveTrendKeywords } from '@/lib/trends-db';

/**
 * Lee lo más buscado en Mercado Libre en las subcategorías que sigue el
 * sitio (/categories y /trends, que siguen respondiendo) y lo guarda. Lo
 * llama una vez al día la corrida de candidatos. Unas 50 consultas, de a 4,
 * sin reintentos: si ML no responde, queda la lista del día anterior.
 */
export async function refreshTrends(
  admin: SupabaseClient,
  now = new Date()
): Promise<{ ok: boolean; busquedas?: number; error?: string }> {
  try {
    const token = await getMlToken();
    if (!token) return { ok: false, error: 'sin token de ML' };
    const roots = await mapWithConcurrency(ROOT_CATEGORIES, 4, (root) => getSubcategories(root, token));
    const subcategories = [...new Set(roots.flatMap((r) => r.ids))];
    const lists = await mapWithConcurrency(subcategories, 4, async (id) => {
      const r = await getTrendKeywords(id, token);
      return r.status === 'ok' ? r.items : [];
    });
    const keywords = mergeTrendLists(lists);
    const error = await saveTrendKeywords(admin, keywords, now);
    return error ? { ok: false, error } : { ok: true, busquedas: keywords.length };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
