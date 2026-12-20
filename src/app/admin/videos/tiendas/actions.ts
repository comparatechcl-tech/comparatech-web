'use server';

import { getSupabaseAdmin } from '@/lib/supabase/server';
import { requireAdmin } from '@/lib/admin-auth';
import { logAdminEvent } from '@/lib/admin-audit';
import { isProductionRuntime } from '@/lib/runtime-env';
import { CATALOG_VIDEO_MARK_ACTION, isCatalogMerchantId, isCatalogStore } from '@/lib/social/store-catalog';
import { writeCatalogMark, type MarkResult, type MarkState } from '@/lib/social/store-catalog-marks';
import { STORE_VIDEO_RULES, isVideoNetwork, pendingStoreVideos } from '@/lib/social/store-videos';
import { requestVideoBuild, type BuildRequest } from '@/lib/video-build';
import { dispatchVideoBuild, videoDispatchToken } from '@/lib/video-dispatch';

/** Anota (o deshace) en qué red se subió el video de un producto del catálogo de una tienda. No publica nada. */
export async function setStoreVideoMark(
  store: string,
  merchantId: string,
  network: string,
  state: MarkState,
  price?: number
): Promise<MarkResult> {
  const actor = await requireAdmin();
  if (!isCatalogStore(store)) return { ok: false, error: 'Tienda no válida' };
  if (!isCatalogMerchantId(merchantId)) return { ok: false, error: 'Producto no válido' };
  if (!isVideoNetwork(network)) return { ok: false, error: 'Red no válida' };
  if (state !== 'subida' && state !== 'deshecha') return { ok: false, error: 'Marca no válida' };
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: 'La base no está configurada en este servidor.' };
  return writeCatalogMark(admin, {
    actor,
    action: CATALOG_VIDEO_MARK_ACTION,
    days: STORE_VIDEO_RULES.repeatAfterDays,
    store,
    merchantId,
    network,
    state,
    price,
  });
}

/** "Armar los que faltan": le pide a GitHub que corra ya la pasada de los videos. */
export async function buildStoreVideos(): Promise<BuildRequest> {
  const actor = await requireAdmin();
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, pedido: false, porArmar: 0, detalle: 'La base no está configurada en este servidor.' };
  const result = await requestVideoBuild(
    admin,
    new Date(),
    { write: isProductionRuntime() },
    { pending: pendingStoreVideos, hasToken: () => videoDispatchToken() !== null, dispatch: () => dispatchVideoBuild() }
  );
  if (result.pedido) await logAdminEvent(admin, { actor, action: 'videos_armar', after: { count: result.porArmar, tiendas: true } });
  return result;
}
