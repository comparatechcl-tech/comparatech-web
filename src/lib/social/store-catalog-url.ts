import { createHmac } from 'node:crypto';
import { safeEqual } from '@/lib/safe-equal';
import { MIN_SIGNING_SECRET_LENGTH } from '@/lib/social/piece-url';
import { isCatalogMerchantId, isCatalogStore, type CatalogStore } from '@/lib/social/store-catalog';

/**
 * La dirección pública de la imagen de una historia de tienda
 * (/admin/historias/tiendas): /social/tienda/{tienda}/{código}/{archivo}.jpg.
 *
 * Va firmada como las piezas (lib/social/piece-url): el precio y la hora en
 * que se leyó el catálogo viajan en la dirección, y sin la firma nadie puede
 * pedir una imagen con otro precio servida desde el sitio. La clave se deriva
 * de CRON_SECRET con otra etiqueta: una firma de pieza no sirve acá ni al
 * revés.
 *
 * El código de Samsung lleva barra ("AJ050TXJ2KH/EA"): en la dirección va en
 * base64url, que no tiene barras ni guiones de más.
 */

export interface CatalogSnapshot {
  store: CatalogStore;
  merchantId: string;
  /** Precio que muestra la imagen. La ruta la dibuja solo si el catálogo sigue con ese precio. */
  price: number;
  /** Cuándo se leyó el catálogo, en segundos Unix. */
  checkedAt: number;
  /** Hasta cuándo sirve la dirección, en segundos Unix. */
  expiresAt: number;
}

/** Dos días: la página se abre y la historia se sube el mismo día; la imagen guardada no vence. */
export const CATALOG_STORY_TTL_SECONDS = 2 * 86_400;

/** Clave de la firma, o null si CRON_SECRET falta o es demasiado corto. */
export function catalogStoryKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const secret = env.CRON_SECRET;
  if (!secret || secret.length < MIN_SIGNING_SECRET_LENGTH) return null;
  return createHmac('sha256', secret).update('comparatech/social-tienda/v1').digest();
}

/** El código en la dirección. */
export function merchantToken(merchantId: string): string {
  return Buffer.from(merchantId, 'utf8').toString('base64url');
}

/** Lo contrario de merchantToken, o null si no es la única forma de escribir un código válido. */
export function merchantFromToken(token: string): string | null {
  if (!/^[A-Za-z0-9_-]{1,96}$/.test(token)) return null;
  const merchantId = Buffer.from(token, 'base64url').toString('utf8');
  return isCatalogMerchantId(merchantId) && merchantToken(merchantId) === token ? merchantId : null;
}

/** Entero sin ceros a la izquierda: cada valor tiene una sola forma de escribirse. */
const INT = '(0|[1-9]\\d{0,9})';
const FILE_RE = new RegExp(`^${INT}-${INT}-${INT}-([0-9a-f]{32})\\.jpg$`);

function isValidSnapshot(s: CatalogSnapshot): boolean {
  return (
    isCatalogStore(s.store) &&
    isCatalogMerchantId(s.merchantId) &&
    [s.price, s.checkedAt, s.expiresAt].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 9_999_999_999) &&
    s.price > 0 &&
    s.checkedAt > 0
  );
}

function sign(s: CatalogSnapshot, key: Buffer): string {
  const message = ['v1', s.store, s.merchantId, s.price, s.checkedAt, s.expiresAt].join('|');
  return createHmac('sha256', key).update(message).digest('hex').slice(0, 32);
}

/** Ruta de la imagen (sin dominio), o null si los datos no son válidos. */
export function catalogStoryPath(s: CatalogSnapshot, key: Buffer): string | null {
  if (!isValidSnapshot(s)) return null;
  return `/social/tienda/${s.store}/${merchantToken(s.merchantId)}/${s.price}-${s.checkedAt}-${s.expiresAt}-${sign(s, key)}.jpg`;
}

export type CatalogCheck =
  | { ok: true; snapshot: CatalogSnapshot }
  | { ok: false; reason: 'formato' | 'firma' | 'vencida' };

/** Lee y comprueba una dirección. Solo con ok:true se puede dibujar. */
export function checkCatalogStoryPath(
  store: string,
  token: string,
  file: string,
  key: Buffer,
  nowSeconds: number
): CatalogCheck {
  const match = FILE_RE.exec(file);
  const merchantId = merchantFromToken(token);
  if (!isCatalogStore(store) || !merchantId || !match) return { ok: false, reason: 'formato' };
  const snapshot: CatalogSnapshot = {
    store,
    merchantId,
    price: Number(match[1]),
    checkedAt: Number(match[2]),
    expiresAt: Number(match[3]),
  };
  if (!isValidSnapshot(snapshot)) return { ok: false, reason: 'formato' };
  // La firma antes que el vencimiento: a quien no la tiene no se le dice nada más.
  if (!safeEqual(sign(snapshot, key), match[4])) return { ok: false, reason: 'firma' };
  if (snapshot.expiresAt < nowSeconds) return { ok: false, reason: 'vencida' };
  return { ok: true, snapshot };
}

/**
 * Hasta cuándo sirve una dirección armada ahora: el fin del día (UTC) más
 * dos días. El mismo precio pedido dos veces en el día da la misma
 * dirección, y la segunda vez la imagen ya está guardada.
 */
export function catalogStoryExpiry(now: Date): number {
  return (Math.floor(now.getTime() / 86_400_000) + 1) * 86_400 + CATALOG_STORY_TTL_SECONDS;
}
