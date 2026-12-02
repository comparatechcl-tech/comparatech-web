import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { mlProductUrl } from '@/lib/ml-urls';
import { priceState } from '@/lib/price-freshness';
import { SITE_URL } from '@/lib/site';
import { isReviewerApiAuthorized, toCatalogCsv, type CatalogRow } from '@/lib/reviewer-api';

/**
 * El catálogo completo, en vivo y solo lectura, para un sistema externo
 * (pedido del dueño, 02-12-2026). Es la base de productos del sitio tal como
 * está en este momento, sin ordenar por interés: para eso está
 * /api/revisores/productos.
 *
 *   GET /api/revisores/catalogo?pagina=1&formato=json|csv
 *   Authorization: Bearer <REVISORES_TOKEN>
 *
 * De a 500 por página (Supabase corta en 1.000). `siguiente` trae el número
 * de la página que sigue, o null al final. Solo lo visible en el sitio: sin
 * los productos ocultos ni los borrados. Sin links de afiliado: la ficha de
 * Mercado Libre va limpia (abrirla no cuenta como clic).
 */

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const PAGE = 500;
const COLUMNS = 'id, slug, name, brand, category, price, original_price, price_checked_at, ml_product_id, is_active, created_at';

type Row = {
  id: string;
  slug: string;
  name: string;
  brand: string | null;
  category: string;
  price: number;
  original_price: number | null;
  price_checked_at: string | null;
  ml_product_id: string | null;
  is_active: boolean;
  created_at: string;
};

function query(admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>, from: number, withDeleted: boolean) {
  let q = admin.from('products').select(COLUMNS).eq('is_hidden', false);
  if (withDeleted) q = q.is('deleted_at', null);
  return q.order('created_at', { ascending: true }).order('id', { ascending: true }).range(from, from + PAGE - 1);
}

export async function GET(req: NextRequest) {
  if (!isReviewerApiAuthorized(req)) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: 'Supabase admin no configurado' }, { status: 500 });

  const sp = req.nextUrl.searchParams;
  const wanted = Number(sp.get('pagina'));
  const page = Number.isFinite(wanted) && wanted >= 1 ? Math.floor(wanted) : 1;
  const format = sp.get('formato') === 'csv' ? 'csv' : 'json';
  const from = (page - 1) * PAGE;

  // deleted_at es de la migración 0017: si todavía no está, se lee sin ese filtro.
  let read = await query(admin, from, true);
  if (read.error && /deleted_at/.test(read.error.message)) read = await query(admin, from, false);
  if (read.error) return NextResponse.json({ error: read.error.message }, { status: 500 });

  const now = new Date();
  const rows: CatalogRow[] = ((read.data ?? []) as unknown as Row[]).map((r) => ({
    id: r.id,
    ml_id: r.ml_product_id ?? '',
    nombre: r.name,
    marca: r.brand?.trim() || null,
    categoria: r.category,
    link: r.ml_product_id ? mlProductUrl(r.ml_product_id) : '',
    ficha: `${SITE_URL}/producto/${r.slug}`,
    precio: r.price,
    tachado: typeof r.original_price === 'number' && r.original_price > r.price ? r.original_price : null,
    revisado_el: r.price_checked_at ?? null,
    estado: priceState(r.price_checked_at, now.getTime()),
    a_la_venta: r.is_active,
    agregado_el: r.created_at,
  }));
  const siguiente = rows.length === PAGE ? page + 1 : null;

  if (format === 'csv') {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(now);
    return new NextResponse(toCatalogCsv(rows), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="comparatech-catalogo-${day}-p${page}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  }
  return NextResponse.json(
    { generado_el: now.toISOString(), pagina: page, por_pagina: PAGE, total_pagina: rows.length, siguiente, productos: rows },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
