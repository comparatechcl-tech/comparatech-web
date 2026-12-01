'use server';

import { getSupabaseAdmin } from '@/lib/supabase/server';
import { requireAdmin } from '@/lib/admin-auth';
import { parseCouponTargets, toCoupons } from '@/lib/social/coupons';
import {
  prepareCouponSet,
  publishCouponsCore,
  type PreparedCoupons,
  type PublishCouponsResult,
  type TargetResult,
} from '@/lib/social/coupons-publish';

/**
 * Los cupones del canal de afiliados, desde /admin/historias/cupones: armar
 * la imagen (feed e historia) con su texto, y publicarla en Instagram y
 * Facebook con la app de Meta cuando el dueño toca el botón.
 *
 * Desde el 30-11-2026 el núcleo vive en lib/social/coupons-publish, porque la
 * pasada del canal publica los cupones sola (autoPublishCoupons); acá queda
 * la puerta desde el navegador, que exige la sesión del admin. El servidor
 * arma todo de nuevo con lo que llega, y cada intento queda en la actividad
 * ('publicar_meta', con target cupones:{día}:{códigos}): así un segundo
 * toque, otra pestaña o la pasada automática no publican dos veces lo mismo.
 */

export type { PreparedCoupons, PublishCouponsResult, TargetResult };

export type PrepareResult = ({ ok: true } & PreparedCoupons) | { ok: false; error: string };

const BAD_SHAPE = 'Los cupones no tienen la forma esperada. Recarga la página.';

export async function prepareCoupons(input: { coupons: unknown }): Promise<PrepareResult> {
  await requireAdmin();
  const coupons = toCoupons(input?.coupons);
  if (!coupons) return { ok: false, error: BAD_SHAPE };
  const r = prepareCouponSet(coupons, new Date());
  return r.ok ? { ok: true, ...r.prepared } : r;
}

export async function publishCouponsOnMeta(input: { coupons: unknown; targets: unknown }): Promise<PublishCouponsResult> {
  const actor = await requireAdmin();
  const targets = parseCouponTargets(input?.targets);
  if (!targets) return { ok: false, error: 'Elige al menos un lugar donde publicar.' };
  const coupons = toCoupons(input?.coupons);
  if (!coupons) return { ok: false, error: BAD_SHAPE };
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: 'Supabase admin no configurado' };
  return publishCouponsCore(admin, coupons, targets, actor, new Date());
}
