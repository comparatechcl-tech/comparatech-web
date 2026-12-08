import { describe, expect, it } from 'vitest';
import { acceptParisRead, parisCandidates, parisSlugName, sitemapLocs } from './paris-sitemap';
import { getStore } from './stores';
import type { StoreRead } from './store-reader';

const P = 'https://www.paris.cl/';
const product = (id: string, name: string, brand: string, price: number) => ({ id, name, brand, price });

describe('parisSlugName / sitemapLocs', () => {
  it('drops the page code (Paris or other seller) and keeps the words', () => {
    expect(parisSlugName(`${P}samsung-galaxy-s26-ultra-256-gb-12-gb-ram-black-MK99M0BADN.html`)).toBe('samsung galaxy s26 ultra 256 gb 12 gb ram black');
    expect(parisSlugName(`${P}consola-nintendo-switch-2-142747999.html`)).toBe('consola nintendo switch 2');
    expect(parisSlugName('https://otra.cl/x.html')).toBeNull();
  });
  it('reads the <loc> entries', () => {
    expect(sitemapLocs('<urlset><url><loc>https://www.paris.cl/a-123456789.html</loc></url><url><loc> https://www.paris.cl/b-MKABCDEFGH.html </loc></url></urlset>')).toEqual([
      `${P}a-123456789.html`,
      `${P}b-MKABCDEFGH.html`,
    ]);
  });
});

describe('parisCandidates', () => {
  const urls = [
    `${P}samsung-galaxy-s25-256gb-azul-reacondicionado-MKM3EAIJ4N.html`,
    `${P}samsung-galaxy-s25-256gb-negro-MKAAAAAAAA.html`,
    `${P}samsung-galaxy-s25-256gb-azul-MKBBBBBBBB.html`,
    `${P}juego-nintendo-switch-mario-kart-8-deluxe-175867999.html`,
    `${P}consola-nintendo-switch-oled-white-mario-kart-8-940684999.html`,
    `${P}xiaomi-galaxy-s25-256gb-azul-MKCCCCCCCC.html`,
  ];
  it('picks the same model, new, same color; the brand must be in the address', () => {
    const c = parisCandidates([product('p1', 'Galaxy S25 256GB Azul', 'Samsung', 600000)], urls, new Set());
    expect(c.map((x) => x.url)).toEqual([`${P}samsung-galaxy-s25-256gb-azul-MKBBBBBBBB.html`]);
  });
  it('a game without its own model code is not linked (never to the console either)', () => {
    const c = parisCandidates([product('p2', 'VideoJuego Switch Mario Kart 8 Deluxe', 'Nintendo', 49990)], urls, new Set());
    expect(c).toEqual([]);
  });
  it('skips pages already tried and products without price', () => {
    const skip = new Set([`${P}samsung-galaxy-s25-256gb-azul-MKBBBBBBBB.html`, `${P}samsung-galaxy-s25-256gb-negro-MKAAAAAAAA.html`]);
    expect(parisCandidates([product('p1', 'Galaxy S25 256GB Azul', 'Samsung', 600000)], urls, skip)).toEqual([]);
    expect(parisCandidates([product('p1', 'Galaxy S25 256GB Azul', 'Samsung', 0)], urls, new Set())).toEqual([]);
  });
});

describe('acceptParisRead', () => {
  const paris = getStore('paris')!;
  const read = (title: string, price: number, available = true): StoreRead => ({
    ok: true,
    store: paris,
    url: `${P}x-MKBBBBBBBB.html`,
    value: { title, price, sku: 'MKBBBBBBBB', seller: 'Paris', available },
  });
  const p = product('p1', 'Galaxy S25 256GB Azul', 'Samsung', 600000);
  it('links when the page title matches and the price is sane', () => {
    expect(acceptParisRead(p, read('Samsung Galaxy S25 256GB Azul', 799990))).toMatchObject({ ok: true, price: 799990 });
  });
  it('rejects out of stock, another model by title, or a price far away', () => {
    expect(acceptParisRead(p, read('Samsung Galaxy S25 256GB Azul', 799990, false))).toEqual({ ok: false, reason: 'sin_stock' });
    expect(acceptParisRead(p, read('Samsung Galaxy S25 FE 256GB Azul', 799990))).toEqual({ ok: false, reason: 'no_calza' });
    expect(acceptParisRead(p, read('Samsung Galaxy S25 256GB Azul', 1990000))).toEqual({ ok: false, reason: 'no_calza' });
    expect(acceptParisRead(p, { ok: false, reason: 'bloqueada', detail: '403' })).toEqual({ ok: false, reason: 'bloqueada' });
  });
});
