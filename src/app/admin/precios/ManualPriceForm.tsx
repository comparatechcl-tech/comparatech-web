'use client';

import { useState, useTransition } from 'react';
import { Check, Loader2, Undo2 } from 'lucide-react';
import { formatCLP, formatDayMonth } from '@/lib/format';
import { markUnavailable, saveManualPrice, undoManualPrice, type SavePriceResult } from './actions';

/**
 * Los dos cuadros (precio de hoy y precio tachado) con sus botones: guardar,
 * "Ya no se vende" y deshacer. Es el mismo formulario en "Precios de hoy" y
 * en la tarjeta de cada producto (/admin/productos): guardar escribe igual
 * que la revisión automática, vuelve a armar el sitio y deja el producto
 * listo para la historia y el reel del día (lib/social: un precio revisado a
 * mano entra sin pedir descuento mientras tenga menos de 6 horas).
 *
 * Se usa desde el teléfono: un toque de más guarda lo que no se quería, por
 * eso lo guardado se puede deshacer aquí mismo.
 */

export type SavedPrice = Extract<SavePriceResult, { ok: true }>;

type Status =
  | { kind: 'idle' }
  | { kind: 'saved'; text: string }
  | { kind: 'gone'; retired: boolean }
  | { kind: 'undone'; text: string }
  | { kind: 'error'; text: string }
  | { kind: 'confirm'; text: string };

export const PRICE_BUTTON =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50';
const INPUT =
  'min-h-11 w-full rounded-md border border-border bg-surface2 px-3 text-base text-fg placeholder:text-muted focus:border-accent focus:outline-none';

const timeFmt = new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit' });

/** Lo escrito en un cuadro como número, para comparar los dos; 0 si está vacío o no es un monto. */
function amount(text: string): number {
  const digits = text.replace(/[^\d]/g, '');
  return digits ? Number(digits) : 0;
}

export function ManualPriceForm({
  productId,
  name,
  price,
  listPrice,
  undoableAtStart = false,
  locked = false,
  onSaved,
  onGone,
  onUndone,
  onDoneChange,
}: {
  productId: string;
  name: string;
  /** El precio guardado hoy en el sitio: el botón "Sigue igual" lo escribe. */
  price: number;
  /** El tachado guardado, de la última revisión (sirve de referencia, no se rellena solo). */
  listPrice: number | null;
  /** Ya se guardó a mano hoy: se puede deshacer desde el principio. */
  undoableAtStart?: boolean;
  /** Un momento sin responder después de guardar otra tarjeta (ver PriceList). */
  locked?: boolean;
  onSaved?: (result: SavedPrice) => void;
  onGone?: () => void;
  onUndone?: (result: { price: number; checkedAt: string | null }) => void;
  /** true mientras lo guardado (o "ya no se vende") está a la vista; false al deshacer. */
  onDoneChange?: (done: boolean) => void;
}) {
  // Parte vacío a propósito: con el precio guardado ya escrito, el de hoy terminaba en el cuadro del tachado.
  const [priceText, setPriceText] = useState('');
  const [listText, setListText] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [pending, startTransition] = useTransition();
  const [undoable, setUndoable] = useState(undoableAtStart);
  const done = status.kind === 'saved' || status.kind === 'gone';
  const busy = pending || locked;
  // Los dos cuadros al revés: el precio de hoy escrito abajo y el viejo arriba.
  const swapped = amount(listText) > 0 && amount(listText) < amount(priceText);

  function save(confirmed: boolean) {
    startTransition(async () => {
      try {
        const res = await saveManualPrice(productId, priceText, listText, confirmed);
        if (res.ok) {
          const parts = [`Guardado como precio de hoy a las ${timeFmt.format(new Date(res.checkedAt))}: ${formatCLP(res.price)}`];
          if (res.listPrice) parts.push(`tachado ${formatCLP(res.listPrice)}`);
          if (res.reactivated) parts.push('volvió al sitio');
          setStatus({ kind: 'saved', text: `${parts.join(', ')}.` });
          setUndoable(true);
          onDoneChange?.(true);
          onSaved?.(res);
        } else if ('confirm' in res) {
          setStatus({ kind: 'confirm', text: res.confirm });
        } else {
          setStatus({ kind: 'error', text: res.error });
        }
      } catch {
        setStatus({ kind: 'error', text: 'No se pudo guardar. Recarga la página (puede haber una versión nueva) e intenta de nuevo.' });
      }
    });
  }

  function gone() {
    startTransition(async () => {
      try {
        const res = await markUnavailable(productId);
        if (res.ok) {
          setStatus({ kind: 'gone', retired: res.retired });
          setUndoable(true);
          onDoneChange?.(true);
          onGone?.();
        } else {
          setStatus({ kind: 'error', text: res.error });
        }
      } catch {
        setStatus({ kind: 'error', text: 'No se pudo guardar. Recarga la página (puede haber una versión nueva) e intenta de nuevo.' });
      }
    });
  }

  /** Deja el producto como estaba antes del último guardado y vuelve a mostrar los cuadros. */
  function undo() {
    startTransition(async () => {
      try {
        const res = await undoManualPrice(productId);
        if (res.ok) {
          setPriceText('');
          setListText('');
          setUndoable(false);
          setStatus({
            kind: 'undone',
            text: `Deshecho: el sitio volvió a ${formatCLP(res.price)}${
              res.checkedAt ? `, del ${formatDayMonth(res.checkedAt)}` : ''
            }. Escribe el precio correcto y guarda de nuevo.`,
          });
          onDoneChange?.(false);
          onUndone?.({ price: res.price, checkedAt: res.checkedAt });
        } else {
          setStatus({ kind: 'error', text: res.error });
        }
      } catch {
        setStatus({ kind: 'error', text: 'No se pudo deshacer. Recarga la página (puede haber una versión nueva) e intenta de nuevo.' });
      }
    });
  }

  return (
    <div>
      {!done && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs text-muted">
              Precio de hoy (el número grande de la ficha)
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={priceText}
                onChange={(e) => setPriceText(e.target.value)}
                className={`${INPUT} mt-1`}
                placeholder="Escríbelo aquí"
                aria-label={`Precio de hoy de ${name}`}
              />
            </label>
            {/* Fuera de la etiqueta: tocarlo no debe abrir el teclado. */}
            <button
              type="button"
              onClick={() => setPriceText(String(price))}
              className="mt-1.5 inline-flex min-h-9 items-center rounded-md border border-border px-3 text-xs font-medium text-fg hover:border-accent"
            >
              Sigue igual: {formatCLP(price)}
            </button>
          </div>
          <label className="block text-xs text-muted">
            Precio tachado (el gris sobre el precio; vacío si no hay)
            <input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={listText}
              onChange={(e) => setListText(e.target.value)}
              placeholder={listPrice ? `Antes mostraba ${formatCLP(listPrice)}` : 'Vacío si no hay'}
              className={`${INPUT} mt-1`}
              aria-label={`Precio tachado de ${name}`}
            />
          </label>
        </div>
      )}

      {!done && swapped && (
        <div className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-400">
          <p>
            El precio tachado no puede ser menor que el de hoy. Si {formatCLP(amount(listText))} es lo que cuesta hoy, va
            en el primer cuadro.
          </p>
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              setPriceText(String(amount(listText)));
              setListText('');
              setStatus({ kind: 'idle' });
            }}
            className={`${PRICE_BUTTON} mt-2 bg-amber-400 text-ink`}
          >
            {formatCLP(amount(listText))} es el precio de hoy
          </button>
        </div>
      )}

      {status.kind === 'confirm' && (
        <div role="alert" className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-400">
          <p>{status.text}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={pending} onClick={() => save(true)} className={`${PRICE_BUTTON} bg-amber-400 text-ink`}>
              Sí, está bien: guardar
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => setStatus({ kind: 'idle' })}
              className={`${PRICE_BUTTON} border border-border text-fg`}
            >
              Corregir
            </button>
          </div>
        </div>
      )}
      {status.kind === 'error' && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {status.text}
        </p>
      )}
      {status.kind === 'saved' && (
        <p role="status" className="flex items-start gap-1.5 text-sm text-accent">
          <Check size={16} className="mt-0.5 shrink-0" aria-hidden /> {status.text}
        </p>
      )}
      {status.kind === 'gone' && (
        <p role="status" className="text-sm text-muted">
          {status.retired
            ? 'Anotado: ya no se vende. Como ya estaba en pausa, salió del sitio.'
            : 'Anotado: ya no se vende. Quedó en pausa en el sitio.'}
        </p>
      )}
      {status.kind === 'undone' && (
        <p role="status" className="mt-3 text-sm text-fg">
          {status.text}
        </p>
      )}

      {!done && status.kind !== 'confirm' && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy || swapped || amount(priceText) === 0}
            onClick={() => save(false)}
            className={`${PRICE_BUTTON} flex-1 bg-accent text-ink hover:bg-accent/90 sm:flex-none`}
          >
            {pending && <Loader2 size={16} className="animate-spin" aria-hidden />}
            Guardar precio de hoy
          </button>
          <button type="button" disabled={busy} onClick={gone} className={`${PRICE_BUTTON} border border-border text-muted hover:text-fg`}>
            Ya no se vende
          </button>
        </div>
      )}

      {undoable && status.kind !== 'confirm' && (
        <button
          type="button"
          disabled={pending}
          onClick={undo}
          className={`${PRICE_BUTTON} mt-3 w-full border border-border text-fg hover:border-accent sm:w-auto`}
        >
          {pending && done ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Undo2 size={16} aria-hidden />}
          {done ? 'Me equivoqué: deshacer y corregir' : 'Deshacer lo que guardé hoy'}
        </button>
      )}
    </div>
  );
}
