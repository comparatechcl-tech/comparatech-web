import 'server-only';
import { trendMatcher } from '@/lib/trends';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllRows } from '@/lib/admin-stats';
import { isMissingSchemaError } from '@/lib/supabase/errors';
import { readClickCounts } from '@/lib/click-counts';
import { canValidateByHand, rankForValidation, type ValidationCandidate, type ValidationRow } from '@/lib/manual-price';

/**
 * La lista de "Precios de hoy": todo el catálogo visible, en el orden en que
 * conviene revisarlo a mano (lib/manual-price: rankForValidation). Arriba lo
 * que más se abre hacia Mercado Libre desde el sitio; después el resto, de lo
 * que lleva más tiempo sin revisarse a lo más reciente. La usan la página
 * /admin/precios y la salida para los revisores externos
 * (app/api/revisores/productos), para que las dos muestren la misma lista.
 *
 * Hasta el 05-12-2026 la lista traía solo los productos con clics en los
 * últimos 30 días (unos 160 de 1.200 a la venta): una vez revisados, los
 * revisores se quedaban sin nada aunque el resto del sitio seguía con precio
 * viejo. El dueño pidió que entre todo el sitio.
 */

type DbError = { code?: string; message: string } | null;

const BASE_COLUMNS =
  'id, slug, name, brand, image_url, price, original_price, price_checked_at, ml_product_id, ml_root_category, is_active, is_hidden, inactive_reason, inactive_since, offer_info';
/** deleted_at es de la migración 0017: sin ella se lee sin él. */
const FULL_COLUMNS = `${BASE_COLUMNS}, deleted_at`;

/** Todo el catálogo que se puede mostrar, de a páginas (Supabase corta en 1.000 filas sin avisar). */
async function readProducts(admin: SupabaseClient): Promise<{ rows: ValidationRow[]; error: string | null }> {
  const read = (columns: string) =>
    fetchAllRows<ValidationRow>(
      (from, to) =>
        admin
          .from('products')
          .select(columns)
          .eq('is_hidden', false)
          .not('ml_product_id', 'is', null)
          .order('id', { ascending: true })
          .range(from, to) as unknown as PromiseLike<{ data: unknown; error: DbError }>
    );
  let result = await read(FULL_COLUMNS);
  if (result.error && isMissingSchemaError(result.error)) result = await read(BASE_COLUMNS);
  return { rows: result.rows, error: result.error ? result.error.message : null };
}

export interface ValidationList {
  /** Todos los que se pueden revisar a mano, a la venta primero, en orden de prioridad. */
  ranked: ValidationCandidate[];
  /** Clics de los últimos CLICK_DAYS días, en total, para decir qué parte cubre la lista. */
  totalClicks: number;
  clicksError: string | null;
  productsError: string | null;
}

export async function readValidationList(admin: SupabaseClient, now: Date): Promise<ValidationList> {
  const [clicks, products] = await Promise.all([readClickCounts(admin, now), readProducts(admin)]);
  const ranked = rankForValidation(products.rows, clicks.counts, trendMatcher(clicks.trends ?? [])).filter((r) => canValidateByHand(r.row));
  const totalClicks = [...clicks.counts.values()].reduce((sum, c) => sum + c.month, 0);
  return { ranked, totalClicks, clicksError: clicks.error, productsError: products.error };
}
