/**
 * La pasada de los feeds de Awin (Samsung y Xiaomi): enlaza sola los
 * productos del sitio que calzan con seguridad con un producto del feed
 * (lib/store-match) y mantiene al día el precio y el stock de los ya
 * enlazados. Pedido del dueño el 07-12-2026: "no quiero estar siempre
 * aprobando, hazlo más automático".
 *
 * Reglas:
 * - Una ficha en pausa no se toca: la pausó una persona.
 * - Un enlace que una persona quitó en /admin/tiendas (tienda_quitar) no se
 *   vuelve a crear solo.
 * - Un enlace hecho a mano que el feed no trae se deja como está; uno hecho
 *   por esta pasada ('awin') que el feed ya no trae se vuelve a cruzar y, si
 *   no calza con nada, queda "sin stock" (no se muestra).
 * - El precio es el que publica la tienda en el feed, con la fecha de hoy.
 *
 * Nada de esto se ve en el sitio mientras el bloque "Precio en otras
 * tiendas" siga apagado en /admin/tiendas.
 *
 * La decisión (planAwinStore) es pura; al final van las lecturas y escrituras.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { AWIN_FEEDS, type FeedProduct } from '@/lib/awin-feed';
import { matchFeedProduct } from '@/lib/store-match';
import { getStore } from '@/lib/stores';
import type { OfferStatus } from '@/lib/store-offers';

export const AWIN_CREATOR = 'awin';

/** Qué productos del sitio se cruzan con cada feed (por marca). */
const BRAND_FILTER: Readonly<Record<string, string>> = {
  samsung: 'brand.ilike.*samsung*',
  xiaomi: 'brand.ilike.*xiaomi*,brand.ilike.*redmi*,brand.ilike.*poco*',
};

export interface AwinSiteProduct {
  id: string;
  name: string;
  price: number | null;
}

export interface AwinOfferRow {
  id: number;
  product_id: string;
  url: string;
  external_id: string | null;
  price: number | null;
  status: OfferStatus;
  created_by: string | null;
}

export interface AwinUpdate {
  id: number;
  productId: string;
  /** Lo que tenía la fila al decidir: si cambió mientras tanto (una pausa en el admin), no se pisa. */
  expected: { status: OfferStatus; url: string };
  patch: {
    url?: string;
    external_id?: string | null;
    title?: string;
    price?: number;
    checked_at?: string;
    tried_at: string;
    status: OfferStatus;
    fail_count: number;
    last_error: string | null;
  };
  /** Si cambia lo que se vería en la ficha (precio o estado). */
  visible: boolean;
}

export interface AwinCreate {
  product_id: string;
  store: string;
  url: string;
  external_id: string | null;
  title: string;
  seller: null;
  price: number;
  checked_at: string;
  status: OfferStatus;
  created_by: string;
}

export interface AwinPlan {
  creates: AwinCreate[];
  updates: AwinUpdate[];
  /** Productos del sitio que no calzaron con nada (o calzaron con dudas). */
  sinCalce: number;
  /** Enlaces que una persona quitó y no se vuelven a crear. */
  quitadosAMano: number;
  pausados: number;
}

/** El código con que se guarda un producto del feed: la versión (Xiaomi: gid) si la hay; si no, el de la tienda. */
export function feedExternalId(item: FeedProduct): string {
  return item.sku ?? item.merchantId;
}

function findLinked(offer: AwinOfferRow, feed: readonly FeedProduct[]): FeedProduct | null {
  if (offer.external_id) {
    const byId = feed.find((f) => feedExternalId(f) === offer.external_id || f.merchantId === offer.external_id);
    if (byId) return byId;
  }
  // Sin código, por la ficha, solo si en el feed hay una sola fila con esa ficha.
  const byUrl = feed.filter((f) => f.url === offer.url);
  return !offer.external_id && byUrl.length === 1 ? byUrl[0] : null;
}

/** Qué crear y qué actualizar para una tienda. Puro. */
export function planAwinStore(input: {
  store: string;
  feed: readonly FeedProduct[];
  products: readonly AwinSiteProduct[];
  offers: readonly AwinOfferRow[];
  /** Productos cuyo enlace con esta tienda quitó una persona. */
  unlinked: ReadonlySet<string>;
  now: Date;
}): AwinPlan {
  const at = input.now.toISOString();
  const plan: AwinPlan = { creates: [], updates: [], sinCalce: 0, quitadosAMano: 0, pausados: 0 };
  const byProduct = new Map(input.offers.map((o) => [o.product_id, o]));

  for (const product of input.products) {
    const offer = byProduct.get(product.id);
    if (offer) {
      if (offer.status === 'pausado') {
        plan.pausados++;
        continue;
      }
      let item = findLinked(offer, input.feed);
      // Un enlace de esta pasada que el feed ya no trae: se vuelve a cruzar.
      if (!item && offer.created_by === AWIN_CREATOR && product.price) {
        item = matchFeedProduct({ name: product.name, price: product.price }, input.feed);
      }
      if (!item) {
        if (offer.created_by === AWIN_CREATOR && offer.status !== 'sin_stock') {
          plan.updates.push({
            id: offer.id,
            productId: product.id,
            expected: { status: offer.status, url: offer.url },
            patch: { tried_at: at, status: 'sin_stock', fail_count: 0, last_error: 'awin: ya no está en el feed' },
            visible: true,
          });
        }
        continue;
      }
      const status: OfferStatus = item.inStock ? 'activo' : 'sin_stock';
      const externalId = feedExternalId(item);
      const patch: AwinUpdate['patch'] = {
        title: item.name,
        price: item.price,
        checked_at: at,
        tried_at: at,
        status,
        fail_count: 0,
        last_error: null,
      };
      if (item.url !== offer.url) patch.url = item.url;
      if (externalId !== offer.external_id) patch.external_id = externalId;
      plan.updates.push({
        id: offer.id,
        productId: product.id,
        expected: { status: offer.status, url: offer.url },
        patch,
        visible: item.price !== offer.price || status !== offer.status || Boolean(patch.url) || 'external_id' in patch,
      });
      continue;
    }

    if (input.unlinked.has(product.id)) {
      plan.quitadosAMano++;
      continue;
    }
    if (!product.price || product.price <= 0) continue;
    const item = matchFeedProduct({ name: product.name, price: product.price }, input.feed);
    if (!item) {
      plan.sinCalce++;
      continue;
    }
    plan.creates.push({
      product_id: product.id,
      store: input.store,
      url: item.url,
      external_id: feedExternalId(item),
      title: item.name,
      seller: null,
      price: item.price,
      checked_at: at,
      status: item.inStock ? 'activo' : 'sin_stock',
      created_by: AWIN_CREATOR,
    });
  }
  return plan;
}

// ---------------------------------------------------------------------------
// La base

type DbError = { message: string } | null;
const PAGE_SIZE = 1000;
const MAX_ROWS = 20_000;

export async function readPaged<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: DbError }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
    const { data, error } = await build(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return rows;
}

async function readSiteProducts(admin: SupabaseClient, store: string): Promise<AwinSiteProduct[]> {
  return readPaged<AwinSiteProduct>((from, to) =>
    admin
      .from('products')
      .select('id, name, price')
      .eq('is_hidden', false)
      .is('deleted_at', null)
      .or(BRAND_FILTER[store])
      .order('id', { ascending: true })
      .range(from, to)
  );
}

async function readStoreOffers(admin: SupabaseClient, store: string): Promise<AwinOfferRow[]> {
  return readPaged<AwinOfferRow>((from, to) =>
    admin
      .from('store_offers')
      .select('id, product_id, url, external_id, price, status, created_by')
      .eq('store', store)
      .order('id', { ascending: true })
      .range(from, to)
  );
}

/** Los productos cuyo enlace con esta tienda quitó una persona en /admin/tiendas. */
export async function readUnlinked(admin: SupabaseClient, storeName: string): Promise<Set<string>> {
  const rows = await readPaged<{ target: string | null; before: { tienda?: string } | null }>((from, to) =>
    admin
      .from('admin_audit_log')
      .select('target, before')
      .eq('action', 'tienda_quitar')
      .order('id', { ascending: true })
      .range(from, to)
  );
  return new Set(rows.filter((r) => r.target && r.before?.tienda === storeName).map((r) => r.target as string));
}

export interface AwinStoreSummary {
  tienda: string;
  ok: boolean;
  error?: string;
  en_feed?: number;
  productos?: number;
  nuevos?: number;
  actualizados?: number;
  cambiaron?: number;
  sin_calce?: number;
  quitados_a_mano?: number;
  pausados?: number;
  fallaron?: number;
  /** En modo prueba: los enlaces que se crearían. */
  muestra?: { producto: string; tienda: string; precio: number; precio_sitio: number | null }[];
}

export interface AwinSyncResult {
  ok: boolean;
  tiendas: AwinStoreSummary[];
  changedProductIds: string[];
}

export interface AwinSyncDeps {
  fetchFeed: (store: string) => Promise<{ ok: true; products: FeedProduct[] } | { ok: false; error: string }>;
}

/**
 * Cruza cada feed con el sitio y guarda (con write) lo decidido. Una tienda
 * cuyo feed no se pudo bajar no se toca: sus enlaces siguen como estaban.
 */
export async function syncAwinFeeds(
  admin: SupabaseClient,
  deps: AwinSyncDeps,
  options: { now: Date; write: boolean }
): Promise<AwinSyncResult> {
  const tiendas: AwinStoreSummary[] = [];
  const changed = new Set<string>();
  for (const store of Object.keys(AWIN_FEEDS)) {
    const info = getStore(store);
    if (!info) continue;
    const feed = await deps.fetchFeed(store);
    if (!feed.ok) {
      tiendas.push({ tienda: store, ok: false, error: feed.error });
      continue;
    }
    // Un feed vacío es casi seguro una falla de Awin: no se marca todo sin stock por eso.
    if (feed.products.length === 0) {
      tiendas.push({ tienda: store, ok: false, error: 'el feed vino vacío' });
      continue;
    }
    try {
      const [products, offers, unlinked] = await Promise.all([
        readSiteProducts(admin, store),
        readStoreOffers(admin, store),
        readUnlinked(admin, info.name),
      ]);
      const plan = planAwinStore({ store, feed: feed.products, products, offers, unlinked, now: options.now });
      const summary: AwinStoreSummary = {
        tienda: store,
        ok: true,
        en_feed: feed.products.length,
        productos: products.length,
        nuevos: plan.creates.length,
        actualizados: plan.updates.length,
        cambiaron: plan.updates.filter((u) => u.visible).length,
        sin_calce: plan.sinCalce,
        quitados_a_mano: plan.quitadosAMano,
        pausados: plan.pausados,
        fallaron: 0,
      };
      if (!options.write) {
        const names = new Map(products.map((p) => [p.id, p]));
        summary.muestra = plan.creates.map((c) => ({
          producto: names.get(c.product_id)?.name ?? c.product_id,
          tienda: c.title,
          precio: c.price,
          precio_sitio: names.get(c.product_id)?.price ?? null,
        }));
        tiendas.push(summary);
        continue;
      }
      for (const create of plan.creates) {
        const { error } = await admin
          .from('store_offers')
          .upsert({ ...create, tried_at: create.checked_at, fail_count: 0, last_error: null }, { onConflict: 'product_id,store', ignoreDuplicates: true });
        if (error) summary.fallaron = (summary.fallaron ?? 0) + 1;
        else changed.add(create.product_id);
      }
      for (const update of plan.updates) {
        const { error } = await admin
          .from('store_offers')
          .update(update.patch)
          .eq('id', update.id)
          .eq('status', update.expected.status)
          .eq('url', update.expected.url);
        if (error) summary.fallaron = (summary.fallaron ?? 0) + 1;
        else if (update.visible) changed.add(update.productId);
      }
      if (summary.fallaron) {
        summary.ok = false;
        summary.error = `${summary.fallaron} escrituras fallaron`;
      }
      tiendas.push(summary);
    } catch (err) {
      tiendas.push({ tienda: store, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { ok: tiendas.every((t) => t.ok), tiendas, changedProductIds: [...changed] };
}
