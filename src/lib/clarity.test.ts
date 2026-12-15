import { describe, expect, it } from 'vitest';
import { clarityAllowedPath, clarityInlineScript, clarityProjectId } from './clarity';

describe('clarity', () => {
  it('sin código queda apagado', () => {
    expect(clarityProjectId('')).toBeNull();
    expect(clarityProjectId('  ')).toBeNull();
  });

  it('solo acepta letras minúsculas y números', () => {
    expect(clarityProjectId(' abc123xyz9 ')).toBe('abc123xyz9');
    expect(clarityProjectId('abc"); alert(1)//')).toBeNull();
    expect(clarityProjectId('ABC123XYZ9')).toBeNull();
  });

  it('no se carga en el admin', () => {
    expect(clarityAllowedPath('/admin')).toBe(false);
    expect(clarityAllowedPath('/admin/precios')).toBe(false);
    expect(clarityAllowedPath('/')).toBe(true);
    expect(clarityAllowedPath('/administrar-algo')).toBe(true);
    expect(clarityAllowedPath(null)).toBe(false);
  });

  it('el script pide no guardar cookies', () => {
    const s = clarityInlineScript('abc123xyz9');
    expect(s).toContain('https://www.clarity.ms/tag/');
    expect(s).toContain('"abc123xyz9"');
    expect(s).toContain('analytics_Storage:"denied"');
  });
});
