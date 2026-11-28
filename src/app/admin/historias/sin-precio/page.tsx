import Link from 'next/link';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { pieceKey } from '@/lib/social/piece-url';
import { MOST_CLICKED_MIN } from '@/lib/social/most-clicked';
import {
  NO_PRICE_STORY_RULES,
  readNoPriceStoryPicks,
  readPostedNoPriceStories,
  type NoPriceStoryPage,
  type PostedNoPriceStory,
} from '@/lib/social/no-price-stories';
import { NoPriceStoryList } from './NoPriceStoryList';

export const dynamic = 'force-dynamic';

/**
 * Historias sin precio, "¿A cuánto está hoy?": lo más abierto de la semana
 * hacia Mercado Libre desde el sitio, con la imagen 9:16 sin precio y el link
 * de afiliado para el sticker, para subirlas desde el teléfono
 * (lib/social/no-price-stories). Sirven aunque nadie haya revisado un precio:
 * la imagen no dice ninguno. Nada de esto sale solo ni consulta a Mercado
 * Libre.
 */

export default async function HistoriasSinPrecioPage() {
  const admin = getSupabaseAdmin();
  const key = pieceKey();
  const now = new Date();

  let page: NoPriceStoryPage | null = null;
  let posted: PostedNoPriceStory[] = [];
  let error: string | null = null;
  if (!admin) error = 'Supabase admin no configurado';
  else if (!key) error = 'CRON_SECRET falta o tiene menos de 32 caracteres: no se pueden firmar las imágenes';
  else {
    try {
      [page, posted] = await Promise.all([readNoPriceStoryPicks(admin, now, key), readPostedNoPriceStories(admin, now, key)]);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  const items = page?.items ?? [];
  const range = page?.rangeLabel ?? '';
  const freshHours = Math.round(NO_PRICE_STORY_RULES.freshPriceMs / 3_600_000);
  const days = NO_PRICE_STORY_RULES.repeatAfterDays;

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:py-10">
      <Link href="/admin/historias" className="text-sm text-muted hover:text-fg">
        ← Historias
      </Link>
      <div className="mt-2 flex items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold text-fg">Historias sin precio</h1>
          <p className="mt-1 text-sm text-muted">
            &quot;¿A cuánto está hoy?&quot;: lo que más se abrió en Mercado Libre desde el sitio esta semana, con la foto y
            el nombre, sin precio. Sirven aunque hoy no hayas revisado ningún precio: la imagen no dice ninguno y manda a
            ver el de hoy en Mercado Libre.
          </p>
        </div>
        {/* Un enlace común y no <Link>: tiene que recargar la página entera, con la lista y las imágenes nuevas. */}
        <a
          href="/admin/historias/sin-precio"
          className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-md border border-border bg-surface px-3 py-2 text-sm font-medium text-fg transition hover:border-accent/50"
        >
          Actualizar
        </a>
      </div>

      <ol className="mt-5 list-decimal space-y-1.5 rounded-xl border border-border bg-surface py-4 pl-9 pr-4 text-sm text-fg">
        <li>
          Antes de empezar, deja activa en Instagram la cuenta de <strong>ComparaTech</strong>: las historias salen por la
          última cuenta que usaste en la app.
        </li>
        <li>
          Toca <strong>Compartir</strong> en una historia y elige Instagram, Historia. El link queda copiado.
        </li>
        <li>
          En la historia toca el ícono de stickers, elige <strong>Enlace</strong> y pega el link. Si Instagram te deja
          cambiar el texto del sticker, escribe <strong>Ver precio de hoy</strong>. Déjalo bajo la tarjeta, en el espacio
          vacío.
        </li>
        <li>
          Para TikTok, toca <strong>Compartir</strong> otra vez y elige TikTok, Historia. Ahí el link no se puede tocar: va
          solo la imagen. A Facebook no la subas: Instagram la comparte sola.
        </li>
        <li>
          En <strong>Subida en</strong>, toca cada red donde la subiste. Si te equivocas, tócala de nuevo y se desmarca.
          Una historia que ya subiste no vuelve a esta lista en {days} días.
        </li>
      </ol>

      {error && (
        <div role="alert" className="mt-6 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          No se pudieron preparar las historias: {error}
        </div>
      )}

      {!error && items.length === 0 && (
        <p className="mt-6 rounded-xl border border-border bg-surface px-4 py-6 text-sm text-muted">
          Ahora no hay historias sin precio para proponer:{' '}
          {page && page.ranked > 0
            ? `lo que más se abrió esta semana ya salió como historia sin precio en los últimos ${days} días o tiene un precio revisado hoy (está en Historias, con su precio).`
            : `ningún producto se abrió en Mercado Libre ${MOST_CLICKED_MIN} veces o más esta semana.`}{' '}
          Vuelve a mirar mañana.
        </p>
      )}

      {(items.length > 0 || posted.length > 0) && <NoPriceStoryList key={now.getTime()} items={items} posted={posted} />}

      {!error && (
        <p className="mt-6 text-xs text-muted">
          Hasta {NO_PRICE_STORY_RULES.maxPosts}, de lo que más se abrió en Mercado Libre desde el sitio {range} (desde la
          medianoche del primer día): {MOST_CLICKED_MIN} clics o más, un color por modelo, a la venta, con foto y con su
          ficha, y nunca más de {NO_PRICE_STORY_RULES.perCategory} por categoría. No salen los que tienen un precio revisado
          en las últimas {freshHours} horas (esos están en Historias, con su precio) ni los que ya subiste como historia sin
          precio en los últimos {days} días. Subirla no saca al producto de las historias, los videos ni el carrusel con
          precio.
        </p>
      )}
    </div>
  );
}
