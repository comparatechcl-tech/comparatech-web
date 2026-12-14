import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isMissingSchemaError } from '@/lib/supabase/errors';
import { fetchAllRows } from '@/lib/admin-stats';
import {
  BUY_LINK_PREFIX,
  SITE_LINK_PREFIX,
  buildCaption,
  captionDiscount,
  mlPhotoJpg,
  type CaptionProduct,
} from '@/lib/content/captions';
import { estimateCommission } from '@/lib/commission';
import { validationValue, type ClickCounts } from '@/lib/manual-price';
import { TREND_BOOST, trendMatcher } from '@/lib/trends';
import { resolveOutboundUrl } from '@/lib/outbound';
import { priceOnlyKnown } from '@/lib/price-freshness';
import { cheapestStorePrices, readStorePriceRows, socialCommission, withStorePrice } from '@/lib/social/store-prices';
import { readAffiliateSettings, type AffiliateSettings } from '@/lib/settings';
import { interestScore, pickVaried, type InterestEvidence, type InterestScore } from '@/lib/social/interest';
import { shortProductName } from '@/lib/text';
import { SITE_URL } from '@/lib/site';

/**
 * Canal de Telegram que se publica solo.
 *
 * Es el único canal de redes que se puede automatizar sin pedir permisos a
 * una plataforma: un bot publica las mejores ofertas del día (ver
 * /api/cron/social-telegram) y después mantiene los posts al día. Un post
 * con un precio que ya no existe es peor que no publicar: quien llega a ML
 * y ve otro precio no vuelve a confiar en el canal. Por eso, durante 7
 * días, si el precio se mueve 3% o más se corrige el texto, y si la oferta
 * termina el post lo dice y pierde el botón.
 *
 * Sin TELEGRAM_BOT_TOKEN o TELEGRAM_CHANNEL_ID no hace nada: el resto del
 * sitio funciona igual. El token vive solo en las variables de entorno,
 * nunca en site_settings (que es de lectura pública).
 */

export interface TelegramConfig {
  token: string;
  chatId: string;
}

export function telegramConfig(env: NodeJS.ProcessEnv = process.env): TelegramConfig | null {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.TELEGRAM_CHANNEL_ID?.trim();
  return token && chatId ? { token, chatId } : null;
}

/** Telegram corta los pies de foto en 1024 caracteres. */
export const TELEGRAM_CAPTION_MAX = 1024;
export const TELEGRAM_BUTTON_TEXT = 'Ver oferta en Mercado Libre';
// No dice "oferta terminada": el post también se cierra cuando el producto
// se ocultó o se sacó del sitio con el precio intacto.
export const TELEGRAM_ENDED_TEXT = '⚠️ Publicación retirada';

const API_TIMEOUT_MS = 10_000;

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Pie de foto en HTML, dentro del máximo de Telegram. Si no cabe, se saca
 * primero el link a la ficha (el botón ya lleva a la compra); el precio y
 * su hora no se cortan nunca.
 */
export function telegramCaption(product: CaptionProduct, link: string, now: Date): string {
  const text = buildCaption(product, 'telegram', { now, siteUrl: SITE_URL, link });
  const html = escapeHtml(text);
  if (html.length <= TELEGRAM_CAPTION_MAX) return html;

  // Se sacan líneas enteras, por su comienzo exacto (hay un gancho que
  // también empieza con 🔎). Cortar por el final dejaría el link a medias
  // y se llevaría los hashtags.
  const without = (...prefixes: string[]) =>
    escapeHtml(
      text
        .split('\n')
        .filter((line) => !prefixes.some((prefix) => line.startsWith(prefix)))
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
    );
  const withoutSite = without(SITE_LINK_PREFIX);
  if (withoutSite.length <= TELEGRAM_CAPTION_MAX) return withoutSite;
  // El botón ya lleva a la compra: el link escrito sale entero.
  return without(SITE_LINK_PREFIX, BUY_LINK_PREFIX).slice(0, TELEGRAM_CAPTION_MAX);
}

/** Texto del post cuando el producto ya no está a la venta (o se sacó del sitio). */
export function endedCaption(product: Pick<CaptionProduct, 'name'> | null): string {
  const lines = [TELEGRAM_ENDED_TEXT];
  if (product) lines.push(escapeHtml(shortProductName(product.name)));
  lines.push('Ya no mostramos este producto. Revisa las publicaciones más recientes del canal.');
  return lines.join('\n');
}

type ApiResult<T> = { ok: true; result: T } | { ok: false; error: string };

async function callApi<T>(cfg: TelegramConfig, method: string, body: Record<string, unknown>): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${cfg.token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => null)) as
      | { ok: boolean; result?: T; description?: string }
      | null;
    if (json?.ok && json.result !== undefined) return { ok: true, result: json.result };
    // La descripción de Telegram nunca incluye el token: se puede guardar.
    return { ok: false, error: json?.description ?? `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Telegram no respondió' };
  }
}

function buyButton(url: string) {
  return { inline_keyboard: [[{ text: TELEGRAM_BUTTON_TEXT, url }]] };
}

/**
 * Publica la foto con su texto y el botón de compra. Si Telegram no logra
 * bajar la foto de ML, publica el texto solo: el post vale por el precio y
 * el link, no por la imagen.
 */
export async function sendPhoto(
  cfg: TelegramConfig,
  post: { photoUrl: string; caption: string; buttonUrl: string }
): Promise<{ ok: true; messageId: number } | { ok: false; error: string }> {
  const photo = await callApi<{ message_id: number }>(cfg, 'sendPhoto', {
    chat_id: cfg.chatId,
    photo: mlPhotoJpg(post.photoUrl),
    caption: post.caption,
    parse_mode: 'HTML',
    reply_markup: buyButton(post.buttonUrl),
  });
  if (photo.ok) return { ok: true, messageId: photo.result.message_id };

  const text = await callApi<{ message_id: number }>(cfg, 'sendMessage', {
    chat_id: cfg.chatId,
    text: post.caption,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    reply_markup: buyButton(post.buttonUrl),
  });
  if (text.ok) return { ok: true, messageId: text.result.message_id };
  return { ok: false, error: `${photo.error} / ${text.error}` };
}

/**
 * Cambia el texto de un post. Sin buttonUrl el botón se quita (un array
 * vacío es la forma de sacarlo). Si el post se publicó como texto porque la
 * foto falló, se edita el texto en vez del pie de foto.
 */
export async function editMessageCaption(
  cfg: TelegramConfig,
  messageId: number,
  caption: string,
  buttonUrl: string | null
): Promise<{ ok: true } | { ok: false; error: string }> {
  const markup = buttonUrl ? buyButton(buttonUrl) : { inline_keyboard: [] };
  const result = await callApi<unknown>(cfg, 'editMessageCaption', {
    chat_id: cfg.chatId,
    message_id: messageId,
    caption,
    parse_mode: 'HTML',
    reply_markup: markup,
  });
  if (result.ok || /not modified/i.test(result.error)) return { ok: true };
  if (/no caption|there is no caption/i.test(result.error)) {
    const text = await callApi<unknown>(cfg, 'editMessageText', {
      chat_id: cfg.chatId,
      message_id: messageId,
      text: caption,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: markup,
    });
    if (text.ok || /not modified/i.test(text.error)) return { ok: true };
    return { ok: false, error: text.error };
  }
  return { ok: false, error: result.error };
}

// ---------------------------------------------------------------------------
// Lectura de productos con migraciones que pueden faltar.

/** Columnas que necesitan el texto, el botón y la selección. */
export const SOCIAL_BASE_COLUMNS = [
  'id',
  'slug',
  'name',
  'brand',
  'category',
  'price',
  'original_price',
  'image_url',
  'affiliate_url',
  'ml_product_id',
  'ml_family_id',
  'price_checked_at',
  'created_at',
  'seller_reputation',
  'seller_sales_count',
  'is_active',
  'is_hidden',
  // Para el nombre en redes (lib/content/social-name).
  'ml_domain_id',
  'specs',
].join(',');

const COLUMNS_0016 = 'offer_info,ml_root_category';
const COLUMNS_0017 = 'deleted_at,rrss_published_at,rrss_channel';

export interface SocialProduct extends CaptionProduct {
  /** Cuándo se agregó al sitio: dice si el primer registro del historial es su precio de partida. */
  created_at?: string | null;
  brand: string | null;
  category: string;
  image_url: string;
  affiliate_url: string;
  ml_product_id: string | null;
  ml_family_id?: string | null;
  is_active: boolean;
  is_hidden: boolean;
  ml_root_category?: string | null;
  deleted_at?: string | null;
  rrss_published_at?: string | null;
  rrss_channel?: string | null;
}

type QueryResult = { data: unknown; error: { code?: string; message: string } | null };

/**
 * Prueba de la lectura más completa a la mínima. `has0017` dice si la
 * consulta puede filtrar por deleted_at y las columnas de redes.
 */
export async function selectSocialProducts(
  run: (columns: string, has0017: boolean) => PromiseLike<QueryResult>
): Promise<{ rows: SocialProduct[]; has0017: boolean; error: string | null }> {
  const tiers = [
    { columns: `${SOCIAL_BASE_COLUMNS},${COLUMNS_0016},${COLUMNS_0017}`, has0017: true },
    { columns: `${SOCIAL_BASE_COLUMNS},${COLUMNS_0016}`, has0017: false },
    { columns: `${SOCIAL_BASE_COLUMNS},${COLUMNS_0017}`, has0017: true },
    { columns: SOCIAL_BASE_COLUMNS, has0017: false },
  ];
  let last: QueryResult = { data: null, error: null };
  for (const tier of tiers) {
    last = await run(tier.columns, tier.has0017);
    if (last.error && isMissingSchemaError(last.error)) continue;
    if (last.error) return { rows: [], has0017: tier.has0017, error: last.error.message };
    return { rows: (last.data ?? []) as SocialProduct[], has0017: tier.has0017, error: null };
  }
  return { rows: [], has0017: false, error: last.error?.message ?? null };
}

/**
 * Los productos a la venta con precio revisado desde `freshSince`.
 *
 * De a páginas y con un orden fijo: Supabase corta cada respuesta en 1.000
 * filas sin avisar, y sin esto se elegiría entre mil productos cualesquiera.
 * Sin repetidos: si una fila cambia entre dos páginas puede volver a salir.
 *
 * Con `stores`, también los que tienen el precio de otra tienda leído desde
 * `freshSince`, y cada producto con el precio más bajo entre Mercado Libre y
 * esas tiendas (lib/social/store-prices). Telegram y el carrusel de bajas no
 * lo piden: su texto y su botón son de Mercado Libre.
 */
export async function readFreshSocialProducts(
  admin: SupabaseClient,
  freshSince: string,
  opts: { stores?: { now: Date } } = {}
): Promise<{ rows: SocialProduct[]; error: string | null }> {
  const own = await readOwnFreshSocialProducts(admin, freshSince);
  if (own.error || !opts.stores) return own;

  const now = opts.stores.now.getTime();
  const maxAgeMs = Math.max(0, now - new Date(freshSince).getTime());
  const offers = cheapestStorePrices(await readStorePriceRows(admin, freshSince), now, maxAgeMs);
  if (offers.size === 0) return own;

  const known = new Set(own.rows.map((p) => p.id));
  const missing = [...offers.keys()].filter((id) => !known.has(id));
  const extra: SocialProduct[] = [];
  for (let i = 0; i < missing.length; i += 200) {
    const ids = missing.slice(i, i + 200);
    const read = await selectSocialProducts((columns) => admin.from('products').select(columns).in('id', ids));
    // Sin poder leer los demás, quedan los de siempre: lo de otras tiendas es un extra.
    if (read.error) break;
    extra.push(...read.rows.filter((p) => isOnSale(p)));
  }
  const rows = [...own.rows, ...extra].map((p) => withStorePrice(p, offers.get(p.id), now, maxAgeMs));
  return { rows, error: null };
}

async function readOwnFreshSocialProducts(
  admin: SupabaseClient,
  freshSince: string
): Promise<{ rows: SocialProduct[]; error: string | null }> {
  const read = await selectSocialProducts(async (columns, has0017) => {
    const { rows, error } = await fetchAllRows<SocialProduct>((from, to) => {
      let query = admin
        .from('products')
        .select(columns)
        .eq('is_active', true)
        .eq('is_hidden', false)
        .gte('price_checked_at', freshSince);
      if (has0017) query = query.is('deleted_at', null);
      return query.order('id', { ascending: true }).range(from, to) as unknown as PromiseLike<QueryResult>;
    });
    return { data: rows, error };
  });
  const seen = new Set<string>();
  const rows = read.rows.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
  return { rows, error: read.error };
}

/** ¿El producto sigue a la venta y visible en el sitio? */
export function isOnSale<T extends Pick<SocialProduct, 'is_active' | 'is_hidden' | 'deleted_at'>>(
  p: T | null | undefined
): p is T {
  return Boolean(p && p.is_active && !p.is_hidden && !p.deleted_at);
}

// ---------------------------------------------------------------------------
// Selección de lo que se publica.

export const TELEGRAM_RULES = {
  maxPosts: 5,
  minPosts: 3,
  perCategory: 2,
  /** Son pocos posts al día: dos de la misma marca ya se ve repetido. */
  perBrand: 1,
  /** El bot publica sin que nadie mire: lo que trae un aviso en el puntaje no sale. */
  cleanOnly: true,
  /**
   * Descuento mínimo sobre el precio de lista. En la práctica manda el
   * puntaje: bajo 19% a 30% (según la marca y quién vende) la oferta lleva
   * el aviso "la oferta es chica" y, con cleanOnly, no sale.
   */
  minDiscount: 15,
  /** Baja mínima según el historial propio, para los que no llegan al descuento. */
  minDrop: 5,
  /** Un precio revisado hace más que esto puede no ser el de hoy. */
  maxPriceAgeMs: 6 * 3600_000,
  /** No se repite un producto en el canal antes de esto. */
  repeatAfterDays: 14,
};

export interface TelegramPick<T> {
  product: T;
  /** Descuento sobre el precio de lista, en % entero. */
  discount: number;
  /** Baja comprobada con el historial propio, en %. null si no hay. */
  drop: number | null;
  commission: number;
  /** Cuánto interesa publicarlo y qué hay que mirar antes (lib/social/interest). */
  score: InterestScore;
  /** La frase del puntaje: qué es y por qué queda donde queda. */
  reason: string;
}

/** Las reglas de selección que cambian de un canal a otro. */
export interface PickRules {
  maxPosts: number;
  perCategory: number;
  minDiscount: number;
  minDrop: number;
  maxPriceAgeMs: number;
  /** Cuántos del mismo tipo de producto (dos audífonos seguidos es repetir). Sin valor, 1. */
  perType?: number;
  /** Cuántos de la misma marca. Sin valor, 2. */
  perBrand?: number;
  /**
   * true: tampoco sale lo que trae un aviso en el puntaje. Para los canales
   * que publican sin que nadie mire; donde el dueño ve el aviso, decide él.
   */
  cleanOnly?: boolean;
  /**
   * true: el producto lo eligió una persona. No se le aplica el piso de
   * interés, la exclusión ni los avisos. La puerta de entrada sí.
   */
  anyScore?: boolean;
  /**
   * Puntos extra, solo para ordenar, por categoría del sitio. No cuentan para
   * el piso de interés ni cambian el puntaje que se muestra.
   */
  categoryBoost?: Readonly<Record<string, number>>;
  /** Un cupo distinto de `perCategory` para algunas categorías. */
  perCategoryFor?: Readonly<Record<string, number>>;
}

/**
 * Gaming primero en historias y videos: el dueño pidió el 07-11-2026 más
 * énfasis en consolas y juegos. Ordena y deja un cupo más; el piso y el
 * puntaje no cambian.
 */
export const GAMING_EMPHASIS: Pick<PickRules, 'categoryBoost' | 'perCategoryFor'> = {
  categoryBoost: { gaming: 8 },
  perCategoryFor: { gaming: 3 },
};

export interface PickOptions {
  now: Date;
  recentlyPosted: Set<string>;
  /** Lo que el historial dice de cada candidato (lib/social/drops). Sin entrada: sin historial. */
  evidence?: Map<string, InterestEvidence>;
  /**
   * Clics de salida de 30 días por producto (lib/click-counts): ordenan lo
   * revisado a mano, igual que en Precios de hoy. Sin entrada, como si nadie
   * hubiera abierto nada.
   */
  clicks?: ReadonlyMap<string, ClickCounts>;
  /** Lo más buscado hoy en Mercado Libre (lib/trends): lo que calza pesa TREND_BOOST veces. */
  trends?: readonly string[];
}

const NO_CLICKS: ClickCounts = { month: 0, week: 0 };

/**
 * Cuánto pesa el descuento en redes (pedido del dueño, 13-12-2026: "estas
 * ofertas deberías priorizarlas"). Un 42% de descuento vale como 2,3 veces
 * los clics: en un reel lo que llama la atención es la rebaja, y los clics
 * de las redes son casi cero. Tope 60%, para que un tachado inflado no gane
 * solo. La base (lo que vale un clic de una venta de ~$10.000 de comisión)
 * deja competir a lo que todavía no tiene clics, sin que lo caro gane solo
 * por caro.
 */
const DISCOUNT_WEIGHT = 3;
const DISCOUNT_CAP = 60;
const NO_CLICK_BASE = 100;
export function socialValue(clicks: ClickCounts, commission: number, discount: number): number {
  const d = Math.min(DISCOUNT_CAP, Math.max(0, discount)) / 100;
  return (validationValue(clicks, commission) + NO_CLICK_BASE) * (1 + DISCOUNT_WEIGHT * d);
}

/**
 * El orden de lo que revisó el dueño (pedido suyo, 29-11-2026: "darle
 * prioridad a esos precios"). No va por el puntaje de interés, que castiga
 * con el historial un precio que él acaba de ver en la ficha: va como en
 * Precios de hoy, por lo que más se abre y más comisión deja
 * (validationValue); a igual valor, el que trae precio tachado (descuento
 * real) antes que el que no; después el revisado más recientemente, para
 * que lo que acaba de validar salga en la pasada siguiente; y al final la
 * comisión y el id, para que el orden sea siempre el mismo.
 */
function chosenOrder<C extends { id: string; commission: number; pick: { product: SocialProduct; discount: number } }>(
  clicks: ReadonlyMap<string, ClickCounts>,
  trends: readonly string[] = []
): (a: C, b: C) => number {
  const trending = trendMatcher(trends);
  const value = (c: C) =>
    socialValue(clicks.get(c.id) ?? NO_CLICKS, c.commission, c.pick.discount) * (trending(c.pick.product.name) ? TREND_BOOST : 1);
  const checked = (c: C) => {
    const ms = c.pick.product.price_checked_at ? Date.parse(c.pick.product.price_checked_at) : NaN;
    return Number.isFinite(ms) ? ms : -Infinity;
  };
  return (a, b) =>
    value(b) - value(a) ||
    Number(b.pick.discount > 0) - Number(a.pick.discount > 0) ||
    checked(b) - checked(a) ||
    b.commission - a.commission ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

const DEFAULT_PER_TYPE = 1;
const DEFAULT_PER_BRAND = 2;
/**
 * Cuánto más caro que la versión más barata de su mismo modelo puede ser un
 * producto para publicarse. Dos colores casi al mismo precio valen los dos;
 * el mismo reloj a $49.990 con otro vendedor, estando a $39.990 en la tienda
 * oficial, no es una oferta.
 */
const FAMILY_PRICE_SLACK = 1.05;
const NO_EVIDENCE: InterestEvidence = { drop: null, min30: null, daysTracked: 0 };

/**
 * El precio más bajo de cada modelo (familia de Mercado Libre) entre lo que
 * llega a la venta, también lo ya publicado: es contra lo que compara quien
 * entra al sitio. Puro.
 */
export function familyLowestPrices(rows: SocialProduct[]): Map<string, number> {
  const lowest = new Map<string, number>();
  for (const p of rows) {
    if (!isOnSale(p) || !p.ml_family_id || !(p.price > 0)) continue;
    const known = lowest.get(p.ml_family_id);
    if (known === undefined || p.price < known) lowest.set(p.ml_family_id, p.price);
  }
  return lowest;
}

/** ¿Hay otra versión del mismo modelo bastante más barata (5% o más)? Puro. */
export function pricierThanFamily(p: SocialProduct, lowest: ReadonlyMap<string, number>): boolean {
  const cheapest = p.ml_family_id ? lowest.get(p.ml_family_id) : undefined;
  return cheapest !== undefined && p.price > cheapest * FAMILY_PRICE_SLACK;
}

/**
 * La baja comprobada con el historial, en %, o null si no hay (o si el número
 * no sirve). Puro.
 *
 * Es la cuenta de la selección, y la usa también quien revisa después si lo
 * que se armó con ella sigue siendo cierto (el tablero de videos): si cada
 * uno sacara la baja a su modo, un mismo producto diría dos cosas.
 */
export function evidenceDrop(evidence: InterestEvidence | null | undefined): number | null {
  const seen = evidence ? evidence.drop : null;
  return seen && Number.isFinite(seen.pct) && seen.pct > 0 ? seen.pct : null;
}

/**
 * Elige qué publicar. La puerta de entrada: a la venta, sin repetir en 14
 * días, con el precio recién revisado y una rebaja que valga la pena (o una
 * baja comprobada con el historial).
 *
 * Entre los que entran manda el puntaje de interés (lib/social/interest), no
 * la comisión: primero lo que más gente querría mirar, sin repetir tipo de
 * producto ni marca mientras haya de dónde elegir, como mucho dos por
 * categoría y nunca dos colores del mismo modelo. Lo que el puntaje excluye
 * o deja bajo el piso no sale aunque sobren cupos: mejor un post menos que
 * rellenar. Tampoco sale un producto que el sitio tiene bastante más barato
 * en otra versión del mismo modelo, se haya publicado esa o no.
 *
 * El piso se mide sin las señales (clics del sitio y puesto entre los más
 * vendidos), que se pueden fabricar desde afuera: ordenan lo que entra, pero
 * no hacen entrar nada. Este canal publica sin que nadie mire.
 *
 * Puro: recibe ya leído lo que el historial dice de cada producto (evidence).
 */
export function pickForTelegram<T extends SocialProduct>(rows: T[], opts: PickOptions): TelegramPick<T>[] {
  return pickByRules(rows, opts, TELEGRAM_RULES);
}

/** La misma selección con las reglas de otro canal (ver lib/social/networks y lib/social/stories). */
export function pickByRules<T extends SocialProduct>(
  rows: T[],
  opts: PickOptions,
  rules: PickRules
): TelegramPick<T>[] {
  const now = opts.now.getTime();
  const candidates: {
    id: string;
    category: string;
    familyId: string | null;
    commission: number;
    score: InterestScore;
    pick: TelegramPick<T>;
    /** Su precio lo revisó una persona o lo informó el canal de afiliados (ver abajo). */
    chosen: boolean;
  }[] = [];

  // El precio más bajo de cada modelo entre lo que llega (a la venta y con
  // el precio recién revisado), también lo ya publicado: es contra lo que
  // compara quien entra al sitio. Mercado Libre a veces agrupa en una familia
  // versiones distintas (256 y 512 GB): ahí la cara queda sin publicarse,
  // que es el lado prudente.
  const familyLowest = familyLowestPrices(rows);

  for (const p of rows) {
    if (!isOnSale(p) || opts.recentlyPosted.has(p.id)) continue;
    // Un precio que revisó una persona (Precios de hoy) o que informó el canal
    // de afiliados es una elección de quien lleva el sitio: desde el
    // 23-11-2026 Mercado Libre no entrega precios, y lo que el dueño revisa
    // es lo único que hay para publicar. Entra aunque no traiga descuento ni
    // baja, y ni el puntaje ni sus avisos lo sacan.
    const chosen = priceOnlyKnown(p);
    const free = Boolean(rules.anyScore) || chosen;
    if (!free && pricierThanFamily(p, familyLowest)) continue;
    const checked = p.price_checked_at ? new Date(p.price_checked_at).getTime() : NaN;
    if (!Number.isFinite(checked) || now - checked > rules.maxPriceAgeMs || checked > now + 60_000) continue;

    const evidence = opts.evidence?.get(p.id) ?? NO_EVIDENCE;
    const discount = captionDiscount(p);
    const drop = evidenceDrop(evidence);
    if (!chosen && discount < rules.minDiscount && (drop === null || drop < rules.minDrop)) continue;

    const score = interestScore(p, evidence);
    if (rules.cleanOnly && !free && score.warning !== null) continue;

    const commission = socialCommission(p);
    candidates.push({
      id: p.id,
      category: p.category,
      familyId: p.ml_family_id ?? null,
      commission,
      // A lo elegido a mano la exclusión no lo saca; el pick lleva el puntaje tal cual, para que se vea.
      score: free ? { ...score, excluded: null } : score,
      pick: { product: p, discount, drop, commission, score, reason: score.reason },
      chosen,
    });
  }

  const boost = rules.categoryBoost;
  const boosted = (c: (typeof candidates)[number]) => c.score.points + (boost?.[c.category] ?? 0);
  const order = boost
    ? (a: (typeof candidates)[number], b: (typeof candidates)[number]) =>
        boosted(b) - boosted(a) || b.commission - a.commission || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    : undefined;

  // Primero lo que eligió el dueño, sin piso de interés ni cupos por
  // categoría, tipo o marca (igual va uno solo por modelo), en el orden de
  // Precios de hoy (chosenOrder). Lo demás completa lo que quede, con las
  // reglas y el orden de interés de siempre.
  const first = pickVaried(
    candidates.filter((c) => c.chosen),
    {
      max: rules.maxPosts,
      perCategory: rules.maxPosts,
      perType: rules.maxPosts,
      perBrand: rules.maxPosts,
      minPoints: -Infinity,
      order: chosenOrder(opts.clicks ?? new Map(), opts.trends ?? []),
    }
  );
  const families = new Set(first.map((c) => c.familyId).filter((f): f is string => f !== null));
  const left = rules.maxPosts - first.length;
  const rest =
    left > 0
      ? pickVaried(
          candidates.filter((c) => !c.chosen && !(c.familyId && families.has(c.familyId))),
          {
            max: left,
            perCategory: rules.perCategory,
            perType: rules.perType ?? DEFAULT_PER_TYPE,
            perBrand: rules.perBrand ?? DEFAULT_PER_BRAND,
            minPoints: rules.anyScore ? -Infinity : undefined,
            perCategoryFor: rules.perCategoryFor,
            order,
          }
        )
      : [];
  return [...first, ...rest].map((c) => c.pick);
}

// ---------------------------------------------------------------------------
// Mantenimiento de los posts publicados.

/** Ventana en que se corrigen los posts. Después ya nadie los mira. */
const SYNC_WINDOW_DAYS = 7;
/** Cambio de precio desde el que se corrige el texto. */
const PRICE_CHANGE_THRESHOLD = 0.03;
/**
 * Ediciones por corrida. Corre con el refresco de precios (cada 30 min):
 * pocas por vez mantienen el cron dentro de su tiempo y lejos del límite
 * de Telegram de 20 mensajes por minuto por canal.
 */
const MAX_EDITS_PER_RUN = 8;
const EDIT_SPACING_MS = 400;

interface PostRow {
  id: number;
  product_id: string | null;
  external_id: string | null;
  posted_price: number | null;
}

/**
 * Un post borrado a mano en el canal no se puede editar nunca más: se marca
 * como error para no reintentarlo en cada corrida. Lo demás (Telegram caído,
 * límite de mensajes) se reintenta la próxima vez.
 */
function failedEdit(error: string, now: Date): Record<string, unknown> {
  const permanent = /not found|can't be edited|message_id_invalid|chat not found/i.test(error);
  return permanent
    ? { status: 'error', error, updated_at: now.toISOString() }
    : { error, updated_at: now.toISOString() };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function syncTelegramPosts(
  admin: SupabaseClient,
  opts: { now?: Date; maxEdits?: number; spacingMs?: number } = {}
): Promise<{ edited: number; skipped?: string }> {
  const cfg = telegramConfig();
  if (!process.env.TELEGRAM_BOT_TOKEN?.trim()) return { edited: 0, skipped: 'Falta TELEGRAM_BOT_TOKEN' };
  if (!cfg) return { edited: 0, skipped: 'Falta TELEGRAM_CHANNEL_ID' };

  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - SYNC_WINDOW_DAYS * 86_400_000).toISOString();
  const { data, error } = await admin
    .from('social_posts')
    .select('id, product_id, external_id, posted_price')
    .eq('channel', 'telegram')
    .in('status', ['publicado', 'editado'])
    .not('external_id', 'is', null)
    .gte('posted_at', since)
    .order('posted_at', { ascending: false });
  if (error) {
    if (isMissingSchemaError(error)) return { edited: 0, skipped: 'Falta la tabla social_posts (migración 0017)' };
    return { edited: 0, skipped: `No se pudo leer social_posts: ${error.message}` };
  }

  const posts = ((data ?? []) as PostRow[]).filter((p) => Number.isFinite(Number(p.external_id)));
  if (posts.length === 0) return { edited: 0 };

  const ids = [...new Set(posts.map((p) => p.product_id).filter((id): id is string => Boolean(id)))];
  const read = ids.length
    ? await selectSocialProducts((columns) => admin.from('products').select(columns).in('id', ids))
    : { rows: [] as SocialProduct[], has0017: false, error: null };
  if (read.error) return { edited: 0, skipped: `No se pudo leer los productos: ${read.error}` };
  const byId = new Map(read.rows.map((p) => [p.id, p]));

  let settings: AffiliateSettings | null = null;
  const maxEdits = opts.maxEdits ?? MAX_EDITS_PER_RUN;
  const spacing = opts.spacingMs ?? EDIT_SPACING_MS;
  let edited = 0;
  let attempts = 0;

  for (const post of posts) {
    if (attempts >= maxEdits) break;
    const product = post.product_id ? byId.get(post.product_id) ?? null : null;
    const messageId = Number(post.external_id);

    if (!isOnSale(product)) {
      const caption = endedCaption(product);
      attempts++;
      const result = await editMessageCaption(cfg, messageId, caption, null);
      await admin
        .from('social_posts')
        .update(
          result.ok
            ? { status: 'terminado', caption, updated_at: now.toISOString(), error: null }
            : failedEdit(result.error, now)
        )
        .eq('id', post.id);
      if (result.ok) edited++;
      await sleep(spacing);
      continue;
    }

    const posted = post.posted_price ?? 0;
    const changed = posted <= 0 || Math.abs(product.price - posted) / posted >= PRICE_CHANGE_THRESHOLD;
    if (!changed) continue;

    settings ??= await readAffiliateSettings(admin);
    const link = resolveOutboundUrl(product, settings);
    const caption = telegramCaption(product, link, now);
    attempts++;
    const result = await editMessageCaption(cfg, messageId, caption, link);
    await admin
      .from('social_posts')
      .update(
        result.ok
          ? { status: 'editado', caption, posted_price: product.price, updated_at: now.toISOString(), error: null }
          : failedEdit(result.error, now)
      )
      .eq('id', post.id);
    if (result.ok) edited++;
    await sleep(spacing);
  }

  return { edited };
}
