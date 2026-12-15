import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ getSupabaseAdmin: () => null }));
// lib/settings usa cache() de React, que solo existe dentro de Next.
vi.mock('@/lib/settings', () => ({ readAffiliateSettings: vi.fn() }));
vi.mock('@/lib/queries/price-history', () => ({ getPriceStatsMany: vi.fn(), getPriceStatsManyChecked: vi.fn() }));

import { buildStoresCarouselCaptions } from '@/lib/content/captions';
import { buildStoresCarousel, pickStoresCarousel } from '@/lib/social/carousel-stores';
import { carouselPath, checkCarouselPath, type CarouselSlide } from '@/lib/social/carousel-url';
import type { StorePrice } from '@/lib/social/store-prices';
import type { SocialProduct } from '@/lib/social/telegram';

const KEY = Buffer.alloc(32, 7);
const NOW = new Date('2026-12-14T15:00:00Z');
const CHECKED = '2026-12-14T13:17:00.000Z';

function product(n: number, over: Partial<SocialProduct> = {}): SocialProduct {
  return {
    id: `00000000-0000-4000-8000-00000000000${n}`,
    name: `Producto ${n}`,
    slug: `producto-${n}`,
    brand: 'Marca',
    category: `cat-${n}`,
    price: 100_000,
    image_url: 'https://http2.mlstatic.com/D_1-F.jpg',
    is_active: true,
    is_hidden: false,
    deleted_at: null,
    ml_family_id: null,
    ...over,
  } as SocialProduct;
}

function offer(price: number, store = 'paris'): StorePrice {
  const names: Record<string, string> = { paris: 'Paris', samsung: 'Samsung', xiaomi: 'Xiaomi' };
  return { store, storeName: names[store], price, checkedAt: CHECKED, url: `https://www.${store}.cl/p/1` };
}

describe('pickStoresCarousel', () => {
  it('ordena por cuánto baja respecto del último precio de Mercado Libre y deja fuera lo más caro', () => {
    const products = [product(1), product(2), product(3), product(4)];
    const offers = new Map([
      [products[0].id, offer(95_000)],
      [products[1].id, offer(70_000, 'samsung')],
      [products[2].id, offer(120_000)],
      [products[3].id, offer(85_000, 'xiaomi')],
    ]);
    const picks = pickStoresCarousel(products, offers);
    expect(picks.map((p) => p.product.id)).toEqual([products[1].id, products[3].id, products[0].id]);
  });

  it('un color por modelo y dos por categoría', () => {
    const products = [1, 2, 3, 4, 5, 6].map((n) => product(n, { category: n <= 3 ? 'celulares' : `cat-${n}` }));
    products[5] = product(6, { name: 'Producto 5 Plateado' });
    const offers = new Map(products.map((p, i) => [p.id, offer(50_000 + i * 1000)]));
    const picks = pickStoresCarousel(products, offers);
    // 1 y 2 (celulares, el 3 ya no cabe), 4 y 5; el 6 es otro color del 5.
    expect(picks.map((p) => p.product.name)).toEqual(['Producto 1', 'Producto 2', 'Producto 4', 'Producto 5']);
  });

  it('dos colores del mismo modelo salen una vez', () => {
    const products = [product(1, { name: 'Redmi Watch 6 Active Naranja' }), product(2, { name: 'Redmi Watch 6 Active Plateado' })];
    const offers = new Map(products.map((p) => [p.id, offer(42_990, 'xiaomi')]));
    expect(pickStoresCarousel(products, offers)).toHaveLength(1);
  });

  it('sin foto o fuera de venta no entra', () => {
    const products = [product(1, { image_url: '' }), product(2, { is_active: false })];
    const offers = new Map(products.map((p) => [p.id, offer(50_000)]));
    expect(pickStoresCarousel(products, offers)).toEqual([]);
  });
});

describe('buildStoresCarousel', () => {
  it('firma cada lámina con el precio y la tienda, y el texto dice de qué tienda es cada precio', () => {
    const products = [product(1), product(2), product(3)];
    const picks = [
      { product: products[0], offer: offer(70_000, 'samsung') },
      { product: products[1], offer: offer(80_000, 'xiaomi') },
      { product: products[2], offer: offer(90_000) },
    ];
    const carousel = buildStoresCarousel(picks, { now: NOW, key: KEY, siteUrl: 'https://www.comparatech.cl' });
    expect(carousel).not.toBeNull();
    const [ids, file] = carousel!.entries[0].image.replace('/social/carrusel/', '').split('/');
    const check = checkCarouselPath(ids, file, KEY, Math.floor(NOW.getTime() / 1000));
    expect(check.ok && check.slide.type === 'producto' && check.slide.item).toMatchObject({ price: 70_000, store: 'samsung', dropAmount: 0 });
    expect(carousel!.rangeLabel).toBe('el 14 de diciembre');
    expect(carousel!.captions.instagram).toContain('$70.000 en Samsung');
    expect(carousel!.captions.instagram).toContain('precios de Samsung, Xiaomi y Paris');
    expect(carousel!.captions.instagram).not.toMatch(/mejor precio|más barato|bajó|descuento/i);
    expect(carousel!.entries[0].link).toContain('awin1.com');
  });

  it('con menos de tres no se arma', () => {
    expect(buildStoresCarousel([{ product: product(1), offer: offer(1000) }], { now: NOW, key: KEY, siteUrl: 'https://x.cl' })).toBeNull();
  });
});

describe('láminas de tiendas', () => {
  const set = { kind: 'tiendas' as const, day: 20261214, ids: [product(1).id], expiresAt: 2_000_000_000 };
  const item = { rank: 1, price: 70_000, dropAmount: 0, dropSince: 0, checkedAt: 1_797_000_000, freeShipping: false, full: false };

  it('sin tienda, o con baja o envío, no se firman', () => {
    expect(carouselPath({ type: 'producto', set, item } as CarouselSlide, KEY)).toBeNull();
    expect(carouselPath({ type: 'producto', set, item: { ...item, store: 'paris', dropAmount: 1 } } as CarouselSlide, KEY)).toBeNull();
    expect(carouselPath({ type: 'producto', set, item: { ...item, store: 'paris', freeShipping: true } } as CarouselSlide, KEY)).toBeNull();
  });

  it('una tienda en un carrusel de bajas no se firma, y cambiar la tienda rompe la firma', () => {
    const bajas = { ...set, kind: 'bajas' as const };
    expect(carouselPath({ type: 'producto', set: bajas, item: { ...item, dropAmount: 5, dropSince: 1, store: 'paris' } } as CarouselSlide, KEY)).toBeNull();
    const path = carouselPath({ type: 'producto', set, item: { ...item, store: 'paris' } } as CarouselSlide, KEY) as string;
    const [ids, file] = path.replace('/social/carrusel/', '').split('/');
    // paris es el código 1 (flags 4); samsung, el 2 (flags 8).
    const swapped = file.replace(/-4-(\d+-[0-9a-f]{32}\.jpg)$/, '-8-$1');
    expect(swapped).not.toBe(file);
    expect(checkCarouselPath(ids, swapped, KEY, 0)).toEqual({ ok: false, reason: 'firma' });
  });
});

describe('buildStoresCarouselCaptions', () => {
  it('una sola tienda, sin "y"', () => {
    const c = buildStoresCarouselCaptions([{ name: 'A', price: 1000, storeName: 'Paris', checkedAt: CHECKED }], { siteUrl: 'https://www.comparatech.cl' });
    expect(c.instagram).toContain('precios de Paris.');
    expect(c.facebook).toContain('/hoy?src=facebook-carrusel');
  });
});
