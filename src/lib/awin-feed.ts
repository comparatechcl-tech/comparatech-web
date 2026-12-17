/**
 * El catálogo de productos que Samsung y Xiaomi entregan a sus afiliados por
 * Awin (product feed). Es la fuente de precio permitida para esas tiendas: sus
 * términos prohíben leer sus páginas con programas (lib/stores: 'manual'), pero
 * el feed lo publica la marca para que lo usemos, con su precio de hoy.
 *
 * Desde el 07-12-2026 (pedido del dueño, "más automático"), la pasada de las
 * tiendas (app/api/cron/tiendas) lo descarga dos veces al día y enlaza solo
 * los productos del sitio que calzan con seguridad (lib/store-match,
 * lib/awin-sync).
 *
 * Términos de Club Samsung (02-06-2026): permite comparadores de precio y
 * contenido; NO permite anuncios pagados (Search/SEM, Facebook Ads, Google
 * Ads) con sus links ni promocionar ofertas que no estén en la plataforma. Por
 * eso el precio que se muestra es solo el del feed.
 *
 * Puro: leer el texto. La descarga va en lib/awin-feed-fetch.
 */

import { cleanStoreUrl, skuFromStoreUrl } from '@/lib/stores';

/** El feed de cada tienda en Awin (Feed ID de "Create-a-Feed"). */
export const AWIN_FEEDS: Readonly<Record<string, number>> = {
  samsung: 116181,
  xiaomi: 115641,
};

/** Las columnas que se piden: las mismas para las dos tiendas. */
export const AWIN_FEED_COLUMNS = [
  'merchant_product_id',
  'product_name',
  'merchant_deep_link',
  'search_price',
  'in_stock',
  'is_for_sale',
  'product_price_old',
  // La foto y la categoría: para las historias de tiendas (lib/social/store-catalog-stories).
  'merchant_image_url',
  'category_name',
] as const;

/** Un producto del feed, listo para cruzar con el sitio. */
export interface FeedProduct {
  /** La tienda (lib/stores). */
  store: string;
  /** El código del producto en la tienda (merchant_product_id). */
  merchantId: string;
  name: string;
  /** Precio publicado, en pesos. */
  price: number;
  /** Lo que el feed dice que costaba antes (solo Xiaomi lo trae), si es mayor. */
  oldPrice: number | null;
  inStock: boolean;
  /** La ficha limpia (lib/stores: cleanStoreUrl). */
  url: string;
  /** La versión dentro de la ficha, en las tiendas de una ficha por modelo (Xiaomi: gid). */
  sku: string | null;
  /** La foto que publica la tienda (merchant_image_url), o null. Sin revisar el dominio: eso lo hace quien la baja. */
  image?: string | null;
  /** La categoría de Awin (category_name; Samsung la manda vacía), o null. */
  category?: string | null;
}

/** CSV con comillas (RFC 4180): las comas y saltos dentro de comillas son del campo. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (c !== '\r') field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [head, ...body] = rows;
  if (!head) return [];
  return body.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i]])));
}

/** "199990 CLP", "199990.00" → 199990; lo que no es un monto razonable → null. */
export function feedPesos(raw: unknown): number | null {
  const n = Number(String(raw ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n >= 1000 && n < 100_000_000 ? Math.round(n) : null;
}

/**
 * Los productos de un feed que sirven: con precio razonable (Samsung publica
 * alguno a $1) y con una ficha de producto de esa tienda (hay filas que
 * apuntan a la portada de la tienda: esas no).
 */
export function feedProducts(store: string, csv: string): FeedProduct[] {
  const out: FeedProduct[] = [];
  for (const row of parseCsv(csv)) {
    const price = feedPesos(row.search_price);
    const name = (row.product_name ?? '').trim();
    const merchantId = (row.merchant_product_id ?? '').trim();
    if (!price || !name || !merchantId) continue;
    const clean = cleanStoreUrl(row.merchant_deep_link ?? '');
    if (!clean || clean.store.key !== store) continue;
    const old = feedPesos(row.product_price_old);
    const forSale = row.is_for_sale === undefined || row.is_for_sale === '' || row.is_for_sale === '1';
    out.push({
      store,
      merchantId,
      name,
      price,
      oldPrice: old && old > price ? old : null,
      inStock: row.in_stock === '1' && forSale,
      url: clean.url,
      sku: skuFromStoreUrl(row.merchant_deep_link ?? ''),
      image: (row.merchant_image_url ?? '').trim() || null,
      category: (row.category_name ?? '').trim() || null,
    });
  }
  return out;
}
