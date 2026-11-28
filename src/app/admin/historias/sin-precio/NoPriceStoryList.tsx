'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { AlertTriangle, Check, Circle, Copy, Download, ExternalLink, Loader2, MousePointerClick, Share2 } from 'lucide-react';
import { formatDayMonth } from '@/lib/format';
import { safeMlUrl } from '@/lib/social/live-price';
import type { NoPriceStoryItem, PostedNoPriceStory } from '@/lib/social/no-price-stories';
import {
  STORY_NETWORKS,
  STORY_NETWORK_LABELS,
  anyMarked,
  storyMissingLine,
  type StoryMarks,
  type StoryNetwork,
} from '@/lib/social/story-networks';
import { markNoPriceStoryPublished, undoStoryPublished } from '../actions';
import { busyKey, type Note, type StoryEnv } from '../gestures';
import { createNoPriceStoryGestures, type NoPriceGestures } from './gestures';

/**
 * Las historias sin precio ("¿A cuánto está hoy?"), pensadas para el
 * teléfono: compartir la imagen a Instagram con el link ya copiado, guardarla,
 * mirar la ficha y marcar en qué red se subió.
 *
 * A diferencia de Historias (../StoryList), no hay revisión en vivo: la
 * imagen no dice ningún precio, así que nada se le pregunta a Mercado Libre y
 * Compartir y Guardar no se bloquean. Las imágenes se bajan de a una a la
 * memoria (cada una la dibuja el servidor), porque el teléfono solo comparte
 * un archivo que ya está listo cuando se toca el botón. La miniatura y
 * "Guardar imagen" usan la dirección de la pieza, nunca una dirección blob:
 * (la política de seguridad del sitio no deja mostrarlas).
 */

export type FileState = 'cargando' | 'lista' | 'error';

/**
 * Lo marcado y desmarcado en esta sesión ("dirección de la pieza|red" → id de
 * la marca, o null si se deshizo). Fuera del componente, como en Historias: al
 * volver con "atrás" Next muestra la misma lista sin pedirla de nuevo.
 */
const marks = new Map<string, number | null>();

const BUTTON =
  'flex min-h-11 items-center justify-center gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm font-medium text-fg transition hover:border-accent/50 disabled:opacity-50';
const BUTTON_MARKED =
  'flex min-h-11 items-center justify-center gap-2 rounded-md border border-accent/60 bg-accent/10 px-3 py-2 text-sm font-medium text-accent transition disabled:opacity-50';

const timeFmt = new Intl.DateTimeFormat('es-CL', {
  timeZone: 'America/Santiago',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** El navegador de verdad. Nada se lee de él hasta que hay un toque: este módulo también se carga en el servidor. */
const BROWSER: StoryEnv = {
  share: (data) => navigator.share(data),
  writeText: (text) => navigator.clipboard.writeText(text),
  now: () => Date.now(),
  later: (run, ms) => {
    setTimeout(run, ms);
  },
};

/** "12 clics esta semana". Puro. */
export function clicksLine(clicks: number): string {
  return `${clicks.toLocaleString('es-CL')} ${clicks === 1 ? 'clic' : 'clics'} esta semana`;
}

/** Lo marcado de una tarjeta: lo que trajo la página, con los cambios de esta visita encima. Puro. */
export function noPriceCardMarks(item: { id: string }, base: StoryMarks, changes: Record<string, number | null>): StoryMarks {
  const out: StoryMarks = {};
  for (const network of STORY_NETWORKS) {
    const key = `${item.id}|${network}`;
    const value = key in changes ? changes[key] : base[network];
    if (value) out[network] = value;
  }
  return out;
}

/** Quita una entrada de un estado por llave, sin crear otro objeto si no estaba. Puro. */
function without<T>(all: Record<string, T>, key: string): Record<string, T> {
  if (!(key in all)) return all;
  const rest = { ...all };
  delete rest[key];
  return rest;
}

export interface NoPriceCardProps {
  item: NoPriceStoryItem | PostedNoPriceStory;
  /** Una historia para subir o una ya subida (para llevarla a otras redes). */
  kind: 'offer' | 'posted';
  cardKey: string;
  fileState: FileState | undefined;
  /** null hasta saber si este aparato puede compartir archivos. */
  canShare: boolean | null;
  copied: string | null;
  /** El botón (tarjeta y red) cuya marca está viajando al servidor, de cualquier tarjeta. */
  busy: string | null;
  note: Note | undefined;
  marks: StoryMarks;
  gestures: NoPriceGestures;
}

/** Una tarjeta. Sin estado propio: dibuja lo que recibe y cada botón llama a su regla. */
export function NoPriceCard({ item, kind, cardKey, fileState, canShare, copied, busy, note, marks: cardMarks, gestures }: NoPriceCardProps) {
  const posted = kind === 'posted' ? (item as PostedNoPriceStory) : null;
  // Ya subida y sin venta: la historia sigue en Instagram, pero no hay imagen que dar.
  const gone = posted?.onSale === false;
  const state: FileState = gone ? 'error' : (fileState ?? 'cargando');
  const done = kind === 'offer' && anyMarked(cardMarks);
  const missing = gone ? null : storyMissingLine(cardMarks);
  const mlUrl = safeMlUrl(item.mlUrl);

  return (
    <li className="flex gap-4 rounded-xl border border-border bg-surface p-3 sm:p-4">
      <div className={`relative aspect-[9/16] w-28 shrink-0 self-start overflow-hidden rounded-md bg-bg sm:w-36 ${done ? 'opacity-60' : ''}`}>
        {state === 'lista' ? (
          // eslint-disable-next-line @next/next/no-img-element -- JPG ya descargado: sale del caché del navegador.
          <img src={item.image} alt={`Historia de ${item.name}`} className="h-full w-full object-cover" />
        ) : state === 'error' ? (
          <p className="flex h-full items-center justify-center p-2 text-center text-xs text-muted">
            {gone ? 'Ya no está a la venta.' : 'No se pudo generar la imagen. Toca Actualizar.'}
          </p>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center">
            <Loader2 size={18} className="animate-spin text-muted" aria-label="Preparando la imagen" />
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div>
          {item.brand && <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{item.brand}</p>}
          <p className="text-sm font-semibold leading-snug text-fg">{item.name}</p>
          {item.clicks !== null && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted">
              <MousePointerClick size={13} className="shrink-0" aria-hidden /> {clicksLine(item.clicks)}
            </p>
          )}
          {posted && (
            <p className="mt-2 text-xs text-muted">
              Marcada el {formatDayMonth(posted.postedAt)} a las {timeFmt.format(new Date(posted.postedAt))}.
            </p>
          )}
          {gone && (
            <p className="mt-2 flex items-start gap-1.5 rounded-md border border-red-500/40 bg-red-500/10 px-2 py-1.5 text-xs font-semibold text-red-400">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
              <span>Ya no está a la venta en el sitio: borra esta historia de Instagram y TikTok.</span>
            </p>
          )}
          {/* Un enlace común a la ficha, sin el link de afiliado: mirar no cuenta como clic. */}
          {mlUrl && (
            <a href={mlUrl} target="_blank" rel="noopener noreferrer" className={`${BUTTON} mt-2 w-full sm:inline-flex sm:w-auto`}>
              <ExternalLink size={15} className="shrink-0" aria-hidden /> Ver en Mercado Libre
            </a>
          )}
        </div>

        {/* La misma grilla antes y después de marcar: si la tarjeta cambiara de alto, las de abajo se correrían bajo el dedo. */}
        {!gone && (
          <div className="grid gap-2 sm:grid-cols-2">
            {canShare && (
              <button
                type="button"
                onClick={() => gestures.share(cardKey, item)}
                disabled={state !== 'lista'}
                className="flex min-h-11 items-center justify-center gap-2 rounded-md bg-accent px-3 py-2 text-sm font-semibold text-ink transition hover:bg-accent/90 disabled:opacity-50 sm:col-span-2"
              >
                <Share2 size={15} aria-hidden /> {state === 'lista' ? 'Compartir' : state === 'error' ? 'Sin imagen' : 'Preparando…'}
              </button>
            )}
            <button type="button" onClick={() => void gestures.copyLink(cardKey, item)} className={BUTTON}>
              {copied === cardKey ? <Check size={15} className="text-accent" aria-hidden /> : <Copy size={15} aria-hidden />}
              {copied === cardKey ? 'Link copiado' : 'Copiar link'}
            </button>
            {state === 'lista' ? (
              <a href={item.image} download={item.fileName} className={BUTTON}>
                <Download size={15} aria-hidden /> Guardar imagen
              </a>
            ) : (
              <button type="button" disabled className={BUTTON}>
                <Download size={15} aria-hidden /> Guardar imagen
              </button>
            )}
          </div>
        )}

        {!gone || anyMarked(cardMarks) ? (
          <div role="group" aria-labelledby={`subida-${cardKey}`}>
            <p id={`subida-${cardKey}`} className="text-xs font-medium text-muted">
              Subida en:
            </p>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              {STORY_NETWORKS.map((network: StoryNetwork) => {
                const postId = cardMarks[network];
                const marked = Boolean(postId);
                return (
                  <button
                    key={network}
                    type="button"
                    aria-pressed={marked}
                    onClick={() => gestures.toggle(cardKey, item, network, postId)}
                    // Lo que ya no se vende no se marca (la acción lo rechaza); sí se puede deshacer.
                    disabled={busy !== null || (gone && !marked)}
                    className={marked ? BUTTON_MARKED : BUTTON}
                  >
                    {marked ? <Check size={15} className="shrink-0" aria-hidden /> : <Circle size={15} className="shrink-0 text-muted" aria-hidden />}
                    {busy === busyKey(cardKey, network) ? 'Guardando…' : STORY_NETWORK_LABELS[network]}
                  </button>
                );
              })}
            </div>
            {missing && <p className="mt-1.5 text-xs font-semibold text-amber-300">{missing}</p>}
          </div>
        ) : null}

        {/* Completo y seleccionable: es el respaldo si el teléfono no deja copiar con el botón. */}
        {!gone && (
          <p className="select-all break-all text-[11px] text-muted" aria-label="Link de afiliado">
            {item.link}
          </p>
        )}
        <p role="status" aria-live="polite" className={`text-xs ${note?.tone === 'warn' ? 'font-medium text-amber-400' : 'text-red-400'}`}>
          {note?.text ?? ''}
        </p>
      </div>
    </li>
  );
}

export function NoPriceStoryList({ items: initial, posted: initialPosted }: { items: NoPriceStoryItem[]; posted: PostedNoPriceStory[] }) {
  // Copias locales: la lista no cambia sola mientras se trabaja con ella. Para traer otra está "Actualizar".
  const [items] = useState(initial);
  const [posted, setPosted] = useState(initialPosted);
  const files = useRef(new Map<string, File>());
  const [fileState, setFileState] = useState<Record<string, FileState>>({});
  const [canShare, setCanShare] = useState<boolean | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  /** Lo marcado o desmarcado en esta visita: "producto|red" → id de la marca, o null si se deshizo. */
  const [changes, setChanges] = useState<Record<string, number | null>>(() => {
    const known: Record<string, number | null> = {};
    for (const item of [...initial, ...initialPosted]) {
      for (const network of STORY_NETWORKS) {
        const key = `${item.image}|${network}`;
        if (marks.has(key)) known[`${item.id}|${network}`] = marks.get(key) ?? null;
      }
    }
    return known;
  });
  /** Lo mismo, al día dentro de un toque (el estado llega en el dibujo siguiente). */
  const changesNow = useRef(changes);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, Note>>({});
  const [, startTransition] = useTransition();

  // Las reglas se arman una vez por lista: guardan los candados de doble toque.
  const [gestures] = useState(() =>
    createNoPriceStoryGestures(
      BROWSER,
      { mark: markNoPriceStoryPublished, undo: undoStoryPublished },
      {
        note: (key, note) => setNotes((n) => (note ? { ...n, [key]: note } : without(n, key))),
        copied: (key, on) => setCopied((c) => (on ? key : c === key ? null : c)),
        busy: (key) => setBusy(key),
        marked: (item, network, postId) => {
          marks.set(`${item.image}|${network}`, postId);
          const next = { ...changesNow.current, [`${item.id}|${network}`]: postId };
          changesNow.current = next;
          setChanges(next);
          // Una ya subida que quedó sin ninguna red ("no la publiqué") sale de la lista.
          if (postId === null) {
            setPosted((list) => list.filter((p) => p.id !== item.id || anyMarked(noPriceCardMarks(p, p.marks ?? {}, next))));
          }
        },
        run: (job) => startTransition(job),
      },
      { fileOf: (image) => files.current.get(image) }
    )
  );

  useEffect(() => {
    // Solo con pantalla táctil: el computador también "comparte" archivos, pero su panel no llega a Instagram.
    const probe = new File([''], 'historia.jpg', { type: 'image/jpeg' });
    setCanShare(typeof navigator.canShare === 'function' && navigator.canShare({ files: [probe] }) && window.matchMedia('(pointer: coarse)').matches);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const store = files.current;
    (async () => {
      // Primero las que se vienen a subir; después lo ya subido que sigue a la venta.
      for (const item of [...items, ...initialPosted.filter((story) => story.onSale)]) {
        if (store.has(item.image)) continue;
        let file: File | null = null;
        // Dos intentos: en el teléfono una descarga se corta fácil al pasar a otra app.
        for (let attempt = 0; attempt < 2 && !file && !cancelled; attempt++) {
          try {
            const res = await fetch(item.image);
            if (!res.ok) throw new Error(String(res.status));
            file = new File([await res.blob()], item.fileName, { type: 'image/jpeg' });
          } catch {
            /* se intenta una vez más */
          }
        }
        if (cancelled) return;
        if (!file) {
          setFileState((s) => ({ ...s, [item.image]: 'error' }));
          continue;
        }
        store.set(item.image, file);
        setFileState((s) => ({ ...s, [item.image]: 'lista' }));
      }
    })();
    return () => {
      cancelled = true;
      store.clear();
    };
  }, [items, initialPosted]);

  const card = (item: NoPriceStoryItem | PostedNoPriceStory, kind: 'offer' | 'posted') => {
    const key = kind === 'offer' ? item.id : `publicada-${item.id}`;
    const base = kind === 'posted' ? ((item as PostedNoPriceStory).marks ?? {}) : {};
    return (
      <NoPriceCard
        key={key}
        item={item}
        kind={kind}
        cardKey={key}
        fileState={fileState[item.image]}
        canShare={canShare}
        copied={copied}
        busy={busy}
        note={notes[key]}
        marks={noPriceCardMarks(item, base, changes)}
        gestures={gestures}
      />
    );
  };

  return (
    <div className="mt-6 flex flex-col gap-6">
      {canShare === false && (
        <p className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted">
          El botón <strong className="text-fg">Compartir</strong> aparece en el teléfono, con Safari o Chrome. Si no lo ves,
          guarda la imagen y copia el link.
        </p>
      )}

      {items.length > 0 && (
        <section>
          {posted.length > 0 && <h2 className="font-heading text-lg font-semibold text-fg">Para subir</h2>}
          <ul className={`flex flex-col gap-4 ${posted.length > 0 ? 'mt-3' : ''}`}>{items.map((item) => card(item, 'offer'))}</ul>
        </section>
      )}

      {posted.length > 0 && (
        <section>
          <h2 className="font-heading text-lg font-semibold text-fg">Ya publicadas (últimas 24 horas)</h2>
          <p className="mt-1 text-sm text-muted">
            Para llevarlas a otra red: comparte la misma imagen y pega el link. Si una dice en rojo que ya no está a la
            venta, borra esa historia.
          </p>
          <ul className="mt-3 flex flex-col gap-4">{posted.map((item) => card(item, 'posted'))}</ul>
        </section>
      )}
    </div>
  );
}
