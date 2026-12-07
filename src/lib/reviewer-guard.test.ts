import { describe, expect, it } from 'vitest';
import { cleanListPrice, decideReviewerPrice } from './reviewer-guard';

describe('cleanListPrice', () => {
  it('keeps a sensible list price', () => {
    expect(cleanListPrice(100, 250)).toEqual({ listPrice: 250, dropped: false });
    expect(cleanListPrice(100, 300, 300)).toEqual({ listPrice: 300, dropped: false });
  });
  it('drops a new list price over 2.5x the price (Xbox 564.691 / 1.499.990)', () => {
    expect(cleanListPrice(564691, 1499990)).toEqual({ listPrice: null, dropped: true });
  });
  it('drops a list price over 3x even if it was already stored', () => {
    expect(cleanListPrice(18500, 207368, 207368)).toEqual({ listPrice: null, dropped: true });
  });
  it('keeps a 60%+ list price only if it was already stored (Sleve EVO 23.990 / 59.990)', () => {
    expect(cleanListPrice(23000, 59990, 59990)).toEqual({ listPrice: 59990, dropped: false });
    expect(cleanListPrice(23000, 59990, 49990)).toEqual({ listPrice: null, dropped: true });
  });
  it('drops a list price that does not exceed the price', () => {
    expect(cleanListPrice(100, 100)).toEqual({ listPrice: null, dropped: true });
    expect(cleanListPrice(100, 90)).toEqual({ listPrice: null, dropped: true });
  });
  it('no list price is not a drop', () => {
    expect(cleanListPrice(100, null)).toEqual({ listPrice: null, dropped: false });
  });
});

describe('decideReviewerPrice', () => {
  it('saves a normal change', () => {
    expect(decideReviewerPrice(229669, 227229, 363990)).toEqual({ kind: 'save', price: 227229, listPrice: 363990, listDropped: false });
  });
  it('saves with the list price dropped', () => {
    expect(decideReviewerPrice(559417, 564691, 1499990, null)).toEqual({ kind: 'save', price: 564691, listPrice: null, listDropped: true });
  });
  it('holds a rise of 40% or more (RAM 29.999 → 69.990)', () => {
    const d = decideReviewerPrice(29999, 69990, null);
    expect(d.kind).toBe('hold');
    expect(d.kind === 'hold' && d.reason).toContain('+133%');
  });
  it('holds a drop of 40% or more', () => {
    expect(decideReviewerPrice(599990, 319990, 489990).kind).toBe('hold');
  });
  it('saves just under the thresholds', () => {
    expect(decideReviewerPrice(100000, 139000, null).kind).toBe('save');
    expect(decideReviewerPrice(100000, 61000, null).kind).toBe('save');
  });
  it('saves when there is no stored price', () => {
    expect(decideReviewerPrice(0, 50000, null).kind).toBe('save');
  });
});
