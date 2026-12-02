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
import { requirePriceReviewer } from '@/lib/admin-auth';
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
