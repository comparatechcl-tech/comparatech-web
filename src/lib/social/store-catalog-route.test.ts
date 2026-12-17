import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedProduct } from '@/lib/awin-feed';

/**
 * La ruta pública de las historias de tiendas (/social/tienda/{tienda}/{código}/{archivo}):
 * sin firma no lee el catálogo, con otro precio no dibuja, y la foto se baja
 * solo de los servidores de cada marca.
 */

const SECRET = 'un-secreto-de-prueba-de-mas-de-32-caracteres';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const site = vi.hoisted(() => ({
  feedReads: 0,
  feedOk: true,
  products: [] as FeedProduct[],
  photo: null as string | null,
  photoCalls: [] as string[],
  drawn: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/social/store-catalog-stories', () => ({
  readCatalogFeed: vi.fn(async (store: string) => {
    site.feedReads++;
    return site.feedOk
      ? { ok: true, store, products: site.products, readAt: Date.now() }
      : { ok: false, store, error: 'Awin respondió 500', readAt: Date.now() };
  }),
}));
vi.mock('@/lib/content/store-photo', () => ({
  loadStorePhoto: vi.fn(async (url: string) => {
    site.photoCalls.push(url);
    return site.photo;
  }),
}));
vi.mock('@/lib/content/offer-template', async (original) => {
  const real = await original<typeof import('@/lib/content/offer-template')>();
  return {
    ...real,
    OfferTemplate: (props: Parameters<typeof real.OfferTemplate>[0]) => {
      site.drawn.push({ ...props, photo: props.photo ? 'foto' : null });
      return real.OfferTemplate(props);
    },
  };
});

import { NextRequest } from 'next/server';
import { GET } from '@/app/social/tienda/[store]/[id]/[file]/route';
import { catalogStoryKey, catalogStoryPath, type CatalogSnapshot } from '@/lib/social/store-catalog-url';
import { isJpeg } from '@/lib/content/jpeg';

const IMG = 'https://images.samsung.com/is/image/samsung/p6pim/cl/x/gallery/foto?$ORIGIN_PNG$';

function request(path: string) {
  const [, , , store, id, file] = path.split('?')[0].split('/');
  return GET(new NextRequest(`http://localhost${path}`), { params: Promise.resolve({ store, id, file }) });
}

let key: Buffer;
beforeAll(() => {
  vi.stubEnv('CRON_SECRET', SECRET);
  key = catalogStoryKey()!;
});
afterAll(() => {
  vi.unstubAllEnvs();
});

let seq = 0;
function setup(price = 1_069_990): CatalogSnapshot {
  seq++;
  const merchantId = `SM-S93${seq}/ZS`;
  site.products = [
    {
      store: 'samsung',
      merchantId,
      name: 'Galaxy S25 256GB - azul',
      price,
      oldPrice: null,
      inStock: true,
      url: 'https://www.samsung.com/cl/smartphones/galaxy-s25/buy/',
      sku: null,
      image: IMG,
      category: null,
    },
  ];
  const now = Math.floor(Date.now() / 1000);
  return { store: 'samsung', merchantId, price, checkedAt: now - 600, expiresAt: now + 86_400 };
}

beforeEach(() => {
  site.feedReads = 0;
  site.feedOk = true;
  site.photo = PNG;
  site.photoCalls = [];
  site.drawn = [];
});

describe('/social/tienda', () => {
  it('con la firma buena dibuja la historia en JPG, con el precio y la tienda, sin descuento ni envío', async () => {
    const s = setup();
    const res = await request(catalogStoryPath(s, key)!);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(isJpeg(new Uint8Array(await res.arrayBuffer()))).toBe(true);
    expect(site.photoCalls).toEqual([IMG]);
    const props = site.drawn[0] as { format: string; product: Record<string, unknown> };
    expect(props.format).toBe('story');
    expect(props.product).toMatchObject({
      name: 'Galaxy S25 256GB - azul',
      brand: 'Samsung',
      price: s.price,
      original_price: null,
      price_checked_at: new Date(s.checkedAt * 1000).toISOString(),
      offer_info: { store_name: 'Samsung' },
    });
  }, 30_000);

  it('firma mala: 403 sin leer el catálogo ni bajar la foto', async () => {
    const s = setup();
    const path = catalogStoryPath(s, key)!.replace(/[0-9a-f]{32}\.jpg$/, `${'0'.repeat(32)}.jpg`);
    const res = await request(path);
    expect(res.status).toBe(403);
    expect(site.feedReads).toBe(0);
    expect(site.photoCalls).toEqual([]);
  });

  it('dirección mal escrita o con parámetros: 404 sin leer el catálogo', async () => {
    const s = setup();
    expect((await request('/social/tienda/paris/QQ/1-2-3-abc.jpg')).status).toBe(404);
    expect((await request(`${catalogStoryPath(s, key)!}?x=1`)).status).toBe(404);
    expect(site.feedReads).toBe(0);
  });

  it('si el catálogo ya tiene otro precio: 404, sin dibujar una imagen con el precio viejo', async () => {
    const s = setup(1_069_990);
    site.products[0] = { ...site.products[0], price: 999_990 };
    const res = await request(catalogStoryPath(s, key)!);
    expect(res.status).toBe(404);
    expect(site.photoCalls).toEqual([]);
    expect(site.drawn).toEqual([]);
  });

  it('agotado o con una foto de otro servidor: 404 sin pedir la foto', async () => {
    let s = setup();
    site.products[0] = { ...site.products[0], inStock: false };
    expect((await request(catalogStoryPath(s, key)!)).status).toBe(404);
    s = setup();
    site.products[0] = { ...site.products[0], image: 'https://169.254.169.254/latest/meta-data' };
    expect((await request(catalogStoryPath(s, key)!)).status).toBe(404);
    expect(site.photoCalls).toEqual([]);
  });

  it('catálogo que no se pudo leer: 503', async () => {
    const s = setup();
    site.feedOk = false;
    expect((await request(catalogStoryPath(s, key)!)).status).toBe(503);
  });

  it('sin la foto: 502, no una historia con el marco vacío', async () => {
    const s = setup();
    site.photo = null;
    expect((await request(catalogStoryPath(s, key)!)).status).toBe(502);
  });
});

describe('loadStorePhoto', () => {
  // La de verdad: arriba se reemplaza por una de mentira para la ruta.
  let real: typeof import('@/lib/content/store-photo').loadStorePhoto;
  beforeAll(async () => {
    real = (await vi.importActual<typeof import('@/lib/content/store-photo')>('@/lib/content/store-photo')).loadStorePhoto;
  });

  it('no pide nada a un servidor que no es de la lista', async () => {
    const fetcher = vi.fn();
    expect(await real('https://evil.example/foto.png', fetcher)).toBeNull();
    expect(await real('http://images.samsung.com/foto.png', fetcher)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('no sigue una redirección hacia otro servidor', async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } }));
    expect(await real(IMG, fetcher)).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('rechaza lo que no es imagen y lo que pesa demasiado', async () => {
    const html = vi.fn(async () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }));
    expect(await real(IMG, html)).toBeNull();
    const big = vi.fn(async () => new Response('x', { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(7 * 1024 * 1024) } }));
    expect(await real(IMG, big)).toBeNull();
  });

  it('achica la foto y la entrega como JPG', async () => {
    const { default: sharp } = await import('sharp');
    const png = await sharp({ create: { width: 2000, height: 1500, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 0.5 } } }).png().toBuffer();
    const fetcher = vi.fn(async () => new Response(new Uint8Array(png), { status: 200, headers: { 'content-type': 'image/png' } }));
    const uri = await real(IMG, fetcher);
    expect(uri).toMatch(/^data:image\/jpeg;base64,/);
    const meta = await sharp(Buffer.from(uri!.split(',')[1], 'base64')).metadata();
    expect(meta.format).toBe('jpeg');
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(1000);
  });
});
