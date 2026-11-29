'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ExternalLink } from 'lucide-react';
import { formatCLP, formatDayMonth } from '@/lib/format';
import { refreshKnown } from './keep-in-place';
import { ManualPriceForm, PRICE_BUTTON } from './ManualPriceForm';

/**
 * La lista de "Precios de hoy": una tarjeta por producto, con el link limpio a
 * su ficha, el precio guardado y los dos cuadros (precio y precio tachado).
 * Cada tarjeta guarda por separado: se puede dejar a medias y seguir otro día.
 *
 * Se usa desde el teléfono, y ahí un toque de más guarda lo que no se quería:
 * por eso lo guardado se puede deshacer en la misma tarjeta, y después de
 * guardar una los botones de las demás quedan un momento sin responder (la
 * tarjeta se achica y la de abajo sube justo bajo el dedo).
 */

export interface PriceItem {
  id: string;
  name: string;
  brand: string | null;
  image: string;
  price: number;
  /** El precio tachado guardado, de la última revisión (sirve de referencia, no se rellena solo). */
  listPrice: number | null;
  checkedAt: string | null;
  /** El precio ya es de hoy (revisado en las últimas 12 horas). */
  today: boolean;
  /** El precio de hoy lo guardó una persona en esta pestaña: se puede deshacer. */
  manualToday: boolean;
  /** A la venta en el sitio; false si está en pausa. */
  active: boolean;
  /** Si está en pausa: por qué y qué hacer (lib/manual-price: pausedNote). */
  pausedNote?: string | null;
  clicks: number;
  /** Comisión estimada de una venta al precio guardado, en pesos (lib/commission). */
  commission: number;
  /** La ficha en Mercado Libre, sin parámetros de afiliado: mirar no cuenta como clic. */
  mlUrl: string;
}

/** Cuánto quedan sin responder los botones de las otras tarjetas después de guardar una. */
const LOCK_MS = 1500;

function PriceCard({ item, locked, onDone }: { item: PriceItem; locked: boolean; onDone: () => void }) {
  const router = useRouter();
  const [done, setDone] = useState(false);

  return (
    <li className={`rounded-xl border border-border bg-surface p-3 sm:p-4 ${done ? 'opacity-80' : ''}`}>
      <div className="flex gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- miniatura del admin: no pasa por el optimizador. */}
        <img src={item.image} alt="" className="h-16 w-16 shrink-0 rounded-md bg-white object-contain" loading="lazy" />
        <div className="min-w-0 flex-1">
          {item.brand && <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{item.brand}</p>}
          <p className="text-sm font-semibold leading-snug text-fg">{item.name}</p>
          <p className="mt-1 text-xs text-muted">
            Guardado: <strong className="text-fg">{formatCLP(item.price)}</strong>
            {item.checkedAt ? (item.today ? ' · revisado hoy' : ` · del ${formatDayMonth(item.checkedAt)}`) : ' · sin fecha'}
            {' · '}
            {item.clicks} {item.clicks === 1 ? 'clic' : 'clics'} en 30 días
            {item.commission > 0 && <> · comisión aprox. {formatCLP(item.commission)} por venta</>}
            {!item.active && <span className="text-amber-400"> · en pausa</span>}
          </p>
          {item.pausedNote && <p className="mt-1 text-xs leading-snug text-amber-400">{item.pausedNote}</p>}
        </div>
      </div>

      <a
        href={item.mlUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={`${PRICE_BUTTON} mt-3 w-full border border-border text-fg hover:border-accent sm:w-auto`}
      >
        <ExternalLink size={15} className="shrink-0" aria-hidden /> Ver en Mercado Libre
      </a>
      {item.active && !done && (
        // Mercado Libre ya no dice por la API si una ficha tiene vendedor: el único aviso es lo que ve el dueño.
        <p className="mt-1.5 text-xs leading-snug text-muted">
          Si la ficha no muestra un precio (solo &quot;Productos relacionados&quot;), hoy nadie lo vende ahí: toca{' '}
          <strong className="text-fg">Ya no se vende</strong>.
        </p>
      )}

      <div className="mt-3">
        <ManualPriceForm
          productId={item.id}
          name={item.name}
          price={item.price}
          listPrice={item.listPrice}
          undoableAtStart={item.manualToday}
          locked={locked}
          onSaved={onDone}
          onGone={onDone}
          onDoneChange={setDone}
          // El encabezado de la tarjeta se arma en el servidor: al deshacer se vuelve a leer.
          onUndone={() => router.refresh()}
        />
      </div>
    </li>
  );
}

export function PriceList({
  items,
  reviewedItems = [],
  reviewedTitle = 'Ya revisados',
  emptyText,
}: {
  /** Lo que falta revisar, en orden. */
  items: PriceItem[];
  /** Lo ya revisado hace poco: va aparte, al final, para poder deshacerlo. */
  reviewedItems?: PriceItem[];
  reviewedTitle?: string;
  emptyText: string;
}) {
  const [doneCount, setDoneCount] = useState(0);
  const [locked, setLocked] = useState(false);
  // Las tarjetas quedan donde estaban al abrir la página. Guardar vuelve a armarla en el servidor, y ahí el
  // producto cambia de lugar (pasa a "ya revisados", vuelve a la venta o queda en pausa): si la tarjeta se
  // moviera o desapareciera, se perdería su botón de deshacer. Lo nuevo que traiga el servidor no se agrega.
  const [layout] = useState(() => ({ pending: items.map((i) => i.id), reviewed: reviewedItems.map((i) => i.id) }));
  const [known, setKnown] = useState<ReadonlyMap<string, PriceItem>>(
    () => new Map([...items, ...reviewedItems].map((i) => [i.id, i] as const))
  );

  useEffect(() => {
    setKnown((prev) => refreshKnown(prev, [...items, ...reviewedItems]));
  }, [items, reviewedItems]);

  useEffect(() => {
    if (!locked) return;
    const timer = setTimeout(() => setLocked(false), LOCK_MS);
    return () => clearTimeout(timer);
  }, [locked]);

  const onDone = () => {
    setDoneCount((n) => n + 1);
    setLocked(true);
  };
  const card = (id: string) => {
    const item = known.get(id);
    return item ? <PriceCard key={id} item={item} locked={locked} onDone={onDone} /> : null;
  };

  if (layout.pending.length === 0 && layout.reviewed.length === 0) {
    return <p className="mt-6 rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted">{emptyText}</p>;
  }

  return (
    <>
      {doneCount > 0 && (
        <p role="status" className="mt-4 rounded-xl border border-accent/40 bg-accent/5 px-4 py-3 text-sm text-fg">
          Llevas {doneCount} {doneCount === 1 ? 'producto revisado' : 'productos revisados'} en esta visita.
        </p>
      )}
      {layout.pending.length > 0 ? (
        <ul className="mt-4 flex flex-col gap-3">{layout.pending.map(card)}</ul>
      ) : (
        <p className="mt-6 rounded-xl border border-accent/40 bg-accent/5 px-4 py-3 text-sm text-fg">
          Ya revisaste todos los de esta lista.
        </p>
      )}
      {layout.reviewed.length > 0 && (
        <details className="mt-6 rounded-xl border border-border bg-surface/60 p-3 sm:p-4">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-fg">
            {reviewedTitle} ({layout.reviewed.length}): ver o deshacer
          </summary>
          <ul className="mt-3 flex flex-col gap-3">{layout.reviewed.map(card)}</ul>
        </details>
      )}
    </>
  );
}
