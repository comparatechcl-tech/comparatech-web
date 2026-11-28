import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * /admin/historias/carrusel/populares: los toques (gestures) con dobles del
 * navegador y del servidor, la vista y la página dibujadas a HTML. Sin
 * revisión en vivo: nada se bloquea, nada se le pregunta a Mercado Libre y
 * ningún producto dice un precio.
 */

vi.mock('@/app/admin/historias/carrusel/actions', () => ({ markCarouselPublished: vi.fn(), undoCarouselPublished: vi.fn() }));
vi.mock('@/app/admin/historias/actions', () => ({ markStoryPublished: vi.fn(), undoStoryPublished: vi.fn() }));
vi.mock('@/app/admin/live-price-actions', () => ({ checkLivePrices: vi.fn(async () => ({})) }));
vi.mock('@/lib/supabase/server', () => ({ getSupabaseAdmin: () => ({}) }));
// lib/settings usa cache() de React, que solo existe dentro de Next.
vi.mock('@/lib/settings', () => ({ readAffiliateSettings: vi.fn() }));
vi.mock('@/lib/social/carousel-popular', async (original) => ({
  ...(await original<typeof import('@/lib/social/carousel-popular')>()),
  readPopularCarouselPage: vi.fn(),
}));

import CarruselPopularesPage from '@/app/admin/historias/carrusel/populares/page';
import { PopularCarouselView } from '@/app/admin/historias/carrusel/populares/PopularCarouselView';
import { createPopularCarouselGestures, type PopularCarouselActions } from '@/app/admin/historias/carrusel/populares/gestures';
import { MISSING_FILES, SHARE_ERROR_ALL, type CarouselEnv } from '@/app/admin/historias/carrusel/gestures';
import { COPY_ERROR, type Note } from '@/app/admin/historias/gestures';
import { checkLivePrices } from '@/app/admin/live-price-actions';
import { buildPopularCarouselCaptions } from '@/lib/content/captions';
import { readPopularCarouselPage, type PopularCarousel, type PopularCarouselEntry, type PopularCarouselPage } from '@/lib/social/carousel-popular';

const T0 = new Date('2026-11-28T15:00:00Z').getTime();
const SECRET = 'un-secreto-de-prueba-de-mas-de-32-caracteres';

function entry(rank: number, over: Partial<PopularCarouselEntry> = {}): PopularCarouselEntry {
  return {
    id: `00000000-0000-4000-8000-00000000000${rank}`,
    rank,
    slug: `producto-${rank}`,
    name: `Consola Nintendo Switch ${rank}`,
    brand: 'Nintendo',
    category: 'gaming',
    clicks: 40 - rank,
    image: `/social/carrusel/ids/${rank}-populares-20261128-0-0-0-0-0-x.jpg`,
    fileName: `comparatech-top3-populares-2026-11-28-${rank}-producto-${rank}.jpg`,
    mlUrl: `https://www.mercadolibre.cl/p/MLC${rank}`,
    ...over,
  };
}

function carousel(entries = [entry(1), entry(2), entry(3)]): PopularCarousel {
  return {
    kind: 'populares',
    day: 20261128,
    rangeLabel: 'del 22 al 28 de noviembre',
    cover: { image: '/social/carrusel/ids/portada-populares-20261128-x.jpg', fileName: 'comparatech-top3-populares-2026-11-28-0-portada.jpg' },
    entries,
    closing: { image: '/social/carrusel/ids/cierre-populares-20261128-x.jpg', fileName: 'comparatech-top3-populares-2026-11-28-4-cierre.jpg' },
    captions: buildPopularCarouselCaptions(
      entries.map((e) => ({ name: e.name, category: e.category })),
      { rangeLabel: 'del 22 al 28 de noviembre', siteUrl: 'https://www.comparatech.cl' }
    ),
  };
}

function setup(opts: { files?: boolean; share?: () => Promise<void>; writeText?: () => Promise<void>; mark?: PopularCarouselActions['mark'] } = {}) {
  const parts = carousel();
  let now = T0;
  const env = {
    share: vi.fn<(data: { files: File[] }) => Promise<void>>(opts.share ?? (async () => {})),
    writeText: vi.fn<(text: string) => Promise<void>>(opts.writeText ?? (async () => {})),
    now: () => now,
    later: vi.fn((run: () => void) => run()),
    download: vi.fn<(url: string, fileName: string) => void>(),
  } satisfies CarouselEnv;
  const actions = {
    mark: vi.fn(opts.mark ?? (async () => ({ ok: true as const, postIds: [7, 8, 9], postedAt: new Date(T0).toISOString() }))),
    undo: vi.fn(async () => ({ ok: true as const })),
  };
  const shown = { note: null as Note | null, published: [] as unknown[], copied: [] as unknown[] };
  const jobs: Promise<void>[] = [];
  const ui = {
    note: (note: Note | null) => {
      shown.note = note;
    },
    copied: (network: unknown) => shown.copied.push(network),
    busy: vi.fn(),
    published: (mark: unknown) => shown.published.push(mark),
    run: (job: () => Promise<void>) => {
      jobs.push(job());
    },
  };
  const files = new Map<string, File>();
  if (opts.files !== false) {
    for (const slide of [parts.cover, ...parts.entries, parts.closing]) files.set(slide.image, new File(['jpg'], slide.fileName, { type: 'image/jpeg' }));
  }
  const gestures = createPopularCarouselGestures(env, actions, ui, { fileOf: (image) => files.get(image) }, parts);
  return { gestures, env, actions, shown, parts, settle: () => Promise.all(jobs), advance: (ms: number) => (now += ms) };
}

describe('los toques del carrusel "lo más popular"', () => {
  it('Compartir manda las cinco láminas en orden y copia el texto de Instagram en el mismo toque, sin revisar nada', () => {
    const t = setup();
    t.gestures.share();
    expect(t.env.share).toHaveBeenCalledTimes(1);
    expect(t.env.share.mock.calls[0][0].files.map((f) => f.name)).toEqual([
      t.parts.cover.fileName,
      ...t.parts.entries.map((e) => e.fileName),
      t.parts.closing.fileName,
    ]);
    expect(t.env.writeText).toHaveBeenCalledWith(t.parts.captions.instagram);
    expect(vi.mocked(checkLivePrices)).not.toHaveBeenCalled();
    // Un doble toque no vuelve a pedir Compartir.
    t.gestures.share();
    expect(t.env.share).toHaveBeenCalledTimes(1);
  });

  it('sin todas las imágenes listas no comparte y dice que espere; si Compartir falla, lo dice', async () => {
    const empty = setup({ files: false });
    empty.gestures.share();
    expect(empty.env.share).not.toHaveBeenCalled();
    expect(empty.shown.note).toEqual({ tone: 'error', text: MISSING_FILES });

    const failing = setup({ share: async () => Promise.reject(new Error('no')) });
    failing.gestures.share();
    await new Promise((resolve) => setImmediate(resolve));
    expect(failing.shown.note).toEqual({ tone: 'error', text: SHARE_ERROR_ALL });
  });

  it('guardar baja las láminas en orden; copiar avisa si el teléfono no deja', async () => {
    const t = setup();
    t.gestures.saveAll();
    expect(t.env.download.mock.calls.map((c) => c[1])).toEqual([t.parts.cover.fileName, ...t.parts.entries.map((e) => e.fileName), t.parts.closing.fileName]);
    const noCopy = setup({ writeText: async () => Promise.reject(new Error('no')) });
    await noCopy.gestures.copy('facebook');
    expect(noCopy.shown.note).toEqual({ tone: 'error', text: COPY_ERROR });
  });

  it('"Ya lo publiqué" manda solo los productos, en orden y sin precio; deshacer no se dispara con un doble toque', async () => {
    const t = setup();
    t.gestures.mark();
    await t.settle();
    expect(t.actions.mark).toHaveBeenCalledWith(t.parts.entries.map((e) => ({ productId: e.id })));
    expect(t.shown.published).toEqual([{ postIds: [7, 8, 9], postedAt: new Date(T0).toISOString() }]);
    t.gestures.undo({ postIds: [7, 8, 9], postedAt: new Date(T0).toISOString() });
    expect(t.actions.undo).not.toHaveBeenCalled();
    t.advance(2000);
    t.gestures.undo({ postIds: [7, 8, 9], postedAt: new Date(T0).toISOString() });
    await t.settle();
    expect(t.actions.undo).toHaveBeenCalledWith([7, 8, 9]);
    expect(t.shown.published.at(-1)).toBeNull();
  });

  it('si la marca avisa algo (un producto que ya no se vende), se muestra en ámbar', async () => {
    const warning = 'Quedó marcado, pero desde que cargaste la página el #2 (X) ya no está a la venta. Si ya lo subiste, revisa la publicación.';
    const t = setup({ mark: async () => ({ ok: true as const, postIds: [1], postedAt: new Date(T0).toISOString(), warning }) });
    t.gestures.mark();
    await t.settle();
    expect(t.shown.note).toEqual({ tone: 'warn', text: warning });
  });
});

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/\s+/g, ' ');
/** Palabras que el sitio no usa en nada que se lea. */
const AVOIDED = /recomendad|verificad|publicidad|comisi|mejor precio|m[aá]s barat|imperdible|ofert[oó]n|solo hoy|[uú]ltimas unidades|antes \$|rebajad|precio normal|ahorra|varias veces al d[ií]a|m[aá]s vendid/i;

describe('la vista', () => {
  it('cada producto dice su puesto y los clics de la semana, nunca un precio, y no se revisa nada en vivo', () => {
    const html = renderToStaticMarkup(<PopularCarouselView carousel={carousel()} />);
    const t = text(html);
    expect(t).toContain('#1 · Consola Nintendo Switch 1');
    expect(t).toContain('39 clics esta semana');
    for (const label of ['Copiar texto (Instagram)', 'Copiar texto (Facebook)', 'Guardar las 5 imágenes', 'Ya lo publiqué', 'Ver en Mercado Libre']) {
      expect(t).toContain(label);
    }
    expect(t).not.toContain('$');
    expect(t).not.toMatch(/Revisando|Mismo precio|Bajó/);
    expect(html).not.toContain('blob:');
    expect(t).not.toMatch(AVOIDED);
    expect(vi.mocked(checkLivePrices)).not.toHaveBeenCalled();
    // renderToStaticMarkup no corre los efectos (ahí revisa en vivo la vista de bajas): se mira el código.
    const source = readFileSync(
      fileURLToPath(new URL('../../app/admin/historias/carrusel/populares/PopularCarouselView.tsx', import.meta.url)),
      'utf8'
    );
    expect(source).not.toMatch(/checkLivePrices|live-price-actions/);
  });
});

describe('/admin/historias/carrusel/populares', () => {
  const page = (over: Partial<PopularCarouselPage> = {}): PopularCarouselPage => ({
    carousel: carousel(),
    found: 3,
    ranked: 3,
    published: null,
    nextDay: null,
    ...over,
  });

  beforeAll(() => {
    vi.stubEnv('CRON_SECRET', SECRET);
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });
  beforeEach(() => {
    vi.mocked(readPopularCarouselPage).mockReset();
  });

  it('muestra el carrusel con la semana, los pasos y la regla, sin precios ni palabras que el sitio no usa', async () => {
    vi.mocked(readPopularCarouselPage).mockResolvedValue(page());
    const t = text(renderToStaticMarkup(await CarruselPopularesPage({ searchParams: Promise.resolve({}) })));
    expect(t).toContain('Carrusel lo más popular');
    expect(t).toContain('Lo más abierto del 22 al 28 de noviembre.');
    expect(t).toContain('Esta semana solo 3 productos cumplen las reglas: sale como Top 3');
    expect(t).toContain('con 2 clics o más');
    expect(t).toContain('nunca más de 2 por categoría');
    expect(t).toContain('Es el Top 5 real');
    expect(t).not.toContain('$');
    expect(t).not.toMatch(AVOIDED);
    expect(vi.mocked(readPopularCarouselPage).mock.calls[0][3]).toMatchObject({ force: false });
  });

  it('si no alcanza, lo dice; con el de esta semana publicado, lo muestra con su deshacer', async () => {
    vi.mocked(readPopularCarouselPage).mockResolvedValue(page({ carousel: null, found: 2, ranked: 2 }));
    expect(text(renderToStaticMarkup(await CarruselPopularesPage({})))).toContain('solo 2 productos cumplen las reglas y hacen falta al menos 3');

    vi.mocked(readPopularCarouselPage).mockResolvedValue(
      page({
        carousel: null,
        published: { postedAt: '2026-11-26T14:00:00.000Z', postIds: [1, 2, 3], items: [{ productId: 'a', name: 'Nintendo Switch 2', postedPrice: null, priceNow: 649_990 }] },
        nextDay: 20261203,
      })
    );
    const t = text(renderToStaticMarkup(await CarruselPopularesPage({})));
    expect(t).toContain('Ya publicaste el carrusel de esta semana');
    expect(t).toContain('El próximo se arma desde el jueves 03/12');
    expect(t).toContain('No lo publiqué: deshacer');
    // Sin precio: ni el de la marca ni el de ahora.
    expect(t).not.toContain('$');
  });

  it('con ?ver=proximo pide el de ahora igual', async () => {
    vi.mocked(readPopularCarouselPage).mockResolvedValue(page());
    await CarruselPopularesPage({ searchParams: Promise.resolve({ ver: 'proximo' }) });
    expect(vi.mocked(readPopularCarouselPage).mock.calls[0][3]).toMatchObject({ force: true });
  });

  it('si la lectura falla, lo dice', async () => {
    vi.mocked(readPopularCarouselPage).mockRejectedValue(new Error('No se pudo leer los clics: se cayó'));
    expect(text(renderToStaticMarkup(await CarruselPopularesPage({})))).toContain('No se pudo preparar el carrusel: No se pudo leer los clics: se cayó');
  });
});
