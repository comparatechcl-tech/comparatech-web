'use server';

import { getSupabaseAdmin } from '@/lib/supabase/server';
import { isMissingSchemaError } from '@/lib/supabase/errors';
import { requireAdmin } from '@/lib/admin-auth';
import { logAdminEvent } from '@/lib/admin-audit';
import { priceCheckedWithin } from '@/lib/price-freshness';
import { markPriceWarning } from '@/lib/social/live-price';
import { NO_PRICE_STORY_MARK, STORY_MARK } from '@/lib/social/networks';
import { NO_PRICE_STORY_RULES } from '@/lib/social/no-price-stories';
import { STORY_RULES } from '@/lib/social/stories';
import { STORY_NETWORKS, STORY_NETWORK_LABELS, isStoryNetwork, type StoryNetwork } from '@/lib/social/story-networks';
import { isOnSale, selectSocialProducts } from '@/lib/social/telegram';

/**
 * Lo que se anota cuando una historia se sube a mano desde /admin/historias.
 *
 * Ninguna de las dos acciones regenera páginas, a propósito: una historia no
 * cambia nada del sitio público, y regenerar haría que la lista se arme de
 * nuevo después de cada toque (las tarjetas se corren bajo el dedo y todas
 * las imágenes se bajan otra vez).
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `priceNow` y `warning` van solo cuando el precio de la base ya no es el de
 * la tarjeta: la marca se guarda igual (puede que la historia ya esté
 * arriba), y la página muestra el aviso para que se mire la publicación.
 */
type MarkResult = { ok: true; postId: number; priceNow?: number; warning?: string } | { ok: false; error: string };
type UndoResult = { ok: true } | { ok: false; error: string };

/**
 * Anota que la historia de un producto ya se subió a una red (Instagram, que
 * la pasa sola a Facebook, o TikTok): así no vuelve a ofrecerse en 14 días,
 * salvo que baje de precio. Sin `network`, Instagram (una pestaña abierta con
 * la versión anterior de la página).
 *
 * `shownPrice` es el precio que llevaba la imagen compartida. Es el que se
 * anota, y no el de la base en este instante: la lista de la página no se
 * actualiza sola y el precio pudo cambiar entre que se cargó y este toque.
 * Si cambió, la marca se guarda igual y la respuesta lo avisa (priceNow y
 * warning). Opcional, para que una pestaña abierta con la versión anterior
 * siga funcionando.
 */
export async function markStoryPublished(
  productId: string,
  shownPrice?: number,
  network: StoryNetwork = 'instagram'
): Promise<MarkResult> {
  const actor = await requireAdmin();
  if (typeof productId !== 'string' || !UUID_RE.test(productId)) return { ok: false, error: 'Producto no válido' };
  if (!isStoryNetwork(network)) return { ok: false, error: 'Red no válida' };

  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: 'Supabase admin no configurado' };

  const read = await selectSocialProducts((columns) => admin.from('products').select(columns).eq('id', productId));
  if (read.error) return { ok: false, error: read.error };
  const product = read.rows[0];
  // Sin marca: un producto que ya no se vende no vuelve a la lista igual. Lo que importa es lo que ya está subido.
  if (!isOnSale(product)) {
    return {
      ok: false,
      error: `Ese producto ya no está a la venta en el sitio, así que no hace falta marcarla. Si ya la subiste, bórrala de ${STORY_NETWORK_LABELS[network]}.`,
    };
  }

  const price = Math.round(
    typeof shownPrice === 'number' && Number.isFinite(shownPrice) && shownPrice > 0 && shownPrice <= 2_147_483_647
      ? shownPrice
      : product.price
  );
  // El precio cambió desde que se cargó la lista: se anota lo que se subió y se avisa.
  // Solo si el precio de la base es reciente: con uno viejo (Mercado Libre no
  // entrega precios desde el 23-11-2026) la historia de un aviso del canal
  // lleva el precio del aviso, y compararlo con el de otro día sería un aviso falso.
  const warning = priceCheckedWithin(product.price_checked_at, STORY_RULES.maxPriceAgeMs)
    ? markPriceWarning(price, product.price)
    : null;
  const changed = warning ? { priceNow: product.price, warning } : {};

  // Un segundo toque sobre la misma historia (la respuesta del primero se
  // perdió, o hay otra pestaña abierta) no la anota dos veces: con dos filas,
  // "Deshacer" anularía una sola y la oferta seguiría escondida.
  const since = new Date(Date.now() - STORY_RULES.repeatAfterDays * 86_400_000).toISOString();
  const previous = await admin
    .from('social_posts')
    .select('id')
    .eq('product_id', product.id)
    .eq('channel', network)
    .eq('caption', STORY_MARK)
    .eq('status', 'publicado')
    .eq('posted_price', price)
    .gte('posted_at', since)
    .order('posted_at', { ascending: false })
    .limit(1);
  const already = ((previous.data ?? []) as { id: number }[])[0];
  // Si esta lectura falla se anota igual: es peor perder la marca que repetirla.
  if (!previous.error && already) return { ok: true, postId: already.id, ...changed };

  const { data, error } = await admin
    .from('social_posts')
    .insert({
      product_id: product.id,
      channel: network,
      posted_price: price,
      caption: STORY_MARK,
      status: 'publicado',
    })
    .select('id')
    .single();
  if (error) {
    return {
      ok: false,
      error: isMissingSchemaError(error) ? 'Falta la tabla de publicaciones (migración 0017).' : error.message,
    };
  }

  await logAdminEvent(admin, {
    actor,
    action: 'marcar_rrss',
    target: product.id,
    after: { historia: 'publicada', red: network, precio: price },
  });
  return { ok: true, postId: (data as { id: number }).id, ...changed };
}

/**
 * Anota que la historia sin precio de un producto ("¿A cuánto está hoy?",
 * /admin/historias/sin-precio) ya se subió a una red. Lleva su propia marca y
 * ningún precio (posted_price null): no esconde el producto de las historias,
 * los reels ni el carrusel que sí llevan precio, y no hay precio que comparar.
 */
export async function markNoPriceStoryPublished(productId: string, network: StoryNetwork = 'instagram'): Promise<MarkResult> {
  const actor = await requireAdmin();
  if (typeof productId !== 'string' || !UUID_RE.test(productId)) return { ok: false, error: 'Producto no válido' };
  if (!isStoryNetwork(network)) return { ok: false, error: 'Red no válida' };

  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: 'Supabase admin no configurado' };

  const read = await selectSocialProducts((columns) => admin.from('products').select(columns).eq('id', productId));
  if (read.error) return { ok: false, error: read.error };
  const product = read.rows[0];
  if (!isOnSale(product)) {
    return {
      ok: false,
      error: `Ese producto ya no está a la venta en el sitio, así que no hace falta marcarla. Si ya la subiste, bórrala de ${STORY_NETWORK_LABELS[network]}.`,
    };
  }

  // Un segundo toque (la respuesta del primero se perdió, u otra pestaña) no la anota dos veces.
  // La marca va sin precio: se busca con "is null", porque "= null" no encuentra nada.
  const since = new Date(Date.now() - NO_PRICE_STORY_RULES.repeatAfterDays * 86_400_000).toISOString();
  const previous = await admin
    .from('social_posts')
    .select('id')
    .eq('product_id', product.id)
    .eq('channel', network)
    .eq('caption', NO_PRICE_STORY_MARK)
    .eq('status', 'publicado')
    .is('posted_price', null)
    .gte('posted_at', since)
    .order('posted_at', { ascending: false })
    .limit(1);
  const already = ((previous.data ?? []) as { id: number }[])[0];
  // Si esta lectura falla se anota igual: es peor perder la marca que repetirla.
  if (!previous.error && already) return { ok: true, postId: already.id };

  const { data, error } = await admin
    .from('social_posts')
    .insert({
      product_id: product.id,
      channel: network,
      posted_price: null,
      caption: NO_PRICE_STORY_MARK,
      status: 'publicado',
    })
    .select('id')
    .single();
  if (error) {
    return {
      ok: false,
      error: isMissingSchemaError(error) ? 'Falta la tabla de publicaciones (migración 0017).' : error.message,
    };
  }

  await logAdminEvent(admin, {
    actor,
    action: 'marcar_rrss',
    target: product.id,
    after: { historia: 'publicada', formato: 'sin precio', red: network },
  });
  return { ok: true, postId: (data as { id: number }).id };
}

/** Las marcas que se pueden deshacer desde Historias: con precio y sin precio. Nunca un video ni un carrusel. */
const STORY_MARKS = [STORY_MARK, NO_PRICE_STORY_MARK];

/** Deshace una marca hecha por error: la oferta vuelve a estar disponible. */
export async function undoStoryPublished(postId: number): Promise<UndoResult> {
  const actor = await requireAdmin();
  if (typeof postId !== 'number' || !Number.isSafeInteger(postId) || postId <= 0) {
    return { ok: false, error: 'Marca no válida' };
  }

  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: 'Supabase admin no configurado' };

  // Solo marcas de historia (con o sin precio) todavía vigentes: nunca un video, un carrusel ni una
  // publicación del feed o de Telegram.
  const { data, error } = await admin
    .from('social_posts')
    .update({ status: 'error', error: 'Marcada por error', updated_at: new Date().toISOString() })
    .eq('id', postId)
    .in('channel', [...STORY_NETWORKS])
    .in('caption', STORY_MARKS)
    .eq('status', 'publicado')
    .select('product_id');
  if (error) return { ok: false, error: error.message };
  const rows = (data ?? []) as { product_id: string | null }[];
  if (rows.length === 0) return { ok: false, error: 'Esa marca ya no existe.' };

  await logAdminEvent(admin, {
    actor,
    action: 'marcar_rrss',
    target: rows[0].product_id ?? undefined,
    after: { historia: 'deshecha' },
  });
  return { ok: true };
}
