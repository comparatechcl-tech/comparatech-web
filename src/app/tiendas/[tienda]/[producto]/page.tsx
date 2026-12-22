import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { CircleAlert } from 'lucide-react';
import { Breadcrumbs } from '@/components/product/Breadcrumbs';
import { ProductGrid } from '@/components/product/ProductGrid';
import { StoreCardGrid } from '@/components/product/StoreCardGrid';
import { StoreLink } from '@/components/product/StoreLink';
import { StorePhoto } from '@/components/product/StorePhoto';
import { jsonLdString } from '@/components/seo/ProductJsonLd';
import { formatCLP, formatDayMonth } from '@/lib/format';
import { PRICE_TODAY_MS, priceState } from '@/lib/price-freshness';
import { SITE_URL } from '@/lib/site';
import { catalogKind } from '@/lib/social/store-catalog';
import { getStore } from '@/lib/stores';
import { PAGE_KINDS, isPageOnSale, isPageStore, listedPages, storePageLink, storePagePath, type StorePage } from '@/lib/store-pages';
import { truncateAtWord } from '@/lib/text';
import { getCatalogProducts } from '@/lib/queries/products';
import { getStorePages } from '@/lib/queries/store-pages';
import { structuredName } from '@/lib/structured-name';

/**
 * La ficha de un producto que vende la tienda de una marca (lib/store-pages).
 *
 * El texto es propio y sale de datos: precio, versiones y cambios. Nada de
 * copiar la descripción de la tienda. Cada precio va con el día en que se
 * revisó, nunca "hoy": la página se guarda armada.
 */

type Params = Promise<{ tienda: string; producto: string }>;

export const revalidate = 7200;

/** Ninguna en el despliegue: se arman la primera vez que alguien entra y quedan guardadas. */
export function generateStaticParams() {
  return [];
}

async function loadPage(tienda: string, slug: string): Promise<{ page: StorePage; all: StorePage[] } | null> {
  if (!isPageStore(tienda)) return null;
  const all = await getStorePages();
  const page = all.find((p) => p.store === tienda && p.slug === slug);
  return page ? { page, all } : null;
}

function priceText(page: StorePage): string {
  const several = page.versions.some((v) => v.price !== page.price);
  return `${several ? 'desde ' : ''}${formatCLP(page.price)}`;
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { tienda, producto } = await params;
  const found = await loadPage(tienda, producto);
  if (!found) return {};
  const { page } = found;
  const storeName = getStore(page.store)?.name ?? page.store;
  const onSale = isPageOnSale(page);
  const url = storePagePath(page);
  const title = `${page.name}: precio en la tienda ${storeName}`;
  const description = truncateAtWord(
    onSale
      ? `${page.name} ${priceText(page)} en la tienda de ${storeName} en Chile (precio del ${formatDayMonth(page.checkedAt)}). Mira sus versiones y productos parecidos.`
      : `${page.name}: ahora no está a la venta en la tienda de ${storeName}. Mira productos parecidos.`,
    155
  );
  return {
    title,
    description,
    alternates: { canonical: url },
    ...(onSale ? {} : { robots: { index: false, follow: true } }),
    openGraph: { type: 'website', siteName: 'ComparaTech', locale: 'es_CL', url, title, description, images: [page.image] },
  };
}

/** La oferta para Google, solo si el precio se revisó en las últimas 24 horas (como en las demás fichas). */
function jsonLd(page: StorePage, storeName: string) {
  const prices = page.versions.map((v) => v.price);
  const common = {
    priceCurrency: 'CLP',
    availability: 'https://schema.org/InStock',
    seller: { '@type': 'Organization', name: storeName },
    url: storePageLink(page, page.versions[0].url),
  };
  const several = page.versions.length > 1;
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: structuredName(page.name),
    url: `${SITE_URL}${storePagePath(page)}`,
    image: [page.image],
    brand: { '@type': 'Brand', name: storeName },
    offers: several
      ? { '@type': 'AggregateOffer', ...common, lowPrice: Math.min(...prices), highPrice: Math.max(...prices), offerCount: page.versions.length }
      : { '@type': 'Offer', ...common, price: page.price, priceValidUntil: new Date(Date.parse(page.checkedAt) + PRICE_TODAY_MS).toISOString() },
  };
}

/** "2026-12-20" → "20/12". */
const dayLabel = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

export default async function FichaTiendaPage({ params }: { params: Params }) {
  const { tienda, producto } = await params;
  const found = await loadPage(tienda, producto);
  if (!found) notFound();
  const { page, all } = found;
  // El mismo modelo ya tiene ficha en el sitio, con el precio de la tienda al lado.
  // Redirección temporal: si ese producto sale de venta, esta ficha vuelve.
  if (page.productSlug) redirect(`/producto/${page.productSlug}`);

  const storeName = getStore(page.store)?.name ?? page.store;
  const kind = PAGE_KINDS[page.kind];
  const onSale = isPageOnSale(page);
  const byPrice = <T extends { price: number }>(list: T[]) => [...list].sort((a, b) => Math.abs(a.price - page.price) - Math.abs(b.price - page.price));

  // Parecidos: del mismo tipo y de precio cercano, primero los del catálogo del sitio.
  const similar = byPrice(
    (await getCatalogProducts()).filter(
      (p) => p.category === kind?.category && catalogKind(p.name) === page.kind && priceState(p.price_checked_at) !== 'sin_precio'
    )
  ).slice(0, 4);
  const moreFromStores = byPrice(listedPages(all).filter((p) => p.kind === page.kind && !(p.store === page.store && p.slug === page.slug))).slice(0, 4);

  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      {onSale && priceState(page.checkedAt) === 'hoy' && (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdString(jsonLd(page, storeName)) }} />
      )}
      <Breadcrumbs
        items={[
          { name: 'Inicio', href: '/' },
          { name: 'Tiendas oficiales', href: '/tiendas' },
          { name: storeName, href: `/tiendas/${page.store}` },
          { name: page.name },
        ]}
      />
      <div className="grid gap-8 sm:grid-cols-2">
        <div className={`relative aspect-[4/3] overflow-hidden rounded-2xl border border-border bg-white sm:aspect-square ${onSale ? '' : 'opacity-80'}`}>
          <StorePhoto src={page.image} alt={page.name} sizes="(max-width: 640px) 100vw, 430px" priority />
        </div>
        <div>
          <span className="text-xs font-medium uppercase tracking-wide text-muted">
            {kind?.label ?? 'Tecnología'} · Tienda {storeName}
          </span>
          <h1 className="mt-1 font-heading text-2xl font-bold sm:text-3xl">{page.name}</h1>
          {onSale ? (
            <>
              <p className="mt-3 font-heading text-3xl font-bold text-fg">
                {page.versions.some((v) => v.price !== page.price) && <span className="text-base font-medium text-muted">Desde </span>}
                {formatCLP(page.price)}
              </p>
              <p className="mt-1 text-xs text-muted">Precio revisado el {formatDayMonth(page.checkedAt)}</p>
              <StoreLink
                href={storePageLink(page, page.versions[0].url)}
                productId={null}
                dedupKey={page.slug}
                store={page.store}
                storeName={storeName}
                sponsored
                label={`Ver precio de hoy en ${storeName}`}
                className="mt-6 w-full border-accent bg-accent !text-ink hover:opacity-90 sm:w-auto"
              />
              <p className="mt-3 text-xs text-muted">Al hacer clic irás a la tienda de {storeName}, donde están el precio y el stock de hoy.</p>
              <p className="mt-4 text-sm leading-relaxed text-muted">
                {page.name} se vende en la tienda de {storeName} en Chile {page.versions.some((v) => v.price !== page.price) ? '' : 'a '}
                {priceText(page)}
                {page.versions.length > 1 ? `, en ${page.versions.length} versiones` : ''}.
                {similar.length + moreFromStores.length > 0 ? ' Más abajo hay productos del mismo tipo para comparar.' : ''}
              </p>
            </>
          ) : (
            <>
              <div role="status" className="mt-4 flex items-start gap-2.5 rounded-xl border border-border bg-surface2 p-4 text-sm text-fg">
                <CircleAlert size={18} className="mt-0.5 shrink-0 text-accent" aria-hidden />
                <p>En nuestra última revisión este producto no estaba a la venta en la tienda de {storeName}.</p>
              </div>
              <p className="mt-3 text-xs text-muted">
                Último precio que vimos: {formatCLP(page.price)} (el {formatDayMonth(page.checkedAt)}).
              </p>
            </>
          )}
        </div>
      </div>

      {onSale && page.versions.length > 1 && (
        <section aria-labelledby="versiones" className="mt-10">
          <h2 id="versiones" className="mb-3 font-heading text-lg font-semibold">
            Versiones y precios
          </h2>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
            {page.versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
                <p className="min-w-0 flex-1 text-sm text-fg">{v.label || page.name}</p>
                <p className="font-heading font-bold text-fg">{formatCLP(v.price)}</p>
                <StoreLink
                  href={storePageLink(page, v.url)}
                  productId={null}
                  dedupKey={page.slug}
                  store={page.store}
                  storeName={storeName}
                  sponsored
                />
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">
            Precios revisados el {formatDayMonth(page.checkedAt)}, sin costo de envío ni descuentos por medio de pago. Pueden haber cambiado: los de hoy
            están en la tienda.
          </p>
        </section>
      )}

      {page.history.length > 1 && (
        <section aria-labelledby="historial" className="mt-10">
          <h2 id="historial" className="mb-3 font-heading text-lg font-semibold">
            Cómo ha cambiado el precio
          </h2>
          <ul className="space-y-1 text-sm text-muted">
            {[...page.history]
              .reverse()
              .slice(0, 10)
              .map((h) => (
                <li key={h.day}>
                  Desde el {dayLabel(h.day)}: <span className="font-semibold text-fg">{formatCLP(h.price)}</span>
                </li>
              ))}
          </ul>
        </section>
      )}

      {similar.length > 0 && (
        <section aria-labelledby="parecidos" className="mt-12">
          <h2 id="parecidos" className="mb-4 font-heading text-lg font-semibold">
            {kind?.label ?? 'Productos'} de precio parecido
          </h2>
          <ProductGrid products={similar} placement="alternativas" />
        </section>
      )}

      {moreFromStores.length > 0 && (
        <section aria-labelledby="mas-tiendas" className="mt-12">
          <h2 id="mas-tiendas" className="mb-4 font-heading text-lg font-semibold">
            Más {(kind?.label ?? 'productos').toLowerCase()} en tiendas oficiales
          </h2>
          <StoreCardGrid pages={moreFromStores} />
        </section>
      )}
    </div>
  );
}
