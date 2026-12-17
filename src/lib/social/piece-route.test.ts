import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * La ruta pública de las piezas de un producto (/social/pieza/{id}/{archivo}),
 * con la historia: sin firma no toca la base y no dibuja lo que ya no se vende.
 */

const SECRET = 'un-secreto-de-prueba-de-mas-de-32-caracteres';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const site = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  queries: 0,
  photo: null as string | null,
  drawn: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/supabase/client', () => ({
  getSupabase: () => ({
    from: () => {
      site.queries++;
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = () => builder;
      builder.maybeSingle = async () => ({ data: site.row, error: null });
      return builder;
    },
  }),
}));
vi.mock('@/lib/content/og-template', async (original) => {
  const real = await original<typeof import('@/lib/content/og-template')>();
  return {
    ...real,
    loadPhoto: vi.fn(async () => site.photo),
    // El dibujo de verdad, anotando con qué se pidió.
    ProductOgTemplate: (props: Parameters<typeof real.ProductOgTemplate>[0]) => {
      site.drawn.push({ ...props, photo: props.photo ? 'foto' : null });
      return real.ProductOgTemplate(props);
    },
  };
});

import { NextRequest } from 'next/server';
import { GET } from '@/app/social/pieza/[productId]/[file]/route';
import { pieceKey, piecePath, snapshotOf } from '@/lib/social/piece-url';
import { isJpeg } from '@/lib/content/jpeg';

const ID = '00000000-0000-4000-8000-0000000000b1';

function request(path: string) {
  const [, , , productId, file] = path.split('?')[0].split('/');
  return GET(new NextRequest(`http://localhost${path}`), { params: Promise.resolve({ productId, file }) });
}

let key: Buffer;

beforeAll(() => {
  vi.stubEnv('CRON_SECRET', SECRET);
  key = pieceKey()!;
});
afterAll(() => {
  vi.unstubAllEnvs();
});
beforeEach(() => {
  site.row = { name: 'Parlante JBL Go 4', brand: 'JBL', image_url: 'https://http2.mlstatic.com/D_NQ_NP_1-O.webp', is_active: true, ml_domain_id: null, specs: null };
  site.queries = 0;
  site.photo = PNG;
  site.drawn = [];
});

/** Una historia con precio revisado hace 10 minutos; `expiresAt` cambia la dirección (la anterior queda guardada). */
function storySnapshot(expiresAt?: number) {
  const s = snapshotOf(
    { id: ID, price: 49_990, original_price: 59_990, price_checked_at: new Date(Date.now() - 600_000).toISOString() },
    'story',
    new Date(Date.now() + 1000)
  );
  return expiresAt ? { ...s, expiresAt } : s;
}

describe('/social/pieza con la historia', () => {
  it('dibuja la historia en JPG, con el precio y el lugar del sticker libre', async () => {
    const res = await request(piecePath(storySnapshot(), key)!);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=600');
    expect(isJpeg(new Uint8Array(await res.arrayBuffer()))).toBe(true);
    expect(site.drawn).toHaveLength(1);
    expect(site.drawn[0]).toMatchObject({ format: 'story', linkInProfile: false, photo: 'foto' });
    expect(site.drawn[0].product).toMatchObject({ price: 49_990, original_price: 59_990 });
  }, 30_000);

  it('sin firma válida, o con otro precio colado en la dirección, responde sin tocar la base', async () => {
    const path = piecePath(storySnapshot(Math.floor(Date.now() / 1000) + 7100), key)!;
    expect((await request(path.replace(/-[0-9a-f]{32}\.jpg$/, `-${'0'.repeat(32)}.jpg`))).status).toBe(403);
    expect((await request(path.replace('/story-49990-', '/story-9990-'))).status).toBe(403);
    expect((await request(`${path}?x=1`)).status).toBe(404);
    expect(site.queries).toBe(0);
  });

  it('una dirección "sinprecio" (formato que ya no existe) no se dibuja', async () => {
    const path = piecePath(storySnapshot(), key)!.replace('/story-', '/sinprecio-');
    expect((await request(path)).status).toBe(404);
    expect(site.queries).toBe(0);
  });

  it('lo que ya no está a la venta no se dibuja', async () => {
    site.row = { ...site.row, is_active: false };
    const res = await request(piecePath(storySnapshot(Math.floor(Date.now() / 1000) + 7200), key)!);
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(site.drawn).toHaveLength(0);
  });

  it('sin la foto del producto no publica una historia con el marco vacío', async () => {
    site.photo = null;
    expect((await request(piecePath(storySnapshot(Math.floor(Date.now() / 1000) + 7300), key)!)).status).toBe(502);
    expect(site.drawn).toHaveLength(0);
  });
});
