/**
 * La ocasión que trae un aviso del canal de afiliados de Mercado Libre.
 *
 * El canal no manda solo productos con precio: muchos avisos vienen con una
 * pista editorial ("Si buscas armar historias enfocadas en regalos de
 * Navidad o compras de vacaciones…"). Desde el 03-12-2026 (pedido del dueño)
 * esa pista se guarda junto al precio del canal (lib/channel-price:
 * `offer_info.occasion`) y la historia y el reel del producto la usan en su
 * texto: "Regalo de Navidad: Lattafa Yara a $28.900".
 *
 * Solo mientras el precio es el de hoy (lib/price-freshness): un aviso de
 * ayer ya no dice nada de hoy, y la ocasión se va con él. El siguiente precio
 * (del canal sin ocasión, revisado a mano o de Mercado Libre) la borra, porque
 * cada uno reemplaza `offer_info` entero.
 *
 * Las frases son las ya permitidas por la voz de marca: describen para qué
 * sirve el producto, no afirman nada del precio ("imperdible", "solo hoy" y
 * compañía siguen prohibidas). Puro y sin Node; sin lookbehind ni grupos
 * con nombre (Safari < 16.4).
 */

import { priceState } from '@/lib/price-freshness';

export type NoticeOccasion = 'navidad' | 'vacaciones' | 'vuelta_a_clases' | 'dia_de_la_madre' | 'dia_del_padre';

export const NOTICE_OCCASIONS: readonly NoticeOccasion[] = ['navidad', 'vacaciones', 'vuelta_a_clases', 'dia_de_la_madre', 'dia_del_padre'];

/** Cómo se reconoce cada ocasión en el texto del aviso. */
const OCCASION_RE: Record<NoticeOccasion, RegExp> = {
  navidad: /navid(?:ad|e[ñn])/i,
  vacaciones: /\bvacaciones\b/i,
  vuelta_a_clases: /\b(?:vuelta|regreso|volver)\s+a\s+clases\b/i,
  dia_de_la_madre: /\bd[ií]a\s+de\s+la\s+madre\b/i,
  dia_del_padre: /\bd[ií]a\s+del\s+padre\b/i,
};

/** Lo que dice el texto por cada ocasión, antes del nombre del producto. */
export const OCCASION_LABEL: Record<NoticeOccasion, string> = {
  navidad: 'Regalo de Navidad',
  vacaciones: 'Para las vacaciones',
  vuelta_a_clases: 'Para la vuelta a clases',
  dia_de_la_madre: 'Regalo para el Día de la Madre',
  dia_del_padre: 'Regalo para el Día del Padre',
};

/** El emoji con que parte el texto de un reel o un post con ocasión. */
export const OCCASION_EMOJI: Record<NoticeOccasion, string> = {
  navidad: '🎁',
  vacaciones: '🧳',
  vuelta_a_clases: '🎒',
  dia_de_la_madre: '🎁',
  dia_del_padre: '🎁',
};

/**
 * La ocasión que menciona un aviso, o null. Si menciona más de una ("regalos
 * de Navidad o compras de vacaciones"), vale la que nombra primero.
 */
export function noticeOccasion(text: string): NoticeOccasion | null {
  let found: NoticeOccasion | null = null;
  let at = Infinity;
  for (const occasion of NOTICE_OCCASIONS) {
    const index = text.search(OCCASION_RE[occasion]);
    if (index !== -1 && index < at) {
      at = index;
      found = occasion;
    }
  }
  return found;
}

export function isNoticeOccasion(value: unknown): value is NoticeOccasion {
  return typeof value === 'string' && (NOTICE_OCCASIONS as readonly string[]).includes(value);
}

/** Lo que hace falta del producto para saber si su texto lleva ocasión. */
export interface OccasionProduct {
  price_checked_at: string | null;
  offer_info?: { occasion?: unknown; [key: string]: unknown } | null;
}

/**
 * La ocasión con que se escribe el producto ahora: la que guardó el canal
 * con su precio, mientras ese precio sea el de hoy. Si no, null.
 */
export function occasionOf(product: OccasionProduct, now: Date | number = Date.now()): NoticeOccasion | null {
  const occasion = product.offer_info?.occasion;
  if (!isNoticeOccasion(occasion)) return null;
  const at = typeof now === 'number' ? now : now.getTime();
  return priceState(product.price_checked_at, at) === 'hoy' ? occasion : null;
}

/** "Regalo de Navidad: Lattafa Yara a $28.900" → la parte antes de los dos puntos, o null. */
export function occasionLabelOf(product: OccasionProduct, now: Date | number = Date.now()): string | null {
  const occasion = occasionOf(product, now);
  return occasion ? OCCASION_LABEL[occasion] : null;
}
