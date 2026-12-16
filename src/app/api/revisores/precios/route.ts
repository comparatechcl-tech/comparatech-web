import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { getReviewerNames } from '@/lib/admin-roles';
import { markUnavailableCore, productIdByMl, saveManualPriceCore } from '@/lib/manual-price-save';
import { isReviewerApiAuthorized, parseImportBody, type ImportItem } from '@/lib/reviewer-api';
import { parsePesos } from '@/lib/manual-price';
import { decideReviewerPrice } from '@/lib/reviewer-guard';
import { readHoldProduct, recordHold } from '@/lib/reviewer-holds-db';
import { findPendingAutoCandidate, settleAutoCandidate } from '@/lib/auto-candidates';
import { minCommissionFromEnv } from '@/lib/prospect-filter';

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
 *
 * Desde el 07-12-2026 (lib/reviewer-guard), lo que una persona tiene que ver
 * queda 'retenido' y lo confirma el dueño en /admin/precios/retenidos: un
 * "ya no se vende" de algo a la venta, y un cambio de 40% o más (aunque
 * venga con `confirmar`). Un tachado de más de 3 veces el precio (o de 2,5
 * si es nuevo), o que no lo supera, se descarta y el precio se guarda sin él (`tachado_descartado`).
 *
 * Desde el 16-12-2026 la lista trae al final productos nuevos (`nuevo: true`,
 * lib/auto-candidates) que todavía no están en el sitio. Su precio los
 * publica al tiro ('publicado') si deja la comisión mínima; si no, o con
 * "ya no se vende", no entran ('descartado').
 */

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type ItemResult =
  | {
      estado: 'guardado';
      id: string;
      precio: number;
      tachado: number | null;
      cambio: boolean;
      volvio_al_sitio: boolean;
      tachado_descartado: boolean;
    }
  | { estado: 'retenido'; id: string; mensaje: string }
  | { estado: 'en_pausa'; id: string; estaba_a_la_venta: boolean; retirado: boolean }
  | { estado: 'confirmar'; id: string; mensaje: string }
  | {
      estado: 'publicado';
      id: string;
      slug: string;
      precio: number;
      tachado: number | null;
      tachado_descartado: boolean;
      en_pausa: boolean;
    }
  | { estado: 'descartado'; id: string; mensaje: string }
  | { estado: 'error'; id: string | null; mensaje: string };

async function handle(admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>, actor: string, item: ImportItem): Promise<ItemResult> {
  const id = item.id ?? (item.ml_id ? await productIdByMl(admin, item.ml_id) : null);
  const product = id ? await readHoldProduct(admin, id) : null;
  if (!product || !id) {
    // ¿Es un producto nuevo de la lista (candidato automático)? Con su precio se publica solo.
    const candidate = await findPendingAutoCandidate(admin, { id: item.id, mlId: item.ml_id });
    if (candidate) return settleAutoCandidate(admin, actor, candidate, item, minCommissionFromEnv());
    if (!id) return { estado: 'error', id: null, mensaje: `No hay en el sitio un producto con la ficha ${item.ml_id}.` };
    return { estado: 'error', id, mensaje: 'Ese producto ya no existe.' };
  }

  if (item.ya_no_se_vende) {
    // Ya en pausa: anotarlo de nuevo no saca nada del sitio.
    if (!product.is_active) {
      const r = await markUnavailableCore(admin, actor, id);
      return r.ok ? { estado: 'en_pausa', id, estaba_a_la_venta: r.wasOnSale, retirado: r.retired } : { estado: 'error', id, mensaje: r.error };
    }
    await recordHold(admin, actor, product, 'ya_no_se_vende', { reason: 'Un revisor dice que ya no se vende.' });
    return { estado: 'retenido', id, mensaje: 'Sigue a la venta hasta que el dueño confirme que ya no se vende.' };
  }

  const price = parsePesos(item.precio);
  const list = parsePesos(item.tachado);
  let rawList: unknown = item.tachado;
  let listDropped = false;
  if (typeof price === 'number' && list !== undefined) {
    const decision = decideReviewerPrice(product.price, price, list, product.original_price);
    if (decision.kind === 'hold') {
      await recordHold(admin, actor, product, 'precio', { price, listPrice: decision.listPrice, reason: decision.reason });
      return { estado: 'retenido', id, mensaje: decision.reason };
    }
    rawList = decision.listPrice;
    listDropped = decision.listDropped;
  }
  // Lo que no se entiende (precio vacío o con letras) lo contesta saveManualPriceCore con su mensaje.
  const r = await saveManualPriceCore(admin, actor, id, item.precio, rawList, item.confirmar);
  if (r.ok) {
    return {
      estado: 'guardado',
      id,
      precio: r.price,
      tachado: r.listPrice,
      cambio: r.changed,
      volvio_al_sitio: r.reactivated,
      tachado_descartado: listDropped,
    };
  }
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
  const resumen = { guardados: 0, en_pausa: 0, retenidos: 0, confirmar: 0, publicados: 0, descartados: 0, errores: 0 };
  for (const r of resultados) {
    if (r.estado === 'guardado') resumen.guardados++;
    else if (r.estado === 'publicado') resumen.publicados++;
    else if (r.estado === 'descartado') resumen.descartados++;
    else if (r.estado === 'en_pausa') resumen.en_pausa++;
    else if (r.estado === 'retenido') resumen.retenidos++;
    else if (r.estado === 'confirmar') resumen.confirmar++;
    else resumen.errores++;
  }
  return NextResponse.json({ revisor: actor, ...resumen, resultados }, { headers: { 'Cache-Control': 'no-store' } });
}
