import { notFound, permanentRedirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getProductsByCategory } from '@/lib/queries/products';
import { MIN_PRODUCTS_PER_CATEGORY, getSiteCategoriesWithCounts } from '@/lib/queries/site-categories';
import {
  CATEGORY_PAGE,
  categoryIntro,
  categoryMetaDescription,
  itemListJsonLd,
  parsePageCount,
  parseSortOrder,
  productsOfType,
  sortProducts,
  summarizeCategory,
  typeChips,
  typePath,
} from '@/lib/category-listing';
import { SITE_URL } from '@/lib/site';
import { IconTile, categoryIconStyle } from '@/components/brand/CategoryIcon';
import { ListingBody, listingHref } from './ListingBody';
import { FilterLinks } from './FilterLinks';
import { filterChips, filterPath, filtersOfType } from '@/lib/listing-filters';
import Link from 'next/link';
import { getListedStorePages } from '@/lib/queries/store-pages';
import { pagesForCategory } from '@/lib/store-pages';
import { StoreCardGrid } from '@/components/product/StoreCardGrid';

/** Cuántas fichas de tienda se muestran al final de una categoría. */
const STORE_CARDS = 8;

type Params = Promise<{ categoria: string }>;
type SearchParams = Promise<{
  orden?: string | string[];
  tipo?: string | string[];
  pagina?: string | string[];
}>;

/**
 * Solo las categorías con productos: una categoría vacía no se pre-genera ni
 * se muestra. Antes /categoria/gaming respondía 200 con una grilla vacía,
 * una página que Google indexaba como contenido pobre.
 */
export async function generateStaticParams() {
  return (await getSiteCategoriesWithCounts(1)).map((c) => ({ categoria: c.slug }));
}

// Cada hora (antes cada 5 minutos), como los datos que lee: el catálogo se
// guarda 1 hora y la revisión de precios purga todo el sitio cuando algo
// visible cambia. El 05-11-2026 el sitio iba en 155% de la CPU gratis de
// Vercel y 140% de las escrituras de páginas: armar cada 5 minutos lo mismo
// era la mayor parte.
export const revalidate = 3600;

/** La categoría si tiene al menos un producto visible; si no, undefined. */
async function findCategory(slug: string) {
  return (await getSiteCategoriesWithCounts(1)).find((c) => c.slug === slug);
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { categoria } = await params;
  const info = await findCategory(categoria);
  if (!info) return {};

  const products = await getProductsByCategory(categoria);
  return {
    // Patrón elegido por el dueño el 06-11-2026 (el mismo de las páginas de modelo).
    title: `${info.name}: precios en Chile e historial`,
    // El canonical no lleva ?orden= ni ?pagina=: son la misma lista en otro
    // orden o más larga, no páginas distintas.
    alternates: { canonical: `/categoria/${categoria}` },
    description: categoryMetaDescription(info.name, summarizeCategory(products)),
    // Con menos productos que los que pide el menú (una categoría recién sumada, como belleza el
    // 28-11-2026), la página existe pero no se ofrece a Google: sería una página casi vacía.
    ...(info.count < MIN_PRODUCTS_PER_CATEGORY ? { robots: { index: false, follow: true } } : {}),
  };
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function CategoriaPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { categoria } = await params;
  const info = await findCategory(categoria);
  if (!info) notFound();

  const query = await searchParams;
  const orden = parseSortOrder(query.orden);
  const products = await getProductsByCategory(categoria);
  const chips = typeChips(products);

  // El filtro viejo (?tipo=audifonos) es ahora la página del tipo. Los links
  // ya publicados o guardados llevan ahí, con redirección permanente.
  const tipo = single(query.tipo);
  if (tipo && chips.some((c) => c.slug === tipo)) permanentRedirect(listingHref(typePath(categoria, tipo), orden));

  const listed = sortProducts(products, orden);
  // Con todos los productos en una sola grilla, la página crecía con el
  // catálogo (Computación pesaba 1 MB). Se muestra de a tandas.
  const pagina = parsePageCount(query.pagina, listed.length);
  const shown = listed.slice(0, pagina * CATEGORY_PAGE);
  const path = `/categoria/${categoria}`;
  const storePages = pagesForCategory(await getListedStorePages(), categoria, STORE_CARDS);

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <script
        type="application/ld+json"
        // Ya viene con '<' escapado (ver itemListJsonLd).
        dangerouslySetInnerHTML={{ __html: itemListJsonLd(products, SITE_URL, info.name) }}
      />

      <div className="flex items-center gap-3">
        <IconTile {...categoryIconStyle(categoria)} size="base" />
        <h1 className="font-heading text-2xl font-bold sm:text-3xl">{info.name}</h1>
      </div>
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted">{categoryIntro(summarizeCategory(products))}</p>

      {/* El tipo que se llama como la categoría ("Celulares") no tiene página
          propia que se indexe: sus filtros ("Celulares Samsung", "iPhone") van acá. */}
      <FilterLinks
        chips={filterChips(productsOfType(products, categoria), filtersOfType(categoria, categoria))}
        hrefOf={(slug) => filterPath({ category: categoria, type: categoria, slug })}
        label="Por marca"
      />

      <ListingBody
        chips={chips}
        allHref={path}
        typeHref={(slug) => typePath(categoria, slug)}
        sortHref={(order) => listingHref(path, order)}
        orden={orden}
        hasDeals={summarizeCategory(products).dealCount > 0}
        shown={shown}
        total={listed.length}
        moreHref={listingHref(path, orden, pagina + 1)}
      />

      {storePages.length > 0 && (
        <section aria-labelledby="en-tiendas" className="mt-12">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="en-tiendas" className="font-heading text-lg font-semibold">
              {info.name} en tiendas oficiales
            </h2>
            <Link href="/tiendas" prefetch={false} className="text-sm font-medium text-accent hover:underline">
              Ver todas
            </Link>
          </div>
          <StoreCardGrid pages={storePages} />
        </section>
      )}
    </div>
  );
}
