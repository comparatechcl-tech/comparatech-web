'use client';

import { useState } from 'react';
import { Check, Circle, Copy, Download } from 'lucide-react';
import { formatPrice } from '@/lib/content/captions';
import { STORY_NETWORKS, STORY_NETWORK_LABELS, type StoryNetwork } from '@/lib/social/story-networks';
import type { CatalogStoryCard } from '@/lib/social/store-catalog-stories';
import { markStoreStory, undoStoreStory } from './actions';

/**
 * Las historias de tiendas, pensadas para el teléfono: la imagen, "Guardar
 * imagen", "Copiar link" (el de Awin) y "Subida en" por red, que se toca de
 * nuevo para deshacer. Como en /admin/historias, la tarjeta no cambia de alto
 * al marcar: las de abajo no se corren bajo el dedo.
 *
 * La imagen es la dirección firmada de /social/tienda (misma dirección del
 * sitio: la política de seguridad la deja mostrar). Se carga a medida que
 * aparece en pantalla: cada una la dibuja el servidor.
 */

const BUTTON =
  'flex min-h-11 items-center justify-center gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm font-medium text-fg transition hover:border-accent/50 disabled:opacity-50';
const BUTTON_MARKED =
  'flex min-h-11 items-center justify-center gap-2 rounded-md border border-accent/60 bg-accent/10 px-3 py-2 text-sm font-medium text-accent transition disabled:opacity-50';

/** "samsung:AJ050TXJ2KH/EA|instagram" */
function markKey(card: CatalogStoryCard, network: StoryNetwork): string {
  return `${card.target}|${network}`;
}

/** Lo marcado al cargar la página. Puro. */
export function initialMarks(cards: readonly CatalogStoryCard[]): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const card of cards) for (const network of STORY_NETWORKS) if (card.marks[network]) out[markKey(card, network)] = true;
  return out;
}

export function StoreStoryList({ items, posted }: { items: CatalogStoryCard[]; posted: CatalogStoryCard[] }) {
  const [marks, setMarks] = useState<Record<string, boolean>>(() => initialMarks([...items, ...posted]));
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [broken, setBroken] = useState<Record<string, boolean>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});

  const note = (target: string, text: string | null) =>
    setNotes((all) => {
      const next = { ...all };
      if (text) next[target] = text;
      else delete next[target];
      return next;
    });

  const toggle = (card: CatalogStoryCard, network: StoryNetwork) => {
    const key = markKey(card, network);
    if (busy) return;
    const marked = Boolean(marks[key]);
    setBusy(key);
    note(card.target, null);
    void (async () => {
      try {
        const result = marked
          ? await undoStoreStory(card.store, card.merchantId, network)
          : await markStoreStory(card.store, card.merchantId, network, card.price);
        if (result.ok) setMarks((all) => ({ ...all, [key]: !marked }));
        else note(card.target, result.error);
      } catch {
        note(card.target, 'No se pudo guardar. Revisa la conexión y toca de nuevo.');
      } finally {
        setBusy(null);
      }
    })();
  };

  const copy = async (card: CatalogStoryCard) => {
    try {
      await navigator.clipboard.writeText(card.link);
      setCopied(card.target);
      note(card.target, null);
      setTimeout(() => setCopied((c) => (c === card.target ? null : c)), 2500);
    } catch {
      note(card.target, 'No se pudo copiar: mantén el dedo sobre el link de abajo y cópialo.');
    }
  };

  const render = (card: CatalogStoryCard) => {
    const image = card.image && !broken[card.target] ? card.image : null;
    return (
      <li key={card.target} className="flex gap-4 rounded-xl border border-border bg-surface p-3 sm:p-4">
        <div className="relative aspect-[9/16] w-28 shrink-0 self-start overflow-hidden rounded-md bg-bg sm:w-36">
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element -- JPG que dibuja el servidor en el momento.
            <img
              src={image}
              alt={`Historia de ${card.name}`}
              loading="lazy"
              className="h-full w-full object-cover"
              onError={() => setBroken((b) => ({ ...b, [card.target]: true }))}
            />
          ) : (
            <p className="flex h-full items-center justify-center p-2 text-center text-xs text-muted">
              {card.image ? 'No se pudo generar la imagen. Toca Actualizar.' : 'Ya no está a la venta o cambió de precio.'}
            </p>
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{card.storeName}</p>
            <p className="text-sm font-semibold leading-snug text-fg">{card.name}</p>
            {card.price > 0 && (
              <p className="mt-1 text-sm text-fg">
                <strong className="font-heading text-lg">{formatPrice(card.price)}</strong>
                {card.checkedLabel && <span className="ml-2 text-xs text-muted">Precio del {card.checkedLabel}</span>}
              </p>
            )}
            {card.commission > 0 && (
              <p className="mt-1 text-xs text-muted">Comisión aprox. {formatPrice(card.commission)} por venta.</p>
            )}
          </div>

          {card.link && (
            <div className="grid gap-2 sm:grid-cols-2">
              {image ? (
                <a href={image} download={card.fileName} className={BUTTON}>
                  <Download size={15} aria-hidden /> Guardar imagen
                </a>
              ) : (
                <button type="button" disabled className={BUTTON}>
                  <Download size={15} aria-hidden /> Guardar imagen
                </button>
              )}
              <button type="button" onClick={() => void copy(card)} className={BUTTON}>
                {copied === card.target ? <Check size={15} className="text-accent" aria-hidden /> : <Copy size={15} aria-hidden />}
                {copied === card.target ? 'Link copiado' : 'Copiar link'}
              </button>
            </div>
          )}

          <div role="group" aria-labelledby={`subida-${card.target}`}>
            <p id={`subida-${card.target}`} className="text-xs font-medium text-muted">
              Subida en:
            </p>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              {STORY_NETWORKS.map((network) => {
                const key = markKey(card, network);
                const marked = Boolean(marks[key]);
                return (
                  <button
                    key={network}
                    type="button"
                    aria-pressed={marked}
                    onClick={() => toggle(card, network)}
                    disabled={busy !== null}
                    className={marked ? BUTTON_MARKED : BUTTON}
                  >
                    {marked ? <Check size={15} className="shrink-0" aria-hidden /> : <Circle size={15} className="shrink-0 text-muted" aria-hidden />}
                    {busy === key ? 'Guardando…' : STORY_NETWORK_LABELS[network]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Completo y seleccionable: el respaldo si el teléfono no deja copiar con el botón. */}
          {card.link && (
            <p className="select-all break-all text-[11px] text-muted" aria-label="Link de afiliado">
              {card.link}
            </p>
          )}
          <p role="status" aria-live="polite" className="text-xs text-red-400">
            {notes[card.target] ?? ''}
          </p>
        </div>
      </li>
    );
  };

  return (
    <div className="mt-6 flex flex-col gap-6">
      {items.length > 0 ? (
        <section>
          <h2 className="font-heading text-lg font-semibold text-fg">Para subir</h2>
          <p className="mt-1 text-sm text-muted">Primero las que dejan más comisión.</p>
          <ul className="mt-3 flex flex-col gap-4">{items.map(render)}</ul>
        </section>
      ) : (
        <p className="rounded-xl border border-border bg-surface px-4 py-4 text-sm text-muted">
          <strong className="text-fg">Ya subiste todo lo que había.</strong> Vuelve más tarde.
        </p>
      )}

      {posted.length > 0 && (
        <section>
          <h2 className="font-heading text-lg font-semibold text-fg">Ya subidas (últimos 7 días)</h2>
          <p className="mt-1 text-sm text-muted">Para llevarlas a otra red o deshacer una marca.</p>
          <ul className="mt-3 flex flex-col gap-4">{posted.map(render)}</ul>
        </section>
      )}
    </div>
  );
}
