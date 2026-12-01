import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Los cupones del canal que salen solos (30-11-2026): con Meta de mentira.
 * Lo que importa: solo con cupones completos, en horario, una vez al día,
 * las tres redes, y que lo que ya salió no se repita.
 */

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  cache: <T,>(fn: T) => fn,
}));
const fake = vi.hoisted(() => ({
  events: [] as { actor: string; action: string; target: string | null; after: unknown }[],
  history: [] as { at: string; target: string; after: unknown }[],
  ig: vi.fn(),
  fb: vi.fn(),
}));
vi.mock('@/lib/admin-audit', () => ({
  logAdminEvent: vi.fn(async (_a: unknown, e: { actor: string; action: string; target: string | null; after: unknown }) => {
    fake.events.push(e);
    fake.history.unshift({ at: new Date().toISOString(), target: e.target ?? '', after: e.after });
  }),
}));
vi.mock('@/lib/social/meta', async (original) => ({
  ...(await original<typeof import('@/lib/social/meta')>()),
  metaCredentials: () => ({ appId: '1', appSecret: 's' }),
  readMetaConnection: async () => ({ connection: { pageId: '111', pageToken: 'EAA' + 'P'.repeat(40), igUserId: '1784' } }),
}));
vi.mock('@/lib/social/meta-publish', async (original) => ({
  ...(await original<typeof import('@/lib/social/meta-publish')>()),
  publishInstagramImage: (...args: unknown[]) => fake.ig(...args),
  publishFacebookPhotos: (...args: unknown[]) => fake.fb(...args),
}));

import { COUPON_AUTO_ACTOR, autoPublishCoupons, couponAutoText, couponsOfNotice, couponsPublishedOn } from './coupons-publish';

const RESUMEN = [
  '🔥 *¡RESUMEN CUPONES DISPONIBLES!* 🔥',
  '',
  '🎟️ *LOCURA* : $45.000 en compras desde $500.000',
  '🎟️ *PICK11* : $30.000 en compras desde $300.000',
  '',
  'Por categoría:',
  '👗 *TODO11* : 15% de descuento en compras desde $39.990, tope $15.000 en Moda',
].join('\n');

/** Lunes 30-11-2026, 11:00 en Chile (14:00 UTC). */
const MORNING = new Date('2026-11-30T14:00:00Z');
/** 23:30 en Chile. */
const NIGHT = new Date('2026-12-01T02:30:00Z');

function fakeAdmin() {
  // Lo único que se lee es la actividad: los intentos anteriores de estos cupones.
  const q = {
    select: () => q,
    eq: () => q,
    like: () => q,
    gte: () => q,
    order: () => q,
    limit: async () => ({ data: fake.history, error: null }),
  };
  return { from: () => q } as never;
}

const okImage = (async () => ({ ok: true, headers: new Headers({ 'content-type': 'image/jpeg' }) })) as unknown as typeof fetch;

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'un-secreto-de-prueba-de-mas-de-32-caracteres');
  fake.events = [];
  fake.history = [];
  fake.ig.mockReset();
  fake.fb.mockReset();
  fake.ig.mockResolvedValue({ mediaId: 'm1', permalink: 'https://www.instagram.com/p/x/' });
  fake.fb.mockResolvedValue({ postId: 'p1', permalink: 'https://www.facebook.com/p1' });
});

describe('couponsOfNotice', () => {
  it('lee los cupones completos de un aviso de cupones, y nada de un aviso de productos', () => {
    expect(couponsOfNotice(RESUMEN).map((c) => c.code)).toEqual(['LOCURA', 'PICK11', 'TODO11']);
    expect(couponsOfNotice('Samsung 55" Mini LED M70H 4K 48% OFF https://tinyurl.com/x')).toEqual([]);
    expect(couponsOfNotice('Con el cupón PICK11 queda en $279.990')).toEqual([]);
  });
});

describe('autoPublishCoupons', () => {
  it('publica el resumen en el feed, la historia y Facebook, firmando como los cupones del canal', async () => {
    const r = await autoPublishCoupons(fakeAdmin(), RESUMEN, MORNING, { fetchImpl: okImage });
    expect(r).toMatchObject({ outcome: 'publicado', codigos: ['LOCURA', 'PICK11', 'TODO11'], redes: { instagram: 'publicado', historia: 'publicado', facebook: 'publicado' } });
    // Dos imágenes en Instagram (feed e historia) y una en Facebook.
    expect(fake.ig).toHaveBeenCalledTimes(2);
    expect(fake.fb).toHaveBeenCalledTimes(1);
    const published = fake.events.filter((e) => (e.after as { estado?: string }).estado === 'publicado');
    expect(published).toHaveLength(3);
    expect(published.every((e) => e.actor === COUPON_AUTO_ACTOR && e.action === 'publicar_meta' && e.target === 'cupones:20261130:LOCURA.PICK11.TODO11')).toBe(true);
    expect(couponAutoText(r)).toBe('Cupones publicados solos en Instagram y Facebook: LOCURA, PICK11, TODO11.');
  });

  it('un aviso sin cupones completos no publica nada', async () => {
    expect(await autoPublishCoupons(fakeAdmin(), 'Con el cupón PICK11 queda en $279.990', MORNING, { fetchImpl: okImage })).toEqual({
      outcome: 'sin_cupones',
      codigos: [],
    });
    expect(fake.ig).not.toHaveBeenCalled();
  });

  it('de noche no publica: queda para la página del admin', async () => {
    const r = await autoPublishCoupons(fakeAdmin(), RESUMEN, NIGHT, { fetchImpl: okImage });
    expect(r.outcome).toBe('fuera_de_horario');
    expect(fake.ig).not.toHaveBeenCalled();
    expect(couponAutoText(r)).toMatch(/fuera del horario/);
  });

  it('una publicación de cupones por día: con una ya salida hoy, otro resumen no sale solo', async () => {
    fake.history.push({ at: '2026-11-30T13:10:00Z', target: 'cupones:20261130:FRENESI', after: { red: 'instagram', estado: 'publicado' } });
    expect(await couponsPublishedOn(fakeAdmin(), 20261130)).toEqual(['FRENESI']);
    const r = await autoPublishCoupons(fakeAdmin(), RESUMEN, MORNING, { fetchImpl: okImage });
    expect(r).toMatchObject({ outcome: 'ya_publicado_hoy', detalle: 'Hoy ya salieron FRENESI.' });
    expect(fake.ig).not.toHaveBeenCalled();
    expect(couponAutoText(r)).toMatch(/Historias → Cupones/);
  });

  it('un intento que falló hoy no cuenta como publicado: se vuelve a intentar', async () => {
    fake.history.push({ at: '2026-11-30T13:10:00Z', target: 'cupones:20261130:LOCURA.PICK11.TODO11', after: { red: 'instagram', estado: 'error', error: 'x' } });
    const r = await autoPublishCoupons(fakeAdmin(), RESUMEN, MORNING, { fetchImpl: okImage });
    expect(r.outcome).toBe('publicado');
  });

  it('si una red falla, lo dice y las otras salen igual', async () => {
    fake.fb.mockRejectedValueOnce(new Error('Facebook respondió 500'));
    const r = await autoPublishCoupons(fakeAdmin(), RESUMEN, MORNING, { fetchImpl: okImage });
    expect(r.outcome).toBe('parcial');
    expect(r.redes).toEqual({ instagram: 'publicado', historia: 'publicado', facebook: 'error' });
    expect(couponAutoText(r)).toMatch(/salieron en parte/);
  });

  it('sin la imagen lista no intenta publicar y explica', async () => {
    const noImage = (async () => ({ ok: false, headers: new Headers() })) as unknown as typeof fetch;
    const r = await autoPublishCoupons(fakeAdmin(), RESUMEN, MORNING, { fetchImpl: noImage });
    expect(r).toMatchObject({ outcome: 'error', detalle: expect.stringMatching(/no pudo armar la imagen/) });
    expect(fake.ig).not.toHaveBeenCalled();
  });
});
