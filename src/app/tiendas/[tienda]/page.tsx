import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Breadcrumbs } from '@/components/product/Breadcrumbs';
import { StoreCardGrid } from '@/components/product/StoreCardGrid';
import { getStore } from '@/lib/stores';
import { PAGE_KINDS, isPageStore, listedPages } from '@/lib/store-pages';
import { getStorePages } from '@/lib/queries/store-pages';

type Params = Promise<{ tienda: string }>;

export const revalidate = 7200;

/** Ninguna en el despliegue: se arman la primera vez que alguien entra y quedan guardadas. */
export function generateStaticParams() {
  return [];
}

async function loadStore(key: string) {
  if (!isPageStore(key)) return null;
  const pages = listedPages(await getStorePages()).filter((p) => p.store === key);
  return pages.length > 0 ? { key, name: getStore(key)?.name ?? key, pages } : null;
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { tienda } = await params;
  const store = await loadStore(tienda);
  if (!store) return {};
  return {
    title: `Tienda ${store.name} en Chile: productos y precios`,
    description: `${store.pages.length} productos de la tienda de ${store.name} en Chile, con su precio, sus versiones y el día en que se revisó.`,
    alternates: { canonical: `/tiendas/${store.key}` },
  };
}

export default async function TiendaPage({ params }: { params: Params }) {
  const { tienda } = await params;
  const store = await loadStore(tienda);
  if (!store) notFound();

  const groups = Object.entries(PAGE_KINDS)
    .map(([kind, info]) => ({ kind, label: info.label, pages: store.pages.filter((p) => p.kind === kind).sort((a, b) => a.price - b.price) }))
    .filter((g) => g.pages.length > 0);

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <Breadcrumbs items={[{ name: 'Inicio', href: '/' }, { name: 'Tiendas oficiales', href: '/tiendas' }, { name: store.name }]} />
      <h1 className="font-heading text-2xl font-bold sm:text-3xl">Tienda {store.name} en Chile</h1>
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted">
        {store.pages.length} productos con el precio que publica {store.name} en su tienda. Cada uno va con el día en que se revisó.
      </p>
      <nav aria-label="Tipos de producto" className="-mx-4 mt-6 overflow-x-auto px-4">
        <ul className="flex gap-2">
          {groups.map((g) => (
            <li key={g.kind}>
              <a
                href={`#${g.kind}`}
                className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-surface px-4 text-sm text-muted transition hover:border-accent/40 hover:text-fg"
              >
                {g.label} <span className="text-[10px] opacity-70">{g.pages.length}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {groups.map((g) => (
        <section key={g.kind} id={g.kind} aria-labelledby={`tipo-${g.kind}`} className="mt-10 scroll-mt-24">
          <h2 id={`tipo-${g.kind}`} className="mb-4 font-heading text-lg font-semibold">
            {g.label} {store.name}
          </h2>
          <StoreCardGrid pages={g.pages} />
        </section>
      ))}
    </div>
  );
}
