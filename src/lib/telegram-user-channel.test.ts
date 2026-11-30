import { describe, expect, it, vi } from 'vitest';

// cache() de React solo existe en el runtime de servidor de Next (llega por lib/channel-sync → lib/pricing).
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  cache: <T,>(fn: T) => fn,
}));

import { messageFromEntities } from '@/lib/telegram-entities';
import { isChannelNumber, postsFromMessages, readChannelAsUser, userSessionConfig } from '@/lib/telegram-user-channel';
import { channelName } from '@/lib/channel-sync';

const SESSION = 'x'.repeat(200);
const HASH = '0123456789abcdef0123456789abcdef';

describe('messageFromEntities', () => {
  it('escribe el link escondido detrás de la palabra, como en la vista pública', () => {
    const text = 'Audífonos JBL $19.990\nComprar aquí';
    const offset = text.indexOf('Comprar');
    expect(
      messageFromEntities(text, [
        { className: 'MessageEntityBold', offset: 0, length: 9 },
        { className: 'MessageEntityTextUrl', offset, length: 12, url: 'https://tinyurl.com/abc123' },
      ])
    ).toBe('Audífonos JBL $19.990\nComprar aquí https://tinyurl.com/abc123');
  });

  it('respeta posiciones con emojis (UTF-16) y varios links', () => {
    const text = '🔥 A ver\n🔥 B ver';
    const a = text.indexOf('ver');
    const b = text.lastIndexOf('ver');
    expect(
      messageFromEntities(text, [
        { className: 'MessageEntityTextUrl', offset: a, length: 3, url: 'https://tinyurl.com/a1' },
        { className: 'MessageEntityTextUrl', offset: b, length: 3, url: 'https://tinyurl.com/b2' },
      ])
    ).toBe('🔥 A ver https://tinyurl.com/a1\n🔥 B ver https://tinyurl.com/b2');
  });

  it('no agrega links a Telegram ni entidades fuera del texto', () => {
    expect(
      messageFromEntities('Únete', [
        { className: 'MessageEntityTextUrl', offset: 0, length: 5, url: 'https://t.me/canal' },
        { className: 'MessageEntityTextUrl', offset: 3, length: 50, url: 'https://tinyurl.com/x' },
      ])
    ).toBe('Únete');
  });
});

describe('postsFromMessages', () => {
  it('ordena del más antiguo al más nuevo y deja fuera los sin texto', () => {
    const posts = postsFromMessages([
      { id: 12, date: 1_764_500_000, message: 'nuevo' },
      { id: 11, date: 1_764_490_000, message: '' },
      { id: 10, date: 1_764_480_000, message: 'viejo' },
    ]);
    expect(posts.map((p) => p.id)).toEqual([10, 12]);
    expect(posts[0].postedAt).toBe(new Date(1_764_480_000_000).toISOString());
  });
});

describe('configuración', () => {
  const env = { TELEGRAM_API_ID: '12345', TELEGRAM_API_HASH: HASH, TELEGRAM_USER_SESSION: SESSION };

  it('pide las tres variables bien formadas', () => {
    expect(userSessionConfig(env)).toEqual({ apiId: 12345, apiHash: HASH, session: SESSION });
    expect(userSessionConfig({ ...env, TELEGRAM_API_HASH: 'corto' })).toBeNull();
    expect(userSessionConfig({ ...env, TELEGRAM_USER_SESSION: '' })).toBeNull();
    expect(userSessionConfig({ ...env, TELEGRAM_API_ID: 'abc' })).toBeNull();
  });

  it('acepta el número de un canal privado solo con la sesión configurada', () => {
    expect(isChannelNumber('-1001234567890')).toBe(true);
    expect(isChannelNumber('1234567890')).toBe(false);
    expect(channelName({ CANAL_AFILIADOS_TELEGRAM: '-1001234567890' })).toBeNull();
    expect(channelName({ ...env, CANAL_AFILIADOS_TELEGRAM: '-1001234567890' })).toBe('-1001234567890');
    expect(channelName({ CANAL_AFILIADOS_TELEGRAM: 'canal_publico' })).toBe('canal_publico');
  });

  it('fuera del sitio publicado no se conecta con la sesión del dueño', async () => {
    const read = await readChannelAsUser('-1001234567890', { apiId: 1, apiHash: HASH, session: SESSION });
    expect(read.status).toBe('error');
  });
});
