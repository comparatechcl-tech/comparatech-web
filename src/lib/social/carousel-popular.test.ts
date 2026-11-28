import { describe, expect, it, vi } from 'vitest';

// lib/settings usa cache() de React, que solo existe dentro de Next.
vi.mock('@/lib/settings', () => ({ readAffiliateSettings: vi.fn() }));

import type { SupabaseClient } from '@supabase/supabase-js';
import { POPULAR_CAROUSEL_RULES, buildPopularCarousel, pickPopularCarousel, readPopularCarouselPage } from '@/lib/social/carousel-popular';
import { CAROUSEL_MARK, POPULAR_CAROUSEL_MARK } from '@/lib/social/carousel-marks';
import { carouselKey, checkCarouselPath } from '@/lib/social/carousel-url';
import { rankMostClicked, type ClickedGroup } from '@/lib/social/most-clicked';
import type { SocialProduct } from '@/lib/social/telegram';

/**
 * El carrusel "Top 5, lo más popular": los cinco más abiertos de la semana
 * (días de Chile, la misma semana que dice la portada), un color por modelo,
 * dos por categoría, con menos de tres no se arma, láminas firmadas sin
 * precio y su propia marca de "ya lo publiqué".
 */

const NOW = new Date('2026-11-28T15:00:00Z'); // sábado 28-11, 12:00 en Chile
const KEY = carouselKey({ CRON_SECRET: 'un-secreto-de-prueba-de-mas-de-32-caracteres' } as unknown as NodeJS.ProcessEnv)!;
const SITE = 'https://www.comparatech.cl';

let seq = 0;
function product(over: Partial<SocialProduct> = {}): SocialProduct {
  seq++;
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    slug: `producto-${seq}`,
    name: `Producto número ${seq}`,
    brand: 'Marca',
    category: 'audio',
    price: 49_990,
    original_price: null,
    image_url: `https://http2.mlstatic.com/D_NQ_NP_${seq}-O.webp`,
    affiliate_url: 'https://meli.la/abc',
    ml_product_id: `MLC${2000 + seq}`,
    ml_family_id: null,
    price_checked_at: '2026-11-23T16:00:00.000Z',
    is_active: true,
    is_hidden: false,
    deleted_at: null,
    offer_info: null,
    ...over,
  };
}

const group = (p: SocialProduct, clicks: number): ClickedGroup => ({ product: p, clicks, members: [p] });

describe('pickPopularCarousel', () => {
  it('los cinco más abiertos, en orden, con dos por categoría como máximo', () => {
    const groups = [
      group(product({ category: 'gaming' }), 90),
      group(product({ category: 'gaming' }), 80),
      group(product({ category: 'gaming' }), 70),
      group(product({ category: 'audio' }), 60),
      group(product({ category: 'belleza' }), 50),
      group(product({ category: 'hogar' }), 40),
      group(product({ category: 'celulares' }), 30),
    ];
    const picks = pickPopularCarousel(groups);
    expect(picks.map((p) => p.clicks)).toEqual([90, 80, 60, 50, 40]);
    expect(POPULAR_CAROUSEL_RULES.size).toBe(5);
  });

  it('es el Top real: no saca lo que tiene precio de hoy ni lo que ya salió', () => {
    const fresh = product({ price_checked_at: new Date(NOW.getTime() - 3_600_000).toISOString() });
    expect(pickPopularCarousel([group(fresh, 9)]).map((p) => p.product.id)).toEqual([fresh.id]);
  });
});

describe('buildPopularCarousel', () => {
  const picks = (n: number) => Array.from({ length: n }, (_, i) => ({ product: product({ name: `Audífonos Sony WH ${i}`, brand: 'Sony' }), clicks: 20 - i }));

  it('con menos de tres no se arma; con tres sale como Top 3, sin rellenar', () => {
    expect(buildPopularCarousel(picks(2), { now: NOW, key: KEY, siteUrl: SITE })).toBeNull();
    const top3 = buildPopularCarousel(picks(3), { now: NOW, key: KEY, siteUrl: SITE })!;
    expect(top3.entries).toHaveLength(3);
    expect(top3.captions.instagram.split('\n')[0]).toBe('Top 3, lo más popular de la semana en ComparaTech (del 22 al 28 de noviembre):');
  });

  it('las láminas van firmadas como "populares" con todo lo del precio en 0, en orden, y las tarjetas no llevan precio', () => {
    const list = picks(5);
    const c = buildPopularCarousel(list, { now: NOW, key: KEY, siteUrl: SITE })!;
    expect(c.kind).toBe('populares');
    expect(c.day).toBe(20261128);
    expect(c.rangeLabel).toBe('del 22 al 28 de noviembre');
    const nowSeconds = Math.floor(NOW.getTime() / 1000);
    const check = (image: string) => {
      const [, , , ids, file] = image.split('/');
      return checkCarouselPath(ids, file, KEY, nowSeconds);
    };
    expect(check(c.cover.image)).toMatchObject({ ok: true, slide: { type: 'portada', set: { kind: 'populares', ids: list.map((p) => p.product.id) } } });
    expect(check(c.closing.image)).toMatchObject({ ok: true, slide: { type: 'cierre' } });
    c.entries.forEach((entry, i) => {
      expect(check(entry.image)).toMatchObject({
        ok: true,
        slide: { type: 'producto', item: { rank: i + 1, price: 0, dropAmount: 0, dropSince: 0, checkedAt: 0, freeShipping: false, full: false } },
      });
      expect(entry).toMatchObject({ rank: i + 1, clicks: 20 - i, mlUrl: `https://www.mercadolibre.cl/p/${list[i].product.ml_product_id}` });
      expect(Object.keys(entry)).not.toContain('price');
    });
    expect([c.cover, ...c.entries, c.closing].map((s) => s.fileName)).toEqual([
      'comparatech-top5-populares-2026-11-28-0-portada.jpg',
      ...list.map((p, i) => `comparatech-top5-populares-2026-11-28-${i + 1}-${p.product.slug}.jpg`),
      'comparatech-top5-populares-2026-11-28-6-cierre.jpg',
    ]);
  });

  it('los textos nombran los productos en orden, con el mismo nombre de las láminas y sin precios', () => {
    const c = buildPopularCarousel(picks(3), { now: NOW, key: KEY, siteUrl: SITE })!;
    expect(c.captions.instagram).toContain(`1️⃣ ${c.entries[0].name}\n2️⃣ ${c.entries[1].name}\n3️⃣ ${c.entries[2].name}`);
    expect(c.captions.instagram).not.toContain('$');
    expect(c.captions.facebook).toContain('/hoy?src=facebook-carrusel');
  });
});

// ---------------------------------------------------------------------------
// La página, contra una base de mentira que filtra y pagina como la de verdad.

type Row = Record<string, unknown>;

function fakeAdmin(tables: Record<string, Row[]>) {
  const pages: [number, number][] = [];
  const admin = {
    from(table: string) {
      const filters: ((row: Row) => boolean)[] = [];
      let range: [number, number] | null = null;
      let max = Infinity;
      let newestFirst = false;
      const builder = {
        select: () => builder,
        eq(column: string, value: unknown) {
          filters.push((row) => row[column] === value);
          return builder;
        },
        neq(column: string, value: unknown) {
          filters.push((row) => row[column] !== value);
          return builder;
        },
        in(column: string, values: unknown[]) {
          filters.push((row) => values.includes(row[column]));
          return builder;
        },
        not(column: string) {
          filters.push((row) => row[column] !== null && row[column] !== undefined);
          return builder;
        },
        gte(column: string, value: unknown) {
          filters.push((row) => String(row[column]) >= String(value));
          return builder;
        },
        order(column: string, opts: { ascending: boolean }) {
          if (column === 'posted_at') newestFirst = !opts.ascending;
          return builder;
        },
        limit(n: number) {
          max = n;
          return builder;
        },
        range(from: number, to: number) {
          range = [from, to];
          if (table === 'outbound_clicks') pages.push(range);
          return builder;
        },
        then<T>(resolve: (value: { data: Row[]; error: null }) => T) {
          let rows = (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
          // Como la consulta: la hora de la más nueva a la más vieja y, a la misma hora, por id.
          if (newestFirst) {
            rows = [...rows].sort(
              (a, b) => String(b.posted_at).localeCompare(String(a.posted_at)) || Number(a.id) - Number(b.id)
            );
          }
          rows = range ? rows.slice(range[0], Math.min(range[1] + 1, range[0] + 1000)) : rows.slice(0, Math.min(max, 1000));
          return Promise.resolve({ data: rows, error: null }).then(resolve);
        },
      };
      return builder;
    },
  } as unknown as SupabaseClient;
  return { admin, pages };
}

const clicks = (p: SocialProduct, n: number, at: string) => Array.from({ length: n }, () => ({ product_id: p.id, created_at: at }));
const mark = (id: number, p: SocialProduct, caption: string, postedAt: string, over: Row = {}): Row => ({
  id,
  product_id: p.id,
  channel: 'instagram',
  caption,
  status: 'publicado',
  posted_price: null,
  posted_at: postedAt,
  ...over,
});

describe('readPopularCarouselPage', () => {
  const a = product({ name: 'Nintendo Switch 2', category: 'gaming', ml_family_id: 'SW2' });
  const aBlue = product({ name: 'Nintendo Switch 2 Azul', category: 'gaming', ml_family_id: 'SW2' });
  const b = product({ category: 'audio' });
  const c = product({ category: 'hogar' });
  const d = product({ category: 'celulares' });
  const old = product({ category: 'computacion' });
  // Domingo 22-11 a las 00:10 de Chile cuenta; el sábado 21-11 a las 23:50, no.
  const inside = '2026-11-22T03:10:00.000Z';
  const before = '2026-11-22T02:50:00.000Z';
  const outbound = [
    ...clicks(a, 700, inside),
    ...clicks(aBlue, 450, inside),
    ...clicks(b, 300, inside),
    ...clicks(c, 20, inside),
    ...clicks(d, 1, inside),
    ...clicks(d, 5, before),
    ...clicks(old, 80, before),
  ];
  const products = [a, aBlue, b, c, d, old] as unknown as Row[];

  it('arma el Top con los clics de la semana de Chile, leídos de a páginas, un color por modelo', async () => {
    const { admin, pages } = fakeAdmin({ outbound_clicks: outbound, products, social_posts: [] });
    const page = await readPopularCarouselPage(admin, NOW, KEY, { siteUrl: SITE });
    // 1.470 clics de la semana: dos páginas.
    expect(pages).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    expect(page.carousel?.entries.map((e) => [e.id, e.clicks])).toEqual([
      [a.id, 1_150],
      [b.id, 300],
      [c.id, 20],
    ]);
    // "d" tuvo un solo clic en la semana (los 5 de antes no cuentan), y "old" ninguno.
    expect(page).toMatchObject({ found: 3, ranked: 3, published: null, nextDay: null });
  });

  it('si ya se publicó el de esta semana, no arma otro (salvo que se pida) y dice desde cuándo', async () => {
    const posted = '2026-11-26T14:00:00.000Z'; // jueves 26-11
    const { admin } = fakeAdmin({
      outbound_clicks: outbound,
      products,
      social_posts: [mark(1, a, POPULAR_CAROUSEL_MARK, posted), mark(2, b, POPULAR_CAROUSEL_MARK, posted), mark(3, c, POPULAR_CAROUSEL_MARK, posted)],
    });
    const page = await readPopularCarouselPage(admin, NOW, KEY, { siteUrl: SITE });
    expect(page.carousel).toBeNull();
    expect(page.nextDay).toBe(20261203);
    expect(page.published?.items.map((item) => [item.productId, item.postedPrice])).toEqual([
      [a.id, null],
      [b.id, null],
      [c.id, null],
    ]);
    const forced = await readPopularCarouselPage(admin, NOW, KEY, { siteUrl: SITE, force: true });
    expect(forced.carousel?.entries).toHaveLength(3);
    expect(forced.nextDay).toBe(20261203);
  });

  it('el carrusel de bajas no cuenta como publicado, ni una marca deshecha', async () => {
    const posted = '2026-11-26T14:00:00.000Z';
    const { admin } = fakeAdmin({
      outbound_clicks: outbound,
      products,
      social_posts: [mark(1, a, CAROUSEL_MARK, posted, { posted_price: 49_990 }), mark(2, b, POPULAR_CAROUSEL_MARK, posted, { status: 'error' })],
    });
    const page = await readPopularCarouselPage(admin, NOW, KEY, { siteUrl: SITE });
    expect(page.published).toBeNull();
    expect(page.carousel?.entries).toHaveLength(3);
  });

  it('con menos de tres no se arma, y dice cuántos encontró', async () => {
    const { admin } = fakeAdmin({ outbound_clicks: clicks(b, 4, inside), products, social_posts: [] });
    expect(await readPopularCarouselPage(admin, NOW, KEY, { siteUrl: SITE })).toEqual({
      carousel: null,
      found: 1,
      ranked: 1,
      published: null,
      nextDay: null,
    });
  });
});

describe('el orden', () => {
  it('es el de rankMostClicked: a igual cantidad de clics, fijo', () => {
    const p = product({ category: 'audio' });
    const q = product({ category: 'gaming' });
    const r = product({ category: 'hogar' });
    const ranked = rankMostClicked([r, q, p], new Map([[p.id, 3], [q.id, 5], [r.id, 3]]));
    expect(pickPopularCarousel(ranked).map((x) => x.product.id)).toEqual([q.id, p.id, r.id]);
  });
});
