'use server';

/**
 * Acciones de la cola de candidatos (/admin/candidatos).
 *
 * Los links de afiliado son la única fuente de ingresos: cada acción
 * verifica quién la pide (requireAdmin), no publica un link de otra cuenta
 * ni un link directo cuya atribución nadie comprobó, y deja registro en
 * admin_audit_log.
 */

import { getSupabaseAdmin } from '@/lib/supabase/server';
import { isMissingSchemaError } from '@/lib/supabase/errors';
import { mapWithConcurrency } from '@/lib/ml-catalog';
import { requireAdmin } from '@/lib/admin-auth';
import { logAdminEvent } from '@/lib/admin-audit';
import { directLinksUsable } from '@/lib/admin-settings';
import { checkAffiliateOwnership, inspectAffiliateLink } from '@/lib/affiliate-link';
import { expectedAffiliateOwner, readAffiliateSettings, rememberAffiliateParams } from '@/lib/settings';
import { directAffiliateUrl } from '@/lib/outbound';
import { assignSlugs, baseSlug, suffixedSlug } from '@/lib/candidate-slugs';
import { MAX_BATCH, extractAffiliateLinks, matchLinksToTargets } from '@/lib/link-batch';
import { isRejectReason } from '@/lib/candidate-sort';
import type { ApproveResult, BatchItemResult, BatchResult } from '@/lib/batch-result';
import {
  DIRECT_NOT_CONFIRMED,
  affiliateUrlError,
  approveCandidateCore,
  markReviewedBy,
  priceWithin,
  promote,
  readTakenSlugs,
  refreshPublic,
  withOptionalColumns,
} from '@/lib/candidate-approve';

const VARIANT_SKIPPED = 'Se omitió otro color del mismo modelo';
const OUT_OF_TIME = 'No alcanzó el tiempo en esta tanda: sigue en la cola, apruébalo de nuevo.';
/** Tope para rechazar o recuperar de una vez: una página de la cola con margen. */
const MAX_REVIEW = 200;
/**
 * Candidatos que se publican a la vez dentro de una tanda. Cada uno son dos
 * escrituras; de a uno, 30 candidatos tardaban unos 10 segundos solo en esto.
 */
const PROMOTE_CONCURRENCY = 5;
/**
 * La acción tiene 60 segundos (maxDuration del layout del admin). Pasado
 * este punto no se empieza a publicar otro candidato: los que faltan siguen
 * en la cola y se avisa, en vez de que Vercel corte la acción a medias.
 * Publicar la tanda toma un par de segundos; el plazo es largo porque, con
 * links pegados, abrir cada link para verificarlo se lleva la mayor parte.
 */
const PROMOTE_DEADLINE_MS = 45_000;

type SupabaseAdmin = NonNullable<ReturnType<typeof getSupabaseAdmin>>;
/**
 * Publica un candidato.
 *
 * El link se valida ANTES de publicar: si es de otra cuenta o lleva a otra
 * ficha, no se aprueba. Así se evitan casos como el de un Blik Gris cuyo
 * link abría el Negro, que antes solo se descubrían cuando alguien reclamaba.
 *
 * Sin link pegado, solo se arma el link directo si los links directos están
 * encendidos Y la prueba de atribución está confirmada (directLinksUsable).
 */
export async function approveCandidate(candidateId: string, affiliateUrl: string): Promise<ApproveResult> {
  const actor = await requireAdmin();
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: 'Supabase admin no configurado' };
  return approveCandidateCore(admin, candidateId, affiliateUrl, actor);
}

/**
 * Aprueba varios candidatos de una vez.
 *
 * Se pega lo que devolvió el generador de links de Mercado Libre para las
 * URLs que entregó el admin, y cada link se asigna a su candidato (ver
 * lib/link-batch). Sin pegar nada, solo se usan links directos si su
 * atribución está comprobada. `candidateIds` va en el mismo orden en que se
 * entregaron las URLs.
 */
export async function approveBatch(candidateIds: string[], pasted: string): Promise<BatchResult> {
  const actor = await requireAdmin();
  const startedAt = Date.now();
  const elapsed = () => Date.now() - startedAt;
  if (candidateIds.length === 0) return { ok: false, error: 'No hay candidatos seleccionados' };
  if (candidateIds.length > MAX_BATCH) return { ok: false, error: `Máximo ${MAX_BATCH} candidatos por tanda` };

  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: 'Supabase admin no configurado' };

  const { data, error } = await admin
    .from('product_candidates')
    .select('id, name, ml_product_id, ml_family_id, category, source, price, status')
    .in('id', candidateIds);
  if (error) return { ok: false, error: error.message };

  type Row = {
    id: string;
    name: string;
    ml_product_id: string;
    ml_family_id: string | null;
    category: string;
    source: string | null;
    price: number;
    status: string;
  };
  const rows = new Map(((data ?? []) as Row[]).map((c) => [c.id, c]));
  const candidates = candidateIds
    .map((id) => rows.get(id))
    .filter((c): c is Row => Boolean(c) && c!.status === 'pending_review');

  // Un modelo en varios colores se publica una sola vez, en el color más
  // barato: el sitio muestra una tarjeta por familia y dos productos de la
  // misma familia competirían entre sí.
  const cheapestByFamily = new Map<string, Row>();
  for (const c of candidates) {
    if (!c.ml_family_id) continue;
    const best = cheapestByFamily.get(c.ml_family_id);
    if (!best || c.price < best.price || (c.price === best.price && c.id < best.id)) {
      cheapestByFamily.set(c.ml_family_id, c);
    }
  }
  const skipped = new Set(
    candidates.filter((c) => c.ml_family_id && cheapestByFamily.get(c.ml_family_id)?.id !== c.id).map((c) => c.id)
  );

  const usable = await directLinksUsable(admin);
  const expected = await expectedAffiliateOwner(admin);

  // Qué link le toca a cada candidato.
  const links = new Map<string, { url: string; itemId: string | null; verified: boolean }>();
  const failed = new Map<string, string>();
  const foreign = new Map<string, string>();
  let match: Awaited<ReturnType<typeof matchLinksToTargets>> | null = null;

  if (pasted.trim()) {
    // Se cotejan también los colores omitidos: así el orden de los links
    // sigue calzando con el de las URLs que se copiaron.
    match = await matchLinksToTargets(
      pasted,
      candidates.map((c) => ({ id: c.id, mlProductId: c.ml_product_id })),
      expected
    );
    if (match.linksFound === 0) {
      return { ok: false, error: 'No encontré links de Mercado Libre (meli.la) en lo que pegaste.' };
    }
    for (const a of match.assigned) {
      if (skipped.has(a.targetId)) continue;
      // Misma regla que al aprobar de a uno. matchLinksToTargets ya deja
      // fuera los links de otra cuenta; esto cubre lo que llegue igual.
      const ownership = a.info ? checkAffiliateOwnership(a.info, expected) : null;
      if (ownership) {
        foreign.set(a.targetId, ownership);
        continue;
      }
      const urlError = affiliateUrlError(a.url, usable);
      if (urlError) {
        failed.set(a.targetId, urlError);
        continue;
      }
      links.set(a.targetId, { url: a.url, itemId: a.info?.itemId ?? null, verified: a.verified });
    }

    // Un link de otra cuenta no se asigna, pero conviene decir de qué
    // producto era: la inspección quedó memoizada y no se vuelve a abrir.
    if (match.rejected.length > 0) {
      const ordered = extractAffiliateLinks(pasted);
      const byPosition = ordered.length === candidates.length;
      const byProduct = new Map(candidates.map((c) => [c.ml_product_id, c.id]));
      for (const r of match.rejected) {
        const inspected = await inspectAffiliateLink(r.url);
        const featured = inspected.ok ? inspected.info.featuredProductId : null;
        const index = ordered.indexOf(r.url);
        const targetId =
          (featured ? byProduct.get(featured) : undefined) ??
          (byPosition && index >= 0 ? candidates[index]?.id : undefined);
        if (targetId && !links.has(targetId) && !skipped.has(targetId)) {
          const ownership = inspected.ok ? checkAffiliateOwnership(inspected.info, expected) : null;
          foreign.set(targetId, ownership ?? r.reason);
        }
      }
    }

    const withParams = match.assigned.find(
      (a) => a.info?.mattWord && a.info?.mattTool && links.has(a.targetId)
    );
    if (withParams) await rememberAffiliateParams(admin, withParams.info!.mattWord, withParams.info!.mattTool);
  } else {
    if (!usable) return { ok: false, error: DIRECT_NOT_CONFIRMED };
    const settings = await readAffiliateSettings(admin);
    for (const c of candidates) {
      if (skipped.has(c.id)) continue;
      const direct = directAffiliateUrl(c.ml_product_id, settings);
      // Se arma desde la ficha misma: no puede apuntar a otra.
      if (direct) links.set(c.id, { url: direct, itemId: null, verified: true });
    }
  }

  // Varios a la vez. Los slugs se reparten antes: en paralelo, dos candidatos
  // con el mismo nombre tomarían el mismo slug antes de que cualquiera de los
  // dos se guardara.
  const toPromote = candidates.filter((c) => links.has(c.id));
  const slugs = assignSlugs(
    toPromote,
    await readTakenSlugs(
      admin,
      toPromote.map((c) => baseSlug(c.name))
    )
  );
  const productByCandidate = new Map<string, string>();
  await mapWithConcurrency(toPromote, PROMOTE_CONCURRENCY, async (c) => {
    if (elapsed() > PROMOTE_DEADLINE_MS) {
      failed.set(c.id, OUT_OF_TIME);
      return;
    }
    const link = links.get(c.id)!;
    const slug = slugs.get(c.id) ?? suffixedSlug(c.name, c.id);
    try {
      const promoted = await promote(admin, c, link.url, link.itemId, link.verified, slug);
      if (!promoted.ok) failed.set(c.id, promoted.error);
      else if (promoted.productId) productByCandidate.set(c.id, promoted.productId);
    } catch (err) {
      // Uno que se cae (un corte de red a media escritura) no puede botar la
      // tanda: los que ya se publicaron tienen que informarse igual.
      console.error(`[candidatos] no se pudo aprobar ${c.id}:`, err);
      failed.set(c.id, 'Falló la conexión con la base. Si sigue en la cola, apruébalo de nuevo.');
    }
  });

  // En el orden de la tanda, no en el que terminó cada escritura.
  const approvedIds = candidates.filter((c) => productByCandidate.has(c.id)).map((c) => c.id);
  await markReviewedBy(admin, approvedIds, actor);

  // El registro va antes de consultar precios: lo publicado tiene que quedar
  // anotado aunque la acción no alcance a responder (ML lento, Vercel la
  // corta). Cómo quedó cada producto se ve en el catálogo.
  if (approvedIds.length > 0) {
    await logAdminEvent(admin, {
      actor,
      action: 'aprobar',
      target: `${approvedIds.length} candidatos`,
      after: { count: approvedIds.length, ids: approvedIds, direct: !pasted.trim() },
    });
  }

  const outcomes = await priceWithin(
    admin,
    approvedIds.map((id) => productByCandidate.get(id)!),
    startedAt
  );
  if (approvedIds.length > 0) {
    refreshPublic(approvedIds.map((id) => rows.get(id)?.category ?? ''));
  }

  const items: BatchItemResult[] = candidates.map((c) => {
    const base = { id: c.id, name: c.name, verified: links.get(c.id)?.verified ?? false };
    if (skipped.has(c.id)) return { ...base, outcome: 'omitido_variante', detail: VARIANT_SKIPPED };
    if (foreign.has(c.id)) return { ...base, outcome: 'otra_cuenta', detail: foreign.get(c.id) };
    if (failed.has(c.id)) return { ...base, outcome: 'error', detail: failed.get(c.id) };
    const productId = productByCandidate.get(c.id);
    if (!productId) return { ...base, outcome: 'sin_link' };
    return { ...base, outcome: outcomes.get(productId) ?? 'pendiente' };
  });

  return {
    ok: true,
    items,
    wrongLinks: match?.wrong ?? [],
    // El motivo va pegado al link: el panel muestra esta lista tal cual.
    unmatchedLinks: (match?.unmatched ?? []).map((url) => {
      const reason = match?.rejected.find((r) => r.url === url)?.reason;
      return reason ? `${url} (${reason})` : url;
    }),
    linksFound: match?.linksFound ?? 0,
  };
}

type ReviewResult = { ok: true; ids: string[] } | { ok: false; error: string };

function cleanIds(ids: string[]): string[] {
  return Array.from(new Set(ids.filter((id) => typeof id === 'string' && id.length > 0)));
}

/**
 * Rechaza candidatos pendientes. Devuelve los que de verdad cambiaron, para
 * que "Deshacer" recupere exactamente esos.
 *
 * No revalida la página: la tarjeta la quita el cliente al instante, y
 * releer 200 candidatos por cada rechazo haría lenta la revisión.
 */
export async function rejectCandidates(candidateIds: string[], reason?: string | null): Promise<ReviewResult> {
  const actor = await requireAdmin();
  const ids = cleanIds(candidateIds);
  if (ids.length === 0) return { ok: true, ids: [] };
  if (ids.length > MAX_REVIEW) return { ok: false, error: `Máximo ${MAX_REVIEW} candidatos de una vez` };

  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: 'Supabase admin no configurado' };

  const rejectReason = isRejectReason(reason) ? reason : null;
  const { data, error } = await withOptionalColumns<{ id: string }[]>(
    {
      status: 'rejected',
      reviewed_at: new Date().toISOString(),
      reviewed_by: actor,
      reject_reason: rejectReason,
    },
    (patch) =>
      admin.from('product_candidates').update(patch).in('id', ids).eq('status', 'pending_review').select('id')
  );
  if (error) return { ok: false, error: error.message };

  const changed = (data ?? []).map((r) => r.id);
  if (changed.length > 0) {
    await logAdminEvent(admin, {
      actor,
      action: 'rechazar',
      target: changed.length === 1 ? changed[0] : `${changed.length} candidatos`,
      after: { count: changed.length, ids: changed, reason: rejectReason },
    });
  }
  return { ok: true, ids: changed };
}

export async function rejectCandidate(candidateId: string, reason?: string | null): Promise<ReviewResult> {
  return rejectCandidates([candidateId], reason);
}

/**
 * Devuelve a la cola candidatos rechazados o vencidos ("Deshacer" y la
 * vista de rechazados). Solo toca esos estados: un aprobado ya es producto
 * y no puede volver a la cola.
 *
 * reviewed_at queda con la hora de la recuperación (y reviewed_by en null,
 * así no cuenta como revisado hoy): el vencimiento de pendientes exige que
 * prospected_at Y reviewed_at tengan más de 30 días. Con reviewed_at en null,
 * un candidato antiguo recuperado se volvía a vencer esa misma noche.
 */
export async function restoreCandidates(candidateIds: string[]): Promise<ReviewResult> {
  const actor = await requireAdmin();
  const ids = cleanIds(candidateIds);
  if (ids.length === 0) return { ok: true, ids: [] };
  if (ids.length > MAX_REVIEW) return { ok: false, error: `Máximo ${MAX_REVIEW} candidatos de una vez` };

  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: 'Supabase admin no configurado' };

  const { data, error } = await withOptionalColumns<{ id: string }[]>(
    { status: 'pending_review', reviewed_at: new Date().toISOString(), reject_reason: null, reviewed_by: null },
    (patch) =>
      admin
        .from('product_candidates')
        .update(patch)
        .in('id', ids)
        .in('status', ['rejected', 'expired'])
        .select('id')
  );
  if (error) return { ok: false, error: error.message };

  const changed = (data ?? []).map((r) => r.id);
  if (changed.length > 0) {
    await logAdminEvent(admin, {
      actor,
      action: 'recuperar',
      target: changed.length === 1 ? changed[0] : `${changed.length} candidatos`,
      after: { count: changed.length, ids: changed },
    });
  }
  return { ok: true, ids: changed };
}

/**
 * Motivo elegido después de rechazar (los chips del aviso "Rechazaste N").
 * Va aparte para que rechazar siga siendo un solo toque: el motivo es
 * opcional y no puede frenar la revisión.
 */
export async function setRejectReason(
  candidateIds: string[],
  reason: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await requireAdmin();
  const ids = cleanIds(candidateIds);
  if (ids.length === 0) return { ok: true };
  if (ids.length > MAX_REVIEW) return { ok: false, error: `Máximo ${MAX_REVIEW} candidatos de una vez` };
  if (!isRejectReason(reason)) return { ok: false, error: 'Motivo desconocido' };

  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: 'Supabase admin no configurado' };

  const { error } = await admin
    .from('product_candidates')
    .update({ reject_reason: reason, reviewed_by: actor })
    .in('id', ids)
    .eq('status', 'rejected');
  if (error) {
    return {
      ok: false,
      error: isMissingSchemaError(error)
        ? 'El motivo se podrá guardar cuando se aplique la migración 0014.'
        : error.message,
    };
  }
  return { ok: true };
}
