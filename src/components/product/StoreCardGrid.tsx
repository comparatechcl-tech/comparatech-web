import Link from 'next/link';
import { formatCLP, formatDayMonth } from '@/lib/format';
import { getStore } from '@/lib/stores';
import { PAGE_KINDS, storePagePath, type StorePage } from '@/lib/store-pages';
import { StorePhoto } from './StorePhoto';

/**
 * Tarjetas de fichas de tienda (/tiendas). La fecha va siempre y nunca dice
 * "hoy": la página se guarda armada (igual que StoreOffers).
 */
export function StoreCardGrid({ pages }: { pages: StorePage[] }) {
  return (
    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {pages.map((page) => (
        <li key={`${page.store}/${page.slug}`} className="flex">
          <Link
            href={storePagePath(page)}
            prefetch={false}
            className="group flex w-full flex-col overflow-hidden rounded-2xl border border-border bg-surface transition duration-200 hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-glow"
          >
            <div className="relative aspect-square w-full overflow-hidden bg-white">
              <StorePhoto src={page.image} alt={page.name} sizes="(max-width: 768px) 50vw, 25vw" />
            </div>
            <div className="flex flex-1 flex-col gap-2 p-4">
              <span className="text-[11px] font-medium uppercase tracking-wide text-muted">
                {PAGE_KINDS[page.kind]?.label ?? 'Tecnología'} · {getStore(page.store)?.name}
              </span>
              <p className="line-clamp-2 font-heading text-sm font-medium text-fg transition group-hover:text-accent">{page.name}</p>
              <div className="mt-auto pt-2">
                <p className="font-heading text-lg font-bold text-fg">
                  {page.versions.some((v) => v.price !== page.price) && <span className="text-xs font-medium text-muted">Desde </span>}
                  {formatCLP(page.price)}
                </p>
                <p className="mt-0.5 text-[11px] text-muted">Precio del {formatDayMonth(page.checkedAt)}</p>
              </div>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}
