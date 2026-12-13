/**
 * Lo retenido de los revisores externos (lib/reviewer-guard): un "ya no se
 * vende" o un salto grande que llegó por POST /api/revisores/precios y no se
 * aplicó. Se guarda en admin_audit_log (acción `revisor_retenido`), sin
 * migración, y el dueño lo confirma o lo descarta en /admin/precios/retenidos.
 *
 * Un retenido deja de estar pendiente cuando:
 * - después de él se guardó un precio a mano del producto (o se marcó "ya no
 *   se vende"), por quien sea: el producto ya tiene algo más nuevo;
 * - el dueño lo descartó (`revisor_retenido_resuelto`);
 * - pasaron RETAIN_DAYS días.
 * De cada producto vale solo el último retenido. Puro: la lectura de la base
 * va en lib/reviewer-holds-db.
 */

export const HOLD_ACTION = 'revisor_retenido';
export const HOLD_RESOLVED_ACTION = 'revisor_retenido_resuelto';
export const RETAIN_DAYS = 7;

export type HoldKind = 'precio' | 'ya_no_se_vende';

export interface HoldEvent {
  id: number;
  at: string;
  actor: string;
  action: string;
  target: string | null;
  after: unknown;
}

export interface PendingHold {
  id: number;
  at: string;
  actor: string;
  productId: string;
  kind: HoldKind;
  /** El precio que vio el revisor (null si es "ya no se vende"). */
  price: number | null;
  listPrice: number | null;
  /** Por qué quedó retenido, en palabras. */
  reason: string;
}

function holdOf(e: HoldEvent): PendingHold | null {
  if (e.action !== HOLD_ACTION || !e.target) return null;
  const a = (e.after ?? {}) as Record<string, unknown>;
  const kind: HoldKind | null = a.tipo === 'precio' ? 'precio' : a.tipo === 'ya_no_se_vende' ? 'ya_no_se_vende' : null;
  if (!kind) return null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const price = num(a.precio);
  if (kind === 'precio' && price === null) return null;
  return {
    id: e.id,
    at: e.at,
    actor: e.actor,
    productId: e.target,
    kind,
    price: kind === 'precio' ? price : null,
    listPrice: kind === 'precio' ? num(a.tachado) : null,
    reason: typeof a.motivo === 'string' ? a.motivo : '',
  };
}

/**
 * Los retenidos pendientes, del más nuevo al más viejo. `events` trae los
 * retenidos, sus resoluciones y los precios a mano (`precio_manual`) de los
 * últimos RETAIN_DAYS días, en cualquier orden.
 */
/** Producto, tipo, precio y tachado: dos retenidos con la misma clave dicen lo mismo. */
export function holdKey(h: Pick<PendingHold, 'productId' | 'kind' | 'price' | 'listPrice'>): string {
  return `${h.productId}|${h.kind}|${h.price ?? ''}|${h.listPrice ?? ''}`;
}

export function pendingHolds(events: readonly HoldEvent[], now: number): PendingHold[] {
  const since = now - RETAIN_DAYS * 86_400_000;
  const resolved = new Set<number>();
  const byId = new Map<number, PendingHold>();
  const lastManual = new Map<string, number>();
  const latest = new Map<string, PendingHold>();

  for (const e of events) {
    const t = Date.parse(e.at);
    if (!Number.isFinite(t)) continue;
    if (e.action === HOLD_RESOLVED_ACTION) {
      const id = (e.after as { retenido?: unknown } | null)?.retenido;
      if (typeof id === 'number') resolved.add(id);
    } else if (e.action === 'precio_manual' && e.target) {
      lastManual.set(e.target, Math.max(lastManual.get(e.target) ?? 0, t));
    } else if (t >= since) {
      const hold = holdOf(e);
      if (!hold) continue;
      byId.set(hold.id, hold);
      const prev = latest.get(hold.productId);
      if (!prev || Date.parse(prev.at) < t) latest.set(hold.productId, hold);
    }
  }

  // El revisor puede volver a mandar lo mismo después de que el dueño lo resolvió
  // (el 13-12 llegó 3 veces el mismo precio de un televisor): eso no vuelve a aparecer.
  const resolvedKeys = new Set<string>();
  for (const id of resolved) {
    const h = byId.get(id);
    if (h) resolvedKeys.add(holdKey(h));
  }

  return [...latest.values()]
    .filter((h) => !resolved.has(h.id) && !resolvedKeys.has(holdKey(h)) && (lastManual.get(h.productId) ?? 0) < Date.parse(h.at))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
