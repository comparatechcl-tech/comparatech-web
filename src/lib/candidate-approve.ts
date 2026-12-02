import { revalidatePath, revalidateTag } from 'next/cache';
import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import { isMissingSchemaError } from '@/lib/supabase/errors';
import { getMlToken } from '@/lib/ml-enrichment';
import { winnersClosure } from '@/lib/ml-catalog';
import { logAdminEvent } from '@/lib/admin-audit';
import { directLinksUsable } from '@/lib/admin-settings';
import { checkAffiliateOwnership, inspectAffiliateLink } from '@/lib/affiliate-link';
import { linkVerdict } from '@/lib/link-check';
import { PRICED_COLUMNS, applyPricing, priceProducts, type PricedProduct, type PricingResult } from '@/lib/pricing';
import { expectedAffiliateOwner, readAffiliateSettings, rememberAffiliateParams } from '@/lib/settings';
import { directAffiliateUrl, isAllowedAffiliateUrl, isMeliLaUrl } from '@/lib/outbound';
import { assignSlugs, baseSlug, suffixedSlug } from '@/lib/candidate-slugs';
import { knownRootForCategory } from '@/lib/categories';
import { CHANNEL_OFFER_INFO } from '@/lib/channel-price';
import { CHANNEL_CANDIDATE_SOURCE, REVIEWER_CANDIDATE_SOURCE } from '@/lib/manual-add';
import { MANUAL_OFFER_INFO } from '@/lib/manual-price';
import type { ApproveResult } from '@/lib/batch-result';

/**
 * Publicar un candidato: pasarlo a `products` con su link de afiliado.
 *
 * Hasta el 30-11-2026 vivía entero en la acción de /admin/candidatos
 * (app/admin/candidatos/actions), que exige la sesión del admin. Ese día el
 * dueño pidió que lo que llega del canal de afiliados y calza con el sitio
 * se publique solo ("si el producto calza y podría interesar, no esperes a
 * que yo lo agregue"), y la pasada del canal (lib/channel-queue) no tiene
 * sesión: el núcleo está acá, y quien llama pone quién aprueba (`actor`).
 * La acción del admin sigue siendo la única puerta desde el navegador.
 *
 * El link se valida ANTES de publicar: si es de otra cuenta o lleva a otra
 * ficha, no se aprueba. Sin link pegado, solo se arma el link directo si los
 * links directos están encendidos Y la prueba de atribución está confirmada
 * (directLinksUsable).
 */

export const DIRECT_NOT_CONFIRMED =
  'Pega el link meli.la: la atribución de los links directos aún no está comprobada.';

/**
 * Desde aquí no se le piden más precios a ML. Lo que falte queda publicado
 * con el precio del candidato y lo corrige el cron en la próxima pasada.
 */
export const PRICING_DEADLINE_MS = 40_000;

/**
 * Pase lo que pase con ML, la acción responde antes de esto. Una consulta
 * que ya salió puede tardar ~17 s con su reintento, y después viene la
 * reputación de los vendedores: sin este tope, con ML lento la acción se
 * pasaba de los 60 s, Vercel la cortaba y el admin veía un error aunque los
 * productos ya estaban publicados.
 */
export const RESPOND_BY_MS = 52_000;

/** Slugs que se consultan por vez: van en la URL y los nombres de ML son largos. */
const SLUG_LOOKUP_CHUNK = 20;

export type SupabaseAdmin = SupabaseClient;

/**
 * Páginas públicas donde aparece un producto recién publicado. Antes se
 * revalidaba el layout entero, lo que tiraba el caché de todas las fichas
 * del sitio por cada aprobación.
 */
export function refreshPublic(categories: Iterable<string>) {
  // Sin esto el catálogo compartido (unstable_cache) tarda hasta 60 s en
  // incluir el producto recién publicado.
  revalidateTag('catalog');
  revalidatePath('/');
  revalidatePath('/ofertas');
  for (const category of new Set(categories)) {
    if (category) revalidatePath(`/categoria/${category}`);
  }
}

/**
 * ¿Se puede guardar este link? Va antes de abrirlo: un 'javascript:' o un
 * dominio ajeno terminaría como href del botón de compra.
 *
 * Mientras no se compruebe que ML paga comisión por un link directo, solo se
 * acepta un meli.la: pegar a mano una URL directa con matt_word sería la
 * misma apuesta que encender los links directos sin la prueba.
 */
export function affiliateUrlError(url: string, directUsable: boolean): string | null {
  if (!isAllowedAffiliateUrl(url)) {
    if (/^http:\/\//i.test(url) && isAllowedAffiliateUrl(url.replace(/^http:/i, 'https:'))) {
      return 'El link tiene que empezar con https://. Cópialo de nuevo desde el Generador de links de Mercado Libre.';
    }
    return 'Ese link no es de Mercado Libre';
  }
  if (!directUsable && !isMeliLaUrl(url)) return DIRECT_NOT_CONFIRMED;
  return null;
}

/**
 * Escribe un cambio en product_candidates y, si la migración 0014 todavía no
 * se aplicó (faltan reject_reason o reviewed_by), lo repite sin esas
 * columnas: rechazar o recuperar no puede depender de que exista el motivo.
 */
export async function withOptionalColumns<T>(
  patch: Record<string, unknown>,
  run: (patch: Record<string, unknown>) => PromiseLike<{ data: T | null; error: PostgrestError | null }>
): Promise<{ data: T | null; error: PostgrestError | null }> {
  const first = await run(patch);
  if (!first.error || !isMissingSchemaError(first.error)) return first;
  const { reject_reason: _reason, reviewed_by: _by, ...base } = patch;
  return run(base);
}

/** Quién aprobó. Sin la migración 0014 no hay dónde guardarlo y no pasa nada. */
export async function markReviewedBy(admin: SupabaseAdmin, ids: string[], actor: string) {
  if (ids.length === 0) return;
  const { error } = await admin.from('product_candidates').update({ reviewed_by: actor }).in('id', ids);
  if (error && !isMissingSchemaError(error)) {
    console.error(`[candidatos] no se pudo guardar reviewed_by: ${error.message}`);
  }
}

/**
 * Los rechazos de la base (migración 0012) llegan en inglés técnico; acá se
 * traducen a algo que el dueño entienda y pueda resolver.
 */
function promoteErrorMessage(error: PostgrestError): string {
  // 23505 también puede venir del slug (products_slug_key); ese caso es raro
  // y su mensaje se deja tal cual.
  if (/ml_product_id/.test(error.message) || (error.code === '23505' && !/slug/i.test(error.message))) {
    return 'Este producto ya está publicado en el sitio (otro candidato con la misma ficha de Mercado Libre ya se aprobó).';
  }
  if (/affiliate_url no permitido/i.test(error.message)) {
    return 'La base rechazó el link: tiene que ser un meli.la o un link de mercadolibre.cl generado para la cuenta ComparaTech.';
  }
  return error.message;
}

/**
 * De los slugs que se van a necesitar, cuáles ya existen en `products`. Una
 * lectura por tanda en vez de una por candidato. Si la consulta falla se
 * responde "ninguno": promote reintenta con el sufijo si el slug choca.
 */
export async function readTakenSlugs(admin: SupabaseAdmin, slugs: string[]): Promise<Set<string>> {
  const unique = [...new Set(slugs.filter(Boolean))];
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += SLUG_LOOKUP_CHUNK) chunks.push(unique.slice(i, i + SLUG_LOOKUP_CHUNK));

  const taken = new Set<string>();
  await Promise.all(
    chunks.map(async (chunk) => {
      const { data } = await admin.from('products').select('slug').in('slug', chunk);
      for (const row of (data ?? []) as { slug: string }[]) taken.add(row.slug);
    })
  );
  return taken;
}

/** El slug único de products (products_slug_key) rechazó el insert. */
function isSlugConflict(error: PostgrestError): boolean {
  return error.code === '23505' && /slug/i.test(error.message);
}

/**
 * Cuándo se vio el precio con que entra el producto: lo leyó la prospección
 * (checked_at, de la migración 0018; sin ella, prospected_at).
 *
 * Con la consulta de precios cerrada por Mercado Libre (desde el 23-11-2026)
 * ya no se revisa el precio al aprobar, y el producto quedaba sin fecha de
 * revisión: el sitio no mostraba un precio que sí se había visto
 * (lib/price-freshness). Con esta fecha lo muestra como lo que es: el precio
 * de ese día. Si ML responde, la revisión de después pone la hora real.
 */
async function priceSeenAt(admin: SupabaseAdmin, candidateId: string): Promise<string | null> {
  for (const columns of ['checked_at, prospected_at', 'prospected_at']) {
    const { data, error } = await admin.from('product_candidates').select(columns).eq('id', candidateId).maybeSingle();
    if (error) {
      if (isMissingSchemaError(error)) continue;
      return null;
    }
    const row = data as { checked_at?: string | null; prospected_at?: string | null } | null;
    const seenAt = row?.checked_at ?? row?.prospected_at ?? null;
    return typeof seenAt === 'string' && !Number.isNaN(Date.parse(seenAt)) ? seenAt : null;
  }
  return null;
}

/**
 * Pasa el candidato a `products` con su link. Devuelve el id y el slug del
 * producto nuevo.
 *
 * El slug llega ya repartido (ver lib/candidate-slugs): dos candidatos
 * distintos pueden tener el mismo nombre de producto y el slug tiene que ser
 * único igual, o la aprobación se cae por la restricción de products.slug.
 */
export async function promote(
  admin: SupabaseAdmin,
  candidate: { id: string; name: string; ml_product_id: string; category?: string | null; source?: string | null },
  url: string,
  itemId: string | null,
  linkVerified: boolean,
  assignedSlug: string
): Promise<{ ok: true; productId: string | null; slug: string } | { ok: false; error: string }> {
  const call = (p_slug: string) =>
    admin.rpc('promote_candidate_to_product', {
      candidate_id: candidate.id,
      p_slug,
      p_affiliate_url: url,
    });

  let slug = assignedSlug;
  let { data: newProductId, error } = await call(slug);

  // Alguien tomó el slug entre la consulta y el guardado (otra pestaña
  // aprobando a la vez): la función de la base no dejó nada a medias, así
  // que se reintenta una vez con el sufijo.
  const fallback = suffixedSlug(candidate.name, candidate.id);
  if (error && isSlugConflict(error) && slug !== fallback) {
    slug = fallback;
    ({ data: newProductId, error } = await call(slug));
  }
  if (error) return { ok: false, error: promoteErrorMessage(error) };

  if (newProductId) {
    const seenAt = await priceSeenAt(admin, candidate.id);
    // La función de la base no copia la raíz al producto: en belleza se sabe sin la API, y de ella depende
    // la comisión que se estima (11% y no 7%).
    const root = knownRootForCategory(candidate.category);
    // Lo que entró por un aviso del canal no tiene vendedor conocido (el candidato lleva uno de relleno): con
    // la marca del canal el sitio no muestra vendedor, envío ni garantía, también si se aprueba desde la cola.
    // Si Mercado Libre volviera a dar precios, la revisión de la aprobación deja después los datos de verdad.
    const fromChannel = candidate.source === CHANNEL_CANDIDATE_SOURCE;
    // Lo que propuso un revisor externo tampoco trae vendedor: su precio es uno revisado a mano.
    const fromReviewer = candidate.source === REVIEWER_CANDIDATE_SOURCE;
    await admin
      .from('products')
      .update({
        ml_item_id: itemId,
        link_target_product_id: linkVerified ? candidate.ml_product_id : null,
        link_checked_at: linkVerified ? new Date().toISOString() : null,
        ...(seenAt ? { price_checked_at: seenAt } : {}),
        ...(root ? { ml_root_category: root } : {}),
        ...(fromChannel ? { offer_info: CHANNEL_OFFER_INFO } : fromReviewer ? { offer_info: MANUAL_OFFER_INFO } : {}),
      })
      .eq('id', newProductId);
  }
  return { ok: true, productId: (newProductId as string | null) ?? null, slug };
}

/**
 * Precio del ganador de la caja de compra desde el primer minuto, en vez del
 * que tenía el candidato cuando entró a la cola. Devuelve el resultado por
 * producto: es lo que le dice al admin si quedó publicado o en pausa.
 */
async function priceNewProducts(
  admin: SupabaseAdmin,
  productIds: string[],
  token: string,
  outOfTime?: () => boolean
): Promise<Map<string, PricingResult>> {
  const { data: fresh } = await admin.from('products').select(PRICED_COLUMNS).in('id', productIds);
  if (!fresh?.length) return new Map();
  const outcomes = await priceProducts(fresh as unknown as PricedProduct[], token, { outOfTime });
  await applyPricing(admin, outcomes);
  return new Map(outcomes.map((o) => [o.id, o.result]));
}

/**
 * Precio de los productos recién publicados, hasta donde alcance el tiempo:
 * lo que ML no responda antes del plazo queda sin resultado (el admin lo ve
 * como "por confirmar") y lo revisa el cron. Nunca lanza.
 *
 * `token`: el que ya se pidió, null si ya se intentó y ML no lo entregó, o
 * undefined para pedirlo acá, dentro del mismo plazo.
 */
export async function priceWithin(
  admin: SupabaseAdmin,
  productIds: string[],
  startedAt: number,
  token?: string | null
): Promise<Map<string, PricingResult>> {
  const none = new Map<string, PricingResult>();
  if (productIds.length === 0) return none;
  // Desde el 23-11-2026 Mercado Libre tiene cerrada la consulta de precios
  // (lib/ml-catalog: winnersClosure): no se le pide nada y el producto queda
  // con el precio del candidato (el del canal o el que tenía al entrar).
  if (winnersClosure().closed) return none;
  const elapsed = () => Date.now() - startedAt;

  const pricing = (async () => {
    const usable = token === undefined ? await getMlToken() : token;
    if (!usable) return none;
    return priceNewProducts(admin, productIds, usable, () => elapsed() > PRICING_DEADLINE_MS);
  })().catch((err) => {
    console.error('[candidatos] no se pudo revisar el precio de lo aprobado:', err);
    return none;
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<Map<string, PricingResult>>((resolve) => {
    timer = setTimeout(() => resolve(none), Math.max(0, RESPOND_BY_MS - elapsed()));
  });
  try {
    return await Promise.race([pricing, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export async function approveCandidateCore(
  admin: SupabaseAdmin,
  candidateId: string,
  affiliateUrl: string,
  actor: string
): Promise<ApproveResult> {
  const startedAt = Date.now();

  const { data: candidate, error: readError } = await admin
    .from('product_candidates')
    .select('id, name, ml_product_id, category, source, status')
    .eq('id', candidateId)
    .maybeSingle();
  if (readError) return { ok: false, error: readError.message };
  if (!candidate) return { ok: false, error: 'Ese candidato ya no existe' };
  if (candidate.status !== 'pending_review') return { ok: false, error: 'Este candidato ya fue revisado' };

  const usable = await directLinksUsable(admin);
  let url = affiliateUrl.trim();
  let itemId: string | null = null;
  let linkVerified = false;
  // Con link directo el token solo hace falta para el precio, y se pide
  // después de publicar: ML a veces demora en entregarlo y aprobar no puede
  // quedar esperando por eso.
  let token: string | null | undefined;

  if (!url) {
    if (!usable) return { ok: false, error: DIRECT_NOT_CONFIRMED };
    const direct = directAffiliateUrl(candidate.ml_product_id, await readAffiliateSettings(admin));
    if (!direct) {
      return { ok: false, error: 'Falta el link de afiliado: no hay matt_word ni matt_tool configurados.' };
    }
    url = direct;
    linkVerified = true; // se arma desde la ficha misma: no puede apuntar a otra
  } else {
    const urlError = affiliateUrlError(url, usable);
    if (urlError) return { ok: false, error: urlError };

    // Queda memoizado: si recién se tocó "Verificar", no se vuelve a abrir
    // (cada apertura cuenta como un clic de afiliado).
    const inspected = await inspectAffiliateLink(url);
    if (inspected.ok) {
      const foreign = checkAffiliateOwnership(inspected.info, await expectedAffiliateOwner(admin));
      if (foreign) return { ok: false, error: foreign };

      token = await getMlToken();
      const verdict = await linkVerdict(inspected.info, candidate.ml_product_id, token);
      if (verdict === 'otra_ficha') {
        return {
          ok: false,
          error: `Este link lleva a otra ficha (${inspected.info.featuredProductId}). Genéralo desde la ficha de este producto.`,
        };
      }
      itemId = inspected.info.itemId;
      linkVerified = verdict === 'coincide';
      await rememberAffiliateParams(admin, inspected.info.mattWord, inspected.info.mattTool);
    }
    // Si el link no se pudo abrir (ML lento o caído) o no se pudo saber a
    // qué ficha lleva, se aprueba igual: es mejor que bloquear la revisión
    // por un tropiezo de red. El cron lo verifica si el producto sale del
    // sitio y vuelve.
  }

  const slug =
    assignSlugs([candidate], await readTakenSlugs(admin, [baseSlug(candidate.name)])).get(candidate.id) ??
    suffixedSlug(candidate.name, candidate.id);
  const promoted = await promote(admin, candidate, url, itemId, linkVerified, slug);
  if (!promoted.ok) return promoted;
  await markReviewedBy(admin, [candidate.id], actor);

  const result = promoted.productId
    ? (await priceWithin(admin, [promoted.productId], startedAt, token)).get(promoted.productId)
    : undefined;
  refreshPublic([candidate.category as string]);

  // 'activo' o sin respuesta de ML: el producto entra visible con el precio
  // del candidato y el cron lo corrige en la próxima pasada.
  const paused = result === 'sin_ganador' || result === 'ganador_no_verde' || result === 'link_otro_producto';
  const outcome = paused ? ('en_pausa' as const) : ('publicado' as const);
  const reason = paused ? result : result === 'activo' ? undefined : 'pendiente';

  await logAdminEvent(admin, {
    actor,
    action: 'aprobar',
    target: candidate.id,
    after: {
      count: 1,
      ids: [candidate.id],
      name: candidate.name,
      slug: promoted.slug,
      affiliate_url: url,
      verified: linkVerified,
      outcome,
      reason: reason ?? null,
    },
  });

  return { ok: true, outcome, ...(reason ? { reason } : {}), slug: promoted.slug };
}
