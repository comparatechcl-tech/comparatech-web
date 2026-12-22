import { describe, expect, it } from 'vitest';
import { STRUCTURED_NAME_MAX, structuredName } from './structured-name';

describe('structuredName', () => {
  it('deja igual un nombre corto', () => {
    expect(structuredName('  Xiaomi   Pad 8 ')).toBe('Xiaomi Pad 8');
  });

  it('corta un nombre largo en una palabra completa, sin pasar de 150', () => {
    const long =
      'Roku Stick 4k 2025 I Tv Streamer I Tv Box I Convertidor De Tv A Smart Tv I Tv Pro Canales Gratuitos Y Contenido Exclusivo I Tv Stick I Compatible Con Apple Airplay Homekit Google';
    const out = structuredName(long);
    expect(out.length).toBeLessThanOrEqual(STRUCTURED_NAME_MAX);
    expect(long.startsWith(out)).toBe(true);
    expect(long[out.length]).toBe(' ');
  });

  it('corta aunque no haya espacios', () => {
    expect(structuredName('x'.repeat(300))).toHaveLength(STRUCTURED_NAME_MAX);
  });

  it('no deja una coma o guion colgando al final', () => {
    const out = structuredName(`${'palabra '.repeat(18)}fin, - ${'otra '.repeat(20)}`);
    expect(out).not.toMatch(/[,\-\s]$/);
  });
});
