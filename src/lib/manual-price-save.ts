import 'server-only';
import { revalidatePath, revalidateTag } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isMissingSchemaError } from '@/lib/supabase/errors';
import { logAdminEvent } from '@/lib/admin-audit';
import { notifyIndexNow } from '@/lib/indexnow';
import { PRICED_COLUMNS, applyPricing, type PricedProduct, type PricingOutcome } from '@/lib/pricing';
import { SITE_URL } from '@/lib/site';
import {
  canUndoManual,
  canValidateByHand,
  checkManualPrice,
  manualPriceBefore,
  manualPriceOutcome,
  manualUnavailableOutcome,
  manualUndoPatch,
  parseManualBefore,
} from '@/lib/manual-price';

/**
 * El núcleo de "Precios de hoy": guardar el precio que una persona acaba de
 * ver en la ficha de Mercado Libre, anotar que el producto ya no se vende, o
 * deshacer lo último. Hasta el 02-12-2026 vivía en la acción de
 * /admin/precios; se sacó acá porque también lo usa la entrada de precios
 * para los revisores externos (app/api/revisores/precios). Quien llama ya
 * verificó quién es (`actor`): acá no se mira la sesión.
 *
 * Escribe igual que la revisión automática (applyPricing): el precio queda
 * como el de hoy, el cambio entra al historial, el sitio se vuelve a armar y
 * cada guardado queda en admin_audit_log con el nombre de quien lo hizo.
 */

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Fail = { ok: false; error: string };

export type SavePriceResult =
  | {
      ok: true;
      price: number;
      listPrice: number | null;
      checkedAt: string;
      /** El precio o el tachado eran otros: quedó anotado en el historial. */
      changed: boolean;
      /** Estaba en pausa y volvió al sitio. */
      reactivated: boolean;
    }
  /** Lo escrito llama la atención: se guarda solo si se confirma. */
  | { ok: false; confirm: string }
  | Fail;

/** retired: ya estaba en pausa y salió del sitio (lib/paused-cleanup, desde el 15-12-2026). */
export type UnavailableResult = { ok: true; wasOnSale: boolean; retired: boolean } | Fail;

export type UndoResult =
  | {
      ok: true;
      /** Lo que el producto tenía antes, y vuelve a tener. */
      price: number;
      listPrice: number | null;
      checkedAt: string | null;
      active: boolean;
    }
  | Fail;

type Row = PricedProduct & {
  slug: string;
  name: string;
  category: string;
  is_hidden: boolean;
  price_checked_at: string | null;
  offer_info?: unknown;
  deleted_at?: string | null;
};

/** Con deleted_at (migración 0017) si existe; sin ella, sin él. */
const BASE_COLUMNS = `${PRICED_COLUMNS}, slug, name, category, is_hidden, price_checked_at, offer_info`;
const FULL_COLUMNS = `${BASE_COLUMNS}, deleted_at`;

/** Lo que deja eliminado un producto (como Productos > Limpiar). Sin la migración 0017, solo oculto. */
async function retireProduct(admin: SupabaseClient, productId: string): Promise<boolean> {
  let { error } = await admin.from('products').update({ is_hidden: true, deleted_at: new Date().toISOString() }).eq('id', productId);
  if (error && isMissingSchemaError(error)) ({ error } = await admin.from('products').update({ is_hidden: true }).eq('id', productId));
  if (error) console.warn('[precios] no se pudo sacar del sitio:', error.message);
  return !error;
}

const RESTORE_PATCH = { is_hidden: false, deleted_at: null };

function wasRetired(after: unknown): boolean {
  return !!after && typeof after === 'object' && (after as { retirado?: unknown }).retirado === true;
}

async function readProduct(admin: SupabaseClient, productId: string): Promise<{ row: Row | null; error: string | null }> {
  for (const columns of [FULL_COLUMNS, BASE_COLUMNS]) {
    const { data, error } = await admin.from('products').select(columns).eq('id', productId).maybeSingle();
    if (error && columns === FULL_COLUMNS && isMissingSchemaError(error)) continue;
    if (error) return { row: null, error: error.message };
    return { row: (data as unknown as Row | null) ?? null, error: null };
  }
  return { row: null, error: null };
}

/** El id del sitio de un producto por su id de ficha de Mercado Libre (MLC…), o null si no está. */
export async function productIdByMl(admin: SupabaseClient, mlProductId: string): Promise<string | null> {
  const { data } = await admin.from('products').select('id').eq('ml_product_id', mlProductId).limit(1).maybeSingle();
  const id = (data as { id?: unknown } | null)?.id;
  return typeof id === 'string' ? id : null;
}

/** Por qué no se puede revisar este producto a mano, o null si se puede. */
function notEditable(row: Row | null): string | null {
  if (!row) return 'Ese producto ya no existe.';
  if (row.is_hidden || row.deleted_at) return 'Ese producto está oculto o eliminado: no se muestra en el sitio.';
  if (!row.ml_product_id) return 'Ese producto no tiene ficha de Mercado Libre.';
  if (!canValidateByHand(row)) {
    return 'Este producto está fuera del sitio por su link, no por su precio: se arregla en Problemas.';
  }
  return null;
}

/**
 * El precio y la disponibilidad se ven en casi todas las páginas públicas
 * (ficha, listados, modelo, comparaciones, portada): se vuelve a armar todo,
 * como en las demás acciones del admin que cambian un precio.
 */
function refreshSite() {
  revalidateTag('catalog');
  revalidatePath('/', 'layout');
}

async function write(admin: SupabaseClient, outcome: PricingOutcome): Promise<string | null> {
  try {
    const failed = await applyPricing(admin, [outcome], 1);
    return failed === 0 ? null : 'No se pudo guardar en la base. Intenta de nuevo.';
  } catch (err) {
    console.error('[precios] no se pudo guardar:', err instanceof Error ? err.message : err);
    return 'No se pudo guardar en la base. Intenta de nuevo.';
  }
}

/**
 * Guarda como precio de hoy lo que `actor` ve en la ficha de Mercado Libre.
 *
 * `rawList` es el precio tachado de la ficha (vacío si no hay). Si lo
 * escrito se aleja mucho de lo guardado, no se guarda hasta que llegue con
 * `confirmed`: casi siempre es un dígito de más o de menos.
 */
export async function saveManualPriceCore(
  admin: SupabaseClient,
  actor: string,
  productId: string,
  rawPrice: unknown,
  rawList: unknown,
  confirmed = false
): Promise<SavePriceResult> {
  if (typeof productId !== 'string' || !UUID_RE.test(productId)) return { ok: false, error: 'Producto no válido.' };

  const read = await readProduct(admin, productId);
  if (read.error) return { ok: false, error: read.error };
  const blocked = notEditable(read.row);
  if (blocked) return { ok: false, error: blocked };
  const product = read.row as Row;

  const check = checkManualPrice(product.price, rawPrice, rawList);
  if (!check.ok) return check;
  if (check.confirm && confirmed !== true) return { ok: false, confirm: check.confirm };

  const now = new Date().toISOString();
  const outcome = manualPriceOutcome(product, check.input, now);
  const failed = await write(admin, outcome);
  if (failed) return { ok: false, error: failed };

  refreshSite();
  await logAdminEvent(admin, {
    actor,
    action: 'precio_manual',
    target: product.id,
    // Todo lo que hace falta para dejarlo como estaba (undoManualPrice).
    before: manualPriceBefore(product),
    after: { nombre: product.name, precio: check.input.price, tachado: check.input.listPrice, a_la_venta: true },
  });
  // Bing (de donde lee ChatGPT) vuelve a leer la ficha con el precio de hoy. Nunca lanza.
  await notifyIndexNow([`${SITE_URL}/producto/${product.slug}`]);

  return {
    ok: true,
    price: check.input.price,
    listPrice: check.input.listPrice,
    checkedAt: now,
    changed: outcome.priceChanged,
    reactivated: outcome.reactivated,
  };
}

/** `actor` abrió la ficha y el producto ya no se vende: queda en pausa. */
export async function markUnavailableCore(admin: SupabaseClient, actor: string, productId: string): Promise<UnavailableResult> {
  if (typeof productId !== 'string' || !UUID_RE.test(productId)) return { ok: false, error: 'Producto no válido.' };

  const read = await readProduct(admin, productId);
  if (read.error) return { ok: false, error: read.error };
  const blocked = notEditable(read.row);
  if (blocked) return { ok: false, error: blocked };
  const product = read.row as Row;

  const outcome = manualUnavailableOutcome(product, new Date().toISOString());
  const failed = await write(admin, outcome);
  if (failed) return { ok: false, error: failed };

  // Ya estaba en pausa y una persona confirma que nadie lo vende: sale del
  // sitio (eliminado, se recupera en Productos > Eliminados). Antes volvía
  // cada semana a la lista del dueño (pedido del 15-12-2026).
  const retired = !product.is_active && (await retireProduct(admin, product.id));

  refreshSite();
  await logAdminEvent(admin, {
    actor,
    action: 'precio_manual',
    target: product.id,
    before: manualPriceBefore(product),
    after: { nombre: product.name, a_la_venta: false, motivo: 'ya no se vende en Mercado Libre', ...(retired ? { retirado: true } : {}) },
  });
  await notifyIndexNow([`${SITE_URL}/producto/${product.slug}`]);

  return { ok: true, wasOnSale: product.is_active, retired };
}

const NOTHING_TO_UNDO =
  'No hay nada que deshacer: lo último que cambió el precio de este producto no fue un guardado a mano de hoy.';

/**
 * Deshace el último precio guardado a mano (o el "Ya no se vende") de un
 * producto: lo deja como estaba y borra del historial la fila que ese
 * guardado anotó. En el teléfono un toque de más guarda un monto que nadie
 * revisó; sin esto, corregirlo dejaba en el historial una subida y una baja
 * que nunca existieron, y la ficha podía decir "Bajó $X".
 *
 * Solo deshace si lo último que dejó al producto como está fue ese guardado
 * (canUndoManual): lo anotado en Actividad dice cómo estaba antes.
 */
export async function undoManualPriceCore(admin: SupabaseClient, actor: string, productId: string): Promise<UndoResult> {
  if (typeof productId !== 'string' || !UUID_RE.test(productId)) return { ok: false, error: 'Producto no válido.' };

  const read = await readProduct(admin, productId);
  if (read.error) return { ok: false, error: read.error };
  const product = read.row;
  if (!product) return { ok: false, error: 'Ese producto ya no existe.' };

  const log = await admin
    .from('admin_audit_log')
    .select('at, before, after')
    .eq('action', 'precio_manual')
    .eq('target', productId)
    .order('at', { ascending: false })
    .limit(1);
  if (log.error) return { ok: false, error: 'No se pudo leer lo que había antes. Intenta de nuevo.' };
  const event = ((log.data ?? []) as { at: string; before: unknown; after?: unknown }[])[0] ?? null;
  const before = event ? parseManualBefore(event.before) : null;
  const now = new Date();
  if (!event || !before || !canUndoManual(product, event, now.getTime())) return { ok: false, error: NOTHING_TO_UNDO };

  const savedAt = product.price_checked_at as string;
  const { error: updateError } = await admin
    .from('products')
    .update({ ...manualUndoPatch(before, now.toISOString()), ...(wasRetired(event?.after) ? RESTORE_PATCH : {}) })
    .eq('id', productId);
  if (updateError) {
    console.error('[precios] no se pudo deshacer:', updateError.message);
    return { ok: false, error: 'No se pudo deshacer. Intenta de nuevo.' };
  }

  // La fila que ese guardado dejó en el historial: misma hora y sin vendedor.
  // Sin la tabla (migración 0016) no hay nada que borrar.
  const { error: historyError } = await admin
    .from('price_history')
    .delete()
    .eq('product_id', productId)
    .eq('observed_at', savedAt)
    .is('seller_id', null);
  if (historyError && !isMissingSchemaError(historyError)) {
    console.warn('[precios] deshecho, pero no se pudo borrar la fila del historial:', historyError.message);
  }

  refreshSite();
  await logAdminEvent(admin, {
    actor,
    action: 'precio_deshacer',
    target: product.id,
    before: { precio: product.price, tachado: product.original_price ?? null, revisado: savedAt, a_la_venta: product.is_active },
    after: {
      nombre: product.name,
      precio: before.precio,
      tachado: before.tachado,
      revisado: before.revisado,
      a_la_venta: before.a_la_venta,
    },
  });
  await notifyIndexNow([`${SITE_URL}/producto/${product.slug}`]);

  return { ok: true, price: before.precio, listPrice: before.tachado, checkedAt: before.revisado, active: before.a_la_venta };
}
