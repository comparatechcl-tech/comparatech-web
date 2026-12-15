import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logAdminEvent } from '@/lib/admin-audit';

/**
 * Los productos en pausa que nadie volvió a encontrar a la venta salen solos
 * del sitio (pedido del dueño, 15-12-2026: la lista de pausados se le llenaba
 * de productos que ya había marcado "Ya no se vende").
 *
 * Sale el que lleva PAUSED_RETIRE_AFTER_DAYS días en pausa y desde hace esos
 * mismos días nadie le guardó un precio ni lo marcó (price_checked_at). Queda
 * eliminado, no borrado: se recupera en Productos > Eliminados. No sale el que
 * tuvo clics hacia la tienda en ese tiempo: alguien lo sigue buscando.
 *
 * Lo corre la pasada del canal (cada media hora); un tope por pasada.
 */
export const PAUSED_RETIRE_AFTER_DAYS = 7;
const MAX_PER_PASS = 200;
export const PAUSED_CLEANUP_ACTOR = 'limpieza automática';

type PausedRow = { id: string; name: string; inactive_since: string | null; price_checked_at: string | null };

/** ¿Lleva bastante en pausa y sin revisión? Puro. */
export function isStalePaused(row: Pick<PausedRow, 'inactive_since' | 'price_checked_at'>, now: Date): boolean {
  const cutoff = now.getTime() - PAUSED_RETIRE_AFTER_DAYS * 86_400_000;
  const since = row.inactive_since ? Date.parse(row.inactive_since) : NaN;
  if (!Number.isFinite(since) || since > cutoff) return false;
  const checked = row.price_checked_at ? Date.parse(row.price_checked_at) : NaN;
  return !Number.isFinite(checked) || checked <= cutoff;
}

export async function retireStalePaused(
  admin: SupabaseClient,
  now: Date
): Promise<{ retired: number; error: string | null }> {
  const cutoff = new Date(now.getTime() - PAUSED_RETIRE_AFTER_DAYS * 86_400_000).toISOString();
  const { data, error } = await admin
    .from('products')
    .select('id, name, inactive_since, price_checked_at')
    .eq('is_active', false)
    .eq('is_hidden', false)
    .is('deleted_at', null)
    .lte('inactive_since', cutoff)
    .or(`price_checked_at.is.null,price_checked_at.lte.${cutoff}`)
    .order('inactive_since', { ascending: true })
    .limit(MAX_PER_PASS);
  if (error) return { retired: 0, error: error.message };
  const rows = ((data ?? []) as PausedRow[]).filter((r) => isStalePaused(r, now));
  if (rows.length === 0) return { retired: 0, error: null };

  const clicks = await admin
    .from('outbound_clicks')
    .select('product_id')
    .in('product_id', rows.map((r) => r.id))
    .gte('created_at', cutoff)
    .limit(5000);
  if (clicks.error) return { retired: 0, error: clicks.error.message };
  const clicked = new Set(((clicks.data ?? []) as { product_id: string | null }[]).map((c) => c.product_id));
  const out = rows.filter((r) => !clicked.has(r.id));
  if (out.length === 0) return { retired: 0, error: null };

  const ids = out.map((r) => r.id);
  const update = await admin
    .from('products')
    .update({ is_hidden: true, deleted_at: now.toISOString() })
    .in('id', ids)
    .eq('is_active', false)
    .eq('is_hidden', false)
    .select('id');
  if (update.error) return { retired: 0, error: update.error.message };
  const changed = (update.data ?? []).length;
  if (changed > 0) {
    await logAdminEvent(admin, {
      actor: PAUSED_CLEANUP_ACTOR,
      action: 'retirar_pausados',
      after: {
        count: changed,
        dias: PAUSED_RETIRE_AFTER_DAYS,
        ids,
        names: out.slice(0, 20).map((r) => r.name),
      },
    });
  }
  return { retired: changed, error: null };
}
