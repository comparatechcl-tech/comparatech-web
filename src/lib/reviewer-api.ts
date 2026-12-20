import { safeEqual } from '@/lib/safe-equal';
import { mlProductUrl } from '@/lib/ml-urls';
import { chileDateKey } from '@/lib/clicks';
import { priceState, type PriceState } from '@/lib/price-freshness';
import { parsePesos, type ValidationCandidate } from '@/lib/manual-price';
import { parseMlInput } from '@/lib/ml-links';

/**
 * La puerta para un sistema externo de revisores de precios (02-12-2026).
 *
 * El dueño va a sumar a tres personas de otra empresa para revisar precios a
 * mano. Si su empleador prefiere su propio sistema (o un Excel) en vez de
 * nuestra página Precios, el sitio le entrega cada día la lista de productos
 * a revisar (GET /api/revisores/productos, en JSON o CSV) y recibe de vuelta
 * los precios que vieron (POST /api/revisores/precios), que se guardan por el
 * mismo camino que un precio anotado a mano en el admin: con el nombre del
 * revisor en Actividad, 24 horas como precio de hoy, sin inventar vendedor.
 *
 * La clave es propia de los revisores (REVISORES_TOKEN): no es la del admin
 * ni la de los crons, así se puede cambiar o cortar sin tocar lo demás. Sin
 * la variable, las dos rutas responden 401 (fallan cerradas).
 *
 * Lo puro (filas, CSV, lectura del cuerpo) vive acá para probarse sin
 * servidor; las rutas solo autentican, leen la base y responden.
 */

/** Largo mínimo de la clave: una corta se adivina probando, y la entrada escribe precios. */
export const MIN_REVIEWER_TOKEN_LENGTH = 24;

/** ¿La llamada trae la clave de los revisores? Falla cerrado si la variable falta o es corta. */
export function isReviewerApiAuthorized(req: Request, env: NodeJS.ProcessEnv = process.env): boolean {
  const token = env.REVISORES_TOKEN;
  if (!token || token.length < MIN_REVIEWER_TOKEN_LENGTH) return false;
  return safeEqual(req.headers.get('authorization') ?? '', `Bearer ${token}`);
}

/** Cuántos productos entrega la salida por defecto, y como máximo. */
export const EXPORT_DEFAULT = 50;
export const EXPORT_MAX = 500;
/** Cuántos precios acepta la entrada por llamada. */
export const IMPORT_MAX = 200;

export interface ExportRow {
  /** Posición en la lista: 1 es el que más conviene revisar. */
  prioridad: number;
  /** Id del producto en el sitio (el que se manda de vuelta). */
  id: string;
  /** Id de la ficha en Mercado Libre (MLC…). */
  ml_id: string;
  nombre: string;
  marca: string | null;
  /** La ficha limpia de Mercado Libre, sin link de afiliado: abrirla no cuenta como clic. */
  link: string;
  /** Precio guardado hoy en el sitio, en pesos. */
  precio: number;
  /** Precio tachado guardado, o null. */
  tachado: number | null;
  /** Cuándo se revisó por última vez (ISO), o null si nunca. */
  revisado_el: string | null;
  /** 'hoy' (revisado en las últimas 24 h), 'referencia' o 'sin_precio' (lib/price-freshness). */
  estado: PriceState;
  /** A la venta en el sitio; false si está en pausa (la ficha puede no mostrar precio). */
  a_la_venta: boolean;
  /** Clics hacia Mercado Libre en los últimos 30 días. */
  clics_30d: number;
  /** A quién le toca hoy, si hay revisores configurados (lib/admin-roles). */
  revisor: string | null;
  /** true: producto nuevo que todavía no está en el sitio (lib/auto-candidates); con su precio se publica solo. */
  nuevo?: boolean;
}

/** Las filas de la salida, en el orden de la lista. `assign` dice a quién le toca cada producto hoy. */
export function exportRows(
  ranked: readonly ValidationCandidate[],
  nowMs: number,
  limit: number,
  assign: (productId: string) => string | null
): ExportRow[] {
  return ranked.slice(0, limit).map(({ row, clicks }, i) => ({
    prioridad: i + 1,
    id: row.id,
    ml_id: String(row.ml_product_id),
    nombre: row.name,
    marca: row.brand?.trim() || null,
    link: mlProductUrl(String(row.ml_product_id)),
    precio: row.price,
    tachado: typeof row.original_price === 'number' && row.original_price > row.price ? row.original_price : null,
    revisado_el: row.price_checked_at ?? null,
    estado: priceState(row.price_checked_at, nowMs),
    a_la_venta: row.is_active,
    clics_30d: clicks,
    revisor: assign(row.id),
  }));
}

const CSV_COLUMNS: (keyof ExportRow)[] = [
  'prioridad',
  'id',
  'ml_id',
  'nombre',
  'marca',
  'link',
  'precio',
  'tachado',
  'revisado_el',
  'estado',
  'a_la_venta',
  'clics_30d',
  'revisor',
  'nuevo',
];

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'boolean' ? (value ? 'si' : 'no') : String(value);
  return /[",\r\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csvOf<T extends object>(columns: readonly (keyof T)[], rows: readonly T[]): string {
  const lines = [columns.join(',')];
  for (const row of rows) lines.push(columns.map((c) => csvCell(row[c])).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}

/** CSV con coma, comillas donde hace falta, saltos CRLF y BOM: Excel lo abre con tildes bien. */
export function toCsv(rows: readonly ExportRow[]): string {
  return csvOf(CSV_COLUMNS, rows);
}

/** Una fila del catálogo completo (GET /api/revisores/catalogo). */
export interface CatalogRow {
  id: string;
  ml_id: string;
  nombre: string;
  marca: string | null;
  /** Categoría del sitio (celulares, notebooks…). */
  categoria: string;
  /** La ficha limpia de Mercado Libre, sin afiliado; vacío si no tiene. */
  link: string;
  /** La ficha en comparatech.cl. */
  ficha: string;
  precio: number;
  tachado: number | null;
  revisado_el: string | null;
  estado: PriceState;
  a_la_venta: boolean;
  /** Cuándo entró al catálogo (ISO). */
  agregado_el: string;
}

const CATALOG_COLUMNS: (keyof CatalogRow)[] = ['id', 'ml_id', 'nombre', 'marca', 'categoria', 'link', 'ficha', 'precio', 'tachado', 'revisado_el', 'estado', 'a_la_venta', 'agregado_el'];

export function toCatalogCsv(rows: readonly CatalogRow[]): string {
  return csvOf(CATALOG_COLUMNS, rows);
}

/** Un precio que manda el sistema externo. `id` o `ml_id`, al menos uno. */
export interface ImportItem {
  id: string | null;
  ml_id: string | null;
  /** El precio visto, en pesos; null si viene `ya_no_se_vende`. */
  precio: unknown;
  /** El precio tachado de la ficha, o null si no muestra ninguno. */
  tachado: unknown;
  /** La ficha no muestra precio: el producto queda en pausa. */
  ya_no_se_vende: boolean;
  /** Guardar aunque el cambio sea muy grande (sin esto, un salto grande vuelve como 'confirmar'). */
  confirmar: boolean;
}

export type ImportBody = { ok: true; revisor: string; items: ImportItem[] } | { ok: false; error: string };

const ML_ID_RE = /^MLC\d{1,15}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Lee el cuerpo de la entrada: `{ revisor, precios: [{ id | ml_id, precio,
 * tachado?, ya_no_se_vende?, confirmar? }] }`. `reviewers` son los nombres de
 * ADMIN_REVISORES: el revisor tiene que ser uno de ellos, para que su trabajo
 * quede a su nombre y se cuente en el Resumen.
 */
export function parseImportBody(body: unknown, reviewers: readonly string[]): ImportBody {
  if (!body || typeof body !== 'object') return { ok: false, error: 'El cuerpo tiene que ser un objeto JSON.' };
  const b = body as { revisor?: unknown; precios?: unknown };
  const revisor = typeof b.revisor === 'string' ? b.revisor.trim() : '';
  if (!revisor) return { ok: false, error: 'Falta "revisor": el nombre de quien revisó.' };
  if (!reviewers.includes(revisor)) {
    return { ok: false, error: `"${revisor}" no está en la lista de revisores (ADMIN_REVISORES).` };
  }
  if (!Array.isArray(b.precios) || b.precios.length === 0) return { ok: false, error: 'Falta "precios": una lista con al menos un producto.' };
  if (b.precios.length > IMPORT_MAX) return { ok: false, error: `Como máximo ${IMPORT_MAX} precios por llamada.` };

  const items: ImportItem[] = [];
  for (const [i, raw] of b.precios.entries()) {
    if (!raw || typeof raw !== 'object') return { ok: false, error: `El precio ${i + 1} no es un objeto.` };
    const r = raw as Record<string, unknown>;
    const id = typeof r.id === 'string' && UUID_RE.test(r.id) ? r.id : null;
    const mlId = typeof r.ml_id === 'string' && ML_ID_RE.test(r.ml_id.trim().toUpperCase()) ? r.ml_id.trim().toUpperCase() : null;
    if (!id && !mlId) return { ok: false, error: `El precio ${i + 1} necesita "id" (del sitio) o "ml_id" (MLC…).` };
    const unavailable = r.ya_no_se_vende === true;
    if (!unavailable && r.precio === undefined) return { ok: false, error: `El precio ${i + 1} no trae "precio" ni "ya_no_se_vende".` };
    items.push({
      id,
      ml_id: mlId,
      precio: r.precio ?? null,
      tachado: r.tachado ?? null,
      ya_no_se_vende: unavailable,
      confirmar: r.confirmar === true,
    });
  }
  return { ok: true, revisor, items };
}

/** Un producto nuevo que propone el sistema externo (POST /api/revisores/propuestas). */
export interface ProposalItem {
  /** El código de la ficha (MLC…), sacado de `ml_id` o del `link`. */
  ml_id: string;
  /** Lo que mandaron, para contestar con lo mismo. */
  raw: string;
  /** El precio que la persona vio en la ficha, en pesos. */
  precio: number;
  /** El precio tachado de la ficha, si muestra uno más alto. */
  tachado: number | null;
}

export type ProposalBody =
  | { ok: true; revisor: string; soloRevisar: boolean; items: ProposalItem[]; rechazados: { raw: string; mensaje: string }[] }
  | { ok: false; error: string };

/** Propuestas por llamada: cada una son dos consultas a Mercado Libre. */
export const PROPOSAL_MAX = 20;

/**
 * Lee el cuerpo de las propuestas: `{ revisor, solo_revisar?, productos:
 * [{ ml_id | link, precio, tachado? }] }`. Un producto que no se entiende
 * (link corto, publicación de un vendedor, precio raro) no bota la llamada:
 * va en `rechazados` con su motivo y los demás siguen.
 */
export function parseProposalBody(body: unknown, reviewers: readonly string[]): ProposalBody {
  if (!body || typeof body !== 'object') return { ok: false, error: 'El cuerpo tiene que ser un objeto JSON.' };
  const b = body as { revisor?: unknown; productos?: unknown; solo_revisar?: unknown };
  const revisor = typeof b.revisor === 'string' ? b.revisor.trim() : '';
  if (!revisor) return { ok: false, error: 'Falta "revisor": el nombre de quien propone.' };
  if (!reviewers.includes(revisor)) {
    return { ok: false, error: `"${revisor}" no está en la lista de revisores (ADMIN_REVISORES).` };
  }
  if (!Array.isArray(b.productos) || b.productos.length === 0) {
    return { ok: false, error: 'Falta "productos": una lista con al menos un producto.' };
  }
  if (b.productos.length > PROPOSAL_MAX) return { ok: false, error: `Como máximo ${PROPOSAL_MAX} productos por llamada.` };

  const items: ProposalItem[] = [];
  const rechazados: { raw: string; mensaje: string }[] = [];
  for (const [i, raw] of b.productos.entries()) {
    if (!raw || typeof raw !== 'object') return { ok: false, error: `El producto ${i + 1} no es un objeto.` };
    const r = raw as Record<string, unknown>;
    const text = typeof r.ml_id === 'string' && r.ml_id.trim() ? r.ml_id.trim() : typeof r.link === 'string' ? r.link.trim() : '';
    if (!text) return { ok: false, error: `El producto ${i + 1} necesita "ml_id" (MLC…) o "link" (la ficha de Mercado Libre).` };
    const input = parseMlInput(text)[0];
    if (!input || input.kind === 'otro') {
      rechazados.push({ raw: text, mensaje: 'No es un código ni un link de una ficha de Mercado Libre Chile.' });
      continue;
    }
    if (input.kind === 'corto') {
      rechazados.push({ raw: text, mensaje: 'Es un link corto (meli.la): manda el link largo de la ficha, el que empieza con mercadolibre.cl/p/.' });
      continue;
    }
    if (input.kind === 'publicacion') {
      rechazados.push({ raw: text, mensaje: 'Es la publicación de un vendedor, no la ficha: en la página, el link de la ficha es el que lleva /p/MLC….' });
      continue;
    }
    const precio = parsePesos(r.precio);
    if (typeof precio !== 'number') {
      rechazados.push({ raw: text, mensaje: 'El precio no se entiende: va en pesos, sin puntos ni signo (por ejemplo 129990).' });
      continue;
    }
    const tachado = parsePesos(r.tachado);
    if (tachado === undefined) {
      rechazados.push({ raw: text, mensaje: 'El precio tachado no se entiende: va en pesos, sin puntos ni signo.' });
      continue;
    }
    items.push({ ml_id: input.id, raw: text, precio, tachado: tachado && tachado > precio ? tachado : null });
  }
  return { ok: true, revisor, soloRevisar: b.solo_revisar === true, items, rechazados };
}

/**
 * ¿Ya se revisó hoy? Por día de Chile, no por 24 horas: con las 24 horas, una
 * pasada que partía más temprano que la de ayer recibía solo los productos
 * que nadie había podido leer (20-12-2026: 86 de 989). Puro.
 */
export function reviewedToday(checkedAt: string | null, now: Date): boolean {
  const checked = checkedAt ? new Date(checkedAt) : null;
  return checked !== null && Number.isFinite(checked.getTime()) && chileDateKey(checked) === chileDateKey(now);
}
