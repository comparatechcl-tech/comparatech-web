import { cache } from 'react';
import { unstable_cache } from 'next/cache';
import { getSupabase } from '@/lib/supabase/client';
import { STORE_PAGES_TAG, listedPages, type StorePage } from '@/lib/store-pages';

/**
 * Las fichas de tienda para las páginas públicas (lib/store-pages). Se leen
 * junto con el interruptor de /admin/tiendas: apagado, no hay ninguna.
 */

const load = unstable_cache(
  async (): Promise<StorePage[]> => {
    const supabase = getSupabase();
    if (!supabase) throw new Error('Supabase no configurado');
    const { data, error } = await supabase.from('site_settings').select('key, value').in('key', ['stores', 'store_pages']);
    if (error) throw new Error(`No se pudieron leer las fichas de tienda: ${error.message}`);
    const rows = new Map(((data ?? []) as { key: string; value: unknown }[]).map((r) => [r.key, r.value]));
    if ((rows.get('stores') as { show?: unknown } | undefined)?.show !== true) return [];
    const pages = (rows.get('store_pages') as { pages?: unknown } | undefined)?.pages;
    return Array.isArray(pages) ? (pages as StorePage[]) : [];
  },
  ['store-pages-v1'],
  { revalidate: 3600, tags: [STORE_PAGES_TAG] }
);

/**
 * Todas las fichas. Lanza si la base no responde: la ficha de un producto no
 * puede guardarse como "no existe" por una falla pasajera.
 */
export const getStorePages = cache(load);

/** Las que se listan. Nunca lanza: en una página ajena, una falla solo las esconde. */
export const getListedStorePages = cache(async (): Promise<StorePage[]> => {
  try {
    return listedPages(await getStorePages());
  } catch (err) {
    console.warn('[store-pages]', err instanceof Error ? err.message : err);
    return [];
  }
});

const loadHasAny = unstable_cache(async (): Promise<boolean> => listedPages(await load()).length > 0, ['store-pages-any-v1'], { revalidate: 3600 });

/**
 * Si hay fichas que mostrar, para el enlace del pie. Aparte y sin la etiqueta:
 * el pie está en todas las páginas, y con ella cada cambio de precio de una
 * tienda obligaría a armar de nuevo el sitio entero.
 */
export const hasStorePages = cache(async (): Promise<boolean> => {
  try {
    return await loadHasAny();
  } catch {
    return false;
  }
});
