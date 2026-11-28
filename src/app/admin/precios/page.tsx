import Link from 'next/link';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { isMissingSchemaError } from '@/lib/supabase/errors';
import { fetchAllRows } from '@/lib/admin-stats';
import { startOfChileDay } from '@/lib/clicks';
import {
  canValidateByHand,
  pausedNote,
  rankForValidation,
  reviewedRecently,
  type ClickCounts,
  type ValidationCandidate,
  type ValidationRow,
} from '@/lib/manual-price';
import { mlProductUrl } from '@/lib/ml-urls';
import { MANUAL_PRICE_SOURCE, isManualPrice, priceState } from '@/lib/price-freshness';
import { PriceList, type PriceItem } from './PriceList';

export const dynamic = 'force-dynamic';

/** Los clics que se miran para ordenar: los mismos 30 días de "Los más populares". */
const CLICK_DAYS = 30;
/** Los clics de estos últimos días cuentan doble (lib/manual-price: validationValue). */
const RECENT_DAYS = 7;
/** Productos por tanda: los 50 que el dueño pidió para revisar de una vez. */
const PAGE = 50;
const MAX_SHOWN = 150;
/**
 * Cuántos de los productos con clics se leen para ordenar: todos, con un tope
 * de sobra (a fines de noviembre de 2026 eran unos 200 en 30 días).
 */
const MAX_CLICKED = 1000;
/** Ids por consulta: viajan en la URL. */
const ID_CHUNK = 100;

type DbError = { code?: string; message: string } | null;

const BASE_COLUMNS =
  'id, slug, name, brand, image_url, price, original_price, price_checked_at, ml_product_id, ml_root_category, is_active, is_hidden, inactive_reason, inactive_since, offer_info';
/** deleted_at es de la migración 0017: sin ella se lee sin él. */
const FULL_COLUMNS = `${BASE_COLUMNS}, deleted_at`;

async function readClickCounts(
  admin: SupabaseClient,
  now: Date
): Promise<{ counts: Map<string, ClickCounts>; error: string | null }> {
  const since = new Date(now.getTime() - CLICK_DAYS * 86_400_000).toISOString();
  const weekStart = now.getTime() - RECENT_DAYS * 86_400_000;
  const { rows, error } = await fetchAllRows<{ product_id: string | null; created_at: string }>(
    (from, to) =>
      admin
        .from('outbound_clicks')
        .select('product_id, created_at')
        .not('product_id', 'is', null)
        .gte('created_at', since)
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown; error: DbError }>
  );
  const counts = new Map<string, ClickCounts>();
  for (const { product_id, created_at } of rows) {
    if (!product_id) continue;
    const entry = counts.get(product_id) ?? { month: 0, week: 0 };
    entry.month += 1;
    if (Date.parse(created_at) >= weekStart) entry.week += 1;
    counts.set(product_id, entry);
  }
  return { counts, error: error ? error.message : null };
}

async function readProducts(admin: SupabaseClient, ids: string[]): Promise<{ rows: ValidationRow[]; error: string | null }> {
  const rows: ValidationRow[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const part = ids.slice(i, i + ID_CHUNK);
    let read: { data: unknown; error: DbError } = await admin.from('products').select(FULL_COLUMNS).in('id', part);
    if (read.error && isMissingSchemaError(read.error)) {
      read = await admin.from('products').select(BASE_COLUMNS).in('id', part);
    }
    if (read.error) return { rows, error: read.error.message };
    rows.push(...((read.data ?? []) as ValidationRow[]));
  }
  return { rows, error: null };
}

/** Cuántos precios se revisaron a mano hoy (hora de Chile). null si no se pudo contar. */
async function countValidatedToday(admin: SupabaseClient, now: Date): Promise<number | null> {
  const { count, error } = await admin
    .from('products')
    .select('id', { count: 'exact', head: true })
    .gte('price_checked_at', startOfChileDay(now).toISOString())
    .eq('offer_info->>source', MANUAL_PRICE_SOURCE);
  return error ? null : (count ?? 0);
}

/**
 * Precios de hoy: los productos que más se abren en Mercado Libre desde el
 * sitio, para que el dueño revise su precio a mano cuando tenga un rato
 * (lib/manual-price). Desde el 23-11-2026 Mercado Libre no entrega precios a
 * la aplicación: esta es la única forma de que un producto vuelva a mostrar
 * el precio de hoy. No es una tarea diaria: lo que no se revisa sigue con el
 * precio de su última revisión y su fecha.
 */
export default async function PreciosPage({ searchParams }: { searchParams: Promise<{ ver?: string; pausa?: string }> }) {
  const sp = await searchParams;
  const wanted = Number(sp.ver);
  const shown = Number.isFinite(wanted) && wanted > PAGE ? Math.min(Math.floor(wanted), MAX_SHOWN) : PAGE;
  // Dos listas: lo que está a la venta (la de siempre) y lo que está en pausa (?pausa=1). En pausa casi
  // siempre sigue sin vendedores y Mercado Libre abre la ficha sin precio: mezclados, quitaban tiempo.
  const onlyPaused = sp.pausa === '1';
  const pageHref = (ver: number) => `/admin/precios?${onlyPaused ? 'pausa=1&' : ''}ver=${ver}`;
  const now = new Date();
  const admin = getSupabaseAdmin();

  if (!admin) {
    return <main className="mx-auto max-w-4xl px-4 py-8 text-sm text-red-400">Supabase admin no configurado.</main>;
  }

  const clicks = await readClickCounts(admin, now);
  // Todos los que tuvieron clics (con un tope de sobra): el orden depende también del precio, que está en el
  // producto, y entre los más abiertos hay ocultos, eliminados y productos de la otra lista.
  const clickedIds = [...clicks.counts.entries()]
    .sort((a, b) => b[1].month - a[1].month)
    .slice(0, MAX_CLICKED)
    .map(([id]) => id);
  const [products, validatedToday] = await Promise.all([readProducts(admin, clickedIds), countValidatedToday(admin, now)]);

  const nowMs = now.getTime();
  const ranked = rankForValidation(products.rows, clicks.counts)
    .filter((r) => canValidateByHand(r.row))
    .filter((r) => (onlyPaused ? !r.row.is_active : r.row.is_active));
  // Arriba lo que falta revisar; lo ya revisado (hoy, o esta semana si está en pausa) va aparte, al final, con
  // lo último que se revisó primero: ahí está el botón de deshacer.
  const pending = ranked.filter((r) => !reviewedRecently(r.row, nowMs));
  const checkedMs = (r: ValidationCandidate) => Date.parse(r.row.price_checked_at ?? '') || 0;
  const reviewed = ranked.filter((r) => reviewedRecently(r.row, nowMs)).sort((a, b) => checkedMs(b) - checkedMs(a));
  const totalClicks = [...clicks.counts.values()].reduce((sum, c) => sum + c.month, 0);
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
      {onlyPaused && (
        <div className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-sm text-fg">
          <p>
            Estos productos no se muestran como a la venta: en la última revisión no tenían vendedores en Mercado Libre, o
            no uno con reputación verde. Si al abrirlo Mercado Libre muestra un precio, guárdalo y el producto vuelve al
            sitio. Si no muestra ningún precio (solo &quot;Productos relacionados&quot;), sigue sin vendedores: toca{' '}
            <strong>Ya no se vende</strong> o déjalo para otro día.
          </p>
          <p className="mt-2">
            <Link href="/admin/precios" className="font-medium text-accent hover:underline">
              Volver a los productos a la venta
            </Link>
          </p>
        </div>
      )}
      <p className="mt-3 text-sm text-muted">
        Mercado Libre ya no le entrega precios al sitio. Acá puedes revisar a mano los productos que más conviene
        revisar: miras la ficha, confirmas o corriges el precio y queda como{' '}
        <strong className="text-fg">precio de hoy</strong> por 12 horas. No es una obligación: lo que no revises sigue
        mostrando el precio de su última revisión, con su fecha.
      </p>
      {!onlyPaused && (
        <p className="mt-2 text-sm text-muted">
          Van primero los que más se abren hacia Mercado Libre (los clics de esta semana cuentan doble) y, entre los
          que se abren parecido, los que dejan más comisión por venta. Lo que ya revisaste hoy queda al final.
        </p>
      )}

      <ol className="mt-5 list-decimal space-y-1.5 rounded-xl border border-border bg-surface py-4 pl-9 pr-4 text-sm text-fg">
        <li>
          Toca <strong>Ver en Mercado Libre</strong>. Se abre la ficha sin tu link de afiliado: mirar no cuenta como
          clic.
        </li>
        <li>
          Escribe en el primer cuadro el precio que muestra la ficha (el número grande). Si es el mismo que está
          guardado, toca <strong>Sigue igual</strong>. Después, <strong>Guardar precio de hoy</strong>.
        </li>
        <li>
          Si la ficha muestra un precio tachado, escríbelo en <strong>Precio tachado</strong>: con eso el sitio muestra
          el descuento. Si no muestra ninguno, deja ese cuadro vacío.
        </li>
        <li>
          Si la ficha no muestra ningún precio (solo &quot;Productos relacionados&quot;), hoy nadie lo vende ahí: toca{' '}
          <strong>Ya no se vende</strong>. Queda en pausa en el sitio; si vuelve a venderse, guardas su precio desde
          los productos en pausa y vuelve solo.
        </li>
        <li>
          Si guardaste algo mal, toca <strong>Me equivoqué: deshacer y corregir</strong> en la misma tarjeta. El sitio
          vuelve al precio de antes y el monto equivocado no queda en el historial.
        </li>
      </ol>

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
      {!onlyPaused && (
        <p className="mt-2 text-sm text-muted">
          Durante las 6 horas siguientes, lo que revises puede salir solo en el reel (10:30, 12:30 o 15:30) y en la
          historia (12:40 o 15:40) del día, y aparece en{' '}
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

      {clicks.error && <p className="mt-3 text-sm text-amber-400">No pude leer todos los clics: el orden puede no ser exacto.</p>}
      {products.error && <p className="mt-3 text-sm text-red-400">No se pudo leer el catálogo: {products.error}</p>}

      {/* Una lista nueva al cambiar de lista o de tanda; dentro de una misma visita las tarjetas no se mueven. */}
      <PriceList
        key={`${onlyPaused ? 'pausa' : 'venta'}-${shown}`}
        items={visible.map(toItem)}
        reviewedItems={reviewed.map(toItem)}
        reviewedTitle={onlyPaused ? 'Revisados esta semana' : 'Ya revisados hoy'}
        emptyText={
          onlyPaused
            ? `No hay productos en pausa entre los que se abrieron en los últimos ${CLICK_DAYS} días.`
            : `No hay productos con clics en los últimos ${CLICK_DAYS} días.`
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
        <Link
          href={onlyPaused ? '/admin/precios' : '/admin/precios?pausa=1'}
          className="inline-flex min-h-11 items-center rounded-md border border-border px-4 text-sm font-medium text-muted hover:border-accent hover:text-fg"
        >
          {onlyPaused ? 'Volver a los productos a la venta' : 'Ver los productos en pausa'}
        </Link>
      </p>
    </main>
  );
}
