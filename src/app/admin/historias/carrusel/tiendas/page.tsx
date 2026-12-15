import Link from 'next/link';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { SITE_URL } from '@/lib/site';
import { STORES_CAROUSEL_RULES, readStoresCarouselPage, type StoresCarouselPage } from '@/lib/social/carousel-stores';
import { carouselKey } from '@/lib/social/carousel-url';
import { metaCredentials, readMetaConnection } from '@/lib/social/meta';
import { PublishedPanel } from '../PublishedPanel';
import { PopularCarouselView } from '../populares/PopularCarouselView';

export const dynamic = 'force-dynamic';

/**
 * El carrusel semanal "Top 5 en tiendas oficiales" para Instagram y Facebook:
 * precios de Paris, Samsung y Xiaomi leídos en las últimas 24 horas
 * (lib/social/carousel-stores), listo para bajarlo y subirlo desde el
 * teléfono o publicarlo con el botón de Meta. Usa la misma pantalla que el
 * carrusel "lo más popular". Nada de esto sale solo.
 */

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

function dayLabel(day: number): string {
  const y = Math.floor(day / 10_000);
  const m = Math.floor(day / 100) % 100;
  const d = day % 100;
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${weekday} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
}

export default async function CarruselTiendasPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = (await searchParams) ?? {};
  const force = params.ver === 'proximo';
  const admin = getSupabaseAdmin();
  const key = carouselKey();
  const now = new Date();

  let page: StoresCarouselPage | null = null;
  let error: string | null = null;
  if (!admin) error = 'Supabase admin no configurado';
  else if (!key) error = 'CRON_SECRET falta o tiene menos de 32 caracteres: no se pueden firmar las imágenes';
  else {
    try {
      page = await readStoresCarouselPage(admin, now, key, { siteUrl: SITE_URL, force });
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  const metaReady = metaCredentials() !== null && (await readMetaConnection(admin)).connection !== null;
  const carousel = page?.carousel ?? null;
  const published = page?.published ?? null;
  const showCarousel = !published || force;
  const R = STORES_CAROUSEL_RULES;

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:py-10">
      <Link href="/admin/historias" className="text-sm text-muted hover:text-fg">
        ← Historias
      </Link>
      <div className="mt-2 flex items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold text-fg">Carrusel tiendas oficiales</h1>
          <p className="mt-1 text-sm text-muted">
            Top {R.size} con el precio de Paris, Samsung o Xiaomi leído en las últimas 24 horas, para Instagram y Facebook. Cada
            imagen dice de qué tienda es el precio y a qué hora se leyó. No necesita que revises precios.
          </p>
        </div>
        <a
          href={force ? '/admin/historias/carrusel/tiendas?ver=proximo' : '/admin/historias/carrusel/tiendas'}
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
          Toca <strong>Guardar las imágenes</strong> y <strong>Copiar texto (Instagram)</strong>. En Instagram toca{' '}
          <strong>+</strong> → <strong>Publicación</strong>, elige las imágenes en orden y toca el ícono de <strong>ajustar</strong>{' '}
          para que queden enteras. Pega el texto y publica.
        </li>
        <li>
          Para Facebook, activa &quot;Compartir en Facebook&quot; al publicar, o pega su texto (
          <strong>Copiar texto (Facebook)</strong>).
        </li>
        <li>
          Marca <strong>Ya lo publiqué</strong>: sus productos salen en /hoy, el link del perfil, y el próximo se arma en{' '}
          {R.everyDays} días.
        </li>
      </ol>
      {metaReady && (
        <p className="mt-3 text-sm text-muted">
          Más simple: con <strong className="text-fg">Publicar en Instagram y Facebook</strong> (abajo) sale completo en las dos
          redes y queda marcado solo. Antes de publicar revisa que cada precio siga igual en su tienda.
        </p>
      )}

      {error && (
        <div role="alert" className="mt-6 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          No se pudo preparar el carrusel: {error}
        </div>
      )}

      {published && (
        <>
          <PublishedPanel published={published} nextLabel={page?.nextDay ? dayLabel(page.nextDay) : null} kind="tiendas" />
          {!force && (
            <p className="mt-3 text-sm text-muted">
              Si de todas formas quieres armar otro antes,{' '}
              <a href="/admin/historias/carrusel/tiendas?ver=proximo" className="font-medium text-accent">
                míralo aquí
              </a>
              .
            </p>
          )}
        </>
      )}

      {page && showCarousel && carousel && (
        <>
          <p className="mt-6 text-sm text-fg">
            <strong>Precios leídos {carousel.rangeLabel}.</strong>{' '}
            {carousel.entries.length < R.size
              ? `Hoy solo ${carousel.entries.length} productos cumplen las reglas: sale como Top ${carousel.entries.length}.`
              : null}
          </p>
          <PopularCarouselView key={now.getTime()} carousel={carousel} metaReady={metaReady} />
        </>
      )}

      {page && showCarousel && !carousel && (
        <p className="mt-6 rounded-xl border border-border bg-surface px-4 py-6 text-sm text-muted">
          Hoy no alcanza para el carrusel:{' '}
          {page.found === 0 ? 'ningún producto cumple' : page.found === 1 ? 'solo 1 producto cumple' : `solo ${page.found} productos cumplen`}{' '}
          las reglas y hacen falta al menos {R.minSize}. Vuelve a mirar más tarde: los precios de las tiendas se leen varias veces
          al día.
        </p>
      )}

      <p className="mt-6 text-xs text-muted">
        Entran productos a la venta en el sitio, con foto, que tengan el precio de Paris, Samsung o Xiaomi leído en las últimas
        24 horas, nunca más caro que el último precio que el sitio guardó de Mercado Libre. Primero lo que más baja respecto de
        ese precio; un color por modelo, máximo {R.perCategory} por categoría
        {page ? ` (hoy cumplen ${page.candidates})` : ''}. El texto no compara precios ni habla de descuentos.
      </p>
    </div>
  );
}
