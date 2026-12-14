import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ getSupabaseAdmin: () => null }));
// lib/settings usa cache() de React, que solo existe dentro de Next.
vi.mock('@/lib/settings', () => ({ readAffiliateSettings: vi.fn() }));
vi.mock('@/lib/queries/price-history', () => ({ getPriceStatsMany: vi.fn(), getPriceStatsManyChecked: vi.fn() }));
import { priceOnlyKnown, priceSourceOf, priceStoreOf } from '@/lib/price-freshness';
import { cheapestStorePrices, socialCommission, storeLinkOf, storeNameOf, withStorePrice, type StorePriceRow } from '@/lib/social/store-prices';
import { buildReelCaption } from '@/lib/content/captions';
import { videoClaims, videoFingerprint } from '@/lib/social/videos';

const NOW = Date.parse('2026-12-14T15:00:00Z');
const HOUR = 3_600_000;
const MAX_AGE = 6 * HOUR;
const ago = (h: number) => new Date(NOW - h * HOUR).toISOString();

function offer(over: Partial<StorePriceRow>): StorePriceRow {
  return {
    product_id: 'p1',
    store: 'paris',
    url: 'https://www.paris.cl/televisor-tcl-55-123.html',
    external_id: null,
    seller: null,
    price: 300_000,
    checked_at: ago(1),
    status: 'activo',
    ...over,
  };
}

const manual = (price: number, checkedHoursAgo: number) => ({
  id: 'p1',
  slug: 'smart-tv-tcl-55',
  category: 'televisores',
  name: 'Smart TV TCL 55" QD-Mini LED UHD 4K P8L',
  brand: 'TCL',
  price,
  original_price: price + 100_000,
  price_checked_at: ago(checkedHoursAgo),
  offer_info: { source: 'manual', free_shipping: true },
  ml_domain_id: null,
  specs: null,
});

describe('cheapestStorePrices', () => {
  it('de cada producto, la ficha más barata de una tienda con comisión, leída dentro del plazo', () => {
    const map = cheapestStorePrices(
      [
        offer({ store: 'paris', price: 320_000 }),
        offer({ store: 'samsung', url: 'https://www.samsung.com/cl/tvs/qled-55/', price: 310_000 }),
        // MacOnline no paga comisión: no cuenta aunque sea la más barata.
        offer({ store: 'maconline', url: 'https://www.maconline.com/products/tv', price: 200_000 }),
        // Leída hace 8 horas: fuera del plazo de 6.
        offer({ product_id: 'p2', price: 100_000, checked_at: ago(8) }),
        // Sin stock o con un precio raro no cuenta.
        offer({ product_id: 'p3', status: 'sin_stock' }),
        offer({ product_id: 'p4', price: 0 }),
      ],
      NOW,
      MAX_AGE
    );
    expect([...map.keys()]).toEqual(['p1']);
    expect(map.get('p1')).toMatchObject({ store: 'samsung', storeName: 'Samsung', price: 310_000 });
  });
});

describe('withStorePrice', () => {
  const paris = cheapestStorePrices([offer({ price: 280_000 })], NOW, MAX_AGE).get('p1');

  it('si la tienda lo tiene más barato, sale con ese precio, sin cifra tachada ni envío, y dice de qué tienda es', () => {
    const p = withStorePrice(manual(300_000, 2), paris, NOW, MAX_AGE);
    expect(p.price).toBe(280_000);
    expect(p.original_price).toBeNull();
    expect(p.price_checked_at).toBe(ago(1));
    expect(priceSourceOf(p)).toBe('tienda');
    expect(priceStoreOf(p)).toBe('paris');
    expect(priceOnlyKnown(p)).toBe(true);
    expect(storeNameOf(p)).toBe('Paris');
    // Con la tasa de Paris (2,2%), no la de Mercado Libre.
    expect(socialCommission(p)).toBe(6160);
    expect(storeLinkOf(p)).toBe(
      'https://www.awin1.com/cread.php?awinmid=124148&awinaffid=3166723&ued=https%3A%2F%2Fwww.paris.cl%2Ftelevisor-tcl-55-123.html'
    );
  });

  it('con el precio de Mercado Libre de hoy más barato o igual, queda el de Mercado Libre', () => {
    const own = manual(280_000, 2);
    expect(withStorePrice(own, paris, NOW, MAX_AGE)).toBe(own);
    expect(storeLinkOf(own)).toBeNull();
    expect(storeNameOf(own)).toBeNull();
  });

  it('si el precio de Mercado Libre ya no sirve (fuera de plazo), manda el de la tienda si no es más caro', () => {
    const p = withStorePrice(manual(290_000, 30), paris, NOW, MAX_AGE);
    expect(p.price).toBe(280_000);
    expect(priceStoreOf(p)).toBe('paris');
  });

  it('más caro que lo último visto en Mercado Libre no se ofrece, aunque ese precio sea viejo (Galaxy S26, 13-12-2026)', () => {
    const own = manual(250_000, 30);
    expect(withStorePrice(own, paris, NOW, MAX_AGE)).toBe(own);
  });

  it('sin ficha de otra tienda, el producto no cambia', () => {
    const own = manual(300_000, 2);
    expect(withStorePrice(own, undefined, NOW, MAX_AGE)).toBe(own);
  });
});

describe('lo que dicen el texto y el video', () => {
  const paris = cheapestStorePrices([offer({ price: 280_000 })], NOW, MAX_AGE).get('p1');
  const store = withStorePrice(manual(300_000, 2), paris, NOW, MAX_AGE);

  it('el texto del reel dice en qué tienda está ese precio', () => {
    const text = buildReelCaption(store, 'instagram', { siteUrl: 'https://www.comparatech.cl', now: new Date(NOW) });
    expect(text.split('\n')[0]).toContain('a $280.000 en Paris');
    expect(text).not.toContain('Envío gratis');
  });

  it('el video lleva la tienda, y la huella de los videos de Mercado Libre no cambia', () => {
    const own = manual(300_000, 2);
    expect(videoClaims(store, null).tienda).toBe('Paris');
    expect('tienda' in videoClaims(own, null)).toBe(false);
    expect(videoFingerprint(videoClaims(store, null))).not.toBe(
      videoFingerprint({ ...videoClaims(store, null), tienda: undefined })
    );
  });
});
