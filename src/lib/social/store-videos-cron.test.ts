import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ getSupabaseAdmin: () => ({}) }));
vi.mock('@/lib/cron-auth', () => ({ isCronAuthorized: () => true }));
vi.mock('@/lib/runtime-env', () => ({ isProductionRuntime: () => true }));
vi.mock('@/lib/social/store-videos', () => ({ pendingStoreVideos: vi.fn() }));
vi.mock('@/lib/video-dispatch', () => ({ dispatchVideoBuild: vi.fn(), videoDispatchToken: () => 'llave-de-prueba' }));
vi.mock('@/lib/cron-runs', () => ({ startCronRun: vi.fn() }));
vi.mock('@/lib/video-build', () => ({
  MAX_REQUESTS: 3,
  VIDEOS_JOB: 'videos',
  STORE_VIDEOS_JOB: 'videos_tiendas',
  recentBuildRequests: vi.fn(),
  requestVideoBuild: vi.fn(),
}));

import { NextRequest } from 'next/server';
import { GET } from '@/app/api/cron/videos/route';
import { startCronRun } from '@/lib/cron-runs';
import { recentBuildRequests, requestVideoBuild } from '@/lib/video-build';
import { dispatchVideoBuild } from '@/lib/video-dispatch';
import { pendingStoreVideos } from './store-videos';

/** El pedido automático de los videos de tiendas: solo cuando no falta ninguno de los del día. */

const call = () => GET(new NextRequest('https://www.comparatech.cl/api/cron/videos'));
const jobs = () => vi.mocked(startCronRun).mock.calls.map(([, job]) => job);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(startCronRun).mockResolvedValue({ finish: vi.fn() } as never);
  vi.mocked(requestVideoBuild).mockResolvedValue({ ok: true, pedido: false, motivo: 'nada_por_armar' } as never);
  vi.mocked(recentBuildRequests).mockResolvedValue(0);
  vi.mocked(pendingStoreVideos).mockResolvedValue(6);
  vi.mocked(dispatchVideoBuild).mockResolvedValue({ ok: true } as never);
});

describe('/api/cron/videos y los videos de tiendas', () => {
  it('los pide cuando no falta ninguno de los del día', async () => {
    expect((await call()).status).toBe(200);
    expect(dispatchVideoBuild).toHaveBeenCalledTimes(1);
    expect(jobs()).toContain('videos_tiendas');
  });

  it('no los pide si ya los pidió hace poco, si no falta ninguno o si hay videos del día por armar', async () => {
    vi.mocked(recentBuildRequests).mockImplementation(async (_admin, _now, job) => (job === 'videos_tiendas' ? 1 : 0));
    await call();
    vi.mocked(recentBuildRequests).mockResolvedValue(0);
    vi.mocked(pendingStoreVideos).mockResolvedValue(0);
    await call();
    vi.mocked(pendingStoreVideos).mockResolvedValue(6);
    vi.mocked(requestVideoBuild).mockResolvedValue({ ok: true, pedido: true, motivo: 'pedido' } as never);
    await call();
    expect(dispatchVideoBuild).not.toHaveBeenCalled();
    expect(jobs()).not.toContain('videos_tiendas');
  });

  it('si falla la lectura de las tiendas, la pasada del día responde igual', async () => {
    vi.mocked(pendingStoreVideos).mockRejectedValue(new Error('sin catálogo'));
    expect((await call()).status).toBe(200);
  });
});
