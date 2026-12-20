import type { SupabaseClient } from '@supabase/supabase-js';
import { isMissingSchemaError } from '@/lib/supabase/errors';
import { catalogTarget, type CatalogStore } from '@/lib/social/store-catalog';
import { cachedCatalogFeed } from '@/lib/social/store-catalog-stories';

/**
 * Anotar "Subida en" de un producto del catálogo de una tienda: lo usan las
 * historias (/admin/historias/tiendas) y los videos (/admin/videos/tiendas),
 * cada una con su acción en el registro de actividad (admin_audit_log). Va
 * ahí y no en social_posts, que exige un producto del sitio: así no hace
 * falta una migración. Lo vigente de cada red es su última fila ('subida' o
 * 'deshecha', lib/social/store-catalog: foldCatalogMarks).
 */

export type MarkResult = { ok: true } | { ok: false; error: string };
export type MarkState = 'subida' | 'deshecha';

export interface CatalogMarkWrite {
  actor: string;
  /** CATALOG_MARK_ACTION o CATALOG_VIDEO_MARK_ACTION. */
  action: string;
  /** Cuántos días vale una marca: los mismos con que se lee la lista. */
  days: number;
  store: CatalogStore;
  merchantId: string;
  network: string;
  state: MarkState;
  /** El precio que llevaba la imagen o el video. */
  price?: number;
}

/** La última marca de ese producto en esa red (en los últimos días), o null. undefined si no se pudo leer. */
async function lastState(admin: SupabaseClient, target: string, w: CatalogMarkWrite): Promise<MarkState | null | undefined> {
  const since = new Date(Date.now() - w.days * 86_400_000).toISOString();
  const { data, error } = await admin
    .from('admin_audit_log')
    .select('at, after')
    .eq('action', w.action)
    .eq('target', target)
    .gte('at', since)
    .order('at', { ascending: false })
    .limit(50);
  if (error) return undefined;
  for (const row of (data ?? []) as { after: { red?: unknown; estado?: unknown } | null }[]) {
    if (row.after?.red !== w.network) continue;
    if (row.after.estado === 'subida' || row.after.estado === 'deshecha') return row.after.estado;
  }
  return null;
}

export async function writeCatalogMark(admin: SupabaseClient, w: CatalogMarkWrite): Promise<MarkResult> {
  const target = catalogTarget(w.store, w.merchantId);

  // Un segundo toque (la respuesta del primero se perdió, o hay otra pestaña) no anota dos veces.
  // Si la lectura falla se anota igual: una fila de más no cambia lo vigente.
  const last = await lastState(admin, target, w);
  if (last === w.state || (w.state === 'deshecha' && last === null)) return { ok: true };

  const after: Record<string, unknown> = { red: w.network, estado: w.state };
  if (w.state === 'subida') {
    if (typeof w.price === 'number' && Number.isSafeInteger(w.price) && w.price > 0) after.precio = w.price;
    // El nombre, para mostrarla en "Ya subidas" aunque salga del catálogo. Solo si ya está leído: no se espera a Awin.
    const feed = cachedCatalogFeed(w.store);
    const item = feed?.ok ? feed.products.find((p) => p.merchantId === w.merchantId) : undefined;
    if (item) after.nombre = item.name.slice(0, 200);
  }

  const { error } = await admin.from('admin_audit_log').insert({ actor: w.actor, action: w.action, target, before: null, after });
  if (error) {
    return {
      ok: false,
      error: isMissingSchemaError(error) ? 'Falta la tabla de actividad del admin (migración 0013).' : error.message,
    };
  }
  return { ok: true };
}
