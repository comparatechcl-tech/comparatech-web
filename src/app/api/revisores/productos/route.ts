import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { assignedReviewer, chileDayIndex, getReviewerNames } from '@/lib/admin-roles';
import { EXPORT_DEFAULT, EXPORT_MAX, exportRows, isReviewerApiAuthorized, reviewedToday, toCsv } from '@/lib/reviewer-api';
import { readValidationList } from '@/lib/validation-list';
import { autoExportRows, readPendingAutoCandidates } from '@/lib/auto-candidates';
import { readHeldTodayIds } from '@/lib/reviewer-holds-db';

/**
 * La lista de productos a revisar, para un sistema externo de revisores
 * (lib/reviewer-api). La misma lista y el mismo orden que /admin/precios:
 * los productos que más se abren hacia Mercado Libre, con su ficha limpia.
 *
 *   GET /api/revisores/productos?formato=json|csv&cuantos=50&revisor=ana
 *   Authorization: Bearer <REVISORES_TOKEN>
 *
 * `cuantos`: 1 a 500 (50 si no viene). `revisor`: solo la parte que le toca
 * hoy a esa persona (lib/admin-roles). `pendientes=1` deja fuera los que ya
 * se revisaron en este día de Chile, o que quedaron retenidos hoy (así varias
 * personas o computadores no repiten lo revisado por otro). `en_pausa=1` agrega los productos en
 * pausa al final. Se arma al momento: pedirla una vez al día basta.
 *
 * Desde el 16-12-2026, después de los productos del sitio vienen los nuevos
 * que todavía no están publicados (`nuevo: true`, precio 0, lib/auto-candidates):
 * hasta 20 por día, de lo más buscado en Mercado Libre. No cuentan en
 * `cuantos`. Con su precio se publican solos; `candidatos=0` los deja fuera.
 */

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!isReviewerApiAuthorized(req)) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: 'Supabase admin no configurado' }, { status: 500 });

  const sp = req.nextUrl.searchParams;
  const wanted = Number(sp.get('cuantos'));
  const limit = Number.isFinite(wanted) && wanted >= 1 ? Math.min(Math.floor(wanted), EXPORT_MAX) : EXPORT_DEFAULT;
  const format = sp.get('formato') === 'csv' ? 'csv' : 'json';
  const onlyFor = sp.get('revisor')?.trim() || null;
  const withPaused = sp.get('en_pausa') === '1';
  const onlyPending = sp.get('pendientes') === '1';
  const withNew = sp.get('candidatos') !== '0';

  const now = new Date();
  const reviewers = getReviewerNames();
  if (onlyFor && !reviewers.includes(onlyFor)) {
    return NextResponse.json({ error: `"${onlyFor}" no está en la lista de revisores.` }, { status: 400 });
  }
  const dayIndex = chileDayIndex(now);
  const assign = (id: string) => assignedReviewer(id, dayIndex, reviewers);

  const list = await readValidationList(admin, now);
  // Lo retenido hoy ya se leyó hoy: no vuelve a la lista hasta mañana (lib/reviewer-holds-db).
  const heldToday = onlyPending ? await readHeldTodayIds(admin, now) : new Set<string>();
  const ranked = list.ranked
    .filter((r) => withPaused || r.row.is_active)
    .filter((r) => !onlyPending || (!reviewedToday(r.row.price_checked_at, now) && !heldToday.has(r.row.id)))
    .filter((r) => !onlyFor || assign(r.row.id) === onlyFor);
  const productRows = exportRows(ranked, now.getTime(), limit, assign);
  const fresh = withNew ? await readPendingAutoCandidates(admin) : { rows: [], error: null };
  const newRows = autoExportRows(
    fresh.rows.filter((r) => !onlyFor || assign(r.id) === onlyFor),
    productRows.length + 1,
    assign
  );
  const rows = [...productRows.map((r) => ({ ...r, nuevo: false })), ...newRows];

  if (format === 'csv') {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(now);
    return new NextResponse(toCsv(rows), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="comparatech-precios-${day}${onlyFor ? `-${onlyFor}` : ''}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  }
  return NextResponse.json(
    {
      generado_el: now.toISOString(),
      total: rows.length,
      revisores: reviewers,
      aviso: list.productsError ?? list.clicksError ?? fresh.error ?? null,
      nuevos: newRows.length,
      productos: rows,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
