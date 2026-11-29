import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/*
 * ?probar=<ficha> de /api/cron/tiendas: a una tienda cuyo precio no se lee
 * de la ficha (Samsung y Xiaomi por sus términos, AliExpress por su conexión
 * oficial) no se le pide nada, ni siquiera el robots.txt.
 */

vi.mock('@/lib/cron-auth', () => ({ isCronAuthorized: () => true }));
vi.mock('@/lib/supabase/server', () => ({ getSupabaseAdmin: () => ({}) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/store-reader', () => ({
  readRobots: vi.fn(async () => ({ ok: true, txt: '' })),
  readStorePrice: vi.fn(async () => ({ ok: false, reason: 'error', detail: 'x' })),
}));

import { readRobots, readStorePrice } from '@/lib/store-reader';
import { clearStoreReadCache, readFicha } from '@/lib/store-read-cache';
import { getStore } from '@/lib/stores';
import { GET } from '@/app/api/cron/tiendas/route';

const probe = (url: string) => new NextRequest(`https://www.comparatech.cl/api/cron/tiendas?probar=${encodeURIComponent(url)}`);

beforeEach(() => {
  clearStoreReadCache();
  vi.mocked(readRobots).mockClear();
  vi.mocked(readStorePrice).mockClear();
});

describe('probar una ficha desde el cron', () => {
  it('a Samsung, Xiaomi y AliExpress no les pide nada', async () => {
    for (const url of [
      'https://www.samsung.com/cl/smartphones/galaxy-s26/buy/',
      'https://www.mi.com/cl/product/xiaomi-15/',
      'https://www.aliexpress.com/item/1005001234567890.html',
    ]) {
      const res = await GET(probe(url));
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.ok).toBe(false);
      if (body.motivo !== 'no_es_tienda') expect(body.motivo).toBe('no_se_lee');
    }
    expect(readRobots).not.toHaveBeenCalled();
    expect(readStorePrice).not.toHaveBeenCalled();
  });

  it('a una tienda legible sí le pide, con las reglas de siempre', async () => {
    await GET(probe('https://www.paris.cl/consola-nintendo-switch-2-negro-MK3LFN4PP4.html'));
    expect(readRobots).toHaveBeenCalledTimes(1);
    expect(readStorePrice).toHaveBeenCalledTimes(1);
  });
});

describe('readFicha', () => {
  it('a una tienda cuyo precio no se lee de la ficha no le pide nada, ni el robots.txt', async () => {
    for (const key of ['samsung', 'xiaomi', 'aliexpress']) {
      const store = getStore(key)!;
      await expect(readFicha(`https://${store.hosts[0]}/cl/algo`, store, null, true)).resolves.toMatchObject({ ok: false, reason: 'no_se_lee' });
    }
    expect(readRobots).not.toHaveBeenCalled();
    expect(readStorePrice).not.toHaveBeenCalled();
  });
});
