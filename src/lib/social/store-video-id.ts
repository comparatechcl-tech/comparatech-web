import { createHash } from 'node:crypto';

/**
 * El id de un video de tienda (lib/social/store-videos). Sus productos salen
 * del catálogo de Awin y no tienen un id del sitio, pero el nombre de cada
 * video lleva uno (lib/social/videos: videoObjectName). Se saca del código
 * del producto: el mismo producto tiene siempre el mismo id.
 *
 * Lleva la forma de un UUID de versión 8 (la de uso propio). Los del sitio
 * son de versión 4: con eso los dos tipos de video comparten almacén sin
 * mezclarse nunca, y los reels automáticos no ven los de tiendas.
 */
export function storeVideoId(target: string): string {
  const h = createHash('sha256').update(`video-tienda|${target}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function isStoreVideoId(id: string): boolean {
  return id.length === 36 && id[14] === '8';
}
