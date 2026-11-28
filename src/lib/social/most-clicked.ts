import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllRows } from '@/lib/admin-stats';
import { chileDayStart } from '@/lib/clicks';
import { POPULAR_MIN_CLICKS } from '@/lib/popular';
import { isMissingSchemaError } from '@/lib/supabase/errors';
import { normalizeName } from '@/lib/text';
import { CAROUSEL_WINDOW_DAYS, addDays, chileDay } from '@/lib/social/carousel-url';
import { mlCheckUrl } from '@/lib/social/live-price';
import { isOnSale, selectSocialProducts, type SocialProduct } from '@/lib/social/telegram';

/**
 * Lo más abierto de la semana: los productos que más personas fueron a ver a
 * Mercado Libre desde el sitio (outbound_clicks). Es lo que el sitio sabe por
 * su cuenta desde que Mercado Libre dejó de entregarle precios (23-11-2026), y
 * lo usan los dos formatos sin precio que se suben a mano: la historia "¿A
 * cuánto está hoy?" (lib/social/no-price-stories) y el carrusel "Top 5, lo
 * más popular" (lib/social/carousel-popular).
 *
 * No dice que sean mejores, más baratos ni más vendidos: solo que son los que
 * más se abrieron.
 *
 * "La semana" son los días de Chile que nombra el carrusel ("del 22 al 28 de
 * noviembre"): desde la medianoche de hace seis días hasta ahora, no 7×24
 * horas corridas. Los colores de un mismo modelo cuentan juntos, por familia
 * o por nombre, como las tarjetas del sitio (lib/popular); solo cuentan los
 * clics de lo que sigue a la venta.
 */

/** Los días que se miran, contando hoy: los mismos que dice el carrusel. */
export const MOST_CLICKED_DAYS = CAROUSEL_WINDOW_DAYS.populares;

/** Un producto con un solo clic en la semana no es "lo más abierto" (lo mismo que la portada). */
export const MOST_CLICKED_MIN = POPULAR_MIN_CLICKS;

/** Ids por consulta: viajan en la URL. */
const ID_CHUNK = 100;

type DbError = { code?: string; message: string } | null;

/** El primer día de la semana (AAAAMMDD), en Chile. */
export function mostClickedFirstDay(now: Date): number {
  return addDays(chileDay(now), -(MOST_CLICKED_DAYS - 1));
}

/** Desde cuándo se cuentan los clics: la medianoche (hora de Chile) del primer día de la semana. */
export function mostClickedSince(now: Date): Date {
  const day = mostClickedFirstDay(now);
  const key = `${Math.floor(day / 10_000)}-${String(Math.floor(day / 100) % 100).padStart(2, '0')}-${String(day % 100).padStart(2, '0')}`;
  return chileDayStart(key);
}

/**
 * Cuántos clics hacia Mercado Libre tuvo cada producto desde `since`. De a
 * páginas y con un orden fijo: Supabase corta cada respuesta en 1.000 filas
 * sin avisar. Solo ids de producto: nada de quién hizo el clic. Sin la tabla,
 * ninguno; si la lectura falla, lanza (la página lo dice).
 */
export async function readClickCounts(admin: SupabaseClient, since: Date): Promise<Map<string, number>> {
  const { rows, error } = await fetchAllRows<{ product_id: string | null }>(
    (from, to) =>
      admin
        .from('outbound_clicks')
        .select('product_id')
        .not('product_id', 'is', null)
        .gte('created_at', since.toISOString())
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown; error: DbError }>
  );
  if (error) {
    if (isMissingSchemaError(error)) return new Map();
    throw new Error(`No se pudo leer los clics: ${error.message}`);
  }
  const counts = new Map<string, number>();
  for (const { product_id } of rows) {
    if (product_id) counts.set(product_id, (counts.get(product_id) ?? 0) + 1);
  }
  return counts;
}

/** Los productos de esos ids, de a tandas (los ids viajan en la URL). */
export async function readProductsByIds(admin: SupabaseClient, ids: string[]): Promise<SocialProduct[]> {
  const rows: SocialProduct[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const part = ids.slice(i, i + ID_CHUNK);
    const read = await selectSocialProducts((columns) => admin.from('products').select(columns).in('id', part));
    if (read.error) throw new Error(`No se pudo leer los productos: ${read.error}`);
    for (const p of read.rows) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      rows.push(p);
    }
  }
  return rows;
}

/**
 * ¿Se puede mostrar en redes? A la venta y visible, con foto, y con su ficha
 * de Mercado Libre: sin ficha, el link de compra podría terminar en la portada
 * de Mercado Libre, y ahí no se manda a nadie (CLAUDE.md).
 */
export function canShowProduct(p: SocialProduct): boolean {
  return isOnSale(p) && typeof p.image_url === 'string' && p.image_url.trim() !== '' && mlCheckUrl(p.ml_product_id) !== null;
}

/** Un modelo con clics en la semana. */
export interface ClickedGroup<T extends SocialProduct = SocialProduct> {
  /** El que se muestra: el color más abierto que se puede mostrar (canShowProduct). */
  product: T;
  /** Los clics de la semana del modelo, sumando sus colores que siguen a la venta. */
  clicks: number;
  /** Todos los productos del modelo que tuvieron clics, se puedan mostrar o no. */
  members: T[];
}

/** Lo que une un producto a su modelo: su familia de Mercado Libre (o su id) y su nombre normalizado. Puro. */
export function modelKeysOf(p: Pick<SocialProduct, 'id' | 'name' | 'ml_family_id'>): string[] {
  return [p.ml_family_id ? `familia:${p.ml_family_id}` : `id:${p.id}`, `nombre:${normalizeName(p.name)}`];
}

/**
 * Los modelos ordenados por clics de la semana, del más abierto al menos.
 * Puro: recibe los productos con clics y cuántos tuvo cada uno.
 *
 * Los colores de un modelo (misma familia o mismo nombre) suman sus clics y
 * salen una sola vez; los clics de lo que ya no se vende no cuentan. Con menos
 * de `minClicks` un modelo no entra, y sin ningún color que se pueda mostrar
 * tampoco. A igual cantidad de clics, el orden es fijo (por id).
 */
export function rankMostClicked<T extends SocialProduct>(
  rows: T[],
  counts: ReadonlyMap<string, number>,
  minClicks: number = MOST_CLICKED_MIN
): ClickedGroup<T>[] {
  const byId = (a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  // Cada producto se une a su modelo por familia y por nombre; dos modelos que comparten una de las dos se juntan.
  const groupOf = new Map<string, number>();
  const groups: T[][] = [];
  for (const p of [...rows].sort(byId)) {
    const keys = modelKeysOf(p);
    const found = [...new Set(keys.map((k) => groupOf.get(k)).filter((g): g is number => g !== undefined))].sort((a, b) => a - b);
    let target: number;
    if (found.length === 0) {
      target = groups.length;
      groups.push([]);
    } else {
      target = found[0];
      for (const other of found.slice(1)) {
        groups[target].push(...groups[other]);
        groups[other] = [];
        for (const [k, g] of groupOf) if (g === other) groupOf.set(k, target);
      }
    }
    groups[target].push(p);
    for (const k of keys) groupOf.set(k, target);
  }

  const clicksOf = (p: T) => counts.get(p.id) ?? 0;
  const ranked: ClickedGroup<T>[] = [];
  for (const members of groups) {
    if (members.length === 0) continue;
    const clicks = members.filter((m) => isOnSale(m)).reduce((sum, m) => sum + clicksOf(m), 0);
    if (clicks < minClicks) continue;
    const product = members.filter(canShowProduct).sort((a, b) => clicksOf(b) - clicksOf(a) || byId(a, b))[0];
    if (!product) continue;
    ranked.push({ product, clicks, members: [...members].sort(byId) });
  }
  return ranked.sort((a, b) => b.clicks - a.clicks || byId(a.product, b.product));
}

/**
 * Lo más abierto de la semana, ya ordenado: lee los clics desde la medianoche
 * de Chile de hace seis días y los productos que los tuvieron. Solo lee.
 */
export async function readMostClicked(admin: SupabaseClient, now: Date): Promise<ClickedGroup[]> {
  const counts = await readClickCounts(admin, mostClickedSince(now));
  if (counts.size === 0) return [];
  const rows = await readProductsByIds(admin, [...counts.keys()]);
  return rankMostClicked(rows, counts);
}
