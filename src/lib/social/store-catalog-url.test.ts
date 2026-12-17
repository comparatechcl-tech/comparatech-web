import { describe, expect, it } from 'vitest';
import {
  catalogStoryExpiry,
  catalogStoryKey,
  catalogStoryPath,
  checkCatalogStoryPath,
  merchantFromToken,
  merchantToken,
  type CatalogSnapshot,
} from './store-catalog-url';
import { pieceKey } from './piece-url';

/** La dirección firmada de la imagen de una historia de tienda (/social/tienda/…). */

const ENV = { CRON_SECRET: 'un-secreto-de-prueba-de-mas-de-32-caracteres' } as unknown as NodeJS.ProcessEnv;
const key = catalogStoryKey(ENV)!;
const NOW = 1_800_000_000;
const snap: CatalogSnapshot = { store: 'samsung', merchantId: 'AJ050TXJ2KH/EA', price: 769_990, checkedAt: NOW - 600, expiresAt: NOW + 3600 };

function parts(path: string) {
  const [, , , store, id, file] = path.split('/');
  return { store, id, file };
}

describe('catalogStoryPath / checkCatalogStoryPath', () => {
  it('ida y vuelta: la dirección trae la misma foto fija', () => {
    const path = catalogStoryPath(snap, key)!;
    expect(path).toMatch(/^\/social\/tienda\/samsung\/[A-Za-z0-9_-]+\/769990-\d+-\d+-[0-9a-f]{32}\.jpg$/);
    const { store, id, file } = parts(path);
    expect(checkCatalogStoryPath(store, id, file, key, NOW)).toEqual({ ok: true, snapshot: snap });
  });

  it('el código con barra viaja en base64url y tiene una sola forma de escribirse', () => {
    expect(merchantToken('AJ050TXJ2KH/EA')).not.toContain('/');
    expect(merchantFromToken(merchantToken('AJ050TXJ2KH/EA'))).toBe('AJ050TXJ2KH/EA');
    expect(merchantFromToken(merchantToken('78524'))).toBe('78524');
    expect(merchantFromToken('no/vale')).toBeNull();
    expect(merchantFromToken(Buffer.from('../../etc').toString('base64url'))).toBeNull();
  });

  it('otro precio, otra tienda u otro producto con la misma firma: rechazado', () => {
    const { store, id, file } = parts(catalogStoryPath(snap, key)!);
    expect(checkCatalogStoryPath(store, id, file.replace('769990-', '1-'), key, NOW)).toEqual({ ok: false, reason: 'firma' });
    expect(checkCatalogStoryPath('xiaomi', id, file, key, NOW)).toEqual({ ok: false, reason: 'firma' });
    expect(checkCatalogStoryPath(store, merchantToken('AJ068TXJ3KH/EA'), file, key, NOW)).toEqual({ ok: false, reason: 'firma' });
    expect(checkCatalogStoryPath('paris', id, file, key, NOW)).toEqual({ ok: false, reason: 'formato' });
    expect(checkCatalogStoryPath(store, id, file.replace('.jpg', '.png'), key, NOW)).toEqual({ ok: false, reason: 'formato' });
    expect(checkCatalogStoryPath(store, id, `0${file}`, key, NOW)).toEqual({ ok: false, reason: 'formato' });
  });

  it('vencida: rechazada aunque la firma sea buena', () => {
    const { store, id, file } = parts(catalogStoryPath(snap, key)!);
    expect(checkCatalogStoryPath(store, id, file, key, NOW + 3601)).toEqual({ ok: false, reason: 'vencida' });
  });

  it('la clave no es la de las piezas, y sin CRON_SECRET largo no hay clave', () => {
    const { store, id, file } = parts(catalogStoryPath(snap, key)!);
    expect(checkCatalogStoryPath(store, id, file, pieceKey(ENV)!, NOW)).toEqual({ ok: false, reason: 'firma' });
    expect(catalogStoryKey({ CRON_SECRET: 'corto' } as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(catalogStoryKey({} as NodeJS.ProcessEnv)).toBeNull();
  });

  it('no firma datos inválidos', () => {
    expect(catalogStoryPath({ ...snap, price: 0 }, key)).toBeNull();
    expect(catalogStoryPath({ ...snap, merchantId: '../x' }, key)).toBeNull();
    expect(catalogStoryPath({ ...snap, store: 'paris' as 'samsung' }, key)).toBeNull();
  });

  it('el vencimiento es el mismo durante el día', () => {
    const a = catalogStoryExpiry(new Date('2026-12-17T01:00:00Z'));
    const b = catalogStoryExpiry(new Date('2026-12-17T23:00:00Z'));
    expect(a).toBe(b);
    expect(a).toBe(Date.UTC(2026, 11, 18) / 1000 + 2 * 86_400);
  });
});
