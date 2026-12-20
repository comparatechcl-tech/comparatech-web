/**
 * ¿Es este producto del feed de una tienda (lib/awin-feed) el mismo que este
 * producto del sitio? Desde el 07-12-2026 el enlace es automático (pedido del
 * dueño: "no quiero estar siempre aprobando"), así que la regla es estricta:
 * ante la duda, no se enlaza. Un producto sin enlace solo no muestra la
 * tienda; uno mal enlazado mostraría el precio de otro producto.
 *
 * Las fichas de Mercado Libre no traen el código de barras, así que se cruza
 * por el nombre:
 * - los códigos de modelo (s26, a07, 15t, c85) y los números (Watch 6) tienen
 *   que ser los mismos en los dos nombres; las medidas (11kg, 100hz) no
 *   cuentan, y sin un código de modelo no se enlaza (un número suelto solo
 *   junto a una palabra de producto: Watch 6);
 * - las palabras de versión también (S26 no es S26 FE, Watch 5 no es Watch 5
 *   Active, Tab no es Buds);
 * - la línea de la marca también (Redmi Watch 5 no es Xiaomi Watch 5);
 * - la capacidad tiene que coincidir; si el sitio la dice y el feed no, no.
 *   Samsung no la escribe en el nombre ("Galaxy A27 5G - awesome blue") pero
 *   sí en la dirección de la ficha ("…-5g-blue-128gb-sm-a276…"): se lee de ahí;
 * - en Galaxy A, Redmi y POCO el 5G es otro equipo (A07 no es A07 5G);
 * - nada de packs ni accesorios cruzados (Tab + Book Cover, Carcasa para S26);
 * - el precio de la tienda tiene que estar entre la mitad y 2,5 veces el
 *   guardado (la tienda oficial suele estar bastante más cara que Mercado
 *   Libre; más que eso es casi seguro otro producto).
 *
 * Puro. Sin lookbehind ni grupos con nombre.
 */

import type { FeedProduct } from '@/lib/awin-feed';

const MIN_RATIO = 0.5;
const MAX_RATIO = 2.5;

const ACCESSORY_RE = /\b(carcasa|funda|case|cover|bookcover|teclado|keyboard|cargador|charger|cable|protector|correa|strap|lamina|adaptador|adapter|soporte|repuesto|filtro|bolsa|estuche|lapiz|pen|mica|dock|base)\b/;
const BUNDLE_RE = /(\s\+\s|\bkit\b|\bpack\b|\bcombo\b|\bbundle\b|\bset\b)/;
const VARIANTS = ['ultra', 'plus', 'fe', 'lite', 'pro', 'max', 'active', 'mini', 'edge', 'flip', 'fold', 'core', 'classic', 'sport', 'essential', 'neo', 'prime', 'turbo', 'band', 'buds', 'watch', 'pad', 'tab', 'book', 'monitor', 'soundbar', 'speaker', 'tv', 'idea', 'yoga', 'legion', 'thinkpad', 'ideapad', 'loq', 'omnibook', 'pavilion', 'victus', 'omen', 'iphone', 'ipad', 'airpods', 'air', 'pixel', 'switch', 'consola', 'deluxe'];
const COLORS = new Set('negro blanco azul rojo verde gris plata plateado dorado rosa morado celeste lavanda violeta amarillo naranja naranjo black white blue gray grey silver gold green pink purple navy mint graphite titanium titanio sky cobalt ceramica polar mistico velvet cosmico bruma graciar onyx cream lilac lime coral shadow jet icy icyblue jetblack claro oscuro intenso marino mate atardecer awesome light dark'.split(' '));
const STOP = new Set('de del con para y el la los las en un una color nuevo nueva smart samsung xiaomi mi galaxy ram rom gb tb g pulgadas pulgada inch in led uhd 4k crystal hd full fhd qhd wifi bluetooth bt 5g 4g lte nfc dual sim telefono celular smartphone reloj inteligente smartwatch auriculares audifonos inalambricos bocina portatil parlante tablet unlocked ee ch canales'.split(' '));

/** Usados, reacondicionados o de exhibición: no son el mismo producto que uno nuevo. */
const USED_RE = /\b(reacondicionad[oa]s?|refurbished|refurb|openbox|open box|caja abierta|usad[oa]s?|seminuev[oa]s?|exhibicion|outlet|segunda mano|como nuevo)\b/;
/** Códigos que no dicen qué modelo es: la consola de un juego, el Windows de un notebook, la resolución. */
const NOT_MODEL = new Set('ps3 ps4 ps5 3ds w10 w11 w11h 1080p 720p 2160p 8k 2k tws 3d usb3 rgb ddr3 ddr4 ddr5 lpddr4 lpddr5 wifi6 hdmi2'.split(' '));
/** Las líneas donde un número solo sí dice el modelo: Watch 6, Buds 8, iPhone 18. "Switch 2" no: es consola, juegos y accesorios. */
const NUMBER_LINE_RE = /\b(watch|buds|band|tab|pad|iphone|ipad|airpods|pixel|fit|galaxy)\b/;
/** Modelos que son puro nombre, sin número: solo estos se enlazan sin un código. */
const NAMED_MODEL_RE = /\b(buds core|sound outdoor|sound pocket|sound play)\b/;
const MEASURE_RE = /^\d+(kg|k|lt|l|lts|litros|w|kw|hz|mah|mm|cm|btu|ch|v|mp|mhz|ghz|m|mts|metros|hrs|h)$/;

export interface NameFeatures {
  /** Códigos con letras y números: s26, a07, 15t, u8000h. */
  codes: Set<string>;
  /** Números sueltos que no son capacidad ni año: Watch 6 → 6. */
  numbers: Set<string>;
  variants: Set<string>;
  /** redmi, poco o xiaomi; null en las demás marcas. */
  line: string | null;
  /** Capacidad de almacenamiento en GB (la mayor de 32 GB o más), o null. */
  storage: number | null;
  colors: Set<string>;
  accessory: boolean;
  bundle: boolean;
  used: boolean;
  /** Si el nombre es de una línea donde un número solo dice el modelo (NUMBER_LINE_RE). */
  numberLine: boolean;
  /** El modelo que es puro nombre (NAMED_MODEL_RE), o null. */
  named: string | null;
  /** El nombre dice 5G. */
  fiveG: boolean;
  /** Un juego: su plataforma (Switch 2, PS5) no dice cuál es. */
  game: boolean;
}

export function normalizeName(s: string): string {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    // Lo que va entre paréntesis es código de bodega o comentario: "(Unlocked)(SM-S948B)".
    // Menos la capacidad: "iPhone 18 Pro Max (256 GB)".
    .replace(/\(([^)]*)\)/g, (_m, inner: string) => (/\d\s*(gb|tb)\b/.test(inner) ? ` ${inner} ` : ' '))
    .replace(/(\d)\s*\+(?=\s|$)/g, '$1plus ')
    .replace(/([a-z])\+(?=\s|$)/g, '$1 plus ')
    .replace(/[^a-z0-9+ ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** El nombre normalizado sin las palabras de color: los colores de un mismo modelo dan lo mismo. Puro. */
export function colorlessName(name: string): string {
  return normalizeName(name)
    .split(' ')
    .filter((word) => word && !COLORS.has(word))
    .join(' ');
}

export function nameFeatures(name: string): NameFeatures {
  // "6GB + 128GB" es RAM + almacenamiento, no un pack.
  const n = normalizeName(
    String(name || '')
      // La versión de Bluetooth no dice qué modelo es, y el control por voz no es un pack.
      .replace(/\b(bluetooth|bt)\s*v?\d+([.,]\d+)?/gi, '$1')
      .replace(/\+\s*control (por|de) voz/gi, ' '),
  ).replace(/\b(\d+\s*(?:gb|g|tb))\s*\+\s*(?=\d+\s*(?:gb|g|tb)\b)/g, '$1 ');
  const bundle = BUNDLE_RE.test(n);
  // "6GB + 128GB", "4G RAM 128G ROM", "512 GB": la mayor de 32 o más es la capacidad.
  const sizes = Array.from(n.matchAll(/\b(\d+)\s*(gb|g|tb)\b/g)).map((m) => Number(m[1]) * (m[2] === 'tb' ? 1024 : 1));
  const big = sizes.filter((x) => x >= 32).sort((a, b) => b - a);
  const rest = n.replace(/\b(\d+)\s*(gb|g|tb)\b/g, ' ').replace(/\+/g, ' ');
  const codes = new Set<string>();
  const numbers = new Set<string>();
  const variants = new Set<string>();
  const colors = new Set<string>();
  for (const t of rest.split(' ')) {
    if (!t) continue;
    if (COLORS.has(t)) {
      colors.add(t);
      continue;
    }
    if (VARIANTS.includes(t)) {
      variants.add(t);
      continue;
    }
    if (STOP.has(t)) continue;
    // Medidas (11kg, 100hz, 5000mah): no dicen qué modelo es.
    if (MEASURE_RE.test(t) || NOT_MODEL.has(t)) continue;
    if (/^\d+$/.test(t)) {
      if (!/^(19|20)\d\d$/.test(t)) numbers.add(t);
    } else if (/\d/.test(t)) {
      // "plus" pegado por normalizeName ("a11plus") queda como versión aparte.
      if (t.endsWith('plus') && t.length > 4) {
        codes.add(t.slice(0, -4));
        variants.add('plus');
      } else codes.add(t);
    }
  }
  const line = /\bredmi\b/.test(n) ? 'redmi' : /\bpoco\b/.test(n) ? 'poco' : /\bxiaomi\b/.test(n) ? 'xiaomi' : null;
  return { codes, numbers, variants, line, storage: big[0] ?? null, colors, accessory: ACCESSORY_RE.test(n), bundle, used: USED_RE.test(n), numberLine: NUMBER_LINE_RE.test(n), named: n.match(NAMED_MODEL_RE)?.[1] ?? null, fiveG: /\b5g\b/i.test(String(name || '')), game: /\b(juego|videojuego|videojuegos|game)\b/.test(n) };
}

/** Las líneas donde el mismo número existe con y sin 5G, como equipos distintos. */
const splitsBy5g = (f: NameFeatures) => f.line === 'redmi' || f.line === 'poco' || [...f.codes].some((c) => /^a\d\d$/.test(c));

/** La capacidad que dice la dirección de una ficha ("…-blue-128gb-sm-a276…"), o null. Puro. */
export function storageFromUrl(url: string): number | null {
  const path = String(url || '').split(/[?#]/)[0].toLowerCase();
  const sizes = Array.from(path.matchAll(/[-/](\d+)(gb|tb)(?=[-/]|$)/g)).map((m) => Number(m[1]) * (m[2] === 'tb' ? 1024 : 1));
  // En un notebook vienen dos (16gb-512gb): la mayor es el almacenamiento.
  return sizes.filter((x) => x >= 64).sort((a, b) => b - a)[0] ?? null;
}

/** Los datos de un producto del feed: los de su nombre y, si no dice la capacidad, la de su dirección. */
export function feedFeatures(item: Pick<FeedProduct, 'name' | 'url'>): NameFeatures {
  const features = nameFeatures(item.name);
  return features.storage === null && !features.accessory ? { ...features, storage: storageFromUrl(item.url) } : features;
}

const same = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));

/** Si el nombre del feed describe el mismo modelo que el del sitio (sin mirar precio). */
export function sameModel(site: NameFeatures, feed: NameFeatures): boolean {
  if (site.bundle || feed.bundle) return false;
  if (site.accessory !== feed.accessory || site.used !== feed.used) return false;
  // Hace falta un código de modelo; un número suelto solo sirve junto a una
  // palabra de producto (Watch 6, Buds 8): "Cocina 4 quemadores" no dice cuál.
  if (site.game !== feed.game) return false;
  // Un juego se reconoce por un código propio, nunca por el número de su consola.
  if (site.game && site.codes.size === 0) return false;
  if (site.named !== feed.named) return false;
  if (!site.named && site.codes.size === 0 && (site.numbers.size === 0 || !site.numberLine)) return false;
  // Códigos de dos caracteres (v2, g7) no alcanzan solos: "Blackshark V2" no es "Leviathan V2".
  if (!site.named && site.numbers.size === 0 && [...site.codes].every((c) => c.length <= 2)) return false;
  if (!same(site.codes, feed.codes) || !same(site.numbers, feed.numbers) || !same(site.variants, feed.variants)) return false;
  if (site.fiveG !== feed.fiveG && (splitsBy5g(site) || splitsBy5g(feed))) return false;
  // La línea: en Xiaomi, Redmi y POCO son productos distintos aunque compartan número.
  if (site.line && feed.line && site.line !== feed.line) return false;
  if (site.line && !feed.line) return false;
  if (site.storage !== null && feed.storage !== site.storage) return false;
  return true;
}

export interface SiteProduct {
  name: string;
  /** El precio guardado del producto en el sitio (el de Mercado Libre). */
  price: number;
}

/**
 * El producto del feed que es el mismo que el del sitio, o null. De varios
 * colores del mismo modelo se queda con el del mismo color, si lo hay; si no,
 * con el que tiene stock y, entre esos, el más barato.
 */
export function matchFeedProduct(product: SiteProduct, feed: readonly FeedProduct[]): FeedProduct | null {
  const site = nameFeatures(product.name);
  const candidates = feed.filter((f) => sameModel(site, feedFeatures(f)));
  if (candidates.length === 0) return null;
  // Sin capacidad en el sitio, el feed no puede ofrecer varias: no se sabría cuál es.
  if (site.storage === null) {
    const storages = new Set(candidates.map((c) => feedFeatures(c).storage));
    if (storages.size > 1) return null;
  }
  const priced = candidates.filter((c) => product.price > 0 && c.price >= product.price * MIN_RATIO && c.price <= product.price * MAX_RATIO);
  if (priced.length === 0) return null;
  const colorHits = (c: FeedProduct) => [...nameFeatures(c.name).colors].filter((x) => site.colors.has(x)).length;
  return [...priced].sort((a, b) => colorHits(b) - colorHits(a) || Number(b.inStock) - Number(a.inStock) || a.price - b.price)[0];
}
