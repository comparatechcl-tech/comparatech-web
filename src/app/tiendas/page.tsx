import type { Metadata } from 'next';
import Link from 'next/link';
import { Breadcrumbs } from '@/components/product/Breadcrumbs';
import { StoreCardGrid } from '@/components/product/StoreCardGrid';
import { getStore } from '@/lib/stores';
import { PAGE_KINDS, PAGE_STORES, pagesForCategory } from '@/lib/store-pages';
import { getListedStorePages } from '@/lib/queries/store-pages';

export const revalidate = 7200;

/** Cuántas de cada tienda se adelantan acá. */
const PREVIEW = 8;

export async function generateMetadata(): Promise<Metadata> {
  const any = (await getListedStorePages()).length > 0;
  return {
    title: 'Tiendas oficiales en Chile: precios de Samsung y Xiaomi',
    description: 'Celulares, televisores, audífonos, relojes y más, con el precio que publica la tienda de cada marca en Chile y el día en que se revisó.',
    alternates: { canonical: '/tiendas' },
    ...(any ? {} : { robots: { index: false, follow: true } }),
  };
}

export default async function TiendasPage() {
  const pages = await getListedStorePages();
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <Breadcrumbs items={[{ name: 'Inicio', href: '/' }, { name: 'Tiendas oficiales' }]} />
      <h1 className="font-heading text-2xl font-bold sm:text-3xl">Tiendas oficiales</h1>
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted">
        Productos que Samsung y Xiaomi venden en su tienda en Chile. Cada precio es el que publica la tienda y va con el día en que se revisó.
      </p>
      {pages.length === 0 && <p className="mt-8 text-muted">Por ahora no hay productos de estas tiendas para mostrar.</p>}
      {PAGE_STORES.map((key) => {
        const own = pages.filter((p) => p.store === key);
        if (own.length === 0) return null;
        // Un poco de cada categoría, empezando por los celulares.
        const categories = [...new Set(Object.values(PAGE_KINDS).map((k) => k.category))];
        const byCategory = categories.map((c) => pagesForCategory(own, c, PREVIEW));
        const preview = Array.from({ length: PREVIEW }, (_, i) => byCategory.map((list) => list[i]))
          .flat()
          .filter((p) => p !== undefined)
          .slice(0, PREVIEW);
        const name = getStore(key)?.name ?? key;
        return (
          <section key={key} aria-labelledby={`tienda-${key}`} className="mt-10">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 id={`tienda-${key}`} className="font-heading text-xl font-semibold">
                {name}
              </h2>
              <Link href={`/tiendas/${key}`} className="text-sm font-medium text-accent hover:underline">
                Ver los {own.length} productos de {name}
              </Link>
            </div>
            <StoreCardGrid pages={preview} />
          </section>
        );
      })}
    </div>
  );
}
