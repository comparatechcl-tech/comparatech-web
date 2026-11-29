'use server';

/**
 * "Armar los videos ahora" (/admin/videos): le pide a GitHub que corra ya la
 * pasada que arma los videos del día, sin esperar su horario (lib/video-build).
 *
 * No arma nada por sí misma ni publica en ninguna red: los videos quedan en
 * esta misma página unos minutos después, para subirlos a mano como siempre.
 * Fuera del sitio publicado solo cuenta cuántos habría por armar.
 */

import { getSupabaseAdmin } from '@/lib/supabase/server';
import { requireAdmin } from '@/lib/admin-auth';
import { logAdminEvent } from '@/lib/admin-audit';
import { isProductionRuntime } from '@/lib/runtime-env';
import { requestVideoBuild } from '@/lib/video-build';
import { priceCheckedWithin, priceOnlyKnown } from '@/lib/price-freshness';
import {
  VIDEO_REQUEST_CHANNEL,
  VIDEO_REQUEST_HOURS,
  VIDEO_REQUEST_MARK,
  VIDEO_REQUEST_STATUS,
} from '@/lib/social/video-request';
import { VIDEO_RULES, readVideoRequests, videoPhoto } from '@/lib/social/videos';

export type BuildNowResult =
  | {
      ok: true;
      /** Se le pidió a GitHub. false: no había nada por armar, o es una copia de prueba. */
      requested: boolean;
      /** Videos que el sitio propone ahora y todavía no están armados. */
      pending: number;
      test: boolean;
    }
  | { ok: false; error: string };

export async function buildVideosNow(): Promise<BuildNowResult> {
  const actor = await requireAdmin();
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: 'La base no está configurada en este servidor.' };

  const production = isProductionRuntime();
  const result = await requestVideoBuild(admin, new Date(), { write: production });
  if (!result.ok) return { ok: false, error: result.detalle ?? 'No se pudo pedir que se armen los videos.' };
  if (result.pedido) await logAdminEvent(admin, { actor, action: 'videos_armar', after: { count: result.porArmar } });
  return { ok: true, requested: result.pedido, pending: result.porArmar, test: !production };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RequestVideoResult =
  | {
      ok: true;
      /** Ya estaba pedido hoy: no se anotó de nuevo. */
      already: boolean;
      /** Se le pidió a GitHub que arme ya. false: copia de prueba, o GitHub ya estaba armando. */
      requested: boolean;
      test: boolean;
    }
  | { ok: false; error: string };

/**
 * "Pedir el video de este producto" (tarjeta de Productos): anota el pedido
 * (VIDEO_REQUEST_MARK) y le pide a GitHub que arme ya. El plan de videos pone
 * lo pedido primero, sin mirar su puntaje (lib/social/videos: readVideoPicks).
 * Pide lo mismo que el plan: el precio de hoy revisado a mano hace menos de 6
 * horas y una foto que el generador pueda bajar; si falta, lo dice en vez de
 * anotar un pedido que no saldría.
 */
export async function requestProductVideo(productId: string): Promise<RequestVideoResult> {
  const actor = await requireAdmin();
  if (typeof productId !== 'string' || !UUID_RE.test(productId)) return { ok: false, error: 'Producto no válido.' };
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: 'La base no está configurada en este servidor.' };

  const { data, error } = await admin
    .from('products')
    .select('id, name, price, price_checked_at, offer_info, image_url, is_active, is_hidden')
    .eq('id', productId)
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  const product = data as {
    id: string;
    name: string;
    price: number;
    price_checked_at: string | null;
    offer_info: unknown;
    image_url: string | null;
    is_active: boolean;
    is_hidden: boolean;
  } | null;
  if (!product || product.is_hidden || !product.is_active) return { ok: false, error: 'Ese producto no está a la venta en el sitio.' };
  const now = new Date();
  if (!priceOnlyKnown(product) || !priceCheckedWithin(product.price_checked_at, VIDEO_RULES.maxPriceAgeMs, now.getTime())) {
    return { ok: false, error: 'Primero guarda el precio de hoy (revisado hace menos de 6 horas): el video lleva ese precio.' };
  }
  if (!videoPhoto(product.image_url)) return { ok: false, error: 'Este producto no tiene una foto que sirva para el video.' };

  const since = new Date(now.getTime() - VIDEO_REQUEST_HOURS * 3600_000);
  const already = (await readVideoRequests(admin, since)).has(product.id);
  if (!already) {
    const { error: insertError } = await admin.from('social_posts').insert({
      product_id: product.id,
      channel: VIDEO_REQUEST_CHANNEL,
      caption: VIDEO_REQUEST_MARK,
      status: VIDEO_REQUEST_STATUS,
      posted_price: product.price,
      posted_at: now.toISOString(),
    });
    if (insertError) return { ok: false, error: `No se pudo anotar el pedido: ${insertError.message}` };
    await logAdminEvent(admin, { actor, action: 'video_pedido', target: product.id, after: { nombre: product.name, precio: product.price } });
  }

  const production = isProductionRuntime();
  const result = await requestVideoBuild(admin, now, { write: production });
  if (!result.ok) return { ok: false, error: result.detalle ?? 'Quedó pedido, pero no se pudo avisar a GitHub.' };
  if (result.pedido) await logAdminEvent(admin, { actor, action: 'videos_armar', after: { count: result.porArmar } });
  return { ok: true, already, requested: result.pedido, test: !production };
}
