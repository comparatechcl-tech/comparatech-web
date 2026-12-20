'use server';

import { getSupabaseAdmin } from '@/lib/supabase/server';
import { requireAdmin } from '@/lib/admin-auth';
import { CATALOG_MARK_ACTION, CATALOG_RULES, isCatalogMerchantId, isCatalogStore, type CatalogStore } from '@/lib/social/store-catalog';
import { writeCatalogMark, type MarkResult, type MarkState } from '@/lib/social/store-catalog-marks';
import { isStoryNetwork, type StoryNetwork } from '@/lib/social/story-networks';

/**
 * "Subida en" de /admin/historias/tiendas: anota que la historia de un
 * producto del catálogo de Samsung o Xiaomi ya se subió a una red (Instagram,
 * que la pasa sola a Facebook, o TikTok), o lo deshace.
 *
 * Se anota en el registro de actividad del admin (admin_audit_log, acción
 * CATALOG_MARK_ACTION) y no en social_posts, que exige un producto del sitio:
 * así no hace falta una migración. Lo vigente de cada red es su última fila
 * ('subida' o 'deshecha', lib/social/store-catalog: foldCatalogMarks).
 *
 * No regenera páginas: una historia no cambia nada del sitio público.
 */

function validate(store: unknown, merchantId: unknown, network: unknown): string | null {
  if (!isCatalogStore(store)) return 'Tienda no válida';
  if (!isCatalogMerchantId(merchantId)) return 'Producto no válido';
  if (!isStoryNetwork(network)) return 'Red no válida';
  return null;
}

async function write(
  actor: string,
  store: CatalogStore,
  merchantId: string,
  network: StoryNetwork,
  state: MarkState,
  price?: number
): Promise<MarkResult> {
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: 'Supabase admin no configurado' };
  return writeCatalogMark(admin, {
    actor,
    action: CATALOG_MARK_ACTION,
    days: CATALOG_RULES.repeatAfterDays,
    store,
    merchantId,
    network,
    state,
    price,
  });
}

/** Anota que la historia se subió a una red. `price` es el precio que llevaba la imagen. */
export async function markStoreStory(store: string, merchantId: string, network: StoryNetwork, price?: number): Promise<MarkResult> {
  const actor = await requireAdmin();
  const invalid = validate(store, merchantId, network);
  if (invalid || !isCatalogStore(store)) return { ok: false, error: invalid ?? 'Tienda no válida' };
  return write(actor, store, merchantId, network, 'subida', price);
}

/** Deshace una marca hecha por error: el producto vuelve a ofrecerse. */
export async function undoStoreStory(store: string, merchantId: string, network: StoryNetwork): Promise<MarkResult> {
  const actor = await requireAdmin();
  const invalid = validate(store, merchantId, network);
  if (invalid || !isCatalogStore(store)) return { ok: false, error: invalid ?? 'Tienda no válida' };
  return write(actor, store, merchantId, network, 'deshecha');
}
