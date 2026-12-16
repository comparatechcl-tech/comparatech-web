import { describe, expect, it, vi } from 'vitest';

// Aprobar arrastra la caché de React (lib/settings): acá solo se prueba lo puro.
vi.mock('@/lib/candidate-approve', () => ({ approveCandidateCore: vi.fn(), withOptionalColumns: vi.fn() }));
import {
  AUTO_CANDIDATE_SOURCE,
  autoCandidateRow,
  autoExportRows,
  decideAutoPrice,
  pickAutoCandidates,
  type AutoCandidateInput,
} from '@/lib/auto-candidates';

const item = (productId: string, familyId: string | null = null): AutoCandidateInput => ({
  productId,
  name: `Producto ${productId}`,
  imageUrl: 'https://http2.mlstatic.com/x.jpg',
  category: 'celulares',
  familyId,
  domainId: 'MLC-CELLPHONES',
  brand: 'Marca',
  description: '',
  specs: {},
  root: null,
});

describe('pickAutoCandidates', () => {
  const site = { productIds: new Set(['MLC1']), familyIds: new Set(['FAM-PUB']) };

  it('respeta el orden de la fuente y el cupo del día', () => {
    const r = pickAutoCandidates([item('MLC2'), item('MLC3'), item('MLC4')], site, 2);
    expect(r.accepted.map((a) => a.productId)).toEqual(['MLC2', 'MLC3']);
  });

  it('deja fuera lo que el sitio tiene, otro color de lo publicado y el segundo color del lote', () => {
    const r = pickAutoCandidates(
      [item('MLC1'), item('MLC5', 'FAM-PUB'), item('MLC6', 'FAM-X'), item('MLC7', 'FAM-X'), item('MLC8')],
      site,
      20
    );
    expect(r.accepted.map((a) => a.productId)).toEqual(['MLC6', 'MLC8']);
    expect(r.skipped.map((s) => [s.item.productId, s.reason])).toEqual([
      ['MLC1', 'ya_en_el_sitio'],
      ['MLC5', 'familia_publicada'],
      ['MLC7', 'variante_del_lote'],
    ]);
  });

  it('sin cupo no entra nada', () => {
    expect(pickAutoCandidates([item('MLC2')], site, 0).accepted).toEqual([]);
  });
});

describe('autoCandidateRow', () => {
  it('queda esperando precio, fuera de la cola del dueño', () => {
    const row = autoCandidateRow(item('MLC9'), '2026-12-16T12:07:00.000Z');
    expect(row).toMatchObject({
      ml_product_id: 'MLC9',
      price: 0,
      source: AUTO_CANDIDATE_SOURCE,
      status: 'pending_review',
      seller_id: 0,
      checked_at: null,
    });
  });
});

describe('autoExportRows', () => {
  it('siguen la numeración de la lista y van marcados como nuevos, con la ficha limpia', () => {
    const rows = autoExportRows(
      [
        {
          id: 'c1',
          ml_product_id: 'MLC9',
          name: 'Teléfono',
          brand: ' ',
          category: 'celulares',
          ml_root_category: null,
          prospected_at: '2026-12-16T12:07:00.000Z',
        },
      ],
      51,
      () => 'ana'
    );
    expect(rows).toEqual([
      expect.objectContaining({
        prioridad: 51,
        id: 'c1',
        ml_id: 'MLC9',
        marca: null,
        link: 'https://www.mercadolibre.cl/p/MLC9',
        precio: 0,
        estado: 'sin_precio',
        a_la_venta: false,
        revisor: 'ana',
        nuevo: true,
      }),
    ]);
  });
});

describe('decideAutoPrice', () => {
  it('publica si deja la comisión mínima', () => {
    expect(decideAutoPrice(199990, 249990, null, 700)).toEqual({
      kind: 'publish',
      price: 199990,
      listPrice: 249990,
      listDropped: false,
    });
  });

  it('descarta lo que deja poca comisión', () => {
    const d = decideAutoPrice(4990, null, null, 700);
    expect(d.kind).toBe('reject');
  });

  it('un tachado sin sentido se descarta y el precio sigue', () => {
    const d = decideAutoPrice('$199.990', 1_000_000, null, 700);
    expect(d).toMatchObject({ kind: 'publish', price: 199990, listPrice: null, listDropped: true });
  });

  it('sin precio legible no hace nada', () => {
    expect(decideAutoPrice('consultar', null, null, 700).kind).toBe('invalid');
    expect(decideAutoPrice(null, null, null, 700).kind).toBe('invalid');
  });
});
