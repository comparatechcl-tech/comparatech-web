/**
 * Los productos con precio de hoy que rotan en el encabezado de la portada.
 *
 * Desde el 23-11-2026 Mercado Libre no entrega precios a esta aplicación: los
 * únicos precios de hoy son los que revisa el dueño en Precios
 * (lib/manual-price) y los que informa el canal de afiliados
 * (lib/channel-price). La oferta destacada (lib/home-deals) pide datos que ya
 * no llegan, como cuántos venden o una revisión cada media hora, así que el
 * encabezado quedaba con la ilustración fija. Estos son precios de hoy y
 * van ahí, uno tras otro.
 *
 * Primero los de más descuento; a igual descuento, el revisado más
 * recientemente. Uno por modelo: dos colores del mismo producto seguidos
 * parecen un error. Puro: la hora llega por parámetro.
 */

import { discountOf } from '@/lib/deal-rank';
import { priceOnlyKnown, priceState } from '@/lib/price-freshness';

/** Cuántos rotan como máximo: más que esto nadie los alcanza a ver. */
export const TODAY_SHOWCASE_MAX = 8;

export interface TodayShowcaseProduct {
  id: string;
  name: string;
  image_url: string;
  price: number;
  original_price: number | null;
  price_checked_at: string | null;
  offer_info?: unknown;
  ml_family_id?: string | null;
  is_active?: boolean;
}

/** Lo que identifica el modelo: la familia de Mercado Libre o, sin ella, el nombre. */
function modelKey(p: TodayShowcaseProduct): string {
  return p.ml_family_id || p.name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function selectTodayShowcase<T extends TodayShowcaseProduct>(
  products: readonly T[],
  now: number,
  max: number = TODAY_SHOWCASE_MAX
): T[] {
  const checkedAt = (p: T) => Date.parse(p.price_checked_at ?? '') || 0;
  const candidates = products
    .filter(
      (p) =>
        p.is_active !== false &&
        p.price > 0 &&
        Boolean(p.image_url) &&
        priceOnlyKnown(p) &&
        priceState(p.price_checked_at, now) === 'hoy'
    )
    .sort(
      (a, b) =>
        discountOf(b) - discountOf(a) || checkedAt(b) - checkedAt(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    );
  const seen = new Set<string>();
  const picked: T[] = [];
  for (const p of candidates) {
    const key = modelKey(p);
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(p);
    if (picked.length >= max) break;
  }
  return picked;
}
