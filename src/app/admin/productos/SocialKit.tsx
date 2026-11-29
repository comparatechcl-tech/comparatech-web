'use client';

import { useState, useTransition } from 'react';
import { Check, Copy, Download, ImageIcon, Loader2, Send, Share2 } from 'lucide-react';
import { buyUrl } from '@/lib/outbound';
import { buildCaption, type CaptionChannel } from '@/lib/content/captions';
import { setRrssStatus, type SocialChannel } from './actions';
import type { AdminProduct } from './ProductAdminCard';

/**
 * Kit para redes de un producto: las tres imágenes listas para subir, los
 * textos (sin etiqueta "Publicidad": decisión del dueño, 11-10-2026) y, en el
 * teléfono, "Compartir historia": abre la hoja de compartir del sistema con la
 * imagen 9:16 y el texto, para subirla a Instagram, WhatsApp o Facebook sin
 * descargar nada (pedido del dueño, 29-11-2026).
 *
 * Se abre a pedido: cada vista previa la genera el servidor (baja la foto
 * de ML y dibuja la pieza), y 50 tarjetas abiertas a la vez serían 50 de
 * esas de golpe.
 */

const DOWNLOADS: { f: 'feed' | 'story' | 'pin'; label: string }[] = [
  { f: 'feed', label: 'Descargar imagen feed (4:5)' },
  { f: 'story', label: 'Descargar historia (9:16)' },
  { f: 'pin', label: 'Descargar pin (2:3)' },
];

const COPIES: { key: 'social' | 'chat'; channel: CaptionChannel; label: string }[] = [
  { key: 'social', channel: 'instagram', label: 'Copiar texto Instagram/TikTok' },
  { key: 'chat', channel: 'whatsapp', label: 'Copiar texto WhatsApp/Telegram' },
];

const CHANNELS: { value: SocialChannel; label: string }[] = [
  { value: 'instagram', label: 'Instagram' },
  { value: 'tiktok', label: 'TikTok' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'facebook', label: 'Facebook' },
];

export function SocialKit({
  product,
  siteUrl,
  onPublished,
}: {
  product: AdminProduct;
  siteUrl?: string;
  onPublished?: (channel: SocialChannel) => void;
}) {
  const [open, setOpen] = useState(false);
  const [previewState, setPreviewState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [copied, setCopied] = useState<'social' | 'chat' | null>(null);
  const [marking, setMarking] = useState<SocialChannel | null>(null);
  const [marked, setMarked] = useState<SocialChannel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [, startTransition] = useTransition();

  const kitUrl = (f: string, download = false) =>
    `/admin/kit/${product.id}?f=${f}${download ? '&dl=1' : ''}`;

  async function handleCopy(key: 'social' | 'chat', channel: CaptionChannel) {
    // La hora del clic: el gancho cambia por día y el texto lleva la hora
    // del precio, no la de la copia.
    const text = buildCaption(product, channel, {
      now: new Date(),
      siteUrl: siteUrl || window.location.origin,
      link: buyUrl(product),
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setError(null);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      setError('El navegador no dejó copiar. Intenta de nuevo.');
    }
  }

  /**
   * La hoja de compartir del sistema (Android, iPhone) con la historia 9:16 y
   * el texto. Si el navegador no comparte archivos (PC), lo dice y quedan las
   * descargas de abajo. Cerrar la hoja sin elegir nada no es un error.
   */
  async function handleShare() {
    setError(null);
    setSharing(true);
    try {
      const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
      if (typeof nav.share !== 'function') {
        setError('Este navegador no tiene "compartir": descarga la historia y súbela desde la app.');
        return;
      }
      const res = await fetch(kitUrl('story'));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const file = new File([await res.blob()], `comparatech-${product.slug}-historia.png`, { type: 'image/png' });
      const text = buildCaption(product, 'instagram', {
        now: new Date(),
        siteUrl: siteUrl || window.location.origin,
        link: buyUrl(product),
      });
      if (nav.canShare && !nav.canShare({ files: [file] })) {
        setError('Este navegador no comparte imágenes: descarga la historia y súbela desde la app.');
        return;
      }
      await nav.share({ files: [file], text });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setError('No se pudo compartir. Descarga la historia y súbela desde la app.');
    } finally {
      setSharing(false);
    }
  }

  function handleMark(channel: SocialChannel) {
    setMarking(channel);
    setError(null);
    startTransition(async () => {
      try {
        const result = await setRrssStatus(product.id, 'publicado', channel);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setMarked(channel);
        onPublished?.(channel);
      } catch {
        setError('No se pudo guardar. Revisa tu conexión.');
      } finally {
        setMarking(null);
      }
    });
  }

  if (!open) {
    return (
      <button
        onClick={() => {
          setOpen(true);
          setPreviewState('loading');
        }}
        className="flex items-center justify-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs text-muted transition hover:text-fg"
      >
        <ImageIcon size={13} /> Kit para redes
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface2 p-3 sm:flex-row">
      <div className="relative mx-auto aspect-[4/5] w-40 shrink-0 overflow-hidden rounded-md bg-bg sm:mx-0">
        {previewState === 'loading' && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Loader2 size={18} className="animate-spin text-muted" />
          </div>
        )}
        {previewState === 'error' ? (
          <p className="flex h-full items-center justify-center p-2 text-center text-[11px] text-muted">
            No se pudo generar la vista previa.
          </p>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- PNG generado por /admin/kit, sin optimizar a propósito.
          <img
            src={kitUrl('feed')}
            alt={`Vista previa del post de ${product.name}`}
            className={`h-full w-full object-contain transition ${previewState === 'ok' ? 'opacity-100' : 'opacity-0'}`}
            onLoad={() => setPreviewState('ok')}
            onError={() => setPreviewState('error')}
          />
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <button
          type="button"
          onClick={handleShare}
          disabled={sharing}
          className="flex min-h-10 items-center justify-center gap-1.5 rounded-md bg-accent px-3 py-2 text-xs font-semibold text-ink transition hover:bg-accent/90 disabled:opacity-60"
        >
          {sharing ? <Loader2 size={13} className="animate-spin" /> : <Share2 size={13} />}
          {sharing ? 'Preparando…' : 'Compartir historia (Instagram, WhatsApp, Facebook)'}
        </button>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {DOWNLOADS.map((d) => (
            <a
              key={d.f}
              href={kitUrl(d.f, true)}
              download
              className="flex items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-3 py-1.5 text-xs text-muted transition hover:text-fg"
            >
              <Download size={13} /> {d.label}
            </a>
          ))}
          {COPIES.map((c) => (
            <button
              key={c.key}
              onClick={() => handleCopy(c.key, c.channel)}
              className="flex items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-3 py-1.5 text-xs text-muted transition hover:text-fg"
            >
              {copied === c.key ? <Check size={13} className="text-accent" /> : <Copy size={13} />}
              {copied === c.key ? 'Copiado' : c.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="flex items-center gap-1 text-[11px] text-muted">
            <Send size={11} /> Marcar publicado en:
          </span>
          {CHANNELS.map((c) => (
            <button
              key={c.value}
              onClick={() => handleMark(c.value)}
              disabled={marking !== null}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                marked === c.value ? 'border-accent bg-accent/10 text-accent' : 'border-border text-muted hover:text-fg'
              }`}
            >
              {marking === c.value ? 'Guardando…' : marked === c.value ? `✓ ${c.label}` : c.label}
            </button>
          ))}
        </div>

        {error && <p className="text-xs text-red-400">{error}</p>}
        <button onClick={() => setOpen(false)} className="self-start text-[11px] text-muted hover:text-fg hover:underline">
          Cerrar kit
        </button>
      </div>
    </div>
  );
}
