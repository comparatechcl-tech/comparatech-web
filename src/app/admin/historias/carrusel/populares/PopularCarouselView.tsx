'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { Check, Copy, Download, ExternalLink, Loader2, MousePointerClick, Share2, Store } from 'lucide-react';
import { formatDayMonth, weekClicksLabel } from '@/lib/format';
import { formatPrice } from '@/lib/content/captions';
import type { StoresCarousel } from '@/lib/social/carousel-stores';
import { safeMlUrl } from '@/lib/social/live-price';
import type { PopularCarousel } from '@/lib/social/carousel-popular';
import type { Note } from '../../gestures';
import { markCarouselPublished, undoCarouselPublished } from '../actions';
import { slidesOf, type CaptionNetwork, type CarouselEnv, type CarouselMark } from '../gestures';
import { MetaPublishPanel } from '../MetaPublishPanel';
import { createPopularCarouselGestures, type PopularCarouselGestures } from './gestures';

/**
 * El carrusel "Top 5, lo más popular", pensado para el teléfono: las láminas
 * se bajan a memoria de a una (cada una la dibuja el servidor) y "Compartir"
 * las manda todas juntas a Instagram con el texto ya copiado.
 *
 * A diferencia del carrusel de bajas (../CarouselView), no hay revisión en
 * vivo: las láminas no dicen ningún precio, así que nada se le pregunta a
 * Mercado Libre y nada se bloquea. Las miniaturas y "Guardar" usan la
 * dirección de cada lámina, nunca una dirección blob: (la política de
 * seguridad del sitio no deja mostrarlas).
 */

/** Lo marcado en esta sesión, por carrusel (la dirección de su portada): al volver con "atrás" no se pierde. */
const marks = new Map<string, CarouselMark>();

type FileState = 'cargando' | 'lista' | 'error';

const BUTTON =
  'flex min-h-11 items-center justify-center gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm font-medium text-fg transition hover:border-accent/50 disabled:opacity-50';

const BROWSER: CarouselEnv = {
  share: (data) => navigator.share(data),
  writeText: (text) => navigator.clipboard.writeText(text),
  now: () => Date.now(),
  later: (run, ms) => {
    setTimeout(run, ms);
  },
  download: (url, fileName) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  },
};

const timeFmt = new Intl.DateTimeFormat('es-CL', {
  timeZone: 'America/Santiago',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function PopularCarouselView({ carousel, metaReady = false }: { carousel: PopularCarousel | StoresCarousel; metaReady?: boolean }) {
  const kind = carousel.kind;
  const slides = slidesOf(carousel);
  const files = useRef(new Map<string, File>());
  const [fileState, setFileState] = useState<Record<string, FileState>>({});
  const [canShare, setCanShare] = useState<boolean | null>(null);
  const [copied, setCopied] = useState<CaptionNetwork | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [published, setPublished] = useState<CarouselMark | null>(() => marks.get(carousel.cover.image) ?? null);
  const [, startTransition] = useTransition();

  const [gestures] = useState<PopularCarouselGestures>(() =>
    createPopularCarouselGestures(
      BROWSER,
      {
        // Con su tipo: lo más popular se anota sin precio; el de tiendas, con el precio de cada lámina.
        mark: (items) => markCarouselPublished(items, kind),
        undo: (postIds) => undoCarouselPublished(postIds, kind),
      },
      {
        note: (next) => setNote(next),
        copied: (network) => setCopied(network),
        busy: (on) => setBusy(on),
        published: (mark) => {
          if (mark) marks.set(carousel.cover.image, mark);
          else marks.delete(carousel.cover.image);
          setPublished(mark);
        },
        run: (job) => startTransition(job),
      },
      { fileOf: (image) => files.current.get(image) },
      carousel
    )
  );

  useEffect(() => {
    // Solo con pantalla táctil: el computador también "comparte", pero su panel no llega a Instagram.
    const probe = new File([''], 'lamina.jpg', { type: 'image/jpeg' });
    setCanShare(typeof navigator.canShare === 'function' && navigator.canShare({ files: [probe, probe] }) && window.matchMedia('(pointer: coarse)').matches);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const store = files.current;
    (async () => {
      // De a una: cada lámina la dibuja el servidor en el momento.
      for (const slide of slidesOf(carousel)) {
        if (store.has(slide.image)) continue;
        let file: File | null = null;
        for (let attempt = 0; attempt < 2 && !file && !cancelled; attempt++) {
          try {
            const res = await fetch(slide.image);
            if (!res.ok) throw new Error(String(res.status));
            file = new File([await res.blob()], slide.fileName, { type: 'image/jpeg' });
          } catch {
            /* se intenta una vez más */
          }
        }
        if (cancelled) return;
        if (!file) {
          setFileState((s) => ({ ...s, [slide.image]: 'error' }));
          continue;
        }
        store.set(slide.image, file);
        setFileState((s) => ({ ...s, [slide.image]: 'lista' }));
      }
    })();
    return () => {
      cancelled = true;
      store.clear();
    };
  }, [carousel]);

  const ready = slides.filter((slide) => fileState[slide.image] === 'lista').length;
  const failed = slides.some((slide) => fileState[slide.image] === 'error');
  const allReady = ready === slides.length;

  return (
    <div className="mt-6 flex flex-col gap-6">
      {canShare === false && (
        <p className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted">
          El botón <strong className="text-fg">Compartir</strong> aparece en el teléfono, con Chrome o Safari. Si no lo ves,
          guarda las imágenes y copia el texto.
        </p>
      )}

      {/* Sin precio no hay nada que revisar: se puede publicar apenas carga. */}
      <MetaPublishPanel
        metaReady={metaReady}
        slides={slides.map((slide) => slide.image)}
        ready
        blocked={null}
        alreadyMarked={published !== null}
        onMarked={(mark) => {
          marks.set(carousel.cover.image, mark);
          setPublished(mark);
        }}
      />

      <section className="rounded-xl border border-border bg-surface p-3 sm:p-4">
        <div className="grid gap-2 sm:grid-cols-2">
          {canShare !== false && (
            <button
              type="button"
              onClick={() => gestures.share()}
              disabled={!allReady || canShare === null}
              className="flex min-h-11 items-center justify-center gap-2 rounded-md bg-accent px-3 py-2 text-sm font-semibold text-ink transition hover:bg-accent/90 disabled:opacity-50 sm:col-span-2"
            >
              <Share2 size={15} aria-hidden />
              {allReady
                ? `Compartir las ${slides.length} imágenes`
                : failed
                  ? 'Falta una imagen: toca Actualizar'
                  : `Preparando las imágenes (${ready} de ${slides.length})…`}
            </button>
          )}
          <button type="button" onClick={() => void gestures.copy('instagram')} className={BUTTON}>
            {copied === 'instagram' ? <Check size={15} className="text-accent" aria-hidden /> : <Copy size={15} aria-hidden />}
            {copied === 'instagram' ? 'Texto copiado' : 'Copiar texto (Instagram)'}
          </button>
          <button type="button" onClick={() => void gestures.copy('facebook')} className={BUTTON}>
            {copied === 'facebook' ? <Check size={15} className="text-accent" aria-hidden /> : <Copy size={15} aria-hidden />}
            {copied === 'facebook' ? 'Texto copiado' : 'Copiar texto (Facebook)'}
          </button>
          <button type="button" onClick={() => gestures.saveAll()} disabled={!allReady} className={BUTTON}>
            <Download size={15} aria-hidden /> Guardar las {slides.length} imágenes
          </button>
          {published ? (
            <button type="button" onClick={() => gestures.undo(published)} disabled={busy} className={`${BUTTON} border-accent/50 text-accent`}>
              <Check size={15} aria-hidden /> {busy ? 'Deshaciendo…' : 'Publicado · Deshacer'}
            </button>
          ) : (
            <button type="button" onClick={() => gestures.mark()} disabled={busy} className={BUTTON}>
              {busy ? 'Guardando…' : 'Ya lo publiqué'}
            </button>
          )}
        </div>
        <p role="status" aria-live="polite" className={`mt-2 text-sm ${note?.tone === 'warn' ? 'font-medium text-amber-400' : 'text-red-400'}`}>
          {note?.text ?? ''}
        </p>
        {published && (
          <p className="mt-1 text-xs text-muted">
            Marcado como publicado el {formatDayMonth(published.postedAt)} a las {timeFmt.format(new Date(published.postedAt))}.
          </p>
        )}
      </section>

      <section>
        <h2 className="font-heading text-lg font-semibold text-fg">Las {slides.length} imágenes, en orden</h2>
        <ol className="mt-3 flex gap-3 overflow-x-auto pb-2">
          {slides.map((slide, i) => {
            const state = fileState[slide.image];
            const label = i === 0 ? 'Portada' : i === slides.length - 1 ? 'Cierre' : `#${i}`;
            return (
              <li key={slide.image} className="flex w-36 shrink-0 flex-col gap-1.5">
                <div className="relative aspect-[4/5] w-36 overflow-hidden rounded-md bg-bg">
                  {state === 'lista' ? (
                    // eslint-disable-next-line @next/next/no-img-element -- JPG ya descargado: sale del caché del navegador.
                    <img src={slide.image} alt={label} className="h-full w-full object-cover" />
                  ) : state === 'error' ? (
                    <p className="flex h-full items-center justify-center p-2 text-center text-xs text-muted">No se pudo generar. Toca Actualizar.</p>
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <Loader2 size={18} className="animate-spin text-muted" aria-label="Preparando la imagen" />
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-between text-xs text-muted">
                  <span>
                    {i + 1}. {label}
                  </span>
                  {state === 'lista' ? (
                    <a href={slide.image} download={slide.fileName} className="inline-flex min-h-11 items-center gap-1 px-1 text-accent">
                      <Download size={13} aria-hidden /> Guardar
                    </a>
                  ) : (
                    <button type="button" disabled className="inline-flex min-h-11 items-center gap-1 px-1 disabled:opacity-50">
                      <Download size={13} aria-hidden /> Guardar
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <section>
        <h2 className="font-heading text-lg font-semibold text-fg">Los productos</h2>
        <ul className="mt-3 flex flex-col gap-3">
          {carousel.kind === 'tiendas'
            ? carousel.entries.map((entry) => (
                <li key={entry.id} className="rounded-xl border border-border bg-surface p-3 sm:p-4">
                  {entry.brand && <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{entry.brand}</p>}
                  <p className="text-sm font-semibold leading-snug text-fg">
                    #{entry.rank} · {entry.name}
                  </p>
                  <p className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                    <Store size={13} className="shrink-0" aria-hidden /> {formatPrice(entry.price)} en {entry.storeName}, leído el{' '}
                    {formatDayMonth(entry.checkedAt)} a las {timeFmt.format(new Date(entry.checkedAt))}
                  </p>
                  {/* La ficha de la tienda sin el link de afiliado: mirar no cuenta como clic. */}
                  <a href={entry.storeUrl} target="_blank" rel="noopener noreferrer" className={`${BUTTON} mt-2 w-full sm:inline-flex sm:w-auto`}>
                    <ExternalLink size={15} className="shrink-0" aria-hidden /> Ver en {entry.storeName}
                  </a>
                </li>
              ))
            : carousel.entries.map((entry) => {
            const mlUrl = safeMlUrl(entry.mlUrl);
            return (
              <li key={entry.id} className="rounded-xl border border-border bg-surface p-3 sm:p-4">
                {entry.brand && <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{entry.brand}</p>}
                <p className="text-sm font-semibold leading-snug text-fg">
                  #{entry.rank} · {entry.name}
                </p>
                <p className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                  <MousePointerClick size={13} className="shrink-0" aria-hidden /> {weekClicksLabel(entry.clicks)}
                </p>
                {/* Un enlace común a la ficha, sin el link de afiliado: mirar no cuenta como clic. */}
                {mlUrl && (
                  <a href={mlUrl} target="_blank" rel="noopener noreferrer" className={`${BUTTON} mt-2 w-full sm:inline-flex sm:w-auto`}>
                    <ExternalLink size={15} className="shrink-0" aria-hidden /> Ver en Mercado Libre
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-heading text-lg font-semibold text-fg">Los textos</h2>
        {(['instagram', 'facebook'] as const).map((network) => (
          <details key={network} className="rounded-xl border border-border bg-surface px-4 py-3">
            <summary className="cursor-pointer text-sm font-medium text-fg">Texto para {network === 'instagram' ? 'Instagram' : 'Facebook'}</summary>
            {/* Completo y seleccionable: el respaldo si el teléfono no deja copiar con el botón. */}
            <pre className="mt-2 select-all whitespace-pre-wrap break-words font-sans text-xs text-muted">{carousel.captions[network]}</pre>
          </details>
        ))}
      </section>
    </div>
  );
}
