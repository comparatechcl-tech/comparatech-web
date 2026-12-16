import type { SupabaseClient } from '@supabase/supabase-js';
import { AUTO_CANDIDATE_SOURCE } from '@/lib/auto-candidate-source';
import { approveCandidateCore, withOptionalColumns } from '@/lib/candidate-approve';
import { estimateCommission } from '@/lib/commission';
import { logAdminEvent } from '@/lib/admin-audit';
import { formatCLP } from '@/lib/format';
import { REVIEWER_CANDIDATE_SOURCE, UNKNOWN_SELLER_ID } from '@/lib/manual-add';
import { parsePesos } from '@/lib/manual-price';
import { mlProductUrl } from '@/lib/ml-urls';
import { passesCommissionFloor } from '@/lib/prospect-filter';
import { cleanListPrice } from '@/lib/reviewer-guard';
import { isMissingSchemaError } from '@/lib/supabase/errors';

/**
 * Candidatos automáticos sin precio (pedido del dueño, 16-12-2026).
 *
 * Desde el 23-11-2026 Mercado Libre no entrega precios a esta aplicación, así
 * que la prospección diaria no podía agregar nada: sin precio no se sabe si
 * algo vale la pena. Lo que sí entrega es "lo más buscado" y su catálogo
 * (nombre, foto y tipo de producto). Con eso:
 *
 *   1. La corrida diaria (api/cron/prospect) deja hasta 20 productos nuevos
 *      al día en product_candidates, con source 'sin_precio' y precio 0. No
 *      aparecen en la cola de /admin/candidatos: nadie los aprueba a mano.
 *   2. La lista de los revisores (api/revisores/productos) los agrega al
 *      final. Una persona abre la ficha y el plugin manda lo que vio.
 *   3. Cuando llega su precio (api/revisores/precios), se publica solo si deja
 *      la comisión mínima; si no, se descarta. "Ya no se vende" lo archiva
 *      (vuelve a mirarse en 45 días, lib/prospect-filter: canRetryCandidate).
 *   4. Lo que nadie revisa en 7 días se archiva igual.
 *
 * Nada de esto lee páginas de Mercado Libre: la búsqueda usa la API
 * permitida y el precio lo ve una persona.
 */

export { AUTO_CANDIDATE_SOURCE };
/** Cuántos entran por día (hora de Chile). */
export const AUTO_CANDIDATES_PER_DAY = 20;
/** Sin precio en estos días, se archiva. */
export const AUTO_CANDIDATE_EXPIRE_DAYS = 7;
/** Tope de candidatos al final de la lista de revisores (20 × 7 días cabe). */
export const AUTO_CANDIDATES_IN_EXPORT = 150;

const DAY_MS = 86_400_000;

export interface AutoCandidateInput {
  productId: string;
  name: string;
  imageUrl: string;
  category: string;
  familyId: string | null;
  domainId: string | null;
  brand: string | null;
  description: string;
  specs: unknown;
  /** Raíz de la categoría, si se sabe sin pedir precios (lib/categories: knownRootCategory). */
  root: string | null;
}

export type AutoSkipReason = 'ya_en_el_sitio' | 'familia_publicada' | 'variante_del_lote';

/**
 * De lo encontrado (en el orden de la fuente: lo más buscado primero), los
 * que entran hoy. Fuera lo que el sitio ya tiene (aunque esté en pausa,
 * oculto o eliminado: si salió es porque no se vendía), otro color de un
 * modelo ya publicado y el segundo color de un mismo modelo en el lote. Puro.
 */
export function pickAutoCandidates<T extends Pick<AutoCandidateInput, 'productId' | 'familyId'>>(
  items: readonly T[],
  site: { productIds: ReadonlySet<string>; familyIds: ReadonlySet<string> },
  room: number
): { accepted: T[]; skipped: { item: T; reason: AutoSkipReason }[] } {
  const accepted: T[] = [];
  const skipped: { item: T; reason: AutoSkipReason }[] = [];
  const batchFamilies = new Set<string>();
  for (const item of items) {
    if (accepted.length >= Math.max(0, room)) break;
    if (site.productIds.has(item.productId)) {
      skipped.push({ item, reason: 'ya_en_el_sitio' });
      continue;
    }
    if (item.familyId && site.familyIds.has(item.familyId)) {
      skipped.push({ item, reason: 'familia_publicada' });
      continue;
    }
    if (item.familyId && batchFamilies.has(item.familyId)) {
      skipped.push({ item, reason: 'variante_del_lote' });
      continue;
    }
    if (item.familyId) batchFamilies.add(item.familyId);
    accepted.push(item);
  }
  return { accepted, skipped };
}

/** La fila de product_candidates. La base exige precio y vendedor: van 0 y el vendedor de relleno. */
export function autoCandidateRow(item: AutoCandidateInput, nowIso: string): Record<string, unknown> {
  return {
    ml_product_id: item.productId,
    ml_family_id: item.familyId,
    ml_domain_id: item.domainId,
    ml_item_id: null,
    name: item.name,
    brand: item.brand,
    category: item.category,
    price: 0,
    original_price: null,
    image_url: item.imageUrl,
    description: item.description,
    specs: item.specs,
    seller_id: UNKNOWN_SELLER_ID,
    seller_nickname: null,
    seller_reputation: 'verde',
    seller_sales_count: 0,
    source: AUTO_CANDIDATE_SOURCE,
    status: 'pending_review',
    prospected_at: nowIso,
    reviewed_at: null,
    reject_reason: null,
    reviewed_by: null,
    highlight_position: null,
    highlight_category_id: null,
    ml_root_category: item.root,
    is_full: false,
    official_store: false,
    checked_at: null,
  };
}

/** Cuántos candidatos automáticos entraron hoy (hora de Chile). null si no se pudo leer. */
export async function countAutoCandidatesSince(admin: SupabaseClient, sinceIso: string): Promise<number | null> {
  const { count, error } = await admin
    .from('product_candidates')
    .select('id', { count: 'exact', head: true })
    .eq('source', AUTO_CANDIDATE_SOURCE)
    .gte('prospected_at', sinceIso);
  return error ? null : (count ?? 0);
}

/** Archiva los que llevan 7 días sin precio. Sin la migración 0014 ('expired') no hace nada. */
export async function expireAutoCandidates(
  admin: SupabaseClient,
  now: Date
): Promise<{ expired: number } | { skipped: string }> {
  const cutoff = new Date(now.getTime() - AUTO_CANDIDATE_EXPIRE_DAYS * DAY_MS).toISOString();
  const { count, error } = await admin
    .from('product_candidates')
    .update({ status: 'expired', reviewed_at: now.toISOString() }, { count: 'exact' })
    .eq('status', 'pending_review')
    .eq('source', AUTO_CANDIDATE_SOURCE)
    .lt('prospected_at', cutoff);
  if (error) {
    if (error.code === '23514' || isMissingSchemaError(error)) return { skipped: 'falta la migración 0014' };
    return { skipped: `no se pudo archivar: ${error.message}` };
  }
  return { expired: count ?? 0 };
}

export interface PendingAutoCandidate {
  id: string;
  ml_product_id: string;
  name: string;
  brand: string | null;
  category: string;
  ml_root_category: string | null;
  prospected_at: string;
}

const PENDING_COLUMNS = 'id, ml_product_id, name, brand, category, ml_root_category, prospected_at';

/** Los que esperan precio, los más nuevos primero. */
export async function readPendingAutoCandidates(
  admin: SupabaseClient,
  limit = AUTO_CANDIDATES_IN_EXPORT
): Promise<{ rows: PendingAutoCandidate[]; error: string | null }> {
  const read = (columns: string) =>
    admin
      .from('product_candidates')
      .select(columns)
      .eq('status', 'pending_review')
      .eq('source', AUTO_CANDIDATE_SOURCE)
      .order('prospected_at', { ascending: false })
      .order('id', { ascending: true })
      .limit(limit);
  let { data, error } = await read(PENDING_COLUMNS);
  if (error && isMissingSchemaError(error)) {
    ({ data, error } = await read(PENDING_COLUMNS.replace(', ml_root_category', '')));
  }
  if (error) return { rows: [], error: error.message };
  const rows = ((data ?? []) as unknown as Partial<PendingAutoCandidate>[]).map((r) => ({
    ...(r as PendingAutoCandidate),
    ml_root_category: r.ml_root_category ?? null,
  }));
  return { rows, error: null };
}

/** El candidato automático que espera precio con ese id (del candidato) o esa ficha, o null. */
export async function findPendingAutoCandidate(
  admin: SupabaseClient,
  ref: { id?: string | null; mlId?: string | null }
): Promise<PendingAutoCandidate | null> {
  const run = (columns: string) => {
    let q = admin
      .from('product_candidates')
      .select(columns)
      .eq('status', 'pending_review')
      .eq('source', AUTO_CANDIDATE_SOURCE);
    q = ref.id ? q.eq('id', ref.id) : q.eq('ml_product_id', String(ref.mlId));
    return q.limit(1).maybeSingle();
  };
  if (!ref.id && !ref.mlId) return null;
  // Un id que no es uuid hace fallar la consulta: no es un candidato.
  if (ref.id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref.id)) return null;
  let { data, error } = await run(PENDING_COLUMNS);
  if (error && isMissingSchemaError(error)) ({ data, error } = await run(PENDING_COLUMNS.replace(', ml_root_category', '')));
  if (error || !data) return null;
  const row = data as unknown as Partial<PendingAutoCandidate>;
  return { ...(row as PendingAutoCandidate), ml_root_category: row.ml_root_category ?? null };
}

/** Las filas que se agregan al final de la lista de revisores. */
export interface AutoExportRow {
  prioridad: number;
  id: string;
  ml_id: string;
  nombre: string;
  marca: string | null;
  link: string;
  precio: number;
  tachado: null;
  revisado_el: null;
  estado: 'sin_precio';
  a_la_venta: false;
  clics_30d: 0;
  revisor: string | null;
  /** true: todavía no está en el sitio; con su precio se publica solo. */
  nuevo: true;
}

export function autoExportRows(
  rows: readonly PendingAutoCandidate[],
  firstPriority: number,
  assign: (id: string) => string | null
): AutoExportRow[] {
  return rows.map((r, i) => ({
    prioridad: firstPriority + i,
    id: r.id,
    ml_id: r.ml_product_id,
    nombre: r.name,
    marca: r.brand?.trim() || null,
    link: mlProductUrl(r.ml_product_id),
    precio: 0,
    tachado: null,
    revisado_el: null,
    estado: 'sin_precio',
    a_la_venta: false,
    clics_30d: 0,
    revisor: assign(r.id),
    nuevo: true,
  }));
}

export type AutoPriceDecision =
  | { kind: 'publish'; price: number; listPrice: number | null; listDropped: boolean }
  | { kind: 'reject'; reason: 'muy_barato'; message: string }
  | { kind: 'invalid'; message: string };

/** Qué hacer con el precio que llegó para un candidato automático. Puro. */
export function decideAutoPrice(
  rawPrice: unknown,
  rawList: unknown,
  root: string | null,
  minCommission: number
): AutoPriceDecision {
  const price = parsePesos(rawPrice);
  if (typeof price !== 'number') return { kind: 'invalid', message: 'Falta el precio o no se entiende (tiene que ser un número de pesos).' };
  const list = parsePesos(rawList);
  const cleaned = cleanListPrice(price, typeof list === 'number' ? list : null);
  if (!passesCommissionFloor(price, root, minCommission)) {
    return {
      kind: 'reject',
      reason: 'muy_barato',
      message: `Deja poca comisión (~${formatCLP(estimateCommission(price, root))} por venta): no se publica.`,
    };
  }
  return {
    kind: 'publish',
    price,
    listPrice: cleaned.listPrice,
    listDropped: cleaned.dropped || (rawList !== undefined && rawList !== null && rawList !== '' && typeof list !== 'number'),
  };
}

export type AutoCandidateOutcome =
  | { estado: 'publicado'; id: string; slug: string; precio: number; tachado: number | null; tachado_descartado: boolean; en_pausa: boolean }
  | { estado: 'descartado'; id: string; mensaje: string }
  | { estado: 'error'; id: string; mensaje: string };

/**
 * El precio (o el "ya no se vende") que mandó un revisor para un candidato
 * automático. Publicar va por el mismo camino que "Agregar y publicar" del
 * canal (lib/candidate-approve): link directo de afiliado, precio revisado a
 * mano por 24 horas, sin datos del vendedor.
 */
export async function settleAutoCandidate(
  admin: SupabaseClient,
  actor: string,
  candidate: PendingAutoCandidate,
  item: { precio?: unknown; tachado?: unknown; ya_no_se_vende?: boolean },
  minCommission: number,
  now = new Date()
): Promise<AutoCandidateOutcome> {
  const nowIso = now.toISOString();
  const close = async (status: 'expired' | 'rejected', reason: string | null) =>
    withOptionalColumns<{ id: string }[]>(
      { status, reviewed_at: nowIso, reviewed_by: actor, reject_reason: reason },
      (patch) =>
        admin
          .from('product_candidates')
          .update(patch)
          .eq('id', candidate.id)
          .eq('status', 'pending_review')
          .select('id')
    );

  if (item.ya_no_se_vende) {
    // Archivado, no rechazado: si alguien lo vuelve a vender, la búsqueda lo trae de nuevo en 45 días.
    const { error } = await close('expired', null);
    if (error) return { estado: 'error', id: candidate.id, mensaje: error.message };
    await logAdminEvent(admin, {
      actor,
      action: 'rechazar',
      target: candidate.id,
      after: { count: 1, ids: [candidate.id], name: candidate.name, reason: 'ya_no_se_vende', origen: 'candidato automático' },
    });
    return { estado: 'descartado', id: candidate.id, mensaje: 'Anotado: no se vende. No entra al sitio.' };
  }

  const decision = decideAutoPrice(item.precio, item.tachado, candidate.ml_root_category, minCommission);
  if (decision.kind === 'invalid') return { estado: 'error', id: candidate.id, mensaje: decision.message };
  if (decision.kind === 'reject') {
    const { error } = await close('rejected', decision.reason);
    if (error) return { estado: 'error', id: candidate.id, mensaje: error.message };
    await logAdminEvent(admin, {
      actor,
      action: 'rechazar',
      target: candidate.id,
      after: { count: 1, ids: [candidate.id], name: candidate.name, reason: decision.reason, origen: 'candidato automático' },
    });
    return { estado: 'descartado', id: candidate.id, mensaje: decision.message };
  }

  // El precio que vio la persona, con su hora: así entra al sitio como precio de hoy (priceSeenAt).
  const { error: priceError } = await admin
    .from('product_candidates')
    .update({
      price: decision.price,
      original_price: decision.listPrice,
      source: REVIEWER_CANDIDATE_SOURCE,
      checked_at: nowIso,
    })
    .eq('id', candidate.id)
    .eq('status', 'pending_review');
  if (priceError) return { estado: 'error', id: candidate.id, mensaje: priceError.message };

  await logAdminEvent(admin, {
    actor,
    action: 'agregar_desde_ml',
    target: candidate.id,
    after: {
      ml_product_id: candidate.ml_product_id,
      name: candidate.name,
      price: decision.price,
      origen: 'candidato automático',
      publish: true,
    },
  });

  const approved = await approveCandidateCore(admin, candidate.id, '', actor);
  if (!approved.ok) {
    // Queda en la cola de Candidatos con su precio: el dueño lo puede publicar a mano.
    return { estado: 'error', id: candidate.id, mensaje: `Quedó en Candidatos con su precio, sin publicar: ${approved.error}` };
  }
  return {
    estado: 'publicado',
    id: candidate.id,
    slug: approved.slug ?? '',
    precio: decision.price,
    tachado: decision.listPrice,
    tachado_descartado: decision.listDropped,
    en_pausa: approved.outcome === 'en_pausa',
  };
}
