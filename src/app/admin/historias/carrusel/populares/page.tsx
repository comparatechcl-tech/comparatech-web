import Link from 'next/link';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { SITE_URL } from '@/lib/site';
import { POPULAR_CAROUSEL_RULES, readPopularCarouselPage, type PopularCarouselPage } from '@/lib/social/carousel-popular';
import { carouselKey, carouselRangeLabel, chileDay } from '@/lib/social/carousel-url';
import { MOST_CLICKED_MIN } from '@/lib/social/most-clicked';
import { metaCredentials, readMetaConnection } from '@/lib/social/meta';
import { PublishedPanel } from '../PublishedPanel';
import { PopularCarouselView } from './PopularCarouselView';

export const dynamic = 'force-dynamic';

/**
 * El carrusel "Top 5, lo más popular" para Instagram y Facebook, sin precios:
 * los productos que más se abrieron en Mercado Libre desde el sitio en la
 * semana, listo para bajarlo y subirlo desde el teléfono o publicarlo con el
 * botón de Meta (lib/social/carousel-popular). Nada de esto sale solo ni le
 * pregunta algo a Mercado Libre.
 */

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** "domingo 25/10" de un día AAAAMMDD. */
function dayLabel(day: number): string {
  const y = Math.floor(day / 10_000);
  const m = Math.floor(day / 100) % 100;
  const d = day % 100;
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${weekday} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
}

export default async function CarruselPopularesPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = (await searchParams) ?? {};
  const force = params.ver === 'proximo';
  const admin = getSupabaseAdmin();
  const key = carouselKey();
  const now = new Date();

  let page: PopularCarouselPage | null = null;
  let error: string | null = null;
  if (!admin) error = 'Supabase admin no configurado';
  else if (!key) error = 'CRON_SECRET falta o tiene menos de 32 caracteres: no se pueden firmar las imágenes';
  else {
    try {
      page = await readPopularCarouselPage(admin, now, key, { siteUrl: SITE_URL, force });
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  const metaReady = metaCredentials() !== null && (await readMetaConnection(admin)).connection !== null;
  const carousel = page?.carousel ?? null;
  const published = page?.published ?? null;
  const showCarousel = !published || force;
  const range = carousel?.rangeLabel ?? carouselRangeLabel('populares', chileDay(now));
  const R = POPULAR_CAROUSEL_RULES;

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:py-10">
      <Link href="/admin/historias" className="text-sm text-muted hover:text-fg">
        ← Historias
      </Link>
      <div className="mt-2 flex items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold text-fg">Carrusel lo más popular</h1>
          <p className="mt-1 text-sm text-muted">
            Top {R.size}, lo más popular de la semana para Instagram y Facebook: lo que más se abrió en Mercado Libre desde el
            sitio, sin precios. Sirve aunque no hayas revisado ningún precio.
          </p>
        </div>
        {/* Un enlace común: tiene que recargar la página entera, con la lista y las imágenes nuevas. */}
        <a
          href={force ? '/admin/historias/carrusel/populares?ver=proximo' : '/admin/historias/carrusel/populares'}
          className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-md border border-border bg-surface px-3 py-2 text-sm font-medium text-fg transition hover:border-accent/50"
        >
          Actualizar
        </a>
      </div>

      <ol className="mt-5 list-decimal space-y-1.5 rounded-xl border border-border bg-surface py-4 pl-9 pr-4 text-sm text-fg">
        <li>
          Deja activa en Instagram la cuenta de <strong>ComparaTech</strong>.
        </li>
        <li>
          Toca <strong>Guardar las imágenes</strong> (quedan en la galería) y <strong>Copiar texto (Instagram)</strong>. En
          Instagram toca <strong>+</strong> → <strong>Publicación</strong>, elige las imágenes en orden y toca el ícono de{' '}
          <strong>ajustar</strong> de la foto para que queden enteras. Pega el texto y publica.
        </li>
        <li>
          Para Facebook, activa &quot;Compartir en Facebook&quot; al publicar, o comparte de nuevo, elige Facebook y pega su
          texto (<strong>Copiar texto (Facebook)</strong>).
        </li>
        <li>
          Marca <strong>Ya lo publiqué</strong>: sus productos salen en /hoy, el link del perfil, y el próximo se arma en{' '}
          {R.everyDays} días.
        </li>
      </ol>
      {metaReady && (
        <p className="mt-3 text-sm text-muted">
          Más simple: con <strong className="text-fg">Publicar en Instagram y Facebook</strong> (abajo) sale completo en las dos
          redes y queda marcado solo. Los pasos 2 a 4 son para hacerlo a mano desde el teléfono.
        </p>
      )}

      {error && (
        <div role="alert" className="mt-6 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          No se pudo preparar el carrusel: {error}
        </div>
      )}

      {published && (
        <>
          <PublishedPanel published={published} nextLabel={page?.nextDay ? dayLabel(page.nextDay) : null} kind="populares" />
          {!force && (
            <p className="mt-3 text-sm text-muted">
              Si de todas formas quieres armar otro antes,{' '}
              <a href="/admin/historias/carrusel/populares?ver=proximo" className="font-medium text-accent">
                míralo aquí
              </a>
              : es el Top {R.size} de ahora, aunque repita productos.
            </p>
          )}
        </>
      )}

      {page && showCarousel && carousel && (
        <>
          <p className="mt-6 text-sm text-fg">
            <strong>Lo más abierto {carousel.rangeLabel}.</strong>{' '}
            {carousel.entries.length < R.size
              ? `Esta semana solo ${carousel.entries.length} productos cumplen las reglas: sale como Top ${carousel.entries.length}, sin rellenar con otros.`
              : null}
          </p>
          <PopularCarouselView key={now.getTime()} carousel={carousel} metaReady={metaReady} />
        </>
      )}

      {page && showCarousel && !carousel && (
        <p className="mt-6 rounded-xl border border-border bg-surface px-4 py-6 text-sm text-muted">
          Esta semana no alcanza para el carrusel:{' '}
          {page.found === 0 ? 'ningún producto cumple' : page.found === 1 ? 'solo 1 producto cumple' : `solo ${page.found} productos cumplen`}{' '}
          las reglas y hacen falta al menos {R.minSize}. No relleno con otros: vuelve a mirar mañana.
        </p>
      )}

      <p className="mt-6 text-xs text-muted">
        Entran los productos que más se abrieron en Mercado Libre desde el sitio {range} (desde la medianoche del primer día),
        con {MOST_CLICKED_MIN} clics o más: un color por modelo, a la venta, con foto y con su ficha, y nunca más de{' '}
        {R.perCategory} por categoría. Las láminas no llevan precio: el de hoy de cada uno está en Mercado Libre. Es el Top{' '}
        {R.size} real, así que puede repetir productos de la semana pasada. Publicarlo no saca a esos productos de las
        historias, los videos ni el carrusel de bajas.
      </p>
    </div>
  );
}
