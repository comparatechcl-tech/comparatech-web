import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { getReviewerNames } from '@/lib/admin-roles';
import { markUnavailableCore, productIdByMl, saveManualPriceCore } from '@/lib/manual-price-save';
import { isReviewerApiAuthorized, parseImportBody, type ImportItem } from '@/lib/reviewer-api';

/**
 * Los precios que vio un revisor externo, de vuelta al sitio (lib/reviewer-api).
 *
 *   POST /api/revisores/precios
 *   Authorization: Bearer <REVISORES_TOKEN>
 *   { "revisor": "ana", "precios": [
 *       { "id": "<id del sitio>", "precio": 16990, "tachado": 19990 },
 *       { "ml_id": "MLC41251575", "precio": 17990, "confirmar": true },
 *       { "ml_id": "MLC1", "ya_no_se_vende": true } ] }
 *
 * Cada precio se guarda por el mismo camino que el botón de /admin/precios
 * (lib/manual-price-save): queda como precio de hoy por 24 horas, entra al
 * historial, el sitio se rearma y en Actividad figura el nombre del revisor.
 * Un salto grande respecto del precio guardado vuelve como 'confirmar' y no
 * se guarda hasta que llegue con `confirmar: true` (casi siempre es un dígito
 * de más o de menos). Hasta 200 precios por llamada; se responde uno por uno.
 */

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type ItemResult =
  | { estado: 'guardado'; id: string; precio: number; tachado: number | null; cambio: boolean; volvio_al_sitio: boolean }
  | { estado: 'en_pausa'; id: string; estaba_a_la_venta: boolean }
  | { estado: 'confirmar'; id: string; mensaje: string }
  | { estado: 'error'; id: string | null; mensaje: string };

async function handle(admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>, actor: string, item: ImportItem): Promise<ItemResult> {
  const id = item.id ?? (item.ml_id ? await productIdByMl(admin, item.ml_id) : null);
  if (!id) return { estado: 'error', id: null, mensaje: `No hay en el sitio un producto con la ficha ${item.ml_id}.` };

  if (item.ya_no_se_vende) {
    const r = await markUnavailableCore(admin, actor, id);
    return r.ok ? { estado: 'en_pausa', id, estaba_a_la_venta: r.wasOnSale } : { estado: 'error', id, mensaje: r.error };
  }
  const r = await saveManualPriceCore(admin, actor, id, item.precio, item.tachado, item.confirmar);
  if (r.ok) return { estado: 'guardado', id, precio: r.price, tachado: r.listPrice, cambio: r.changed, volvio_al_sitio: r.reactivated };
  if ('confirm' in r) return { estado: 'confirmar', id, mensaje: r.confirm };
  return { estado: 'error', id, mensaje: r.error };
}

export async function POST(req: NextRequest) {
  if (!isReviewerApiAuthorized(req)) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: 'Supabase admin no configurado' }, { status: 500 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'El cuerpo no es JSON válido.' }, { status: 400 });
  }
  const parsed = parseImportBody(body, getReviewerNames());
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  // Los mismos nombres que en el admin: en Actividad y en el Resumen se ve quién anotó qué.
  const actor = parsed.revisor;
  const resultados: ItemResult[] = [];
  for (const item of parsed.items) {
    try {
      resultados.push(await handle(admin, actor, item));
    } catch (err) {
      resultados.push({ estado: 'error', id: item.id, mensaje: err instanceof Error ? err.message : String(err) });
    }
  }
  const resumen = { guardados: 0, en_pausa: 0, confirmar: 0, errores: 0 };
  for (const r of resultados) {
    if (r.estado === 'guardado') resumen.guardados++;
    else if (r.estado === 'en_pausa') resumen.en_pausa++;
    else if (r.estado === 'confirmar') resumen.confirmar++;
    else resumen.errores++;
  }
  return NextResponse.json({ revisor: actor, ...resumen, resultados }, { headers: { 'Cache-Control': 'no-store' } });
}
