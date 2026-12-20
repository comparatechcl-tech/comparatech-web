import Link from 'next/link';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { STORE_VIDEO_RULES, readStoreVideos, type StoreVideosRead } from '@/lib/social/store-videos';
import { BuildStoreVideos, StoreVideoList } from './StoreVideoList';

export const dynamic = 'force-dynamic';

const NOTICE = 'mt-6 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200';

/**
 * Videos de tiendas (pedido del dueño, 20-12-2026): reels de productos de
 * Samsung y Xiaomi con el precio que publica cada tienda. No dependen de los
 * precios de Mercado Libre. Se arman solos y se suben a mano.
 */
export default async function VideosTiendasPage() {
  const admin = getSupabaseAdmin();
  const now = new Date();
  let page: StoreVideosRead | null = null;
  let error: string | null = admin ? null : 'Supabase admin no configurado';
  if (admin) {
    try {
      page = await readStoreVideos(admin, now);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }
  const pending = page?.picks.filter((pick) => !pick.exists).length ?? 0;

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:py-10">
      <Link href="/admin/videos" className="inline-flex min-h-11 items-center text-sm text-muted hover:text-fg">
        ← Videos de hoy
      </Link>
      <div className="mt-1 flex items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold text-fg">Videos de tiendas</h1>
          <p className="mt-1 text-sm text-muted">
            Productos de Samsung y Xiaomi con el precio que publica cada tienda. Se suben a mano: ninguno sale solo.
          </p>
        </div>
        {/* Un enlace común: recarga la página entera, con videos, precios y marcas nuevas. */}
        <a
          href="/admin/videos/tiendas"
          className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-md border border-border bg-surface px-3 py-2 text-sm font-medium text-fg transition hover:border-accent/50"
        >
          Actualizar
        </a>
      </div>

      {error && (
        <div role="alert" className="mt-6 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          No se pudieron leer los videos: {error}
        </div>
      )}
      {page?.missingKey && (
        <div role="alert" className={NOTICE}>
          Falta la clave de los catálogos de Awin en Railway (AWIN_FEED_API_KEY). Sin ella no puedo leer los productos.
        </div>
      )}
      {page && page.failed.length > 0 && (
        <div role="status" className={NOTICE}>
          Ahora no pude leer el catálogo de {page.failed.join(' ni el de ')}: sus videos no se muestran. Toca Actualizar en unos
          minutos.
        </div>
      )}
      {page?.marksError && (
        <div role="status" className={NOTICE}>
          No pude leer en qué redes subiste cada video: puede que alguno ya esté subido.
        </div>
      )}

      {pending > 0 && <BuildStoreVideos pending={pending} />}
      {page && page.videos.length === 0 && pending === 0 && !page.missingKey && page.failed.length === 0 && (
        <p className="mt-6 rounded-xl border border-border bg-surface px-4 py-6 text-sm text-muted">Ahora no hay videos para subir.</p>
      )}
      {page && page.videos.length > 0 && <StoreVideoList key={now.getTime()} videos={page.videos} />}

      <details className="mt-8 rounded-xl border border-border bg-surface">
        <summary className="min-h-11 cursor-pointer list-none px-4 py-3 text-sm font-medium text-fg">Cómo subirlos</summary>
        <ol className="list-decimal space-y-1.5 border-t border-border py-3 pl-9 pr-4 text-sm text-fg">
          <li>
            Copia el texto de la red y toca <strong>Compartir</strong> (o <strong>Guardar video</strong> en el computador). En la
            app, ponle una canción de su biblioteca.
          </li>
          <li>
            <strong>Copiar link</strong> es tu link de afiliado de la tienda. En un reel no se puede tocar: sirve para el sticker
            de enlace si subes el video como historia en Instagram.
          </li>
          <li>
            Marca en <strong>Subido en</strong> cada red. Ese modelo deja su lugar a otro y no vuelve en{' '}
            {STORE_VIDEO_RULES.repeatAfterDays} días.
          </li>
        </ol>
        <p className="border-t border-border px-4 py-3 text-xs text-muted">
          Si la tienda cambia el precio, el video viejo deja de mostrarse y se arma otro.
        </p>
      </details>
    </div>
  );
}
