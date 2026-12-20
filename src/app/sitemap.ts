import { MetadataRoute } from 'next';
import { collapseVariants, getAllProducts, getDeals } from '@/lib/queries/products';
import { getLastPriceChanges } from '@/lib/queries/price-history';
import { getPopulatedCategories } from '@/lib/categories';
import { MIN_PRODUCTS_PER_CATEGORY } from '@/lib/queries/site-categories';
import { indexableTypes, productsOfType, typePath } from '@/lib/category-listing';
import { latestDate, productLastModified } from '@/lib/sitemap-dates';
import { MODELS, getModel, modelPath, versionsOf } from '@/lib/models';
import { COMPARISONS, comparisonPath } from '@/lib/comparisons';
import { LISTING_FILTERS, MIN_FILTER_PAGE, filterPath, productsOfFilter } from '@/lib/listing-filters';
import { blackFridayPhase } from '@/lib/black-friday';
import { THERMOMETER_PATH, thermometerLastModified } from '@/lib/black-friday-thermometer';
import { GUIDES, guidePath } from '@/lib/guides';
import { getGuideView } from '@/lib/queries/guides';
import { SITE_URL } from '@/lib/site';
import { hasPricesToday } from '@/lib/price-freshness';
import type { Product } from '@/lib/types';
import { getListedStorePages } from '@/lib/queries/store-pages';
import { PAGE_STORES, storePagePath } from '@/lib/store-pages';

/**
 * Solo lo que se puede indexar y tiene contenido: productos a la venta y
 * categorías con productos. /buscar no va: es noindex, y cada búsqueda es
 * una variación de las páginas que ya están acá.
 *
 * Las fechas son las del último cambio de precio (lib/sitemap-dates), no
 * las de la revisión de cada media hora: una fecha que se mueve sin que
 * cambie nada le enseña a Google a no creerle al sitemap.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [products, deals, lastChanges, guideViews, storePages] = await Promise.all([
    getAllProducts(),
    getDeals(),
    getLastPriceChanges(),
    Promise.all(GUIDES.map(async (guide) => ({ guide, view: await getGuideView(guide) }))),
    getListedStorePages(),
  ]);

  const modified = (p: Product) => productLastModified(p, lastChanges);
  const latestOf = (list: Product[]) => latestDate(list.map(modified));
  const withDate = (date: Date | undefined) => (date ? { lastModified: date } : {});
  // Las categorías del menú: con menos productos (sin variantes repetidas) la página es noindex
  // (categoria/[categoria]/page.tsx) y no se ofrece a Google.
  const listedCategories = getPopulatedCategories(products).filter(
    (c) => collapseVariants(products.filter((p) => p.category === c.slug)).length >= MIN_PRODUCTS_PER_CATEGORY
  );

  const staticRoutes: MetadataRoute.Sitemap = [
    { url: SITE_URL, changeFrequency: 'daily', priority: 1, ...withDate(latestOf(products)) },
    {
      url: `${SITE_URL}/ofertas`,
      changeFrequency: 'daily',
      priority: 0.9,
      ...withDate(latestOf(deals.length > 0 ? deals : products)),
    },
    // Dirección fija para todos los años (lib/black-friday); cambia con las ofertas del día
    // mientras dura el evento; después, poco.
    {
      url: `${SITE_URL}/black-friday`,
      changeFrequency: blackFridayPhase() === 'despues' ? 'monthly' : 'daily',
      priority: blackFridayPhase() === 'despues' ? 0.4 : 0.8,
      ...withDate(latestOf(deals.length > 0 ? deals : products)),
    },
    // El termómetro: su fecha es la del último dato que muestra (lib/black-friday-thermometer).
    // Sin precios revisados hoy está en pausa y redirige a /black-friday: no va en el mapa.
    ...(hasPricesToday(products)
      ? [
          {
            url: `${SITE_URL}${THERMOMETER_PATH}`,
            changeFrequency: 'daily' as const,
            priority: 0.7,
            ...withDate(thermometerLastModified(Date.now())),
          },
        ]
      : []),
    // Cambia con las bajas y las ofertas del día, como /black-friday.
    {
      url: `${SITE_URL}/historial-de-precios`,
      changeFrequency: 'daily',
      priority: 0.8,
      ...withDate(latestOf(deals.length > 0 ? deals : products)),
    },
    { url: `${SITE_URL}/comparador`, changeFrequency: 'weekly', priority: 0.6 },
    { url: `${SITE_URL}/nosotros`, changeFrequency: 'monthly', priority: 0.4 },
    { url: `${SITE_URL}/como-funciona`, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${SITE_URL}/contacto`, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${SITE_URL}/privacidad`, changeFrequency: 'yearly', priority: 0.2 },
    { url: `${SITE_URL}/terminos`, changeFrequency: 'yearly', priority: 0.2 },
    ...listedCategories.map((c) => ({
      url: `${SITE_URL}/categoria/${c.slug}`,
      changeFrequency: 'daily' as const,
      priority: 0.8,
      ...withDate(latestOf(products.filter((p) => p.category === c.slug))),
    })),
    // Las páginas por tipo que se indexan (lib/category-listing). Se cuentan
    // sin variantes repetidas, igual que en la página.
    ...listedCategories.flatMap((c) => {
      const inCategory = products.filter((p) => p.category === c.slug);
      return indexableTypes(collapseVariants(inCategory), c).map((t) => ({
        url: `${SITE_URL}${typePath(c.slug, t.slug)}`,
        changeFrequency: 'daily' as const,
        priority: 0.7,
        ...withDate(latestOf(productsOfType(inCategory, t.slug))),
      }));
    }),
    // Las páginas filtradas que se indexan (lib/listing-filters), contadas
    // sin variantes repetidas, como en la página.
    ...LISTING_FILTERS.flatMap((f) => {
      const ofType = productsOfType(
        products.filter((p) => p.category === f.category),
        f.type,
      );
      const matched = productsOfFilter(ofType, f);
      if (productsOfFilter(collapseVariants(ofType), f).length < MIN_FILTER_PAGE) return [];
      return [
        {
          url: `${SITE_URL}${filterPath(f)}`,
          changeFrequency: 'daily' as const,
          priority: 0.7,
          ...withDate(latestOf(matched)),
        },
      ];
    }),
    // Las comparaciones "X vs Y" (lib/comparisons) con los dos modelos a la venta.
    ...COMPARISONS.flatMap((c) => {
      const a = getModel(c.a);
      const b = getModel(c.b);
      const onSaleA = a ? versionsOf(a, products) : [];
      const onSaleB = b ? versionsOf(b, products) : [];
      if (onSaleA.length === 0 || onSaleB.length === 0) return [];
      const onSale = [...onSaleA, ...onSaleB];
      return [
        {
          url: `${SITE_URL}${comparisonPath(c)}`,
          changeFrequency: 'daily' as const,
          priority: 0.6,
          ...withDate(latestOf(onSale)),
        },
      ];
    }),
    // Las páginas de modelo (lib/models) con alguna versión a la venta, como
    // las fichas: una sin ninguna sigue publicada, pero no se ofrece.
    ...MODELS.flatMap((m) => {
      const onSale = versionsOf(m, products);
      if (onSale.length === 0) return [];
      return [
        {
          url: `${SITE_URL}${modelPath(m.slug)}`,
          changeFrequency: 'daily' as const,
          priority: 0.8,
          ...withDate(latestOf(onSale)),
        },
      ];
    }),
    // Las guías (lib/guides) que hoy muestran algo, con la fecha del último
    // cambio de precio de lo que muestran.
    ...guideViews.flatMap(({ guide, view }) =>
      view.products.length === 0
        ? []
        : [
            {
              url: `${SITE_URL}${guidePath(guide.slug)}`,
              changeFrequency: 'daily' as const,
              priority: 0.7,
              ...withDate(latestOf(view.products)),
            },
          ],
    ),
  ];

  const productRoutes: MetadataRoute.Sitemap = products.map((p) => ({
    url: `${SITE_URL}/producto/${p.slug}`,
    changeFrequency: 'daily',
    priority: 0.9,
    ...withDate(modified(p)),
  }));

  // Las fichas de tienda (lib/store-pages), con el día en que cambió su precio; y sus listados.
  const lastPriceDay = (days: string[]) => (days.length > 0 ? { lastModified: new Date(`${days.sort()[days.length - 1]}T12:00:00Z`) } : {});
  const storeRoutes: MetadataRoute.Sitemap =
    storePages.length === 0
      ? []
      : [
          { url: `${SITE_URL}/tiendas`, changeFrequency: 'daily', priority: 0.6 },
          ...PAGE_STORES.filter((s) => storePages.some((p) => p.store === s)).map((s) => ({
            url: `${SITE_URL}/tiendas/${s}`,
            changeFrequency: 'daily' as const,
            priority: 0.7,
          })),
          ...storePages.map((p) => ({
            url: `${SITE_URL}${storePagePath(p)}`,
            changeFrequency: 'daily' as const,
            priority: 0.7,
            ...lastPriceDay(p.history.map((h) => h.day)),
          })),
        ];

  return [...staticRoutes, ...productRoutes, ...storeRoutes];
}
