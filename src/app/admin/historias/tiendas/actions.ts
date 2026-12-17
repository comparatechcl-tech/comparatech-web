'use server';

import { getSupabaseAdmin } from '@/lib/supabase/server';
import { isMissingSchemaError } from '@/lib/supabase/errors';
import { requireAdmin } from '@/lib/admin-auth';
import { CATALOG_MARK_ACTION, CATALOG_RULES, catalogTarget, isCatalogMerchantId, isCatalogStore } from '@/lib/social/store-catalog';
import { cachedCatalogFeed } from '@/lib/social/store-catalog-stories';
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

type Result = { ok: true } | { ok: false; error: string };

type State = 'subida' | 'deshecha';

function validate(store: unknown, merchantId: unknown, network: unknown): string | null {
  if (!isCatalogStore(store)) return 'Tienda no válida';
  if (!isCatalogMerchantId(merchantId)) return 'Producto no válido';
  if (!isStoryNetwork(network)) return 'Red no válida';
  return null;
}

/** La última marca de ese producto en esa red (en los últimos días), o null. undefined si no se pudo leer. */
async function lastState(
  admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  target: string,
  network: StoryNetwork
): Promise<State | null | undefined> {
  const since = new Date(Date.now() - CATALOG_RULES.repeatAfterDays * 86_400_000).toISOString();
  const { data, error } = await admin
    .from('admin_audit_log')
    .select('at, after')
    .eq('action', CATALOG_MARK_ACTION)
    .eq('target', target)
    .gte('at', since)
    .order('at', { ascending: false })
    .limit(50);
  if (error) return undefined;
  for (const row of (data ?? []) as { after: { red?: unknown; estado?: unknown } | null }[]) {
    if (row.after?.red !== network) continue;
    if (row.after.estado === 'subida' || row.after.estado === 'deshecha') return row.after.estado;
  }
  return null;
}

async function write(
  actor: string,
  store: 'samsung' | 'xiaomi',
  merchantId: string,
  network: StoryNetwork,
  state: State,
  price?: number
): Promise<Result> {
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: 'Supabase admin no configurado' };
  const target = catalogTarget(store, merchantId);

  // Un segundo toque (la respuesta del primero se perdió, o hay otra pestaña) no anota dos veces.
  // Si la lectura falla se anota igual: una fila de más no cambia lo vigente.
  const last = await lastState(admin, target, network);
  if (last === state || (state === 'deshecha' && last === null)) return { ok: true };

  const after: Record<string, unknown> = { red: network, estado: state };
  if (state === 'subida') {
    if (typeof price === 'number' && Number.isSafeInteger(price) && price > 0) after.precio = price;
    // El nombre, para mostrarla en "Ya subidas" aunque salga del catálogo. Solo si ya está leído: no se espera a Awin.
    const feed = cachedCatalogFeed(store);
    const item = feed?.ok ? feed.products.find((p) => p.merchantId === merchantId) : undefined;
    if (item) after.nombre = item.name.slice(0, 200);
  }

  const { error } = await admin.from('admin_audit_log').insert({ actor, action: CATALOG_MARK_ACTION, target, before: null, after });
  if (error) {
    return {
      ok: false,
      error: isMissingSchemaError(error) ? 'Falta la tabla de actividad del admin (migración 0013).' : error.message,
    };
  }
  return { ok: true };
}

/** Anota que la historia se subió a una red. `price` es el precio que llevaba la imagen. */
export async function markStoreStory(store: string, merchantId: string, network: StoryNetwork, price?: number): Promise<Result> {
  const actor = await requireAdmin();
  const invalid = validate(store, merchantId, network);
  if (invalid || !isCatalogStore(store)) return { ok: false, error: invalid ?? 'Tienda no válida' };
  return write(actor, store, merchantId, network, 'subida', price);
}

/** Deshace una marca hecha por error: el producto vuelve a ofrecerse. */
export async function undoStoreStory(store: string, merchantId: string, network: StoryNetwork): Promise<Result> {
  const actor = await requireAdmin();
  const invalid = validate(store, merchantId, network);
  if (invalid || !isCatalogStore(store)) return { ok: false, error: invalid ?? 'Tienda no válida' };
  return write(actor, store, merchantId, network, 'deshecha');
}
