/**
 * Descarga el feed de productos de una tienda en Awin (lib/awin-feed) con la
 * clave AWIN_FEED_API_KEY. La clave va en la dirección que pide Awin: nunca
 * se anota esa dirección ni se devuelve en un error.
 *
 * No le pide nada a la tienda: el feed lo entrega Awin.
 */

import { gunzipSync } from 'node:zlib';
import { AWIN_FEED_COLUMNS, AWIN_FEEDS, feedProducts, type FeedProduct } from '@/lib/awin-feed';

const TIMEOUT_MS = 30_000;
/** Los feeds pesan unos 20 KB comprimidos; más de 20 MB es otra cosa. */
const MAX_BYTES = 20_000_000;

export type FeedRead = { ok: true; products: FeedProduct[]; rows: number } | { ok: false; error: string };

export function awinFeedConfigured(): boolean {
  return Boolean(process.env.AWIN_FEED_API_KEY?.trim());
}

/** El feed de una tienda, listo para cruzar. Nunca lanza. */
export async function fetchAwinFeed(store: string): Promise<FeedRead> {
  const key = process.env.AWIN_FEED_API_KEY?.trim();
  const fid = AWIN_FEEDS[store];
  if (!key) return { ok: false, error: 'falta AWIN_FEED_API_KEY' };
  if (!fid) return { ok: false, error: `la tienda ${store} no tiene feed` };
  const url =
    `https://productdata.awin.com/datafeed/download/apikey/${encodeURIComponent(key)}/fid/${fid}` +
    `/format/csv/language/es/delimiter/%2C/compression/gzip/columns/${AWIN_FEED_COLUMNS.join('%2C')}/`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
    if (!res.ok) return { ok: false, error: `Awin respondió ${res.status}` };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) return { ok: false, error: 'el feed pesa demasiado' };
    let text: string;
    try {
      text = gunzipSync(buf).toString('utf8');
    } catch {
      text = buf.toString('utf8');
    }
    const rows = text.split('\n').length - 1;
    return { ok: true, products: feedProducts(store, text), rows };
  } catch (err) {
    // El mensaje de fetch puede traer la dirección (con la clave): se quita.
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message.split(key).join('<clave>').slice(0, 200) };
  }
}
