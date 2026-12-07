import { describe, expect, it } from 'vitest';
import type { FeedProduct } from './awin-feed';
import { matchFeedProduct, nameFeatures, sameModel } from './store-match';

const feed = (name: string, price: number, extra: Partial<FeedProduct> = {}): FeedProduct => ({
  store: 'samsung',
  merchantId: name,
  name,
  price,
  oldPrice: null,
  inStock: true,
  url: 'https://www.samsung.com/cl/x/',
  sku: null,
  ...extra,
});
const same = (a: string, b: string) => sameModel(nameFeatures(a), nameFeatures(b));

describe('sameModel (casos reales del 07-12-2026)', () => {
  it('same phone and capacity', () => {
    expect(same('Galaxy S26 Ultra 256GB Sky Blue', 'Samsung Galaxy S26 Ultra 256GB in Azul Cielo (Unlocked)(SM-S948B)')).toBe(true);
    expect(same('Samsung Galaxy S25 256G Azul Marino', 'Galaxy S25 256GB - azul')).toBe(true);
    expect(same('Xiaomi Poco C85 Negro 128 GB ROM 6 GB RAM', 'POCO C85 Negro 6GB + 128GB')).toBe(true);
  });
  it('S26 is not S26 FE; S25 Ultra is not S25', () => {
    expect(same('Samsung Galaxy S26 256gb Black', 'Galaxy S26 FE - pistachio')).toBe(false);
    expect(same('Samsung Galaxy S25 Ultra 256g Negro', 'Galaxy S25 256GB - azul')).toBe(false);
  });
  it('different capacity, or capacity unknown in the feed, is not the same', () => {
    expect(same('Galaxy S26 Ultra 512 GB Black', 'Samsung Galaxy S26 Ultra 256GB in Azul Cielo')).toBe(false);
    expect(same('Samsung Galaxy A07 Dual SIM Negro 64GB', 'Galaxy A07 - violeta claro')).toBe(false);
  });
  it('Redmi is not Xiaomi; Watch 5 Active is not Watch 5', () => {
    expect(same('Redmi Watch 5 Active Negro', 'Xiaomi Watch 5 Negro')).toBe(false);
    expect(same('Xiaomi Redmi Watch 5 Active', 'REDMI Watch 5 Lite')).toBe(false);
    expect(same('SmartWatch Xiaomi Redmi Watch 6 Lite Amoled Negro', 'REDMI Watch 6 Lite Negro')).toBe(true);
  });
  it('no packs and no accessories for a device', () => {
    expect(same('Galaxy Tab S10 Lite 128gb Gris + Bookcover', 'Galaxy Tab S10 Lite 128GB - gris')).toBe(false);
    expect(same('Samsung Galaxy S26 256gb Black', 'Carcasa Clear Magnet para Galaxy S26 - transparent')).toBe(false);
    expect(same('Samsung Galaxy A36 128GB Negro', 'Galaxy A36 5G Silicone Case - verde claro')).toBe(false);
  });
  it('Tab A11+ keeps the plus', () => {
    expect(same('Galaxy Tab A11+ 128GB Gris', 'Galaxy Tab A11 128GB - gris')).toBe(false);
    expect(same('Galaxy Tab A11+ 128GB Gris', 'Galaxy Tab A11+ 128GB - gris')).toBe(true);
  });
  it('a name with no model number never matches', () => {
    expect(same('Samsung SmartTag', 'Galaxy SmartTag - black')).toBe(false);
    expect(same('Samsung Cocina a Gas 4 Quemadores Negra', 'Encimera a Gas 4 quemadores Negra - black')).toBe(false);
    expect(same('Samsung Lavadora Secadora 11kg / 7kg Con Eco Bubble Blanca', 'Lavadora Secadora 11Kg / 7Kg con Eco Bubble - gris')).toBe(false);
    expect(same('22 Essential Monitor S30gd 100hz Plano Fhd Negro 22', '22" Essential Monitor S30GD 100Hz Plano FHD - negro')).toBe(true);
  });
});

describe('matchFeedProduct', () => {
  it('prefers the same color, then stock, then the lowest price', () => {
    const rows = [feed('Galaxy S25 256GB - negro', 1069990, { inStock: false }), feed('Galaxy S25 256GB - azul', 1069990), feed('Galaxy S25 256GB - verde', 999990)];
    expect(matchFeedProduct({ name: 'Samsung Galaxy S25 256gb Azul', price: 625990 }, rows)?.name).toBe('Galaxy S25 256GB - azul');
    expect(matchFeedProduct({ name: 'Samsung Galaxy S25 256gb Plata', price: 625990 }, rows)?.name).toBe('Galaxy S25 256GB - verde');
  });
  it('rejects prices too far from the stored one', () => {
    expect(matchFeedProduct({ name: 'Galaxy S25 256GB', price: 300000 }, [feed('Galaxy S25 256GB - azul', 1069990)])).toBeNull();
    expect(matchFeedProduct({ name: 'Galaxy S25 256GB', price: 2500000 }, [feed('Galaxy S25 256GB - azul', 1069990)])).toBeNull();
  });
  it('without capacity on the site, several capacities in the feed is ambiguous', () => {
    const rows = [feed('Galaxy A17 128GB - negro', 259990), feed('Galaxy A17 256GB - negro', 299990)];
    expect(matchFeedProduct({ name: 'Samsung Galaxy A17 Negro', price: 179990 }, rows)).toBeNull();
    expect(matchFeedProduct({ name: 'Samsung Galaxy A17 Negro', price: 179990 }, rows.slice(0, 1))?.name).toBe('Galaxy A17 128GB - negro');
  });
});
