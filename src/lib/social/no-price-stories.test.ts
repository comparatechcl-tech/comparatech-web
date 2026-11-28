import { beforeEach, describe, expect, it, vi } from 'vitest';

// lib/settings usa cache() de React, que solo existe dentro de Next.
vi.mock('@/lib/settings', () => ({ readAffiliateSettings: vi.fn() }));

import type { SupabaseClient } from '@supabase/supabase-js';
import { readAffiliateSettings } from '@/lib/settings';
import { checkPiecePath, pieceKey } from '@/lib/social/piece-url';
import {
  MOST_CLICKED_DAYS,
  canShowProduct,
  modelKeysOf,
  mostClickedSince,
  rankMostClicked,
  readClickCounts,
  type ClickedGroup,
} from '@/lib/social/most-clicked';
import {
  NO_PRICE_STORY_RULES,
  pickNoPriceStories,
  readNoPriceStoryPicks,
  readPostedNoPriceStories,
} from '@/lib/social/no-price-stories';
import { NO_PRICE_STORY_MARK, STORY_MARK } from '@/lib/social/networks';
import type { SocialProduct } from '@/lib/social/telegram';

/**
 * Las historias sin precio ("¿A cuánto está hoy?") de /admin/historias/sin-precio:
 * lo más abierto de la semana (días de Chile), un color por modelo, sin lo que
 * ya tiene precio de hoy ni lo ya subido en 14 días, dos por categoría y hasta
 * seis. La lectura de clics va de a páginas: Supabase corta en 1.000 filas.
 */

const NOW = new Date('2026-11-28T15:00:00Z'); // 28-11, 12:00 en Chile (verano, UTC-3)
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const KEY = pieceKey({ CRON_SECRET: 'un-secreto-de-prueba-de-mas-de-32-caracteres' } as unknown as NodeJS.ProcessEnv)!;
const DIRECT = { word: 'comparatech', tool: '12345', directLinks: true };

let seq = 0;
function product(over: Partial<SocialProduct> = {}): SocialProduct {
  seq++;
  const n = String(seq).padStart(12, '0');
  return {
    id: `00000000-0000-4000-8000-${n}`,
    slug: `producto-${seq}`,
    name: `Producto número ${seq}`,
    brand: 'Marca',
    category: 'audio',
    price: 49_990,
    original_price: null,
    image_url: `https://http2.mlstatic.com/D_NQ_NP_${seq}-O.webp`,
    affiliate_url: 'https://meli.la/abc',
    ml_product_id: `MLC${1000 + seq}`,
    ml_family_id: null,
    price_checked_at: '2026-11-23T16:00:00.000Z',
    is_active: true,
    is_hidden: false,
    deleted_at: null,
    offer_info: null,
    ...over,
  };
}

const counts = (entries: [SocialProduct, number][]) => new Map(entries.map(([p, n]) => [p.id, n]));
const ids = (groups: { product: SocialProduct }[]) => groups.map((g) => g.product.id);

describe('la semana de los clics', () => {
  it('va desde la medianoche de Chile de hace seis días hasta ahora: los mismos días que nombra el carrusel', () => {
    expect(MOST_CLICKED_DAYS).toBe(7);
    // 28-11 a mediodía: desde el domingo 22-11 a las 00:00 de Chile (03:00 UTC).
    expect(mostClickedSince(NOW).toISOString()).toBe('2026-11-22T03:00:00.000Z');
    // A las 23:30 del 28 todavía es el 28 en Chile, aunque en UTC ya sea el 29.
    expect(mostClickedSince(new Date('2026-11-29T02:30:00Z')).toISOString()).toBe('2026-11-22T03:00:00.000Z');
    // A las 00:30 del 29 en Chile, la semana corre un día.
    expect(mostClickedSince(new Date('2026-11-29T03:30:00Z')).toISOString()).toBe('2026-11-23T03:00:00.000Z');
    // En invierno (UTC-4) la medianoche cae a las 04:00 UTC.
    expect(mostClickedSince(new Date('2026-07-10T15:00:00Z')).toISOString()).toBe('2026-07-04T04:00:00.000Z');
  });
});

describe('rankMostClicked', () => {
  it('ordena por clics, deja fuera lo que tuvo menos de 2 y, a igual cantidad, el orden es fijo', () => {
    const a = product();
    const b = product();
    const c = product();
    const d = product();
    const ranked = rankMostClicked([d, c, b, a], counts([[a, 3], [b, 9], [c, 3], [d, 1]]));
    expect(ids(ranked)).toEqual([b.id, a.id, c.id]);
    expect(ranked.map((g) => g.clicks)).toEqual([9, 3, 3]);
  });

  it('los colores de un modelo (misma familia o mismo nombre) suman sus clics y salen una vez, con el color más abierto', () => {
    const red = product({ name: 'Nintendo Switch 2', ml_family_id: 'F1' });
    const blue = product({ name: 'Nintendo Switch 2 Edición', ml_family_id: 'F1' });
    // Sin familia, pero con el mismo nombre que el azul: es el mismo modelo.
    const twin = product({ name: 'Nintendo Switch 2 Edición', ml_family_id: null });
    const other = product({ name: 'Parlante JBL Go 4' });
    const ranked = rankMostClicked([red, blue, twin, other], counts([[red, 1], [blue, 4], [twin, 2], [other, 5]]));
    expect(ranked).toHaveLength(2);
    expect(ranked[0]).toMatchObject({ product: { id: blue.id }, clicks: 7 });
    expect(ranked[0].members.map((m) => m.id).sort()).toEqual([red.id, blue.id, twin.id].sort());
    expect(ranked[1]).toMatchObject({ product: { id: other.id }, clicks: 5 });
  });

  it('solo cuentan los clics de lo que sigue a la venta, y se muestra un color que se pueda mostrar', () => {
    const paused = product({ name: 'Audífonos X', ml_family_id: 'F2', is_active: false });
    const noPhoto = product({ name: 'Audífonos X Negro', ml_family_id: 'F2', image_url: '' });
    const ok = product({ name: 'Audífonos X Blanco', ml_family_id: 'F2' });
    const ranked = rankMostClicked([paused, noPhoto, ok], counts([[paused, 10], [noPhoto, 3], [ok, 1]]));
    // Los 10 del que está en pausa no cuentan: 3 + 1. Y sale el blanco, el único con foto.
    expect(ranked).toEqual([expect.objectContaining({ product: expect.objectContaining({ id: ok.id }), clicks: 4 })]);
    // Si ningún color se puede mostrar, el modelo no sale.
    expect(rankMostClicked([paused, noPhoto], counts([[paused, 10], [noPhoto, 3]]))).toEqual([]);
  });

  it('no muestra lo oculto, lo borrado ni lo que no tiene ficha de Mercado Libre', () => {
    for (const over of [{ is_hidden: true }, { deleted_at: '2026-11-20T10:00:00Z' }, { ml_product_id: null }, { ml_product_id: 'no es un id' }]) {
      const p = product(over as Partial<SocialProduct>);
      expect(canShowProduct(p), JSON.stringify(over)).toBe(false);
      expect(rankMostClicked([p], counts([[p, 20]])), JSON.stringify(over)).toEqual([]);
    }
  });
});

function group(p: SocialProduct, clicks: number, members: SocialProduct[] = [p]): ClickedGroup {
  return { product: p, clicks, members };
}

describe('pickNoPriceStories', () => {
  it('saca lo que tiene un precio revisado hace 6 horas o menos (ya sale en Historias, con su precio), también si es otro color', () => {
    const fresh = product({ price_checked_at: new Date(NOW.getTime() - 2 * HOUR).toISOString() });
    const old = product({ price_checked_at: new Date(NOW.getTime() - 7 * HOUR).toISOString() });
    const sibling = product({ price_checked_at: new Date(NOW.getTime() - HOUR).toISOString() });
    const withFreshSibling = product();
    const picks = pickNoPriceStories([group(fresh, 9), group(withFreshSibling, 8, [withFreshSibling, sibling]), group(old, 3)], { now: NOW, posted: new Set() });
    expect(picks.map((p) => p.product.id)).toEqual([old.id]);
    expect(NO_PRICE_STORY_RULES.freshPriceMs).toBe(6 * HOUR);
  });

  it('saca lo que ya salió como historia sin precio (cualquier color del modelo)', () => {
    const a = product();
    const b = product();
    const bSibling = product();
    const c = product();
    const picks = pickNoPriceStories([group(a, 9), group(b, 8, [b, bSibling]), group(c, 3)], { now: NOW, posted: new Set([a.id, bSibling.id]) });
    expect(picks.map((p) => p.product.id)).toEqual([c.id]);
  });

  it('también si salió otro color del modelo que esta semana no tuvo clics (por familia o por nombre)', () => {
    const d = product({ ml_family_id: 'FAM-D' });
    const e = product({ name: 'Audífonos Sony WH-CH520 Azul' });
    const f = product();
    const postedModels = new Set([...modelKeysOf({ id: 'otro-color', name: 'Otro nombre', ml_family_id: 'FAM-D' }), 'nombre:audifonos sony wh ch520 azul']);
    const picks = pickNoPriceStories([group(d, 9), group(e, 8), group(f, 3)], { now: NOW, posted: new Set(), postedModels });
    expect(picks.map((p) => p.product.id)).toEqual([f.id]);
  });

  it('dos por categoría como máximo y hasta seis, en el orden de los clics', () => {
    const audio = [product({ category: 'audio' }), product({ category: 'audio' }), product({ category: 'audio' })];
    const others = ['gaming', 'celulares', 'hogar', 'computacion', 'belleza'].map((category) => product({ category }));
    const groups = [...audio, ...others].map((p, i) => group(p, 50 - i));
    const picks = pickNoPriceStories(groups, { now: NOW, posted: new Set() });
    expect(picks).toHaveLength(6);
    expect(picks.map((p) => p.product.category)).toEqual(['audio', 'audio', 'gaming', 'celulares', 'hogar', 'computacion']);
    expect(picks.map((p) => p.clicks)).toEqual([50, 49, 47, 46, 45, 44]);
  });
});

// ---------------------------------------------------------------------------
// Lectura, contra una base de mentira que filtra y pagina como la de verdad.

type Row = Record<string, unknown>;

function fakeAdmin(tables: Record<string, Row[]>) {
  const log: { table: string; range: [number, number] | null }[] = [];
  const admin = {
    from(table: string) {
      const filters: ((row: Row) => boolean)[] = [];
      let range: [number, number] | null = null;
      let max = Infinity;
      let newestFirst = false;
      const entry = { table, range: null as [number, number] | null };
      log.push(entry);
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
        not(column: string, op: string, value: unknown) {
          if (op === 'is' && value === null) filters.push((row) => row[column] !== null && row[column] !== undefined);
          return builder;
        },
        is(column: string, value: unknown) {
          filters.push((row) => (row[column] ?? null) === value);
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
          entry.range = range;
          return builder;
        },
        then<T>(resolve: (value: { data: Row[]; error: null }) => T) {
          let rows = (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
          if (newestFirst) rows = [...rows].sort((a, b) => (String(a.posted_at) < String(b.posted_at) ? 1 : -1));
          // Como PostgREST: nunca más de 1.000 filas por respuesta.
          rows = range ? rows.slice(range[0], Math.min(range[1] + 1, range[0] + 1000)) : rows.slice(0, Math.min(max, 1000));
          return Promise.resolve({ data: rows, error: null }).then(resolve);
        },
      };
      return builder;
    },
  } as unknown as SupabaseClient;
  return { admin, log };
}

function clicks(p: SocialProduct, n: number, at: string = new Date(NOW.getTime() - DAY).toISOString()): Row[] {
  return Array.from({ length: n }, () => ({ product_id: p.id, created_at: at }));
}

function noPriceMark(id: number, p: SocialProduct, channel: string, hoursAgo: number, over: Row = {}): Row {
  return {
    id,
    product_id: p.id,
    channel,
    caption: NO_PRICE_STORY_MARK,
    status: 'publicado',
    posted_price: null,
    posted_at: new Date(NOW.getTime() - hoursAgo * HOUR).toISOString(),
    ...over,
  };
}

beforeEach(() => {
  vi.mocked(readAffiliateSettings).mockReset();
  vi.mocked(readAffiliateSettings).mockResolvedValue(DIRECT);
});

describe('readClickCounts', () => {
  it('lee de a páginas: con más de 1.000 clics no se pierde ninguno', async () => {
    const a = product();
    const b = product();
    const rows = [...clicks(a, 1_700), ...clicks(b, 650), { product_id: null, created_at: NOW.toISOString() }];
    // Lo de antes de la semana no cuenta.
    rows.push(...clicks(b, 40, '2026-11-21T23:00:00.000Z'));
    const { admin, log } = fakeAdmin({ outbound_clicks: rows });
    const counted = await readClickCounts(admin, mostClickedSince(NOW));
    expect(counted.get(a.id)).toBe(1_700);
    expect(counted.get(b.id)).toBe(650);
    expect(counted.size).toBe(2);
    expect(log.filter((l) => l.table === 'outbound_clicks').map((l) => l.range)).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });
});

describe('readNoPriceStoryPicks', () => {
  it('propone lo más abierto de la semana con la imagen sin precio firmada, el link de compra y la ficha limpia', async () => {
    const top = product({ name: 'Consola Nintendo Switch 2', brand: 'Nintendo', category: 'gaming', slug: 'nintendo-switch-2' });
    const second = product({ category: 'audio' });
    const posted = product({ category: 'hogar' });
    const fresh = product({ category: 'celulares', price_checked_at: new Date(NOW.getTime() - HOUR).toISOString() });
    const { admin } = fakeAdmin({
      // Más de 1.000 filas: la lista sale de todas.
      outbound_clicks: [...clicks(second, 400), ...clicks(top, 900), ...clicks(posted, 50), ...clicks(fresh, 30)],
      products: [top, second, posted, fresh] as unknown as Row[],
      social_posts: [
        noPriceMark(1, posted, 'instagram', 5 * 24),
        // Una historia con precio no saca a nadie de esta lista, ni una marca deshecha.
        noPriceMark(2, second, 'instagram', 24, { caption: STORY_MARK, posted_price: 49_990 }),
        noPriceMark(3, top, 'tiktok', 48, { status: 'error' }),
      ],
    });

    const page = await readNoPriceStoryPicks(admin, NOW, KEY);
    expect(page.rangeLabel).toBe('del 22 al 28 de noviembre');
    expect(page.ranked).toBe(4);
    expect(page.items.map((item) => item.id)).toEqual([top.id, second.id]);

    const item = page.items[0];
    expect(item).toEqual({
      id: top.id,
      slug: 'nintendo-switch-2',
      name: expect.stringContaining('Switch 2'),
      brand: 'Nintendo',
      clicks: 900,
      image: expect.stringMatching(/^\/social\/pieza\/[0-9a-f-]{36}\/sinprecio-0-0-0-0-\d+-[0-9a-f]{32}\.jpg$/),
      link: `https://www.mercadolibre.cl/p/${top.ml_product_id}?matt_word=comparatech&matt_tool=12345`,
      fileName: 'comparatech-nintendo-switch-2-historia-sin-precio.jpg',
      mlUrl: `https://www.mercadolibre.cl/p/${top.ml_product_id}`,
    });
    // La imagen es la pieza sin precio de ese producto, con una firma que el sitio acepta.
    const [, , , id, file] = item.image.split('/');
    expect(checkPiecePath(id, file, KEY, Math.floor(NOW.getTime() / 1000))).toMatchObject({ ok: true, snapshot: { format: 'sinprecio', price: 0 } });
    // Nada del precio viaja a la tarjeta.
    expect(Object.keys(item)).not.toContain('price');
  });

  it('pasados los 14 días, lo ya subido vuelve a proponerse', async () => {
    const a = product();
    const { admin } = fakeAdmin({
      outbound_clicks: clicks(a, 5),
      products: [a] as unknown as Row[],
      social_posts: [noPriceMark(1, a, 'instagram', 15 * 24)],
    });
    expect((await readNoPriceStoryPicks(admin, NOW, KEY)).items.map((item) => item.id)).toEqual([a.id]);
  });

  it('sin clics esta semana, no hay nada que proponer', async () => {
    const { admin } = fakeAdmin({ outbound_clicks: [], products: [product()] as unknown as Row[], social_posts: [] });
    expect(await readNoPriceStoryPicks(admin, NOW, KEY)).toEqual({ items: [], rangeLabel: 'del 22 al 28 de noviembre', ranked: 0 });
  });
});

describe('readPostedNoPriceStories', () => {
  it('trae las de las últimas 24 horas, una por producto con sus marcas por red, y avisa lo que ya no está a la venta', async () => {
    const a = product();
    const gone = product({ is_active: false });
    const { admin } = fakeAdmin({
      products: [a, gone] as unknown as Row[],
      social_posts: [
        noPriceMark(10, a, 'instagram', 3),
        noPriceMark(11, a, 'tiktok', 2),
        noPriceMark(12, gone, 'instagram', 5),
        // Más de un día: ya no está en Instagram.
        noPriceMark(13, product(), 'instagram', 30),
        // Una historia con precio no es de esta lista.
        noPriceMark(14, a, 'instagram', 1, { caption: STORY_MARK, posted_price: 49_990 }),
        // Deshecha: tampoco.
        noPriceMark(15, gone, 'tiktok', 1, { status: 'error' }),
      ],
    });
    const posted = await readPostedNoPriceStories(admin, NOW, KEY);
    expect(posted.map((p) => [p.id, p.postId, p.marks, p.onSale, p.clicks])).toEqual([
      [a.id, 11, { tiktok: 11, instagram: 10 }, true, null],
      [gone.id, 12, { instagram: 12 }, false, null],
    ]);
  });
});
