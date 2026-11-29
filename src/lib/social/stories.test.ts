import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
// La lectura del historial va a Supabase: acá solo se prueba lo puro.
vi.mock('@/lib/queries/price-history', () => {
  const getPriceStatsMany = vi.fn(async (_ids: string[]) => new Map());
  // La lectura que avisa lo que no pudo leer se arma sobre la misma de mentira: acá se lee todo.
  const getPriceStatsManyChecked = async (ids: string[]) => ({ stats: await getPriceStatsMany(ids), unread: new Set<string>() });
  return { getPriceStatsMany, getPriceStatsManyChecked };
});
// lib/settings usa cache() de React, que solo existe dentro de Next.
vi.mock('@/lib/settings', () => ({ readAffiliateSettings: vi.fn() }));
// Los clics de 30 días que ordenan lo revisado a mano se leen de Supabase: acá no hay ninguno.
vi.mock('@/lib/click-counts', () => ({ readClickCounts: vi.fn(async () => ({ counts: new Map(), error: null })) }));
// El catálogo se entrega ya leído; la selección es la de verdad.
vi.mock('@/lib/social/telegram', async (original) => ({
  ...(await original<typeof import('@/lib/social/telegram')>()),
  readFreshSocialProducts: vi.fn(),
}));

import type { SupabaseClient } from '@supabase/supabase-js';
import type { PriceStats } from '@/lib/deals';
import { getPriceStatsMany } from '@/lib/queries/price-history';
import { readAffiliateSettings } from '@/lib/settings';
import { MIN_INTEREST_POINTS, floorPoints, interestScore, type InterestEvidence, type InterestScore } from '@/lib/social/interest';
import { checkPiecePath, pieceKey } from '@/lib/social/piece-url';
import { NETWORK_RULES, NO_PRICE_STORY_MARK, STORY_MARK, VIDEO_MARK, postedOnNetworks } from '@/lib/social/networks';
import { NO_PRICE_STORY_RULES } from '@/lib/social/no-price-stories';
import {
  STORY_REPOST_DROP,
  STORY_RULES,
  buildStoryItem,
  droppedSinceStory,
  readPostedStories,
  readStoryHistory,
  readStoryPicks,
} from '@/lib/social/stories';
import { pickByRules, readFreshSocialProducts, type SocialProduct } from '@/lib/social/telegram';

const NOW = new Date('2026-10-12T15:00:00Z');
const KEY = pieceKey({ CRON_SECRET: 'un-secreto-de-prueba-de-mas-de-32-caracteres' } as unknown as NodeJS.ProcessEnv)!;
const DIRECT = { word: 'comparatech', tool: '12345', directLinks: true };
const MELI_LA = { word: null, tool: null, directLinks: false };

let seq = 0;
function product(over: Partial<SocialProduct> = {}): SocialProduct {
  seq++;
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    slug: `producto-${seq}`,
    name: `Audífonos Marca Modelo ${seq}`,
    brand: 'Marca',
    category: 'audio',
    price: 80_000,
    original_price: 100_000,
    image_url: 'https://http2.mlstatic.com/D_NQ_NP_123-O.webp',
    affiliate_url: 'https://meli.la/abc',
    ml_product_id: 'MLC123',
    ml_family_id: null,
    price_checked_at: new Date(NOW.getTime() - 20 * 60_000).toISOString(),
    seller_reputation: 'verde',
    seller_sales_count: 10_000,
    is_active: true,
    is_hidden: false,
    offer_info: { free_shipping: true, is_full: false },
    ml_root_category: null,
    deleted_at: null,
    ...over,
  };
}

/**
 * Una oferta que cualquier canal publicaría: audífonos de marca conocida, de
 * tienda oficial y con 40% de lista. Queda muy por encima del piso de interés.
 */
function strong(over: Partial<SocialProduct> = {}): SocialProduct {
  return product({
    name: 'Audífonos Bluetooth JBL Tune 520BT Negro',
    brand: 'JBL',
    price: 60_000,
    original_price: 100_000,
    seller_sales_count: 50_000,
    ml_root_category: 'MLC1000',
    offer_info: { free_shipping: true, is_full: false, official_store: true, sold_by_ml: false, is_lowest: true } as SocialProduct['offer_info'],
    ...over,
  });
}

/** La selección de un producto solo, sin piso de interés ni avisos: para probar cómo se arma la historia. */
function pickOne(p: SocialProduct, evidence?: Map<string, InterestEvidence>) {
  const [pick] = pickByRules([p], { now: NOW, recentlyPosted: new Set(), evidence }, { ...STORY_RULES, anyScore: true });
  return pick;
}

/** Lo que el historial dice de un producto cuyo precio de hoy rige desde hace dos días. */
function stats(price: number, over: Partial<PriceStats> = {}): PriceStats {
  return {
    min30: price,
    median30: price,
    max30: price,
    minTracked: price,
    maxTracked: price,
    daysTracked: 20,
    lastPrice: price,
    previousPrice: null,
    lastChangeAt: null,
    lastPriceSeenRecently: false,
    changesLast48h: 0,
    previousIsFirstRecord: false,
    lastPriceNearRecent: false,
    ...over,
    // Salvo que el test diga otra cosa: el mínimo se sostuvo y el precio anterior era el habitual.
    min30Held: over.min30Held ?? over.min30 ?? price,
    usualPriceBefore: 'usualPriceBefore' in over ? over.usualPriceBefore ?? null : over.previousPrice ?? null,
    firstSeenAt: over.firstSeenAt ?? new Date(NOW.getTime() - 20 * 86_400_000).toISOString(),
    trackedBeforeChangeMs:
      'trackedBeforeChangeMs' in over ? over.trackedBeforeChangeMs ?? null : (over.previousPrice ?? null) === null ? null : 18 * 86_400_000,
  };
}

/** El mismo historial, con una baja desde `previous` hace dos días. */
function droppedFrom(price: number, previous: number): PriceStats {
  return stats(price, {
    max30: previous,
    maxTracked: previous,
    previousPrice: previous,
    lastChangeAt: new Date(NOW.getTime() - 2 * 86_400_000).toISOString(),
  });
}

/** Una base de mentira: anota lo que se le pide y devuelve las filas dadas, sin filtrar. */
function fakeAdmin(rows: unknown[], error: { code?: string; message: string } | null = null) {
  const calls: unknown[][] = [];
  const builder: Record<string, (...args: unknown[]) => unknown> = {};
  for (const method of ['select', 'eq', 'neq', 'in', 'gte', 'order']) {
    builder[method] = (...args) => {
      calls.push([method, ...args]);
      return builder;
    };
  }
  builder.limit = (...args) => {
    calls.push(['limit', ...args]);
    return Promise.resolve({ data: error ? null : rows, error });
  };
  // Donde terminan las lecturas de señales (clics del sitio y más vendidos): acá no hay ninguna.
  builder.range = builder.not = () => Promise.resolve({ data: [], error: null });
  const admin = {
    from: (table: string) => {
      calls.push(['from', table]);
      return builder;
    },
  } as unknown as SupabaseClient;
  return { admin, calls };
}

const story = (productId: string, price: number | null, daysAgo: number) => ({
  product_id: productId,
  posted_price: price,
  posted_at: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(),
});

beforeEach(() => {
  vi.mocked(readAffiliateSettings).mockResolvedValue(DIRECT);
  vi.mocked(readFreshSocialProducts).mockReset();
  vi.mocked(getPriceStatsMany).mockReset();
  vi.mocked(getPriceStatsMany).mockResolvedValue(new Map());
});

describe('STORY_RULES', () => {
  it('usa las reglas del plan de publicaciones, con más productos', () => {
    expect(STORY_RULES.minDiscount).toBe(NETWORK_RULES.minDiscount);
    expect(STORY_RULES.maxPriceAgeMs).toBe(NETWORK_RULES.maxPriceAgeMs);
    expect(STORY_RULES.repeatAfterDays).toBe(NETWORK_RULES.repeatAfterDays);
    expect(STORY_RULES.maxPosts).toBeGreaterThan(NETWORK_RULES.maxPosts);
  });

  it('no esconde lo que trae un aviso: el dueño lo ve en la tarjeta y decide', () => {
    expect(NETWORK_RULES.cleanOnly).toBe(true);
    expect(STORY_RULES.cleanOnly).toBe(false);
  });

  it('las historias sin precio dejan fuera justo lo que esta lista muestra con precio: lo revisado en el mismo plazo', () => {
    expect(NO_PRICE_STORY_RULES.freshPriceMs).toBe(STORY_RULES.maxPriceAgeMs);
  });
});

describe('droppedSinceStory', () => {
  it('sin historias anteriores no hay nada con qué comparar', () => {
    expect(droppedSinceStory(undefined, 80_000)).toBe(false);
  });

  it('vuelve solo si bajó 3% o más respecto del precio más bajo con que se subió', () => {
    const history = { lowest: 100_000, lowestAt: NOW.toISOString(), lastAt: NOW.toISOString() };
    expect(STORY_REPOST_DROP).toBe(0.03);
    expect(droppedSinceStory(history, 100_000)).toBe(false);
    expect(droppedSinceStory(history, 97_001)).toBe(false);
    expect(droppedSinceStory(history, 97_000)).toBe(true);
    expect(droppedSinceStory(history, 120_000)).toBe(false);
  });

  it('una historia sin precio anotado no permite decir que bajó', () => {
    expect(droppedSinceStory({ lowest: null, lowestAt: null, lastAt: NOW.toISOString() }, 1)).toBe(false);
  });
});

describe('readStoryHistory', () => {
  it('pide solo las historias vigentes y junta el precio más bajo, cuándo se subió a ese precio y la última fecha', async () => {
    const since = new Date(NOW.getTime() - 14 * 86_400_000);
    // De la más nueva a la más antigua, como las entrega la consulta.
    const { admin, calls } = fakeAdmin([
      story('a', 95_000, 1),
      story('b', null, 2),
      story('a', 90_000, 5),
      story('a', 110_000, 9),
      story('b', 50_000, 10),
      { product_id: null, posted_price: 1, posted_at: NOW.toISOString() },
    ]);
    const history = await readStoryHistory(admin, since);

    // La fecha del precio más bajo es la de esa historia, no la de la última.
    expect(history.get('a')).toEqual({ lowest: 90_000, lowestAt: story('a', 0, 5).posted_at, lastAt: story('a', 0, 1).posted_at });
    // La última no anotó precio: el más bajo y su fecha salen de la que sí lo anotó.
    expect(history.get('b')).toEqual({ lowest: 50_000, lowestAt: story('b', 0, 10).posted_at, lastAt: story('b', 0, 2).posted_at });
    expect(history.size).toBe(2);

    expect(calls).toContainEqual(['from', 'social_posts']);
    // Subida en cualquier red de historias cuenta (Instagram, que la pasa a Facebook, o TikTok).
    expect(calls).toContainEqual(['in', 'channel', ['instagram', 'tiktok']]);
    expect(calls).toContainEqual(['eq', 'caption', STORY_MARK]);
    expect(calls).toContainEqual(['neq', 'status', 'error']);
    expect(calls).toContainEqual(['gte', 'posted_at', since.toISOString()]);
  });

  it('sin la tabla no hay historias; con otro error, falla', async () => {
    const missing = fakeAdmin([], { code: '42P01', message: 'no existe' });
    expect((await readStoryHistory(missing.admin, NOW)).size).toBe(0);
    const broken = fakeAdmin([], { code: '500', message: 'se cayó' });
    await expect(readStoryHistory(broken.admin, NOW)).rejects.toThrow('se cayó');
  });

  it('con dos historias al mismo precio más bajo, la fecha es la de la más nueva', async () => {
    const { admin } = fakeAdmin([story('a', 80_000, 1), story('a', 70_000, 3), story('a', 70_000, 6), story('a', 75_000, 8)]);
    const history = await readStoryHistory(admin, new Date(NOW.getTime() - 14 * 86_400_000));
    expect(history.get('a')).toEqual({ lowest: 70_000, lowestAt: story('a', 0, 3).posted_at, lastAt: story('a', 0, 1).posted_at });
  });

  it('sin ningún precio anotado no hay precio más bajo ni fecha de ese precio', async () => {
    const { admin } = fakeAdmin([story('a', null, 1), story('a', 0, 2)]);
    const history = await readStoryHistory(admin, new Date(NOW.getTime() - 14 * 86_400_000));
    expect(history.get('a')).toEqual({ lowest: null, lowestAt: null, lastAt: story('a', 0, 1).posted_at });
  });
});

describe('postedOnNetworks', () => {
  it('no cuenta las historias subidas a mano: no le quitan productos al plan de publicaciones', async () => {
    const { admin } = fakeAdmin([
      { product_id: 'feed-metricool', caption: 'Texto del post' },
      { product_id: 'marcado-a-mano', caption: null },
      { product_id: 'solo-historia', caption: STORY_MARK },
    ]);
    const posted = await postedOnNetworks(admin, NOW);
    expect([...(posted ?? [])].sort()).toEqual(['feed-metricool', 'marcado-a-mano']);
  });

  it('tampoco cuenta los videos subidos a mano, en ninguna de sus redes', async () => {
    const { admin } = fakeAdmin([
      { product_id: 'solo-video', channel: 'instagram', caption: VIDEO_MARK },
      { product_id: 'solo-video', channel: 'tiktok', caption: VIDEO_MARK },
      { product_id: 'solo-video', channel: 'youtube', caption: VIDEO_MARK },
      { product_id: 'solo-video', channel: 'facebook', caption: VIDEO_MARK },
      { product_id: 'video-y-feed', channel: 'youtube', caption: VIDEO_MARK },
      { product_id: 'video-y-feed', channel: 'instagram', caption: 'Texto del post' },
      // Un post cuyo texto habla de un video sigue siendo un post.
      { product_id: 'feed', channel: 'facebook', caption: 'Mira el video' },
    ]);
    const posted = await postedOnNetworks(admin, NOW);
    expect([...(posted ?? [])].sort()).toEqual(['feed', 'video-y-feed']);
  });

  it('tampoco cuenta las historias sin precio ni el carrusel de lo más popular subidos a mano', async () => {
    const { admin } = fakeAdmin([
      { product_id: 'sin-precio', channel: 'instagram', caption: NO_PRICE_STORY_MARK },
      { product_id: 'sin-precio', channel: 'tiktok', caption: NO_PRICE_STORY_MARK },
      { product_id: 'en-carrusel', channel: 'instagram', caption: 'carrusel-populares' },
      { product_id: 'feed', channel: 'instagram', caption: 'Texto del post' },
    ]);
    const posted = await postedOnNetworks(admin, NOW);
    expect([...(posted ?? [])].sort()).toEqual(['feed']);
  });
});

type Row = Record<string, unknown>;

/**
 * Una base que filtra como la de verdad (eq, neq, in, gte, orden y tope):
 * acá lo que se prueba es justamente qué filas deja pasar cada consulta.
 */
function filteringAdmin(tables: Record<string, Row[]>) {
  const admin = {
    from(table: string) {
      const filters: ((row: Row) => boolean)[] = [];
      let newestFirst = false;
      let max = Infinity;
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
        order(_column: string, opts: { ascending: boolean }) {
          newestFirst = !opts.ascending;
          return builder;
        },
        limit(n: number) {
          max = n;
          return builder;
        },
        range: () => builder,
        then<T>(resolve: (value: { data: Row[]; error: null }) => T) {
          let rows = (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
          if (newestFirst) rows = [...rows].sort((a, b) => (String(a.posted_at) < String(b.posted_at) ? 1 : -1));
          return Promise.resolve({ data: rows.slice(0, max), error: null }).then(resolve);
        },
      };
      return builder;
    },
  } as unknown as SupabaseClient;
  return admin;
}

describe('las marcas de video y las historias', () => {
  const mark = (id: number, productId: string, channel: string, caption: string | null, hoursAgo: number, price = 60_000): Row => ({
    id,
    product_id: productId,
    channel,
    caption,
    status: 'publicado',
    posted_price: price,
    posted_at: new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString(),
  });

  it('un producto subido como video a Instagram no figura como historia subida', async () => {
    const admin = filteringAdmin({
      social_posts: [
        mark(1, 'con-historia', 'instagram', STORY_MARK, 5),
        mark(2, 'con-video', 'instagram', VIDEO_MARK, 4),
        mark(3, 'con-video', 'tiktok', VIDEO_MARK, 4),
        mark(4, 'con-post', 'instagram', 'Texto del post', 3),
      ],
    });
    const history = await readStoryHistory(admin, new Date(NOW.getTime() - 14 * 86_400_000));
    expect([...history.keys()]).toEqual(['con-historia']);
  });

  it('lo ya subido como video o en el carrusel no se propone como historia, salvo que haya vuelto a bajar (07-11-2026)', async () => {
    const withVideo = strong({ category: 'audio' });
    const inCarousel = strong({ category: 'hogar' });
    const droppedAgain = strong({ category: 'celulares' });
    const withStory = strong({ category: 'gaming' });
    const untouched = strong({ category: 'computacion' });
    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows: [withVideo, inCarousel, droppedAgain, withStory, untouched], error: null });
    const admin = filteringAdmin({
      social_posts: [
        mark(1, withVideo.id, 'instagram', VIDEO_MARK, 2, withVideo.price),
        mark(2, withVideo.id, 'facebook', VIDEO_MARK, 2, withVideo.price),
        mark(3, inCarousel.id, 'instagram', 'carrusel', 30, inCarousel.price),
        // Salió en video a un precio 10% más alto: hoy es noticia otra vez.
        mark(4, droppedAgain.id, 'instagram', VIDEO_MARK, 48, Math.round(droppedAgain.price / 0.9)),
        mark(5, withStory.id, 'instagram', STORY_MARK, 2, withStory.price),
      ],
    });

    const items = await readStoryPicks(admin, NOW, KEY);
    expect(items.map((item) => item.id).sort()).toEqual([droppedAgain.id, untouched.id].sort());
    // Y no vuelve como "ya la subiste a tanto": nunca se subió como historia.
    expect(items.every((item) => item.again === null)).toBe(true);
  });

  it('una historia sin precio no saca al producto de las historias con precio, ni de la lista de ya subidas', async () => {
    const withNoPrice = strong({ category: 'audio' });
    const untouched = strong({ category: 'computacion' });
    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows: [withNoPrice, untouched], error: null });
    const admin = filteringAdmin({
      social_posts: [
        { ...mark(1, withNoPrice.id, 'instagram', NO_PRICE_STORY_MARK, 2), posted_price: null },
        { ...mark(2, withNoPrice.id, 'tiktok', NO_PRICE_STORY_MARK, 2), posted_price: null },
      ],
      products: [withNoPrice, untouched] as unknown as Row[],
    });
    const items = await readStoryPicks(admin, NOW, KEY);
    expect(items.map((item) => item.id).sort()).toEqual([withNoPrice.id, untouched.id].sort());
    expect(items.every((item) => item.again === null)).toBe(true);
    // "Ya publicadas" de Historias es la de las historias con precio.
    expect(await readPostedStories(admin, NOW, KEY)).toEqual([]);
  });

  it('la lista de historias de las últimas 24 horas no muestra los videos', async () => {
    const a = product();
    const b = product();
    const admin = filteringAdmin({
      social_posts: [mark(1, a.id, 'instagram', VIDEO_MARK, 1, 80_000), mark(2, b.id, 'instagram', STORY_MARK, 2, 80_000)],
      products: [a, b] as unknown as Row[],
    });
    const stories = await readPostedStories(admin, NOW, KEY);
    expect(stories.map((st) => [st.id, st.postId])).toEqual([[b.id, 2]]);
  });
});

describe('las señales de ganadores y tendencia llegan a las historias', () => {
  it('lo que figura entre los más vendidos o lleva clics en el sitio sube en la lista, y el motivo lo dice', async () => {
    const plain = strong({ category: 'audio', ml_product_id: 'MLC100' });
    const winner = strong({ category: 'gaming', ml_product_id: 'MLC200' });
    const trending = strong({ category: 'hogar', ml_product_id: 'MLC300' });
    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows: [plain, winner, trending], error: null });
    const recent = new Date(NOW.getTime() - 2 * 86_400_000).toISOString();
    const admin = filteringAdmin({
      product_candidates: [
        { ml_product_id: 'MLC200', highlight_position: 1, prospected_at: recent, checked_at: recent },
        // Sin puesto anotado: no es señal.
        { ml_product_id: 'MLC100', highlight_position: null, prospected_at: recent, checked_at: recent },
      ],
      outbound_clicks: Array.from({ length: 6 }, () => ({ product_id: trending.id, client_key: null, created_at: recent })),
    });

    const items = await readStoryPicks(admin, NOW, KEY);
    const byId = new Map(items.map((item) => [item.id, item]));
    expect(byId.get(winner.id)?.reason).toContain('figuró 1.º entre los más vendidos de su categoría');
    expect(byId.get(trending.id)?.reason).toContain('lleva 6 clics recientes en el sitio');
    expect(byId.get(plain.id)?.reason).not.toMatch(/figuró|clics/);
    // Las tres ofertas son iguales: el orden lo deciden las señales.
    expect(items.map((item) => item.id)).toEqual([winner.id, trending.id, plain.id]);
  });

  it('pero no habilitan: lo que no llega al piso por sí solo no se muestra por más clics y puesto que tenga', async () => {
    const info = (over: Record<string, unknown> = {}) =>
      ({ free_shipping: true, is_full: true, official_store: true, sold_by_ml: false, is_lowest: true, ...over }) as SocialProduct['offer_info'];
    // Una campana de cocina de marca conocida con 45% de lista: sin avisos y justo bajo el piso (39 puntos y fracción).
    const hood = (over: Partial<SocialProduct> = {}) =>
      strong({
        name: 'Campana De Cocina Retráctil Mademsa 60 cm',
        brand: 'Mademsa',
        category: 'electrodomesticos',
        price: 59_990,
        original_price: 109_990,
        offer_info: info(),
        ...over,
      });
    const below = hood({ ml_product_id: 'MLC901' });
    // Un frigobar sin envío gratis ni Full: justo sobre el piso (41 puntos).
    const above = strong({
      name: 'Refrigerador frigobar Libero LFB-90 color rojo',
      brand: 'Libero',
      category: 'electrodomesticos',
      price: 99_990,
      original_price: 149_990,
      ml_product_id: 'MLC902',
      offer_info: info({ free_shipping: false, is_full: false }),
    });
    // La misma campana vendida por Mercado Libre, en otra categoría: unos puntos sobre el frigobar.
    const rival = hood({ category: 'hogar', ml_product_id: 'MLC903', offer_info: info({ sold_by_ml: true }) });
    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows: [below, above, rival], error: null });
    vi.mocked(getPriceStatsMany).mockResolvedValue(new Map([below, above, rival].map((p) => [p.id, stats(p.price)])));

    // Si los pesos del puntaje se afinan y esto deja de cumplirse, hay que elegir otros productos.
    const scoreOf = (p: SocialProduct, signals: { mlPosition?: number; recentClicks?: number } = {}) =>
      interestScore(p, { drop: null, min30: p.price, daysTracked: 20, ...signals });
    const MAX_SIGNAL = { mlPosition: 1, recentClicks: 400 };
    expect(scoreOf(below)).toMatchObject({ warning: null, excluded: null });
    expect(scoreOf(below).points).toBeLessThan(MIN_INTEREST_POINTS);
    expect(scoreOf(below).points).toBeGreaterThan(MIN_INTEREST_POINTS - 2);
    expect(scoreOf(below, MAX_SIGNAL).points).toBeGreaterThan(MIN_INTEREST_POINTS + 4);
    expect(floorPoints(scoreOf(below, MAX_SIGNAL))).toBe(scoreOf(below).points);
    expect(scoreOf(above).points).toBeGreaterThanOrEqual(MIN_INTEREST_POINTS);
    expect(scoreOf(above).points).toBeLessThan(scoreOf(rival).points);
    expect(scoreOf(above, MAX_SIGNAL).points).toBeGreaterThan(scoreOf(rival).points);

    const plain = await readStoryPicks(filteringAdmin({}), NOW, KEY);
    expect(plain.map((item) => item.id)).toEqual([rival.id, above.id]);

    // La señal más alta que existe para los dos: primero entre los más vendidos y 400 clics.
    // (La base de mentira no entrega por páginas: con mil filas o más la lectura quedaría cortada.)
    const recent = new Date(NOW.getTime() - 2 * 86_400_000).toISOString();
    const clicks: Row[] = [];
    for (const p of [below, above]) for (let i = 0; i < 400; i++) clicks.push({ product_id: p.id, client_key: null, created_at: recent });
    const forged = filteringAdmin({
      product_candidates: [below, above].map((p) => ({
        ml_product_id: p.ml_product_id,
        highlight_position: 1,
        prospected_at: recent,
        checked_at: recent,
      })),
      outbound_clicks: clicks,
    });
    const items = await readStoryPicks(forged, NOW, KEY);
    // El de 39 sigue fuera aunque con las señales sume más que todos; el de 41 pasa adelante.
    expect(items.map((item) => item.id)).toEqual([above.id, rival.id]);
    expect(items[0].points).toBe(scoreOf(above, MAX_SIGNAL).points);
    expect(items[0].points).toBeGreaterThan(items[1].points);
    expect(items[0].reason).toContain('figuró 1.º entre los más vendidos de su categoría');
  });
});

describe('buildStoryItem', () => {
  it('entrega la pieza de historia firmada, con el precio de ahora', () => {
    const p = product();
    const item = buildStoryItem(pickOne(p), { now: NOW, settings: DIRECT, key: KEY })!;
    expect(item.image.startsWith(`/social/pieza/${p.id}/story-80000-100000-`)).toBe(true);

    const file = item.image.split('/').pop()!;
    const check = checkPiecePath(p.id, file, KEY, Math.floor(NOW.getTime() / 1000));
    expect(check.ok).toBe(true);
    if (check.ok) {
      expect(check.snapshot.format).toBe('story');
      expect(check.snapshot.price).toBe(80_000);
      expect(check.snapshot.listPrice).toBe(100_000);
    }
  });

  it('el link es el mismo destino que el botón del sitio', () => {
    const p = product();
    const direct = buildStoryItem(pickOne(p), { now: NOW, settings: DIRECT, key: KEY })!;
    expect(direct.link).toBe('https://www.mercadolibre.cl/p/MLC123?matt_word=comparatech&matt_tool=12345');
    const saved = buildStoryItem(pickOne(p), { now: NOW, settings: MELI_LA, key: KEY })!;
    expect(saved.link).toBe('https://meli.la/abc');
  });

  it('muestra el descuento y la cifra tachada solo cuando hay rebaja', () => {
    const withList = buildStoryItem(pickOne(product()), { now: NOW, settings: DIRECT, key: KEY })!;
    expect(withList).toMatchObject({ discount: 20, listPrice: 100_000, drop: null, again: null });

    // Sin precio de lista entra solo por la baja que confirma el historial.
    const p = product({ original_price: null });
    const evidence = new Map([[p.id, { drop: { pct: 7.6, amount: 6_600 }, min30: 80_000, daysTracked: 12 }]]);
    const byDrop = buildStoryItem(pickOne(p, evidence), { now: NOW, settings: DIRECT, key: KEY })!;
    expect(byDrop).toMatchObject({ discount: 0, listPrice: null, drop: 8 });
    expect(byDrop.image).toContain('/story-80000-0-');
  });

  it('lleva el motivo, el aviso y los puntos del puntaje de interés', () => {
    const pick = pickOne(strong());
    const item = buildStoryItem(pick, { now: NOW, settings: DIRECT, key: KEY })!;
    expect(item.reason).toBe(pick.score.reason);
    expect(item.reason.length).toBeGreaterThan(10);
    expect(item.warning).toBeNull();
    expect(item.points).toBe(pick.score.points);

    const score: InterestScore = {
      ...pick.score,
      points: 58.5,
      reason: 'Audífonos JBL, 40% de descuento',
      warning: 'hace poco estuvo a $55.000',
    };
    expect(buildStoryItem({ ...pick, score }, { now: NOW, settings: DIRECT, key: KEY })).toMatchObject({
      points: 58.5,
      reason: 'Audífonos JBL, 40% de descuento',
      warning: 'hace poco estuvo a $55.000',
    });
  });

  it('una historia ya publicada no lleva motivo ni aviso', () => {
    const p = product();
    const item = buildStoryItem({ product: p, discount: 20, drop: null, score: null }, { now: NOW, settings: DIRECT, key: KEY })!;
    expect(item).toMatchObject({ id: p.id, discount: 20, reason: '', warning: null, points: 0 });
  });

  it('si ya se subió, dice a cuánto y cuándo: la fecha y el precio de la misma historia', () => {
    // La más baja se subió el 6; la última, a otro precio, el 9.
    const history = { lowest: 90_000, lowestAt: '2026-10-06T12:00:00.000Z', lastAt: '2026-10-09T12:00:00.000Z' };
    const item = buildStoryItem(pickOne(product()), { now: NOW, settings: DIRECT, key: KEY, history })!;
    expect(item.again).toEqual({ price: 90_000, at: '2026-10-06T12:00:00.000Z' });

    // Sin la fecha del precio más bajo (un historial armado antes), queda la de la última.
    const older = buildStoryItem(pickOne(product()), {
      now: NOW,
      settings: DIRECT,
      key: KEY,
      history: { lowest: 90_000, lowestAt: null, lastAt: '2026-10-09T12:00:00.000Z' },
    })!;
    expect(older.again).toEqual({ price: 90_000, at: '2026-10-09T12:00:00.000Z' });

    // Sin precio anotado no se dice "ya la subiste".
    const unknown = buildStoryItem(pickOne(product()), {
      now: NOW,
      settings: DIRECT,
      key: KEY,
      history: { lowest: null, lowestAt: null, lastAt: '2026-10-09T12:00:00.000Z' },
    })!;
    expect(unknown.again).toBeNull();
  });

  it('lleva la ficha limpia de Mercado Libre para mirar el precio, nunca el link de afiliado', () => {
    const item = buildStoryItem(pickOne(product({ ml_product_id: 'MLC123' })), { now: NOW, settings: DIRECT, key: KEY })!;
    expect(item.mlUrl).toBe('https://www.mercadolibre.cl/p/MLC123');
    expect(item.link).toContain('matt_word');
    expect(item.mlUrl).not.toMatch(/matt_|meli\.la|\?/);
    // Con los links guardados (meli.la) tampoco cambia: la ficha sale del producto, no del link.
    const saved = buildStoryItem(pickOne(product({ ml_product_id: 'MLC123' })), { now: NOW, settings: MELI_LA, key: KEY })!;
    expect(saved.mlUrl).toBe('https://www.mercadolibre.cl/p/MLC123');

    // Sin ficha, o con un id que no es de Mercado Libre, no hay botón.
    for (const ml_product_id of [null, '', 'MLC123?matt_word=x', 'mlc123']) {
      const none = buildStoryItem(pickOne(product({ ml_product_id })), { now: NOW, settings: DIRECT, key: KEY })!;
      expect(none.mlUrl, String(ml_product_id)).toBeNull();
    }
  });

  it('dice lo mismo que la pieza del envío: solo con un sí explícito', () => {
    const both = product({ offer_info: { free_shipping: true, is_full: true } });
    expect(buildStoryItem(pickOne(both), { now: NOW, settings: DIRECT, key: KEY })).toMatchObject({ freeShipping: true, full: true });
    const none = product({ offer_info: { free_shipping: false, is_full: false } });
    expect(buildStoryItem(pickOne(none), { now: NOW, settings: DIRECT, key: KEY })).toMatchObject({ freeShipping: false, full: false });
    const unknown = product({ offer_info: null });
    expect(buildStoryItem(pickOne(unknown), { now: NOW, settings: DIRECT, key: KEY })).toMatchObject({ freeShipping: false, full: false });
  });

  it('acorta el nombre y arma un nombre de archivo sin caracteres raros', () => {
    const p = product({ slug: 'Audífonos_Sony/WH-1000XM5 ', name: `Audífonos Sony WH-1000XM5 ${'muy largo '.repeat(12)}` });
    const item = buildStoryItem(pickOne(p), { now: NOW, settings: DIRECT, key: KEY })!;
    expect(item.fileName).toMatch(/^comparatech-[a-z0-9-]+-historia\.jpg$/);
    expect(item.name.length).toBeLessThanOrEqual(55);
  });

  it('sin precio válido no hay imagen ni historia', () => {
    const pick = pickOne(product());
    const broken = { ...pick, product: { ...pick.product, price: 0 } };
    expect(buildStoryItem(broken, { now: NOW, settings: DIRECT, key: KEY })).toBeNull();
  });
});

describe('readStoryPicks', () => {
  const categories = ['audio', 'gaming', 'hogar', 'celulares', 'computacion'];

  it('entrega hasta ocho, dos por categoría como máximo', async () => {
    const rows = categories.flatMap((category) => Array.from({ length: 5 }, () => strong({ category })));
    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows, error: null });

    const items = await readStoryPicks(fakeAdmin([]).admin, NOW, KEY);
    expect(items).toHaveLength(8);
    const perCategory = new Map<string, number>();
    for (const item of items) {
      const category = rows.find((p) => p.id === item.id)!.category;
      perCategory.set(category, (perCategory.get(category) ?? 0) + 1);
    }
    // Gaming puede llevar 3 (pedido del dueño, 07-11-2026); el resto, 2.
    for (const [category, count] of perCategory) expect(count).toBeLessThanOrEqual(category === 'gaming' ? 3 : 2);
    // Las otras 17 califican igual y esperan su turno.
    expect(items.waiting).toBe(17);
  });

  it('waiting cuenta lo que quedó fuera por los cupos de variedad, no lo ya subido ni lo que no califica', async () => {
    // Cinco ofertas buenas de la misma categoría: entran dos (dos por categoría) y esperan tres.
    const audio = Array.from({ length: 5 }, () => strong({ category: 'audio' }));
    // Una que interesa poco: no entra ni espera.
    const cable = product({
      name: 'Cable Usb Tipo C 2 Metros Carga Rápida',
      brand: 'Genérica',
      category: 'electronica',
      price: 3_990,
      original_price: 9_990,
      seller_sales_count: 800,
      offer_info: { free_shipping: false, is_full: false },
    });
    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows: [...audio, cable], error: null });
    const first = await readStoryPicks(fakeAdmin([]).admin, NOW, KEY);
    expect(first).toHaveLength(2);
    expect(first.waiting).toBe(3);

    // Una de las que esperaban ya se subió (al precio de hoy): no espera más.
    const posted = audio.find((p) => !first.some((item) => item.id === p.id))!;
    const second = await readStoryPicks(fakeAdmin([story(posted.id, 60_000, 2)]).admin, NOW, KEY);
    expect(second).toHaveLength(2);
    expect(second.waiting).toBe(2);
  });

  it('waiting cuenta una por modelo: dos colores del mismo producto esperan como uno', async () => {
    const shown = [strong({ category: 'audio' }), strong({ category: 'audio' })];
    const black = strong({ category: 'audio', ml_family_id: 'FAM-1', name: 'Audífonos Bluetooth Sony WH-CH520 Negro', brand: 'Sony' });
    const blue = strong({ category: 'audio', ml_family_id: 'FAM-1', name: 'Audífonos Bluetooth Sony WH-CH520 Azul', brand: 'Sony' });
    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows: [...shown, black, blue], error: null });
    const items = await readStoryPicks(fakeAdmin([]).admin, NOW, KEY);
    expect(items).toHaveLength(2);
    expect(items.waiting).toBe(1);
  });

  it('sin nada más que califique, waiting es 0; sin ofertas, la lista vacía también lo trae', async () => {
    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows: [strong({ category: 'audio' })], error: null });
    const one = await readStoryPicks(fakeAdmin([]).admin, NOW, KEY);
    expect(one).toHaveLength(1);
    expect(one.waiting).toBe(0);

    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows: [], error: null });
    const none = await readStoryPicks(fakeAdmin([]).admin, NOW, KEY);
    expect([...none]).toEqual([]);
    expect(none.waiting).toBe(0);
  });

  it('la que vuelve porque bajó dice la fecha de la historia de su precio más bajo, no la de la última', async () => {
    const back = strong({ category: 'audio', price: 58_000 });
    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows: [back], error: null });
    // Hace 4 días se subió a $60.000; hace 1 día, a $75.000. Hoy está a $58.000: bajó 3% o más desde el más bajo.
    const { admin } = fakeAdmin([story(back.id, 75_000, 1), story(back.id, 60_000, 4)]);
    const [item] = await readStoryPicks(admin, NOW, KEY);
    expect(item.again).toEqual({ price: 60_000, at: story(back.id, 0, 4).posted_at });
  });

  it('no repite una historia ya subida, salvo que haya bajado; esas van primero', async () => {
    const posted = strong({ category: 'audio' }); // 60.000, subida a 60.000: no vuelve
    const cheaper = strong({ category: 'gaming' }); // 60.000, subida a 70.000: vuelve
    const backToUsual = strong({ category: 'hogar' }); // subida a 60.000 y a 75.000: sigue en su precio más bajo
    const fresh = strong({ category: 'celulares' });
    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows: [fresh, posted, cheaper, backToUsual], error: null });
    const { admin } = fakeAdmin([
      story(posted.id, 60_000, 2),
      story(cheaper.id, 70_000, 3),
      story(backToUsual.id, 75_000, 1),
      story(backToUsual.id, 60_000, 4),
    ]);

    const items = await readStoryPicks(admin, NOW, KEY);
    expect(items.map((item) => item.id)).toEqual([cheaper.id, fresh.id]);
    expect(items[0].again).toMatchObject({ price: 70_000 });
    expect(items[1].again).toBeNull();
  });

  it('lee el historial de todo lo que puede salir, también de lo que ya trae descuento de lista', async () => {
    const posted = strong({ category: 'audio' });
    const deal = strong({ category: 'gaming' });
    const flat = strong({ category: 'hogar', original_price: null });
    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows: [posted, deal, flat], error: null });

    await readStoryPicks(fakeAdmin([story(posted.id, 60_000, 2)]).admin, NOW, KEY);
    expect(vi.mocked(getPriceStatsMany)).toHaveBeenCalledTimes(1);
    // Lo que ya se subió y no bajó no puede salir: su historial no se lee.
    expect(vi.mocked(getPriceStatsMany)).toHaveBeenLastCalledWith([deal.id, flat.id]);
  });

  it('después de las que bajaron, van en orden de interés y no de comisión', async () => {
    // Tres veces la misma oferta. Lo único que cambia es lo que el sitio vio:
    // una bajó $20.000 hace dos días y las otras no se movieron.
    const steady = strong({ category: 'audio' });
    const dropped = strong({ category: 'gaming' });
    const again = strong({ category: 'hogar' });
    // Lo que más comisión deja de la lista, con una oferta chica y un precio que pocos pagan.
    const fridge = strong({
      name: 'Refrigerador Side by Side 578 lt Samsung',
      brand: 'Samsung',
      category: 'electrodomesticos',
      price: 899_990,
      original_price: 1_124_990,
    });
    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows: [fridge, steady, dropped, again], error: null });
    vi.mocked(getPriceStatsMany).mockResolvedValue(
      new Map([
        [fridge.id, stats(899_990)],
        [steady.id, stats(60_000)],
        [dropped.id, droppedFrom(60_000, 80_000)],
        [again.id, stats(60_000)],
      ])
    );

    const items = await readStoryPicks(fakeAdmin([story(again.id, 70_000, 3)]).admin, NOW, KEY);
    const order = items.map((item) => item.id);
    expect(order.filter((id) => id !== fridge.id)).toEqual([again.id, dropped.id, steady.id]);
    // Por comisión el refrigerador iba primero. Ahora va al final, si es que llega al piso de interés.
    expect([-1, order.length - 1]).toContain(order.indexOf(fridge.id));

    const byId = new Map(items.map((item) => [item.id, item]));
    expect(byId.get(dropped.id)?.drop).toBe(25);
    expect(byId.get(dropped.id)!.points).toBeGreaterThan(byId.get(steady.id)!.points);
    for (const item of items) {
      expect(item.points).toBeGreaterThanOrEqual(MIN_INTEREST_POINTS);
      expect(item.reason.length).toBeGreaterThan(10);
    }
  });

  it('lo que el sitio vio mucho más barato hace poco no se muestra, aunque traiga descuento de lista', async () => {
    const honest = strong({ category: 'audio' });
    const inflated = strong({ category: 'gaming' });
    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows: [inflated, honest], error: null });
    vi.mocked(getPriceStatsMany).mockResolvedValue(
      new Map([
        [honest.id, stats(60_000)],
        // Hace diez días estuvo a $40.000: hoy cuesta la mitad más.
        [inflated.id, stats(60_000, { min30: 40_000, minTracked: 40_000 })],
      ])
    );

    const items = await readStoryPicks(fakeAdmin([]).admin, NOW, KEY);
    expect(items.map((item) => item.id)).toEqual([honest.id]);
  });

  it('lo que interesa poco no se muestra, aunque sobren cupos', async () => {
    const cable = product({
      name: 'Cable Usb Tipo C 2 Metros Carga Rápida',
      brand: 'Genérica',
      category: 'electronica',
      price: 3_990,
      original_price: 9_990,
      seller_sales_count: 800,
      offer_info: { free_shipping: false, is_full: false },
    });
    const fine = strong();
    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows: [cable, fine], error: null });
    const items = await readStoryPicks(fakeAdmin([]).admin, NOW, KEY);
    expect(items.map((item) => item.id)).toEqual([fine.id]);
  });

  it('una oferta con algo que mirar se muestra igual, con su aviso', async () => {
    // Una consola que bajó de verdad, pero de un vendedor casi sin ventas.
    const doubtful = strong({
      name: 'Consola PlayStation 5 Slim Digital 1TB Blanco',
      brand: 'Sony',
      category: 'gaming',
      price: 449_990,
      original_price: null,
      seller_sales_count: 4,
      offer_info: { free_shipping: true, is_full: true, official_store: false, is_lowest: true } as SocialProduct['offer_info'],
    });
    const fine = strong();
    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows: [doubtful, fine], error: null });
    vi.mocked(getPriceStatsMany).mockResolvedValue(new Map([[doubtful.id, droppedFrom(449_990, 599_990)]]));

    const items = await readStoryPicks(fakeAdmin([]).admin, NOW, KEY);
    const byId = new Map(items.map((item) => [item.id, item]));
    expect(byId.get(doubtful.id)?.warning).toEqual(expect.any(String));
    expect(byId.get(fine.id)?.warning).toBeNull();
  });

  it('si el historial no se pudo leer, igual muestra las ofertas de lista', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fine = strong();
    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows: [fine], error: null });
    vi.mocked(getPriceStatsMany).mockRejectedValue(new Error('sin conexión'));
    const items = await readStoryPicks(fakeAdmin([]).admin, NOW, KEY);
    expect(items.map((item) => item.id)).toEqual([fine.id]);
    warn.mockRestore();
  });

  it('si el catálogo no se pudo leer, falla en vez de mostrar una lista vacía', async () => {
    vi.mocked(readFreshSocialProducts).mockResolvedValue({ rows: [], error: 'sin conexión' });
    await expect(readStoryPicks(fakeAdmin([]).admin, NOW, KEY)).rejects.toThrow('sin conexión');
  });
});

describe('readPostedStories', () => {
  /** Una base de mentira con dos tablas: devuelve las filas de la tabla pedida, sin filtrar, y anota los pedidos. */
  function fakeTables(tables: Record<string, unknown[]>, errors: Record<string, { code?: string; message: string }> = {}) {
    const asked: string[] = [];
    const admin = {
      from: (table: string) => {
        asked.push(table);
        const result = errors[table] ? { data: null, error: errors[table] } : { data: tables[table] ?? [], error: null };
        const builder: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'neq', 'in', 'gte', 'order', 'limit']) builder[method] = () => builder;
        builder.then = (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve);
        return builder;
      },
    } as unknown as SupabaseClient;
    return { admin, asked };
  }

  const mark = (id: number, productId: string, price: number | null, hoursAgo: number, channel = 'instagram') => ({
    id,
    product_id: productId,
    channel,
    posted_price: price,
    posted_at: new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString(),
  });

  it('entrega la última marca de cada producto, con lo necesario para compartirla de nuevo; lo que ya no se vende viene marcado', async () => {
    const a = product({ price: 75_000 });
    const b = product();
    const gone = product({ is_active: false });
    // De la más nueva a la más antigua, como las entrega la consulta.
    const { admin } = fakeTables({
      social_posts: [mark(30, b.id, 80_000, 1), mark(20, gone.id, 80_000, 2), mark(11, a.id, 80_000, 3), mark(10, a.id, 90_000, 20)],
      products: [a, b, gone],
    });

    const stories = await readPostedStories(admin, NOW, KEY);
    // La que ya no está a la venta sigue en Instagram: viene, con onSale en false, para pedir que se borre.
    expect(stories.map((st) => [st.id, st.postId, st.onSale])).toEqual([
      [b.id, 30, true],
      [gone.id, 20, false],
      [a.id, 11, true],
    ]);
    // La imagen y el precio son los de ahora; el precio con que se subió queda aparte.
    expect(stories[2]).toMatchObject({ price: 75_000, postedPrice: 80_000, postedAt: mark(11, a.id, 0, 3).posted_at, again: null });
    // Ya se decidió subirlas: no llevan motivo ni aviso, y no leen el historial de precios.
    expect(stories[2]).toMatchObject({ reason: '', warning: null });
    expect(vi.mocked(getPriceStatsMany)).not.toHaveBeenCalled();
    expect(stories[2].image).toContain(`/social/pieza/${a.id}/story-75000-100000-`);
    expect(stories[2].link).toBe('https://www.mercadolibre.cl/p/MLC123?matt_word=comparatech&matt_tool=12345');
    // La ficha limpia, para mirar el precio.
    expect(stories[2].mlUrl).toBe('https://www.mercadolibre.cl/p/MLC123');
    // La marca por red: la más nueva de cada una.
    expect(stories[2].marks).toEqual({ instagram: 11 });
  });

  it('junta las marcas de cada red en la misma historia; la de una red que no es de historias no cuenta', async () => {
    const a = product();
    const { admin } = fakeTables({
      social_posts: [mark(42, a.id, 80_000, 1, 'tiktok'), mark(41, a.id, 80_000, 2, 'instagram'), mark(40, a.id, 80_000, 3, 'youtube')],
      products: [a],
    });
    const stories = await readPostedStories(admin, NOW, KEY);
    expect(stories).toHaveLength(1);
    expect(stories[0]).toMatchObject({ postId: 42, marks: { instagram: 41, tiktok: 42 } });
  });

  it('ocultado, en pausa o marcado como borrado viene con onSale false; borrado de la base no viene', async () => {
    const hidden = product({ is_hidden: true });
    const paused = product({ is_active: false });
    const removed = product({ deleted_at: '2026-10-12T10:00:00.000Z' });
    const live = product();
    const erased = product();
    const { admin } = fakeTables({
      social_posts: [
        mark(5, hidden.id, 80_000, 1),
        mark(4, paused.id, 80_000, 2),
        mark(3, removed.id, 80_000, 3),
        mark(2, live.id, 80_000, 4),
        // Su fila ya no existe: no hay nada que mostrar.
        mark(1, erased.id, 80_000, 5),
      ],
      products: [hidden, paused, removed, live],
    });

    const stories = await readPostedStories(admin, NOW, KEY);
    expect(stories.map((st) => [st.id, st.onSale])).toEqual([
      [hidden.id, false],
      [paused.id, false],
      [removed.id, false],
      [live.id, true],
    ]);
  });

  it('sin marcas no lee los productos', async () => {
    const { admin, asked } = fakeTables({ social_posts: [], products: [product()] });
    expect(await readPostedStories(admin, NOW, KEY)).toEqual([]);
    expect(asked).toEqual(['social_posts']);
  });

  it('sin la tabla no hay historias; con otro error, falla', async () => {
    const missing = fakeTables({}, { social_posts: { code: '42P01', message: 'no existe' } });
    expect(await readPostedStories(missing.admin, NOW, KEY)).toEqual([]);
    const broken = fakeTables({}, { social_posts: { code: '500', message: 'se cayó' } });
    await expect(readPostedStories(broken.admin, NOW, KEY)).rejects.toThrow('se cayó');
  });
});
