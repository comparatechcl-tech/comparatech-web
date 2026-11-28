import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildPopularCarouselCaptions, type CarouselCaptions } from '@/lib/content/captions';
import { socialProductName } from '@/lib/content/social-name';
import type { CarouselSlideFile, PublishedCarousel } from '@/lib/social/carousel';
import { POPULAR_CAROUSEL_MARK, readCarouselMarks, type CarouselBatch } from '@/lib/social/carousel-marks';
import { addDays, carouselExpiry, carouselPath, carouselRangeLabel, chileDay, type CarouselSet } from '@/lib/social/carousel-url';
import { mlCheckUrl } from '@/lib/social/live-price';
import { readMostClicked, readProductsByIds, type ClickedGroup } from '@/lib/social/most-clicked';
import { isOnSale, type SocialProduct } from '@/lib/social/telegram';

/**
 * El carrusel "Top 5, lo más popular" para Instagram y Facebook, que el dueño
 * sube a mano desde /admin/historias/carrusel/populares (o con su botón de
 * publicar en Meta). Sin precios: la portada, una lámina por producto con
 * "¿A cuánto está hoy?" y el cierre (lib/content/carousel-template).
 *
 * Son los más abiertos hacia Mercado Libre desde el sitio en la semana que
 * dice la portada: desde la medianoche de Chile de hace seis días hasta ahora
 * (lib/social/most-clicked). Un color por modelo, a la venta, con foto y con
 * su ficha, nunca más de dos por categoría, y el Top 5 real: lo que salió la
 * semana pasada puede volver a salir. Si no hay cinco sale con los que hay
 * (Top 4, Top 3), y con menos de tres no se arma.
 *
 * Lleva su propia marca (POPULAR_CAROUSEL_MARK, sin precio): no da por
 * publicado el carrusel de bajas ni esconde nada de lo que lleva precio. Nada
 * de esto sale solo ni le pregunta algo a Mercado Libre.
 */

export const POPULAR_CAROUSEL_RULES = {
  /** El "Top 5". */
  size: 5,
  /** Con menos no se arma: una portada, dos láminas y el cierre no son un top. */
  minSize: 3,
  perCategory: 2,
  /** Uno por semana: después de publicar uno, el próximo se arma a los siete días (por fecha en Chile). */
  everyDays: 7,
};

export type PopularCarouselRules = typeof POPULAR_CAROUSEL_RULES;

/** Un producto elegido y sus clics de la semana (sumando sus colores). */
export interface PopularPick<T extends SocialProduct = SocialProduct> {
  product: T;
  clicks: number;
}

/**
 * Los productos del carrusel, en orden. Puro: recibe lo más abierto de la
 * semana ya ordenado (rankMostClicked) y deja los cinco primeros, con dos por
 * categoría como máximo.
 */
export function pickPopularCarousel<T extends SocialProduct>(
  groups: ClickedGroup<T>[],
  rules: PopularCarouselRules = POPULAR_CAROUSEL_RULES
): PopularPick<T>[] {
  const perCategory = new Map<string, number>();
  const picks: PopularPick<T>[] = [];
  for (const group of groups) {
    if (picks.length >= rules.size) break;
    const category = group.product.category ?? '';
    const used = perCategory.get(category) ?? 0;
    if (used >= rules.perCategory) continue;
    perCategory.set(category, used + 1);
    picks.push({ product: group.product, clicks: group.clicks });
  }
  return picks;
}

/** La lámina de un producto, con lo que muestra la tarjeta del admin. Nunca un precio. */
export interface PopularCarouselEntry extends CarouselSlideFile {
  id: string;
  rank: number;
  slug: string;
  /** El nombre de redes: el mismo de la lámina y del texto. */
  name: string;
  brand: string | null;
  category: string;
  /** Clics de la semana hacia Mercado Libre, sumando los colores del modelo. */
  clicks: number;
  /** La ficha de Mercado Libre sin parámetros de afiliado (mirar no cuenta como clic). */
  mlUrl: string | null;
}

export interface PopularCarousel {
  kind: 'populares';
  /** El día del carrusel en Chile (AAAAMMDD). */
  day: number;
  /** "del 22 al 28 de noviembre". */
  rangeLabel: string;
  cover: CarouselSlideFile;
  entries: PopularCarouselEntry[];
  closing: CarouselSlideFile;
  captions: CarouselCaptions;
}

/**
 * El carrusel listo para bajar: las direcciones firmadas de sus láminas (las
 * de producto, con todo lo del precio en 0), los nombres de los archivos en
 * orden y los textos. null si no alcanza (menos de `minSize`) o no se pudo
 * firmar alguna lámina. Puro.
 */
export function buildPopularCarousel(
  picks: PopularPick[],
  opts: { now: Date; key: Buffer; siteUrl: string; minSize?: number }
): PopularCarousel | null {
  if (picks.length < (opts.minSize ?? POPULAR_CAROUSEL_RULES.minSize)) return null;
  const day = chileDay(opts.now);
  const set: CarouselSet = { kind: 'populares', day, ids: picks.map((pick) => pick.product.id), expiresAt: carouselExpiry(opts.now) };
  const prefix = `comparatech-top${picks.length}-populares-${String(day).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')}`;

  const coverPath = carouselPath({ type: 'portada', set }, opts.key);
  const closingPath = carouselPath({ type: 'cierre', set }, opts.key);
  if (!coverPath || !closingPath) return null;

  const entries: PopularCarouselEntry[] = [];
  for (const [i, pick] of picks.entries()) {
    const p = pick.product;
    const image = carouselPath(
      { type: 'producto', set, item: { rank: i + 1, price: 0, dropAmount: 0, dropSince: 0, checkedAt: 0, freeShipping: false, full: false } },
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
      clicks: pick.clicks,
      image,
      fileName: `${prefix}-${i + 1}-${safeSlug}.jpg`,
      mlUrl: mlCheckUrl(p.ml_product_id),
    });
  }

  const rangeLabel = carouselRangeLabel('populares', day);
  return {
    kind: 'populares',
    day,
    rangeLabel,
    cover: { image: coverPath, fileName: `${prefix}-0-portada.jpg` },
    entries,
    closing: { image: closingPath, fileName: `${prefix}-${picks.length + 1}-cierre.jpg` },
    captions: buildPopularCarouselCaptions(
      entries.map((e) => ({ name: e.name, category: e.category })),
      { rangeLabel, siteUrl: opts.siteUrl }
    ),
  };
}

export interface PopularCarouselPage {
  /** El carrusel para publicar, o null (no alcanza, o ya se publicó el de esta semana). */
  carousel: PopularCarousel | null;
  /** Cuántos productos se eligieron (aunque no alcancen para armarlo). */
  found: number;
  /** Cuántos modelos tuvieron 2 clics o más esta semana, antes del cupo y de la regla por categoría. */
  ranked: number;
  /** El último publicado en los últimos días, si hay. */
  published: PublishedCarousel | null;
  /** Si ya se publicó el de esta semana: desde qué día (AAAAMMDD) se arma el próximo. */
  nextDay: number | null;
}

/** Cuánto se mira hacia atrás en las marcas. */
const MARKS_LOOKBACK_DAYS = 14;

/**
 * Lo que muestra /admin/historias/carrusel/populares. Si el de esta semana
 * ya se marcó como publicado (hace menos de siete días), no se arma otro
 * salvo que se pida (`force`). Solo lee, y no le pregunta nada a Mercado
 * Libre.
 */
export async function readPopularCarouselPage(
  admin: SupabaseClient,
  now: Date,
  key: Buffer,
  opts: { siteUrl: string; force?: boolean }
): Promise<PopularCarouselPage> {
  const batches = await readCarouselMarks(admin, new Date(now.getTime() - MARKS_LOOKBACK_DAYS * 86_400_000), POPULAR_CAROUSEL_MARK);
  const latest: CarouselBatch | undefined = batches[0];
  const nextDay = latest ? addDays(chileDay(new Date(latest.postedAt)), POPULAR_CAROUSEL_RULES.everyDays) : null;
  const thisWeek = latest !== undefined && nextDay !== null && chileDay(now) < nextDay;
  const published = thisWeek ? await describePopularBatch(admin, latest) : null;

  if (thisWeek && !opts.force) return { carousel: null, found: 0, ranked: 0, published, nextDay };

  const groups = await readMostClicked(admin, now);
  const picks = pickPopularCarousel(groups);
  return {
    carousel: buildPopularCarousel(picks, { now, key, siteUrl: opts.siteUrl }),
    found: picks.length,
    ranked: groups.length,
    published,
    nextDay: thisWeek ? nextDay : null,
  };
}

/** Un carrusel marcado, con el nombre de cada producto y si sigue a la venta (priceNow null si ya no). */
async function describePopularBatch(admin: SupabaseClient, batch: CarouselBatch): Promise<PublishedCarousel> {
  const products = await readProductsByIds(admin, [...new Set(batch.posts.map((post) => post.productId))]);
  const byId = new Map(products.map((p) => [p.id, p]));
  return {
    postedAt: batch.postedAt,
    postIds: batch.posts.map((post) => post.postId),
    items: batch.posts.map((post) => {
      const product = byId.get(post.productId);
      return {
        productId: post.productId,
        name: product ? socialProductName(product) : 'Un producto que ya no está en el sitio',
        postedPrice: null,
        priceNow: isOnSale(product) ? product.price : null,
      };
    }),
  };
}
