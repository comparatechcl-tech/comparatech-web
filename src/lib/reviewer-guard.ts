/**
 * Lo que la entrada de precios de los revisores externos (POST
 * /api/revisores/precios) no deja pasar sin una persona.
 *
 * El 05-12-2026 un sistema externo mandó 1.179 precios de una vez, todos con
 * `confirmar: true`: 97 productos quedaron en pausa por "ya no se vende" sin
 * que nadie lo viera (muchos se seguían vendiendo), 55 quedaron con un
 * tachado de más de 2,5 veces el precio (descuentos de 60% a 91% que no
 * existían) y 61 con saltos de 30% o más. Desde el 07-12-2026 (pedido del
 * dueño), lo que llega por la API:
 *
 * - "ya no se vende" no pausa: queda retenido hasta que el dueño lo confirma
 *   en /admin/precios/retenidos (si el producto ya estaba en pausa, sigue
 *   igual que antes);
 * - un tachado de más de 3 veces el precio, o que no supera al precio, se
 *   descarta y el precio se guarda sin él; también uno de más de 2,5 veces
 *   (descuento de 60% o más) que no es el mismo que ya estaba guardado (la
 *   Xbox Series S a $564.691 llegó con un tachado nuevo de $1.499.990);
 * - un cambio de 40% o más respecto del precio guardado queda retenido,
 *   aunque venga con `confirmar: true`.
 *
 * El botón de /admin/precios no pasa por acá: una persona mirando la ficha
 * ya tiene su propia confirmación (lib/manual-price: checkManualPrice). Puro.
 */

/** Bajo esto (60% del precio guardado) o sobre RISE (140%), el precio queda retenido. */
export const HOLD_DROP = 0.6;
export const HOLD_RISE = 1.4;
/** Un tachado de más de 3 veces el precio es casi siempre otro número de la ficha. */
export const MAX_LIST_RATIO = 3;
/** Sobre 2,5 veces (60% de descuento o más), solo si es el mismo tachado que ya estaba guardado. */
export const NEW_LIST_RATIO = 2.5;

export type ReviewerPriceDecision =
  | {
      kind: 'save';
      price: number;
      listPrice: number | null;
      /** El tachado que llegó no se guarda (más de 3 veces el precio, o no lo supera). */
      listDropped: boolean;
    }
  | { kind: 'hold'; price: number; listPrice: number | null; listDropped: boolean; reason: string };

/** El tachado que se guarda: null si no hay, o si no tiene sentido junto al precio. */
export function cleanListPrice(
  price: number,
  listPrice: number | null,
  storedList: number | null = null
): { listPrice: number | null; dropped: boolean } {
  if (listPrice === null) return { listPrice: null, dropped: false };
  if (listPrice <= price || listPrice > price * MAX_LIST_RATIO) return { listPrice: null, dropped: true };
  if (listPrice > price * NEW_LIST_RATIO && listPrice !== storedList) return { listPrice: null, dropped: true };
  return { listPrice, dropped: false };
}

const pesos = (n: number) => '$' + Math.round(n).toLocaleString('es-CL');

/**
 * Qué hacer con un precio que llega de un revisor externo. `price` y
 * `listPrice` ya vienen leídos como pesos enteros (lib/manual-price:
 * parsePesos); `storedPrice` y `storedList` son los guardados del producto.
 */
export function decideReviewerPrice(
  storedPrice: number,
  price: number,
  listPrice: number | null,
  storedList: number | null = null
): ReviewerPriceDecision {
  const list = cleanListPrice(price, listPrice, storedList);
  if (storedPrice > 0 && (price < storedPrice * HOLD_DROP || price > storedPrice * HOLD_RISE)) {
    const change = Math.round((price / storedPrice - 1) * 100);
    return {
      kind: 'hold',
      price,
      listPrice: list.listPrice,
      listDropped: list.dropped,
      reason: `El precio guardado era ${pesos(storedPrice)} y llegó ${pesos(price)} (${change > 0 ? '+' : ''}${change}%): queda para que lo confirme el dueño.`,
    };
  }
  return { kind: 'save', price, listPrice: list.listPrice, listDropped: list.dropped };
}
