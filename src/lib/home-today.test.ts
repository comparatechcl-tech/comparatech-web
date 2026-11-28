import { describe, expect, it } from 'vitest';
import { selectTodayShowcase, type TodayShowcaseProduct } from '@/lib/home-today';

const NOW = Date.parse('2026-11-28T18:00:00Z');
const HOURS = 3_600_000;

function product(id: string, over: Partial<TodayShowcaseProduct> = {}): TodayShowcaseProduct {
  return {
    id,
    name: `Producto ${id}`,
    image_url: `https://http2.mlstatic.com/${id}.jpg`,
    price: 100_000,
    original_price: null,
    price_checked_at: new Date(NOW - 2 * HOURS).toISOString(),
    offer_info: { source: 'manual' },
    ml_family_id: null,
    is_active: true,
    ...over,
  };
}

describe('selectTodayShowcase', () => {
  it('solo precios de hoy revisados a mano o informados por el canal', () => {
    const picked = selectTodayShowcase(
      [
        product('manual'),
        product('canal', { offer_info: { source: 'canal' } }),
        // Un precio de la revisión automática (antes del 23-11) no es "solo el precio": no va.
        product('automatico', { offer_info: { free_shipping: true } }),
        product('viejo', { price_checked_at: new Date(NOW - 13 * HOURS).toISOString() }),
        product('sin-fecha', { price_checked_at: null }),
        product('futuro', { price_checked_at: new Date(NOW + 2 * HOURS).toISOString() }),
      ],
      NOW
    );
    // Mismo descuento y misma hora: por id.
    expect(picked.map((p) => p.id)).toEqual(['canal', 'manual']);
  });

  it('primero el de más descuento y, a igual descuento, el revisado más recientemente', () => {
    const picked = selectTodayShowcase(
      [
        product('sin-descuento-reciente', { price_checked_at: new Date(NOW - 1 * HOURS).toISOString() }),
        product('sin-descuento', { price_checked_at: new Date(NOW - 5 * HOURS).toISOString() }),
        product('descuento-30', { price: 70_000, original_price: 100_000 }),
        product('descuento-50', { price: 50_000, original_price: 100_000 }),
      ],
      NOW
    );
    expect(picked.map((p) => p.id)).toEqual(['descuento-50', 'descuento-30', 'sin-descuento-reciente', 'sin-descuento']);
  });

  it('uno por modelo, fuera lo que no está a la venta o no tiene foto, y con tope', () => {
    const many = Array.from({ length: 12 }, (_, i) => product(`p${String(i).padStart(2, '0')}`));
    const picked = selectTodayShowcase(
      [
        product('negro', { ml_family_id: 'FAM1', price: 60_000, original_price: 100_000 }),
        product('blanco', { ml_family_id: 'FAM1', price: 80_000, original_price: 100_000 }),
        product('pausado', { is_active: false }),
        product('sin-foto', { image_url: '' }),
        ...many,
      ],
      NOW,
      5
    );
    expect(picked.map((p) => p.id)).toEqual(['negro', 'p00', 'p01', 'p02', 'p03']);
  });
});
