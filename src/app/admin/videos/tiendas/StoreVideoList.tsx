'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { Check, Circle, Clapperboard, Copy, Download, Loader2, Share2 } from 'lucide-react';
import { formatPrice, type VideoTexts } from '@/lib/content/captions';
import type { StoreVideoCard } from '@/lib/social/store-videos';
import { canShareVideos } from '../gestures';
import { NETWORK_KEYS, NETWORK_LABELS } from '../texts';
import { browserEnv } from '../wiring';
import { buildStoreVideos, setStoreVideoMark } from './actions';

/**
 * Los videos de tiendas, pensados para el teléfono. Como en /admin/videos:
 * compartir son dos toques (el primero baja el video y el segundo abre las
 * apps, porque el teléfono solo lo permite dentro del toque), y lo que se baja
 * es la copia sin música, para ponerle una canción en la app.
 */

const SHAPE = 'flex min-h-11 items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm font-medium transition disabled:opacity-50';
const BUTTON = `${SHAPE} border-border bg-surface text-fg hover:border-accent/50`;
const BUTTON_MARKED = `${SHAPE} border-accent/60 bg-accent/10 text-accent`;

const TEXTS: readonly [keyof VideoTexts, string][] = [
  ['instagram', 'Instagram'],
  ['tiktok', 'TikTok'],
  ['facebook', 'Facebook'],
  ['youtubeTitle', 'YouTube: título'],
  ['youtubeDescription', 'YouTube: descripción'],
];

const BROWSER = browserEnv(globalThis);

export function StoreVideoList({ videos }: { videos: StoreVideoCard[] }) {
  return (
    <ul className="mt-6 flex flex-col gap-4">
      {videos.map((video) => (
        <Card key={video.target} video={video} />
      ))}
    </ul>
  );
}

function Card({ video }: { video: StoreVideoCard }) {
  const [marks, setMarks] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(NETWORK_KEYS.map((n) => [n, Boolean(video.marks[n])]))
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [manual, setManual] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [canShare, setCanShare] = useState(false);
  const file = useRef<File | null>(null);

  useEffect(() => {
    const probe = new File(['x'], 'video.mp4', { type: 'video/mp4' });
    setCanShare(canShareVideos(navigator, window.matchMedia('(pointer: coarse)').matches, probe));
  }, []);

  const url = video.silentUrl ?? video.videoUrl;

  const load = async (): Promise<File | null> => {
    if (file.current) return file.current;
    setLoading(true);
    setNote(null);
    const got = await BROWSER.fetchFile(url, video.fileName);
    setLoading(false);
    if (!got) {
      setNote({ text: 'No se pudo bajar el video. Revisa la conexión y toca de nuevo.', bad: true });
      return null;
    }
    file.current = got;
    setReady(true);
    return got;
  };

  const share = () => {
    if (!file.current) {
      void load().then((got) => {
        if (got) setNote({ text: 'Video listo. Copia primero el texto de la red y toca Compartir otra vez.', bad: false });
      });
      return;
    }
    // Sin esperar nada antes: el teléfono abre la hoja de compartir solo dentro del toque.
    BROWSER.share({ files: [file.current] }).catch((err: unknown) => {
      if ((err as { name?: string } | null)?.name === 'AbortError') return;
      setNote({ text: 'No se pudo abrir Compartir. Toca Guardar video y súbelo desde la app.', bad: true });
    });
  };

  const save = async () => {
    const got = await load();
    if (!got) return;
    const href = BROWSER.createObjectURL(got);
    BROWSER.download(href, video.fileName);
    BROWSER.later(() => BROWSER.revokeObjectURL(href), 60_000);
    setNote({ text: 'Video guardado. Búscalo en Descargas.', bad: false });
  };

  const copy = async (what: string, text: string) => {
    try {
      await BROWSER.writeText(text);
      setCopied(what);
      setManual(null);
      setNote(null);
      setTimeout(() => setCopied((c) => (c === what ? null : c)), 2500);
    } catch {
      setManual(text);
      setNote({ text: 'No se pudo copiar: mantén el dedo sobre el texto de abajo y cópialo.', bad: true });
    }
  };

  const toggle = async (network: (typeof NETWORK_KEYS)[number]) => {
    if (busy) return;
    const marked = marks[network];
    setBusy(network);
    setNote(null);
    try {
      const result = await setStoreVideoMark(video.store, video.merchantId, network, marked ? 'deshecha' : 'subida', video.price);
      if (result.ok) setMarks((all) => ({ ...all, [network]: !marked }));
      else setNote({ text: result.error, bad: true });
    } catch {
      setNote({ text: 'No se pudo guardar. Revisa la conexión y toca de nuevo.', bad: true });
    } finally {
      setBusy(null);
    }
  };

  const copyButton = (what: string, label: string, text: string, done: string) => (
    <button key={what} type="button" onClick={() => void copy(what, text)} className={BUTTON}>
      {copied === what ? <Check size={15} className="shrink-0 text-accent" aria-hidden /> : <Copy size={15} className="shrink-0" aria-hidden />}
      {copied === what ? done : label}
    </button>
  );

  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3 rounded-xl border border-border bg-surface p-3 sm:p-4">
      <div className="aspect-[9/16] w-36 self-start overflow-hidden rounded-md bg-bg sm:row-span-2 sm:w-44">
        <video
          controls
          playsInline
          preload="none"
          poster={video.coverUrl}
          src={url}
          aria-label={`Video de ${video.name}`}
          className="h-full w-full object-contain"
        />
      </div>

      <div className="min-w-0">
        <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{video.storeName}</p>
        <p className="text-sm font-semibold leading-snug text-fg">{video.name}</p>
        <p className="mt-1 text-sm text-fg">
          <strong className="font-heading text-lg">{formatPrice(video.price)}</strong>
        </p>
        {video.checkedLabel && (
          <p className="mt-1 text-xs text-muted">
            Es el precio que publica {video.storeName}, leído el {video.checkedLabel}.
          </p>
        )}
        {video.commission > 0 && <p className="mt-1 text-xs text-muted">Comisión aprox. {formatPrice(video.commission)} por venta.</p>}
        {video.silentUrl && <p className="mt-1 text-[11px] text-muted">Sin música, para agregarla tú.</p>}
      </div>

      <div className="col-span-2 flex min-w-0 flex-col gap-3 sm:col-span-1 sm:col-start-2">
        <div className="grid grid-cols-2 gap-2">
          {canShare && (
            <button
              type="button"
              onClick={share}
              disabled={loading}
              className="col-span-2 flex min-h-11 items-center justify-center gap-2 rounded-md bg-accent px-3 py-2 text-sm font-semibold text-ink transition hover:bg-accent/90 disabled:opacity-50"
            >
              {loading ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Share2 size={15} aria-hidden />}
              {loading ? 'Preparando el video…' : ready ? 'Listo: toca para compartir' : 'Compartir'}
            </button>
          )}
          <button type="button" onClick={() => void save()} disabled={loading} className={BUTTON}>
            {loading ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Download size={15} aria-hidden />}
            {loading ? 'Bajando…' : 'Guardar video'}
          </button>
          {copyButton('link', 'Copiar link', video.link, 'Link copiado')}
        </div>

        <div role="group" aria-label={`Copiar texto de ${video.name}`}>
          <p className="text-xs font-medium text-muted">Copiar texto para:</p>
          <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {TEXTS.map(([key, label]) => copyButton(key, label, video.texts[key], 'Copiado'))}
          </div>
        </div>

        <div role="group" aria-label={`Dónde subiste ${video.name}`}>
          <p className="text-xs font-medium text-muted">Subido en:</p>
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            {NETWORK_KEYS.map((network) => (
              <button
                key={network}
                type="button"
                aria-pressed={marks[network]}
                onClick={() => void toggle(network)}
                disabled={busy !== null}
                className={marks[network] ? BUTTON_MARKED : BUTTON}
              >
                {marks[network] ? <Check size={15} aria-hidden /> : <Circle size={15} className="text-muted" aria-hidden />}
                {busy === network ? 'Guardando…' : NETWORK_LABELS[network]}
              </button>
            ))}
          </div>
        </div>

        {manual && <p className="select-all whitespace-pre-wrap break-words rounded-md bg-bg p-2 text-xs text-fg">{manual}</p>}
        <p role="status" aria-live="polite" className={`text-xs ${note?.bad ? 'text-red-400' : 'text-accent'}`}>
          {note?.text ?? ''}
        </p>
      </div>
    </li>
  );
}

/** "Armar los que faltan ahora": sin esperar la próxima pasada. */
export function BuildStoreVideos({ pending }: { pending: number }) {
  const [running, start] = useTransition();
  const [asked, setAsked] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  const ask = () =>
    start(async () => {
      try {
        const result = await buildStoreVideos();
        if (!result.ok) setNote({ text: result.detalle ?? 'No se pudo pedir.', bad: true });
        else if (result.pedido) {
          setAsked(true);
          setNote({ text: 'Pedido hecho. Tardan entre 5 y 10 minutos; después toca Actualizar.', bad: false });
        } else if (result.motivo === 'prueba') setNote({ text: `Modo prueba: hay ${result.porArmar} por armar. No se pidió nada.`, bad: false });
        else setNote({ text: 'Ya están todos armados: toca Actualizar.', bad: false });
      } catch {
        setNote({ text: 'No se pudo pedir. Revisa la conexión y toca de nuevo.', bad: true });
      }
    });

  return (
    <div className="mt-4 rounded-xl border border-border bg-surface p-4">
      <p className="text-sm text-fg">
        {pending === 1 ? 'Falta 1 video por armar.' : `Faltan ${pending} videos por armar.`} Se arman solos durante el día; si no
        quieres esperar:
      </p>
      <button
        type="button"
        onClick={ask}
        disabled={running || asked}
        className="mt-3 inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-semibold text-ink transition hover:bg-accent/90 disabled:opacity-50"
      >
        {running ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Clapperboard size={16} aria-hidden />}
        Armar los que faltan ahora
      </button>
      {note && (
        <p role="status" className={`mt-2 text-sm ${note.bad ? 'text-red-400' : 'text-accent'}`}>
          {note.text}
        </p>
      )}
    </div>
  );
}
