import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * "Subida en" de /admin/historias/tiendas (app/admin/historias/tiendas/actions)
 * contra una base de mentira: valida lo que llega, no anota dos veces el
 * mismo toque, y deshacer deja el producto libre otra vez. Las marcas van en
 * admin_audit_log; también el caché del catálogo (store-catalog-stories).
 */

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  failRead: false,
  inserts: 0,
  clock: 0,
}));
const auth = vi.hoisted(() => ({ requireAdmin: vi.fn(async () => 'cristopher') }));
const awin = vi.hoisted(() => ({ calls: 0, ok: true, failStore: null as string | null }));

const fakeAdmin = {
  from(table: string) {
    const filters: [string, unknown][] = [];
    let since: string | null = null;
    let insert: Row | null = null;
    const builder: Record<string, unknown> = {};
    builder.select = () => builder;
    builder.eq = (column: string, value: unknown) => {
      filters.push([column, value]);
      return builder;
    };
    builder.gte = (_column: string, value: string) => {
      since = value;
      return builder;
    };
    builder.order = () => builder;
    builder.insert = (values: Row) => {
      insert = values;
      return builder;
    };
    const result = () => {
      if (table !== 'admin_audit_log') return { data: null, error: { message: 'tabla equivocada' } };
      if (insert) {
        db.inserts++;
        db.rows.push({ at: new Date(Date.UTC(2026, 11, 17, 12, 0, db.clock++)).toISOString(), ...insert });
        return { data: null, error: null };
      }
      if (db.failRead) return { data: null, error: { message: 'caída' } };
      const hit = db.rows
        .filter((r) => filters.every(([c, v]) => r[c] === v) && (!since || String(r.at) >= since))
        .sort((a, b) => String(b.at).localeCompare(String(a.at)));
      return { data: hit, error: null };
    };
    builder.limit = async () => result();
    builder.then = (resolve: (v: unknown) => void) => resolve(result());
    return builder;
  },
};

vi.mock('@/lib/supabase/server', () => ({ getSupabaseAdmin: () => fakeAdmin }));
vi.mock('@/lib/admin-auth', () => auth);
vi.mock('@/lib/awin-feed-fetch', () => ({
  awinFeedConfigured: () => true,
  fetchAwinFeed: vi.fn(async (store: string) => {
    awin.calls++;
    return awin.ok && store !== awin.failStore
      ? {
          ok: true,
          rows: 1,
          products: [
            {
              store: 'xiaomi',
              merchantId: '78524',
              name: 'REDMI A7 Pro Negro 4G RAM 128G ROM',
              price: 149_990,
              oldPrice: null,
              inStock: true,
              url: 'https://www.mi.com/cl/product/redmi-a7-pro/',
              sku: '4223732848',
              image: 'https://i02.appmifile.com/a.png',
              category: 'Mobile Phones',
            },
          ],
        }
      : { ok: false, error: 'Awin respondió 500' };
  }),
}));

import { markStoreStory, undoStoreStory } from '@/app/admin/historias/tiendas/actions';
import { clearCatalogFeedCache, readCatalogFeed, readCatalogMarks, readCatalogStoriesPage } from '@/lib/social/store-catalog-stories';
import { catalogStoryKey } from '@/lib/social/store-catalog-url';

beforeEach(() => {
  db.rows = [];
  db.failRead = false;
  db.inserts = 0;
  db.clock = 0;
  awin.calls = 0;
  awin.ok = true;
  awin.failStore = null;
  auth.requireAdmin.mockClear();
  clearCatalogFeedCache();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-17T15:00:00Z'));
});

describe('markStoreStory / undoStoreStory', () => {
  it('rechaza tienda, código o red que no corresponden, sin escribir', async () => {
    expect(await markStoreStory('paris', '123', 'instagram')).toEqual({ ok: false, error: 'Tienda no válida' });
    expect(await markStoreStory('xiaomi', '../x', 'instagram')).toEqual({ ok: false, error: 'Producto no válido' });
    expect(await markStoreStory('xiaomi', '78524', 'facebook' as 'instagram')).toEqual({ ok: false, error: 'Red no válida' });
    expect(await undoStoreStory('samsung', '', 'tiktok')).toEqual({ ok: false, error: 'Producto no válido' });
    expect(db.inserts).toBe(0);
    expect(auth.requireAdmin).toHaveBeenCalled();
  });

  it('exige el admin antes que nada', async () => {
    auth.requireAdmin.mockRejectedValueOnce(new Error('No autorizado'));
    await expect(markStoreStory('xiaomi', '78524', 'instagram')).rejects.toThrow('No autorizado');
    expect(db.inserts).toBe(0);
  });

  it('anota la marca con la red y el precio; un segundo toque no anota de nuevo', async () => {
    expect(await markStoreStory('samsung', 'AJ050TXJ2KH/EA', 'instagram', 769_990)).toEqual({ ok: true });
    expect(await markStoreStory('samsung', 'AJ050TXJ2KH/EA', 'instagram', 769_990)).toEqual({ ok: true });
    expect(db.inserts).toBe(1);
    expect(db.rows[0]).toMatchObject({
      actor: 'cristopher',
      action: 'historia_tienda',
      target: 'samsung:AJ050TXJ2KH/EA',
      after: { red: 'instagram', estado: 'subida', precio: 769_990 },
    });
    // Otra red es otra marca.
    expect(await markStoreStory('samsung', 'AJ050TXJ2KH/EA', 'tiktok')).toEqual({ ok: true });
    expect(db.inserts).toBe(2);
  });

  it('guarda el nombre si el catálogo ya está leído, sin ir a buscarlo a Awin', async () => {
    await markStoreStory('xiaomi', '78524', 'instagram', 149_990);
    expect(awin.calls).toBe(0);
    expect((db.rows[0].after as Row).nombre).toBeUndefined();
    await readCatalogFeed('xiaomi');
    await markStoreStory('xiaomi', '78524', 'tiktok', 149_990);
    expect((db.rows[1].after as Row).nombre).toBe('REDMI A7 Pro Negro 4G RAM 128G ROM');
  });

  it('deshacer deja el producto libre; deshacer dos veces o algo no marcado no anota nada', async () => {
    await markStoreStory('xiaomi', '78524', 'instagram', 149_990);
    expect(await undoStoreStory('xiaomi', '78524', 'instagram')).toEqual({ ok: true });
    expect(await undoStoreStory('xiaomi', '78524', 'instagram')).toEqual({ ok: true });
    expect(await undoStoreStory('xiaomi', '99999', 'tiktok')).toEqual({ ok: true });
    expect(db.inserts).toBe(2);
    const read = await readCatalogMarks(fakeAdmin as never, new Date());
    expect(read.ok && read.marks.size).toBe(0);
    // Y se puede volver a marcar.
    await markStoreStory('xiaomi', '78524', 'instagram', 149_990);
    const again = await readCatalogMarks(fakeAdmin as never, new Date());
    expect(again.ok && [...again.marks.keys()]).toEqual(['xiaomi:78524']);
  });

  it('las marcas de hace más de 7 días ya no cuentan', async () => {
    await markStoreStory('xiaomi', '78524', 'instagram', 149_990);
    const read = await readCatalogMarks(fakeAdmin as never, new Date(Date.now() + 8 * 86_400_000));
    expect(read.ok && read.marks.size).toBe(0);
  });

  it('si no se puede leer lo anterior, anota igual', async () => {
    db.failRead = true;
    expect(await markStoreStory('xiaomi', '78524', 'instagram', 149_990)).toEqual({ ok: true });
    expect(db.inserts).toBe(1);
    const read = await readCatalogMarks(fakeAdmin as never, new Date());
    expect(read.ok).toBe(false);
  });
});

describe('readCatalogFeed', () => {
  it('guarda el catálogo una hora y lo vuelve a pedir después', async () => {
    const first = await readCatalogFeed('xiaomi');
    await readCatalogFeed('xiaomi');
    expect(awin.calls).toBe(1);
    expect(first.ok && first.readAt).toBe(Date.now());
    vi.setSystemTime(new Date(Date.now() + 61 * 60_000));
    await readCatalogFeed('xiaomi');
    expect(awin.calls).toBe(2);
  });

  it('una falla se guarda poco rato, no una hora', async () => {
    awin.ok = false;
    expect((await readCatalogFeed('samsung')).ok).toBe(false);
    await readCatalogFeed('samsung');
    expect(awin.calls).toBe(1);
    awin.ok = true;
    vi.setSystemTime(new Date(Date.now() + 3 * 60_000));
    expect((await readCatalogFeed('samsung')).ok).toBe(true);
    expect(awin.calls).toBe(2);
  });

  it('dos pedidos a la vez descargan una sola vez', async () => {
    await Promise.all([readCatalogFeed('xiaomi'), readCatalogFeed('xiaomi')]);
    expect(awin.calls).toBe(1);
  });
});

describe('readCatalogStoriesPage', () => {
  const key = catalogStoryKey({ CRON_SECRET: 'un-secreto-de-prueba-de-mas-de-32-caracteres' } as unknown as NodeJS.ProcessEnv)!;

  it('dice qué tienda no se pudo leer y arma las tarjetas de la otra, con imagen firmada y link de Awin', async () => {
    awin.failStore = 'samsung';
    const page = await readCatalogStoriesPage(fakeAdmin as never, key, new Date());
    expect(page.failed.map((f) => f.storeName)).toEqual(['Samsung']);
    expect(page.items).toHaveLength(1);
    const [card] = page.items;
    expect(card).toMatchObject({ target: 'xiaomi:78524', storeName: 'Xiaomi', price: 149_990, marks: {} });
    expect(card.image).toMatch(/^\/social\/tienda\/xiaomi\/[A-Za-z0-9_-]+\/149990-\d+-\d+-[0-9a-f]{32}\.jpg$/);
    expect(new URL(card.link).searchParams.get('ued')).toBe('https://www.mi.com/cl/product/redmi-a7-pro/?skupanel=1&gid=4223732848');
    expect(card.checkedLabel).toMatch(/^\d{2}\/\d{2} \d{2}:\d{2}$/);
  });

  it('lo marcado pasa a "Ya subidas" y deja de ofrecerse', async () => {
    await markStoreStory('xiaomi', '78524', 'instagram', 149_990);
    const page = await readCatalogStoriesPage(fakeAdmin as never, key, new Date());
    expect(page.items).toEqual([]);
    expect(page.posted.map((c) => [c.target, Object.keys(c.marks)])).toEqual([['xiaomi:78524', ['instagram']]]);
  });

  it('sin poder leer las marcas, la página sigue y lo avisa', async () => {
    db.failRead = true;
    const page = await readCatalogStoriesPage(fakeAdmin as never, key, new Date());
    expect(page.marksError).toBe('caída');
    expect(page.items).toHaveLength(1);
  });
});
