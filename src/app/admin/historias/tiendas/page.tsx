import Link from 'next/link';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { formatPrice } from '@/lib/content/captions';
import { CATALOG_RULES } from '@/lib/social/store-catalog';
import { readCatalogStoriesPage, type CatalogStoriesPage } from '@/lib/social/store-catalog-stories';
import { catalogStoryKey } from '@/lib/social/store-catalog-url';
import { StoreStoryList } from './StoreStoryList';

export const dynamic = 'force-dynamic';

/**
 * Historias de tiendas (pedido del dueño, 17-12-2026): productos de Samsung y
 * Xiaomi sacados de su catálogo en Awin, con el precio que publica cada
 * tienda hoy y su link de afiliado. No dependen de Mercado Libre ni de que el
 * producto esté en el sitio. Todo a mano: guardar la imagen, subirla como
 * historia y pegar el link en el sticker. Nada sale solo.
 */
export default async function HistoriasTiendasPage() {
  const admin = getSupabaseAdmin();
  const key = catalogStoryKey();
  const now = new Date();

  let page: CatalogStoriesPage | null = null;
  let error: string | null = null;
  if (!key) error = 'CRON_SECRET falta o tiene menos de 32 caracteres: no se pueden firmar las imágenes.';
  else {
    try {
      page = await readCatalogStoriesPage(admin, key, now);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:py-10">
      <Link href="/admin/historias" className="inline-flex min-h-11 items-center text-sm text-muted hover:text-fg">
        ← Historias
      </Link>
      <div className="mt-1 flex items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold text-fg">Historias de tiendas</h1>
          <p className="mt-1 text-sm text-muted">
            Productos de Samsung y Xiaomi con el precio que publica cada tienda hoy. Guarda la imagen, súbela como
            historia y pega el link en el sticker.
          </p>
        </div>
        {/* Un enlace común: recarga la página entera, con precios e imágenes nuevas. */}
        <a
          href="/admin/historias/tiendas"
          className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-md border border-border bg-surface px-3 py-2 text-sm font-medium text-fg transition hover:border-accent/50"
        >
          Actualizar
        </a>
      </div>

      {error && (
        <div role="alert" className="mt-6 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          No se pudieron preparar las historias: {error}
        </div>
      )}

      {page?.missingKey && (
        <div role="alert" className="mt-6 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          Falta la clave de los catálogos de Awin en Railway (AWIN_FEED_API_KEY). Sin ella no puedo leer los productos de
          Samsung ni de Xiaomi.
        </div>
      )}

      {page && page.failed.length > 0 && (
        <div role="status" className="mt-6 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          Ahora no pude leer el catálogo de {page.failed.map((f) => f.storeName).join(' ni el de ')}. Vuelvo a intentarlo en
          unos minutos: toca <strong>Actualizar</strong> más rato.
        </div>
      )}

      {page?.marksError && (
        <div role="status" className="mt-6 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          No pude leer lo que ya marcaste como subido: puede que en la lista aparezca algo que ya subiste.
        </div>
      )}

      {page && !page.missingKey && page.items.length === 0 && page.posted.length === 0 && page.failed.length < 2 && (
        <p className="mt-6 rounded-xl border border-border bg-surface px-4 py-6 text-sm text-muted">
          <strong className="text-fg">Ahora no hay productos para subir.</strong> Aparecen cuando las tiendas publican
          productos a la venta con foto.
        </p>
      )}

      {page && (page.items.length > 0 || page.posted.length > 0) && (
        <StoreStoryList key={now.getTime()} items={page.items} posted={page.posted} />
      )}

      <details className="mt-8 rounded-xl border border-border bg-surface">
        <summary className="min-h-11 cursor-pointer list-none px-4 py-3 text-sm font-medium text-fg">
          Cómo subirla y qué entra a la lista
        </summary>
        <ol className="list-decimal space-y-1.5 border-t border-border py-3 pl-9 pr-4 text-sm text-fg">
          <li>
            Toca <strong>Guardar imagen</strong> y después <strong>Copiar link</strong>.
          </li>
          <li>
            En Instagram, sube la imagen como historia con la cuenta de <strong>ComparaTech</strong>. Toca el ícono de
            stickers, elige <strong>Enlace</strong> y pega el link bajo el precio, en el espacio vacío. A Facebook no la
            subas: Instagram la comparte sola. En TikTok va solo la imagen.
          </li>
          <li>
            En <strong>Subida en</strong>, toca cada red donde la subiste (si te equivocas, tócala de nuevo). Ese modelo
            no vuelve a la lista en {CATALOG_RULES.repeatAfterDays} días.
          </li>
        </ol>
        <p className="border-t border-border px-4 py-3 text-xs text-muted">
          Qué entra: hasta {CATALOG_RULES.max} productos a la venta, de {formatPrice(CATALOG_RULES.minPrice)} o
          más, con foto, sin accesorios ni repuestos. Uno por modelo, a lo más {CATALOG_RULES.perKind} del mismo tipo, y
          alternando Samsung y Xiaomi. El catálogo se lee una vez por hora: la imagen dice a qué hora.
        </p>
      </details>
    </div>
  );
}
