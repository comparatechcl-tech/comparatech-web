import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * /admin/historias/sin-precio: los toques (app/admin/historias/sin-precio/gestures)
 * con dobles del navegador y del servidor, y la página dibujada a HTML. Sin
 * revisión en vivo: Compartir y Guardar nunca se bloquean y nada se le
 * pregunta a Mercado Libre; ninguna tarjeta dice un precio.
 */

vi.mock('@/lib/supabase/server', () => ({ getSupabaseAdmin: () => ({ servicio: true }) }));
// lib/settings usa cache() de React, que solo existe dentro de Next.
vi.mock('@/lib/settings', () => ({ readAffiliateSettings: vi.fn() }));
vi.mock('@/lib/social/no-price-stories', async (original) => ({
  ...(await original<typeof import('@/lib/social/no-price-stories')>()),
  readNoPriceStoryPicks: vi.fn(),
  readPostedNoPriceStories: vi.fn(),
}));
// La revisión en vivo de Historias no se usa aquí: si alguien la llama, el test lo ve.
vi.mock('@/app/admin/live-price-actions', () => ({ checkLivePrices: vi.fn() }));
vi.mock('@/app/admin/historias/actions', () => ({
  markNoPriceStoryPublished: vi.fn(),
  undoStoryPublished: vi.fn(),
  markStoryPublished: vi.fn(),
}));

import HistoriasSinPrecioPage from '@/app/admin/historias/sin-precio/page';
import { NoPriceCard, NoPriceStoryList } from '@/app/admin/historias/sin-precio/NoPriceStoryList';
import { weekClicksLabel } from '@/lib/format';
import { createNoPriceStoryGestures, type NoPriceActions } from '@/app/admin/historias/sin-precio/gestures';
import { COPY_ERROR, SHARE_ERROR, busyKey, type Note } from '@/app/admin/historias/gestures';
import { checkLivePrices } from '@/app/admin/live-price-actions';
import { readNoPriceStoryPicks, readPostedNoPriceStories, type NoPriceStoryItem, type PostedNoPriceStory } from '@/lib/social/no-price-stories';

const T0 = new Date('2026-11-28T15:00:00Z').getTime();

let seq = 0;
function item(over: Partial<NoPriceStoryItem> = {}): NoPriceStoryItem {
  seq++;
  const id = `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
  return {
    id,
    slug: `producto-${seq}`,
    name: `Consola Nintendo Switch ${seq}`,
    brand: 'Nintendo',
    clicks: 12,
    image: `/social/pieza/${id}/sinprecio-0-0-0-0-1800000000-${'a'.repeat(32)}.jpg`,
    link: `https://www.mercadolibre.cl/p/MLC${seq}?matt_word=comparatech`,
    fileName: `comparatech-producto-${seq}-historia-sin-precio.jpg`,
    mlUrl: `https://www.mercadolibre.cl/p/MLC${seq}`,
    ...over,
  };
}

function posted(over: Partial<PostedNoPriceStory> = {}): PostedNoPriceStory {
  return { ...item({ clicks: null }), postId: 77, postedAt: new Date(T0 - 3_600_000).toISOString(), marks: { instagram: 77 }, onSale: true, ...over };
}

function setup(opts: { files?: Map<string, File>; share?: () => Promise<void>; writeText?: () => Promise<void>; mark?: NoPriceActions['mark'] } = {}) {
  let now = T0;
  const calls: string[] = [];
  const env = {
    share: vi.fn(opts.share ?? (async (_data: { files: File[] }) => void calls.push('share'))),
    writeText: vi.fn(opts.writeText ?? (async (_text: string) => void calls.push('writeText'))),
    now: () => now,
    later: vi.fn((_run: () => void, _ms: number) => {}),
  };
  const actions = {
    mark: vi.fn(opts.mark ?? (async (_id: string, _network?: string) => ({ ok: true as const, postId: 501 }))),
    undo: vi.fn(async (_postId: number) => ({ ok: true as const })),
  };
  const notes: Record<string, Note | null> = {};
  const jobs: Promise<void>[] = [];
  const ui = {
    note: vi.fn((key: string, note: Note | null) => {
      notes[key] = note;
    }),
    copied: vi.fn(),
    busy: vi.fn(),
    marked: vi.fn(),
    run: vi.fn((job: () => Promise<void>) => {
      jobs.push(job());
    }),
  };
  const gestures = createNoPriceStoryGestures(env, actions as unknown as NoPriceActions, ui, { fileOf: (image) => opts.files?.get(image) });
  return {
    gestures,
    env,
    actions,
    ui,
    notes,
    calls,
    settle: () => Promise.all(jobs),
    advance: (ms: number) => {
      now += ms;
    },
  };
}

function withFile(story: NoPriceStoryItem) {
  const file = new File(['jpg'], story.fileName, { type: 'image/jpeg' });
  return { file, files: new Map([[story.image, file]]) };
}

describe('los toques de las historias sin precio', () => {
  it('Compartir abre la hoja dentro del mismo toque, con el link copiado, sin revisar nada antes', () => {
    const story = item();
    const { file, files } = withFile(story);
    const t = setup({ files });
    t.gestures.share(story.id, story);
    expect(t.env.share).toHaveBeenCalledWith({ files: [file] });
    expect(t.env.writeText).toHaveBeenCalledWith(story.link);
    expect(t.calls).toEqual(['writeText', 'share']);
    expect(vi.mocked(checkLivePrices)).not.toHaveBeenCalled();
  });

  it('un doble toque no pide Compartir dos veces, y sin la imagen lista no hace nada', () => {
    const story = item();
    const t = setup(withFile(story));
    t.gestures.share(story.id, story);
    t.advance(500);
    t.gestures.share(story.id, story);
    expect(t.env.share).toHaveBeenCalledTimes(1);
    t.advance(2000);
    t.gestures.share(story.id, story);
    expect(t.env.share).toHaveBeenCalledTimes(2);

    const empty = setup();
    empty.gestures.share(story.id, story);
    expect(empty.env.share).not.toHaveBeenCalled();
  });

  it('si Compartir falla lo dice; cerrar la hoja no es un error', async () => {
    const story = item();
    const failing = setup({ ...withFile(story), share: async () => Promise.reject(new Error('no')) });
    failing.gestures.share(story.id, story);
    await new Promise((resolve) => setImmediate(resolve));
    expect(failing.notes[story.id]).toEqual({ tone: 'error', text: SHARE_ERROR });

    const closed = setup({ ...withFile(story), share: async () => Promise.reject(Object.assign(new Error('x'), { name: 'AbortError' })) });
    closed.gestures.share(story.id, story);
    await new Promise((resolve) => setImmediate(resolve));
    expect(closed.notes[story.id]).toBeUndefined();
  });

  it('si el teléfono no deja copiar, dice cómo copiar a mano', async () => {
    const story = item();
    const t = setup({ writeText: async () => Promise.reject(new Error('no')) });
    await t.gestures.copyLink(story.id, story);
    expect(t.notes[story.id]).toEqual({ tone: 'error', text: COPY_ERROR });
  });

  it('marcar manda solo el producto y la red (ningún precio), y un segundo toque seguido no deshace', async () => {
    const story = item();
    const t = setup();
    t.gestures.toggle(story.id, story, 'instagram', undefined);
    await t.settle();
    expect(t.actions.mark).toHaveBeenCalledWith(story.id, 'instagram');
    expect(t.ui.busy).toHaveBeenCalledWith(busyKey(story.id, 'instagram'));
    expect(t.ui.marked).toHaveBeenCalledWith(story, 'instagram', 501);
    t.gestures.toggle(story.id, story, 'instagram', 501);
    expect(t.actions.undo).not.toHaveBeenCalled();
    t.advance(1500);
    t.gestures.toggle(story.id, story, 'instagram', 501);
    await t.settle();
    expect(t.actions.undo).toHaveBeenCalledWith(501);
    expect(t.ui.marked).toHaveBeenLastCalledWith(story, 'instagram', null);
  });

  it('si la acción no marca, la tarjeta dice por qué', async () => {
    const story = item();
    const t = setup({ mark: async () => ({ ok: false as const, error: 'Ese producto ya no está a la venta en el sitio.' }) });
    t.gestures.toggle(story.id, story, 'tiktok', undefined);
    await t.settle();
    expect(t.notes[story.id]).toEqual({ tone: 'error', text: 'Ese producto ya no está a la venta en el sitio.' });
    expect(t.ui.marked).not.toHaveBeenCalled();
  });
});

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/\s+/g, ' ');
/** Palabras que el sitio no usa en nada que se lea. */
const AVOIDED = /recomendad|verificad|publicidad|comisi|mejor precio|m[aá]s barat|imperdible|ofert[oó]n|solo hoy|[uú]ltimas unidades|antes \$|rebajad|precio normal|ahorra|varias veces al d[ií]a/i;

describe('la tarjeta', () => {
  const gestures = { share: vi.fn(), copyLink: vi.fn(async () => {}), toggle: vi.fn() };
  const render = (props: Partial<Parameters<typeof NoPriceCard>[0]> = {}) =>
    renderToStaticMarkup(
      <ul>
        <NoPriceCard
          item={item()}
          kind="offer"
          cardKey="k"
          fileState="lista"
          canShare
          copied={null}
          busy={null}
          note={undefined}
          marks={{}}
          gestures={gestures}
          {...props}
        />
      </ul>
    );

  it('dice la marca, el nombre y los clics de la semana, con sus botones, y nunca un precio', () => {
    const html = render();
    const t = text(html);
    expect(t).toContain('Nintendo');
    expect(t).toContain('12 clics esta semana');
    for (const label of ['Compartir', 'Copiar link', 'Guardar imagen', 'Ver en Mercado Libre', 'Instagram y Facebook', 'TikTok']) expect(t).toContain(label);
    expect(t).not.toContain('$');
    expect(t).not.toMatch(/Revisando|Mismo precio/);
    expect(html).toContain('download="comparatech-producto-');
    // La ficha limpia, sin el link de afiliado.
    expect(html).toMatch(/href="https:\/\/www\.mercadolibre\.cl\/p\/MLC\d+" target="_blank"/);
    expect(t).not.toMatch(AVOIDED);
  });

  it('una ya subida que ya no se vende pide borrarla, sin imagen ni Compartir', () => {
    const t = text(render({ item: posted({ onSale: false }), kind: 'posted', marks: { instagram: 77 } }));
    expect(t).toContain('Ya no está a la venta en el sitio: borra esta historia');
    expect(t).not.toContain('Compartir');
    expect(t).not.toContain('clics esta semana');
  });

  it('"1 clic" en singular', () => {
    expect(weekClicksLabel(1)).toBe('1 clic esta semana');
    expect(weekClicksLabel(1200)).toBe('1.200 clics esta semana');
  });

  it('la lista no revisa precios en vivo', () => {
    renderToStaticMarkup(<NoPriceStoryList items={[item(), item()]} posted={[posted()]} />);
    expect(vi.mocked(checkLivePrices)).not.toHaveBeenCalled();
    // renderToStaticMarkup no corre los efectos, que es donde la lista con precio revisa en vivo: se mira
    // además que esta lista no traiga esa revisión.
    const source = readFileSync(fileURLToPath(new URL('../../app/admin/historias/sin-precio/NoPriceStoryList.tsx', import.meta.url)), 'utf8');
    expect(source).not.toMatch(/checkLivePrices|live-price-actions/);
  });
});

describe('la página', () => {
  beforeAll(() => {
    vi.stubEnv('CRON_SECRET', 'un-secreto-de-prueba-de-mas-de-32-caracteres');
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });
  beforeEach(() => {
    vi.mocked(readNoPriceStoryPicks).mockReset();
    vi.mocked(readPostedNoPriceStories).mockReset();
    vi.mocked(readPostedNoPriceStories).mockResolvedValue([]);
  });

  it('explica los pasos y la regla con los días de la semana, sin palabras que el sitio no usa', async () => {
    vi.mocked(readNoPriceStoryPicks).mockResolvedValue({ items: [item(), item()], rangeLabel: 'del 22 al 28 de noviembre', ranked: 5 });
    const t = text(renderToStaticMarkup(await HistoriasSinPrecioPage()));
    expect(t).toContain('Historias sin precio');
    expect(t).toContain('"¿A cuánto está hoy?"');
    expect(t).toContain('Ver precio de hoy');
    expect(t).toContain('del 22 al 28 de noviembre');
    expect(t).toContain('2 clics o más, un color por modelo');
    expect(t).toContain('nunca más de 2 por categoría');
    expect(t).toContain('revisado en las últimas 6 horas');
    expect(t).toContain('en los últimos 14 días');
    expect(t).not.toContain('$');
    // Como en Historias: "Antes de empezar" no habla de un precio, así que acá se mira "antes $" y no "antes".
    expect(t).not.toMatch(AVOIDED);
  });

  it('sin nada que proponer, dice por qué', async () => {
    vi.mocked(readNoPriceStoryPicks).mockResolvedValue({ items: [], rangeLabel: 'del 22 al 28 de noviembre', ranked: 0 });
    expect(text(renderToStaticMarkup(await HistoriasSinPrecioPage()))).toContain('ningún producto se abrió en Mercado Libre 2 veces o más esta semana');
    vi.mocked(readNoPriceStoryPicks).mockResolvedValue({ items: [], rangeLabel: 'del 22 al 28 de noviembre', ranked: 4 });
    expect(text(renderToStaticMarkup(await HistoriasSinPrecioPage()))).toContain('ya salió como historia sin precio en los últimos 14 días');
  });

  it('si la lectura falla, lo dice', async () => {
    vi.mocked(readNoPriceStoryPicks).mockRejectedValue(new Error('No se pudo leer los clics: se cayó'));
    expect(text(renderToStaticMarkup(await HistoriasSinPrecioPage()))).toContain('No se pudieron preparar las historias: No se pudo leer los clics: se cayó');
  });
});
