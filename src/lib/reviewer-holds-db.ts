import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logAdminEvent } from '@/lib/admin-audit';
import { fetchAllRows } from '@/lib/admin-stats';
import { chileDateKey, chileDayStart } from '@/lib/clicks';
import { HOLD_ACTION, HOLD_RESOLVED_ACTION, RETAIN_DAYS, pendingHolds, type HoldEvent, type HoldKind, type PendingHold } from '@/lib/reviewer-holds';

/**
 * Lectura y escritura de lo retenido de los revisores externos
 * (lib/reviewer-holds) en admin_audit_log.
 */

type DbError = { message: string } | null;

/** Lo mínimo del producto para decidir y mostrar. */
export interface HoldProduct {
  id: string;
  name: string;
  slug: string;
  brand: string | null;
  image_url: string | null;
  price: number;
  original_price: number | null;
  price_checked_at: string | null;
  ml_product_id: string | null;
  is_active: boolean;
  is_hidden: boolean;
}

const PRODUCT_COLUMNS = 'id, name, slug, brand, image_url, price, original_price, price_checked_at, ml_product_id, is_active, is_hidden';

export async function readHoldProduct(admin: SupabaseClient, id: string): Promise<HoldProduct | null> {
  const { data } = await admin.from('products').select(PRODUCT_COLUMNS).eq('id', id).maybeSingle();
  return (data as HoldProduct | null) ?? null;
}

/** Deja retenido lo que mandó un revisor. Nunca lanza (logAdminEvent no lanza). */
export async function recordHold(
  admin: SupabaseClient,
  actor: string,
  product: HoldProduct,
  kind: HoldKind,
  data: { price?: number; listPrice?: number | null; reason: string }
): Promise<void> {
  await logAdminEvent(admin, {
    actor,
    action: HOLD_ACTION,
    target: product.id,
    before: { precio: product.price, tachado: product.original_price, a_la_venta: product.is_active },
    after: { nombre: product.name, tipo: kind, precio: data.price ?? null, tachado: data.listPrice ?? null, motivo: data.reason },
  });
}

export async function recordHoldResolved(admin: SupabaseClient, actor: string, hold: PendingHold, decision: 'confirmado' | 'descartado', name: string): Promise<void> {
  await logAdminEvent(admin, {
    actor,
    action: HOLD_RESOLVED_ACTION,
    target: hold.productId,
    after: { retenido: hold.id, decision, tipo: hold.kind, nombre: name },
  });
}

export interface PendingHoldWithProduct extends PendingHold {
  product: HoldProduct;
}

/**
 * Los productos que quedaron retenidos en este día de Chile. Para la lista
 * del plugin cuentan como revisados hoy: ya se leyó su precio y volver a
 * leerlo el mismo día solo lo vuelve a retener (el 24-12-2026, 35 productos
 * se retuvieron 67 veces). Mañana vuelven a la lista. Si la lectura falla,
 * el conjunto va vacío y la lista queda como antes.
 */
export async function readHeldTodayIds(admin: SupabaseClient, now: Date): Promise<Set<string>> {
  const since = chileDayStart(chileDateKey(now)).toISOString();
  const res = await fetchAllRows<{ target: string | null }>((from, to) =>
    admin
      .from('admin_audit_log')
      .select('target')
      .eq('action', HOLD_ACTION)
      .gte('at', since)
      .order('id', { ascending: true })
      .range(from, to) as unknown as PromiseLike<{ data: unknown; error: DbError }>
  );
  if (res.error) return new Set();
  return new Set(res.rows.map((r) => r.target).filter((t): t is string => !!t));
}

/** Los retenidos pendientes con su producto (sin los ocultos o borrados). */
export async function readPendingHolds(admin: SupabaseClient, now: number): Promise<{ holds: PendingHoldWithProduct[]; error: string | null }> {
  const since = new Date(now - RETAIN_DAYS * 86_400_000).toISOString();
  const events = await fetchAllRows<HoldEvent>((from, to) =>
    admin
      .from('admin_audit_log')
      .select('id, at, actor, action, target, after')
      .in('action', [HOLD_ACTION, HOLD_RESOLVED_ACTION, 'precio_manual'])
      .gte('at', since)
      .order('id', { ascending: true })
      .range(from, to) as unknown as PromiseLike<{ data: unknown; error: DbError }>
  );
  if (events.error) return { holds: [], error: events.error.message };

  const pending = pendingHolds(events.rows, now);
  if (pending.length === 0) return { holds: [], error: null };

  const products = new Map<string, HoldProduct>();
  const ids = [...new Set(pending.map((h) => h.productId))];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await admin.from('products').select(PRODUCT_COLUMNS).in('id', ids.slice(i, i + 100));
    if (error) return { holds: [], error: error.message };
    for (const p of (data ?? []) as HoldProduct[]) products.set(p.id, p);
  }
  const holds: PendingHoldWithProduct[] = [];
  for (const h of pending) {
    const product = products.get(h.productId);
    if (!product || product.is_hidden) continue;
    // Un "ya no se vende" de algo que ya está en pausa no tiene nada que confirmar.
    if (h.kind === 'ya_no_se_vende' && !product.is_active) continue;
    holds.push({ ...h, product });
  }
  return { holds, error: null };
}
