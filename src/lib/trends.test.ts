import { describe, expect, it } from 'vitest';
import { mergeTrendLists, trendMatcher, usefulTrend } from './trends';
import { rankForValidation, type ValidationRow } from './manual-price';

describe('lo más buscado en Mercado Libre (13-12-2026)', () => {
  it('sirven las búsquedas de dos palabras o con número; una palabra común no', () => {
    expect(usefulTrend('playstation 5')).toEqual(['playstation', '5']);
    expect(usefulTrend('s26')).toEqual(['s26']);
    expect(usefulTrend('notebook')).toBeNull();
    expect(usefulTrend('  ')).toBeNull();
  });

  it('un producto calza si su nombre tiene todas las palabras, sin importar tildes ni mayúsculas', () => {
    const hot = trendMatcher(['consola nintendo switch', 'gta vi', 'iphone 15 pro', 'audífonos']);
    expect(hot('Consola Nintendo Switch 2')).toBe(true);
    expect(hot('Grand Theft Auto VI GTA VI Standard Edition Code-in-Box PS5')).toBe(true);
    expect(hot('Apple iPhone 15 Pro (256 GB) - Titanio')).toBe(true);
    expect(hot('Apple iPhone 15 (128 GB)')).toBe(false);
    expect(hot('Audífonos Sony WH-CH720N')).toBe(false); // "audífonos" sola no sirve
    expect(trendMatcher([])('Consola Nintendo Switch 2')).toBe(false);
  });

  it('junta las listas intercalando y sin repetir', () => {
    expect(mergeTrendLists([['ps 5', 'iphone 15'], ['PS 5', 'kindle paperwhite'], ['tv 55']], 10)).toEqual([
      'ps 5',
      'tv 55',
      'iphone 15',
      'kindle paperwhite',
    ]);
    expect(mergeTrendLists([['a 1', 'b 2', 'c 3']], 2)).toEqual(['a 1', 'b 2']);
  });

  it('en Precios lo más buscado va primero, también entre los productos en pausa (sin clics)', () => {
    const row = (id: string, name: string, active: boolean): ValidationRow =>
      ({ id, name, is_active: active, is_hidden: false, deleted_at: null, ml_product_id: `MLC${id}`, price: 50_000, price_checked_at: null, ml_root_category: null }) as unknown as ValidationRow;
    const rows = [row('1', 'Mouse Logitech', false), row('2', 'GTA VI PS5', false), row('3', 'Teclado Redragon', true)];
    const clicks = new Map([['1', { month: 9, week: 0 }]]);
    const ids = rankForValidation(rows, clicks, trendMatcher(['gta vi'])).map((r) => r.row.id);
    expect(ids).toEqual(['3', '2', '1']);
  });

  it('a la venta lo más buscado vale el doble, sin pasar adelante de lo mucho más abierto', () => {
    const row = (id: string, name: string): ValidationRow =>
      ({ id, name, is_active: true, is_hidden: false, deleted_at: null, ml_product_id: `MLC${id}`, price: 50_000, price_checked_at: null, ml_root_category: null }) as unknown as ValidationRow;
    const rows = [row('a', 'Mouse Logitech'), row('b', 'GTA VI PS5'), row('c', 'Teclado Redragon')];
    const clicks = new Map([['a', { month: 5, week: 0 }], ['b', { month: 3, week: 0 }], ['c', { month: 10, week: 0 }]]);
    expect(rankForValidation(rows, clicks, trendMatcher(['gta vi'])).map((r) => r.row.id)).toEqual(['c', 'b', 'a']);
  });
});
