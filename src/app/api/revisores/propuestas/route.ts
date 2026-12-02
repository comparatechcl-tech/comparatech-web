import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { getMlToken, mlTokenError } from '@/lib/ml-enrichment';
import { getReviewerNames } from '@/lib/admin-roles';
import { logAdminEvent } from '@/lib/admin-audit';
import { directLinksUsable } from '@/lib/admin-settings';
import { readAffiliateSettings } from '@/lib/settings';
import { minCommissionFromEnv } from '@/lib/prospect-filter';
import { REVIEWER_CANDIDATE_SOURCE, inspectCatalogProduct, saveManualCandidate, type ReviewContext } from '@/lib/manual-add';
import { isReviewerApiAuthorized, parseProposalBody, type ProposalItem } from '@/lib/reviewer-api';

/**
 * Productos nuevos que propone un revisor externo (pedido del dueño,
 * 02-12-2026). Cada uno queda en la cola de Candidatos, con el precio que la
 * persona vio en la ficha: el dueño lo aprueba o lo rechaza en
 * /admin/candidatos. Nada se publica solo.
 *
 *   POST /api/revisores/propuestas
 *   Authorization: Bearer <REVISORES_TOKEN>
 *   { "revisor": "ana", "solo_revisar": false,
 *     "productos": [ { "ml_id": "MLC123", "precio": 129990, "tachado": 149990 },
 *                    { "link": "https://www.mercadolibre.cl/p/MLC456", "precio": 59990 } ] }
 *
 * Se revisa igual que "Agregar desde Mercado Libre": la ficha tiene que
 * existir, tener nombre y foto, caer en una categoría del sitio y no estar
 * ya en él. Con la consulta de precios de ML cerrada (23-11-2026), el precio
 * del revisor es el que entra, como el de un aviso del canal, sin datos del
 * vendedor. `solo_revisar: true` contesta lo mismo sin guardar nada.
 */

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type Outcome = 'en_cola' | 'ya_en_sitio' | 'ya_en_cola' | 'no_existe' | 'no_se_puede' | 'error';

interface ItemResult {
  ml_id: string;
  enviado: string;
  estado: Outcome;
  nombre?: string;
  categoria?: string | null;
  mensaje?: string;
}

async function reviewContext(): Promise<ReviewContext | { error: string }> {
  const admin = getSupabaseAdmin();
  if (!admin) return { error: 'Supabase admin no configurado' };
  const token = await getMlToken();
  if (!token) return { error: `No se pudo conectar con Mercado Libre (${mlTokenError() ?? 'sin detalle'}). Intenta de nuevo.` };
  const usable = await directLinksUsable(admin);
  const settings = usable ? await readAffiliateSettings(admin) : null;
  return {
    admin,
    token,
    affiliate: settings ? { word: settings.word, tool: settings.tool } : null,
    minCommission: minCommissionFromEnv(),
  };
}

async function handle(ctx: ReviewContext, actor: string, item: ProposalItem, dryRun: boolean, seenAt: string): Promise<ItemResult> {
  const base = { ml_id: item.ml_id, enviado: item.raw };
  const inspected = await inspectCatalogProduct(item.ml_id, item.raw, ctx, { price: item.precio, listPrice: item.tachado, seenAt });
  if ('notFound' in inspected) {
    return { ...base, estado: 'no_existe', mensaje: `Mercado Libre no tiene una ficha con el código ${item.ml_id}.` };
  }
  const { preview, candidate } = inspected;
  const named = { ...base, nombre: preview.name, categoria: preview.category };
  if (preview.state === 'en_sitio') return { ...named, estado: 'ya_en_sitio', mensaje: 'Este producto ya está en el sitio.' };
  if (!candidate) return { ...named, estado: 'no_se_puede', mensaje: preview.reason ?? 'No se puede agregar este producto.' };
  const already = preview.state === 'en_cola';
  if (dryRun) return { ...named, estado: already ? 'ya_en_cola' : 'en_cola' };

  // Lo propuso un revisor con el precio que vio: el sitio lo tratará como precio revisado a mano.
  const saved = await saveManualCandidate(ctx.admin, { ...candidate, source: REVIEWER_CANDIDATE_SOURCE });
  if (!saved.ok) return { ...named, estado: 'error', mensaje: saved.error };

  await logAdminEvent(ctx.admin, {
    actor,
    action: 'agregar_desde_ml',
    target: saved.id,
    after: { ml_product_id: item.ml_id, name: preview.name, price: item.precio, origen: 'propuesta de revisor', publish: false },
  });
  return { ...named, estado: already ? 'ya_en_cola' : 'en_cola' };
}

export async function POST(req: NextRequest) {
  if (!isReviewerApiAuthorized(req)) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'El cuerpo no es JSON válido.' }, { status: 400 });
  }
  const parsed = parseProposalBody(body, getReviewerNames());
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const ctx = await reviewContext();
  if ('error' in ctx) return NextResponse.json({ error: ctx.error }, { status: 503 });

  const seenAt = new Date().toISOString();
  const resultados: ItemResult[] = [];
  for (const item of parsed.items) {
    try {
      resultados.push(await handle(ctx, parsed.revisor, item, parsed.soloRevisar, seenAt));
    } catch (err) {
      resultados.push({ ml_id: item.ml_id, enviado: item.raw, estado: 'error', mensaje: err instanceof Error ? err.message : String(err) });
    }
  }
  for (const r of parsed.rechazados) {
    resultados.push({ ml_id: '', enviado: r.raw, estado: 'no_se_puede', mensaje: r.mensaje });
  }
  const enCola = resultados.filter((r) => r.estado === 'en_cola').length;
  if (enCola > 0 && !parsed.soloRevisar) revalidatePath('/admin/candidatos');

  return NextResponse.json(
    {
      revisor: parsed.revisor,
      solo_revisar: parsed.soloRevisar,
      en_cola: enCola,
      ya_en_sitio: resultados.filter((r) => r.estado === 'ya_en_sitio').length,
      ya_en_cola: resultados.filter((r) => r.estado === 'ya_en_cola').length,
      no_se_puede: resultados.filter((r) => r.estado === 'no_se_puede' || r.estado === 'no_existe').length,
      errores: resultados.filter((r) => r.estado === 'error').length,
      resultados,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
