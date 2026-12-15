import type { Metadata } from 'next';
import Link from 'next/link';
import { priceState } from '@/lib/price-freshness';
import Image from 'next/image';
import { CalendarDays, Gift, Search, Check, Tags, ChartNoAxesColumn, Link2, Flame, Sparkles, TrendingUp } from 'lucide-react';
import { getAllProducts, getCatalogProducts } from '@/lib/queries/products';
import { getDealsWithStats } from '@/lib/queries/deals';
import { getPopularProducts } from '@/lib/queries/popular';
import { getAffiliateSettings } from '@/lib/settings';
import { mlOffersUrl } from '@/lib/outbound';
import { AffiliateButton } from '@/components/product/AffiliateButton';
import { POPULAR_MIN } from '@/lib/popular';
import { dropsById } from '@/lib/deal-rank';
import { blackFridayPhase, isGiftSeason } from '@/lib/black-friday';
import { selectHomeDeals } from '@/lib/home-deals';
import { selectTodayShowcase } from '@/lib/home-today';
import { ProductGrid } from '@/components/product/ProductGrid';
import { DealStrip } from '@/components/product/DealStrip';
import { DealSpotlight } from '@/components/product/DealSpotlight';
import { TodayPriceShowcase } from '@/components/product/TodayPriceShowcase';
import { BRAND_GRADIENT, COMPARADOR_ICON, IconTile, categoryIconStyle } from '@/components/brand/CategoryIcon';
import { QuickCompare } from '@/components/compare/QuickCompare';
import { getSiteCategories } from '@/lib/queries/site-categories';
import { jsonLdString } from '@/components/seo/ProductJsonLd';
import { SITE_URL } from '@/lib/site';

// El canonical va por pagina y no en el layout: ahi convertiria a todo el
// sitio en duplicado de la home.
// Título elegido por el dueño el 06-11-2026.
export const metadata: Metadata = {
  title: { absolute: 'Precios de tecnología en Chile con historial | ComparaTech' },
  alternates: { canonical: '/' },
};

/**
 * El nombre del sitio para Google ("site name" en los resultados), en la
 * portada como pide su guía. Hace falta porque "Compara Tech" también es un
 * canal de YouTube grande y un sitio de Francia: con esto Google sabe que
 * este dominio se llama ComparaTech y que comparatech.cl es otra forma de
 * decirlo.
 */
const WEBSITE_JSON_LD = jsonLdString({
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'ComparaTech',
  alternateName: ['comparatech.cl', 'ComparaTech Chile'],
  url: `${SITE_URL}/`,
});

// Revalida sola: así el catálogo se actualiza (sin tener que hacer un
// redeploy manual) cuando se cargan productos nuevos en Supabase.
// Cada hora (antes cada 5 minutos), como los datos que lee: el catálogo se
// guarda 1 hora y la revisión de precios purga todo el sitio cuando algo
// visible cambia. El 05-11-2026 el sitio iba en 155% de la CPU gratis de
// Vercel y 140% de las escrituras de páginas: armar cada 5 minutos lo mismo
// era la mayor parte.
export const revalidate = 3600;

// Sin "Precios actualizados" ni "ofertas a la vista": desde el 23-11-2026
// Mercado Libre no entrega precios y cada uno va con la fecha de su última
// revisión (lib/price-freshness). Lo que el sitio tiene es el historial.
const BENEFITS = [
  'Comparación lado a lado',
  'Historial de precios',
  'Enlaces directos a Mercado Libre',
  'Fácil y rápido',
];

const WHY_US = [
  { icon: Search, title: 'Ahorra tiempo', desc: 'Compara varios productos en segundos.' },
  { icon: Tags, title: 'Historial de precios', desc: 'Mira cuánto costaba cada producto y cómo se movió su precio, para saber si una oferta es real.' },
  { icon: ChartNoAxesColumn, title: 'Información clara', desc: 'Especificaciones ordenadas y fáciles de entender.' },
  { icon: Link2, title: 'Enlaces directos', desc: 'Ve directamente a comprar en Mercado Libre.' },
];

/**
 * Qué decir de cada categoría en la portada. El icono y el color salen de
 * components/brand/CategoryIcon, el mismo mapa que usa el menú: una
 * categoría nueva aparece con icono aunque todavía no tenga texto acá.
 */
const CATEGORY_DESC: Record<string, string> = {
  celulares: 'Compara precios y especificaciones de smartphones',
  computacion: 'Notebooks, componentes y más',
  electronica: 'Televisores, relojes y accesorios',
  audio: 'Audífonos, parlantes y más',
  gaming: 'Consolas, controles y accesorios',
  hogar: 'Sillas, escritorios e iluminación',
  electrodomesticos: 'Línea blanca y cocina',
  belleza: 'Perfumes, maquillaje y cuidado personal',
};

/** Hex de 6 dígitos a rgba, para el resplandor de cada tarjeta. */
function glowOf(hex: string, alpha = 0.45): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/** Cuántas ofertas van en la franja del celular y en la grilla de escritorio. */
const DEALS_MOBILE = 8;
const DEALS_DESKTOP = 8;
const PICKS_LIMIT = 4;
const NEW_LIMIT = 8;
/** "Los más populares": ocho en pantallas grandes, los primeros cuatro en el celular. */
const POPULAR_LIMIT = 8;
const POPULAR_MOBILE = 4;
/** Productos de cada categoría que ofrece el comparador rápido de la portada. */
const COMPARE_PER_CATEGORY = 15;

const dropDateFmt = new Intl.DateTimeFormat('es-CL', {
  timeZone: 'America/Santiago',
  day: 'numeric',
  month: 'short',
});

export default async function HomePage() {
  const [catalog, allProducts, categories, { deals: allDeals, stats, unread }] = await Promise.all([
    getCatalogProducts(),
    // Todas las versiones (lee el mismo caché que el catálogo): el precio de hoy puede ser de un color que el
    // catálogo colapsado no muestra.
    getAllProducts(),
    getSiteCategories(),
    getDealsWithStats(),
  ]);

  // Qué ofertas van arriba lo decide lib/home-deals: las que más interesan
  // entre las de precio estable y recién revisado, y cada hora encabeza otra.
  // La hora se toma acá porque la página es estática: se fija cada vez que
  // se regenera, no en cada visita.
  const now = Date.now();
  const { spotlight, block } = selectHomeDeals(allDeals, stats, now, { size: 1 + DEALS_DESKTOP, unread });
  // Sin destacada, el encabezado rota los productos con precio de hoy (revisados a mano o informados por el
  // canal de afiliados, lib/home-today) en vez de la ilustración fija.
  const todayShowcase = spotlight
    ? []
    : selectTodayShowcase(allProducts, now).map(({ description: _description, ...card }) => card);
  const drops = dropsById(block, stats, now);

  const spotlightDrop = spotlight ? drops[spotlight.id] : undefined;
  // En el celular no hay encabezado con oferta: la destacada es la primera tarjeta de la franja.
  const mobileDeals = block.slice(0, DEALS_MOBILE);
  // En escritorio la destacada ya está en el encabezado y la grilla sigue
  // desde la segunda. Sin destacada, la grilla parte desde la primera.
  const desktopDeals = spotlight ? block.slice(1, 1 + DEALS_DESKTOP) : block.slice(0, DEALS_DESKTOP);

  // Sin ofertas (no hay precios revisados hoy, ver lib/price-freshness), o
  // con unas pocas (las de los precios revisados a mano, lib/manual-price),
  // van también los productos que más se abren en Mercado Libre desde el
  // sitio (lib/popular), sin repetir los que ya están en las ofertas. Con
  // menos de POPULAR_MIN, nada.
  const inDeals = new Set(block.map((p) => p.id));
  const popularFound =
    block.length < POPULAR_MIN
      ? (await getPopularProducts(POPULAR_LIMIT + block.length)).filter((p) => !inDeals.has(p.id)).slice(0, POPULAR_LIMIT)
      : [];
  const popular = popularFound.length >= POPULAR_MIN ? popularFound : [];
  // Las ofertas del día están en Mercado Libre: el botón lleva allá (lib/outbound, mlOffersUrl).
  const offersUrl = popular.length > 0 ? mlOffersUrl(await getAffiliateSettings()) : null;

  // Los productos marcados como destacados en el admin. Si no hay ninguno,
  // el bloque no aparece: mejor nada que una sección vacía.
  const picks = catalog.filter((p) => p.is_featured).slice(0, PICKS_LIMIT);

  // "Precios revisados hoy": lo que tiene precio de hoy (a mano o del canal)
  // y no está más arriba. Hasta el 30-11-2026 acá iba "Recién agregados",
  // ocho productos con el precio del 23/11: lo único fresco del sitio es lo
  // que se revisa cada día, y es lo que más clics al botón trae.
  const shownAbove = new Set([...mobileDeals, ...desktopDeals, ...popular, ...picks].map((p) => p.id));
  const fresh = catalog.filter((p) => !shownAbove.has(p.id) && priceState(p.price_checked_at, now) === 'hoy').slice(0, NEW_LIMIT);

  // El comparador rápido recibe solo lo que usa para elegir, y solo lo más
  // vendido de cada categoría: con el catálogo entero la portada llevaba dos
  // listas de 700 productos escritas en el HTML (dos tercios de su peso), y
  // nadie encuentra nada en un desplegable de ese largo. El comparador
  // completo sigue en /comparador.
  const perCategory = new Map<string, number>();
  const compareOptions = [...catalog]
    .sort((a, b) => (b.seller_sales_count ?? 0) - (a.seller_sales_count ?? 0))
    .filter((p) => {
      const used = perCategory.get(p.category) ?? 0;
      perCategory.set(p.category, used + 1);
      return used < COMPARE_PER_CATEGORY;
    })
    .map(({ slug, name, category, ml_domain_id, seller_sales_count }) => ({
      slug,
      name,
      category,
      ml_domain_id,
      seller_sales_count,
    }));

  const categoryCards = [
    ...categories.map((c) => ({
      href: `/categoria/${c.slug}`,
      title: c.name,
      desc: CATEGORY_DESC[c.slug] ?? 'Ver productos',
      style: categoryIconStyle(c.slug),
    })),
    {
      href: '/comparador',
      title: 'Comparador',
      desc: 'Compara 2 productos en detalle',
      style: COMPARADOR_ICON,
    },
  ];

  return (
    <div className="mx-auto max-w-6xl px-4 pb-10 pt-4 sm:pt-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: WEBSITE_JSON_LD }} />
      {/* Hero. En el celular queda solo el título y el buscador: todo lo
          demás empujaba la primera oferta fuera de la pantalla, y el tráfico
          de redes llega casi entero desde el teléfono. En escritorio, la
          mitad derecha es la oferta destacada de esta hora. Sin destacada,
          rotan los productos con precio de hoy, también en el celular (bajo
          el buscador: son la primera oferta que se ve). */}
      <section className="relative mb-6 overflow-hidden rounded-3xl border border-border bg-surface px-5 py-6 sm:mb-12 sm:px-10 sm:py-10">
        <div
          className="pointer-events-none absolute inset-0 -z-10"
          style={{
            background:
              'radial-gradient(55% 65% at 15% 15%, rgba(8,126,255,0.18) 0%, rgba(8,126,255,0) 60%), radial-gradient(45% 55% at 90% 20%, rgba(0,212,255,0.14) 0%, rgba(0,212,255,0) 65%)',
          }}
        />
        {/* grid-cols-1 en el celular: sin él la columna medía lo que pide el buscador (unos 350 px) y en un
            teléfono de 375 px el botón Buscar quedaba cortado. */}
        <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-[1.05fr_0.95fr] lg:gap-10">
          <div>
            <span className="hidden items-center gap-1.5 rounded-full border border-border bg-surface2 px-3.5 py-1.5 text-xs font-medium text-muted sm:inline-flex">
              Compara · Elige · Ahorra
            </span>
            <h1 className="font-heading text-3xl font-extrabold leading-[1.08] tracking-tight sm:mt-5 sm:text-5xl">
              {/* Titular elegido por el dueño el 06-11-2026. */}
              ¿Bajó de verdad? <br className="hidden sm:block" />
              Mira su historial <span className="text-accent">antes de comprar</span>
            </h1>
            <p className="mt-4 hidden max-w-md text-muted sm:block">
              Compara especificaciones y precios de celulares, computadores,
              audífonos y más, todo en una sola tabla.
            </p>

            <ul className="mt-6 hidden grid-cols-2 gap-x-6 gap-y-2 sm:grid">
              {BENEFITS.map((b) => (
                <li key={b} className="flex items-center gap-2 text-sm text-muted">
                  <Check size={15} className="shrink-0 text-accent" />
                  {b}
                </li>
              ))}
            </ul>

            <form action="/buscar" method="get" role="search" className="mt-5 flex max-w-md gap-2 sm:mt-7">
              <div className="relative min-w-0 flex-1">
                <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  data-clarity-mask="True"
                  type="text"
                  name="q"
                  aria-label="Buscar productos"
                  placeholder="Busca un producto, marca o modelo..."
                  className="w-full rounded-xl border border-border bg-surface2 py-3 pl-10 pr-3 text-sm text-fg placeholder:text-muted transition focus:border-accent focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="shrink-0 rounded-xl bg-gradient-to-r from-blue to-accent px-5 py-3 font-heading text-sm font-semibold text-ink transition hover:opacity-90"
              >
                Buscar →
              </button>
            </form>
          </div>

          {spotlight ? (
            // Desde lg: más abajo el encabezado es de una columna y la
            // franja de ofertas viene justo después.
            <div className="hidden lg:block">
              <DealSpotlight
                product={(({ description: _description, ...card }) => card)(spotlight)}
                drop={spotlightDrop}
                dropDate={spotlightDrop ? dropDateFmt.format(new Date(spotlightDrop.since)) : null}
                dealsCount={allDeals.length}
              />
            </div>
          ) : todayShowcase.length > 0 ? (
            // Los productos con precio de hoy, uno tras otro. También en el
            // celular, bajo el buscador: ahí son la primera oferta que se ve.
            <div className="mx-auto w-full max-w-md lg:max-w-none">
              <TodayPriceShowcase products={todayShowcase} />
            </div>
          ) : (
            // Sin una oferta que pase las reglas para encabezar ni precios
            // de hoy queda la ilustración de siempre: mejor eso que
            // destacar un precio que puede haber cambiado.
            <div className="relative mx-auto hidden aspect-square w-full max-w-md lg:block">
              <Image
                src="/hero-products.png"
                alt="Notebook, celular y audífonos sobre una plataforma iluminada"
                fill
                sizes="(min-width: 1024px) 448px, 0px"
                className="object-contain drop-shadow-2xl"
                priority
              />
            </div>
          )}
        </div>
      </section>

      {/* Del 1 al 24 de diciembre, la guía de regalos (auditoría del 30-11-2026: terminado el Black Friday nada reemplazaba el aviso). */}
      {blackFridayPhase(now) === 'despues' && isGiftSeason(now) && (
        <Link
          href="/guias/regalos-tecnologicos"
          prefetch={false}
          className="mb-6 flex items-center justify-between gap-3 rounded-2xl border border-accent/40 bg-accent/10 px-4 py-3 text-sm font-medium text-fg transition hover:bg-accent/15 sm:mb-12"
        >
          <span className="flex items-center gap-2.5">
            <Gift size={18} className="shrink-0 text-accent" aria-hidden />
            Regalos de Navidad: ideas de tecnología por presupuesto, con el precio de hoy en Mercado Libre
          </span>
          <span className="shrink-0 text-accent" aria-hidden>
            →
          </span>
        </Link>
      )}

      {/* Texto aprobado por el dueño el 22-11-2026. Se va sola al terminar el
          evento: la portada se regenera cada hora. */}
      {blackFridayPhase(now) !== 'despues' && (
        <Link
          href="/black-friday"
          prefetch={false}
          className="mb-6 flex items-center justify-between gap-3 rounded-2xl border border-accent/40 bg-accent/10 px-4 py-3 text-sm font-medium text-fg transition hover:bg-accent/15 sm:mb-12"
        >
          <span className="flex items-center gap-2.5">
            <CalendarDays size={18} className="shrink-0 text-accent" aria-hidden />
            Black Friday del 27 al 30-11: revisa el historial antes de comprar
          </span>
          <span className="shrink-0 text-accent" aria-hidden>
            →
          </span>
        </Link>
      )}

      {/* Ofertas — lo primero después del hero: es el gancho real del sitio
          y el destino de lo que se publica en redes. Solo aparece si hay
          rebajas de verdad, para no dejar una sección vacía. */}
      {mobileDeals.length > 0 && (
        <section className="mb-12 sm:mb-16">
          <div className="mb-3 flex items-end justify-between gap-4 sm:mb-5">
            <div>
              <h2 className="flex items-center gap-2 font-heading text-xl font-bold sm:text-2xl">
                <Flame size={22} className="text-orange-500" />
                Ofertas del día
              </h2>
              <p className="mt-1 hidden text-sm text-muted sm:block">
                {allDeals.length} {allDeals.length === 1 ? 'producto' : 'productos'} con 20% o más de descuento.
                {/* Con unas pocas (precios revisados a mano, lib/manual-price) nada va cambiando solo. */}
                {allDeals.length >= POPULAR_MIN && ' Esta selección va cambiando durante el día.'}
              </p>
            </div>
            <Link
              href="/ofertas"
              className="shrink-0 rounded-full border border-accent/40 px-3.5 py-1.5 text-sm font-medium text-accent transition hover:bg-accent/10"
            >
              {allDeals.length === 1 ? 'Ver la oferta →' : `Ver las ${allDeals.length} →`}
            </Link>
          </div>
          {/* Franja deslizable en el celular, grilla en pantallas grandes. */}
          <div className="lg:hidden">
            <DealStrip
              products={mobileDeals.map(({ description: _description, ...card }) => card)}
              placement="home-ofertas"
              drops={drops}
            />
          </div>
          <div className="hidden lg:block">
            <ProductGrid products={desktopDeals} placement="home-ofertas" drops={drops} />
          </div>
        </section>
      )}

      {/* Los más populares: cuando no hay ofertas que mostrar, o hay muy pocas. El texto
          dice lo que es (lo que más se abre), sin llamarlos mejores ni baratos. */}
      {popular.length > 0 && (
        <section className="mb-12 sm:mb-16">
          <div className="mb-3 sm:mb-5">
            <h2 className="flex items-center gap-2 font-heading text-xl font-bold sm:text-2xl">
              <TrendingUp size={22} className="text-accent" />
              Los más populares
            </h2>
            <p className="mt-1 text-sm text-muted">
              Los productos que más personas fueron a ver a Mercado Libre desde ComparaTech en los últimos 30 días.
            </p>
          </div>
          <div className="sm:hidden">
            <ProductGrid products={popular.slice(0, POPULAR_MOBILE)} placement="home-populares" eagerImages={2} />
          </div>
          <div className="hidden sm:block">
            <ProductGrid products={popular} placement="home-populares" eagerImages={4} />
          </div>
          {offersUrl && (
            <div className="mt-6 flex justify-center">
              <AffiliateButton
                href={offersUrl}
                placement="ofertas-ml"
                label="Ver las ofertas de hoy en Mercado Libre"
                className="w-full text-sm sm:w-auto"
              />
            </div>
          )}
        </section>
      )}

      {/* Categorías */}
      <section className="mb-16">
        <h2 className="mb-5 font-heading text-xl font-bold sm:text-2xl">Explora por categoría</h2>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {categoryCards.map((c) => (
            <Link
              key={c.href}
              href={c.href}
              className="group flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5 transition duration-200 hover:-translate-y-0.5 hover:border-white/20 hover:shadow-[0_0_40px_-14px_var(--glow)]"
              style={{ '--glow': glowOf(c.style.to) } as React.CSSProperties}
            >
              <IconTile {...c.style} className="transition duration-200 group-hover:scale-105" />
              <div>
                <p className="font-heading text-base font-semibold text-fg">{c.title}</p>
                <p className="mt-0.5 text-xs text-muted">{c.desc}</p>
              </div>
              <span className="mt-auto text-xs font-medium text-accent opacity-0 transition group-hover:opacity-100">
                Ver más →
              </span>
            </Link>
          ))}
        </div>
      </section>

      {/* Comparador rápido */}
      {compareOptions.length >= 2 && (
        <section className="mb-16">
          <QuickCompare products={compareOptions} />
        </section>
      )}

      {/* Destacados: los productos marcados así en el admin. El título no
          los atribuye a nadie ni los llama recomendados: nadie los revisa
          uno por uno. */}
      {picks.length > 0 && (
        <section className="mb-16">
          <div className="mb-5 flex items-baseline justify-between">
            <h2 className="flex items-center gap-2 font-heading text-2xl font-bold">
              <Sparkles size={20} className="text-accent" />
              Destacados
            </h2>
          </div>
          <ProductGrid products={picks} placement="home" />
        </section>
      )}

      {/* Precios revisados hoy */}
      {fresh.length > 0 && (
        <section className="mb-16">
          <div className="mb-5 flex items-baseline justify-between">
            <h2 className="font-heading text-2xl font-bold">Precios revisados hoy</h2>
            <span className="text-sm text-muted">{fresh.length} productos</span>
          </div>
          <ProductGrid products={fresh} placement="home-nuevos" />
        </section>
      )}

      {/* ¿Por qué usar ComparaTech? */}
      <section className="mb-16 text-center">
        <h2 className="font-heading text-2xl font-bold">¿Por qué usar ComparaTech?</h2>
        <p className="mx-auto mt-1.5 max-w-md text-sm text-muted">
          Precios y especificaciones en un solo lugar, para que compares antes de comprar.
        </p>
        <div className="mt-8 grid grid-cols-2 gap-6 sm:grid-cols-4">
          {WHY_US.map((w) => (
            <div key={w.title} className="flex flex-col items-center gap-2.5">
              <IconTile icon={w.icon} {...BRAND_GRADIENT} size="base" />
              <p className="font-heading text-sm font-semibold text-fg">{w.title}</p>
              <p className="text-xs leading-relaxed text-muted">{w.desc}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
