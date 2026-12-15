import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { PAUSED_RETIRE_AFTER_DAYS, isStalePaused } from './paused-cleanup';

const NOW = new Date('2026-12-15T22:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

describe('isStalePaused', () => {
  it('sale lo que lleva una semana en pausa y nadie revisó desde entonces', () => {
    expect(PAUSED_RETIRE_AFTER_DAYS).toBe(7);
    expect(isStalePaused({ inactive_since: daysAgo(8), price_checked_at: daysAgo(8) }, NOW)).toBe(true);
    expect(isStalePaused({ inactive_since: daysAgo(30), price_checked_at: null }, NOW)).toBe(true);
  });

  it('no sale lo que entró a pausa hace poco ni lo que alguien revisó esta semana', () => {
    expect(isStalePaused({ inactive_since: daysAgo(3), price_checked_at: daysAgo(3) }, NOW)).toBe(false);
    expect(isStalePaused({ inactive_since: daysAgo(20), price_checked_at: daysAgo(2) }, NOW)).toBe(false);
    expect(isStalePaused({ inactive_since: null, price_checked_at: null }, NOW)).toBe(false);
  });
});
