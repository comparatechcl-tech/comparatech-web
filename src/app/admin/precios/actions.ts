'use server';

/**
 * Acciones de "Precios de hoy" (/admin/precios): guardar el precio que la
 * persona acaba de ver en la ficha de Mercado Libre, anotar que el producto
 * ya no se vende, o deshacer lo último.
 *
 * Desde el 02-12-2026 el trabajo vive en lib/manual-price-save (también lo
 * usa la entrada de precios de los revisores externos); acá queda la puerta
 * desde el navegador, que exige la sesión (admin o revisor) y deja el nombre
 * de quien lo hizo.
 */

import { getSupabaseAdmin } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';
import { requireAdmin, requirePriceReviewer } from '@/lib/admin-auth';
import { readPendingHolds, recordHoldResolved } from '@/lib/reviewer-holds-db';
import { holdKey, type HoldKind } from '@/lib/reviewer-holds';
import {
  markUnavailableCore,
  saveManualPriceCore,
  undoManualPriceCore,
  type SavePriceResult,
  type UnavailableResult,
  type UndoResult,
} from '@/lib/manual-price-save';

export type { SavePriceResult, UnavailableResult, UndoResult };

const NO_ADMIN = 'Supabase admin no configurado';

export async function saveManualPrice(
  productId: string,
  rawPrice: string,
  rawList: string,
  confirmed = false
): Promise<SavePriceResult> {
  const actor = await requirePriceReviewer();
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: NO_ADMIN };
  return saveManualPriceCore(admin, actor, productId, rawPrice, rawList, confirmed);
}

export async function markUnavailable(productId: string): Promise<UnavailableResult> {
  const actor = await requirePriceReviewer();
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: NO_ADMIN };
  return markUnavailableCore(admin, actor, productId);
}

export async function undoManualPrice(productId: string): Promise<UndoResult> {
  const actor = await requirePriceReviewer();
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: NO_ADMIN };
  return undoManualPriceCore(admin, actor, productId);
}

/**
 * Lo retenido de los revisores externos (/admin/precios/retenidos, lib/reviewer-holds):
 * solo el dueño (admin) lo confirma o lo descarta.
 */
export type HoldActionResult = { ok: true } | { ok: false; error: string };

/** Lo que el dueño tenía en pantalla: si el revisor volvió a mandar lo mismo, vale el envío nuevo. */
export interface HoldRef {
  id: number;
  productId: string;
  kind: HoldKind;
  price: number | null;
  listPrice: number | null;
}

async function findHold(ref: HoldRef) {
  const admin = getSupabaseAdmin();
  if (!admin) return { admin: null, hold: null, error: NO_ADMIN } as const;
  const { holds, error } = await readPendingHolds(admin, Date.now());
  if (error) return { admin, hold: null, error } as const;
  const hold = holds.find((h) => h.id === ref.id) ?? holds.find((h) => holdKey(h) === holdKey(ref)) ?? null;
  return { admin, hold, error: hold ? null : 'Eso ya no está pendiente: alguien guardó un precio más nuevo o ya se resolvió.' } as const;
}

export async function confirmHold(ref: HoldRef): Promise<HoldActionResult> {
  const actor = await requireAdmin();
  const { admin, hold, error } = await findHold(ref);
  if (!admin || !hold) return { ok: false, error: error ?? NO_ADMIN };
  if (hold.kind === 'ya_no_se_vende') {
    const r = await markUnavailableCore(admin, actor, hold.productId);
    if (!r.ok) return r;
  } else {
    const r = await saveManualPriceCore(admin, actor, hold.productId, hold.price, hold.listPrice, true);
    if (!r.ok) return { ok: false, error: 'confirm' in r ? r.confirm : r.error };
  }
  await recordHoldResolved(admin, actor, hold, 'confirmado', hold.product.name);
  revalidatePath('/admin/precios/retenidos');
  return { ok: true };
}

export async function discardHold(ref: HoldRef): Promise<HoldActionResult> {
  const actor = await requireAdmin();
  const { admin, hold, error } = await findHold(ref);
  if (!admin || !hold) return { ok: false, error: error ?? NO_ADMIN };
  await recordHoldResolved(admin, actor, hold, 'descartado', hold.product.name);
  revalidatePath('/admin/precios/retenidos');
  return { ok: true };
}
