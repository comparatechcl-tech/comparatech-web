import type { SupabaseClient } from '@supabase/supabase-js';
import type { FeedProduct } from '@/lib/awin-feed';
import { readPaged } from '@/lib/awin-sync';
import { buildStorePages, isPageStore, storePagesSignature, type StorePage } from '@/lib/store-pages';

/**
 * Guarda las fichas de tienda (lib/store-pages) en site_settings, clave
 * 'store_pages': es una tabla de lectura pública que ya existe, y son unas
 * 200 fichas livianas. Así no hizo falta una migración.
 */
export const STORE_PAGES_KEY = 'store_pages';

export interface StorePagesSummary {
  ok: boolean;
  error?: string;
  fichas?: number;
  a_la_venta?: number;
  con_producto?: number;
  nuevas?: number;
  /** Si cambió algo a la vista: hay que volver a armar las páginas. */
  cambio?: boolean;
}

/** Las fichas guardadas, o un error. Sin la fila todavía no hay ninguna. */
export async function readStorePages(client: SupabaseClient): Promise<StorePage[]> {
  const { data, error } = await client.from('site_settings').select('value').eq('key', STORE_PAGES_KEY).maybeSingle();
  if (error) throw new Error(error.message);
  const pages = (data as { value?: { pages?: unknown } } | null)?.value?.pages;
  return Array.isArray(pages) ? (pages as StorePage[]) : [];
}

/** Los códigos de la tienda que ya están enlazados a un producto a la venta en el sitio → la dirección del producto. */
async function readLinked(admin: SupabaseClient, store: string): Promise<Map<string, string>> {
  const rows = await readPaged<{ external_id: string | null; products: { slug: string; is_active: boolean; is_hidden: boolean; deleted_at: string | null } | null }>(
    (from, to) =>
      admin
        .from('store_offers')
        .select('external_id, products!inner(slug, is_active, is_hidden, deleted_at)')
        .eq('store', store)
        .eq('status', 'activo')
        .order('id', { ascending: true })
        .range(from, to)
  );
  const out = new Map<string, string>();
  for (const row of rows) {
    const p = row.products;
    if (row.external_id && p && p.is_active && !p.is_hidden && !p.deleted_at && !out.has(row.external_id)) out.set(row.external_id, p.slug);
  }
  return out;
}

/**
 * Pone al día las fichas con los catálogos que se acaban de bajar. Una tienda
 * cuyo catálogo no llegó (o llegó vacío) conserva las suyas tal cual. Nunca
 * lanza.
 */
export async function syncStorePages(
  admin: SupabaseClient,
  feeds: ReadonlyMap<string, readonly FeedProduct[]>,
  options: { now: Date; write: boolean }
): Promise<StorePagesSummary> {
  try {
    const previous = await readStorePages(admin);
    let pages = previous;
    for (const [store, feed] of feeds) {
      if (!isPageStore(store) || feed.length === 0) continue;
      const linked = await readLinked(admin, store);
      pages = [...pages.filter((p) => p.store !== store), ...buildStorePages({ store, feed, previous, linked, now: options.now })];
    }
    const known = new Set(previous.map((p) => `${p.store}|${p.key}`));
    const summary: StorePagesSummary = {
      ok: true,
      fichas: pages.length,
      a_la_venta: pages.filter((p) => p.inStock).length,
      con_producto: pages.filter((p) => p.productSlug).length,
      nuevas: pages.filter((p) => !known.has(`${p.store}|${p.key}`)).length,
      cambio: storePagesSignature(previous) !== storePagesSignature(pages),
    };
    if (options.write && pages !== previous) {
      const { error } = await admin
        .from('site_settings')
        .upsert({ key: STORE_PAGES_KEY, value: { pages }, updated_at: options.now.toISOString() });
      if (error) return { ...summary, ok: false, error: error.message, cambio: false };
    }
    return summary;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
