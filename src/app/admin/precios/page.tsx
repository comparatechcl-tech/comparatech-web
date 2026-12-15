import Link from 'next/link';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { adminIdentity } from '@/lib/admin-auth';
import { assignedReviewer, chileDayIndex, getReviewerNames } from '@/lib/admin-roles';
import { CLICK_DAYS } from '@/lib/click-counts';
import { startOfChileDay } from '@/lib/clicks';
import { pausedNote, reviewedRecently, type ValidationCandidate } from '@/lib/manual-price';
import { readValidationList } from '@/lib/validation-list';
import { readPendingHolds } from '@/lib/reviewer-holds-db';
import { mlProductUrl } from '@/lib/ml-urls';
import { MANUAL_PRICE_SOURCE, isManualPrice, priceState } from '@/lib/price-freshness';
import { PriceList, type PriceItem } from './PriceList';
import { countTodayPrices } from '@/lib/admin-today';

export const dynamic = 'force-dynamic';

/** Productos por tanda: los 50 que el dueño pidió para revisar de una vez. */
const PAGE = 50;
const MAX_SHOWN = 150;

/** Cuántos precios se revisaron a mano hoy (hora de Chile). null si no se pudo contar. */
async function countValidatedToday(admin: SupabaseClient, now: Date): Promise<number | null> {
  const { count, error } = await admin
    .from('products')
    .select('id', { count: 'exact', head: true })
    .gte('price_checked_at', startOfChileDay(now).toISOString())
    .eq('offer_info->>source', MANUAL_PRICE_SOURCE);
  return error ? null : (count ?? 0);
}

/** Cuántos precios guardó hoy una persona (Actividad: 'precio_manual'). null si no se pudo contar. */
async function countValidatedTodayBy(admin: SupabaseClient, actor: string, now: Date): Promise<number | null> {
  const { count, error } = await admin
    .from('admin_audit_log')
    .select('id', { count: 'exact', head: true })
    .eq('action', 'precio_manual')
    .eq('actor', actor)
    .gte('at', startOfChileDay(now).toISOString());
  return error ? null : (count ?? 0);
}

/**
 * Precios de hoy: los productos que más se abren en Mercado Libre desde el
 * sitio, para que el dueño revise su precio a mano cuando tenga un rato
 * (lib/manual-price). Desde el 23-11-2026 Mercado Libre no entrega precios a
 * la aplicación: esta es la única forma de que un producto vuelva a mostrar
 * el precio de hoy. No es una tarea diaria: lo que no se revisa sigue con el
 * precio de su última revisión y su fecha.
 *
 * Desde el 02-12-2026 también la usan los revisores (lib/admin-roles): cada
 * uno ve solo la parte de la lista que le toca hoy, sin los productos en
 * pausa, y cuenta sus propios precios.
 */
export default async function PreciosPage({ searchParams }: { searchParams: Promise<{ ver?: string; pausa?: string }> }) {
  const sp = await searchParams;
  const wanted = Number(sp.ver);
  const shown = Number.isFinite(wanted) && wanted > PAGE ? Math.min(Math.floor(wanted), MAX_SHOWN) : PAGE;
  // Dos listas: lo que está a la venta (la de siempre) y lo que está en pausa (?pausa=1). En pausa casi
  // siempre sigue sin vendedores y Mercado Libre abre la ficha sin precio: mezclados, quitaban tiempo.
  const who = await adminIdentity();
  const reviewer = who?.role === 'revisor' ? who.name : null;
  const reviewers = getReviewerNames();
  // Un revisor no ve la lista en pausa: esos productos casi siempre siguen sin vendedores y los decide el dueño.
  const onlyPaused = sp.pausa === '1' && !reviewer;
  const pageHref = (ver: number) => `/admin/precios?${onlyPaused ? 'pausa=1&' : ''}ver=${ver}`;
  const now = new Date();
  const admin = getSupabaseAdmin();

  if (!admin) {
    return <main className="mx-auto max-w-4xl px-4 py-8 text-sm text-red-400">Supabase admin no configurado.</main>;
  }

  const [list, validatedToday, holds, todayPrices] = await Promise.all([
    readValidationList(admin, now),
    reviewer ? countValidatedTodayBy(admin, reviewer, now) : countValidatedToday(admin, now),
    // Lo retenido de los revisores externos (lib/reviewer-guard) lo ve solo el dueño.
    who?.role === 'admin' ? readPendingHolds(admin, now.getTime()) : Promise.resolve({ holds: [], error: null }),
    // Cuántos precios valen hoy en el sitio: un precio vale 24 horas (pregunta del dueño, 15-12-2026).
    who?.role === 'admin' ? countTodayPrices(admin, now).catch(() => null) : Promise.resolve(null),
  ]);
  const held = holds.holds.length;
  const owner = who?.role === 'admin';
  // Para el cuadro "Lo tuyo": en pausa sin revisar esta semana.
  const pausedToCheck = owner
    ? list.ranked.filter((r) => !r.row.is_active && !reviewedRecently(r.row, now.getTime())).length
    : 0;

  const nowMs = now.getTime();
  const dayIndex = chileDayIndex(now);
  const ranked = list.ranked
    .filter((r) => (onlyPaused ? !r.row.is_active : r.row.is_active))
    // La parte de este revisor (por id de producto y día: estable todo el día, rota a medianoche).
    .filter((r) => !reviewer || assignedReviewer(r.row.id, dayIndex, reviewers) === reviewer);
  // Arriba lo que falta revisar; lo ya revisado (hoy, o esta semana si está en pausa) va aparte, al final, con
  // lo último que se revisó primero: ahí está el botón de deshacer.
  const pending = ranked.filter((r) => !reviewedRecently(r.row, nowMs));
  const checkedMs = (r: ValidationCandidate) => Date.parse(r.row.price_checked_at ?? '') || 0;
  const reviewed = ranked.filter((r) => reviewedRecently(r.row, nowMs)).sort((a, b) => checkedMs(b) - checkedMs(a));
  const totalClicks = list.totalClicks;
  const visible = pending.slice(0, shown);
  const coveredClicks = visible.reduce((sum, r) => sum + r.clicks, 0);

  const toItem = ({ row, clicks: n, commission }: ValidationCandidate): PriceItem => {
    const today = priceState(row.price_checked_at, nowMs) === 'hoy';
    return {
      id: row.id,
      name: row.name,
      brand: row.brand?.trim() || null,
      image: row.image_url,
      price: row.price,
      listPrice: typeof row.original_price === 'number' && row.original_price > row.price ? row.original_price : null,
      checkedAt: row.price_checked_at,
      today,
      // Guardado a mano hoy: la tarjeta ofrece deshacerlo.
      manualToday: today && isManualPrice(row),
      active: row.is_active,
      pausedNote: pausedNote(row),
      clicks: n,
      commission,
      mlUrl: mlProductUrl(row.ml_product_id as string),
    };
  };

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:py-10">
      <h1 className="font-heading text-2xl font-bold text-fg">{onlyPaused ? 'Precios de hoy: productos en pausa' : 'Precios de hoy'}</h1>
      {reviewer && (
        <p className="mt-2 text-sm text-muted">
          Hola, {reviewer}. Esta es tu parte de hoy{reviewers.length > 1 ? `: la lista se reparte entre ${reviewers.length} personas y cambia cada día` : ''}.
        </p>
      )}
      {/* Pedido del dueño (13-12-2026): no quedaba claro qué le toca a él y qué al revisor. */}
      {owner && !onlyPaused && (
        <div className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-sm text-fg">
          <p className="font-semibold">Lo tuyo</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <Link
              href="/admin/precios/retenidos"
              className="flex min-h-11 items-center justify-between gap-2 rounded-md border border-border bg-surface px-4 py-3 font-medium hover:border-accent"
            >
              <span>1. Retenidos de los revisores</span>
              <span className={held > 0 ? 'font-bold text-amber-400' : 'text-muted'}>{held > 0 ? held : 'nada'}</span>
            </Link>
            <Link
              href="/admin/precios?pausa=1"
              className="flex min-h-11 items-center justify-between gap-2 rounded-md border border-border bg-surface px-4 py-3 font-medium hover:border-accent"
            >
              <span>2. Productos en pausa</span>
              <span className={pausedToCheck > 0 ? 'font-bold text-amber-400' : 'text-muted'}>
                {pausedToCheck > 0 ? pausedToCheck : 'nada'}
              </span>
            </Link>
          </div>
          {todayPrices && (
            <p className="mt-3">
              Ahora hay <strong>{todayPrices.total}</strong> {todayPrices.total === 1 ? 'precio de hoy' : 'precios de hoy'} en
              el sitio. Cada uno vale 24 horas: si el plugin no corre un día, al siguiente bajan.
            </p>
          )}
          <p className="mt-2 text-muted">
            La lista de abajo es de {reviewers.length > 0 ? reviewers.join(', ') : 'los revisores'}:{' '}
            <strong className="text-fg">no tienes que hacerla</strong>.
          </p>
        </div>
      )}
      {onlyPaused && (
        <div className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-sm text-fg">
          <p>
            No se muestran como a la venta. Si Mercado Libre muestra un precio, guárdalo y vuelve al sitio; si no muestra
            ninguno, toca <strong>Ya no se vende</strong> y sale del sitio. Los que llevan 7 días en pausa sin
            precio salen solos (se recuperan en Productos, Eliminados).
          </p>
          <p className="mt-2">
            <Link href="/admin/precios" className="font-medium text-accent hover:underline">
              Volver a los productos a la venta
            </Link>
          </p>
        </div>
      )}
      {reviewer && (
      <p className="mt-3 text-sm text-muted">
        Mira la ficha con <strong className="text-fg">Ver en Mercado Libre</strong>, escribe el precio que muestra y
        toca <strong className="text-fg">Guardar precio de hoy</strong>. Queda como precio de hoy por 24 horas; lo que
        no revises sigue con el precio de su última revisión, con su fecha.
        {!onlyPaused && ' Van primero los que más se abren hacia Mercado Libre; lo que ya revisaste hoy queda al final.'}

      </p>
      )}

      {/* El detalle, plegado: después de la primera vez ya se sabe (auditoría del 30-11-2026). */}
      <details className="mt-4 rounded-xl border border-border bg-surface">
        <summary className="min-h-11 cursor-pointer list-none px-4 py-3 text-sm font-medium text-fg">Cómo se revisa y casos especiales</summary>
        <ul className="list-disc space-y-1.5 border-t border-border py-3 pl-9 pr-4 text-sm text-fg">
          <li>
            Mira la ficha con <strong>Ver en Mercado Libre</strong>, escribe el precio que muestra y toca{' '}
            <strong>Guardar precio de hoy</strong>. Queda como precio de hoy por 24 horas; lo que no se revisa sigue con
            el precio de su última revisión, con su fecha.
          </li>
          <li>
            Mirar la ficha no cuenta como clic: se abre sin tu link de afiliado. Si el precio es el mismo que está
            guardado, toca <strong>Sigue igual</strong>.
          </li>
          <li>
            Si la ficha muestra un precio tachado, escríbelo en <strong>Precio tachado</strong>: con eso el sitio
            muestra el descuento. Si no muestra ninguno, deja ese cuadro vacío.
          </li>
          <li>
            Si la ficha no muestra ningún precio (solo &quot;Productos relacionados&quot;), hoy nadie lo vende ahí: toca{' '}
            <strong>Ya no se vende</strong>. Queda en pausa; si vuelve a venderse, guardas su precio desde los
            productos en pausa y vuelve solo.
          </li>
          <li>
            Si guardaste algo mal, toca <strong>Me equivoqué: deshacer y corregir</strong> en la misma tarjeta: el
            sitio vuelve al precio de antes y el monto equivocado no queda en el historial.
          </li>
        </ul>
        {!onlyPaused && !reviewer && (
          <p className="border-t border-border px-4 py-3 text-xs text-muted">
            Durante las 6 horas siguientes, lo que revises puede salir solo en el reel y en la historia del día (en la
            media hora siguiente, de 9:00 a 21:00, hasta 3 reels con 90 minutos entre uno y otro), y aparece en{' '}
            <Link href="/admin/historias" className="font-medium text-accent hover:underline">
              Historias
            </Link>{' '}
            y{' '}
            <Link href="/admin/videos" className="font-medium text-accent hover:underline">
              Videos
            </Link>{' '}
            para subirlo a mano, salvo lo que ya se publicó hace poco. El video tarda cerca de media hora en armarse:
            revisa al menos una hora antes del reel que quieres alcanzar.
          </p>
        )}
      </details>

      <p className="mt-4 text-sm text-muted">
        {validatedToday !== null && (
          <>
            Hoy llevas <strong className="text-fg">{validatedToday}</strong>{' '}
            {validatedToday === 1 ? 'precio revisado' : 'precios revisados'}.{' '}
          </>
        )}
        {totalClicks > 0 && visible.length > 0 && (
          <>
            {visible.length === 1 ? 'Este producto junta' : `Estos ${visible.length} productos juntan`}{' '}
            {Math.round((coveredClicks / totalClicks) * 100)}% de los clics hacia Mercado Libre de los últimos{' '}
            {CLICK_DAYS} días.
          </>
        )}
      </p>
      {list.clicksError && <p className="mt-3 text-sm text-amber-400">No pude leer todos los clics: el orden puede no ser exacto.</p>}
      {list.productsError && <p className="mt-3 text-sm text-red-400">No se pudo leer el catálogo: {list.productsError}</p>}

      {/* Una lista nueva al cambiar de lista o de tanda; dentro de una misma visita las tarjetas no se mueven. */}
      <PriceList
        key={`${onlyPaused ? 'pausa' : 'venta'}-${shown}`}
        items={visible.map(toItem)}
        reviewedItems={reviewed.map(toItem)}
        reviewedTitle={onlyPaused ? 'Revisados esta semana' : 'Ya revisados hoy'}
        emptyText={
          onlyPaused
            ? 'No hay productos en pausa por revisar.'
            : reviewer
              ? 'Tu parte de hoy está lista: no queda nada por revisar.'
              : 'No queda nada por revisar: todo el sitio tiene precio de hoy.'
        }
      />

      <p className="mt-5 flex flex-wrap gap-2">
        {pending.length > shown && shown < MAX_SHOWN && (
          <Link
            href={pageHref(Math.min(shown + PAGE, MAX_SHOWN))}
            className="inline-flex min-h-11 items-center rounded-md border border-border px-4 text-sm font-medium text-fg hover:border-accent"
          >
            Ver {Math.min(PAGE, MAX_SHOWN - shown, pending.length - shown)} más
          </Link>
        )}
        {!reviewer && (
          <Link
            href={onlyPaused ? '/admin/precios' : '/admin/precios?pausa=1'}
            className="inline-flex min-h-11 items-center rounded-md border border-border px-4 text-sm font-medium text-muted hover:border-accent hover:text-fg"
          >
            {onlyPaused ? 'Volver a los productos a la venta' : 'Ver los productos en pausa'}
          </Link>
        )}
      </p>
    </main>
  );
}
