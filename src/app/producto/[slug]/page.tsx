import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { CircleAlert } from 'lucide-react';
import {
  getAlternatives,
  getCatalogProducts,
  getProductBySlugAnyStatus,
  getSiblingVariants,
} from '@/lib/queries/products';
import { getCategoryInfo } from '@/lib/queries/categories';
import { PriceTag } from '@/components/product/PriceTag';
import { ProductSpecsTable } from '@/components/product/ProductSpecsTable';
import { AffiliateButton } from '@/components/product/AffiliateButton';
import { ProductJsonLd } from '@/components/seo/ProductJsonLd';
import { VariantLinks, type VariantLink } from '@/components/product/VariantLinks';
import { Breadcrumbs } from '@/components/product/Breadcrumbs';
import { ProductAlternatives } from '@/components/product/ProductAlternatives';
import { ProductHeroImage, StickyBuyBar } from '@/components/product/StickyBuyBar';
import { TrustChips } from '@/components/product/TrustChips';
import { PriceHistoryNote } from '@/components/product/PriceHistoryNote';
import { PriceHistory } from '@/components/product/PriceHistory';
import { PriceFreshness } from '@/components/product/PriceFreshness';
import { resolveDescription } from '@/lib/product-description';
import { shortProductName, truncateAtWord } from '@/lib/text';
import { seoProductName, seoProductTitle } from '@/lib/seo-title';
import { formatCLP, formatDayMonth, formatDiscountPct } from '@/lib/format';
import { buyUrl } from '@/lib/outbound';
import { isPastInactiveGrace, type InactiveReason } from '@/lib/inactive-reasons';
import { MIN_DEAL_DISCOUNT, discountOf } from '@/lib/deal-rank';
import { domainLabel, indexableTypes, typePath, typeSlug } from '@/lib/category-listing';
import { modelOf, modelPath, versionColor, versionLabel } from '@/lib/models';
import { getModelVersions } from '@/lib/queries/models';
import { viewerItems } from '@/lib/photo-viewer';
import { buyLabel, priceDateLabel, priceOnlyKnown, priceState } from '@/lib/price-freshness';
import { PhotoViewer } from '@/components/product/PhotoViewer';
import { StoreOffers } from '@/components/product/StoreOffers';
import { getStoreOffers } from '@/lib/queries/store-offers';
import type { Product } from '@/lib/types';

/**
 * Fichas que se generan en cada despliegue. Las demás se generan la primera
 * vez que alguien entra (dynamicParams, por defecto) y desde ahí salen de
 * caché igual que estas.
 *
 * Antes se generaban todas. Con 250 productos daba lo mismo; con 790 cada
 * despliegue armaba 724 fichas (más de 100 MB) y cualquier tropiezo de la
 * base en una de ellas botaba el despliegue entero. Como el catálogo crece
 * de a cien por día, el despliegue no puede depender de su tamaño.
 */
const PRERENDER_LIMIT = 150;

/**
 * Los nombres de Mercado Libre dan slugs de hasta 200 caracteres, y la ficha
 * pre-generada se guarda en archivos con ese nombre más un sufijo: muy cerca
 * del máximo de un nombre de archivo. Las de slug largo se generan al vuelo.
 */
const PRERENDER_MAX_SLUG = 150;

export async function generateStaticParams() {
  // Una por producto real (sin los otros colores): las destacadas y las
  // ofertas primero, que es a donde llega la gente; después, lo más vendido.
  const weight = (p: Product) => (p.is_featured ? 2 : 0) + (discountOf(p) >= MIN_DEAL_DISCOUNT ? 1 : 0);
  return (await getCatalogProducts())
    .filter((p) => p.slug.length <= PRERENDER_MAX_SLUG)
    .sort((a, b) => weight(b) - weight(a) || (b.seller_sales_count ?? 0) - (a.seller_sales_count ?? 0))
    .slice(0, PRERENDER_LIMIT)
    .map((p) => ({ slug: p.slug }));
}

// Se vuelve a armar a lo más cada 2 horas, y apenas cambia un precio: el
// refresco (cada hora) invalida todo el sitio cuando algo visible cambió.
// Antes era cada 5 minutos y después cada hora; con los robots recorriendo
// las fichas era CPU de Vercel gastada en armar lo mismo (155% de la CPU
// gratis el 05-11-2026). Los productos nuevos, agregados después del build,
// se arman al vuelo la primera vez que alguien entra (dynamicParams).
export const revalidate = 7200;

/**
 * Lo que ve el comprador según por qué el producto salió de venta. En pasado:
 * es lo que se vio en la última revisión, y desde el 23-11-2026 Mercado Libre
 * no deja volver a revisar (ver winnersGate en lib/ml-catalog).
 */
const INACTIVE_MESSAGES: Record<InactiveReason, string> = {
  sin_ganador: 'En nuestra última revisión no había vendedores ofreciendo este producto en Mercado Libre.',
  ganador_no_verde:
    'En nuestra última revisión no había un vendedor con reputación verde en Mercado Libre para este producto.',
  link_otro_producto: 'Estamos actualizando el link de este producto.',
};
const INACTIVE_FALLBACK = 'En nuestra última revisión este producto no estaba disponible en Mercado Libre.';

/** Lo que Google muestra de una meta description (ver truncateAtWord). */
const META_DESCRIPTION_MAX = 155;
/** El nombre dentro de la descripción: deja espacio para el precio, el descuento y la fecha. */
const DESCRIPTION_NAME_MAX = 55;

const PRIMARY_CTA_ID = 'cta-principal';
const SPECS_CTA_ID = 'cta-specs';

function inactiveMessage(reason: Product['inactive_reason']): string {
  return reason && reason in INACTIVE_MESSAGES ? INACTIVE_MESSAGES[reason] : INACTIVE_FALLBACK;
}

/**
 * El producto, si su ficha se muestra: a la venta, o fuera de venta hace
 * menos de INACTIVE_GRACE_DAYS (lib/inactive-reasons). Después, 404.
 */
async function loadProduct(slug: string): Promise<Product | null> {
  const product = await getProductBySlugAnyStatus(slug);
  return product && !isPastInactiveGrace(product) ? product : null;
}

function categoryNameOf(product: Product): string {
  return getCategoryInfo(product.category)?.name ?? product.category;
}

/**
 * Lo único que necesita el bloque de variantes. Se arma a mano porque todo
 * lo que se pasa a un componente de cliente queda escrito en el HTML.
 */
function toVariantLink(p: Product): VariantLink {
  return { id: p.id, slug: p.slug, name: p.name, price: p.price, image_url: p.image_url, specs: p.specs };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const product = await loadProduct(slug);
  if (!product) return {};

  // El mismo corte que el título (marca, modelo y capacidad no se pierden),
  // con el largo del nombre corto de siempre.
  const short = seoProductName(product.name, product.brand, DESCRIPTION_NAME_MAX);
  const discount = formatDiscountPct(product.price, product.original_price);
  // Entero y sin la plantilla del sitio: seoProductTitle ya decide si cabe
  // "| ComparaTech" en lo que muestra Google.
  const title = seoProductTitle(product);
  // La fecha del precio y no "actualizado hoy": Google guarda la descripción
  // por días, y un "hoy" junto al precio de la semana pasada no sería cierto.
  const checkedAt = product.price_checked_at ? new Date(product.price_checked_at) : null;
  const checked =
    checkedAt && !Number.isNaN(checkedAt.getTime()) ? ` (precio del ${formatDayMonth(checkedAt.toISOString())})` : '';
  // Con el precio sin revisar hoy no se habla del vendedor (pudo cambiar), y
  // sin un precio que mostrar no se dice ninguno (lib/price-freshness).
  const state = priceState(product.price_checked_at);
  const lead =
    state === 'sin_precio'
      ? `${short}: mira sus specs y el precio de hoy en Mercado Libre.`
      : `${short} a ${formatCLP(product.price)}${discount ? ` con ${discount}% de descuento` : ''} en Mercado Libre${checked}.`;
  // La ficha muestra un solo vendedor (el de la oferta ganadora), no una
  // comparación entre vendedores. Con un nombre largo la frase completa no
  // cabe en lo que muestra Google: ahí va la versión corta, en vez de dejar
  // que se corte a la mitad ("… la reputación…").
  // Un precio revisado a mano o del canal de afiliados no dice quién vende: la ficha no muestra al vendedor.
  const [long, brief] =
    state === 'hoy' && !priceOnlyKnown(product)
      ? ['Mira sus specs y la reputación del vendedor.', 'Specs y reputación del vendedor.']
      : state === 'referencia' || state === 'hoy'
        ? ['Mira sus specs y su historial de precios.', 'Specs e historial de precios.']
        : ['', ''];
  const full = long ? `${lead} ${long}` : lead;
  const active = full.length <= META_DESCRIPTION_MAX || !brief ? full : `${lead} ${brief}`;
  const description = truncateAtWord(
    product.is_active
      ? active
      : `${short}: hoy no está a la venta en Mercado Libre. Mira alternativas en ${categoryNameOf(product)}.`,
    META_DESCRIPTION_MAX
  );
  const url = `/producto/${product.slug}`;

  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    // Si existe opengraph-image para la ruta, Next la usa antes que estas
    // imágenes; la foto de ML queda como respaldo.
    openGraph: {
      type: 'website',
      siteName: 'ComparaTech',
      locale: 'es_CL',
      url,
      title,
      description,
      images: [product.image_url],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [product.image_url],
    },
  };
}

export default async function ProductoPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const product = await loadProduct(slug);
  if (!product) notFound();

  const [variants, alternatives, catalog, storeOffers] = await Promise.all([
    getSiblingVariants(product),
    getAlternatives(product, 6),
    getCatalogProducts(),
    // El precio del mismo producto en otras tiendas. Vacío mientras el dueño no lo encienda en /admin/tiendas.
    getStoreOffers(product.id),
  ]);

  const categoryName = categoryNameOf(product);
  const short = shortProductName(product.name);
  const href = buyUrl(product);
  const variantLinks = variants.map(toVariantLink);
  // El tipo va en la ruta si su página se indexa: así cada ficha enlaza a su
  // listado ("Inicio › Audio › Audífonos › …") y Google ve la jerarquía.
  const productType = typeSlug(domainLabel(product.ml_domain_id));
  const typeCrumb = indexableTypes(
    catalog.filter((p) => p.category === product.category),
    { slug: product.category, name: categoryName },
  ).find((t) => t.slug === productType);
  // Si es una versión de un modelo con página (lib/models), el modelo va en
  // las migas ("… › Celulares › iPhone 17 › …") y con un link junto a las
  // otras versiones: es la página que junta todas.
  const model = modelOf(product);
  const breadcrumbs = (
    <Breadcrumbs
      items={[
        { name: 'Inicio', href: '/' },
        { name: categoryName, href: `/categoria/${product.category}` },
        ...(typeCrumb ? [{ name: typeCrumb.label, href: typePath(product.category, typeCrumb.slug) }] : []),
        ...(model ? [{ name: model.name, href: modelPath(model.slug) }] : []),
        { name: short },
      ]}
    />
  );
  const modelLink = model && (
    <p className="mt-6 text-sm">
      <Link href={modelPath(model.slug)} className="font-medium text-accent hover:underline">
        Ver todas las versiones de {model.name} y su historial de precios
      </Link>
    </p>
  );

  // La foto abre el visor con las fotos de las otras versiones
  // (lib/photo-viewer): las del modelo si tiene página, con las que hoy no
  // tienen vendedor, o si no los otros colores de la misma familia.
  const modelVersions = model ? await getModelVersions(model.slug) : null;
  const viewer = viewerItems(
    product,
    modelVersions ? [...modelVersions.onSale, ...modelVersions.paused] : variants,
    (p) => (model ? versionLabel(model, p) : (versionColor(p.specs) ?? shortProductName(p.name, 40))),
  );
  const heroImage = (
    <PhotoViewer variant="hero" items={viewer.items} start={viewer.start} title={model?.name ?? short} currentSlug={product.slug}>
      <ProductHeroImage src={product.image_url} alt={product.name} />
    </PhotoViewer>
  );

  // Ficha sin vendedores: sigue respondiendo 200 e indexable, sin botón de
  // compra, y con las alternativas como lo principal de la página.
  if (!product.is_active) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10">
        <ProductJsonLd product={product} />
        {breadcrumbs}
        <div className="grid gap-8 sm:grid-cols-2">
          <div className="relative aspect-[4/3] overflow-hidden rounded-2xl border border-border bg-white opacity-80 sm:aspect-square">
            {heroImage}
          </div>

          <div>
            {product.brand?.trim() && (
              <span className="text-xs font-medium uppercase tracking-wide text-muted">{product.brand}</span>
            )}
            <h1 className="mt-1 font-heading text-2xl font-bold sm:text-3xl">{product.name}</h1>
            <div
              role="status"
              className="mt-4 flex items-start gap-2.5 rounded-xl border border-border bg-surface2 p-4 text-sm text-fg"
            >
              <CircleAlert size={18} className="mt-0.5 shrink-0 text-accent" aria-hidden />
              <p>
                {inactiveMessage(product.inactive_reason)}{' '}
                <a href="#alternativas" className="font-medium text-accent hover:underline">
                  Mira las alternativas disponibles
                </a>
                .
              </p>
            </div>
            {/* Sin "la ficha se actualiza sola": desde el 23-11-2026 no se
                puede volver a revisar si apareció un vendedor. */}
            <p className="mt-3 text-xs text-muted">Último precio que vimos: {formatCLP(product.price)}.</p>
            <p className="mt-4 text-sm leading-relaxed text-muted">{resolveDescription(product)}</p>
          </div>
        </div>

        <StoreOffers offers={storeOffers} productId={product.id} />

        <ProductAlternatives alternatives={alternatives} title="Alternativas disponibles" highlight />

        <VariantLinks variants={variantLinks} />
        {modelLink}

        <PriceHistory productId={product.id} name={short} price={product.price} soldOutSince={product.inactive_since} />

        {Object.keys(product.specs ?? {}).length > 0 && (
          <div className="mt-10">
            <h2 className="mb-3 font-heading text-lg font-semibold">Especificaciones</h2>
            <ProductSpecsTable product={product} hideSeller />
          </div>
        )}
      </div>
    );
  }

  // "Compáralo con" solo si el comparador puede abrir este producto: ahí se
  // listan las tarjetas del catálogo, una por producto real.
  const comparable = catalog.some((p) => p.slug === product.slug);

  // Qué se puede decir del precio (lib/price-freshness). Revisado hoy: todo
  // como siempre. Si no, el precio va con su fecha (o no va), sin datos de la
  // oferta ni frases sobre "hoy", y el botón manda a ver el precio de hoy.
  const priceIs = priceState(product.price_checked_at);
  const today = priceIs === 'hoy';
  const cta = buyLabel(priceIs);
  // Un precio de hoy revisado a mano (admin: Precios de hoy) o informado por
  // el canal de afiliados no dice nada de la oferta: ni quién vende, ni envío,
  // ni garantía. Eso no se muestra.
  const offerKnown = today && !priceOnlyKnown(product);

  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <ProductJsonLd product={product} />
      {breadcrumbs}
      <div className="grid gap-8 sm:grid-cols-2">
        {/* 4:3 en el celular: con la foto cuadrada a todo el ancho, el precio y el botón quedaban abajo del pliegue (auditoría del 30-11-2026). */}
        <div className="relative aspect-[4/3] overflow-hidden rounded-2xl border border-border bg-white sm:aspect-square">
          {heroImage}
        </div>

        <div>
          {product.brand?.trim() && (
            <span className="text-xs font-medium uppercase tracking-wide text-muted">{product.brand}</span>
          )}
          <h1 className="mt-1 font-heading text-2xl font-bold sm:text-3xl">{product.name}</h1>
          <div className="mt-3">
            {priceIs === 'sin_precio' ? (
              <p className="text-sm text-muted">El precio de hoy está en Mercado Libre.</p>
            ) : (
              <>
                <PriceTag price={product.price} originalPrice={product.original_price} />
                <PriceFreshness checkedAt={product.price_checked_at} />
              </>
            )}
          </div>
          {offerKnown && <TrustChips product={product} />}
          {today && (
            <PriceHistoryNote productId={product.id} price={product.price} listPrice={product.original_price} createdAt={product.created_at} />
          )}
          <div id={PRIMARY_CTA_ID} className="mt-6">
            <AffiliateButton
              href={href}
              productId={product.id}
              productName={product.name}
              placement="ficha"
              label={cta}
              className="w-full sm:w-auto"
            />
          </div>
          <p className="mt-3 text-xs text-muted">
            {today
              ? 'Al hacer clic irás a Mercado Libre para completar tu compra.'
              : 'Al hacer clic irás a Mercado Libre, donde están el precio y el stock de hoy.'}
          </p>
          <p className="mt-4 text-sm leading-relaxed text-muted">{resolveDescription(product)}</p>
        </div>
      </div>

      {/* Lo que el sitio aporta sobre lo que muestra Mercado Libre: cómo se
          movió el precio. Va antes de las specs, que son las de ML. */}
      <StoreOffers offers={storeOffers} productId={product.id} />

      <PriceHistory productId={product.id} name={short} price={product.price} checkedAt={product.price_checked_at} />

      <div className="mt-10">
        <h2 className="mb-3 font-heading text-lg font-semibold">Especificaciones</h2>
        {/* El vendedor es el de la última revisión automática: si no fue hoy, no se muestra. */}
        <ProductSpecsTable product={product} hideSeller={!offerKnown} />
        {/* Quien lee la tabla hasta el final está decidiendo: el botón
            tiene que estar ahí, no arriba. */}
        <div id={SPECS_CTA_ID} className="mt-5 flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-4">
          <AffiliateButton
            href={href}
            productId={product.id}
            productName={product.name}
            placement="ficha"
            label={today ? `Ver oferta a ${formatCLP(product.price)}` : cta}
            className="w-full sm:w-auto"
          />
          {today && <span className="text-xs text-muted">Precio y stock final en Mercado Libre.</span>}
        </div>
      </div>

      <VariantLinks variants={variantLinks} />
      {modelLink}

      <ProductAlternatives
        alternatives={alternatives}
        title={`Alternativas en ${categoryName}`}
        compareFromSlug={comparable ? product.slug : undefined}
      />

      <StickyBuyBar
        href={href}
        productId={product.id}
        productName={product.name}
        price={priceIs === 'sin_precio' ? null : product.price}
        originalPrice={product.original_price}
        priceDate={priceIs === 'referencia' && product.price_checked_at ? priceDateLabel(product.price_checked_at) : null}
        label={today ? undefined : 'Ver precio de hoy'}
        imageUrl={product.image_url}
        primaryCtaId={PRIMARY_CTA_ID}
        otherCtaIds={[SPECS_CTA_ID]}
      />
    </div>
  );
}
