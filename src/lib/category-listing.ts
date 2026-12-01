/**
 * Orden, filtros por tipo y textos de las páginas de categoría.
 *
 * Sin I/O a propósito: se prueba con datos fijos y la página solo arma la
 * vista. Los textos salen de los datos del catálogo, no de una plantilla
 * escrita a mano: así no quedan desactualizados cuando cambian los precios.
 */
import type { Product } from '@/lib/types';
import { formatCLP, formatFullDate } from '@/lib/format';
import { commonPriceCheck, priceState } from '@/lib/price-freshness';
import { discountPercent, MIN_DEAL_DISCOUNT } from '@/lib/queries/products';
import { domainLabel, isTypeSlug, OTHER_TYPE_LABEL, typeSlug } from '@/lib/product-types';
import { normalizeName } from '@/lib/text';

// Los nombres de los tipos viven en lib/product-types, que también usa el
// comparador desde el navegador (este módulo importa código del servidor).
export { domainLabel, isTypeSlug, OTHER_TYPE_LABEL, typeSlug };

// Los valores van en ?orden= y no se cambian (hay links publicados); el
// rótulo dice lo que el orden hace de verdad. 'relevancia' pone primero lo
// que tiene precio de hoy, después lo de referencia y al final lo sin
// precio; dentro de cada grupo, el orden del catálogo (lo más nuevo
// primero). Hasta el 30-11-2026 había también 'vendidos' (ventas totales
// del vendedor): ese dato quedó congelado el 23-11 y el sitio dice no
// conocer al vendedor, así que ya no se ofrece (un ?orden=vendidos viejo cae
// a relevancia).
export const SORT_OPTIONS = [
  { value: 'relevancia', label: 'Precio de hoy primero' },
  { value: 'descuento', label: 'Mayor descuento' },
  { value: 'precio', label: 'Menor precio' },
] as const;

export type SortOrder = (typeof SORT_OPTIONS)[number]['value'];

/** ?orden= desconocido o vacío cae a relevancia, nunca a un error. */
export function parseSortOrder(value: string | string[] | undefined): SortOrder {
  const v = Array.isArray(value) ? value[0] : value;
  return SORT_OPTIONS.some((o) => o.value === v) ? (v as SortOrder) : 'relevancia';
}

const STATE_RANK: Record<ReturnType<typeof priceState>, number> = { hoy: 0, referencia: 1, sin_precio: 2 };

/**
 * Ordena sin mutar. 'relevancia' pone primero lo que tiene precio de hoy
 * (el botón que más se abre: desde el 23-11-2026 los precios de hoy son
 * pocos y quedaban mezclados con los del 23/11), después lo de referencia y
 * al final lo sin precio; los empates conservan el orden del catálogo (lo
 * más nuevo primero). `now` es la hora de la página: las páginas se guardan
 * armadas y lo que depende del tiempo se prueba con el reloj movido.
 */
export function sortProducts(products: Product[], order: SortOrder, now: number = Date.now()): Product[] {
  const list = [...products];
  switch (order) {
    case 'descuento':
      return list.sort((a, b) => discountPercent(b) - discountPercent(a) || a.price - b.price);
    case 'precio':
      return list.sort((a, b) => a.price - b.price);
    default: {
      const rank = new Map(list.map((p) => [p.id, STATE_RANK[priceState(p.price_checked_at, now)]]));
      return list.sort((a, b) => (rank.get(a.id) ?? 2) - (rank.get(b.id) ?? 2));
    }
  }
}

/**
 * Cuántos productos muestra una categoría de entrada, y cuántos suma cada
 * "ver más". La búsqueda (/buscar) usa la misma tanda.
 */
export const CATEGORY_PAGE = 48;

/**
 * ?pagina= dice cuántas tandas se muestran, no cuál: la 2 trae las dos
 * primeras. Así "ver más" agrega productos debajo de los que ya se estaban
 * viendo, y cualquier valor es la misma lista de la dirección sin
 * parámetros, solo más larga. Un valor raro cae a 1, y uno más grande que la
 * categoría, a la categoría completa.
 */
export function parsePageCount(value: string | string[] | undefined, total: number): number {
  const v = Array.isArray(value) ? value[0] : value;
  if (!v || !/^\d{1,4}$/.test(v)) return 1;
  const last = Math.max(1, Math.ceil(total / CATEGORY_PAGE));
  return Math.min(Math.max(1, Number(v)), last);
}

export interface TypeChip {
  slug: string;
  label: string;
  count: number;
}

/**
 * Chips de tipo, de más a menos productos, con 'Otros' siempre al final.
 * Vacío si todo es de un solo tipo: un chip único no filtra nada.
 */
export function typeChips(products: Product[]): TypeChip[] {
  const chips = new Map<string, TypeChip>();
  for (const p of products) {
    const label = domainLabel(p.ml_domain_id);
    const slug = typeSlug(label);
    const chip = chips.get(slug) ?? { slug, label, count: 0 };
    chip.count += 1;
    chips.set(slug, chip);
  }
  if (chips.size < 2) return [];
  return [...chips.values()].sort(
    (a, b) =>
      Number(a.label === OTHER_TYPE_LABEL) - Number(b.label === OTHER_TYPE_LABEL) ||
      b.count - a.count ||
      a.label.localeCompare(b.label, 'es')
  );
}

/** Productos del tipo pedido. Un ?tipo= que no existe no filtra nada. */
export function filterByType(products: Product[], tipo: string | undefined): Product[] {
  if (!tipo) return products;
  const filtered = productsOfType(products, tipo);
  return filtered.length > 0 ? filtered : products;
}

/** Productos de un tipo; ninguno si el tipo no está. */
export function productsOfType(products: Product[], tipo: string): Product[] {
  return products.filter((p) => typeSlug(domainLabel(p.ml_domain_id)) === tipo);
}

// ---------------------------------------------------------------------------
// Páginas por tipo (/categoria/audio/audifonos).
//
// Hasta el 17-10-2026 un tipo era un filtro (?tipo=) de la página de la
// categoría, con el mismo título, el mismo H1 y el canonical de la
// categoría: para Google no existía una página de "audífonos", y dos tercios
// del catálogo no tenían enlace desde un listado que se indexara. Ahora cada
// tipo tiene su página, con el título que aprobó el dueño ("Audífonos:
// precios en Chile e historial", 06-11-2026). Se indexan solo las que tienen contenido:
// una página con dos productos es justo el contenido pobre que Google baja.

/** Desde cuántos productos (sin variantes repetidas) se indexa la página de un tipo. */
export const MIN_TYPE_PAGE = 6;

/** La dirección de la página de un tipo. */
export function typePath(categoria: string, tipo: string): string {
  return `/categoria/${categoria}/${tipo}`;
}

/**
 * ¿El tipo se llama como su categoría ("Celulares" dentro de Celulares)? Su
 * página no se indexa: tendría el mismo título que la de la categoría y
 * competiría con ella en las mismas búsquedas.
 */
export function typeIsCategory(type: { slug: string; label: string }, category: { slug: string; name: string }): boolean {
  return type.slug === category.slug || normalizeName(type.label) === normalizeName(category.name);
}

/**
 * Los tipos de una categoría cuya página se indexa: MIN_TYPE_PAGE productos
 * o más, ni "Otros" ni el que se llama como la categoría. Ninguno si la
 * categoría tiene un solo tipo (su página ya es la del tipo).
 */
export function indexableTypes(products: Product[], category: { slug: string; name: string }): TypeChip[] {
  return typeChips(products).filter(
    (t) => t.count >= MIN_TYPE_PAGE && t.label !== OTHER_TYPE_LABEL && !typeIsCategory(t, category),
  );
}

/** Meta description de la página de un tipo: conteo y rango de precios, como la de la categoría. */
export function typeMetaDescription(label: string, summary: CategorySummary): string {
  const { count, minPrice, maxPrice, priceDate } = summary;
  const what = `${label} en Chile: ${count} ${count === 1 ? 'producto' : 'productos'} de Mercado Libre`;
  if (minPrice === 0) return `${what}, con sus especificaciones y su historial de precios.`;
  const range =
    minPrice === maxPrice ? `a ${formatCLP(minPrice)}` : `desde ${formatCLP(minPrice)} hasta ${formatCLP(maxPrice)}`;
  return `${what}, ${range}${priceDate ? ` el ${priceDate}` : ''}. ${PRICE_DATE_NOTE}`;
}

/** Lo que las descripciones dicen de los precios: cierto se revisen hoy o no (lib/price-freshness). */
const PRICE_DATE_NOTE = 'Cada precio con la fecha de su revisión y su historial.';

/** "A", "A y B", "A, B y C". */
function joinSpanish(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;
}

/** Las marcas con más productos, en el orden de la marca más frecuente. */
export function topBrands(products: Product[], limit = 3): string[] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const p of products) {
    const name = p.brand?.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const entry = counts.get(key) ?? { name, count: 0 };
    entry.count += 1;
    counts.set(key, entry);
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es'))
    .slice(0, limit)
    .map((b) => b.name);
}

export interface CategorySummary {
  count: number;
  /** El rango de los precios que se muestran (lib/price-freshness); 0 si no hay ninguno que mostrar. */
  minPrice: number;
  maxPrice: number;
  brands: string[];
  /** Productos con MIN_DEAL_DISCOUNT % o más de descuento. */
  dealCount: number;
  /**
   * "23-11-2026": los precios no se revisaron hoy sino ese día, y los textos
   * lo dicen en vez de hablar de "hoy". null si hay precios revisados hoy.
   */
  priceDate: string | null;
}

export function summarizeCategory(products: Product[], now: number = Date.now()): CategorySummary {
  // Un precio sin revisar hace más de 90 días no se muestra: tampoco entra al rango.
  const prices = products
    .filter((p) => priceState(p.price_checked_at, now) !== 'sin_precio')
    .map((p) => p.price)
    .filter((n) => Number.isFinite(n) && n > 0);
  // La fecha que comparte casi todo el listado, no la más reciente: con unos
  // pocos precios revisados a mano, el listado entero no es "de hoy".
  const lastCheck = commonPriceCheck(products);
  return {
    count: products.length,
    minPrice: prices.length ? Math.min(...prices) : 0,
    maxPrice: prices.length ? Math.max(...prices) : 0,
    brands: topBrands(products),
    dealCount: products.filter((p) => discountPercent(p) >= MIN_DEAL_DISCOUNT).length,
    priceDate: lastCheck && priceState(lastCheck, now) !== 'hoy' ? formatFullDate(lastCheck) : null,
  };
}

/**
 * Introducción de la categoría, 2 a 3 frases con datos reales. Le dice a
 * quien llega desde Google qué va a encontrar (y a Google, de qué trata la
 * página) sin inventar nada: el descuento es el que informa Mercado Libre.
 */
export function categoryIntro(summary: CategorySummary): string {
  const { count, minPrice, maxPrice, brands, dealCount, priceDate } = summary;
  if (count === 0) return '';

  const what = count === 1 ? '1 producto' : `${count} productos`;
  const from = brands.length > 0 ? ` de ${joinSpanish(brands)}` : '';
  // Sin ningún precio que mostrar (lib/price-freshness): solo qué hay y dónde está el precio.
  if (minPrice === 0) return `Comparamos ${what}${from}. El precio de hoy de cada uno está en Mercado Libre.`;
  const range =
    minPrice === maxPrice
      ? `; a ${formatCLP(minPrice)}`
      : `; desde ${formatCLP(minPrice)} hasta ${formatCLP(maxPrice)}`;

  // Con los precios sin revisar hoy no se habla de "hoy" ni de descuentos: se dice de cuándo son.
  if (priceDate) {
    return `Comparamos ${what}${from}${range} en nuestra última revisión de precios, el ${priceDate}. El precio de hoy de cada uno está en Mercado Libre.`;
  }

  const deals =
    dealCount === 0
      ? `Hoy ninguno tiene ${MIN_DEAL_DISCOUNT}% o más de descuento informado por Mercado Libre.`
      : dealCount === 1
        ? `Hoy 1 tiene ${MIN_DEAL_DISCOUNT}% o más de descuento informado por Mercado Libre.`
        : `Hoy ${dealCount} tienen ${MIN_DEAL_DISCOUNT}% o más de descuento informado por Mercado Libre.`;

  return `Comparamos ${what}${from}${range}. ${deals}`;
}

/** Meta description: conteo y rango de precios, que es lo que se busca. */
export function categoryMetaDescription(name: string, summary: CategorySummary): string {
  const { count, minPrice, maxPrice, priceDate } = summary;
  const what = `Compara ${count} ${count === 1 ? 'producto' : 'productos'} de ${name.toLowerCase()} en Chile`;
  if (minPrice === 0) return `${what}, con sus especificaciones y su historial de precios en Mercado Libre.`;
  const range =
    minPrice === maxPrice
      ? `a ${formatCLP(minPrice)}`
      : `desde ${formatCLP(minPrice)} hasta ${formatCLP(maxPrice)}`;
  return `${what}, ${range}${priceDate ? ` el ${priceDate}` : ''}. Precios de Mercado Libre, cada uno con la fecha de su revisión.`;
}

/**
 * ItemList de schema.org de la categoría, ya serializado.
 *
 * Lleva las fichas de la primera tanda, que son las que muestra la página
 * sin parámetros (la canónica); `numberOfItems` dice cuántas tiene la
 * categoría entera, que es como schema.org describe una lista que no cabe
 * en una página. Con todas las fichas, el bloque crecía con el catálogo.
 *
 * Se escapa '<' para que un nombre con "</script>" no pueda cerrar la
 * etiqueta en que se inserta.
 */
export function itemListJsonLd(products: Product[], siteUrl: string, name: string): string {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    numberOfItems: products.length,
    itemListElement: products.slice(0, CATEGORY_PAGE).map((p, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      url: `${siteUrl}/producto/${p.slug}`,
      name: p.name,
    })),
  };
  return JSON.stringify(data).replace(/</g, '\\u003c');
}
