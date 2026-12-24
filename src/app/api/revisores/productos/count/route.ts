import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { assignedReviewer, chileDayIndex, getReviewerNames } from '@/lib/admin-roles';
import { isReviewerApiAuthorized, reviewedToday } from '@/lib/reviewer-api';
import { readValidationList } from '@/lib/validation-list';
import { readHeldTodayIds } from '@/lib/reviewer-holds-db';

/**
 * Cuántos productos hay por revisar, para el mismo sistema externo que usa
 * /api/revisores/productos (pedido del dueño, 02-12-2026: su extensión lo
 * pide para mostrar el avance). Cuenta sobre la misma lista que entrega la
 * ruta de productos, así los números cuadran con ella.
 *
 *   GET /api/revisores/productos/count?revisor=ana
 *   Authorization: Bearer <REVISORES_TOKEN>
 *
 * `total` son los productos a la venta de la lista; `revisados_hoy` los que
 * ya se revisaron en este día de Chile (reviewedToday); `pendientes` el resto;
 * `en_pausa` los que no se venden (no entran en `total`). Con `revisor`,
 * solo la parte que le toca hoy a esa persona.
 */

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!isReviewerApiAuthorized(req)) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: 'Supabase admin no configurado' }, { status: 500 });

  const onlyFor = req.nextUrl.searchParams.get('revisor')?.trim() || null;
  const now = new Date();
  const reviewers = getReviewerNames();
  if (onlyFor && !reviewers.includes(onlyFor)) {
    return NextResponse.json({ error: `"${onlyFor}" no está en la lista de revisores.` }, { status: 400 });
  }
  const dayIndex = chileDayIndex(now);

  const list = await readValidationList(admin, now);
  const heldToday = await readHeldTodayIds(admin, now);
  const mine = list.ranked.filter((r) => !onlyFor || assignedReviewer(r.row.id, dayIndex, reviewers) === onlyFor);
  let total = 0;
  let revisadosHoy = 0;
  let enPausa = 0;
  for (const { row } of mine) {
    if (!row.is_active) {
      enPausa++;
      continue;
    }
    total++;
    // Lo retenido hoy también se leyó hoy: cuenta como revisado (vuelve mañana).
    if (reviewedToday(row.price_checked_at, now) || heldToday.has(row.id)) revisadosHoy++;
  }

  return NextResponse.json(
    {
      generado_el: now.toISOString(),
      revisor: onlyFor,
      total,
      revisados_hoy: revisadosHoy,
      pendientes: total - revisadosHoy,
      en_pausa: enPausa,
      revisores: reviewers,
      aviso: list.productsError ?? list.clicksError ?? null,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
