import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isMissingSchemaError } from '@/lib/supabase/errors';
import { readClickCounts } from '@/lib/click-counts';
import { canValidateByHand, rankForValidation, type ValidationCandidate, type ValidationRow } from '@/lib/manual-price';

/**
 * La lista de "Precios de hoy": los productos que más se abren hacia Mercado
 * Libre desde el sitio, en el orden en que conviene revisarlos a mano
 * (lib/manual-price: rankForValidation). La usan la página /admin/precios y
 * la salida para los revisores externos (app/api/revisores/productos), para
 * que las dos muestren exactamente la misma lista.
 */

/**
 * Cuántos de los productos con clics se leen para ordenar: todos, con un tope
 * de sobra (a fines de noviembre de 2026 eran unos 200 en 30 días).
 */
const MAX_CLICKED = 1000;
/** Ids por consulta: viajan en la URL. */
const ID_CHUNK = 100;

type DbError = { code?: string; message: string } | null;

const BASE_COLUMNS =
  'id, slug, name, brand, image_url, price, original_price, price_checked_at, ml_product_id, ml_root_category, is_active, is_hidden, inactive_reason, inactive_since, offer_info';
/** deleted_at es de la migración 0017: sin ella se lee sin él. */
const FULL_COLUMNS = `${BASE_COLUMNS}, deleted_at`;

async function readProducts(admin: SupabaseClient, ids: string[]): Promise<{ rows: ValidationRow[]; error: string | null }> {
  const rows: ValidationRow[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const part = ids.slice(i, i + ID_CHUNK);
    let read: { data: unknown; error: DbError } = await admin.from('products').select(FULL_COLUMNS).in('id', part);
    if (read.error && isMissingSchemaError(read.error)) {
      read = await admin.from('products').select(BASE_COLUMNS).in('id', part);
    }
    if (read.error) return { rows, error: read.error.message };
    rows.push(...((read.data ?? []) as ValidationRow[]));
  }
  return { rows, error: null };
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
  const clicks = await readClickCounts(admin, now);
  // Todos los que tuvieron clics (con un tope de sobra): el orden depende también del precio, que está en el
  // producto, y entre los más abiertos hay ocultos, eliminados y productos en pausa.
  const clickedIds = [...clicks.counts.entries()]
    .sort((a, b) => b[1].month - a[1].month)
    .slice(0, MAX_CLICKED)
    .map(([id]) => id);
  const products = await readProducts(admin, clickedIds);
  const ranked = rankForValidation(products.rows, clicks.counts).filter((r) => canValidateByHand(r.row));
  const totalClicks = [...clicks.counts.values()].reduce((sum, c) => sum + c.month, 0);
  return { ranked, totalClicks, clicksError: clicks.error, productsError: products.error };
}
