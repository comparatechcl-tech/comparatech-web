/**
 * Enlaza solos productos del sitio con su ficha en Paris, sin que nadie
 * apruebe (pedido del dueño el 07-12-2026: "sigue con los links de Paris",
 * después de "no quiero estar siempre aprobando").
 *
 * Paris no tiene feed de productos en Awin, pero publica en su sitemap (el
 * que su robots.txt ofrece a los buscadores) la dirección de cada ficha, con
 * el nombre del producto en ella. Cada pasada de las tiendas toma UN archivo
 * del sitemap (son unos 39 de 50.000 fichas: la vuelta completa toma unos
 * tres días), cruza esos nombres con el catálogo (lib/store-match) y lee de a
 * una, con las reglas de siempre (lib/store-reader), a lo más MAX_READS
 * fichas de las que calzaron. Se enlaza solo si el título de la ficha también
 * calza, la tienda dice que lo tiene y el precio está entre la mitad y 2,5
 * veces el guardado. Desde ahí, el precio lo pone al día la lectura de
 * fichas de siempre (lib/store-sync), dos veces al día.
 *
 * No se enlazan usados, reacondicionados ni "open box"; no se vuelve a crear
 * un enlace que una persona quitó; no se toca un producto que ya tiene Paris.
 * Si Paris responde con un bloqueo, la pasada se detiene sin avanzar.
 *
 * Lo que va de una pasada a otra (qué archivo toca y qué fichas ya se
 * probaron sin éxito) se guarda en admin_private_settings, que no es pública.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { readPaged, readUnlinked } from '@/lib/awin-sync';
import { matchFeedProduct, nameFeatures, normalizeName, sameModel } from '@/lib/store-match';
import { getStore, cleanStoreUrl, type StoreInfo } from '@/lib/stores';
import { USER_AGENT, readRobots, readStorePrice, robotsAllows, type StoreRead } from '@/lib/store-reader';
import { blockingStores, saveOffer, type StoreOfferRow } from '@/lib/store-offers';
import type { FeedProduct } from '@/lib/awin-feed';

export const PARIS_CREATOR = 'paris-sitemap';
const INDEX_URL = 'https://www.paris.cl/sitemap_index.xml';
const CURSOR_KEY = 'paris_sitemap';
/** Fichas que se leen por pasada para enlazar (aparte de las que ya se leen para poner al día). */
export const MAX_READS = 8;
const PAUSE_MS = 1500;
const TIMEOUT_MS = 30_000;
const MAX_BYTES = 30_000_000;

/** El nombre del producto que va en la dirección de una ficha de Paris. */
export function parisSlugName(url: string): string | null {
  // El final es el código de la ficha: "MKE5XH69YM" (otros vendedores) o "605598999" (Paris).
  const m = url.match(/^https:\/\/www\.paris\.cl\/([A-Za-z0-9-]+)\.html$/);
  if (!m) return null;
  return m[1].replace(/-(?:[A-Z0-9]{8,}|\d{6,})$/, '').toLowerCase().replace(/-/g, ' ');
}

/** Las direcciones de un archivo del sitemap. Puro. */
export function sitemapLocs(xml: string): string[] {
  return Array.from(xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)).map((m) => m[1]);
}

export interface ParisSiteProduct {
  id: string;
  name: string;
  brand: string | null;
  price: number | null;
}

/** El nombre con la marca adelante, si no la trae (Paris la pone siempre). */
export function nameWithBrand(p: { name: string; brand: string | null }): string {
  const brand = (p.brand ?? '').trim();
  return brand && !normalizeName(p.name).includes(normalizeName(brand)) ? `${brand} ${p.name}` : p.name;
}

function brandWord(brand: string | null): string | null {
  const word = normalizeName(brand ?? '').split(' ')[0];
  return word || null;
}

/**
 * Para cada producto, la ficha de este archivo que calza mejor (puro): mismo
 * modelo por nombre, con la marca en la dirección. Entre varias: la del mismo
 * color y, después, una de Paris (código numérico) antes que de otro vendedor.
 */
export function parisCandidates(
  products: readonly ParisSiteProduct[],
  urls: readonly string[],
  skip: ReadonlySet<string>
): { product: ParisSiteProduct; url: string }[] {
  const pages: { url: string; name: string; f: ReturnType<typeof nameFeatures> }[] = [];
  const byCode = new Map<string, number[]>();
  for (const url of urls) {
    if (skip.has(url)) continue;
    const name = parisSlugName(url);
    if (!name) continue;
    const f = nameFeatures(name);
    if (f.codes.size === 0 && f.numbers.size === 0) continue;
    const i = pages.push({ url, name, f }) - 1;
    for (const c of [...f.codes, ...f.numbers]) {
      const list = byCode.get(c);
      if (list) list.push(i);
      else byCode.set(c, [i]);
    }
  }
  const out: { product: ParisSiteProduct; url: string }[] = [];
  for (const product of products) {
    if (!product.price || product.price <= 0) continue;
    const site = nameFeatures(nameWithBrand(product));
    const key = [...site.codes, ...site.numbers][0];
    const brand = brandWord(product.brand);
    if (!key || !brand) continue;
    const hits = (byCode.get(key) ?? [])
      .map((i) => pages[i])
      .filter((p) => (p.name.includes(brand) || (brand === 'xiaomi' && /\b(redmi|poco)\b/.test(p.name))) && sameModel(site, p.f));
    if (hits.length === 0) continue;
    // Sin capacidad en el sitio, varias capacidades en Paris: no se sabría cuál es.
    if (site.storage === null && new Set(hits.map((h) => h.f.storage)).size > 1) continue;
    const colorHits = (h: (typeof hits)[number]) => [...h.f.colors].filter((c) => site.colors.has(c)).length;
    const own = (h: (typeof hits)[number]) => (/-\d{6,}\.html$/.test(h.url) ? 1 : 0);
    hits.sort((a, b) => colorHits(b) - colorHits(a) || own(b) - own(a));
    out.push({ product, url: hits[0].url });
  }
  return out;
}

/** Si lo leído en la ficha sirve para enlazar: mismo modelo por el título, con stock y precio razonable. Puro. */
export function acceptParisRead(product: ParisSiteProduct, read: StoreRead): { ok: true; price: number; sku: string | null; title: string | null; seller: string | null } | { ok: false; reason: string } {
  if (!read.ok) return { ok: false, reason: read.reason };
  const v = read.value;
  if (!v.available) return { ok: false, reason: 'sin_stock' };
  if (!v.title) return { ok: false, reason: 'sin_titulo' };
  // El título de la ficha tiene que pasar el mismo cruce, con el precio leído.
  const asFeed: FeedProduct = { store: 'paris', merchantId: v.sku ?? v.title, name: v.title, price: v.price, oldPrice: null, inStock: true, url: read.url, sku: v.sku };
  if (!matchFeedProduct({ name: nameWithBrand(product), price: product.price ?? 0 }, [asFeed])) return { ok: false, reason: 'no_calza' };
  return { ok: true, price: v.price, sku: v.sku, title: v.title, seller: v.seller };
}

// ---------------------------------------------------------------------------
// La pasada

interface Cursor {
  /** El archivo del sitemap que toca. */
  next: number;
  /** Fichas de este archivo que ya se probaron sin éxito (se vacía al pasar al siguiente). */
  tried: string[];
}

async function readCursor(admin: SupabaseClient): Promise<Cursor> {
  const { data } = await admin.from('admin_private_settings').select('value').eq('key', CURSOR_KEY).maybeSingle();
  const v = (data as { value?: Partial<Cursor> } | null)?.value ?? {};
  return { next: Number.isInteger(v.next) && (v.next as number) >= 0 ? (v.next as number) : 0, tried: Array.isArray(v.tried) ? v.tried.filter((x) => typeof x === 'string') : [] };
}

async function writeCursor(admin: SupabaseClient, cursor: Cursor): Promise<void> {
  await admin.from('admin_private_settings').upsert({ key: CURSOR_KEY, value: cursor, updated_at: new Date().toISOString() });
}

async function getText(url: string): Promise<{ ok: true; text: string } | { ok: false; blocked: boolean; detail: string }> {
  try {
    const res = await fetch(url, { headers: { 'user-agent': USER_AGENT }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return { ok: false, blocked: res.status === 403 || res.status === 429, detail: `respondió ${res.status}` };
    const text = await res.text();
    if (text.length > MAX_BYTES) return { ok: false, blocked: false, detail: 'el archivo pesa demasiado' };
    return { ok: true, text };
  } catch (err) {
    return { ok: false, blocked: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

export interface ParisSummary {
  ok: boolean;
  error?: string;
  archivo?: string;
  fichas_en_archivo?: number;
  calzaron?: number;
  leidas?: number;
  enlazadas?: number;
  descartadas?: Record<string, number>;
  /** Quedaron por leer de este archivo: la próxima pasada sigue en el mismo. */
  pendientes?: number;
  muestra?: { producto: string; paris: string; precio?: number; resultado: string }[];
}

export interface ParisDeps {
  getText: typeof getText;
  readRobots: (store: StoreInfo) => ReturnType<typeof readRobots>;
  readStorePrice: (url: string, robotsTxt: string) => Promise<StoreRead>;
  wait: (ms: number) => Promise<void>;
}

const REAL_DEPS: ParisDeps = {
  getText,
  readRobots: (store) => readRobots(store),
  readStorePrice: (url, robotsTxt) => readStorePrice(url, robotsTxt, {}),
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export async function syncParisSitemap(
  admin: SupabaseClient,
  options: { now: Date; write: boolean; maxReads?: number },
  deps: ParisDeps = REAL_DEPS
): Promise<{ summary: ParisSummary; changedProductIds: string[] }> {
  const paris = getStore('paris');
  if (!paris) return { summary: { ok: false, error: 'Paris no está en la lista' }, changedProductIds: [] };
  // Si Paris bloqueó hace poco la lectura de fichas, tampoco se le pide el sitemap.
  const offers = await readPaged<Pick<StoreOfferRow, 'product_id' | 'store' | 'status' | 'fail_count' | 'last_error' | 'tried_at'>>((from, to) =>
    admin.from('store_offers').select('product_id, store, status, fail_count, last_error, tried_at').eq('store', 'paris').order('id', { ascending: true }).range(from, to)
  );
  if (blockingStores(offers, options.now.getTime()).has('paris')) {
    return { summary: { ok: true, error: 'Paris bloqueó la lectura hace poco: esta pasada no le pide nada' }, changedProductIds: [] };
  }
  const robots = await deps.readRobots(paris);
  if (!robots.ok) return { summary: { ok: false, error: `robots.txt de Paris: ${robots.detail}` }, changedProductIds: [] };

  const index = await deps.getText(INDEX_URL);
  if (!index.ok) return { summary: { ok: false, error: `índice del sitemap: ${index.detail}` }, changedProductIds: [] };
  const files = sitemapLocs(index.text).filter((u) => /sitemap_products_[a-z_]*\d+\.xml$/.test(u) && cleanStoreUrl(u)?.store.key === 'paris');
  if (files.length === 0) return { summary: { ok: false, error: 'el sitemap no trae archivos de productos' }, changedProductIds: [] };

  const cursor = await readCursor(admin);
  const fileUrl = files[cursor.next % files.length];
  if (!robotsAllows(robots.txt, new URL(fileUrl).pathname)) return { summary: { ok: false, error: 'el robots.txt de Paris no deja leer el sitemap' }, changedProductIds: [] };
  const file = await deps.getText(fileUrl);
  if (!file.ok) return { summary: { ok: false, error: `${fileUrl.split('/').pop()}: ${file.detail}` }, changedProductIds: [] };
  const urls = sitemapLocs(file.text);

  const [products, unlinked] = await Promise.all([
    readPaged<ParisSiteProduct>((from, to) =>
      admin.from('products').select('id, name, brand, price').eq('is_hidden', false).is('deleted_at', null).order('id', { ascending: true }).range(from, to)
    ),
    readUnlinked(admin, paris.name),
  ]);
  const linked = new Set(offers.map((o) => o.product_id));
  const open = products.filter((p) => !linked.has(p.id) && !unlinked.has(p.id));
  const candidates = parisCandidates(open, urls, new Set(cursor.tried));

  const maxReads = options.maxReads ?? MAX_READS;
  const summary: ParisSummary = {
    ok: true,
    archivo: fileUrl.split('/').pop(),
    fichas_en_archivo: urls.length,
    calzaron: candidates.length,
    leidas: 0,
    enlazadas: 0,
    descartadas: {},
    muestra: [],
  };
  const changed: string[] = [];
  const tried = [...cursor.tried];
  let blocked = false;
  for (const { product, url } of candidates.slice(0, maxReads)) {
    if (summary.leidas) await deps.wait(PAUSE_MS);
    const read = await deps.readStorePrice(url, robots.txt);
    summary.leidas = (summary.leidas ?? 0) + 1;
    if (!read.ok && read.reason === 'bloqueada') {
      blocked = true;
      summary.ok = false;
      summary.error = `Paris bloqueó la lectura: ${read.detail}`;
      break;
    }
    const decision = acceptParisRead(product, read);
    summary.muestra?.push({ producto: product.name, paris: url.replace('https://www.paris.cl/', ''), precio: read.ok ? read.value.price : undefined, resultado: decision.ok ? 'enlazar' : decision.reason });
    if (!decision.ok) {
      summary.descartadas![decision.reason] = (summary.descartadas![decision.reason] ?? 0) + 1;
      tried.push(url);
      continue;
    }
    if (!options.write) continue;
    const saved = await saveOffer(admin, {
      product_id: product.id,
      store: 'paris',
      url: cleanStoreUrl(read.ok ? read.url : url)?.url ?? url,
      external_id: decision.sku,
      title: decision.title,
      seller: decision.seller,
      price: decision.price,
      checked_at: options.now.toISOString(),
      status: 'activo',
      created_by: PARIS_CREATOR,
    });
    if (saved.ok) {
      summary.enlazadas = (summary.enlazadas ?? 0) + 1;
      changed.push(product.id);
    } else {
      summary.ok = false;
      summary.error = `no se pudo guardar: ${saved.error}`;
    }
  }
  summary.pendientes = Math.max(0, candidates.length - (summary.leidas ?? 0));
  if (options.write && !blocked) {
    // Con fichas por leer se sigue en el mismo archivo; si no, al siguiente.
    await writeCursor(admin, summary.pendientes > 0 ? { next: cursor.next, tried } : { next: (cursor.next + 1) % files.length, tried: [] });
  }
  if (options.write) delete summary.muestra;
  return { summary, changedProductIds: changed };
}
