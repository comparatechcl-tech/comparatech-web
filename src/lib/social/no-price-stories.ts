import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { socialProductName } from '@/lib/content/social-name';
import { resolveOutboundUrl } from '@/lib/outbound';
import { priceCheckedWithin } from '@/lib/price-freshness';
import { readAffiliateSettings, type AffiliateSettings } from '@/lib/settings';
import { isMissingSchemaError } from '@/lib/supabase/errors';
import { dayRangeLabel, chileDay } from '@/lib/social/carousel-url';
import { mlCheckUrl } from '@/lib/social/live-price';
import { modelKeysOf, mostClickedFirstDay, readMostClicked, readProductsByIds, type ClickedGroup } from '@/lib/social/most-clicked';
import { NETWORK_RULES, NO_PRICE_STORY_MARK } from '@/lib/social/networks';
import { noPriceSnapshot, piecePath } from '@/lib/social/piece-url';
import { STORY_NETWORKS, isStoryNetwork, type StoryMarks } from '@/lib/social/story-networks';
import { isOnSale, type SocialProduct } from '@/lib/social/telegram';

/**
 * Historias sin precio, "¿A cuánto está hoy?", que el dueño sube a mano desde
 * /admin/historias/sin-precio: la foto, el nombre y "Mira el precio de hoy en
 * Mercado Libre", sin precio, descuento ni envío (lib/content/offer-template,
 * noPrice). Sirven cualquier día, aunque nadie haya revisado un precio: desde
 * el 23-11-2026 Mercado Libre no le entrega precios al sitio.
 *
 * Qué se propone: lo más abierto hacia Mercado Libre desde el sitio en la
 * semana (lib/social/most-clicked), un color por modelo, a la venta, con
 * foto y con su ficha. Quedan fuera:
 * - lo que tiene un precio revisado en las últimas 6 horas: eso ya sale en
 *   /admin/historias, con su precio;
 * - lo que ya salió como historia sin precio en los últimos 14 días: sin
 *   esto saldría casi siempre lo mismo (el Switch 2 se lleva uno de cada
 *   cinco clics).
 * Nunca más de dos por categoría, y hasta seis para elegir.
 *
 * Llevan su propia marca (NO_PRICE_STORY_MARK, posted_price null): una
 * historia sin precio no esconde el producto de las historias, los reels ni
 * el carrusel que sí llevan precio. Nada de esto sale solo, y nada consulta a
 * Mercado Libre.
 */

export const NO_PRICE_STORY_RULES = {
  /** Las que se muestran para elegir. */
  maxPosts: 6,
  /** Como en las demás listas: nunca más de dos por categoría. */
  perCategory: 2,
  /** Un producto con historia sin precio no vuelve a proponerse en estos días. */
  repeatAfterDays: 14,
  /**
   * Lo que tiene un precio revisado hace esto o menos ya sale en Historias, con
   * su precio: el mismo plazo de STORY_RULES (lib/social/stories), que lo toma
   * de NETWORK_RULES. De ahí y no de stories, que arrastra el historial de precios.
   */
  freshPriceMs: NETWORK_RULES.maxPriceAgeMs,
};

export type NoPriceStoryRules = typeof NO_PRICE_STORY_RULES;

/** Lo que dura una historia en Instagram (lo mismo que STORY_LIFETIME_MS): lo marcado en ese rato sigue a mano. */
const STORY_LIFETIME_MS = 24 * 3_600_000;

/** Un producto elegido y sus clics de la semana (sumando sus colores). */
export interface NoPriceStoryPick<T extends SocialProduct = SocialProduct> {
  product: T;
  clicks: number;
}

/**
 * Las historias sin precio para proponer. Puro: recibe lo más abierto de la
 * semana ya ordenado (rankMostClicked) y los productos que ya tuvieron una
 * historia sin precio en los últimos días (`posted`). Un modelo queda fuera si
 * alguno de sus colores tiene un precio recién revisado o ya salió.
 */
export function pickNoPriceStories<T extends SocialProduct>(
  groups: ClickedGroup<T>[],
  opts: {
    now: Date;
    posted: ReadonlySet<string>;
    /** Los modelos (modelKeysOf) de lo que ya salió: cuenta aunque haya salido otro color, sin clics esta semana. */
    postedModels?: ReadonlySet<string>;
  },
  rules: NoPriceStoryRules = NO_PRICE_STORY_RULES
): NoPriceStoryPick<T>[] {
  const now = opts.now.getTime();
  const perCategory = new Map<string, number>();
  const picks: NoPriceStoryPick<T>[] = [];
  const postedModel = (m: T) => modelKeysOf(m).some((k) => opts.postedModels?.has(k));
  for (const group of groups) {
    if (picks.length >= rules.maxPosts) break;
    if (group.members.some((m) => isOnSale(m) && priceCheckedWithin(m.price_checked_at, rules.freshPriceMs, now))) continue;
    if (group.members.some((m) => opts.posted.has(m.id) || postedModel(m))) continue;
    const category = group.product.category ?? '';
    const used = perCategory.get(category) ?? 0;
    if (used >= rules.perCategory) continue;
    perCategory.set(category, used + 1);
    picks.push({ product: group.product, clicks: group.clicks });
  }
  return picks;
}

/** Lo que muestra cada tarjeta de /admin/historias/sin-precio. Nunca un precio. */
export interface NoPriceStoryItem {
  id: string;
  slug: string;
  /** El nombre de redes: el mismo de la imagen. */
  name: string;
  brand: string | null;
  /** Clics de la semana hacia Mercado Libre, sumando los colores del modelo. null en las ya subidas. */
  clicks: number | null;
  /** Ruta firmada de la pieza 9:16 sin precio ('sinprecio'), sin dominio. */
  image: string;
  /** El mismo destino que el botón de compra del sitio: es el que va en el sticker. */
  link: string;
  fileName: string;
  /** La ficha de Mercado Libre sin parámetros de afiliado (mirar no cuenta como clic). */
  mlUrl: string | null;
}

/** Lo que hace falta para subir la historia sin precio de un producto. null si no se pudo firmar la imagen. Puro. */
export function buildNoPriceStoryItem(
  product: SocialProduct,
  clicks: number | null,
  opts: { now: Date; settings: AffiliateSettings; key: Buffer }
): NoPriceStoryItem | null {
  const image = piecePath(noPriceSnapshot(product.id, opts.now), opts.key);
  if (!image) return null;
  const safeSlug = product.slug.toLowerCase().replace(/[^a-z0-9-]+/g, '').slice(0, 80) || 'producto';
  return {
    id: product.id,
    slug: product.slug,
    name: socialProductName(product),
    brand: product.brand,
    clicks,
    image,
    link: resolveOutboundUrl(product, opts.settings),
    fileName: `comparatech-${safeSlug}-historia-sin-precio.jpg`,
    mlUrl: mlCheckUrl(product.ml_product_id),
  };
}

interface MarkRow {
  id: number;
  product_id: string | null;
  channel: string;
  posted_at: string;
}

/** Las marcas de historia sin precio desde `since`, de la más nueva a la más antigua. Sin la tabla, ninguna. */
async function readNoPriceMarks(admin: SupabaseClient, since: Date, onlyPublished: boolean, limit: number): Promise<MarkRow[]> {
  let query = admin
    .from('social_posts')
    .select('id, product_id, channel, posted_at')
    .in('channel', [...STORY_NETWORKS])
    .eq('caption', NO_PRICE_STORY_MARK);
  query = onlyPublished ? query.eq('status', 'publicado') : query.neq('status', 'error');
  const { data, error } = await query.gte('posted_at', since.toISOString()).order('posted_at', { ascending: false }).limit(limit);
  if (error) {
    if (isMissingSchemaError(error)) return [];
    throw new Error(`No se pudo leer las historias sin precio: ${error.message}`);
  }
  return (data ?? []) as MarkRow[];
}

/**
 * Los productos con una historia sin precio marcada desde `since` (en cualquier
 * red). Son unas pocas al día: en 14 días, muy por debajo de las 1.000 filas
 * que entrega Supabase por respuesta.
 */
export async function readNoPriceStoryHistory(admin: SupabaseClient, since: Date): Promise<Set<string>> {
  const rows = await readNoPriceMarks(admin, since, false, 1000);
  return new Set(rows.map((row) => row.product_id).filter((id): id is string => Boolean(id)));
}

export interface NoPriceStoryPage {
  items: NoPriceStoryItem[];
  /** "del 22 al 28 de noviembre": los días que cuentan los clics. */
  rangeLabel: string;
  /** Cuántos modelos tuvieron clics suficientes esta semana, antes de sacar lo ya subido o con precio de hoy. */
  ranked: number;
}

/**
 * Las historias sin precio para proponer ahora (pickNoPriceStories), con la
 * imagen firmada y el link de cada una. Solo lee, y no le pregunta nada a
 * Mercado Libre.
 */
export async function readNoPriceStoryPicks(admin: SupabaseClient, now: Date, key: Buffer): Promise<NoPriceStoryPage> {
  const since = new Date(now.getTime() - NO_PRICE_STORY_RULES.repeatAfterDays * 86_400_000);
  const [groups, posted, settings] = await Promise.all([
    readMostClicked(admin, now),
    readNoPriceStoryHistory(admin, since),
    readAffiliateSettings(admin),
  ]);
  // El modelo de lo que ya salió, para no repetirlo con otro color que esta semana no tuvo clics.
  const postedModels = new Set((await readProductsByIds(admin, [...posted])).flatMap((p) => modelKeysOf(p)));
  const items = pickNoPriceStories(groups, { now, posted, postedModels })
    .map((pick) => buildNoPriceStoryItem(pick.product, pick.clicks, { now, settings, key }))
    .filter((item): item is NoPriceStoryItem => item !== null);
  return { items, rangeLabel: dayRangeLabel(mostClickedFirstDay(now), chileDay(now)), ranked: groups.length };
}

/** Una historia sin precio ya marcada, para llevarla a otra red o deshacer la marca. */
export interface PostedNoPriceStory extends NoPriceStoryItem {
  /** La marca más nueva, de cualquier red. */
  postId: number;
  postedAt: string;
  /** En qué redes está marcada: el id de la marca por red. */
  marks: StoryMarks;
  /** false si ya no está a la venta: la historia sigue arriba y hay que borrarla. Sin imagen ni Compartir. */
  onSale: boolean;
}

/**
 * Las historias sin precio marcadas en las últimas 24 horas (lo que dura una
 * historia), una por producto y con sus marcas por red: después de subirla a
 * una red hay que tenerla a mano para las demás. Solo lee.
 */
export async function readPostedNoPriceStories(admin: SupabaseClient, now: Date, key: Buffer): Promise<PostedNoPriceStory[]> {
  const rows = await readNoPriceMarks(admin, new Date(now.getTime() - STORY_LIFETIME_MS), true, 60);
  const latest = new Map<string, MarkRow>();
  const marksOf = new Map<string, StoryMarks>();
  for (const row of rows) {
    if (!row.product_id || !isStoryNetwork(row.channel)) continue;
    if (!latest.has(row.product_id)) latest.set(row.product_id, row);
    const marks = marksOf.get(row.product_id) ?? {};
    if (!marks[row.channel]) marks[row.channel] = row.id;
    marksOf.set(row.product_id, marks);
  }
  if (latest.size === 0) return [];

  const [products, settings] = await Promise.all([readProductsByIds(admin, [...latest.keys()]), readAffiliateSettings(admin)]);
  const known = new Map(products.map((p) => [p.id, p]));
  const stories: PostedNoPriceStory[] = [];
  for (const [productId, row] of latest) {
    const product = known.get(productId);
    if (!product) continue;
    const item = buildNoPriceStoryItem(product, null, { now, settings, key });
    if (!item) continue;
    stories.push({ ...item, postId: row.id, postedAt: row.posted_at, marks: marksOf.get(productId) ?? {}, onSale: isOnSale(product) });
  }
  return stories;
}
