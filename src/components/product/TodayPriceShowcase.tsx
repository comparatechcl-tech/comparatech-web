'use client';

// Componente de cliente: rota solo, y <Image loader={...}> recibe una función
// que no cruza de servidor a cliente (lo mismo que DealSpotlight).
import { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Tag } from 'lucide-react';
import type { Product } from '@/lib/types';
import { formatCLP } from '@/lib/format';
import { buyUrl } from '@/lib/outbound';
import mlImageLoader from '@/lib/ml-image-loader';
import { discountOf } from '@/lib/deal-rank';
import { priceState } from '@/lib/price-freshness';
import { AffiliateButton } from './AffiliateButton';
import { DealBadge } from './DealBadge';
import { PriceFreshness } from './PriceFreshness';

/** Cuánto se queda cada producto antes de pasar al siguiente. */
const ROTATE_MS = 6000;

type ShowcaseProduct = Omit<Product, 'description'>;

/**
 * Los productos con precio de hoy, uno tras otro, en el encabezado de la
 * portada (cuáles, lib/home-today). Reemplaza a la ilustración fija que
 * quedaba cuando no había una oferta destacada.
 *
 * Pasa solo cada 6 segundos; se detiene mientras el mouse o el foco están
 * encima, cuando la persona usa las flechas o los puntos, y si pidió menos
 * movimiento en su equipo. Todas las tarjetas van en el HTML, una sobre
 * otra: el bloque no cambia de alto al pasar de una a otra.
 *
 * La página se sirve armada y un precio deja de ser de hoy a las 24 horas:
 * ya en el navegador, lo que dejó de ser de hoy se saca.
 */
export function TodayPriceShowcase({ products }: { products: ShowcaseProduct[] }) {
  const [now, setNow] = useState<number | null>(null);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [stopped, setStopped] = useState(false);

  useEffect(() => {
    setNow(Date.now());
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) setStopped(true);
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  // Antes de hidratar, todas (lo mismo que escribió el servidor).
  const shown = now === null ? products : products.filter((p) => priceState(p.price_checked_at, now) === 'hoy');
  const count = shown.length;
  const active = count > 0 ? index % count : 0;

  useEffect(() => {
    if (count < 2 || paused || stopped) return;
    const timer = setTimeout(() => setIndex((i) => (i + 1) % count), ROTATE_MS);
    return () => clearTimeout(timer);
  }, [count, paused, stopped, index]);

  if (count === 0) return null;

  const go = (next: number) => {
    setStopped(true);
    setIndex(((next % count) + count) % count);
  };

  return (
    <section
      aria-roledescription="carrusel"
      aria-label="Productos con precio de hoy"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      className="relative overflow-hidden rounded-3xl border border-white/10 bg-surface2/80 p-5 shadow-[0_30px_80px_-40px_rgba(0,212,255,0.55)]"
    >
      {/* grid-cols-1: la columna mide lo que mide la tarjeta (sin él, lo que pide la tarjeta más ancha). */}
      <div className="grid grid-cols-1">
        {shown.map((product, i) => {
          const discount = discountOf(product);
          const isActive = i === active;
          return (
            <div
              key={product.id}
              role="group"
              aria-roledescription="producto"
              aria-label={`${i + 1} de ${count}`}
              aria-hidden={!isActive}
              className={`[grid-area:1/1] transition-opacity duration-500 motion-reduce:transition-none ${
                isActive ? 'visible opacity-100' : 'invisible opacity-0'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-accent">
                  <Tag size={15} aria-hidden /> Precio de hoy
                </span>
                <DealBadge discount={discount} className="!px-2.5 !py-1.5 !text-sm" />
              </div>

              <Link href={`/producto/${product.slug}`} prefetch={false} className="group mt-4 flex gap-4">
                <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-2xl bg-white sm:h-36 sm:w-36">
                  <Image
                    loader={mlImageLoader}
                    src={product.image_url}
                    alt={product.name}
                    fill
                    sizes="144px"
                    priority={i === 0}
                    className="object-contain p-2 transition duration-300 group-hover:scale-105"
                  />
                </div>
                <div className="flex min-w-0 flex-col">
                  {/* No es un título: ocho productos en el encabezado serían ocho títulos de la portada. */}
                  <p className="line-clamp-3 font-heading text-base font-semibold leading-snug text-fg transition group-hover:text-accent">
                    {product.name}
                  </p>
                  <p className="mt-auto pt-2 font-heading text-2xl font-extrabold leading-none text-fg sm:text-3xl">
                    {formatCLP(product.price)}
                  </p>
                  {product.original_price && discount > 0 && (
                    <p className="mt-1 text-sm text-muted">
                      Sin descuento <span className="line-through">{formatCLP(product.original_price)}</span>
                    </p>
                  )}
                </div>
              </Link>

              <AffiliateButton
                href={buyUrl(product)}
                productId={product.id}
                productName={product.name}
                placement="home-hoy"
                className="mt-4 w-full text-sm"
              />
              {discount > 0 && (
                <p className="mt-3 text-[11px] leading-snug text-muted">
                  El descuento y la cifra tachada son los que muestra Mercado Libre.
                </p>
              )}
              <div className="flow-root min-h-[1.375rem]">
                <PriceFreshness checkedAt={product.price_checked_at} />
              </div>
            </div>
          );
        })}
      </div>

      {count > 1 && (
        <div className="mt-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => go(active - 1)}
            aria-label="Producto anterior"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border text-fg transition hover:border-accent"
          >
            <ChevronLeft size={18} aria-hidden />
          </button>
          {/* Ocho puntos caben en una línea en un teléfono de 375 px. */}
          <div className="flex min-w-0 items-center justify-center gap-0.5">
            {shown.map((product, i) => (
              <button
                key={product.id}
                type="button"
                onClick={() => go(i)}
                aria-label={`Ver el producto ${i + 1} de ${count}`}
                aria-current={i === active ? 'true' : undefined}
                className="inline-flex h-11 w-4 shrink-0 items-center justify-center"
              >
                <span
                  className={`block h-2 rounded-full transition-all ${i === active ? 'w-4 bg-accent' : 'w-2 bg-border'}`}
                  aria-hidden
                />
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => go(active + 1)}
            aria-label="Producto siguiente"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border text-fg transition hover:border-accent"
          >
            <ChevronRight size={18} aria-hidden />
          </button>
        </div>
      )}
    </section>
  );
}
