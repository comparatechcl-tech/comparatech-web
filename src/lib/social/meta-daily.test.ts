import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveCheck } from './live-price';
import type { ReadyVideo, VideoBoard } from './videos';

/**
 * La publicación diaria automática de un reel en Instagram y Facebook
 * (lib/social/meta-daily), con la base, Meta y Mercado Libre de mentira.
 * Lo que importa: a lo más uno por día, solo un video que cumple las reglas
 * y con el precio confirmado, Instagram se termina en la segunda pasada, y
 * el token nunca queda escrito.
 */

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  cache: <T,>(fn: T) => fn,
}));

const TOKEN = 'EAA' + 'P'.repeat(90);
const store = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  posts: [] as Record<string, unknown>[],
  events: [] as unknown[],
}));

vi.mock('@/lib/admin-audit', () => ({ logAdminEvent: vi.fn(async (_a: unknown, e: unknown) => void store.events.push(e)) }));

function fakeAdmin() {
  return {
    from(table: string) {
      let key = '';
      const q = {
        select: () => q,
        eq: (_c: string, v: string) => {
          key = v;
          return q;
        },
        maybeSingle: async () => ({ data: key in store.settings ? { value: store.settings[key] } : null, error: null }),
        upsert: async (row: { key: string; value: unknown }) => {
          store.settings[row.key] = JSON.parse(JSON.stringify(row.value));
          return { error: null };
        },
        insert: async (row: Record<string, unknown>) => {
          if (table === 'social_posts') store.posts.push(row);
          return { error: null };
        },
      };
      return q;
    },
  } as never;
}

function video(id: string, over: Partial<ReadyVideo> = {}): ReadyVideo {
  return {
    id,
    slug: id,
    name: `Producto ${id}`,
    brand: 'Marca',
    price: 100_000,
    listPrice: 120_000,
    discount: 17,
    checkedAt: '2026-10-25T12:00:00.000Z',
    template: 'estudio',
    videoUrl: `https://x.supabase.co/storage/v1/object/public/reels/2026-10-25/${id}.mp4`,
    silentUrl: null,
    coverUrl: `https://x.supabase.co/storage/v1/object/public/reels/2026-10-25/${id}.jpg`,
    fileName: `${id}.mp4`,
    renderedAt: null,
    points: 50,
    reason: 'Audífonos con 17% de descuento',
    link: 'https://meli.la/x',
    texts: { instagram: `IG ${id}`, tiktok: 't', facebook: `FB ${id}`, youtubeTitle: 'y', youtubeDescription: 'y' },
    posted: {},
    mlUrl: null,
    freeShipping: true,
    full: false,
    ...over,
  };
}

function board(videos: ReadyVideo[]): VideoBoard {
  return { videos, stale: 0, hiddenUnread: 0, lastRenderedAt: null, storageReady: true, changedAfterPosting: [] };
}

type Call = { url: string; path: string; params: Record<string, string>; headers: Record<string, string> };
function graph(igStatuses: string[]) {
  const calls: Call[] = [];
  let poll = 0;
  const fetchImpl = async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const params: Record<string, string> = {};
    url.searchParams.forEach((v, k) => (params[k] = v));
    if (init?.body instanceof URLSearchParams) init.body.forEach((v, k) => (params[k] = v));
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const path = url.hostname === 'rupload.facebook.com' ? `rupload${url.pathname}` : url.pathname.replace('/v26.0/', '');
    calls.push({ url: input, path, params, headers });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (path === '111/video_reels' && params.upload_phase === 'start') return json({ video_id: '555', upload_url: 'https://evil.example/upload' });
    if (path.startsWith('rupload/')) return json({ success: true });
    if (path === '111/video_reels' && params.upload_phase === 'finish') return json({ success: true });
    if (path === '1784/media') return json({ id: 'cont1' });
    if (path === 'cont1') return json({ status_code: igStatuses[Math.min(poll++, igStatuses.length - 1)] });
    if (path === '1784/media_publish') return json({ id: 'media9' });
    if (path === 'media9') return json({ permalink: 'https://www.instagram.com/reel/abc/' });
    return json({ error: { message: `inesperado ${path}`, code: 100 } }, 400);
  };
  return { fetchImpl, calls };
}

const same: LiveCheck = { status: 'same', checkedAt: '2026-10-25T13:30:00.000Z' };
const changed: LiveCheck = {
  status: 'changed',
  checkedAt: '2026-10-25T13:30:00.000Z',
  price: 110_000,
  listPrice: null,
  freeShipping: true,
  full: false,
  saved: true,
  what: 'subió',
};

describe('runMetaDaily', () => {
  const day1 = new Date('2026-10-25T13:35:00Z');

  beforeEach(() => {
    vi.stubEnv('META_APP_ID', '1234');
    vi.stubEnv('META_APP_SECRET', 'secreto');
    store.settings = {
      meta_connection: { pageId: '111', pageName: 'ComparaTech Chile', pageToken: TOKEN, igUserId: '1784', igUsername: 'comparatech.cl', scopes: [] },
    };
    store.posts = [];
    store.events = [];
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('elige el primer video que cumple las reglas y tiene el precio confirmado, y lo publica en las dos redes', async () => {
    const { runMetaDaily } = await import('./meta-daily');
    const { fetchImpl, calls } = graph(['FINISHED']);
    const liveCheck = vi.fn(async () => ({ b: changed, c: same }));
    const videos = [
      video('a', { reason: 'Algo. Ojo: estuvo más barato hace poco' }),
      video('z', { posted: { instagram: { postId: 1, at: '2026-10-20T00:00:00Z' } } }),
      video('b'),
      video('c'),
    ];
    const summary = await runMetaDaily(fakeAdmin(), day1, {
      readBoard: async () => board(videos),
      liveCheck,
      fetchImpl,
      sleep: async () => {},
    });

    // Ni el del "Ojo" ni el ya subido se revisan; b cambió de precio: sale c.
    expect(liveCheck).toHaveBeenCalledWith([
      { productId: 'b', shown: { price: 100_000, listPrice: 120_000, freeShipping: true, full: false } },
      { productId: 'c', shown: { price: 100_000, listPrice: 120_000, freeShipping: true, full: false } },
    ]);
    expect(summary.ok).toBe(true);
    expect(summary.state).toMatchObject({
      day: 20261025,
      productId: 'c',
      facebook: { status: 'publicado', id: '555' },
      instagram: { status: 'publicado', id: 'media9', permalink: 'https://www.instagram.com/reel/abc/' },
    });
    expect(calls.find((c) => c.params.upload_phase === 'finish')?.params.description).toBe('FB c');
    const reel = calls.find((c) => c.path === '1784/media');
    expect(reel?.params).toMatchObject({ media_type: 'REELS', caption: 'IG c', share_to_feed: 'true' });
    expect(reel?.params.video_url).toContain('/c.mp4');
    expect(store.posts).toEqual([
      expect.objectContaining({ product_id: 'c', channel: 'facebook', caption: 'video', posted_price: 100_000, external_id: '555' }),
      expect.objectContaining({ product_id: 'c', channel: 'instagram', caption: 'video', posted_price: 100_000, external_id: 'media9' }),
    ]);
  });

  it('con YouTube conectado, el mismo reel sube como Short en la misma pasada y queda marcado (30-11-2026)', async () => {
    const { runMetaDaily } = await import('./meta-daily');
    vi.stubEnv('YOUTUBE_CLIENT_ID', 'cliente');
    vi.stubEnv('YOUTUBE_CLIENT_SECRET', 'secreto-yt');
    store.settings.youtube_connection = { channelId: 'UC1', channelTitle: 'ComparaTech', refreshToken: '1//' + 'r'.repeat(40), scopes: [] };
    const meta = graph(['FINISHED']);
    const google: string[] = [];
    const fetchImpl = async (input: string, init?: RequestInit) => {
      if (input.startsWith('https://oauth2.googleapis.com/token')) {
        google.push('token');
        return new Response(JSON.stringify({ access_token: 'ya29.' + 'a'.repeat(40) }), { status: 200 });
      }
      if (input.includes('/reels/2026-10-25/c.mp4')) return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
      if (input.startsWith('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable')) {
        google.push(`abrir:${(JSON.parse(String(init?.body)) as { snippet: { title: string } }).snippet.title}`);
        return new Response('{}', { status: 200, headers: { location: 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=u1' } });
      }
      if (input === 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=u1') {
        google.push('subir');
        return new Response(JSON.stringify({ id: 'yt9' }), { status: 200 });
      }
      return meta.fetchImpl(input, init);
    };
    const summary = await runMetaDaily(fakeAdmin(), day1, { readBoard: async () => board([video('c')]), liveCheck: async () => ({ c: same }), fetchImpl, sleep: async () => {} });
    expect(summary.ok).toBe(true);
    expect(summary.state?.youtube).toMatchObject({ status: 'publicado', id: 'yt9', permalink: 'https://www.youtube.com/shorts/yt9' });
    expect(google).toEqual(['token', 'abrir:y', 'subir']);
    expect(store.posts).toContainEqual(expect.objectContaining({ product_id: 'c', channel: 'youtube', caption: 'video', external_id: 'yt9' }));
    expect(JSON.stringify(store.settings)).not.toContain('ya29.');
    expect(JSON.stringify(store.events)).not.toContain('ya29.');
  });

  it('si YouTube falla, el reel de Meta queda igual y el error se anota sin frenar el día', async () => {
    const { runMetaDaily } = await import('./meta-daily');
    vi.stubEnv('YOUTUBE_CLIENT_ID', 'cliente');
    vi.stubEnv('YOUTUBE_CLIENT_SECRET', 'secreto-yt');
    store.settings.youtube_connection = { channelId: 'UC1', channelTitle: 'ComparaTech', refreshToken: '1//' + 'r'.repeat(40), scopes: [] };
    const meta = graph(['FINISHED']);
    const fetchImpl = async (input: string, init?: RequestInit) =>
      input.startsWith('https://oauth2.googleapis.com/token')
        ? new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'revoked' }), { status: 400 })
        : meta.fetchImpl(input, init);
    const summary = await runMetaDaily(fakeAdmin(), day1, { readBoard: async () => board([video('c')]), liveCheck: async () => ({ c: same }), fetchImpl, sleep: async () => {} });
    expect(summary.ok).toBe(true);
    expect(summary.state?.facebook.status).toBe('publicado');
    expect(summary.state?.youtube).toMatchObject({ status: 'error', error: expect.stringContaining('Vuelve a conectar') });
    expect(store.posts.some((p) => p.channel === 'youtube')).toBe(false);
  });

  it('el token va solo a la dirección de subida de Meta, nunca a otra, y no queda escrito', async () => {
    const { runMetaDaily } = await import('./meta-daily');
    const { fetchImpl, calls } = graph(['FINISHED']);
    await runMetaDaily(fakeAdmin(), day1, { readBoard: async () => board([video('c')]), liveCheck: async () => ({ c: same }), fetchImpl, sleep: async () => {} });
    const upload = calls.find((c) => c.path.startsWith('rupload/'));
    expect(upload?.url).toBe('https://rupload.facebook.com/video-upload/v26.0/555');
    expect(upload?.headers.file_url).toContain('/c.mp4');
    expect(calls.some((c) => c.url.includes('evil.example'))).toBe(false);
    expect(JSON.stringify(store.settings.meta_daily)).not.toContain('EAA');
    expect(JSON.stringify(store.events)).not.toContain('EAA');
    expect(JSON.stringify(store.posts)).not.toContain('EAA');
  });

  it('hasta tres por día, uno por pasada y cada uno de otro producto; la cuarta pasada no publica (pedido del 29-11-2026)', async () => {
    const { runMetaDaily, REELS_PER_DAY, reelsOfDay } = await import('./meta-daily');
    expect(REELS_PER_DAY).toBe(3);
    // El tablero trae siempre los mismos cuatro: lo ya publicado hoy no se repite aunque el tablero no lo marque todavía.
    const videos = ['c', 'd', 'e', 'f'].map((id) => video(id));
    const checks = { c: same, d: same, e: same, f: same };
    const hours = ['13:35', '15:35', '18:35', '20:35'];
    const summaries = [];
    for (const hour of hours) {
      const g = graph(['FINISHED']);
      const at = new Date(`2026-10-25T${hour}:00Z`);
      summaries.push(await runMetaDaily(fakeAdmin(), at, { readBoard: async () => board(videos), liveCheck: async () => checks, fetchImpl: g.fetchImpl, sleep: async () => {}, now: () => at.getTime() }));
    }
    expect(summaries.slice(0, 3).map((s) => s.state?.productId)).toEqual(['c', 'd', 'e']);
    expect(summaries.slice(0, 3).every((s) => s.ok && !s.skipped)).toBe(true);
    expect(summaries[3]).toMatchObject({ ok: true, skipped: 'Ya se publicaron los 3 reels de hoy.' });
    // El estado guarda el día entero: los tres, del primero al último.
    expect(reelsOfDay(summaries[3].state ?? null).map((r) => r.productId)).toEqual(['c', 'd', 'e']);
    // Y cada uno quedó marcado en las dos redes.
    expect(store.posts.filter((p) => p.channel === 'instagram').map((p) => p.product_id)).toEqual(['c', 'd', 'e']);
    expect(store.posts.filter((p) => p.channel === 'facebook').map((p) => p.product_id)).toEqual(['c', 'd', 'e']);
  });

  it('sin otro video listo, la pasada siguiente no publica y lo dice', async () => {
    const { runMetaDaily } = await import('./meta-daily');
    const first = graph(['FINISHED']);
    await runMetaDaily(fakeAdmin(), day1, { readBoard: async () => board([video('c')]), liveCheck: async () => ({ c: same }), fetchImpl: first.fetchImpl, sleep: async () => {}, now: () => day1.getTime() });
    const again = graph(['FINISHED']);
    const later = new Date('2026-10-25T15:35:00Z');
    const summary = await runMetaDaily(fakeAdmin(), later, { readBoard: async () => board([video('c')]), liveCheck: async () => ({ c: same }), fetchImpl: again.fetchImpl, now: () => later.getTime() });
    expect(summary).toMatchObject({ ok: true, skipped: 'No hay otro video listo que cumpla las reglas hoy (ya salieron 1).' });
    expect(again.calls).toHaveLength(0);
  });

  it('cada media hora: el siguiente reel espera al menos 90 minutos desde el anterior (30-11-2026)', async () => {
    const { runMetaDaily, MIN_GAP_MS } = await import('./meta-daily');
    const first = graph(['FINISHED']);
    await runMetaDaily(fakeAdmin(), day1, { readBoard: async () => board([video('c'), video('d')]), liveCheck: async () => ({ c: same, d: same }), fetchImpl: first.fetchImpl, sleep: async () => {}, now: () => day1.getTime() });
    const soon = new Date(day1.getTime() + 30 * 60_000);
    const second = graph(['FINISHED']);
    const summary = await runMetaDaily(fakeAdmin(), soon, { readBoard: async () => board([video('c'), video('d')]), liveCheck: async () => ({ c: same, d: same }), fetchImpl: second.fetchImpl, now: () => soon.getTime() });
    expect(summary).toMatchObject({ ok: true, skipped: 'El reel anterior salió hace 30 min: el siguiente espera al menos 90 minutos.' });
    expect(second.calls).toHaveLength(0);
    const later = new Date(day1.getTime() + MIN_GAP_MS);
    const third = graph(['FINISHED']);
    const ok = await runMetaDaily(fakeAdmin(), later, { readBoard: async () => board([video('c'), video('d')]), liveCheck: async () => ({ c: same, d: same }), fetchImpl: third.fetchImpl, sleep: async () => {}, now: () => later.getTime() });
    expect(ok.state?.productId).toBe('d');
  });

  it('de noche en Chile no publica, aunque haya un video listo (30-11-2026)', async () => {
    const { runMetaDaily, withinPublishHours } = await import('./meta-daily');
    expect([withinPublishHours(8), withinPublishHours(9), withinPublishHours(20), withinPublishHours(21)]).toEqual([false, true, true, false]);
    // 02:35 UTC del 26-10 son las 23:35 del 25-10 en Chile (verano, UTC-3).
    const night = new Date('2026-10-26T02:35:00Z');
    const g = graph(['FINISHED']);
    const summary = await runMetaDaily(fakeAdmin(), night, { readBoard: async () => board([video('c')]), liveCheck: async () => ({ c: same }), fetchImpl: g.fetchImpl, now: () => night.getTime() });
    expect(summary).toMatchObject({ ok: true, skipped: 'Fuera del horario de publicación (9:00 a 21:00 de Chile).' });
    expect(g.calls).toHaveLength(0);
  });

  it('si Instagram sigue procesando, la segunda pasada lo publica', async () => {
    const { runMetaDaily } = await import('./meta-daily');
    const first = graph(['IN_PROGRESS']);
    const one = await runMetaDaily(fakeAdmin(), day1, {
      readBoard: async () => board([video('c')]),
      liveCheck: async () => ({ c: same }),
      fetchImpl: first.fetchImpl,
      sleep: async () => {},
      igWaitMs: 0,
    });
    expect(one.state?.instagram).toMatchObject({ status: 'procesando', containerId: 'cont1' });
    expect(store.posts.filter((p) => p.channel === 'instagram')).toHaveLength(0);

    const second = graph(['FINISHED']);
    const two = await runMetaDaily(fakeAdmin(), new Date('2026-10-25T15:35:00Z'), {
      readBoard: async () => board([]),
      liveCheck: async () => ({}),
      fetchImpl: second.fetchImpl,
      sleep: async () => {},
    });
    expect(two.state?.instagram).toMatchObject({ status: 'publicado', id: 'media9' });
    expect(second.calls.some((c) => c.path === '1784/media')).toBe(false);
    expect(store.posts.filter((p) => p.channel === 'instagram')).toHaveLength(1);
  });

  it('si una pasada se cortó justo después de publicar en Instagram, la siguiente lo encuentra y lo anota (27 y 31-10)', async () => {
    const { runMetaDaily } = await import('./meta-daily');
    // Así quedó el estado cuando Vercel cortó la primera pasada: Instagram "procesando", aunque ya había salido.
    store.settings.meta_daily = {
      day: 20261025,
      productId: 'c',
      name: 'Producto c',
      price: 100_000,
      videoUrl: 'https://x.supabase.co/v.mp4',
      facebook: { status: 'publicado', id: '555', at: '2026-10-25T13:35:10.000Z' },
      instagram: { status: 'procesando', containerId: 'cont1', at: '2026-10-25T13:35:20.000Z' },
    };
    const calls: string[] = [];
    const fetchImpl = async (input: string) => {
      const url = new URL(input);
      const path = url.pathname.replace('/v26.0/', '');
      calls.push(path);
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
      if (path === 'cont1') return json({ status_code: 'PUBLISHED' });
      if (path === '1784/media') {
        return json({
          data: [
            { id: 'reel77', permalink: 'https://www.instagram.com/reel/xyz/', timestamp: '2026-10-25T13:36:00+0000', media_product_type: 'REELS' },
            { id: 'viejo', permalink: 'https://www.instagram.com/reel/old/', timestamp: '2026-10-24T13:36:00+0000', media_product_type: 'REELS' },
          ],
        });
      }
      return json({ error: { message: `inesperado ${path}`, code: 100 } });
    };
    const two = await runMetaDaily(fakeAdmin(), new Date('2026-10-25T16:20:00Z'), {
      readBoard: async () => board([]),
      liveCheck: async () => ({}),
      fetchImpl,
      sleep: async () => {},
    });
    expect(two.state?.instagram).toMatchObject({ status: 'publicado', id: 'reel77', permalink: 'https://www.instagram.com/reel/xyz/' });
    // No se vuelve a publicar: solo se mira el contenedor y la lista de la cuenta.
    expect(calls).not.toContain('1784/media_publish');
    expect(store.posts.filter((p) => p.channel === 'instagram').map((p) => p.external_id)).toEqual(['reel77']);
  });

  it('si no encuentra el reel publicado, lo anota igual con el contenedor', async () => {
    const { runMetaDaily } = await import('./meta-daily');
    store.settings.meta_daily = {
      day: 20261025,
      productId: 'c',
      name: 'Producto c',
      price: 100_000,
      videoUrl: 'https://x.supabase.co/v.mp4',
      facebook: { status: 'publicado', id: '555', at: '2026-10-25T13:35:10.000Z' },
      instagram: { status: 'procesando', containerId: 'cont1', at: '2026-10-25T13:35:20.000Z' },
    };
    const fetchImpl = async (input: string) => {
      const path = new URL(input).pathname.replace('/v26.0/', '');
      if (path === 'cont1') return new Response(JSON.stringify({ status_code: 'PUBLISHED' }), { status: 200 });
      return new Response(JSON.stringify({ error: { message: 'caída', code: 2 } }), { status: 500 });
    };
    const two = await runMetaDaily(fakeAdmin(), new Date('2026-10-25T16:20:00Z'), {
      readBoard: async () => board([]),
      liveCheck: async () => ({}),
      fetchImpl,
      sleep: async () => {},
    });
    expect(two.state?.instagram.status).toBe('publicado');
    expect(store.posts.filter((p) => p.channel === 'instagram').map((p) => p.external_id)).toEqual(['contenedor:cont1']);
  });

  it('al otro día elige de nuevo', async () => {
    const { runMetaDaily } = await import('./meta-daily');
    await runMetaDaily(fakeAdmin(), day1, { readBoard: async () => board([video('c')]), liveCheck: async () => ({ c: same }), fetchImpl: graph(['FINISHED']).fetchImpl, sleep: async () => {} });
    const next = await runMetaDaily(fakeAdmin(), new Date('2026-10-26T13:35:00Z'), {
      readBoard: async () => board([video('d')]),
      liveCheck: async () => ({ d: same }),
      fetchImpl: graph(['FINISHED']).fetchImpl,
      sleep: async () => {},
    });
    expect(next.state).toMatchObject({ day: 20261026, productId: 'd' });
  });

  it('sin un video con el precio confirmado no publica nada', async () => {
    const { runMetaDaily } = await import('./meta-daily');
    const { fetchImpl, calls } = graph(['FINISHED']);
    const summary = await runMetaDaily(fakeAdmin(), day1, { readBoard: async () => board([video('b')]), liveCheck: async () => ({ b: changed }), fetchImpl });
    expect(summary).toMatchObject({ ok: true, skipped: expect.stringMatching(/revisión del precio/) });
    expect(calls).toHaveLength(0);
    expect(store.settings.meta_daily).toBeUndefined();
  });

  it('con Mercado Libre sin responder, publica el video de un precio revisado a mano hace poco (28-11-2026)', async () => {
    const { runMetaDaily } = await import('./meta-daily');
    const { fetchImpl, calls } = graph(['FINISHED']);
    const unknown = { status: 'unknown' as const, what: 'Mercado Libre no respondió' };
    // day1 es 13:35 UTC: revisado a mano a las 12:00 UTC (hace 1 h 35 min); el otro, sin revisión a mano.
    const videos = [video('b'), video('c', { handChecked: true, checkedAt: '2026-10-25T12:00:00.000Z' })];
    const summary = await runMetaDaily(fakeAdmin(), day1, {
      readBoard: async () => board(videos),
      liveCheck: async () => ({ b: unknown, c: unknown }),
      fetchImpl,
      sleep: async () => {},
      now: () => day1.getTime(),
    });
    expect(summary.state).toMatchObject({ productId: 'c' });
    expect(calls.length).toBeGreaterThan(0);
  });

  it('un precio revisado a mano hace más de 6 horas no se publica solo', async () => {
    const { runMetaDaily } = await import('./meta-daily');
    const { fetchImpl, calls } = graph(['FINISHED']);
    const unknown = { status: 'unknown' as const, what: 'Mercado Libre no respondió' };
    const summary = await runMetaDaily(fakeAdmin(), day1, {
      readBoard: async () => board([video('c', { handChecked: true, checkedAt: '2026-10-25T07:00:00.000Z' })]),
      liveCheck: async () => ({ c: unknown }),
      fetchImpl,
      now: () => day1.getTime(),
    });
    expect(summary).toMatchObject({ ok: true, skipped: expect.stringMatching(/revisado a mano/) });
    expect(calls).toHaveLength(0);
  });

  it('sin Meta conectado no hace nada', async () => {
    const { runMetaDaily } = await import('./meta-daily');
    delete store.settings.meta_connection;
    const readBoard = vi.fn(async () => board([video('c')]));
    const summary = await runMetaDaily(fakeAdmin(), day1, { readBoard, liveCheck: async () => ({}) });
    expect(summary).toMatchObject({ ok: false, skipped: expect.stringMatching(/no está conectado/) });
    expect(readBoard).not.toHaveBeenCalled();
  });

  it('si Meta rechaza la conexión, lo anota sin publicar y sin repetir el día', async () => {
    const { runMetaDaily } = await import('./meta-daily');
    const fetchImpl = async () =>
      new Response(JSON.stringify({ error: { message: 'Any of the pages_read_engagement permission(s) must be granted', code: 190 } }), { status: 400 });
    const summary = await runMetaDaily(fakeAdmin(), day1, { readBoard: async () => board([video('c')]), liveCheck: async () => ({ c: same }), fetchImpl });
    expect(summary.ok).toBe(false);
    expect(summary.state?.facebook).toMatchObject({ status: 'error', error: expect.stringMatching(/Vuelve a conectar/) });
    expect(summary.state?.instagram).toMatchObject({ status: 'error' });
    expect(store.posts).toHaveLength(0);

    // Reconectada, la segunda pasada del mismo día vuelve a intentar.
    const ok = graph(['FINISHED']);
    const retry = await runMetaDaily(fakeAdmin(), new Date('2026-10-25T15:35:00Z'), {
      readBoard: async () => board([video('c')]),
      liveCheck: async () => ({ c: same }),
      fetchImpl: ok.fetchImpl,
      sleep: async () => {},
    });
    expect(retry.state).toMatchObject({ facebook: { status: 'publicado' }, instagram: { status: 'publicado' } });
  });
});

describe('dailyCandidates', () => {
  it('un "Ojo" en el puntaje frena el video, salvo que el precio lo haya revisado el dueño o venga del canal', async () => {
    const { dailyCandidates } = await import('./meta-daily');
    const { VIDEO_WARNING_MARK } = await import('./videos');
    const auto = video('a', { reason: `Audífonos${VIDEO_WARNING_MARK}hace poco estuvo más barato` });
    const byHand = video('b', { reason: `Consola${VIDEO_WARNING_MARK}hace poco estuvo a $501.070`, handChecked: true });
    expect(dailyCandidates([auto, byHand]).map((v) => v.id)).toEqual(['b']);
    // Lo que ya salió hoy en otra pasada tampoco vuelve.
    expect(dailyCandidates([auto, byHand], null, new Set(['b']))).toEqual([]);
  });


  beforeEach(() => {
    vi.stubEnv('META_APP_ID', '1234');
    vi.stubEnv('META_APP_SECRET', 'secreto');
    store.settings = {
      meta_connection: { pageId: '111', pageName: 'ComparaTech Chile', pageToken: TOKEN, igUserId: '1784', igUsername: 'comparatech.cl', scopes: [] },
    };
    store.posts = [];
    store.events = [];
  });

  it('el mismo tipo que el reel anterior va al final, pero sale si no hay otro (plan del 02-11-2026)', async () => {
    const { dailyCandidates } = await import('./meta-daily');
    const tabletA = video('a', { domain: 'MLC-TABLETS' });
    const tabletB = video('b', { domain: 'MLC-TABLETS' });
    const tv = video('c', { domain: 'MLC-TELEVISIONS' });
    expect(dailyCandidates([tabletA, tabletB, tv], 'MLC-TABLETS').map((v) => v.id)).toEqual(['c', 'a', 'b']);
    expect(dailyCandidates([tabletA, tabletB], 'MLC-TABLETS').map((v) => v.id)).toEqual(['a', 'b']);
    expect(dailyCandidates([tabletA, tv]).map((v) => v.id)).toEqual(['a', 'c']);
  });

  it('la primera pasada usa el tipo del último reel', async () => {
    const { runMetaDaily } = await import('./meta-daily');
    const { fetchImpl } = graph(['FINISHED']);
    const liveCheck = vi.fn(async () => ({ a: same, c: same }));
    const summary = await runMetaDaily(fakeAdmin(), new Date('2026-10-26T14:05:00Z'), {
      readBoard: async () => board([video('a', { domain: 'MLC-TABLETS' }), video('c', { domain: 'MLC-TELEVISIONS' })]),
      lastDomain: async () => 'MLC-TABLETS',
      liveCheck,
      fetchImpl,
      sleep: async () => {},
    });
    expect(summary.state?.productId).toBe('c');
  });
});
