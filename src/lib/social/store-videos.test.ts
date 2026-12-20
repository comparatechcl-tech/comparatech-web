import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/settings', () => ({ readAffiliateSettings: vi.fn() }));
vi.mock('@/lib/queries/price-history', () => ({ getPriceStatsMany: vi.fn() }));

import { planItemProblem } from '../../../scripts/reels/plan.mjs';
import type { FeedProduct } from '@/lib/awin-feed';
import { catalogTarget, foldCatalogMarks } from './store-catalog';
import { isStoreVideoId, storeVideoId } from './store-video-id';
import { STORE_VIDEO_RULES, isVideoNetwork, pickStoreVideos, readyStoreVideos, storeVideoFeed, storeVideoTexts } from './store-videos';
import { listStoreVideos, type StoredVideo } from './videos';

/** Videos de tiendas (/admin/videos/tiendas): qué se arma, qué se muestra y que no se mezclen con los del sitio. */

const DATE = '2026-12-20';
const NOW = new Date('2026-12-20T15:00:00Z');
const READ_AT = NOW.getTime() - 60_000;

let seq = 0;
function samsung(name: string, price: number, extra: Partial<FeedProduct> = {}): FeedProduct {
  seq++;
  return {
    store: 'samsung',
    merchantId: `SM-${seq}/ZS`,
    name,
    price,
    oldPrice: price + 100_000,
    inStock: true,
    url: `https://www.samsung.com/cl/smartphones/producto-${seq}/`,
    sku: null,
    image: 'https://images.samsung.com/is/image/a?$ORIGIN_PNG$',
    category: null,
    ...extra,
  };
}
const feedOf = (...products: FeedProduct[]) => [storeVideoFeed({ store: 'samsung', products, readAt: READ_AT })];
const stored = (file: string, extra: Partial<StoredVideo> = {}): StoredVideo => {
  const [, date, productId, price, template, fingerprint] = /^([\d-]{10})\/(.{36})-(\d+)-([a-z]+)-(.{8})$/.exec(file)!;
  return { date, productId, price: Number(price), template, fingerprint, file, renderedAt: NOW.toISOString(), silent: true, ...extra };
};

describe('storeVideoId', () => {
  it('es siempre el mismo, con forma de UUID, y se distingue de los del sitio', () => {
    const id = storeVideoId('samsung:AJ050TXJ2KH/EA');
    expect(storeVideoId('samsung:AJ050TXJ2KH/EA')).toBe(id);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(isStoreVideoId(id)).toBe(true);
    expect(isStoreVideoId('0b7e1f52-6c1d-4a8e-9d3b-2f1a5c7e8d90')).toBe(false);
  });
});

describe('pickStoreVideos', () => {
  const ultraA = samsung('Galaxy S26 - violeta cobalto', 1_209_990);
  const ultraB = samsung('Samsung Galaxy S26 1TB in Azul Cielo (Unlocked)(SM-S948BLBULTL)', 1_309_990);

  it('uno por modelo aunque la tienda lo nombre distinto, con el nombre limpio y un archivo que el armador acepta', () => {
    const picks = pickStoreVideos(feedOf(ultraB, ultraA), new Set(), [], DATE);
    expect(picks).toHaveLength(1);
    expect(picks[0].item.merchantId).toBe(ultraA.merchantId);
    expect(picks[0].claims).toMatchObject({ nombre_corto: 'Samsung Galaxy S26', precio_lista: null, descuento: 0, baja_historial: null, tienda: 'Samsung' });
    expect(
      planItemProblem({ id: picks[0].id, precio: picks[0].item.price, plantilla: picks[0].template, archivo: picks[0].file, ya_existe: false })
    ).toBeNull();
  });

  it('un modelo ya subido no vuelve, tampoco en otro color o capacidad', () => {
    expect(pickStoreVideos(feedOf(ultraA, ultraB), new Set([catalogTarget('samsung', ultraB.merchantId)]), [], DATE)).toEqual([]);
  });

  it('respeta el tope de precio y uno por tipo de producto', () => {
    const picks = pickStoreVideos(
      feedOf(
        samsung('Galaxy Z Fold8 - negro', STORE_VIDEO_RULES.maxPrice + 1),
        samsung('Galaxy A57 5G - awesome blue', 449_990),
        samsung('Galaxy A37 5G - awesome blue', 349_990),
        samsung('Galaxy Tab S11 - gris', 799_990)
      ),
      new Set(),
      [],
      DATE
    );
    expect(picks.map((p) => p.claims.nombre_corto)).toEqual(['Samsung Galaxy Tab S11', 'Samsung Galaxy A57 5G']);
  });

  it('reconoce lo que ya está armado hoy; lo de ayer se arma de nuevo', () => {
    const [pick] = pickStoreVideos(feedOf(ultraA), new Set(), [], DATE);
    expect(pickStoreVideos(feedOf(ultraA), new Set(), [stored(pick.file)], DATE)[0].exists).toBe(true);
    expect(pickStoreVideos(feedOf(ultraA), new Set(), [stored(pick.file.replace(DATE, '2026-12-19'))], DATE)[0].exists).toBe(false);
  });
});

describe('readyStoreVideos', () => {
  const item = samsung('Galaxy A57 5G - awesome blue', 449_990);
  const file = pickStoreVideos(feedOf(item), new Set(), [], DATE)[0].file;

  it('muestra el video con su link de Awin, la copia sin música y las marcas de cada red', () => {
    const marks = foldCatalogMarks(
      [{ at: '2026-12-20T14:00:00Z', target: catalogTarget('samsung', item.merchantId), after: { red: 'youtube', estado: 'subida', precio: 449_990 } }],
      isVideoNetwork
    );
    const [card] = readyStoreVideos(feedOf(item), marks, [stored(file)], NOW);
    expect(card).toMatchObject({ name: 'Samsung Galaxy A57 5G', price: 449_990, storeName: 'Samsung' });
    expect(card.link).toContain('awin1.com');
    expect(card.silentUrl).toMatch(/-sin-musica\.mp4$/);
    expect(Object.keys(card.marks)).toEqual(['youtube']);
  });

  it('no muestra un video con otro precio, agotado o que salió del catálogo', () => {
    expect(readyStoreVideos(feedOf({ ...item, price: 459_990 }), new Map(), [stored(file)], NOW)).toEqual([]);
    expect(readyStoreVideos(feedOf({ ...item, inStock: false }), new Map(), [stored(file)], NOW)).toEqual([]);
    expect(readyStoreVideos(feedOf(), new Map(), [stored(file)], NOW)).toEqual([]);
  });
});

describe('storeVideoTexts', () => {
  it('dice la tienda y manda a buscarlo en el sitio, sin link del perfil ni descuento', () => {
    const [feed] = feedOf(samsung('Galaxy A57 5G - awesome blue', 449_990));
    const texts = storeVideoTexts(feed.products[0], READ_AT, NOW);
    expect(texts.instagram).toContain('Samsung Galaxy A57 5G a $449.990 en Samsung');
    expect(texts.instagram).toContain('búscalo en comparatech.cl');
    expect(Object.values(texts).join('\n')).not.toMatch(/bio|perfil|descuento|Mercado Libre/i);
  });
});

describe('el almacén', () => {
  it('los videos de tiendas salen solo en su lista', async () => {
    const mine = `${storeVideoId('samsung:X1')}-1000-impacto-0123abcd`;
    const site = '0b7e1f52-6c1d-4a8e-9d3b-2f1a5c7e8d90-1000-impacto-0123abcd';
    const data = [mine, site].flatMap((name) => [{ name: `${name}.mp4` }, { name: `${name}.jpg` }]);
    const admin = { storage: { from: () => ({ list: async () => ({ data, error: null }) }) } };
    expect((await listStoreVideos(admin as never, DATE)).map((v) => v.file)).toEqual([`${DATE}/${mine}`]);
  });
});
