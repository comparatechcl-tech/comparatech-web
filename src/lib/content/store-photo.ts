import { isStorePhotoUrl } from '@/lib/social/store-catalog';

/**
 * La foto de un producto del catálogo de Samsung o Xiaomi
 * (lib/social/store-catalog), para dibujar su historia.
 *
 * Aparte de loadPhoto (lib/content/og-template), que a propósito solo baja
 * del CDN de Mercado Libre: esa lista no se agranda. Acá van solo los
 * servidores de fotos de cada marca (STORE_PHOTO_HOSTS), y cada salto de una
 * redirección se revisa antes de seguirlo: la ruta de la imagen es pública y
 * el servidor no puede terminar pidiendo algo de otro lado.
 *
 * Samsung entrega la foto original en PNG (unos 3 MB): se achica a 1000 px
 * como mucho y se pasa a JPG sobre blanco (la foto va sobre fondo blanco en
 * la historia), para que el dibujante no cargue una imagen enorme. next/og
 * tampoco entiende WebP.
 */

const TIMEOUT_MS = 8000;
/** Una foto de producto pesa unos pocos MB: más que esto no se baja. */
export const STORE_PHOTO_MAX_BYTES = 6 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const MAX_SIDE = 1000;
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** Lee el cuerpo, cortando apenas pasa del tope. */
async function readCapped(res: Response, cap: number): Promise<Buffer | null> {
  if (!res.body) {
    const bytes = Buffer.from(await res.arrayBuffer());
    return bytes.length > cap ? null : bytes;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > cap) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** La foto como data URI (JPG, 1000 px como mucho), o null si no se pudo o no es de un servidor permitido. */
export async function loadStorePhoto(imageUrl: string, fetcher: Fetcher = fetch): Promise<string | null> {
  if (!isStorePhotoUrl(imageUrl)) return null;
  try {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    let url = imageUrl;
    let res: Response | null = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      res = await fetcher(url, { signal, redirect: 'manual', cache: 'no-store' });
      if (res.status < 300 || res.status >= 400) break;
      const location = res.headers.get('location');
      if (!location) return null;
      const next = new URL(location, url).toString();
      // Cada salto, a uno de los servidores permitidos; si no, ni se pide.
      if (!isStorePhotoUrl(next)) return null;
      url = next;
      res = null;
    }
    if (!res || !res.ok) return null;
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!TYPES.has(type)) return null;
    if (Number(res.headers.get('content-length') ?? 0) > STORE_PHOTO_MAX_BYTES) return null;
    const bytes = await readCapped(res, STORE_PHOTO_MAX_BYTES);
    if (!bytes || bytes.length === 0) return null;

    const { default: sharp } = await import('sharp');
    const jpeg = await sharp(bytes, { limitInputPixels: 40_000_000 })
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 88 })
      .toBuffer();
    return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
  } catch {
    return null;
  }
}
