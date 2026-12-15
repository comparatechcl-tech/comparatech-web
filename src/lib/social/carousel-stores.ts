import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildStoresCarouselCaptions, type CarouselCaptions } from '@/lib/content/captions';
import { socialProductName } from '@/lib/content/social-name';
import type { CarouselSlideFile, PublishedCarousel } from '@/lib/social/carousel';
import { STORES_CAROUSEL_MARK, readCarouselMarks, type CarouselBatch } from '@/lib/social/carousel-marks';
import {
  addDays,
  carouselExpiry,
  carouselPath,
  carouselRangeLabel,
  chileDay,
  type CarouselSet,
  type CarouselStore,
} from '@/lib/social/carousel-url';
import { modelKeysOf, readProductsByIds } from '@/lib/social/most-clicked';
import { PIECE_STORES } from '@/lib/social/piece-url';
import { cheapestStorePrices, readStorePriceRows, socialCommission, type StorePrice } from '@/lib/social/store-prices';
import { isOnSale, type SocialProduct } from '@/lib/social/telegram';
import { getStore, storeOutboundUrl } from '@/lib/stores';
import { colorlessName } from '@/lib/store-match';

/**
 * El carrusel semanal "Top 5 en tiendas oficiales" para Instagram y Facebook
 * (propuesta 2, aprobada por el dueño el 13-12-2026): cinco productos con el
 * precio que se leyó hoy en Paris, Samsung o Xiaomi, que el dueño sube a mano
 * desde /admin/historias/carrusel/tiendas (o con el botón de Meta). Cada
 * lámina dice de qué tienda es el precio y a qué hora se leyó.
 *
 * Qué entra: un producto a la venta en el sitio, con foto, con la ficha más
 * barata de una tienda que paga comisión leída hoy (día de Chile, y en las
 * últimas 24 horas; lib/social/store-prices): así la portada y el cierre
 * pueden decir "Precios leídos el 14 de diciembre" sin mentir. La tienda nunca más cara que el último precio
 * que el sitio guardó de Mercado Libre (la misma regla de las historias). Un
 * color por modelo y dos por categoría como máximo.
 *
 * El orden: primero lo que más baja respecto del último precio guardado de
 * Mercado Libre (en porcentaje), y a igual diferencia la comisión. Es solo un
 * orden: ni las láminas ni el texto comparan precios ni dicen "más barato".
 *
 * Lleva su propia marca (STORES_CAROUSEL_MARK) con el precio de cada lámina.
 * Nada de esto sale solo ni le pregunta algo a Mercado Libre.
 */

export const STORES_CAROUSEL_RULES = {
  size: 5,
  /** Con menos no se arma. */
  minSize: 3,
  perCategory: 2,
  /**
   * Sin tope por tienda: con Paris bloqueando la lectura desde el 13-12-2026 y Samsung casi siempre más cara
   * que Mercado Libre, a veces solo Xiaomi tiene precios que sirven.
   */
  perStore: 5,
  /** Uno por semana. */
  everyDays: 7,
  /** El precio de la tienda, leído en las últimas 24 horas. */
  maxPriceAgeMs: 24 * 3_600_000,
};

export type StoresCarouselRules = typeof STORES_CAROUSEL_RULES;

export interface StorePick<T extends SocialProduct = SocialProduct> {
  product: T;
  offer: StorePrice;
}

/** ¿Se puede mostrar en el carrusel? A la venta y visible, con foto. Puro. */
function canShow(p: SocialProduct): boolean {
  return isOnSale(p) && typeof p.image_url === 'string' && p.image_url.trim() !== '';
}

/** Cuánto baja la tienda respecto del último precio guardado de Mercado Libre, de 0 a 1 (0 si no se sabe). Puro. */
function belowMl(p: SocialProduct, offer: StorePrice): number {
  return p.price > 0 ? (p.price - offer.price) / p.price : 0;
}

/**
 * Los productos del carrusel, en orden. Puro: recibe los productos y la ficha
 * más barata de cada uno (cheapestStorePrices).
 */
export function pickStoresCarousel<T extends SocialProduct>(
  products: T[],
  offers: Map<string, StorePrice>,
  rules: StoresCarouselRules = STORES_CAROUSEL_RULES
): StorePick<T>[] {
  const candidates: StorePick<T>[] = [];
  for (const product of products) {
    const offer = offers.get(product.id);
    if (!offer || !canShow(product)) continue;
    if (!(PIECE_STORES as readonly string[]).includes(offer.store)) continue;
    // Más caro que lo último que se vio en Mercado Libre no es una oferta (lib/social/store-prices).
    if (product.price > 0 && offer.price > product.price) continue;
    candidates.push({ product, offer });
  }
  const commission = (pick: StorePick<T>) => socialCommission({ price: pick.offer.price, offer_info: { source: 'tienda', store: pick.offer.store } });
  candidates.sort(
    (a, b) =>
      belowMl(b.product, b.offer) - belowMl(a.product, a.offer) ||
      commission(b) - commission(a) ||
      (a.product.id < b.product.id ? -1 : a.product.id > b.product.id ? 1 : 0)
  );

  const usedModels = new Set<string>();
  const perCategory = new Map<string, number>();
  const perStore = new Map<string, number>();
  const picks: StorePick<T>[] = [];
  for (const pick of candidates) {
    if (picks.length >= rules.size) break;
    // Sus claves de modelo y el nombre sin color: "Redmi Watch 6 Active Naranja" y "… Plateado" son uno.
    const keys = [...modelKeysOf(pick.product), `sin-color:${colorlessName(pick.product.name)}`];
    if (keys.some((key) => usedModels.has(key))) continue;
    const category = pick.product.category ?? '';
    if ((perCategory.get(category) ?? 0) >= rules.perCategory) continue;
    if ((perStore.get(pick.offer.store) ?? 0) >= rules.perStore) continue;
    keys.forEach((key) => usedModels.add(key));
    perCategory.set(category, (perCategory.get(category) ?? 0) + 1);
    perStore.set(pick.offer.store, (perStore.get(pick.offer.store) ?? 0) + 1);
    picks.push(pick);
  }
  return picks;
}

/** La lámina de un producto, con lo que muestra la tarjeta del admin. */
export interface StoresCarouselEntry extends CarouselSlideFile {
  id: string;
  rank: number;
  slug: string;
  name: string;
  brand: string | null;
  category: string;
  price: number;
  store: string;
  storeName: string;
  /** Cuándo se leyó el precio en la tienda. */
  checkedAt: string;
  /** La ficha en la tienda, sin parámetros de afiliado (para mirarla). */
  storeUrl: string;
  /** El link de compra con el programa de afiliados de la tienda, o null si no hay. */
  link: string | null;
}

export interface StoresCarousel {
  kind: 'tiendas';
  day: number;
  /** "el 14 de diciembre". */
  rangeLabel: string;
  cover: CarouselSlideFile;
  entries: StoresCarouselEntry[];
  closing: CarouselSlideFile;
  captions: CarouselCaptions;
}

/**
 * El carrusel listo para bajar: las direcciones firmadas de sus láminas, los
 * nombres de los archivos en orden y los textos. null si no alcanza o no se
 * pudo firmar alguna lámina. Puro.
 */
export function buildStoresCarousel(
  picks: StorePick[],
  opts: { now: Date; key: Buffer; siteUrl: string; minSize?: number }
): StoresCarousel | null {
  if (picks.length < (opts.minSize ?? STORES_CAROUSEL_RULES.minSize)) return null;
  const day = chileDay(opts.now);
  const set: CarouselSet = { kind: 'tiendas', day, ids: picks.map((pick) => pick.product.id), expiresAt: carouselExpiry(opts.now) };
  const prefix = `comparatech-top${picks.length}-tiendas-${String(day).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')}`;

  const coverPath = carouselPath({ type: 'portada', set }, opts.key);
  const closingPath = carouselPath({ type: 'cierre', set }, opts.key);
  if (!coverPath || !closingPath) return null;

  const entries: StoresCarouselEntry[] = [];
  for (const [i, pick] of picks.entries()) {
    const p = pick.product;
    const checkedAt = Math.floor(Date.parse(pick.offer.checkedAt) / 1000);
    if (!Number.isFinite(checkedAt) || checkedAt <= 0) return null;
    const image = carouselPath(
      {
        type: 'producto',
        set,
        item: {
          rank: i + 1,
          price: Math.round(pick.offer.price),
          dropAmount: 0,
          dropSince: 0,
          checkedAt,
          freeShipping: false,
          full: false,
          store: pick.offer.store as CarouselStore,
        },
      },
      opts.key
    );
    if (!image) return null;
    const safeSlug = p.slug.toLowerCase().replace(/[^a-z0-9-]+/g, '').slice(0, 60) || 'producto';
    entries.push({
      id: p.id,
      rank: i + 1,
      slug: p.slug,
      name: socialProductName(p),
      brand: p.brand,
      category: p.category,
      price: Math.round(pick.offer.price),
      store: pick.offer.store,
      storeName: pick.offer.storeName,
      checkedAt: new Date(checkedAt * 1000).toISOString(),
      storeUrl: pick.offer.url,
      link: (() => {
        const info = getStore(pick.offer.store);
        return info ? storeOutboundUrl(info, pick.offer.url) : null;
      })(),
      image,
      fileName: `${prefix}-${i + 1}-${safeSlug}.jpg`,
    });
  }

  const rangeLabel = carouselRangeLabel('tiendas', day);
  return {
    kind: 'tiendas',
    day,
    rangeLabel,
    cover: { image: coverPath, fileName: `${prefix}-0-portada.jpg` },
    entries,
    closing: { image: closingPath, fileName: `${prefix}-${picks.length + 1}-cierre.jpg` },
    captions: buildStoresCarouselCaptions(
      entries.map((e) => ({ name: e.name, price: e.price, storeName: e.storeName, checkedAt: e.checkedAt })),
      { siteUrl: opts.siteUrl }
    ),
  };
}

export interface StoresCarouselPage {
  carousel: StoresCarousel | null;
  /** Cuántos productos se eligieron (aunque no alcancen). */
  found: number;
  /** Cuántos productos tienen un precio de tienda leído hoy que sirve, antes del cupo. */
  candidates: number;
  published: PublishedCarousel | null;
  nextDay: number | null;
}

const MARKS_LOOKBACK_DAYS = 14;

/** Los precios de tienda que sirven ahora, por producto. */
async function readOffers(admin: SupabaseClient, now: Date): Promise<Map<string, StorePrice>> {
  const since = new Date(now.getTime() - STORES_CAROUSEL_RULES.maxPriceAgeMs);
  const rows = await readStorePriceRows(admin, since.toISOString());
  return cheapestStorePrices(rows, now.getTime(), STORES_CAROUSEL_RULES.maxPriceAgeMs);
}

/**
 * Lo que muestra /admin/historias/carrusel/tiendas. Si el de esta semana ya
 * se marcó como publicado, no se arma otro salvo que se pida (`force`).
 * Solo lee.
 */
export async function readStoresCarouselPage(
  admin: SupabaseClient,
  now: Date,
  key: Buffer,
  opts: { siteUrl: string; force?: boolean }
): Promise<StoresCarouselPage> {
  const batches = await readCarouselMarks(admin, new Date(now.getTime() - MARKS_LOOKBACK_DAYS * 86_400_000), STORES_CAROUSEL_MARK);
  const latest: CarouselBatch | undefined = batches[0];
  const nextDay = latest ? addDays(chileDay(new Date(latest.postedAt)), STORES_CAROUSEL_RULES.everyDays) : null;
  const thisWeek = latest !== undefined && nextDay !== null && chileDay(now) < nextDay;
  const offers = await readOffers(admin, now);
  const published = thisWeek ? await describeStoresBatch(admin, latest, offers) : null;
  // Solo lo leído hoy: la portada dice el día.
  const today = chileDay(now);
  for (const [id, offer] of offers) if (chileDay(new Date(offer.checkedAt)) !== today) offers.delete(id);

  if (thisWeek && !opts.force) return { carousel: null, found: 0, candidates: 0, published, nextDay };

  const products = await readProductsByIds(admin, [...offers.keys()]);
  const picks = pickStoresCarousel(products, offers);
  const candidates = products.filter((p) => {
    const offer = offers.get(p.id);
    return offer && canShow(p) && !(p.price > 0 && offer.price > p.price);
  }).length;
  return {
    carousel: buildStoresCarousel(picks, { now, key, siteUrl: opts.siteUrl }),
    found: picks.length,
    candidates,
    published,
    nextDay: thisWeek ? nextDay : null,
  };
}

/**
 * El precio de tienda de ahora de cada producto del carrusel, para revisar
 * antes de publicar en Meta: el mismo cálculo que armó las láminas.
 */
export async function readStoreOffersFor(admin: SupabaseClient, now: Date, ids: string[]): Promise<Map<string, StorePrice>> {
  const since = new Date(now.getTime() - STORES_CAROUSEL_RULES.maxPriceAgeMs);
  const rows = await readStorePriceRows(admin, since.toISOString(), ids);
  return cheapestStorePrices(rows, now.getTime(), STORES_CAROUSEL_RULES.maxPriceAgeMs);
}

/** Un carrusel marcado: el precio de cada lámina y el de la tienda ahora (null si ya no hay o no se vende). */
async function describeStoresBatch(admin: SupabaseClient, batch: CarouselBatch, offers: Map<string, StorePrice>): Promise<PublishedCarousel> {
  const products = await readProductsByIds(admin, [...new Set(batch.posts.map((post) => post.productId))]);
  const byId = new Map(products.map((p) => [p.id, p]));
  return {
    postedAt: batch.postedAt,
    postIds: batch.posts.map((post) => post.postId),
    items: batch.posts.map((post) => {
      const product = byId.get(post.productId);
      const offer = offers.get(post.productId);
      return {
        productId: post.productId,
        name: product ? socialProductName(product) : 'Un producto que ya no está en el sitio',
        postedPrice: post.postedPrice,
        priceNow: isOnSale(product) && offer ? Math.round(offer.price) : null,
      };
    }),
  };
}
