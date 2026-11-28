import { describe, expect, it } from 'vitest';
import { refreshKnown } from './keep-in-place';

type Item = { id: string; price: number };

describe('refreshKnown', () => {
  const a: Item = { id: 'a', price: 1 };
  const b: Item = { id: 'b', price: 2 };
  const known = new Map([
    ['a', a],
    ['b', b],
  ]);

  it('actualiza lo que ya está en pantalla', () => {
    const next = refreshKnown(known, [{ id: 'a', price: 5 }, b]);
    expect(next.get('a')).toEqual({ id: 'a', price: 5 });
    expect(next.get('b')).toBe(b);
    expect(known.get('a')).toBe(a);
  });

  it('no saca lo que el servidor ya no trae (la tarjeta conserva su botón de deshacer)', () => {
    const next = refreshKnown(known, [{ id: 'a', price: 5 }]);
    expect([...next.keys()]).toEqual(['a', 'b']);
    expect(next.get('b')).toBe(b);
  });

  it('no agrega lo nuevo: la lista no se mueve mientras se usa', () => {
    const next = refreshKnown(known, [a, b, { id: 'c', price: 3 }]);
    expect(next).toBe(known);
  });

  it('si nada cambió devuelve el mismo mapa', () => {
    expect(refreshKnown(known, [a, b])).toBe(known);
    expect(refreshKnown(known, [])).toBe(known);
  });
});
