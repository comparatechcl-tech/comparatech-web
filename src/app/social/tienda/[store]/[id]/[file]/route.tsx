import { ImageResponse } from 'next/og';
import { NextRequest } from 'next/server';
import { pngToJpeg } from '@/lib/content/jpeg';
import { OG_SIZES, ogFonts, type OgProduct } from '@/lib/content/og-template';
import { OfferTemplate } from '@/lib/content/offer-template';
import { offerThemeAt } from '@/lib/content/christmas';
import { loadStorePhoto } from '@/lib/content/store-photo';
import { getStore } from '@/lib/stores';
import { isCatalogDrawable } from '@/lib/social/store-catalog';
import { readCatalogFeed } from '@/lib/social/store-catalog-stories';
import { catalogStoryKey, catalogStoryPath, checkCatalogStoryPath, type CatalogSnapshot } from '@/lib/social/store-catalog-url';

/**
 * La imagen de una historia de tienda (/admin/historias/tiendas), en JPG y en
 * una dirección pública firmada (lib/social/store-catalog-url), como las
 * piezas de /social/pieza.
 *
 * Se dibuja con el catálogo de Awin guardado en memoria, y solo si el
 * producto sigue a la venta con el mismo precio que va firmado: una imagen
 * vieja nunca sale con un precio que la tienda ya cambió. No dice nada de
 * Mercado Libre: "Precio en Samsung" o "Precio en Xiaomi", con la hora en que
 * se leyó el catálogo, sin descuento ni envío.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const NO_STORE = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };
const BACKGROUND = '#070B14';

function refuse(message: string, status: number): Response {
  return new Response(message, { status, headers: { ...NO_STORE, 'Content-Type': 'text/plain; charset=utf-8' } });
}

type Drawn = { jpeg: Buffer } | { error: string; status: number };

/** Las últimas imágenes dibujadas y las que se están dibujando (como en /social/pieza). */
const RECENT_MAX = 16;
const RECENT_TTL_MS = 10 * 60_000;
const recent = new Map<string, { jpeg: Buffer; at: number }>();
const drawing = new Map<string, Promise<Drawn>>();

async function draw(s: CatalogSnapshot): Promise<Drawn> {
  const feed = await readCatalogFeed(s.store);
  if (!feed.ok) return { error: 'No disponible', status: 503 };
  const item = feed.products.find((p) => p.merchantId === s.merchantId);
  // Agotado, sin foto permitida o con otro precio: esta imagen ya no corresponde.
  if (!item || !isCatalogDrawable(item) || item.price !== s.price) return { error: 'No encontrado', status: 404 };

  const photo = await loadStorePhoto(item.image as string);
  if (!photo) return { error: 'No se pudo bajar la foto del producto', status: 502 };

  const storeName = getStore(s.store)?.name ?? s.store;
  const product: OgProduct = {
    // La marca ya va arriba: "XIAOMI" y debajo "17T Pro", no "Xiaomi 17T Pro" otra vez.
    name: item.name.slice(0, storeName.length).toLowerCase() === storeName.toLowerCase() && item.name.length > storeName.length + 2
      ? item.name.slice(storeName.length).trim()
      : item.name,
    brand: storeName,
    price: s.price,
    original_price: null,
    image_url: item.image as string,
    price_checked_at: new Date(s.checkedAt * 1000).toISOString(),
    // Solo la tienda: ni envío, ni Full, ni ocasión, ni descuento.
    offer_info: { store_name: storeName },
  };

  try {
    const at = new Date();
    const png = new ImageResponse(<OfferTemplate product={product} photo={photo} format="story" theme={offerThemeAt(at)} at={at} />, {
      ...OG_SIZES.story,
      fonts: await ogFonts('story'),
    });
    return { jpeg: await pngToJpeg(await png.arrayBuffer(), BACKGROUND) };
  } catch (err) {
    console.error('[social/tienda] no se pudo dibujar la historia:', err instanceof Error ? err.message : err);
    return { error: 'No se pudo generar la imagen', status: 500 };
  }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ store: string; id: string; file: string }> }) {
  const { store, id, file } = await params;

  // Sin firma válida no se lee el catálogo ni se dibuja nada.
  const key = catalogStoryKey();
  if (!key) return refuse('No encontrado', 404);
  const check = checkCatalogStoryPath(store, id, file, key, Math.floor(Date.now() / 1000));
  if (!check.ok) return refuse('No encontrado', check.reason === 'formato' ? 404 : 403);
  const s = check.snapshot;

  // Solo la dirección exacta que firmó el sitio, sin parámetros.
  const path = catalogStoryPath(s, key);
  if (req.nextUrl.search || req.nextUrl.pathname !== path) return refuse('No encontrado', 404);

  const now = Date.now();
  const cached = recent.get(path);
  let jpeg = cached && now - cached.at < RECENT_TTL_MS ? cached.jpeg : null;
  if (!jpeg) {
    let pending = drawing.get(path);
    if (!pending) {
      pending = draw(s).finally(() => drawing.delete(path));
      drawing.set(path, pending);
    }
    const drawn = await pending;
    if ('error' in drawn) {
      recent.delete(path);
      return refuse(drawn.error, drawn.status);
    }
    jpeg = drawn.jpeg;
    recent.delete(path);
    recent.set(path, { jpeg, at: now });
    if (recent.size > RECENT_MAX) recent.delete(recent.keys().next().value as string);
  }

  return new Response(new Uint8Array(jpeg), {
    headers: {
      'Content-Type': 'image/jpeg',
      'Content-Length': String(jpeg.length),
      // Poco rato: si el producto se agota o cambia de precio, la imagen tiene que dejar de salir.
      'Cache-Control': 'public, max-age=300, s-maxage=600',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
