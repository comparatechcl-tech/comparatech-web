import { describe, expect, it } from 'vitest';
import { HOLD_ACTION, HOLD_RESOLVED_ACTION, pendingHolds, type HoldEvent } from './reviewer-holds';

const NOW = Date.parse('2026-12-07T15:00:00Z');
let seq = 1;
const ev = (action: string, at: string, target: string | null, after: unknown): HoldEvent => ({ id: seq++, at, actor: 'rodrigo', action, target, after });
const hold = (at: string, target: string, after: unknown) => ev(HOLD_ACTION, at, target, after);

describe('pendingHolds', () => {
  it('lists a pause and a price hold, newest first', () => {
    const a = hold('2026-12-07T10:00:00Z', 'p1', { tipo: 'ya_no_se_vende', motivo: 'x' });
    const b = hold('2026-12-07T11:00:00Z', 'p2', { tipo: 'precio', precio: 69990, tachado: null, motivo: 'salto' });
    const out = pendingHolds([a, b], NOW);
    expect(out.map((h) => h.productId)).toEqual(['p2', 'p1']);
    expect(out[0]).toMatchObject({ kind: 'precio', price: 69990, listPrice: null, reason: 'salto' });
    expect(out[1]).toMatchObject({ kind: 'ya_no_se_vende', price: null });
  });

  it('keeps only the latest hold per product', () => {
    const a = hold('2026-12-07T10:00:00Z', 'p1', { tipo: 'precio', precio: 100 });
    const b = hold('2026-12-07T12:00:00Z', 'p1', { tipo: 'precio', precio: 200 });
    expect(pendingHolds([b, a], NOW).map((h) => h.price)).toEqual([200]);
  });

  it('a later manual price clears it; an earlier one does not', () => {
    const h = hold('2026-12-07T10:00:00Z', 'p1', { tipo: 'ya_no_se_vende' });
    expect(pendingHolds([h, ev('precio_manual', '2026-12-07T11:00:00Z', 'p1', {})], NOW)).toEqual([]);
    expect(pendingHolds([h, ev('precio_manual', '2026-12-07T09:00:00Z', 'p1', {})], NOW)).toHaveLength(1);
  });

  it('a discarded hold is gone', () => {
    const h = hold('2026-12-07T10:00:00Z', 'p1', { tipo: 'ya_no_se_vende' });
    expect(pendingHolds([h, ev(HOLD_RESOLVED_ACTION, '2026-12-07T10:30:00Z', 'p1', { retenido: h.id })], NOW)).toEqual([]);
  });

  it('drops holds older than 7 days and malformed ones', () => {
    const old = hold('2026-11-29T10:00:00Z', 'p1', { tipo: 'ya_no_se_vende' });
    const bad = hold('2026-12-07T10:00:00Z', 'p2', { tipo: 'precio' });
    const noKind = hold('2026-12-07T10:00:00Z', 'p3', {});
    expect(pendingHolds([old, bad, noKind], NOW)).toEqual([]);
  });

  it('a resend of a resolved hold stays resolved; a different price shows again', () => {
    const h = hold('2026-12-07T10:00:00Z', 'p1', { tipo: 'precio', precio: 379040, tachado: 398990 });
    const done = ev(HOLD_RESOLVED_ACTION, '2026-12-07T10:30:00Z', 'p1', { retenido: h.id });
    const again = hold('2026-12-07T11:00:00Z', 'p1', { tipo: 'precio', precio: 379040, tachado: 398990 });
    expect(pendingHolds([h, done, again], NOW)).toEqual([]);
    const other = hold('2026-12-07T12:00:00Z', 'p1', { tipo: 'precio', precio: 377140, tachado: 396990 });
    expect(pendingHolds([h, done, again, other], NOW).map((x) => x.price)).toEqual([377140]);
  });
});
