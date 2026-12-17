/**
 * El precio de otras tiendas en las redes (pedido del dueño, 13-12-2026).
 *
 * Desde el 23-11-2026 Mercado Libre no entrega precios: en redes solo sale lo
 * que se revisó a mano o llegó del canal. Paris, Samsung y Xiaomi sí se leen
 * solos (lib/store-sync), así que un producto con el precio de una de ellas
 * leído hace poco también puede salir, diciendo de qué tienda es.
 *
 * La regla: de cada producto se usa el precio más bajo entre los que se
 * revisaron dentro del plazo de la red (el de Mercado Libre revisado a mano o
 * del canal, y el de cada tienda con programa de afiliados). Con empate gana
 * Mercado Libre. El de otra tienda entra solo si no pasa del último precio
 * que el sitio guardó de Mercado Libre, aunque sea viejo: la prueba del
 * 13-12-2026 propuso un Galaxy S26 de Samsung a $1.209.990 que en Mercado
 * Libre se vio a $649.990, y eso no es una oferta. El precio de otra tienda
 * va sin descuento ni envío: de esa oferta solo se sabe el precio.
 *
 * Nada de esto se guarda en la tabla de productos: es una copia en memoria con
 * offer_info.source = 'tienda' (lib/price-freshness: STORE_PRICE_SOURCE).
 * Todo lo que arma o vuelve a leer una pieza (plan, historias, videos, el
 * tablero, las marcas) pasa por acá, para que el precio sea siempre el mismo.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { STORE_PRICE_SOURCE, priceCheckedWithin, priceOnlyKnown, priceStoreOf } from '@/lib/price-freshness';
import { publicStoreOffers, type StoreOfferRow } from '@/lib/store-offers';
import { getStore, storeOutboundUrl } from '@/lib/stores';
import { estimateCommission } from '@/lib/commission';

/**
 * La comisión de cada tienda por una venta (términos de Awin, 2026-12): la
 * usan el orden de lo que sale y la cifra que ve el dueño en el admin.
 */
export const STORE_COMMISSION: Readonly<Record<string, number>> = { paris: 0.022, samsung: 0.033, xiaomi: 0.03 };

/** Lo que hace falta de cada ficha de otra tienda. */
export type StorePriceRow = Pick<
  StoreOfferRow,
  'product_id' | 'store' | 'url' | 'external_id' | 'seller' | 'price' | 'checked_at' | 'status'
>;

export interface StorePrice {
  store: string;
  storeName: string;
  price: number;
  checkedAt: string;
  /** La ficha en la tienda, sin parámetros de afiliado. */
  url: string;
}

/** Lo mínimo de un producto que se puede cambiar por el precio de otra tienda. */
export interface PricedProduct {
  id: string;
  price: number;
  original_price: number | null;
  price_checked_at: string | null;
  offer_info?: unknown;
}

/**
 * La ficha más barata de cada producto entre las tiendas que pagan comisión,
 * leída dentro de `maxAgeMs`. Solo las que el sitio también mostraría
 * (publicStoreOffers: activa, con precio, dirección de esa tienda). Pura.
 */
export function cheapestStorePrices(rows: StorePriceRow[], now: number, maxAgeMs: number): Map<string, StorePrice> {
  const byProduct = new Map<string, StorePriceRow[]>();
  for (const row of rows) {
    const list = byProduct.get(row.product_id) ?? [];
    list.push(row);
    byProduct.set(row.product_id, list);
  }
  const result = new Map<string, StorePrice>();
  for (const [productId, list] of byProduct) {
    const best = publicStoreOffers(list, now).find(
      (offer) => offer.commission && priceCheckedWithin(offer.checkedAt, maxAgeMs, now)
    );
    if (best) {
      result.set(productId, {
        store: best.store,
        storeName: best.storeName,
        price: best.price,
        checkedAt: best.checkedAt,
        url: best.url,
      });
    }
  }
  return result;
}

/** ¿El precio guardado del producto sirve para la red: revisado a mano o del canal, dentro del plazo? */
function ownPriceUsable(product: PricedProduct, now: number, maxAgeMs: number): boolean {
  return priceOnlyKnown(product) && priceStoreOf(product) === null && priceCheckedWithin(product.price_checked_at, maxAgeMs, now);
}

/**
 * El producto con el precio de otra tienda, si esa tienda lo tiene más barato
 * que el precio propio que sirve (o si el propio no sirve). Si no, el mismo
 * producto. Pura.
 */
export function withStorePrice<T extends PricedProduct>(
  product: T,
  offer: StorePrice | undefined,
  now: number,
  maxAgeMs: number
): T {
  if (!offer) return product;
  // Más caro que lo último que se vio en Mercado Libre no se ofrece, aunque ese precio sea viejo.
  if (product.price > 0 && offer.price > product.price) return product;
  if (ownPriceUsable(product, now, maxAgeMs) && product.price <= offer.price) return product;
  return {
    ...product,
    price: offer.price,
    // De la oferta de otra tienda solo se sabe el precio: nada de cifra tachada, envío ni ocasión.
    original_price: null,
    price_checked_at: offer.checkedAt,
    offer_info: { source: STORE_PRICE_SOURCE, store: offer.store, store_url: offer.url },
  };
}

/**
 * La comisión estimada de una venta al precio que lleva el producto: con la
 * tasa de la tienda si el precio es de otra tienda, y si no, la de Mercado
 * Libre (lib/commission).
 */
export function socialCommission(product: { price: number; offer_info?: unknown; ml_root_category?: string | null }): number {
  const store = priceStoreOf(product);
  const rate = store ? STORE_COMMISSION[store] : undefined;
  if (store) return Math.round(product.price * (rate ?? 0));
  return estimateCommission(product.price, product.ml_root_category ?? null);
}

/** El nombre de la tienda del precio ("Paris"), o null si es de Mercado Libre. */
export function storeNameOf(product: { offer_info?: unknown }): string | null {
  return getStore(priceStoreOf(product))?.name ?? null;
}

/**
 * El link de compra cuando el precio es de otra tienda: la ficha en esa tienda
 * con el link de afiliado de Awin (lib/stores: storeOutboundUrl). null si el
 * precio es de Mercado Libre: ahí manda el link de siempre.
 */
export function storeLinkOf(product: { offer_info?: unknown }): string | null {
  const store = getStore(priceStoreOf(product));
  const url = (product.offer_info as { store_url?: unknown } | null | undefined)?.store_url;
  return store && typeof url === 'string' && url.startsWith('https://') ? storeOutboundUrl(store, url) : null;
}

// ---------------------------------------------------------------------------
// Lectura

const COLUMNS = 'product_id, store, url, external_id, seller, price, checked_at, status';
const PAGE_SIZE = 1000;
const MAX_ROWS = 20_000;
const ID_CHUNK = 200;

type DbError = { code?: string; message: string } | null;

/**
 * Las fichas activas leídas desde `since`: de todos los productos, o de los
 * de `ids`. Nunca lanza: sin la tabla (migración 0022) o con un error, no hay
 * precios de otras tiendas y las redes siguen como antes.
 */
export async function readStorePriceRows(
  admin: SupabaseClient,
  since: string,
  ids?: readonly string[]
): Promise<StorePriceRow[]> {
  const rows: StorePriceRow[] = [];
  try {
    if (ids) {
      for (let i = 0; i < ids.length; i += ID_CHUNK) {
        const { data, error } = (await admin
          .from('store_offers')
          .select(COLUMNS)
          .eq('status', 'activo')
          .gte('checked_at', since)
          .in('product_id', ids.slice(i, i + ID_CHUNK))) as { data: unknown; error: DbError };
        if (error) return [];
        rows.push(...((data ?? []) as StorePriceRow[]));
      }
      return rows;
    }
    for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
      const { data, error } = (await admin
        .from('store_offers')
        .select(COLUMNS)
        .eq('status', 'activo')
        .gte('checked_at', since)
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1)) as { data: unknown; error: DbError };
      if (error) return [];
      const batch = (data ?? []) as StorePriceRow[];
      rows.push(...batch);
      if (batch.length < PAGE_SIZE) break;
    }
  } catch {
    return [];
  }
  return rows;
}

/**
 * Los productos con el precio más bajo de hoy (withStorePrice), leyendo las
 * fichas de esos mismos productos. Para lo que vuelve a leer productos por id
 * (el tablero de videos, las historias ya subidas, las marcas): así una pieza
 * armada con el precio de Paris se reconoce como la misma.
 */
export async function applyStorePrices<T extends PricedProduct>(
  admin: SupabaseClient,
  rows: T[],
  now: Date,
  maxAgeMs: number
): Promise<T[]> {
  if (rows.length === 0) return rows;
  const since = new Date(now.getTime() - maxAgeMs).toISOString();
  const offers = cheapestStorePrices(
    await readStorePriceRows(
      admin,
      since,
      rows.map((p) => p.id)
    ),
    now.getTime(),
    maxAgeMs
  );
  return rows.map((p) => withStorePrice(p, offers.get(p.id), now.getTime(), maxAgeMs));
}
