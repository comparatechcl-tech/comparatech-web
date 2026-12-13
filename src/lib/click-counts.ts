import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllRows } from '@/lib/admin-stats';
import type { ClickCounts } from '@/lib/manual-price';
import { readTrendKeywords } from '@/lib/trends-db';

/** Los clics que se miran para ordenar: los mismos 30 días de "Los más populares". */
export const CLICK_DAYS = 30;
/** Los clics de estos últimos días cuentan doble (lib/manual-price: validationValue). */
export const RECENT_DAYS = 7;

type DbError = { code?: string; message: string } | null;

/**
 * Clics de salida por producto en los últimos CLICK_DAYS días (y, de esos,
 * los de la última semana). Lo usan Precios de hoy para decidir qué revisar
 * primero y Productos para el orden "Más buscados". Un error no voltea la
 * página: se devuelve lo que se alcanzó a leer y el motivo.
 */
export async function readClickCounts(
  admin: SupabaseClient,
  now: Date
): Promise<{ counts: Map<string, ClickCounts>; error: string | null; trends: string[] }> {
  const since = new Date(now.getTime() - CLICK_DAYS * 86_400_000).toISOString();
  const weekStart = now.getTime() - RECENT_DAYS * 86_400_000;
  const trendsRead = readTrendKeywords(admin, now);
  const { rows, error } = await fetchAllRows<{ product_id: string | null; created_at: string }>(
    (from, to) =>
      admin
        .from('outbound_clicks')
        .select('product_id, created_at')
        .not('product_id', 'is', null)
        .gte('created_at', since)
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown; error: DbError }>
  );
  const counts = new Map<string, ClickCounts>();
  for (const { product_id, created_at } of rows) {
    if (!product_id) continue;
    const entry = counts.get(product_id) ?? { month: 0, week: 0 };
    entry.month += 1;
    if (Date.parse(created_at) >= weekStart) entry.week += 1;
    counts.set(product_id, entry);
  }
  // Lo más buscado en ML (lib/trends): lo lee el mismo lector para que Precios y redes lo usen sin otra consulta.
  return { counts, error: error ? error.message : null, trends: await trendsRead };
}
