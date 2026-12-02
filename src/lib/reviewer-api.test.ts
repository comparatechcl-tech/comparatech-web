import { describe, expect, it } from 'vitest';
import type { ValidationCandidate } from './manual-price';
import { exportRows, isReviewerApiAuthorized, parseImportBody, toCsv } from './reviewer-api';

/** La puerta para el sistema externo de revisores (02-12-2026): lo puro. */

const TOKEN = 'una-clave-de-revisores-bien-larga-123';
const env = (token?: string) => ({ REVISORES_TOKEN: token }) as unknown as NodeJS.ProcessEnv;
const req = (auth?: string) => new Request('https://www.comparatech.cl/api/revisores/productos', { headers: auth ? { authorization: auth } : {} });

describe('isReviewerApiAuthorized', () => {
  it('acepta solo la clave exacta, y falla cerrado sin variable o con una corta', () => {
    expect(isReviewerApiAuthorized(req(`Bearer ${TOKEN}`), env(TOKEN))).toBe(true);
    expect(isReviewerApiAuthorized(req(`Bearer ${TOKEN}x`), env(TOKEN))).toBe(false);
    expect(isReviewerApiAuthorized(req(), env(TOKEN))).toBe(false);
    expect(isReviewerApiAuthorized(req('Bearer undefined'), env(undefined))).toBe(false);
    expect(isReviewerApiAuthorized(req('Bearer corta'), env('corta'))).toBe(false);
  });
});

function candidate(over: Partial<ValidationCandidate['row']> & { clicks?: number } = {}): ValidationCandidate {
  const { clicks = 10, ...row } = over;
  return {
    row: {
      id: '0e69da95-b999-48cb-a65c-6945bf8eb4d4',
      slug: 'pack-lifter',
      name: 'Pack Viral Look, "Lifter Gloss"',
      brand: ' Maybelline ',
      image_url: 'https://x/y.jpg',
      price: 16990,
      original_price: 19990,
      price_checked_at: '2026-12-01T17:25:00Z',
      ml_product_id: 'MLC41251575',
      is_active: true,
      is_hidden: false,
      inactive_reason: null,
      ...row,
    },
    clicks,
    commission: 1800,
    value: 100,
  } as ValidationCandidate;
}

const NOW = Date.parse('2026-12-02T13:00:00Z');

describe('exportRows / toCsv', () => {
  it('arma cada fila con el link limpio, el estado del precio y el revisor asignado', () => {
    const rows = exportRows([candidate(), candidate({ id: '11111111-2222-4333-8444-555555555555', ml_product_id: 'MLC1', original_price: null, price_checked_at: '2026-08-01T00:00:00Z', brand: null })], NOW, 50, (id) => (id.startsWith('0e') ? 'ana' : 'juan'));
    expect(rows[0]).toEqual({
      prioridad: 1,
      id: '0e69da95-b999-48cb-a65c-6945bf8eb4d4',
      ml_id: 'MLC41251575',
      nombre: 'Pack Viral Look, "Lifter Gloss"',
      marca: 'Maybelline',
      link: 'https://www.mercadolibre.cl/p/MLC41251575',
      precio: 16990,
      tachado: 19990,
      revisado_el: '2026-12-01T17:25:00Z',
      estado: 'hoy',
      a_la_venta: true,
      clics_30d: 10,
      revisor: 'ana',
    });
    expect(rows[1]).toMatchObject({ prioridad: 2, marca: null, tachado: null, estado: 'sin_precio', revisor: 'juan' });
    // El tope corta la lista.
    expect(exportRows([candidate(), candidate()], NOW, 1, () => null)).toHaveLength(1);
  });

  it('el CSV lleva BOM, cabecera, comillas donde hace falta y si/no en lo booleano', () => {
    const csv = toCsv(exportRows([candidate()], NOW, 50, () => 'ana'));
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('﻿prioridad,id,ml_id,nombre,marca,link,precio,tachado,revisado_el,estado,a_la_venta,clics_30d,revisor');
    expect(lines[1]).toBe(
      '1,0e69da95-b999-48cb-a65c-6945bf8eb4d4,MLC41251575,"Pack Viral Look, ""Lifter Gloss""",Maybelline,https://www.mercadolibre.cl/p/MLC41251575,16990,19990,2026-12-01T17:25:00Z,hoy,si,10,ana'
    );
    expect(lines[2]).toBe('');
  });
});

describe('parseImportBody', () => {
  const R = ['ana', 'juan', 'pedro'];

  it('lee revisor y precios por id o ml_id, con tachado, ya_no_se_vende y confirmar', () => {
    const r = parseImportBody(
      {
        revisor: ' ana ',
        precios: [
          { id: '0e69da95-b999-48cb-a65c-6945bf8eb4d4', precio: 16990, tachado: 19990 },
          { ml_id: ' mlc41251575 ', precio: '17.990', confirmar: true },
          { ml_id: 'MLC1', ya_no_se_vende: true },
        ],
      },
      R
    );
    expect(r).toEqual({
      ok: true,
      revisor: 'ana',
      items: [
        { id: '0e69da95-b999-48cb-a65c-6945bf8eb4d4', ml_id: null, precio: 16990, tachado: 19990, ya_no_se_vende: false, confirmar: false },
        { id: null, ml_id: 'MLC41251575', precio: '17.990', tachado: null, ya_no_se_vende: false, confirmar: true },
        { id: null, ml_id: 'MLC1', precio: null, tachado: null, ya_no_se_vende: true, confirmar: false },
      ],
    });
  });

  it('rechaza lo que no se entiende, con el motivo', () => {
    const bad = (body: unknown) => {
      const r = parseImportBody(body, R);
      return r.ok ? 'ok' : r.error;
    };
    expect(bad(null)).toMatch(/objeto JSON/);
    expect(bad({ precios: [] })).toMatch(/Falta "revisor"/);
    expect(bad({ revisor: 'maria', precios: [{ ml_id: 'MLC1', precio: 1 }] })).toMatch(/no está en la lista de revisores/);
    expect(bad({ revisor: 'ana' })).toMatch(/Falta "precios"/);
    expect(bad({ revisor: 'ana', precios: [] })).toMatch(/Falta "precios"/);
    expect(bad({ revisor: 'ana', precios: Array.from({ length: 201 }, () => ({ ml_id: 'MLC1', precio: 1 })) })).toMatch(/máximo 200/);
    expect(bad({ revisor: 'ana', precios: [{ precio: 1 }] })).toMatch(/necesita "id"/);
    expect(bad({ revisor: 'ana', precios: [{ id: 'no-es-uuid', precio: 1 }] })).toMatch(/necesita "id"/);
    expect(bad({ revisor: 'ana', precios: [{ ml_id: 'MLC1' }] })).toMatch(/no trae "precio"/);
    expect(bad({ revisor: 'ana', precios: ['x'] })).toMatch(/no es un objeto/);
  });
});
