import type { SupabaseClient } from '@supabase/supabase-js';
import { awinFeedConfigured } from '@/lib/awin-feed-fetch';
import type { FeedProduct } from '@/lib/awin-feed';
import { chileDateKey, shiftDateKey } from '@/lib/clicks';
import { buildReelCaption, chileDateTime, youtubeTitle, type VideoTexts } from '@/lib/content/captions';
import { STORE_PRICE_SOURCE } from '@/lib/price-freshness';
import { SITE_URL } from '@/lib/site';
import { isPageCandidate, samsungName, xiaomiLabel, xiaomiModel } from '@/lib/store-pages';
import { getStore } from '@/lib/stores';
import {
  CATALOG_STORES,
  CATALOG_VIDEO_MARK_ACTION,
  catalogAffiliateLink,
  catalogCommission,
  catalogKind,
  catalogTarget,
  foldCatalogMarks,
  isCatalogDrawable,
  selectCatalogStories,
  type CatalogFeed,
  type CatalogMark,
  type CatalogMarkRow,
  type CatalogMarks,
  type CatalogStore,
} from '@/lib/social/store-catalog';
import { readCatalogFeed } from '@/lib/social/store-catalog-stories';
import { storeVideoId } from '@/lib/social/store-video-id';
import type { SocialProduct } from '@/lib/social/telegram';
import {
  VIDEO_NETWORKS,
  VIDEO_SILENT_SUFFIX,
  assignVideoTemplates,
  isCurrentTemplate,
  listStoreVideos,
  videoClaims,
  videoFingerprint,
  videoObjectName,
  videoPublicUrl,
  type StoredVideo,
  type VideoClaims,
  type VideoNetwork,
} from '@/lib/social/videos';

/**
 * Videos de tiendas (/admin/videos/tiendas, pedido del dueño del 20-12-2026):
 * reels de productos de Samsung y Xiaomi sacados de su catálogo en Awin, con
 * el precio que publica la tienda y su link de afiliado. No dependen de los
 * precios de Mercado Libre ni de que el producto esté en el sitio.
 *
 * Los arma el mismo generador de los videos del día (scripts/reels/generar.mjs
 * con --tiendas) y quedan en el mismo almacén, con un id que los separa
 * (lib/social/store-video-id). Nada los publica solo: el dueño los sube a mano
 * ("Todo a mano", 17-12-2026).
 */

export const STORE_VIDEO_RULES = {
  /** Cuántos se arman a la vez: lo que se marca como subido deja su lugar al siguiente. */
  max: 6,
  /** Cuántos del mismo tipo de producto: seis videos, seis cosas distintas. */
  perKind: 1,
  /** Más caro que esto casi nadie lo compra desde un video. */
  maxPrice: 1_000_000,
  /** Lo subido no vuelve en estos días, igual que los demás videos. */
  repeatAfterDays: 30,
} as const;

export function isVideoNetwork(value: unknown): value is VideoNetwork {
  return typeof value === 'string' && (VIDEO_NETWORKS as readonly string[]).includes(value);
}

/**
 * El tipo de Mercado Libre de cada tipo del catálogo: con él salen los
 * hashtags del producto y, si el nombre parte con un código, el tipo adelante.
 */
const KIND_DOMAIN: Readonly<Record<string, string>> = {
  celular: 'MLC-CELLPHONES',
  tablet: 'MLC-TABLETS',
  notebook: 'MLC-NOTEBOOKS',
  reloj: 'MLC-SMARTWATCHES',
  pulsera: 'MLC-SMARTWATCHES',
  audifonos: 'MLC-HEADPHONES',
  parlante: 'MLC-SPEAKERS',
  tele: 'MLC-TELEVISIONS',
  soundbar: 'MLC-HOME_THEATERS',
  monitor: 'MLC-COMPUTER_MONITORS',
  proyector: 'MLC-PROJECTORS',
  router: 'MLC-ROUTERS_AND_WIRELESS_SYSTEMS',
  aspiradora: 'MLC-VACUUM_AND_STEAM_CLEANERS',
  refrigerador: 'MLC-REFRIGERATORS',
  lavadora: 'MLC-WASHING_MACHINES',
};

/** Un producto del catálogo con el nombre que va en el video, y su modelo. */
export interface StoreVideoItem extends FeedProduct {
  model: string;
}
export interface StoreVideoFeed extends CatalogFeed {
  products: readonly StoreVideoItem[];
}

/**
 * El catálogo con los nombres de las fichas del sitio (lib/store-pages):
 * "Samsung Galaxy S26 Ultra 256 GB" y no "Galaxy S26 Ultra - violeta
 * cobalto" ni "…1TB in Azul Cielo (Unlocked)(SM-…)". Solo lo que tiene ficha:
 * el video manda a buscarlo en el sitio. La capacidad queda en el nombre
 * porque el precio es el de esa versión. Puro.
 */
export function storeVideoFeed(feed: CatalogFeed): StoreVideoFeed {
  const namesByUrl = new Map<string, string[]>();
  if (feed.store === 'xiaomi') {
    for (const item of feed.products) {
      const names = namesByUrl.get(item.url);
      if (names) names.push(item.name);
      else namesByUrl.set(item.url, [item.name]);
    }
  }
  const products: StoreVideoItem[] = [];
  for (const item of feed.products) {
    if (!isPageCandidate(item)) continue;
    let model: string;
    let label: string;
    if (item.store === 'samsung') ({ model, label } = samsungName(item));
    else {
      model = xiaomiModel(namesByUrl.get(item.url) ?? [item.name]);
      label = xiaomiLabel(item.name, model);
    }
    if (model.split(' ').length < 2) continue;
    const capacity = label.split(' · ')[0];
    products.push({ ...item, model, name: /\d (GB|TB)$/.test(capacity) ? `${model} ${capacity}` : model });
  }
  return { ...feed, products };
}

/** Lo que el video y los textos necesitan de un producto del catálogo. Sin cifra tachada: solo el precio de hoy. Puro. */
export function storeVideoProduct(item: FeedProduct, readAt: number) {
  const id = storeVideoId(catalogTarget(item.store, item.merchantId));
  return {
    id,
    slug: id,
    name: item.name,
    brand: getStore(item.store)?.name ?? null,
    category: null,
    price: item.price,
    original_price: null,
    price_checked_at: new Date(readAt).toISOString(),
    ml_domain_id: KIND_DOMAIN[catalogKind(item.name)] ?? null,
    specs: null,
    offer_info: { source: STORE_PRICE_SOURCE, store: item.store } as unknown as SocialProduct['offer_info'],
  };
}

/**
 * Los textos de cada red. Todos dicen "búscalo en comparatech.cl" y no "link
 * en nuestra bio": ese link lleva a Lo de hoy, donde estos productos no salen
 * (el buscador del sitio sí los encuentra). Puro.
 */
export function storeVideoTexts(item: FeedProduct, readAt: number, now: Date): VideoTexts {
  const product = storeVideoProduct(item, readAt);
  const caption = buildReelCaption(product, 'tiktok', { siteUrl: SITE_URL, now });
  return {
    instagram: caption,
    tiktok: caption,
    facebook: caption,
    youtubeTitle: youtubeTitle(product),
    youtubeDescription: caption,
  };
}

export type StoreVideoMarksRead = { ok: true; marks: Map<string, CatalogMarks<VideoNetwork>> } | { ok: false; error: string };

export async function readStoreVideoMarks(admin: SupabaseClient, now: Date): Promise<StoreVideoMarksRead> {
  const since = new Date(now.getTime() - STORE_VIDEO_RULES.repeatAfterDays * 86_400_000).toISOString();
  try {
    const { data, error } = await admin
      .from('admin_audit_log')
      .select('at, target, after')
      .eq('action', CATALOG_VIDEO_MARK_ACTION)
      .gte('at', since)
      .order('at', { ascending: false })
      .limit(1000);
    if (error) return { ok: false, error: error.message };
    return { ok: true, marks: foldCatalogMarks((data ?? []) as CatalogMarkRow[], isVideoNetwork) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export interface StoreVideoPick {
  id: string;
  item: FeedProduct;
  readAt: number;
  template: string;
  claims: VideoClaims;
  /** El nombre en el almacén, sin extensión. */
  file: string;
  /** Ya está armado hoy. */
  exists: boolean;
}

/** Un video armado que se puede subir. */
export interface StoreVideoCard {
  target: string;
  store: CatalogStore;
  storeName: string;
  merchantId: string;
  name: string;
  price: number;
  /** "20/12 09:30", hora de Chile: cuándo se leyó el precio en la tienda. */
  checkedLabel: string;
  commission: number;
  link: string;
  videoUrl: string;
  silentUrl: string | null;
  coverUrl: string;
  fileName: string;
  texts: VideoTexts;
  marks: Partial<Record<VideoNetwork, CatalogMark>>;
}

export interface StoreVideosRead {
  /** El día (hora de Chile) de los videos que se arman ahora. */
  date: string;
  missingKey: boolean;
  /** Las tiendas cuyo catálogo no se pudo leer ahora. */
  failed: string[];
  marksError: string | null;
  /** Los que tocan ahora, armados o no. */
  picks: StoreVideoPick[];
  /** Los armados que todavía dicen la verdad. Primero lo que falta subir a alguna red. */
  videos: StoreVideoCard[];
}

/**
 * Los productos que tocan ahora, con el nombre que lleva su video. Lo que ya
 * está armado hoy conserva su plantilla. Puro.
 */
export function pickStoreVideos(
  feeds: readonly StoreVideoFeed[],
  marked: ReadonlySet<string>,
  stored: readonly StoredVideo[],
  date: string,
  max: number = STORE_VIDEO_RULES.max
): StoreVideoPick[] {
  const models = new Map<string, string>();
  for (const feed of feeds) for (const p of feed.products) models.set(catalogTarget(p.store, p.merchantId), `${p.store}|${p.model}`);
  const modelKey = (p: FeedProduct) => {
    const target = catalogTarget(p.store, p.merchantId);
    return models.get(target) ?? target;
  };
  const markedModels = new Set([...marked].map((target) => models.get(target)));
  // Los modelos ya subidos se sacan antes del tope de precio: cuenta cualquier versión suya.
  const open = feeds.map((feed) => ({
    ...feed,
    products: feed.products.filter((p) => p.price <= STORE_VIDEO_RULES.maxPrice && !markedModels.has(modelKey(p))),
  }));
  const chosen = selectCatalogStories(open, marked, { max, perKind: STORE_VIDEO_RULES.perKind, modelKey });
  const today = stored.filter((v) => v.date === date);
  const ids = chosen.map((pick) => storeVideoId(catalogTarget(pick.item.store, pick.item.merchantId)));
  const templates = assignVideoTemplates(ids, date, new Map(today.map((v) => [v.productId, v.template])));
  const files = new Set(today.map((v) => v.file));
  const out: StoreVideoPick[] = [];
  chosen.forEach((pick, i) => {
    const claims = videoClaims(storeVideoProduct(pick.item, pick.readAt), null);
    const file = videoObjectName({
      date,
      productId: ids[i],
      price: pick.item.price,
      template: templates[i],
      fingerprint: videoFingerprint(claims),
    });
    if (file) out.push({ id: ids[i], item: pick.item, readAt: pick.readAt, template: templates[i], claims, file, exists: files.has(file) });
  });
  return out;
}

/**
 * Los videos armados que todavía calzan con el catálogo: mismo precio, misma
 * ficha y todavía a la venta. Uno por producto, el más nuevo. Puro.
 */
export function readyStoreVideos(
  feeds: readonly StoreVideoFeed[],
  marks: ReadonlyMap<string, CatalogMarks<VideoNetwork>>,
  stored: readonly StoredVideo[],
  now: Date
): StoreVideoCard[] {
  if (stored.length === 0) return [];
  const wanted = new Set(stored.map((v) => v.productId));
  const byId = new Map<string, { item: FeedProduct; readAt: number }>();
  for (const feed of feeds) {
    for (const item of feed.products) {
      const id = storeVideoId(catalogTarget(item.store, item.merchantId));
      if (wanted.has(id)) byId.set(id, { item, readAt: feed.readAt });
    }
  }

  const cards = new Map<string, StoreVideoCard>();
  const newestFirst = [...stored].sort((a, b) =>
    a.date === b.date ? (b.renderedAt ?? '').localeCompare(a.renderedAt ?? '') : b.date.localeCompare(a.date)
  );
  for (const video of newestFirst) {
    const found = byId.get(video.productId);
    if (!found || cards.has(video.productId)) continue;
    const { item, readAt } = found;
    if (!isCatalogDrawable(item) || item.price !== video.price || !isCurrentTemplate(video.template)) continue;
    const claims = videoClaims(storeVideoProduct(item, readAt), null);
    if (videoFingerprint(claims) !== video.fingerprint) continue;
    const link = catalogAffiliateLink(item);
    if (!link) continue;
    const target = catalogTarget(item.store, item.merchantId);
    const checked = chileDateTime(new Date(readAt));
    cards.set(video.productId, {
      target,
      store: item.store as CatalogStore,
      storeName: getStore(item.store)?.name ?? item.store,
      merchantId: item.merchantId,
      name: claims.nombre_corto,
      price: item.price,
      checkedLabel: checked ? `${checked.date} ${checked.time}` : '',
      commission: catalogCommission(item.store, item.price),
      link,
      videoUrl: videoPublicUrl(`${video.file}.mp4`),
      silentUrl: video.silent ? videoPublicUrl(`${video.file}${VIDEO_SILENT_SUFFIX}.mp4`) : null,
      coverUrl: videoPublicUrl(`${video.file}.jpg`),
      fileName: `comparatech-${item.store}-${video.productId.slice(0, 8)}-reel.mp4`,
      texts: storeVideoTexts(item, readAt, now),
      marks: { ...(marks.get(target)?.networks ?? {}) },
    });
  }
  const left = (card: StoreVideoCard) => Number(VIDEO_NETWORKS.some((n) => !card.marks[n]));
  return [...cards.values()].sort((a, b) => left(b) - left(a) || b.commission - a.commission || a.name.localeCompare(b.name));
}

/** Lo que tocaría armar y lo que está listo. Lanza solo si falla el almacén: un catálogo caído va en `failed`. Solo lee. */
export async function readStoreVideos(admin: SupabaseClient, now: Date, max?: number): Promise<StoreVideosRead> {
  const date = chileDateKey(now);
  const out: StoreVideosRead = { date, missingKey: false, failed: [], marksError: null, picks: [], videos: [] };
  if (!awinFeedConfigured()) return { ...out, missingKey: true };

  const [reads, marksRead, today, yesterday] = await Promise.all([
    Promise.all(CATALOG_STORES.map((store) => readCatalogFeed(store, now.getTime()))),
    readStoreVideoMarks(admin, now),
    listStoreVideos(admin, date),
    listStoreVideos(admin, shiftDateKey(date, -1)),
  ]);
  const feeds: StoreVideoFeed[] = [];
  for (const read of reads) {
    if (read.ok) feeds.push(storeVideoFeed({ store: read.store, products: read.products, readAt: read.readAt }));
    else out.failed.push(getStore(read.store)?.name ?? read.store);
  }
  const marks = marksRead.ok ? marksRead.marks : new Map<string, CatalogMarks<VideoNetwork>>();
  if (marksRead.ok) out.picks = pickStoreVideos(feeds, new Set(marks.keys()), today, date, max);
  // Sin las marcas no se sabe qué ya se subió: no se arma nada nuevo.
  else out.marksError = marksRead.error;
  out.videos = readyStoreVideos(feeds, marks, [...today, ...yesterday], now);
  return out;
}

/** Cuántos de los que tocan ahora no están armados. */
export async function pendingStoreVideos(admin: SupabaseClient, now: Date): Promise<number> {
  return (await readStoreVideos(admin, now)).picks.filter((pick) => !pick.exists).length;
}
