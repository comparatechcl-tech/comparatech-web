import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminRole, assignedReviewer, chileDayIndex, getReviewerNames, reviewerMayOpen, splitForReviewer } from './admin-roles';

afterEach(() => vi.unstubAllEnvs());

describe('roles del admin', () => {
  it('ADMIN_REVISORES: nombres separados por coma, ordenados y sin repetidos', () => {
    expect(getReviewerNames({ ADMIN_REVISORES: ' pedro, ana ,ana,, juan ' } as unknown as NodeJS.ProcessEnv)).toEqual(['ana', 'juan', 'pedro']);
    expect(getReviewerNames({} as unknown as NodeJS.ProcessEnv)).toEqual([]);
  });

  it('quien está en ADMIN_REVISORES es revisor; el resto, admin', () => {
    vi.stubEnv('ADMIN_REVISORES', 'ana,pedro');
    expect(adminRole('ana')).toBe('revisor');
    expect(adminRole('cristopher')).toBe('admin');
    // El nombre es exacto: "Ana" no es "ana".
    expect(adminRole('Ana')).toBe('admin');
  });

  it('un revisor solo abre Precios y la entrada', () => {
    expect(reviewerMayOpen('/admin/precios')).toBe(true);
    expect(reviewerMayOpen('/admin/precios/')).toBe(true);
    expect(reviewerMayOpen('/admin/entrar')).toBe(true);
    expect(reviewerMayOpen('/admin')).toBe(false);
    expect(reviewerMayOpen('/admin/candidatos')).toBe(false);
    expect(reviewerMayOpen('/admin/preciosx')).toBe(false);
    expect(reviewerMayOpen('/admin/configuracion')).toBe(false);
  });
});

describe('reparto entre revisores', () => {
  const R = ['ana', 'juan', 'pedro'];

  it('el mismo producto tiene el mismo revisor todo el día, y otro al día siguiente', () => {
    const today = assignedReviewer('f5e5ad46-644a-43db-9c53-fdfdaf643838', 100, R);
    expect(today).toBe(assignedReviewer('f5e5ad46-644a-43db-9c53-fdfdaf643838', 100, R));
    expect(assignedReviewer('f5e5ad46-644a-43db-9c53-fdfdaf643838', 101, R)).not.toBe(today);
    // En tres días pasa por los tres.
    expect(new Set([100, 101, 102].map((d) => assignedReviewer('x', d, R))).size).toBe(3);
    expect(assignedReviewer('x', 0, [])).toBeNull();
  });

  it('cada producto tiene un solo revisor, entre todos cubren la lista y el reparto es parejo', () => {
    const items = Array.from({ length: 300 }, (_, i) => ({ id: `0000${i}-aaaa-bbbb-cccc-${String(i).padStart(12, '0')}` }));
    const parts = R.map((r) => splitForReviewer(items, r, 7, R));
    expect(parts.flat().map((p) => p.id).sort()).toEqual(items.map((p) => p.id).sort());
    for (const part of parts) expect(part.length).toBeGreaterThan(70);
    // Con un solo revisor, todo es suyo.
    expect(splitForReviewer(items, 'ana', 7, ['ana'])).toEqual(items);
  });

  it('el día de Chile cambia a medianoche de Chile, no a la de UTC', () => {
    // 02-12-2026 02:30 UTC = 01-12 23:30 en Chile (verano, UTC-3).
    expect(chileDayIndex(new Date('2026-12-02T02:30:00Z'))).toBe(chileDayIndex(new Date('2026-12-01T15:00:00Z')));
    expect(chileDayIndex(new Date('2026-12-02T03:30:00Z'))).toBe(chileDayIndex(new Date('2026-12-01T15:00:00Z')) + 1);
  });
});
