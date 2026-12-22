import { Product } from '@/lib/types';
import { resolveDescription } from '@/lib/product-description';
import { buyUrl } from '@/lib/outbound';
import { SITE_URL } from '@/lib/site';
import { PRICE_TODAY_MS, priceState } from '@/lib/price-freshness';
import { structuredName } from '@/lib/structured-name';

/**
 * JSON dentro de un <script>. Un nombre o una spec con "</script>" cerraría
 * la etiqueta y lo que viene después se ejecutaría como HTML: los datos
 * vienen de Mercado Libre y de lo que se pega en el admin, así que se
 * escapa siempre.
 */
export function jsonLdString(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

/**
 * La oferta de un producto, la misma en la ficha y en la página de su modelo.
 *
 * Solo lo que es cierto hoy: si el producto está fuera de venta se declara
 * OutOfStock y sin link de compra (un link a una oferta que no existe es
 * justo lo que Google penaliza). Y si está a la venta pero su precio no se
 * revisó hoy (lib/price-freshness), no se declara ninguna oferta: null.
 * Google mostraría ese precio como vigente al lado del resultado.
 */
export function productOffer(product: Product) {
  if (product.is_active && priceState(product.price_checked_at) !== 'hoy') return null;
  const freeShipping = product.offer_info?.free_shipping === true;
  // Hasta cuándo vale el precio declarado: lo que dura "de hoy" (lib/price-freshness) desde que se revisó.
  // Google y los asistentes de IA dejan de mostrar un precio vencido en vez de uno viejo como vigente.
  const checked = product.price_checked_at ? Date.parse(product.price_checked_at) : NaN;
  const validUntil = Number.isFinite(checked) ? new Date(checked + PRICE_TODAY_MS).toISOString() : null;

  return {
    '@type': 'Offer',
    priceCurrency: 'CLP',
    price: product.price,
    ...(product.ml_product_id ? { sku: product.ml_product_id } : {}),
    ...(product.is_active && validUntil ? { priceValidUntil: validUntil } : {}),
    // Sin itemCondition: la condición de la oferta (nuevo, usado) no se guarda.
    ...(product.is_active
      ? { availability: 'https://schema.org/InStock', url: buyUrl(product) }
      : { availability: 'https://schema.org/OutOfStock' }),
    // El envío gratis lo confirma Mercado Libre en la última revisión de
    // precio; sin ese dato no se declara nada.
    ...(freeShipping
      ? {
          shippingDetails: {
            '@type': 'OfferShippingDetails',
            shippingRate: { '@type': 'MonetaryAmount', value: 0, currency: 'CLP' },
            shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'CL' },
          },
        }
      : {}),
  };
}

/**
 * Dato estructurado de la ficha. Nunca aggregateRating ni review: no tenemos
 * reseñas propias, y copiar las de ML sería inventarlas.
 *
 * Sin oferta no va nada: Google exige que un Product traiga oferta, reseña o
 * puntuación, y un Product pelado cuenta como error de "Fragmentos de
 * producto" en Search Console (aviso del 01-12-2026, una semana después de
 * dejar de declarar los precios que no son de hoy). La ficha sigue indexable
 * con sus migas; el fragmento con precio vuelve cuando el precio se revisa.
 */
export function ProductJsonLd({ product }: { product: Product }) {
  const offer = productOffer(product);
  if (!offer) return null;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: structuredName(product.name),
    // La ficha de este sitio (la misma del canonical) y el código del
    // producto en el catálogo de Mercado Libre: con eso Google sabe que
    // varias páginas hablan del mismo producto.
    url: `${SITE_URL}/producto/${product.slug}`,
    ...(product.ml_product_id ? { sku: product.ml_product_id } : {}),
    image: [product.image_url],
    description: resolveDescription(product),
    // Google marca el dato estructurado como inválido si `brand.name` viene
    // vacío — mejor omitir la propiedad completa cuando no sabemos la marca.
    ...(product.brand?.trim() ? { brand: { '@type': 'Brand', name: product.brand } } : {}),
    offers: offer,
  };

  return (
    <script
      type="application/ld+json"
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{ __html: jsonLdString(jsonLd) }}
    />
  );
}
