import type { SupabaseClient } from '@supabase/supabase-js';
import type { FeedProduct } from '@/lib/awin-feed';
import { awinFeedConfigured, fetchAwinFeed } from '@/lib/awin-feed-fetch';
import { chileDateTime } from '@/lib/content/captions';
import { getStore } from '@/lib/stores';
import { catalogStoryExpiry, catalogStoryPath } from '@/lib/social/store-catalog-url';
import {
  CATALOG_MARK_ACTION,
  CATALOG_RULES,
  CATALOG_STORES,
  catalogAffiliateLink,
  catalogCommission,
  catalogTarget,
  foldCatalogMarks,
  isCatalogDrawable,
  parseCatalogTarget,
  selectCatalogStories,
  type CatalogFeed,
  type CatalogMarkRow,
  type CatalogMarks,
  type CatalogStore,
} from '@/lib/social/store-catalog';
import type { StoryNetwork } from '@/lib/social/story-networks';

/**
 * Lo que necesita /admin/historias/tiendas (y la ruta de sus imágenes): el
 * catálogo de Samsung y Xiaomi en Awin, guardado en memoria una hora, y las
 * marcas de "Subida en", que viven en el registro de actividad del admin
 * (admin_audit_log, acción CATALOG_MARK_ACTION) porque social_posts exige un
 * producto del sitio y estos no lo son. Así no hace falta una migración.
 */

/** Cuánto se usa un catálogo leído. La hora de la lectura es la del precio que muestra la historia. */
export const CATALOG_FEED_TTL_MS = 60 * 60_000;
/** Un catálogo que no se pudo leer se vuelve a pedir pronto: una falla no se guarda una hora. */
const CATALOG_FAIL_TTL_MS = 2 * 60_000;

export type CatalogFeedRead =
  | { ok: true; store: CatalogStore; products: FeedProduct[]; readAt: number }
  | { ok: false; store: CatalogStore; error: string; readAt: number };

/**
 * En memoria del servidor: el sitio corre como un solo proceso de
 * `next start` (Railway). Se pierde en cada despliegue, y está bien.
 */
const cache = new Map<CatalogStore, CatalogFeedRead>();
const pending = new Map<CatalogStore, Promise<CatalogFeedRead>>();

/** Solo para las pruebas. */
export function clearCatalogFeedCache(): void {
  cache.clear();
  pending.clear();
}

/** El catálogo guardado de una tienda, sin pedirlo si no está (o null). */
export function cachedCatalogFeed(store: CatalogStore): CatalogFeedRead | null {
  return cache.get(store) ?? null;
}

/** El catálogo de una tienda: el guardado si es de hace menos de una hora; si no, uno nuevo. Nunca lanza. */
export async function readCatalogFeed(store: CatalogStore, now: number = Date.now()): Promise<CatalogFeedRead> {
  const cached = cache.get(store);
  if (cached && now - cached.readAt < (cached.ok ? CATALOG_FEED_TTL_MS : CATALOG_FAIL_TTL_MS)) return cached;
  let running = pending.get(store);
  if (!running) {
    running = (async (): Promise<CatalogFeedRead> => {
      const read = await fetchAwinFeed(store);
      const at = Date.now();
      const result: CatalogFeedRead = read.ok
        ? { ok: true, store, products: read.products, readAt: at }
        : { ok: false, store, error: read.error, readAt: at };
      // Si falla, no se sigue usando el de hace más de una hora (su precio puede no ser el de hoy):
      // se guarda la falla, por poco rato.
      cache.set(store, result);
      return result;
    })().finally(() => pending.delete(store));
    pending.set(store, running);
  }
  return running;
}

/** Las marcas vigentes (últimos 7 días), por "tienda:código". */
export type CatalogMarksRead = { ok: true; marks: Map<string, CatalogMarks> } | { ok: false; error: string };

export async function readCatalogMarks(admin: SupabaseClient, now: Date): Promise<CatalogMarksRead> {
  const since = new Date(now.getTime() - CATALOG_RULES.repeatAfterDays * 86_400_000).toISOString();
  try {
    const { data, error } = await admin
      .from('admin_audit_log')
      .select('at, target, after')
      .eq('action', CATALOG_MARK_ACTION)
      .gte('at', since)
      .order('at', { ascending: false })
      // Unas pocas por día: mil filas son meses. Lo más nuevo primero, que es lo que manda.
      .limit(1000);
    if (error) return { ok: false, error: error.message };
    return { ok: true, marks: foldCatalogMarks((data ?? []) as CatalogMarkRow[]) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Una tarjeta de la página. */
export interface CatalogStoryCard {
  /** "samsung:AJ050TXJ2KH/EA" */
  target: string;
  store: CatalogStore;
  storeName: string;
  merchantId: string;
  name: string;
  price: number;
  /** "17/12 09:30", hora de Chile: cuándo se leyó el catálogo. */
  checkedLabel: string;
  /** La imagen firmada, o null si ya no se puede dibujar (se agotó, cambió el precio, no tiene foto). */
  image: string | null;
  fileName: string;
  /** El link de afiliado de Awin. */
  link: string;
  commission: number;
  /** En qué redes está marcada (con el precio con que se marcó). */
  marks: Partial<Record<StoryNetwork, { at: string; price: number | null }>>;
}

export interface CatalogStoriesPage {
  /** La clave de Awin no está en el servidor. */
  missingKey: boolean;
  /** Las tiendas cuyo catálogo no se pudo leer ahora. */
  failed: { store: CatalogStore; storeName: string }[];
  /** Las marcas no se pudieron leer: la lista no esconde lo ya subido. */
  marksError: string | null;
  items: CatalogStoryCard[];
  posted: CatalogStoryCard[];
}

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50) || 'producto'
  );
}

function card(
  item: FeedProduct,
  readAt: number,
  key: Buffer,
  now: Date,
  marks: CatalogMarks | undefined,
  drawable: boolean
): CatalogStoryCard | null {
  const store = item.store as CatalogStore;
  const link = catalogAffiliateLink(item);
  if (!link) return null;
  const checked = chileDateTime(new Date(readAt));
  const image = drawable
    ? catalogStoryPath(
        { store, merchantId: item.merchantId, price: item.price, checkedAt: Math.floor(readAt / 1000), expiresAt: catalogStoryExpiry(now) },
        key
      )
    : null;
  return {
    target: catalogTarget(store, item.merchantId),
    store,
    storeName: getStore(store)?.name ?? store,
    merchantId: item.merchantId,
    name: item.name,
    price: item.price,
    checkedLabel: checked ? `${checked.date} ${checked.time}` : '',
    image,
    fileName: `historia-${store}-${slug(item.name)}.jpg`,
    link,
    commission: catalogCommission(store, item.price),
    marks: { ...(marks?.networks ?? {}) },
  };
}

/** Todo lo que muestra la página. Nunca lanza por un catálogo o por las marcas: lo dice en el resultado. */
export async function readCatalogStoriesPage(admin: SupabaseClient | null, key: Buffer, now: Date): Promise<CatalogStoriesPage> {
  const page: CatalogStoriesPage = { missingKey: false, failed: [], marksError: null, items: [], posted: [] };
  if (!awinFeedConfigured()) {
    page.missingKey = true;
    return page;
  }

  const [reads, marksRead] = await Promise.all([
    Promise.all(CATALOG_STORES.map((store) => readCatalogFeed(store, now.getTime()))),
    admin ? readCatalogMarks(admin, now) : Promise.resolve<CatalogMarksRead>({ ok: false, error: 'Supabase admin no configurado' }),
  ]);
  const marks = marksRead.ok ? marksRead.marks : new Map<string, CatalogMarks>();
  if (!marksRead.ok) page.marksError = marksRead.error;

  const feeds: CatalogFeed[] = [];
  for (const read of reads) {
    if (read.ok) feeds.push({ store: read.store, products: read.products, readAt: read.readAt });
    else page.failed.push({ store: read.store, storeName: getStore(read.store)?.name ?? read.store });
  }

  for (const pick of selectCatalogStories(feeds, new Set(marks.keys()))) {
    const c = card(pick.item, pick.readAt, key, now, undefined, true);
    if (c) page.items.push(c);
  }

  // Ya subidas: con su imagen mientras siga a la venta y con foto; si no, solo el nombre (para deshacer).
  const byTarget = new Map<string, { item: FeedProduct; readAt: number }>();
  for (const feed of feeds) for (const item of feed.products) byTarget.set(catalogTarget(item.store, item.merchantId), { item, readAt: feed.readAt });
  const posted = [...marks.entries()].sort((a, b) => latest(b[1]).localeCompare(latest(a[1])));
  for (const [target, entry] of posted) {
    const found = byTarget.get(target);
    const parsed = parseCatalogTarget(target);
    if (!parsed) continue;
    if (found) {
      const c = card(found.item, found.readAt, key, now, entry, isCatalogDrawable(found.item));
      if (c) page.posted.push(c);
      continue;
    }
    const storeInfo = getStore(parsed.store);
    page.posted.push({
      target,
      store: parsed.store,
      storeName: storeInfo?.name ?? parsed.store,
      merchantId: parsed.merchantId,
      name: entry.name ?? parsed.merchantId,
      price: Object.values(entry.networks).find((m) => m?.price)?.price ?? 0,
      checkedLabel: '',
      image: null,
      fileName: '',
      link: '',
      commission: 0,
      marks: { ...entry.networks },
    });
  }
  return page;
}

function latest(entry: CatalogMarks): string {
  return Object.values(entry.networks).reduce((max, m) => (m && m.at > max ? m.at : max), '');
}
