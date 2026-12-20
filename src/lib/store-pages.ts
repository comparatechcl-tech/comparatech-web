/**
 * Las fichas de tienda (/tiendas/samsung/…, /tiendas/xiaomi/…): productos de
 * tecnología que esas tiendas venden y que no dependen de Mercado Libre.
 * Aprobado por el dueño el 20-12-2026.
 *
 * Salen solas del catálogo que cada marca entrega a sus afiliados por Awin
 * (lib/awin-feed). Una ficha por MODELO, con sus colores y capacidades dentro:
 * una por color serían decenas de páginas casi iguales. Cada pasada de las
 * tiendas las pone al día y guarda cuándo cambió el precio más bajo.
 *
 * Reglas:
 *  - solo tecnología, con foto y a la venta (isCatalogCandidate);
 *  - un modelo que ya tiene producto en el sitio no repite página: la suya
 *    lleva a ese producto, donde el precio de la tienda va junto al otro;
 *  - lo que la tienda deja de vender queda un tiempo sin botón y fuera de
 *    Google, y después desaparece.
 *
 * Este archivo es puro: la base va en lib/store-pages-sync (escribe) y
 * lib/queries/store-pages (lee).
 */

import type { FeedProduct } from '@/lib/awin-feed';
import { feedExternalId } from '@/lib/awin-sync';
import { priceState } from '@/lib/price-freshness';
import { CATALOG_RULES, catalogKind, isCatalogCandidate } from '@/lib/social/store-catalog';
import { colorlessName, feedFeatures, normalizeName } from '@/lib/store-match';
import { getStore, storeOutboundUrl, storeProductUrl } from '@/lib/stores';

/** Las tiendas con fichas propias: las que entregan su catálogo. */
export const PAGE_STORES = ['samsung', 'xiaomi'] as const;
export type PageStore = (typeof PAGE_STORES)[number];

export function isPageStore(value: unknown): value is PageStore {
  return value === 'samsung' || value === 'xiaomi';
}

/** Los tipos que tienen ficha, con la categoría del sitio donde se muestran y su nombre. */
export const PAGE_KINDS: Readonly<Record<string, { category: string; label: string }>> = {
  celular: { category: 'celulares', label: 'Celulares' },
  tablet: { category: 'computacion', label: 'Tablets' },
  notebook: { category: 'computacion', label: 'Notebooks' },
  monitor: { category: 'computacion', label: 'Monitores' },
  router: { category: 'computacion', label: 'Routers' },
  audifonos: { category: 'audio', label: 'Audífonos' },
  parlante: { category: 'audio', label: 'Parlantes' },
  soundbar: { category: 'audio', label: 'Soundbars' },
  reloj: { category: 'electronica', label: 'Relojes' },
  pulsera: { category: 'electronica', label: 'Pulseras' },
  tele: { category: 'electronica', label: 'Televisores' },
  'tv-stick': { category: 'electronica', label: 'TV Box y Stick' },
  proyector: { category: 'electronica', label: 'Proyectores' },
  scooter: { category: 'electronica', label: 'Scooters' },
  aspiradora: { category: 'electrodomesticos', label: 'Aspiradoras' },
};

/** Nombres que el tipo confunde: un lápiz Redmi no es un celular, un termómetro no es un monitor. */
const NOT_A_PAGE_RE = /\b(pen|temperature|humidity|photography|floor stand|mop pad)\b/i;

export interface StorePageVersion {
  /** El código de la versión en la tienda. */
  id: string;
  /** "256 GB · Azul", o '' si hay una sola. */
  label: string;
  price: number;
  /** La ficha de la tienda, con la versión elegida y sin link de afiliado. */
  url: string;
}

export interface StorePagePrice {
  /** El día de Chile en que se vio (AAAA-MM-DD). */
  day: string;
  price: number;
}

export interface StorePage {
  store: PageStore;
  /** Lo que identifica al modelo entre una pasada y otra. */
  key: string;
  slug: string;
  name: string;
  kind: string;
  image: string;
  /** El precio más bajo entre las versiones a la venta. */
  price: number;
  /** Las versiones a la venta, de menor a mayor precio. Vacío si no queda ninguna. */
  versions: StorePageVersion[];
  inStock: boolean;
  /** Cuándo se vio ese precio. */
  checkedAt: string;
  firstSeen: string;
  /** Los cambios del precio más bajo, del más antiguo al más nuevo. */
  history: StorePagePrice[];
  /** El producto del sitio que es este mismo modelo, si lo hay: la ficha lleva a él. */
  productSlug: string | null;
}

const MAX_VERSIONS = 24;
const MAX_HISTORY = 60;
/** La etiqueta que borra la pasada de las tiendas cuando algo cambió a la vista. */
export const STORE_PAGES_TAG = 'store-pages';

/** Cuánto se conserva una ficha que la tienda dejó de vender. */
export const GONE_DAYS = 60;

const CAPACITY_RE = /\b\d+\s?(gb|tb)\b/gi;
const EXTRA_COLORS = new Set(['perla', 'pearl', 'grafito', 'carbono', 'nebula', 'titan', 'estelar', 'nube', 'hielo']);

function upperFirst(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

function tidy(text: string): string {
  // El "+" pegado a una palabra es del modelo (Tab A11+ no es Tab A11): no se toca.
  return text.replace(/\s+/g, ' ').replace(/\s+([,)])/g, '$1').replace(/^[\s,·-]+|[\s,·-]+$/g, '').replace(/\s\+$/, '');
}

function capacityLabel(gb: number | null): string {
  if (gb === null) return '';
  return gb >= 1024 && gb % 1024 === 0 ? `${gb / 1024} TB` : `${gb} GB`;
}

/** Los colores que Samsung deja en inglés. */
const COLOR_ES: Readonly<Record<string, string>> = {
  black: 'negro', white: 'blanco', gray: 'gris', grey: 'gris', silver: 'plateado', blue: 'azul', graphite: 'grafito', green: 'verde',
  'titanium black': 'negro titanio', 'titan black': 'negro titanio', 'titanium gray': 'gris titanio', red: 'rojo', pink: 'rosa', 'light pink': 'rosa claro', charcoal: 'gris carbón', lavender: 'lavanda', lilac: 'lila', navy: 'azul marino',
  icyblue: 'celeste', graygreen: 'gris verdoso', pistachio: 'pistacho', blueberry: 'azul arándano',
};

/**
 * El modelo y la versión de un producto de Samsung. Sus nombres vienen de
 * cuatro maneras: "Galaxy A27 5G - awesome blue", "Samsung Galaxy S26 256GB in
 * Negro (Unlocked)(SM-…)", "Samsung Galaxy Watch9, Crema, 40 mm, Bluetooth" y
 * "Galaxy Watch8 (Bluetooth, 40 mm) - grafito". Puro.
 */
export function samsungName(item: Pick<FeedProduct, 'name' | 'url'>): { model: string; label: string } {
  let n = item.name.replace(/[″“”]|''/g, '"').replace(/\s+/g, ' ').trim();
  const details: string[] = [];
  let color = '';
  n = n.replace(/\((exclusivo en samsung\.com|unlocked|sm-[^)]*)\)/gi, ' ').replace(/,?\s*copilot\+ pc/gi, ' ');
  n = n.replace(/\s+/g, ' ').trim();
  const dash = n.match(/ - ([^()]{2,30})$/);
  if (dash) {
    color = dash[1];
    n = n.slice(0, n.length - dash[0].length);
  } else {
    const inColor = n.match(/ in ([^()]{3,30})$/);
    if (inColor) {
      color = inColor[1];
      n = n.slice(0, n.length - inColor[0].length);
    }
  }
  // "Samsung Galaxy Watch9, Crema, 40 mm, Bluetooth"
  const commas = n.match(/^([^,(]*galaxy[^,(]*),\s*(.+)$/i);
  if (commas) {
    n = commas[1];
    const [first, ...rest] = commas[2].split(',').map((x) => x.trim());
    color = first;
    details.push(...rest.filter((x) => !/\d\s?(gb|tb)$/i.test(x)));
  }
  // "(Bluetooth, 40 mm)" es de la versión; "(5G)" y "(2026)" son del modelo.
  n = n.replace(/\(([^)]*)\)/g, (whole, inner: string) => {
    if (/^5g$/i.test(inner.trim())) return '5G';
    if (/^20\d\d$/.test(inner.trim())) return whole;
    details.push(...inner.split(',').map((x) => x.trim().replace(/(\d)(gb|tb)$/i, '$1 $2')));
    return ' ';
  });
  const phone = /galaxy (a|s|z|m|tab)/i.test(n);
  if (phone) n = n.replace(CAPACITY_RE, ' ');
  // El "Book 6" y el "Book6" son el mismo.
  n = tidy(n.replace(/\bsamsung\b/gi, ' ').replace(/\bbook (\d)/gi, 'Book$1'));
  const capacity = phone ? capacityLabel(feedFeatures({ name: item.name, url: item.url }).storage) : '';
  const plainColor = color.trim().replace(/^awesome\s+/i, '');
  const colorEs = COLOR_ES[plainColor.toLowerCase()] ?? plainColor;
  return { model: `Samsung ${n}`, label: [capacity, ...details, upperFirst(colorEs)].filter(Boolean).join(' · ') };
}

/** El comienzo que comparten varios nombres, por palabras enteras. */
function commonPrefix(names: readonly string[]): string {
  const split = names.map((n) => n.split(' '));
  const out: string[] = [];
  for (let i = 0; i < split[0].length; i++) {
    const word = split[0][i];
    if (!split.every((s) => s[i] !== undefined && s[i].toLowerCase() === word.toLowerCase())) break;
    out.push(word);
  }
  return out.join(' ');
}

const isColorWord = (word: string) => EXTRA_COLORS.has(normalizeName(word)) || (word !== '' && colorlessName(word) === '' && normalizeName(word) !== '');

/**
 * El modelo de una ficha de Xiaomi (una dirección por modelo, con sus
 * versiones dentro): lo que comparten todos sus nombres, sin la capacidad ni
 * el color. Puro.
 */
export function xiaomiModel(names: readonly string[]): string {
  let n = commonPrefix(names.map((x) => x.replace(/\s+/g, ' ').trim()));
  n = n.replace(/\s\d+\s?(gb\b|g ram\b).*$/i, '').replace(/\s\((?!\d|nfc)[^)]*\)?$/i, '');
  const words = n.split(' ');
  while (words.length > 2 && (isColorWord(words[words.length - 1]) || /^(eu|gl)$/i.test(words[words.length - 1]))) words.pop();
  n = words.join(' ');
  // "Xiaomi TV A 65 2026 65"": la medida ya está en el nombre.
  const size = n.match(/\s(\d\d)(?:"|\s?inch)$/i);
  if (size && n.slice(0, n.length - size[0].length).includes(size[1])) n = n.slice(0, n.length - size[0].length);
  return tidy(n.replace(/\s(\d+(?:\.\d)?)\s?inch$/i, ' $1"'));
}

/** Lo que le queda al nombre de una versión de Xiaomi después del modelo. Puro. */
export function xiaomiLabel(name: string, model: string): string {
  const clean = name.replace(/\s+/g, ' ').trim();
  const rest = clean.toLowerCase().startsWith(model.toLowerCase()) ? clean.slice(model.length) : '';
  const text = rest
    .replace(/(\d+)\s?GB?\s*RAM\s*\+?\s*(\d+)\s?GB?\s*ROM/i, '$1 GB + $2 GB')
    .replace(/(\d+)\s?(GB|TB)\s*\+\s*(\d+)\s?(GB|TB)/i, '$1 $2 + $3 $4');
  const capacity = text.match(/\d+ (?:GB|TB) \+ \d+ (?:GB|TB)/i)?.[0] ?? '';
  const bare = tidy(text.replace(capacity, ' ').replace(/\b(\w+) \1\b/gi, '$1').replace(/^\s*(EU|GL)\b/i, ' ')).replace(/^\(([^)]*)\)$/, '$1');
  const other = COLOR_ES[bare.toLowerCase()] ?? bare.replace(/^(\d)-?pack$/i, (_m, n: string) => (n === '1' ? '1 unidad' : `${n} unidades`));
  // Lo que solo repite la medida de la pantalla no es una versión.
  return [capacity, /^\d+(\.\d)?\s?("|inch)$/i.test(other) ? '' : upperFirst(other)].filter(Boolean).join(' · ');
}

/** "Samsung 55" Crystal UHD U8500H (2026)" → "samsung-55-crystal-uhd-u8500h-2026". El "+" es "plus". Puro. */
export function storePageSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\+/g, ' plus ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90)
    .replace(/-+$/, '');
}

/** El día de Chile de un instante, AAAA-MM-DD. */
function chileDay(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

/** ¿Este producto del catálogo puede tener ficha? Como en las historias, pero sin tope de precio y solo los tipos de la lista. */
export function isPageCandidate(item: FeedProduct): boolean {
  return (
    isPageStore(item.store) &&
    !NOT_A_PAGE_RE.test(item.name) &&
    catalogKind(item.name) in PAGE_KINDS &&
    isCatalogCandidate({ ...item, price: Math.min(item.price, CATALOG_RULES.maxPrice) })
  );
}

/**
 * Las fichas de una tienda, a partir de su catálogo de ahora y de las que ya
 * había. `linked`: los códigos de la tienda que ya están en un producto del
 * sitio, con la dirección de ese producto. Puro.
 */
export function buildStorePages(input: {
  store: PageStore;
  feed: readonly FeedProduct[];
  previous: readonly StorePage[];
  linked: ReadonlyMap<string, string>;
  now: Date;
}): StorePage[] {
  const store = getStore(input.store);
  if (!store) return [...input.previous];
  const at = input.now.toISOString();

  // Los nombres se sacan de todo el catálogo (también de lo agotado): así el
  // nombre de un modelo no cambia cuando se agota un color.
  const groups = new Map<string, { model: string; items: { item: FeedProduct; label: string }[] }>();
  if (input.store === 'samsung') {
    for (const item of input.feed) {
      if (!isPageCandidate(item)) continue;
      const { model, label } = samsungName(item);
      const key = storePageSlug(model);
      const group = groups.get(key) ?? { model, items: [] };
      group.items.push({ item, label });
      groups.set(key, group);
    }
  } else {
    const names = new Map<string, string[]>();
    for (const item of input.feed) names.set(item.url, [...(names.get(item.url) ?? []), item.name]);
    for (const item of input.feed) {
      if (!isPageCandidate(item)) continue;
      const model = xiaomiModel(names.get(item.url) ?? [item.name]);
      // Una dirección que junta productos distintos no deja un nombre que sirva.
      if (model.split(' ').length < 2) continue;
      const group = groups.get(item.url) ?? { model, items: [] };
      group.items.push({ item, label: xiaomiLabel(item.name, model) });
      groups.set(item.url, group);
    }
  }

  const before = new Map(input.previous.filter((p) => p.store === input.store).map((p) => [p.key, p]));
  const taken = new Set([...before.values()].map((p) => p.slug));
  const out: StorePage[] = [];
  for (const [key, group] of groups) {
    const sorted = [...group.items].sort((a, b) => a.item.price - b.item.price || a.label.localeCompare(b.label));
    const versions: StorePageVersion[] = [];
    const seen = new Set<string>();
    for (const { item, label } of sorted) {
      if (seen.has(label)) continue;
      seen.add(label);
      versions.push({ id: feedExternalId(item), label, price: item.price, url: storeProductUrl(store, item.url, item.sku) });
    }
    const cheapest = sorted[0].item;
    const old = before.get(key);
    let slug = old?.slug ?? storePageSlug(group.model);
    if (!old) {
      const base = slug;
      for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
      taken.add(slug);
    }
    const history = old?.history ?? [];
    const last = history[history.length - 1];
    const day = chileDay(at);
    const nextHistory =
      last?.price === cheapest.price
        ? history
        : // Dos cambios el mismo día: vale el último.
          [...history.filter((h) => h.day !== day), { day, price: cheapest.price }].slice(-MAX_HISTORY);
    const productSlug =
      group.items.map(({ item }) => input.linked.get(feedExternalId(item)) ?? input.linked.get(item.merchantId)).find(Boolean) ?? null;
    out.push({
      store: input.store,
      key,
      slug,
      name: group.model,
      kind: catalogKind(cheapest.name),
      // La misma foto mientras siga en el catálogo: no salta de color en color con el precio.
      image: old && group.items.some(({ item }) => item.image === old.image) ? old.image : (cheapest.image as string),
      price: cheapest.price,
      versions: versions.slice(0, MAX_VERSIONS),
      inStock: true,
      checkedAt: at,
      firstSeen: old?.firstSeen ?? at,
      history: nextHistory,
      productSlug,
    });
  }

  // Lo que la tienda ya no vende: queda un tiempo, sin versiones.
  for (const [key, old] of before) {
    if (groups.has(key)) continue;
    if (input.now.getTime() - Date.parse(old.checkedAt) > GONE_DAYS * 86_400_000) continue;
    out.push({ ...old, inStock: false, versions: [] });
  }
  return out.sort((a, b) => a.slug.localeCompare(b.slug));
}

/** Lo que cambia a la vista entre dos pasadas: si es igual, no hace falta volver a armar páginas. Puro. */
export function storePagesSignature(pages: readonly StorePage[]): string {
  return JSON.stringify(
    [...pages]
      .sort((a, b) => `${a.store}/${a.slug}`.localeCompare(`${b.store}/${b.slug}`))
      .map((p) => [p.store, p.slug, p.name, p.image, p.inStock, p.productSlug, chileDay(p.checkedAt), p.versions.map((v) => [v.id, v.label, v.price, v.url])])
  );
}

/** ¿Se puede mostrar con precio y botón? A la venta y con un precio que todavía sirve de referencia. Puro. */
export function isPageOnSale(page: StorePage, now: number = Date.now()): boolean {
  return page.inStock && page.versions.length > 0 && priceState(page.checkedAt, now) !== 'sin_precio';
}

/** Las que se listan (tiendas, búsqueda, categorías, mapa del sitio): a la venta y sin producto propio en el sitio. Puro. */
export function listedPages(pages: readonly StorePage[], now: number = Date.now()): StorePage[] {
  return pages.filter((p) => isPageOnSale(p, now) && !p.productSlug);
}

export function storePagePath(page: Pick<StorePage, 'store' | 'slug'>): string {
  return `/tiendas/${page.store}/${page.slug}`;
}

/** El link de afiliado a una versión, con la ficha anotada en `clickref`: así Awin dice qué página vendió. Puro. */
export function storePageLink(page: Pick<StorePage, 'store' | 'slug'>, url: string): string {
  const store = getStore(page.store);
  return store ? storeOutboundUrl(store, url, `web-${page.slug}`) : url;
}

const words = (text: string) => normalizeName(text.replace(/\+/g, ' plus ')).split(' ').filter(Boolean);
const STOPWORDS = new Set(['de', 'la', 'el', 'los', 'las', 'para', 'con', 'y', 'en', 'del', 'un', 'una']);

/** Las fichas que tienen todas las palabras de la búsqueda (por el comienzo de cada una). Puro. */
export function searchStorePages(pages: readonly StorePage[], query: string): StorePage[] {
  const tokens = words(query)
    .filter((t) => !STOPWORDS.has(t))
    .map((t) => (t.length > 4 ? t.replace(/(es|s)$/, '') : t));
  if (tokens.length === 0) return [];
  return pages.filter((p) => {
    const text = words(`${p.name} ${PAGE_KINDS[p.kind]?.label ?? ''} ${PAGE_KINDS[p.kind]?.category ?? ''} ${p.kind}`);
    return tokens.every((t) => text.some((w) => w.startsWith(t)));
  });
}

/** Las de una categoría del sitio: alternando tiendas y tipos, para no mostrar ocho televisores seguidos. Puro. */
export function pagesForCategory(pages: readonly StorePage[], category: string, max: number): StorePage[] {
  const queues = new Map<string, StorePage[]>();
  for (const p of [...pages].sort((a, b) => a.price - b.price)) {
    if (PAGE_KINDS[p.kind]?.category !== category) continue;
    const key = `${p.kind}|${p.store}`;
    queues.set(key, [...(queues.get(key) ?? []), p]);
  }
  const out: StorePage[] = [];
  for (let i = 0; out.length < max; i++) {
    const row = [...queues.values()].map((q) => q[i]).filter((p): p is StorePage => Boolean(p));
    if (row.length === 0) break;
    out.push(...row);
  }
  return out.slice(0, max);
}
