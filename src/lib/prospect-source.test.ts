import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * ¿Mercado Libre le respondió a la prospección? Desde el 14-10-2026 ML
 * responde 403 a la lista de más vendidos y la prospección pasó días
 * anotándose como ok con 0 productos, con un correo que solo decía "0
 * candidatos nuevos". Primero la decisión (funciones puras) y después la
 * ruta de punta a punta, con ML, la base y el correo de mentira.
 */

const mocks = vi.hoisted(() => {
  // La base: cada consulta responde las filas que un test deja para su tabla,
  // y lo que se guarda con upsert queda anotado para revisarlo.
  const rows: Record<string, unknown[]> = {};
  const upserts: { table: string; rows: Record<string, unknown>[] }[] = [];
  const from = (table: string) => {
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'neq', 'gte', 'in', 'not', 'lt', 'or', 'order', 'limit', 'range', 'update']) {
      builder[method] = () => builder;
    }
    builder.upsert = (saved: Record<string, unknown>[]) => {
      upserts.push({ table, rows: saved });
      return builder;
    };
    builder.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve({ data: rows[table] ?? [], error: null, count: 0 }).then(resolve, reject);
    return builder;
  };
  return {
    admin: { from },
    rows,
    upserts,
    finish: async (_ok: boolean, _summary: unknown, _error?: string) => {},
    ping: async (_url: string | undefined, _ok: boolean) => {},
    sendEmail: async (_params: { to: string | string[]; subject: string; html: string; text?: string }) =>
      ({ ok: true, id: 'correo-1' }) as const,
  };
});

vi.mock('@/lib/supabase/server', () => ({ getSupabaseAdmin: () => mocks.admin }));
// Publicar (lib/candidate-approve) arrastra la caché de React: acá no se publica nada.
vi.mock('@/lib/candidate-approve', () => ({ approveCandidateCore: vi.fn(), withOptionalColumns: vi.fn() }));
// Lo más buscado (lib/trends-refresh) se prueba aparte: acá no cuenta en las consultas a ML.
vi.mock('@/lib/trends-refresh', () => ({ refreshTrends: async () => ({ ok: true, busquedas: 0 }) }));
vi.mock('@/lib/ml-enrichment', async (original) => ({
  ...(await original<typeof import('@/lib/ml-enrichment')>()),
  getMlToken: async () => 'tok',
}));
vi.mock('@/lib/cron-runs', () => ({
  startCronRun: async () => ({ finish: (...args: Parameters<typeof mocks.finish>) => mocks.finish(...args) }),
  pingHealthcheck: (...args: Parameters<typeof mocks.ping>) => mocks.ping(...args),
}));
vi.mock('@/lib/email', async (original) => ({
  ...(await original<typeof import('@/lib/email')>()),
  sendEmail: (...args: Parameters<typeof mocks.sendEmail>) => mocks.sendEmail(...args),
}));
// Los datos del correo se prueban en daily-digest.test.ts; acá, una cola vacía
// (cada prueba puede cambiar algo con `digestOverrides`).
const digestOverrides: Record<string, unknown> = {};
vi.mock('@/lib/digest-data', () => ({
  gatherDigestInput: async () => ({
    newCandidates: [],
    topToApprove: [],
    pendingTotal: 0,
    publishedTotal: 1090,
    needsLink: [],
    pausedCount: 0,
    adminUrl: 'https://comparatech-web.vercel.app',
    daysSinceLastApproval: 4,
    linkMode: { directLinks: true, word: 'comparatech' },
    attribution: 'confirmada',
    lastPriceCheckMinutes: 7,
    clicsAyer: null,
    errors: [],
    ...digestOverrides,
  }),
}));

import { NextRequest } from 'next/server';
import { ROOT_CATEGORIES, type MlFailure } from '@/lib/ml-catalog';
import { EXTRA_SEARCHES } from '@/lib/prospect-finders';
import {
  MAX_FAILED_RATIO,
  assessSource,
  sourceProblemError,
  sourceProblemLine,
  tallyStage,
  type SourceProblem,
  type SourceStage,
} from '@/lib/prospect-source';
import { GET as prospectRoute } from '@/app/api/cron/prospect/route';

const BLOCK_CODE = 'PA_UNAUTHORIZED_RESULT_FROM_POLICIES';
const blocked: MlFailure = { status: 403, code: BLOCK_CODE };
const LINE_BLOCKED = 'Mercado Libre bloqueó la lista de más vendidos: hoy no se pudo buscar productos nuevos.';

/** n consultas: las primeras `failures` con esa falla, el resto respondidas. */
function stage(n: number, failures: MlFailure[] = []): SourceStage {
  return tallyStage([...failures, ...Array<null>(n - failures.length).fill(null)]);
}

const times = (n: number, failure: MlFailure) => Array<MlFailure>(n).fill(failure);

// ---------------------------------------------------------------------------
// La decisión
// ---------------------------------------------------------------------------

describe('tallyStage', () => {
  it('cuenta consultas, fallas por código HTTP y el código de ML más repetido', () => {
    expect(
      tallyStage([blocked, null, blocked, { status: 503, code: null }, { status: null, code: null }, null])
    ).toEqual({ consultas: 6, fallidas: 4, por_estado: { '403': 2, '503': 1, red: 1 }, codigo_ml: BLOCK_CODE });
    expect(tallyStage([])).toEqual({ consultas: 0, fallidas: 0, por_estado: {}, codigo_ml: null });
  });
});

describe('assessSource', () => {
  const okCategories = stage(150);

  it('el bloqueo medido desde el 14-10: 403 en todas las categorías', () => {
    expect(assessSource({ categorias: okCategories, destacados: stage(288, times(288, blocked)) }, 0)).toEqual({
      etapa: 'destacados',
      tipo: 'bloqueo',
      consultas: 288,
      fallidas: 288,
      estado: '403',
      codigo_ml: BLOCK_CODE,
    });
  });

  it('un día normal, con algún tropiezo de ML, no es problema', () => {
    const tropiezos = times(5, { status: 503, code: null });
    expect(assessSource({ categorias: okCategories, destacados: stage(288, tropiezos) }, 1557)).toBeNull();
  });

  it('desde la mitad de las consultas con error, la corrida no hizo su trabajo', () => {
    expect(MAX_FAILED_RATIO).toBe(0.5);
    const half = times(144, { status: 429, code: 'too_many_requests' });
    expect(assessSource({ categorias: okCategories, destacados: stage(288, half) }, 700)).toMatchObject({
      etapa: 'destacados',
      tipo: 'falla',
      fallidas: 144,
      estado: '429',
    });
    const lessThanHalf = times(143, { status: 429, code: 'too_many_requests' });
    expect(assessSource({ categorias: okCategories, destacados: stage(288, lessThanHalf) }, 700)).toBeNull();
  });

  it('es bloqueo si la mayoría de las fallas son 403; si no, falla', () => {
    const mostlyBlocked = [...times(200, blocked), ...times(60, { status: 500, code: null })];
    expect(assessSource({ categorias: okCategories, destacados: stage(288, mostlyBlocked) }, 10)?.tipo).toBe('bloqueo');
    const mostlyDown = [...times(60, blocked), ...times(200, { status: null, code: null })];
    expect(assessSource({ categorias: okCategories, destacados: stage(288, mostlyDown) }, 10)).toMatchObject({
      tipo: 'falla',
      estado: 'red',
    });
  });

  it('sin categorías busca solo en las raíces: también cuenta como problema', () => {
    expect(assessSource({ categorias: stage(14, times(14, blocked)), destacados: stage(7) }, 120)).toMatchObject({
      etapa: 'categorias',
      tipo: 'bloqueo',
      fallidas: 14,
    });
  });

  it('una lista vacía en todas las categorías es la fuente apagada, aunque no haya errores', () => {
    expect(assessSource({ categorias: okCategories, destacados: stage(288) }, 0)).toEqual({
      etapa: 'destacados',
      tipo: 'vacio',
      consultas: 288,
      fallidas: 0,
      estado: null,
      codigo_ml: null,
    });
  });

  describe('con la fuente de lo más buscado', () => {
    const okSearch = { categorias: stage(7), tendencias: stage(86), tipos: stage(150), busqueda: stage(90) };

    it('un día normal no es problema', () => {
      expect(assessSource(okSearch, 600, 'busquedas')).toBeNull();
    });

    it('nombra la primera etapa de la cadena que falló: sin lo más buscado no hay qué buscar', () => {
      const trendsBlocked = { ...okSearch, tendencias: stage(86, times(86, blocked)), busqueda: stage(0) };
      expect(assessSource(trendsBlocked, 0, 'busquedas')).toMatchObject({
        etapa: 'tendencias',
        tipo: 'bloqueo',
        fallidas: 86,
      });
      const searchDown = { ...okSearch, busqueda: stage(90, times(60, { status: 503, code: null })) };
      expect(assessSource(searchDown, 200, 'busquedas')).toMatchObject({ etapa: 'busqueda', tipo: 'falla', estado: '503' });
    });

    it('si las búsquedas no trajeron nada que el sitio publique, la fuente vino vacía', () => {
      expect(assessSource(okSearch, 0, 'busquedas')).toEqual({
        etapa: 'busqueda',
        tipo: 'vacio',
        consultas: 90,
        fallidas: 0,
        estado: null,
        codigo_ml: null,
      });
    });

    it('lo que falla en la otra fuente no cuenta', () => {
      expect(assessSource({ ...okSearch, destacados: stage(288, times(288, blocked)) }, 600, 'busquedas')).toBeNull();
    });
  });
});

describe('sourceProblemLine y sourceProblemError', () => {
  const problem = (over: Partial<SourceProblem>): SourceProblem => ({
    etapa: 'destacados',
    tipo: 'bloqueo',
    consultas: 288,
    fallidas: 288,
    estado: '403',
    codigo_ml: BLOCK_CODE,
    ...over,
  });

  it('dice en simple qué pasó y qué significa para hoy', () => {
    expect(sourceProblemLine(problem({}))).toBe(LINE_BLOCKED);
    expect(sourceProblemLine(problem({ fallidas: 200 }))).toBe(
      'Mercado Libre bloqueó la lista de más vendidos en 200 de 288 categorías: hoy la búsqueda de productos nuevos quedó a medias.'
    );
    expect(sourceProblemLine(problem({ tipo: 'falla', estado: '503', codigo_ml: null }))).toBe(
      'Mercado Libre no entregó la lista de más vendidos: hoy no se pudo buscar productos nuevos.'
    );
    expect(sourceProblemLine(problem({ etapa: 'categorias', consultas: 14, fallidas: 14 }))).toBe(
      'Mercado Libre bloqueó su lista de categorías (14 de 14 consultas): hoy la búsqueda de productos nuevos quedó a medias.'
    );
    expect(sourceProblemLine(problem({ tipo: 'vacio', fallidas: 0, estado: null, codigo_ml: null }))).toBe(
      'Mercado Libre entregó vacía la lista de más vendidos: hoy no hubo de dónde sacar productos nuevos.'
    );
  });

  it('nombra cada etapa de la fuente de lo más buscado', () => {
    expect(sourceProblemLine(problem({ etapa: 'tendencias', consultas: 86, fallidas: 86 }))).toBe(
      'Mercado Libre bloqueó la lista de lo más buscado: hoy no se pudo buscar productos nuevos.'
    );
    expect(sourceProblemLine(problem({ etapa: 'tipos', tipo: 'falla', consultas: 150, fallidas: 100, estado: '429' }))).toBe(
      'Mercado Libre no entregó la clasificación de lo más buscado en 100 de 150 búsquedas: hoy la búsqueda de productos nuevos quedó a medias.'
    );
    expect(sourceProblemLine(problem({ etapa: 'busqueda', tipo: 'falla', consultas: 90, fallidas: 90, estado: '503' }))).toBe(
      'Mercado Libre falló en su buscador de productos: hoy no se pudo buscar productos nuevos.'
    );
    const empty = problem({ etapa: 'busqueda', tipo: 'vacio', consultas: 90, fallidas: 0, estado: null, codigo_ml: null });
    expect(sourceProblemLine(empty)).toBe(
      'Las búsquedas en Mercado Libre no trajeron productos del sitio: hoy no hubo de dónde sacar productos nuevos.'
    );
    expect(sourceProblemError(empty)).toContain('(0 productos en 90 búsquedas)');
  });

  it('para la bitácora agrega el detalle técnico', () => {
    expect(sourceProblemError(problem({}))).toBe(`${LINE_BLOCKED} (HTTP 403 ${BLOCK_CODE} en 288 de 288 consultas)`);
    expect(sourceProblemError(problem({ tipo: 'falla', estado: 'red', codigo_ml: null, fallidas: 150 }))).toContain(
      '(sin respuesta en 150 de 288 consultas)'
    );
    expect(sourceProblemError(problem({ tipo: 'vacio', fallidas: 0, estado: null, codigo_ml: null }))).toContain(
      '(0 productos en 288 categorías)'
    );
  });
});

// ---------------------------------------------------------------------------
// La ruta de punta a punta
// ---------------------------------------------------------------------------

describe('GET /api/cron/prospect', () => {
  const SECRET = 'un-secreto-de-prueba-largo';
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  let finish: ReturnType<typeof vi.fn<typeof mocks.finish>>;
  let ping: ReturnType<typeof vi.fn<typeof mocks.ping>>;
  let sendEmail: ReturnType<typeof vi.fn<typeof mocks.sendEmail>>;

  /**
   * ML de mentira: cada raíz tiene una hija y las hijas no tienen hijas (7 +
   * 7 consultas de categorías, 7 listas de más vendidos). La lista la decide
   * cada test.
   */
  function stubMl(highlights: (categoryId: string) => Response) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = new URL(input);
        const highlight = /^\/highlights\/MLC\/category\/(MLC\d+)$/.exec(url.pathname);
        if (highlight) return highlights(highlight[1]);
        const category = /^\/categories\/(MLC\d+)$/.exec(url.pathname);
        if (category) {
          const id = category[1];
          return json(200, { id, children_categories: ROOT_CATEGORIES.includes(id) ? [{ id: `${id}9` }] : [] });
        }
        throw new Error(`Consulta inesperada a ${url.pathname}`);
      })
    );
  }

  /**
   * ML de mentira para la fuente de lo más buscado: cada raíz con una hija,
   * tres búsquedas por hija, todas de celulares, `perSearch` fichas por
   * búsqueda, y cada ficha con un ganador verde que deja buena comisión.
   */
  function stubSearchMl({ trendsStatus = 200, perSearch = 3 }: { trendsStatus?: number; perSearch?: number } = {}) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = new URL(input);
        const path = url.pathname;
        const category = /^\/categories\/(MLC\d+)$/.exec(path);
        if (category) {
          const id = category[1];
          return json(200, {
            id,
            children_categories: ROOT_CATEGORIES.includes(id) ? [{ id: `${id}9` }] : [],
            path_from_root: [{ id: 'MLC1051' }, { id }],
          });
        }
        const trend = /^\/trends\/MLC\/(MLC\d+)$/.exec(path);
        if (trend) {
          if (trendsStatus !== 200) return json(trendsStatus, { status: trendsStatus, code: BLOCK_CODE });
          return json(200, ['uno', 'dos', 'tres', 'cuatro'].map((n) => ({ keyword: `${trend[1]} ${n}` })));
        }
        if (path === '/sites/MLC/domain_discovery/search') return json(200, [{ domain_id: 'MLC-CELLPHONES' }]);
        if (path === '/products/search') {
          const q = (url.searchParams.get('q') ?? '').replace(/\s+/g, '-');
          return json(200, {
            results: Array.from({ length: perSearch }, (_, i) => ({ id: `P-${q}-${i}`, domain_id: 'MLC-CELLPHONES' })),
          });
        }
        const items = /^\/products\/([^/]+)\/items$/.exec(path);
        if (items) {
          return json(200, {
            paging: { total: 1 },
            results: [
              {
                item_id: `I-${items[1]}`,
                seller_id: 42,
                price: 300_000,
                original_price: 350_000,
                category_id: 'MLC1055',
                shipping: { free_shipping: true, logistic_type: 'fulfillment' },
                official_store_id: null,
              },
            ],
          });
        }
        const product = /^\/products\/([^/]+)$/.exec(path);
        if (product) {
          return json(200, {
            id: product[1],
            name: `Celular ${product[1]}`,
            domain_id: 'MLC-CELLPHONES',
            pictures: [{ url: `https://http2.mlstatic.com/D_${product[1]}.jpg` }],
            attributes: [{ id: 'BRAND', name: 'Marca', value_name: 'Samsung' }],
          });
        }
        if (path === '/users') {
          return json(
            200,
            (url.searchParams.get('ids') ?? '').split(',').map((id) => ({
              code: 200,
              body: { id: Number(id), nickname: 'TIENDA', seller_reputation: { level_id: '5_green', transactions: { total: 9000 } } },
            }))
          );
        }
        throw new Error(`Consulta inesperada a ${path}`);
      })
    );
  }

  const request = (query = '') =>
    new NextRequest(`https://comparatech-web.vercel.app/api/cron/prospect${query}`, {
      headers: { authorization: `Bearer ${SECRET}` },
    });

  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', SECRET);
    vi.stubEnv('DIGEST_TO', 'dueno@example.com');
    vi.stubEnv('HEALTHCHECK_PROSPECT_URL', 'https://hc.example.com/abc');
    for (const table of Object.keys(mocks.rows)) delete mocks.rows[table];
    mocks.upserts.length = 0;
    finish = vi.fn<typeof mocks.finish>(async () => {});
    ping = vi.fn<typeof mocks.ping>(async () => {});
    sendEmail = vi.fn<typeof mocks.sendEmail>(async () => ({ ok: true, id: 'correo-1' }) as const);
    mocks.finish = finish;
    mocks.ping = ping;
    mocks.sendEmail = sendEmail;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const key of Object.keys(digestOverrides)) delete digestOverrides[key];
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('si ML bloquea los destacados: corrida fallida con el motivo, correo con la línea arriba y aviso al healthcheck', async () => {
    stubMl(() => json(403, { blocked_by: 'PolicyAgent', status: 403, code: BLOCK_CODE }));

    const res = await prospectRoute(request('?fuente=destacados'));
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, highlighted: 0, inserted: 0 });
    expect(body.fuente_ml).toEqual({
      problema: { etapa: 'destacados', tipo: 'bloqueo', consultas: 7, fallidas: 7, estado: '403', codigo_ml: BLOCK_CODE },
      categorias: { consultas: 14, fallidas: 0, por_estado: {}, codigo_ml: null },
      destacados: { consultas: 7, fallidas: 7, por_estado: { '403': 7 }, codigo_ml: BLOCK_CODE },
    });
    expect(body.errores_ml).toEqual({ '/highlights/MLC/category/:id': 7 });

    // cron_runs: fallida, con la frase y el detalle.
    expect(finish).toHaveBeenCalledTimes(1);
    const [ok, summary, error] = finish.mock.calls[0];
    expect(ok).toBe(false);
    expect(summary).toEqual(body);
    expect(error).toBe(`${LINE_BLOCKED} (HTTP 403 ${BLOCK_CODE} en 7 de 7 consultas)`);

    // El correo sale igual, y lo primero que dice es el motivo.
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.to).toEqual(['dueno@example.com']);
    expect(mail.subject).toBe('ComparaTech · Falló la búsqueda de productos nuevos');
    expect(mail.text?.split('\n')[2]).toBe(`⚠ ${LINE_BLOCKED}`);
    expect(mail.html).toContain(LINE_BLOCKED);
    expect(mail.html).not.toContain('no pasó los filtros');

    expect(ping).toHaveBeenCalledWith('https://hc.example.com/abc', false);
  });

  it('con destacados de ML, la corrida queda ok y el correo no trae el aviso', async () => {
    // El único destacado ya está publicado: no hace falta mirar fichas ni ganadores.
    mocks.rows.products = [{ ml_product_id: 'MLC777', ml_family_id: null, price: 50_000 }];
    stubMl(() => json(200, { content: [{ id: 'MLC777', type: 'PRODUCT', position: 1 }] }));

    const res = await prospectRoute(request('?fuente=destacados'));
    expect(res.status).toBe(200);
    const body = await res.json();
    // Sin ?fuente=, la de siempre.
    expect(body).toMatchObject({ ok: true, fuente: 'destacados', highlighted: 1, already_known: 1, inspected: 0 });
    expect(body.fuente_ml.problema).toBeNull();
    expect(body.errores_ml).toEqual({});

    expect(finish).toHaveBeenCalledWith(true, body, undefined);
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.subject).toBe('ComparaTech · 4 días sin publicar · 0 listos para aprobar');
    expect(mail.text).not.toContain('⚠');
    expect(ping).toHaveBeenCalledWith('https://hc.example.com/abc', true);
  });

  it('una categoría con error entre varias que responden no tumba la corrida, pero queda anotada', async () => {
    mocks.rows.products = [{ ml_product_id: 'MLC777', ml_family_id: null, price: 50_000 }];
    const failing = `${ROOT_CATEGORIES[0]}9`;
    stubMl((id) =>
      id === failing
        ? json(400, { error: 'bad_request' })
        : json(200, { content: [{ id: 'MLC777', type: 'PRODUCT', position: 1 }] })
    );

    const res = await prospectRoute(request('?fuente=destacados'));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.fuente_ml.destacados).toEqual({ consultas: 7, fallidas: 1, por_estado: { '400': 1 }, codigo_ml: 'bad_request' });
    expect(body.errores_ml).toEqual({ '/highlights/MLC/category/:id': 1 });
  });

  it('una corrida de prueba (?dry=1) dice lo mismo, sin bitácora, correo ni healthcheck', async () => {
    stubMl(() => json(403, { status: 403, code: BLOCK_CODE }));

    const res = await prospectRoute(request('?dry=1&fuente=destacados'));
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, dry_run: true, digest: { ok: true, skipped: 'dry_run' } });
    expect(body.fuente_ml.problema.tipo).toBe('bloqueo');
    expect(finish).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
    expect(ping).toHaveBeenCalledWith(undefined, false);
  });

  describe('con la consulta de precios cerrada por Mercado Libre', () => {
    /** Lo que anota el refresco de precios en su última pasada (ver refreshStatusFromRuns). */
    const closedRefresh = () => [
      {
        started_at: new Date().toISOString(),
        finished_at: new Date().toISOString(),
        ok: true,
        summary: { revisados: 16, errores_transitorios: 16, consulta_de_precios_cerrada: true },
        error: null,
      },
    ];

    it('queda en pausa: no pide precios a ML (solo busca productos sin precio), y sin novedades tampoco manda el correo', async () => {
      mocks.rows.cron_runs = closedRefresh();
      digestOverrides.pricesClosed = true;
      const fetchMock = vi.fn(async (_url: string) => {
        throw new Error('Mercado Libre no responde');
      });
      vi.stubGlobal('fetch', fetchMock);

      const res = await prospectRoute(request());
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toMatchObject({
        ok: true,
        dry_run: false,
        fuente: 'busquedas',
        inserted: 0,
        expired: { expired: 0 },
        digest: { ok: true, skipped: 'sin novedades: no hay nada que aprobar ni arreglar' },
        errores_ml: {},
      });
      expect(body.en_pausa).toContain('Mercado Libre tiene cerrada la consulta de precios');
      // Desde el 16-12-2026 busca productos sin precio (lib/auto-candidates), pero nunca pide un precio.
      expect(body.found).toBeUndefined();
      expect(body.sin_precio).toBeDefined();
      const urls = fetchMock.mock.calls.map(([url]) => String(url));
      expect(urls.some((u) => u.includes('/items'))).toBe(false);
      expect(mocks.upserts).toEqual([]);

      // Queda anotada como bien hecha (no es una falla); el correo no sale porque no hay nada que hacer.
      expect(finish).toHaveBeenCalledWith(true, body, undefined);
      expect(sendEmail).not.toHaveBeenCalled();
      expect(ping).toHaveBeenCalledWith('https://hc.example.com/abc', true);
    });

    it('en pausa, un candidato viejo en la cola no hace que el correo llegue todos los días', async () => {
      mocks.rows.cron_runs = closedRefresh();
      Object.assign(digestOverrides, { pricesClosed: true, pendingTotal: 1, daysSinceLastApproval: 9 });
      vi.stubGlobal('fetch', vi.fn());

      const body = await (await prospectRoute(request())).json();
      expect(body.digest).toEqual({ ok: true, skipped: 'sin novedades: la cola solo tiene 1 con precio viejo y Mercado Libre no deja revisarlo' });
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it('si el correo falla, la pausa lo anota y avisa al healthcheck', async () => {
      mocks.rows.cron_runs = closedRefresh();
      // Un producto que necesita link nuevo: hay algo que contar, el correo sale.
      Object.assign(digestOverrides, { pricesClosed: true, needsLink: [{ name: 'Parlante' }] });
      vi.stubGlobal('fetch', vi.fn());
      sendEmail.mockResolvedValueOnce({ ok: false, error: 'sin cupo' } as never);

      const res = await prospectRoute(request());
      const body = await res.json();
      expect(body).toMatchObject({ ok: true, digest: { ok: false, error: 'sin cupo' } });
      expect(finish).toHaveBeenCalledWith(true, body, 'correo: sin cupo');
      expect(ping).toHaveBeenCalledWith('https://hc.example.com/abc', false);
    });

    it('una corrida de prueba en pausa no escribe ni manda correo', async () => {
      mocks.rows.cron_runs = closedRefresh();
      vi.stubGlobal('fetch', vi.fn());

      const body = await (await prospectRoute(request('?dry=1'))).json();
      expect(body).toMatchObject({ ok: true, dry_run: true, expired: { skipped: 'dry_run' }, digest: { ok: true, skipped: 'dry_run' } });
      expect(finish).not.toHaveBeenCalled();
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it('?forzar=1 busca igual (para probar a mano si Mercado Libre la reabrió)', async () => {
      mocks.rows.cron_runs = closedRefresh();
      stubSearchMl();

      const body = await (await prospectRoute(request('?forzar=1&dry=1'))).json();
      expect(body.en_pausa).toBeUndefined();
      expect(body).toMatchObject({ ok: true, fuente: 'busquedas', found: 120, would_insert: 40 });
    });

    it('si el refresco dejó de anotar que está cerrada, vuelve a buscar sola', async () => {
      mocks.rows.cron_runs = [{ ...closedRefresh()[0], summary: { revisados: 1297, actualizados: 3 } }];
      stubSearchMl();

      const body = await (await prospectRoute(request('?dry=1'))).json();
      expect(body.en_pausa).toBeUndefined();
      expect(body.found).toBe(120);
    });
  });

  describe('lo más buscado (la fuente de cada día)', () => {
    it('guarda hasta 40 candidatos, marcados como de búsquedas y sin puesto de más vendidos', async () => {
      stubSearchMl();

      // Sin ?fuente=, como la llama el cron cada día: lo más buscado.
      const res = await prospectRoute(request());
      expect(res.status).toBe(200);
      const body = await res.json();
      // (7 subcategorías × 4 búsquedas + 12 fijas) × 3 fichas, todas revisadas (el tope de esta fuente es 600).
      expect(body).toMatchObject({
        ok: true,
        fuente: 'busquedas',
        found: 120,
        inspected: 120,
        inserted: 40,
        would_insert: 40,
        over_daily_cap: 80,
        max_new_candidates: 40,
        busquedas_elegidas: 40,
        busquedas_en_catalogo: 40,
      });
      expect(body.fuente_ml.problema).toBeNull();
      expect(body.highlighted).toBeUndefined();

      const saved = mocks.upserts.filter((u) => u.table === 'product_candidates').flatMap((u) => u.rows);
      expect(saved).toHaveLength(40);
      for (const row of saved) {
        expect(row).toMatchObject({
          source: 'ml_trends',
          highlight_position: null,
          highlight_category_id: null,
          status: 'pending_review',
          seller_reputation: 'verde',
          category: 'celulares',
        });
      }
      // Primero la primera ficha de la búsqueda más frecuente de la primera categoría.
      expect(saved[0].ml_product_id).toBe(`P-${ROOT_CATEGORIES[0]}9-uno-0`);
      // Lo que pasó el tope no queda como descartado: vuelve mañana.
      expect(mocks.upserts.filter((u) => u.table === 'prospect_seen')).toEqual([]);

      expect(finish).toHaveBeenCalledWith(true, body, undefined);
    });

    it('si ML bloquea lo más buscado, la corrida falla y el correo lo dice', async () => {
      stubSearchMl({ trendsStatus: 403 });

      const res = await prospectRoute(request('?fuente=busquedas'));
      expect(res.status).toBe(502);
      const body = await res.json();
      expect(body.fuente_ml.problema).toEqual({
        etapa: 'tendencias',
        tipo: 'bloqueo',
        consultas: 7,
        fallidas: 7,
        estado: '403',
        codigo_ml: BLOCK_CODE,
      });
      const line = 'Mercado Libre bloqueó la lista de lo más buscado: hoy no se pudo buscar productos nuevos.';
      expect(finish.mock.calls[0][2]).toBe(`${line} (HTTP 403 ${BLOCK_CODE} en 7 de 7 consultas)`);
      expect(sendEmail.mock.calls[0][0].html).toContain(line);
      // Las búsquedas fijas no dependen de esa lista: lo que encontraron se guarda igual.
      const saved = mocks.upserts.filter((u) => u.table === 'product_candidates').flatMap((u) => u.rows);
      const fromExtra = EXTRA_SEARCHES.map((s) => `P-${s.replace(/\s+/g, '-')}-`);
      expect(saved.length).toBeGreaterThan(0);
      expect(saved.every((row) => fromExtra.some((prefix) => String(row.ml_product_id).startsWith(prefix)))).toBe(true);
    });
  });
});
