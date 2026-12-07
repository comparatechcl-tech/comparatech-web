'use client';

import { useState, useTransition } from 'react';
import { ExternalLink } from 'lucide-react';
import { formatCLP, formatDayMonthTime } from '@/lib/format';
import { confirmHold, discardHold } from '../actions';

export interface HoldItem {
  id: number;
  at: string;
  actor: string;
  kind: 'precio' | 'ya_no_se_vende';
  price: number | null;
  listPrice: number | null;
  reason: string;
  name: string;
  brand: string | null;
  image: string | null;
  storedPrice: number;
  storedList: number | null;
  checkedAt: string | null;
  mlUrl: string | null;
}

function HoldCard({ item }: { item: HoldItem }) {
  const [pending, start] = useTransition();
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = (action: 'confirmar' | 'descartar') =>
    start(async () => {
      setError(null);
      const r = action === 'confirmar' ? await confirmHold(item.id) : await discardHold(item.id);
      if (r.ok) setDone(action === 'confirmar' ? 'Confirmado.' : 'Descartado: queda como estaba.');
      else setError(r.error);
    });

  return (
    <li className={`rounded-xl border border-border bg-surface p-3 sm:p-4 ${done ? 'opacity-60' : ''}`}>
      <div className="flex gap-3">
        {item.image && (
          // eslint-disable-next-line @next/next/no-img-element -- miniatura del admin: no pasa por el optimizador.
          <img src={item.image} alt="" className="h-16 w-16 shrink-0 rounded-md bg-white object-contain" loading="lazy" />
        )}
        <div className="min-w-0 flex-1">
          {item.brand && <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{item.brand}</p>}
          <p className="text-sm font-semibold leading-snug text-fg">{item.name}</p>
          <p className="mt-1 text-xs text-muted">
            Guardado: {formatCLP(item.storedPrice)}
            {item.storedList ? ` (tachado ${formatCLP(item.storedList)})` : ''}
            {item.checkedAt ? `, revisado el ${formatDayMonthTime(item.checkedAt)}` : ''}
          </p>
          <p className="mt-1 text-sm text-fg">
            {item.kind === 'ya_no_se_vende' ? (
              <>
                <strong>{item.actor}</strong> dice que <strong>ya no se vende</strong>.
              </>
            ) : (
              <>
                <strong>{item.actor}</strong> vio <strong>{formatCLP(item.price ?? 0)}</strong>
                {item.listPrice ? ` (tachado ${formatCLP(item.listPrice)})` : ''}.
              </>
            )}{' '}
            <span className="text-xs text-muted">{formatDayMonthTime(item.at)}</span>
          </p>
          {item.kind === 'precio' && item.reason && <p className="mt-1 text-xs text-amber-400">{item.reason}</p>}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {item.mlUrl && (
          <a
            href={item.mlUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border px-3 text-sm font-medium text-fg hover:border-accent"
          >
            Ver en Mercado Libre <ExternalLink className="h-4 w-4" aria-hidden />
          </a>
        )}
        {!done && (
          <>
            <button
              type="button"
              disabled={pending}
              onClick={() => run('confirmar')}
              className="inline-flex min-h-11 items-center rounded-md bg-accent px-4 text-sm font-semibold text-bg disabled:opacity-50"
            >
              {item.kind === 'ya_no_se_vende' ? 'Confirmar: ya no se vende' : `Confirmar ${formatCLP(item.price ?? 0)}`}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => run('descartar')}
              className="inline-flex min-h-11 items-center rounded-md border border-border px-4 text-sm font-medium text-muted hover:border-accent hover:text-fg disabled:opacity-50"
            >
              Descartar
            </button>
          </>
        )}
      </div>
      {done && <p className="mt-2 text-sm text-emerald-400">{done}</p>}
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
    </li>
  );
}

export function HoldList({ items }: { items: HoldItem[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="mt-4 space-y-3">
      {items.map((item) => (
        <HoldCard key={item.id} item={item} />
      ))}
    </ul>
  );
}
