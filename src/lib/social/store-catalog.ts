/**
 * Historias de tiendas (/admin/historias/tiendas, pedido del dueño del
 * 17-12-2026): productos de Samsung y Xiaomi sacados directo de su catálogo
 * en Awin (lib/awin-feed), con el precio que publica cada tienda hoy y su
 * link de afiliado. No necesitan estar en el sitio ni dependen de Mercado
 * Libre: el dueño guarda la imagen, la sube como historia y pega el link en
 * el sticker. Nada sale solo.
 *
 * Este archivo es puro (sin base ni red): qué productos del catálogo sirven
 * para una historia, en qué orden, y cómo se leen las marcas de "Subida en".
 * La lectura del catálogo y de las marcas va en
 * lib/social/store-catalog-stories.
 */

import type { FeedProduct } from '@/lib/awin-feed';
import { colorlessName } from '@/lib/store-match';
import { getStore, storeOutboundUrl, storeProductUrl } from '@/lib/stores';
import { STORE_COMMISSION } from '@/lib/social/store-prices';
import { isStoryNetwork, type StoryNetwork } from '@/lib/social/story-networks';

/** Las tiendas con catálogo en Awin que tienen historias. */
export const CATALOG_STORES = ['samsung', 'xiaomi'] as const;
export type CatalogStore = (typeof CATALOG_STORES)[number];

export function isCatalogStore(value: unknown): value is CatalogStore {
  return value === 'samsung' || value === 'xiaomi';
}

/**
 * El código del producto en la tienda (merchant_product_id): Xiaomi usa
 * números ("78524"), Samsung el modelo con barra ("AJ050TXJ2KH/EA").
 */
const MERCHANT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9/._-]{0,63}$/;

export function isCatalogMerchantId(value: unknown): value is string {
  return typeof value === 'string' && MERCHANT_ID_RE.test(value);
}

/**
 * Los únicos servidores de donde se baja la foto de un producto del
 * catálogo: los de cada marca. La dirección viene del feed y la ruta de la
 * imagen es pública: el servidor no va a buscar fotos a cualquier lado.
 */
export const STORE_PHOTO_HOSTS: readonly string[] = ['images.samsung.com', 'i02.appmifile.com', 'i05.appmifile.com'];

export function isStorePhotoUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      (url.port === '' || url.port === '443') &&
      STORE_PHOTO_HOSTS.includes(url.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

export const CATALOG_RULES = {
  /** Cuántas historias se ofrecen a la vez. */
  max: 10,
  /** Cuántas del mismo tipo de producto (celular, tele, monitor…). */
  perKind: 2,
  /** Menos que esto es un accesorio chico (cables, fundas): no vale una historia. */
  minPrice: 10_000,
  /** Más que esto casi nadie lo compra desde una historia (una tele 8K de $6 millones). */
  maxPrice: 2_500_000,
  /** Lo subido no vuelve a ofrecerse en estos días. */
  repeatAfterDays: 7,
} as const;

/** Sin tildes y en minúsculas, para las reglas por nombre. */
function plain(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    // Algunos nombres traen espacios duros (U+00A0).
    .replace(/\s+/g, ' ');
}

/**
 * Lo que no es un producto para una historia: accesorios y repuestos
 * (fundas, correas, cargadores, filtros, cepillos de repuesto), las piezas de
 * instalación del aire acondicionado (unidad exterior o interior) y los
 * soportes.
 */
const NOT_A_PRODUCT_RE =
  /\b(carcasa|funda|case|cover|correa|cable|cargador|charger|adaptador|adapter|filtros?|filter|repuestos?|accesorios?|unidad (exterior|interior)|kit de|bateria para|battery|tarjeta|stand|soporte|brush|brushbar|cepillo|s pen|teclado|keyboard|marco)\b|\b(sport|fabric|marine|trail|misty|peakform|urban|athleisure) band\b|\bband para\b/;

/** Las secciones de accesorios y de instalación de samsung.com/cl. */
const SAMSUNG_NOT_A_PRODUCT_PATH_RE =
  /\/cl\/(mobile-accessories|home-appliance-accessories|tv-accessories|computer-accessories|system-air-conditioners)\/|\/cl\/audio-sound\/others\//;

/** Las categorías de Xiaomi que no son tecnología (hervidores, balanzas, lámparas, secadores de pelo). */
const XIAOMI_NOT_TECH_CATEGORIES = new Set([
  'cooking',
  'blenders',
  'haircare',
  'fitness equipment',
  'lighting',
  'general household',
  'photography',
]);

/** "Tele + Soundbar", "Tablet + Teclado": la imagen muestra un solo producto. "12 GB + 512 GB" sí sirve. */
const BUNDLE_RE = /\s\+\s*[a-z]/i;

/** ¿Se puede dibujar su historia ahora? A la venta y con una foto de un servidor permitido. Puro. */
export function isCatalogDrawable(item: Pick<FeedProduct, 'inStock' | 'image' | 'price'>): boolean {
  return item.inStock && item.price > 0 && isStorePhotoUrl(item.image);
}

/** ¿Este producto del catálogo sirve para una historia? Puro. */
export function isCatalogCandidate(item: FeedProduct): boolean {
  if (!isCatalogDrawable(item) || item.price < CATALOG_RULES.minPrice || item.price > CATALOG_RULES.maxPrice) return false;
  if (BUNDLE_RE.test(item.name)) return false;
  // El aire acondicionado necesita instalación: no es para una historia.
  if (catalogKind(item.name) === 'aire') return false;
  const name = plain(item.name);
  if (NOT_A_PRODUCT_RE.test(name)) return false;
  if (item.store === 'samsung' && SAMSUNG_NOT_A_PRODUCT_PATH_RE.test(item.url.toLowerCase())) return false;
  const category = plain(item.category ?? '');
  if (item.store === 'xiaomi' && XIAOMI_NOT_TECH_CATEGORIES.has(category)) return false;
  // Los "accesorios de auto" de Xiaomi son compresores de aire; los scooters también caen ahí y esos sí.
  if (item.store === 'xiaomi' && category === 'car accessories' && !/\bscooter\b/.test(name)) return false;
  return true;
}

/**
 * El tipo de producto, para no ofrecer más de dos del mismo. El orden
 * importa: "Galaxy Watch" es reloj y no celular, "TV Stick" no es una tele.
 */
const KINDS: [string, RegExp][] = [
  ['audifonos', /\b(buds|openwear|auriculares|audifonos|headphones?|earbuds|xiaomi clip)/],
  ['pulsera', /\b(smart band|galaxy fit\d?)\b/],
  ['reloj', /\bwatch/],
  ['tablet', /\b(tab|pad)\b/],
  ['notebook', /\b(galaxy book\d*|laptop|notebook)\b/],
  ['monitor', /\bmonitor\b/],
  ['tv-stick', /\btv (stick|box)\b/],
  ['tele', /\b(tv|televisor)\b/],
  ['soundbar', /\bsoundbar\b/],
  ['parlante', /\b(speaker|parlante|sound (play|pocket|outdoor|party)|music (frame|studio)|sound tower)\b/],
  ['aspiradora', /\b(vacuum|aspiradora|trapeadora)\b/],
  ['purificador', /\b(purifier|purificador|humidifier|humidificador)\b/],
  ['scooter', /\bscooter\b/],
  ['proyector', /\b(projector|proyector)\b/],
  ['router', /\b(router|mesh)\b/],
  ['refrigerador', /\b(refrigerador|refrigerator)\b/],
  ['lavavajillas', /\blavavajillas\b/],
  ['lavadora', /\b(lavadora|secadora)\b/],
  ['aire', /\b(split|btu|aire acondicionado)\b/],
  ['cocina', /\b(cocina|encimera|horno)\b/],
  ['celular', /\b(galaxy [asmz]\d|galaxy z|redmi|poco|xiaomi \d)/],
];

/**
 * Los electrodomésticos van después de la tecnología, aunque dejen más comisión:
 * las redes del sitio son de tecnología (decisión del 17-12-2026).
 */
const HOME_KINDS: ReadonlySet<string> = new Set(['refrigerador', 'lavavajillas', 'lavadora', 'cocina', 'aspiradora', 'purificador']);

/** ¿Es un electrodoméstico (va al final)? Puro. */
export function isHomeKind(kind: string): boolean {
  return HOME_KINDS.has(kind);
}

/** El tipo de producto de un nombre del catálogo ("celular", "tele"…), o sus dos primeras palabras. Puro. */
export function catalogKind(name: string): string {
  const n = plain(name);
  for (const [kind, re] of KINDS) if (re.test(n)) return kind;
  return colorlessName(name).split(' ').slice(0, 2).join(' ') || 'otro';
}

/**
 * El modelo, para ofrecer uno solo por modelo: en Xiaomi, la ficha (una por
 * modelo, con cada color y capacidad dentro); en Samsung, el nombre sin el
 * color. Puro.
 */
export function catalogModelKey(item: FeedProduct): string {
  const store = getStore(item.store);
  return store?.variantUrl ? `${item.store}|${item.url}` : `${item.store}|${colorlessName(item.name)}`;
}

/** Cómo se anota un producto del catálogo en las marcas: "samsung:AJ050TXJ2KH/EA". */
export function catalogTarget(store: string, merchantId: string): string {
  return `${store}:${merchantId}`;
}

/** Lo contrario de catalogTarget, o null si no es de una historia de tienda. Puro. */
export function parseCatalogTarget(target: unknown): { store: CatalogStore; merchantId: string } | null {
  if (typeof target !== 'string') return null;
  const at = target.indexOf(':');
  const store = target.slice(0, at);
  const merchantId = target.slice(at + 1);
  return at > 0 && isCatalogStore(store) && isCatalogMerchantId(merchantId) ? { store, merchantId } : null;
}

/** La comisión aproximada de una venta (precio × tasa de la tienda). */
export function catalogCommission(store: string, price: number): number {
  return Math.round(price * (STORE_COMMISSION[store] ?? 0));
}

/** El link de afiliado de Awin que lleva a la ficha exacta (con el color y la capacidad, en Xiaomi). */
export function catalogAffiliateLink(item: Pick<FeedProduct, 'store' | 'url' | 'sku'>): string | null {
  const store = getStore(item.store);
  if (!store || store.affiliate?.network !== 'awin') return null;
  return storeOutboundUrl(store, storeProductUrl(store, item.url, item.sku));
}

/** Un catálogo leído: sus productos y cuándo se leyó. */
export interface CatalogFeed {
  store: CatalogStore;
  products: readonly FeedProduct[];
  /** Cuándo se leyó, en ms: es la hora del precio que muestra la historia. */
  readAt: number;
}

export interface CatalogPick {
  item: FeedProduct;
  kind: string;
  commission: number;
  readAt: number;
}

/**
 * Las historias que se ofrecen, hasta `max`:
 *
 *  - solo productos que sirven (isCatalogCandidate);
 *  - uno por modelo (el más barato de sus colores y capacidades);
 *  - ninguno de un modelo que se subió en los últimos días (`marked`: los
 *    "tienda:código" con alguna marca vigente);
 *  - primero lo de más comisión, a lo más `perKind` del mismo tipo, y
 *    alternando las tiendas mientras las dos tengan.
 *
 * Puro.
 */
export function selectCatalogStories(
  feeds: readonly CatalogFeed[],
  marked: ReadonlySet<string>,
  opts: { max?: number; perKind?: number; modelKey?: (item: FeedProduct) => string } = {}
): CatalogPick[] {
  const max = opts.max ?? CATALOG_RULES.max;
  const perKind = opts.perKind ?? CATALOG_RULES.perKind;
  const modelKey = opts.modelKey ?? catalogModelKey;

  const queues: CatalogPick[][] = [];
  for (const feed of feeds) {
    // Los modelos ya subidos, aunque lo subido haya sido otro color o ya no esté a la venta.
    const markedModels = new Set(
      feed.products.filter((p) => marked.has(catalogTarget(p.store, p.merchantId))).map(modelKey)
    );
    const byModel = new Map<string, FeedProduct>();
    for (const item of feed.products) {
      if (item.store !== feed.store || !isCatalogCandidate(item)) continue;
      const model = modelKey(item);
      if (markedModels.has(model)) continue;
      const seen = byModel.get(model);
      if (!seen || item.price < seen.price) byModel.set(model, item);
    }
    const queue = [...byModel.values()]
      .map((item) => ({ item, kind: catalogKind(item.name), commission: catalogCommission(item.store, item.price), readAt: feed.readAt }))
      .sort(
        (a, b) =>
          Number(isHomeKind(a.kind)) - Number(isHomeKind(b.kind)) ||
          b.commission - a.commission ||
          a.item.name.localeCompare(b.item.name)
      );
    if (queue.length > 0) queues.push(queue);
  }
  // Empieza la tienda cuyo primer producto deja más comisión.
  queues.sort((a, b) => b[0].commission - a[0].commission);

  const out: CatalogPick[] = [];
  const kinds = new Map<string, number>();
  const next = queues.map(() => 0);
  let turn = 0;
  while (out.length < max) {
    let tried = 0;
    let found = false;
    while (tried < queues.length && !found) {
      const q = (turn + tried) % queues.length;
      const queue = queues[q];
      while (next[q] < queue.length) {
        const pick = queue[next[q]++];
        if ((kinds.get(pick.kind) ?? 0) >= perKind) continue;
        kinds.set(pick.kind, (kinds.get(pick.kind) ?? 0) + 1);
        out.push(pick);
        found = true;
        turn = q + 1;
        break;
      }
      if (!found) tried++;
    }
    if (!found) break;
  }
  return out;
}

/** La acción con que se anotan las marcas en admin_audit_log. */
export const CATALOG_MARK_ACTION = 'historia_tienda';
/** Lo mismo para los videos de tiendas (lib/social/store-videos). */
export const CATALOG_VIDEO_MARK_ACTION = 'video_tienda';

/** Una fila del registro de actividad con una marca. */
export interface CatalogMarkRow {
  at: string;
  target: string | null;
  after: unknown;
}

export interface CatalogMark {
  at: string;
  price: number | null;
}

/** Lo vigente de un producto: en qué redes está marcado, y el nombre con que se anotó. */
export interface CatalogMarks<N extends string = StoryNetwork> {
  networks: Partial<Record<N, CatalogMark>>;
  name: string | null;
}

/**
 * Lo vigente de cada producto según el registro: por red, manda la última
 * fila ('subida' o 'deshecha'). Lo que no se entiende se salta. Puro.
 */
export function foldCatalogMarks(rows: readonly CatalogMarkRow[]): Map<string, CatalogMarks>;
export function foldCatalogMarks<N extends string>(
  rows: readonly CatalogMarkRow[],
  isNetwork: (value: unknown) => value is N
): Map<string, CatalogMarks<N>>;
export function foldCatalogMarks(
  rows: readonly CatalogMarkRow[],
  isNetwork: (value: unknown) => value is string = isStoryNetwork
): Map<string, CatalogMarks<string>> {
  const sorted = [...rows].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const out = new Map<string, CatalogMarks<string>>();
  for (const row of sorted) {
    if (!parseCatalogTarget(row.target)) continue;
    const after = (row.after ?? {}) as { red?: unknown; estado?: unknown; precio?: unknown; nombre?: unknown };
    if (!isNetwork(after.red)) continue;
    const target = row.target as string;
    const entry = out.get(target) ?? { networks: {}, name: null };
    if (typeof after.nombre === 'string' && after.nombre) entry.name = after.nombre;
    if (after.estado === 'subida') {
      entry.networks[after.red] = { at: row.at, price: typeof after.precio === 'number' ? after.precio : null };
    } else if (after.estado === 'deshecha') {
      delete entry.networks[after.red];
    }
    out.set(target, entry);
  }
  for (const [target, entry] of out) if (Object.keys(entry.networks).length === 0) out.delete(target);
  return out;
}
