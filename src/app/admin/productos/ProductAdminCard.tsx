'use client';

import { useState, useTransition } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ExternalLink, EyeOff, Eye, Trash2, RefreshCw, Pencil, Pin, Loader2, Tag, Clapperboard } from 'lucide-react';
import { Product, RrssStatus } from '@/lib/types';
import { formatCLP, formatDayMonth, formatTimeAgo } from '@/lib/format';
import { priceCheckedWithin, priceState } from '@/lib/price-freshness';
import { commissionText } from '@/lib/commission';
import { mlProductUrl } from '@/lib/ml-urls';
import { buyUrl } from '@/lib/outbound';
import { reasonInfo } from '@/lib/inactive-reasons';
import mlImageLoader from '@/lib/ml-image-loader';
import { CATEGORIES } from '@/lib/categories';
import {
  checkAffiliateLink,
  recheckProducts,
  republishWithLink,
} from '@/lib/actions/catalog-admin';
import { deleteProduct, setProductHidden, setRrssStatus, type SocialChannel } from './actions';
import { SocialKit } from './SocialKit';
import { EditProductDrawer } from './EditProductDrawer';
import { ManualPriceForm, PRICE_BUTTON, type SavedPrice } from '../precios/ManualPriceForm';
import { requestProductVideo } from '../videos/build';

/**
 * Lo que el admin lee de cada producto. Sin description ni specs: son lo
 * más pesado de la fila y la lista no los muestra (todo lo que llega a un
 * componente de cliente viaja en el HTML).
 */
export type AdminProduct = Omit<Product, 'description' | 'specs'>;

const RRSS_OPTIONS: { value: RrssStatus; label: string }[] = [
  { value: 'sin_usar', label: 'Sin usar' },
  { value: 'seleccionado', label: 'Seleccionado' },
  { value: 'publicado', label: 'Publicado' },
];

const CHANNEL_LABELS: Record<string, string> = {
  instagram: 'Instagram',
  tiktok: 'TikTok',
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
  facebook: 'Facebook',
  youtube: 'YouTube',
};

const RESULT_MESSAGES: Record<string, string> = {
  activo: '✓ Guardado y publicado.',
  pendiente: '✓ Guardado. Mercado Libre no respondió: se publica en la próxima revisión.',
  sin_ganador: 'Guardado, pero Mercado Libre no tiene vendedor para esta ficha ahora. Se publica solo cuando aparezca.',
  ganador_no_verde: 'Guardado, pero el vendedor que muestra la ficha no tiene reputación verde. Se publica solo cuando cambie.',
  error_transitorio: 'Guardado. Mercado Libre no respondió: se revisa de nuevo en unos minutos.',
};

type LinkCheck =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'ok' }
  | { status: 'otro_producto'; featuredProductId: string | null }
  | { status: 'indeterminado' }
  | { status: 'error'; message: string };

/**
 * Qué acción está en curso. Antes todas compartían un solo "pendiente" y
 * cualquier clic mostraba "Publicando…" en el botón del link, aunque se
 * estuviera ocultando el producto.
 */
type PendingAction = 'verificar' | 'publicar' | 'ocultar' | 'mostrar' | 'eliminar' | 'revisar' | 'rrss' | 'video' | null;

function discountPercent(p: Pick<Product, 'price' | 'original_price'>): number {
  if (!p.original_price || p.original_price <= p.price) return 0;
  return Math.round((1 - p.price / p.original_price) * 100);
}

function categoryName(slug: string): string {
  return CATEGORIES.find((c) => c.slug === slug)?.name ?? slug;
}

export function ProductAdminCard({
  product: initial,
  siteUrl,
  selected = false,
  onToggleSelect,
}: {
  product: AdminProduct;
  /** URL pública del sitio para los textos. Sin ella, el dominio del admin (es el mismo). */
  siteUrl?: string;
  selected?: boolean;
  onToggleSelect?: () => void;
}) {
  // Copia local: lo editado en el panel se ve al tiro, sin recargar la lista.
  const [product, setProduct] = useState(initial);
  const [status, setStatus] = useState<RrssStatus>(initial.rrss_status ?? 'sin_usar');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [affiliateUrl, setAffiliateUrl] = useState(initial.affiliate_url);
  const [linkCheck, setLinkCheck] = useState<LinkCheck>({ status: 'idle' });
  const [isHidden, setIsHidden] = useState(initial.is_hidden ?? false);
  const [isDeleted, setIsDeleted] = useState(Boolean(initial.deleted_at));
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [editing, setEditing] = useState(false);
  const [thumbLoaded, setThumbLoaded] = useState(false);
  const [pending, setPending] = useState<PendingAction>(null);
  const [, startTransition] = useTransition();
  const busy = pending !== null;
  // El bloque "Precio de hoy": cerrado hasta que se toca, para que la tarjeta siga corta.
  const [priceOpen, setPriceOpen] = useState(false);
  // Se acaba de guardar un precio de hoy: se ofrece la historia y el video de este producto.
  const [justPriced, setJustPriced] = useState(false);
  const [videoNotice, setVideoNotice] = useState<string | null>(null);
  const freshness = priceState(product.price_checked_at);
  /** Historias y videos piden menos de 6 horas (lib/social: maxPriceAgeMs), no las 12 de "precio de hoy". */
  const freshForSocial = priceCheckedWithin(product.price_checked_at, 6 * 3600_000);
  const commission = commissionText(product.price, product.ml_root_category ?? null);

  const discount = discountPercent(product);
  const reason = !product.is_active ? reasonInfo(product.inactive_reason) : null;
  const checkedAgo = formatTimeAgo(product.price_checked_at);
  const publishedAgo = formatTimeAgo(product.rrss_published_at);
  // Lo programado desde Metricool queda con la fecha en que sale.
  const scheduled = product.rrss_published_at ? new Date(product.rrss_published_at).getTime() > Date.now() : false;

  /** Corre una acción con su etiqueta de "en curso" y la libera al terminar. */
  function run(action: Exclude<PendingAction, null>, task: () => Promise<void>) {
    setPending(action);
    startTransition(async () => {
      try {
        await task();
      } catch {
        setError('No se pudo completar la acción. Revisa tu conexión e intenta de nuevo.');
      } finally {
        setPending(null);
      }
    });
  }

  function handleDelete() {
    // Dos pasos: el producto sale del sitio al tiro. El link de afiliado
    // queda guardado y se puede volver a publicar desde "Eliminados".
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    setError(null);
    run('eliminar', async () => {
      const result = await deleteProduct(product.id);
      setConfirmingDelete(false);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setIsHidden(true);
      setIsDeleted(true);
    });
  }

  function handleToggleHidden() {
    const next = !isHidden;
    setError(null);
    run(next ? 'ocultar' : 'mostrar', async () => {
      const result = await setProductHidden(product.id, next);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setIsHidden(next);
      if (!next) setIsDeleted(false);
    });
  }

  function handleVerifyLink() {
    setLinkCheck({ status: 'checking' });
    run('verificar', async () => {
      const result = await checkAffiliateLink(affiliateUrl, product.ml_product_id);
      if (!result.ok) setLinkCheck({ status: 'error', message: result.error });
      else if (result.verdict === 'coincide') setLinkCheck({ status: 'ok' });
      else if (result.verdict === 'otra_ficha')
        setLinkCheck({ status: 'otro_producto', featuredProductId: result.featuredProductId });
      else setLinkCheck({ status: 'indeterminado' });
    });
  }

  // Guardar un link deja el producto publicado en el mismo paso: antes había
  // que esperar hasta 24 horas a que el cron lo notara.
  function handleSaveLink() {
    setError(null);
    setNotice(null);
    run('publicar', async () => {
      const result = await republishWithLink(product.id, affiliateUrl);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setProduct((p) => ({ ...p, affiliate_url: affiliateUrl }));
      const message = RESULT_MESSAGES[result.result] ?? '✓ Guardado.';
      setNotice(
        result.verified
          ? message
          : `${message} No se pudo comprobar a qué ficha lleva el link: ábrelo con "Abrir como comprador" para confirmarlo.`
      );
    });
  }

  function handleRecheck() {
    setError(null);
    setNotice(null);
    run('revisar', async () => {
      const result = await recheckProducts([product.id]);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const outcome = result.results[0]?.result;
      setNotice(
        outcome === 'activo'
          ? '✓ Revisado: está disponible y quedó publicado.'
          : !outcome || outcome === 'error_transitorio'
            ? 'Mercado Libre no respondió. Intenta de nuevo en un rato.'
            : `Revisado: ${reasonInfo(outcome).title.toLowerCase()}.`
      );
    });
  }

  function handleStatusChange(next: RrssStatus) {
    const previous = status;
    setStatus(next);
    setError(null);
    run('rrss', async () => {
      const result = await setRrssStatus(product.id, next);
      if (!result.ok) {
        setStatus(previous);
        setError(result.error);
      }
    });
  }

  /** Precio de hoy guardado: la tarjeta lo muestra al tiro y ofrece publicarlo. */
  function handlePriced(res: SavedPrice) {
    setProduct((p) => ({
      ...p,
      price: res.price,
      original_price: res.listPrice,
      price_checked_at: res.checkedAt,
      is_active: true,
      inactive_reason: null,
      offer_info: p.offer_info ? { ...p.offer_info, source: 'manual' as const } : p.offer_info,
    }));
    setJustPriced(true);
    setVideoNotice(null);
  }

  /**
   * Anota que el dueño quiere el video de ESTE producto (va primero en el plan,
   * sin mirar su puntaje) y le pide a GitHub que arme ya.
   */
  function handleRequestVideo() {
    setVideoNotice(null);
    run('video', async () => {
      const result = await requestProductVideo(product.id);
      if (!result.ok) {
        setVideoNotice(result.error);
        return;
      }
      if (result.test) setVideoNotice('Copia de prueba: quedó anotado, pero acá no se le pide nada a GitHub.');
      else if (result.requested) setVideoNotice('Pedido. En unos minutos aparece primero en la pestaña Videos, para subirlo.');
      else if (result.already) setVideoNotice('Ya estaba pedido hoy: sale en la próxima pasada de videos.');
      else setVideoNotice('Quedó pedido. GitHub ya estaba armando: sale en esa pasada o en la siguiente.');
    });
  }

  function handlePublished(channel: SocialChannel) {
    setStatus('publicado');
    setProduct((p) => ({ ...p, rrss_channel: channel, rrss_published_at: new Date().toISOString() }));
  }

  const hideLabel =
    pending === 'ocultar'
      ? 'Ocultando…'
      : pending === 'mostrar'
        ? 'Publicando…'
        : isHidden
          ? 'Volver a publicar'
          : 'Ocultar del sitio';

  return (
    <div
      className={`flex flex-col gap-4 rounded-xl border bg-surface p-4 transition ${
        isHidden ? 'border-border opacity-55' : reason ? 'border-amber-500/40' : 'border-border'
      }`}
    >
      {reason && !isHidden && (
        <div className="flex flex-col gap-2 rounded-lg bg-amber-500/10 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-semibold text-amber-400">
              Fuera del sitio · {reason.title}
            </p>
            <p className="mt-0.5 text-xs text-muted">{reason.detail}</p>
          </div>
          <button
            onClick={handleRecheck}
            disabled={busy}
            className="flex shrink-0 items-center justify-center gap-1.5 rounded-md border border-amber-500/40 px-3 py-1.5 text-xs font-medium text-amber-400 transition hover:bg-amber-500/10 disabled:opacity-50"
          >
            <RefreshCw size={12} className={pending === 'revisar' ? 'animate-spin' : ''} />
            {pending === 'revisar' ? 'Revisando…' : 'Revisar ahora'}
          </button>
        </div>
      )}

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        {onToggleSelect && (
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggleSelect}
            className="h-4 w-4 shrink-0 accent-accent sm:self-center"
            aria-label={`Seleccionar ${product.name}`}
          />
        )}
        <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-white">
          {!thumbLoaded && (
            <div className="absolute inset-0 flex items-center justify-center bg-surface2">
              <Loader2 size={16} className="animate-spin text-muted" />
            </div>
          )}
          <Image
            loader={mlImageLoader}
            src={product.image_url}
            alt={product.name}
            fill
            sizes="80px"
            className="object-contain"
            onLoad={() => setThumbLoaded(true)}
            onError={() => setThumbLoaded(true)}
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h3 className="font-heading text-sm font-medium text-fg">{product.name}</h3>
            <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
              {discount > 0 && (
                <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[11px] font-bold text-accent">
                  -{discount}%
                </span>
              )}
              <span className="text-sm font-semibold text-accent">{formatCLP(product.price)}</span>
            </span>
          </div>
          <p className="mt-1 text-xs text-muted">
            {categoryName(product.category)} · agregado el {new Date(product.created_at).toLocaleDateString('es-CL', { timeZone: 'America/Santiago' })}
            {/* De cuándo es el precio, con las mismas reglas del sitio (lib/price-freshness). */}
            {freshness === 'hoy' && checkedAgo && <> · <span className="text-accent">precio de hoy</span> ({checkedAgo})</>}
            {freshness === 'referencia' && product.price_checked_at && <> · precio del {formatDayMonth(product.price_checked_at)}</>}
            {freshness === 'sin_precio' && <> · <span className="text-amber-400">sin precio reciente</span></>}
            {isDeleted ? (
              <span className="ml-2 text-red-400">Eliminado (link guardado)</span>
            ) : (
              isHidden && <span className="ml-2 text-amber-400">Oculto del sitio</span>
            )}
          </p>
          {(product.is_featured || (status === 'publicado' && publishedAgo)) && (
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              {product.is_featured && (
                <span className="inline-flex items-center gap-1 text-accent">
                  <Pin size={11} /> Fijado en portada
                </span>
              )}
              {status === 'publicado' && publishedAgo && (
                <span className="text-muted">
                  {scheduled ? 'Programado' : 'Publicado'}
                  {product.rrss_channel ? ` en ${CHANNEL_LABELS[product.rrss_channel] ?? product.rrss_channel}` : ''}{' '}
                  {publishedAgo}
                </span>
              )}
            </p>
          )}
          {commission && <p className="mt-1 text-xs text-muted">{commission[0].toUpperCase() + commission.slice(1)}.</p>}
          {product.admin_note && (
            <p className="mt-1 rounded bg-surface2 px-2 py-1 text-xs text-muted">📝 {product.admin_note}</p>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <a
              href={buyUrl(product)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
            >
              Abrir como comprador <ExternalLink size={11} />
            </a>
          </div>
        </div>

      </div>

      {/* Precio de hoy: el mismo formulario de /admin/precios. Guardarlo actualiza el sitio al tiro y deja el
          producto listo para la historia y el reel del día (un precio revisado a mano entra sin pedir
          descuento mientras tenga menos de 6 horas: lib/social/telegram, pickByRules). */}
      {!isDeleted && (
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-fg">
              <Tag size={12} className="mr-1 inline" aria-hidden />
              Precio de hoy
              <span className="ml-1 font-normal text-muted">
                {freshness === 'hoy' ? '(ya está revisado)' : '(revisa la ficha y escríbelo)'}
              </span>
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {product.ml_product_id && (
                <a
                  href={mlProductUrl(product.ml_product_id)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border px-3 text-xs font-medium text-fg hover:border-accent"
                >
                  Ver en Mercado Libre <ExternalLink size={11} />
                </a>
              )}
              {!priceOpen && (
                <button
                  type="button"
                  onClick={() => setPriceOpen(true)}
                  className="inline-flex min-h-9 items-center rounded-md bg-accent px-3 text-xs font-semibold text-ink hover:bg-accent/90"
                >
                  {freshness === 'hoy' ? 'Corregir precio' : 'Actualizar precio'}
                </button>
              )}
            </div>
          </div>
          {priceOpen && (
            <ManualPriceForm
              productId={product.id}
              name={product.name}
              price={product.price}
              listPrice={product.original_price ?? null}
              onSaved={handlePriced}
              onGone={() => {
                setJustPriced(false);
                setProduct((p) => ({ ...p, is_active: false, inactive_reason: 'sin_ganador' as const }));
              }}
              onUndone={(res) => {
                setJustPriced(false);
                setProduct((p) => ({ ...p, price: res.price, price_checked_at: res.checkedAt }));
              }}
            />
          )}
          {(justPriced || freshForSocial) && (
            <div className="rounded-lg border border-accent/40 bg-accent/5 px-3 py-2.5 text-xs text-fg">
              <p>
                Con el precio revisado hace menos de 6 horas, este producto está en <strong>Historias de hoy</strong>.
                Para el video, pídelo acá: va primero en la próxima pasada, sin esperar a que el plan lo elija.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Link
                  href="/admin/historias"
                  className={`${PRICE_BUTTON} min-h-9 border border-border bg-surface text-fg hover:border-accent`}
                >
                  Subir la historia
                </Link>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRequestVideo}
                  className={`${PRICE_BUTTON} min-h-9 border border-border bg-surface text-fg hover:border-accent`}
                >
                  <Clapperboard size={14} aria-hidden />
                  {pending === 'video' ? 'Pidiendo…' : 'Pedir el video de este producto'}
                </button>
              </div>
              {videoNotice && <p className="mt-2 text-muted">{videoNotice}</p>}
            </div>
          )}
        </div>
      )}

      <SocialKit product={product} siteUrl={siteUrl} onPublished={handlePublished} />

      {/* Lo que se usa poco va plegado: estado en redes del feed, editar, ocultar, eliminar y el link de
          afiliado. Arriba queda lo del día: precio de hoy, historia, video y kit. */}
      <details className="border-t border-border pt-3">
        <summary className="cursor-pointer text-xs font-medium text-muted hover:text-fg">
          Más opciones: editar, ocultar, eliminar, estado en redes y link de afiliado
        </summary>
        <div className="mt-3 flex flex-col gap-3">
          <div className="flex flex-col items-stretch gap-2 sm:max-w-sm">
          <div className="flex gap-1 rounded-lg border border-border bg-surface2 p-1">
            {RRSS_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                onClick={() => handleStatusChange(opt.value)}
                disabled={busy}
                className={`flex-1 rounded-md px-2 py-1.5 text-[11px] font-medium transition disabled:opacity-50 ${
                  status === opt.value ? 'bg-accent text-ink' : 'text-muted hover:text-fg'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            onClick={() => setEditing(true)}
            disabled={busy}
            className="flex items-center justify-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs text-muted transition hover:text-fg disabled:opacity-50"
          >
            <Pencil size={13} /> Editar
          </button>
          <button
            onClick={handleToggleHidden}
            disabled={busy}
            className={`flex items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-xs transition disabled:opacity-50 ${
              isHidden
                ? 'border-accent/40 text-accent hover:bg-accent/10'
                : 'border-border text-muted hover:text-red-400'
            }`}
          >
            {isHidden ? <Eye size={13} /> : <EyeOff size={13} />}
            {hideLabel}
          </button>
          {!isDeleted && (
            <button
              onClick={handleDelete}
              disabled={busy}
              className={`flex items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-xs transition disabled:opacity-50 ${
                confirmingDelete
                  ? 'border-red-500 bg-red-500/10 font-medium text-red-400'
                  : 'border-transparent text-muted hover:border-border hover:text-red-400'
              }`}
            >
              <Trash2 size={13} />
              {pending === 'eliminar' ? 'Eliminando…' : confirmingDelete ? 'Confirmar: eliminar' : 'Eliminar'}
            </button>
          )}
          {confirmingDelete && pending !== 'eliminar' && (
            <div className="flex flex-col gap-1 text-center">
              <p className="text-[11px] text-muted">Se ocultará del sitio y su link quedará guardado.</p>
              <button
                onClick={() => setConfirmingDelete(false)}
                className="text-[11px] text-muted hover:text-fg hover:underline"
              >
                Cancelar
              </button>
            </div>
          )}
        </div>
      <div className="flex flex-col gap-1.5">
        {/* Tres controles en fila dejaban el campo del link ilegible en un
            teléfono. Se apilan hasta sm, donde ya hay ancho de sobra. */}
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="url"
            value={affiliateUrl}
            onChange={(e) => {
              setAffiliateUrl(e.target.value);
              setLinkCheck({ status: 'idle' });
              setNotice(null);
            }}
            className="flex-1 rounded-md border border-border bg-surface2 px-3 py-2 text-xs text-fg focus:border-accent focus:outline-none"
          />
          <button
            onClick={handleVerifyLink}
            disabled={!affiliateUrl.trim() || busy}
            className="flex-1 rounded-md border border-border px-3 py-2 text-xs font-medium text-muted transition hover:text-fg disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none sm:shrink-0"
          >
            {pending === 'verificar' ? 'Verificando…' : 'Verificar'}
          </button>
          <button
            onClick={handleSaveLink}
            disabled={!affiliateUrl.trim() || affiliateUrl === product.affiliate_url || busy}
            className="flex-1 rounded-md bg-accent px-3 py-2 text-xs font-medium text-ink transition hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none sm:shrink-0"
          >
            {pending === 'publicar' ? 'Publicando…' : 'Guardar y publicar'}
          </button>
        </div>
        {linkCheck.status === 'ok' && (
          <p className="text-xs text-accent">✓ El link lleva a la ficha de este producto.</p>
        )}
        {linkCheck.status === 'otro_producto' && (
          <p className="text-xs text-red-400">
            ⚠ Este link lleva a otra ficha
            {linkCheck.featuredProductId ? ` (${linkCheck.featuredProductId})` : ''}. Genéralo desde la ficha
            de este producto.
          </p>
        )}
        {linkCheck.status === 'indeterminado' && (
          <p className="text-xs text-amber-400">
            No se pudo comprobar a qué ficha lleva: tu perfil de afiliado no está mostrando el producto (pasa
            cuando la ficha se queda sin vendedores). Puedes guardarlo igual.
          </p>
        )}
        {linkCheck.status === 'error' && (
          <p className="text-xs text-amber-400">No se pudo verificar ({linkCheck.message}).</p>
        )}
        {notice && <p className="text-xs text-accent">{notice}</p>}
        {error && <p className="text-xs text-red-400">{error}</p>}
      </div>
        </div>
      </details>

      <EditProductDrawer
        product={product}
        open={editing}
        onClose={() => setEditing(false)}
        onSaved={(patch) => setProduct((p) => ({ ...p, ...patch }))}
      />
    </div>
  );
}
