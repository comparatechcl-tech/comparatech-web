import { describe, expect, it } from 'vitest';
import type { FeedProduct } from './awin-feed';
import { feedProducts } from './awin-feed';
import { planAwinStore, type AwinOfferRow } from './awin-sync';
import { getStore, storeOutboundUrl } from './stores';

const now = new Date('2026-12-07T15:00:00Z');
const item = (merchantId: string, name: string, price: number, extra: Partial<FeedProduct> = {}): FeedProduct => ({
  store: 'samsung',
  merchantId,
  name,
  price,
  oldPrice: null,
  inStock: true,
  url: `https://www.samsung.com/cl/smartphones/${merchantId.toLowerCase()}/`,
  sku: null,
  ...extra,
});
const feed = [item('SM-S931B', 'Galaxy S25 256GB - azul', 899990), item('SM-A075M', 'Galaxy A07 128GB - negro', 149990, { inStock: false })];
const offer = (o: Partial<AwinOfferRow>): AwinOfferRow => ({
  id: 1,
  product_id: 'p1',
  url: 'https://www.samsung.com/cl/smartphones/sm-s931b/',
  external_id: 'SM-S931B',
  price: 999990,
  status: 'activo',
  created_by: 'awin',
  ...o,
});
const plan = (products: { id: string; name: string; price: number | null }[], offers: AwinOfferRow[] = [], unlinked: string[] = []) =>
  planAwinStore({ store: 'samsung', feed, products, offers, unlinked: new Set(unlinked), now });

describe('planAwinStore', () => {
  it('links a product that matches, with the feed price and stock', () => {
    const p = plan([
      { id: 'p1', name: 'Samsung Galaxy S25 256gb Azul', price: 625990 },
      { id: 'p2', name: 'Samsung Galaxy A07 Negro 128GB', price: 119990 },
      { id: 'p3', name: 'Samsung Galaxy S24 FE', price: 400000 },
    ]);
    expect(p.creates.map((c) => [c.product_id, c.external_id, c.price, c.status, c.created_by])).toEqual([
      ['p1', 'SM-S931B', 899990, 'activo', 'awin'],
      ['p2', 'SM-A075M', 149990, 'sin_stock', 'awin'],
    ]);
    expect(p.sinCalce).toBe(1);
  });

  it('never re-creates a link a person removed, and never touches a paused one', () => {
    const p = plan(
      [
        { id: 'p1', name: 'Samsung Galaxy S25 256gb Azul', price: 625990 },
        { id: 'p2', name: 'Samsung Galaxy A07 Negro 128GB', price: 119990 },
      ],
      [offer({ id: 9, product_id: 'p2', status: 'pausado', external_id: 'SM-A075M' })],
      ['p1']
    );
    expect(p.creates).toEqual([]);
    expect(p.updates).toEqual([]);
    expect(p.quitadosAMano).toBe(1);
    expect(p.pausados).toBe(1);
  });

  it('updates price and date of a linked offer by its code', () => {
    const p = plan([{ id: 'p1', name: 'lo que sea', price: 625990 }], [offer({})]);
    expect(p.updates).toHaveLength(1);
    expect(p.updates[0].patch).toMatchObject({ price: 899990, status: 'activo', checked_at: now.toISOString() });
    expect(p.updates[0].visible).toBe(true);
    expect(p.updates[0].expected).toEqual({ status: 'activo', url: offer({}).url });
  });

  it('an auto link the feed no longer has is re-matched or goes out of stock; a hand link is left alone', () => {
    const gone = plan([{ id: 'p1', name: 'Samsung Galaxy S99', price: 625990 }], [offer({ external_id: 'VIEJO' })]);
    expect(gone.updates[0].patch).toMatchObject({ status: 'sin_stock' });
    const rematch = plan([{ id: 'p1', name: 'Samsung Galaxy S25 256gb Azul', price: 625990 }], [offer({ external_id: 'VIEJO' })]);
    expect(rematch.updates[0].patch).toMatchObject({ external_id: 'SM-S931B', price: 899990 });
    const hand = plan([{ id: 'p1', name: 'Samsung Galaxy S99', price: 625990 }], [offer({ external_id: 'VIEJO', created_by: 'prueba' })]);
    expect(hand.updates).toEqual([]);
  });
});

describe('feedProducts', () => {
  it('keeps product pages with a sane price; drops $1 rows and home-page links', () => {
    const csv = [
      'merchant_product_id,product_name,merchant_deep_link,search_price,in_stock,is_for_sale,product_price_old',
      'A1,"Galaxy S25 256GB - azul",https://www.samsung.com/cl/smartphones/galaxy-s25/buy/?utm_source=awin,899990.00,1,1,',
      'A2,Galaxy Raro,https://www.samsung.com/cl/smartphones/raro/,1.00,1,1,',
      'A3,Portada,https://shop.samsung.com/cl,99990,1,1,',
    ].join('\n');
    const rows = feedProducts('samsung', csv);
    expect(rows.map((r) => [r.merchantId, r.price, r.inStock])).toEqual([['A1', 899990, true]]);
  });
  it('reads the Xiaomi version (gid) and the old price', () => {
    const csv = [
      'merchant_product_id,product_name,merchant_deep_link,search_price,in_stock,is_for_sale,product_price_old',
      '78524,REDMI A7 Pro Negro 4GB + 128GB,https://www.mi.com/cl/product/redmi-a7-pro/?skupanel=1&gid=4223732848&utm_source=awin,99990,1,1,119990 CLP',
    ].join('\n');
    const [row] = feedProducts('xiaomi', csv);
    expect(row).toMatchObject({ sku: '4223732848', oldPrice: 119990, url: 'https://www.mi.com/cl/product/redmi-a7-pro/' });
  });
});

describe('storeOutboundUrl', () => {
  it('wraps Awin stores in an Awin deep link and leaves the rest alone', () => {
    const samsung = getStore('samsung')!;
    const url = new URL(storeOutboundUrl(samsung, 'https://www.samsung.com/cl/smartphones/galaxy-s25/buy/'));
    expect(url.hostname).toBe('www.awin1.com');
    expect(url.searchParams.get('awinmid')).toBe('112750');
    expect(url.searchParams.get('awinaffid')).toBe('3166723');
    expect(url.searchParams.get('ued')).toBe('https://www.samsung.com/cl/smartphones/galaxy-s25/buy/');
    const mac = getStore('maconline');
    if (mac && !mac.affiliate) expect(storeOutboundUrl(mac, 'https://x.cl/a')).toBe('https://x.cl/a');
  });
});
