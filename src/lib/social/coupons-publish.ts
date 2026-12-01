import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logAdminEvent } from '@/lib/admin-audit';
import { SITE_URL } from '@/lib/site';
import { chileDay, chileHour } from '@/lib/social/carousel-url';
import { publishState, type PublishEvent } from '@/lib/social/carousel-publish';
import {
  COUPON_TARGETS,
  couponCaptions,
  couponDayLabel,
  couponPublishTarget,
  couponsProblem,
  isCouponNotice,
  parseCouponText,
  type Coupon,
  type CouponTarget,
} from '@/lib/social/coupons';
import { couponExpiry, couponKey, couponPath } from '@/lib/social/coupons-url';
import { metaCredentials, metaErrorMessage, readMetaConnection, redactTokens } from '@/lib/social/meta';
import { withinPublishHours } from '@/lib/social/meta-daily';
import { PublishError, publishFacebookPhotos, publishInstagramImage } from '@/lib/social/meta-publish';

/**
 * Publicar los cupones del canal de afiliados en Instagram (feed e historia)
 * y Facebook: la imagen la arma el sitio (app/social/cupones) y el texto es
 * el de cada red (lib/social/coupons).
 *
 * Hasta el 30-11-2026 vivía en la acción de /admin/historias/cupones: el
 * dueño pegaba el aviso y tocaba el botón. Esa noche pidió que los cupones
 * "también salieran en automático y se publicaran": ahora la pasada del
 * canal (lib/channel-sync) llama a `autoPublishCoupons` con cada aviso de
 * cupones nuevo, y la acción del admin llama al mismo `publishCouponsCore`.
 *
 * Reglas de lo automático:
 *  - solo con cupones que el aviso dice completos (código y cuánto dan:
 *    parseCouponText); los agotados y los que solo salen en el precio de un
 *    producto no van;
 *  - una publicación de cupones por día (los avisos del canal repiten el
 *    resumen varias veces): si ya salió una hoy, el resto queda para la
 *    página del admin;
 *  - de 9:00 a 21:00 de Chile, como el reel y la historia;
 *  - cada intento queda en Actividad ('publicar_meta', target
 *    cupones:{día}:{códigos}), así una pasada de más no publica dos veces.
 */

export const COUPON_AUTO_ACTOR = 'cupones del canal';

const LOOKBACK_MS = 3 * 86_400_000;

export interface PreparedCoupons {
  day: number;
  dayLabel: string;
  /** Rutas firmadas de las dos imágenes (sin dominio). */
  feed: string;
  historia: string;
  captions: { instagram: string; facebook: string };
}

export type PrepareResult = { ok: true; prepared: PreparedCoupons } | { ok: false; error: string };

export type TargetResult = { ok: true; permalink: string | null; already?: true } | { ok: false; error: string; uncertain?: true };

export type PublishCouponsResult =
  | { ok: false; error: string }
  | { ok: true; dayLabel: string; results: Partial<Record<CouponTarget, TargetResult>> };

/** Las dos imágenes firmadas y el texto de cada red para estos cupones, hoy. Puro salvo por la llave. */
export function prepareCouponSet(coupons: Coupon[], now: Date): PrepareResult {
  const problem = couponsProblem(coupons);
  if (problem) return { ok: false, error: problem };
  const key = couponKey();
  if (!key) return { ok: false, error: 'Falta CRON_SECRET: no se pueden firmar las imágenes.' };
  const day = chileDay(now);
  const set = { day, coupons, expiresAt: couponExpiry(now) };
  const feed = couponPath(set, 'feed', key);
  const historia = couponPath(set, 'historia', key);
  if (!feed || !historia) return { ok: false, error: 'No se pudo armar la imagen con estos cupones.' };
  return {
    ok: true,
    prepared: { day, dayLabel: couponDayLabel(day), feed, historia, captions: couponCaptions(coupons, day, SITE_URL) },
  };
}

/** Que la imagen se pueda bajar antes de pedirle a Meta que la baje: así el error es claro y queda lista en caché. */
async function imageReady(url: string, fetchImpl: typeof fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(url, { cache: 'no-store', signal: AbortSignal.timeout(25_000) });
    return res.ok && (res.headers.get('content-type') ?? '').startsWith('image/jpeg');
  } catch {
    return false;
  }
}

export interface CouponPublishDeps {
  fetchImpl?: typeof fetch;
}

/**
 * Publica unos cupones en las redes pedidas, firmando como `actor`. Lo que ya
 * salió en una red no se repite (Actividad); un intento sin respuesta de hace
 * menos de 10 minutos bloquea esa red.
 */
export async function publishCouponsCore(
  admin: SupabaseClient,
  coupons: Coupon[],
  targets: CouponTarget[],
  actor: string,
  now: Date = new Date(),
  deps: CouponPublishDeps = {}
): Promise<PublishCouponsResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const ready = prepareCouponSet(coupons, now);
  if (!ready.ok) return ready;
  const { prepared } = ready;

  const creds = metaCredentials();
  const { connection } = await readMetaConnection(admin);
  if (!creds || !connection) return { ok: false, error: 'Meta no está conectado. Conéctalo en Configuración → Instagram y Facebook.' };
  const conn = connection;
  const appCreds = creds;

  const base = SITE_URL.replace(/\/+$/, '');
  const feedUrl = `${base}${prepared.feed}`;
  const storyUrl = `${base}${prepared.historia}`;
  const needed = [targets.some((t) => t !== 'historia') ? feedUrl : null, targets.includes('historia') ? storyUrl : null].filter(
    (u): u is string => u !== null
  );
  const images = await Promise.all(needed.map((u) => imageReady(u, fetchImpl)));
  if (images.some((ok) => !ok)) return { ok: false, error: 'El sitio no pudo armar la imagen ahora. Prueba otra vez en un minuto.' };

  const target = couponPublishTarget(prepared.day, coupons);
  const history = await admin
    .from('admin_audit_log')
    .select('at, after')
    .eq('action', 'publicar_meta')
    .eq('target', target)
    .gte('at', new Date(now.getTime() - LOOKBACK_MS).toISOString())
    .order('at', { ascending: false })
    .limit(50);
  if (history.error) return { ok: false, error: 'No pude revisar si estos cupones ya se publicaron. Prueba otra vez en un momento.' };
  const events = (history.data ?? []) as PublishEvent[];

  const log = (red: CouponTarget, after: Record<string, unknown>) =>
    logAdminEvent(admin, { actor, action: 'publicar_meta', target, after: { red, ...after } });

  async function publishOn(t: CouponTarget): Promise<TargetResult> {
    const state = publishState(events, t, now.getTime());
    if (state.kind === 'publicado') return { ok: true, permalink: state.permalink, already: true };
    if (state.kind === 'en-curso') {
      return {
        ok: false,
        error: state.uncertain
          ? 'Hace poco no llegó la respuesta de Meta: revisa si salió antes de volver a intentar (en 10 minutos se puede de nuevo).'
          : 'Se está publicando desde otra pestaña o un toque anterior. Espera un minuto.',
      };
    }
    await log(t, { estado: 'publicando' });
    try {
      const done =
        t === 'instagram'
          ? await publishInstagramImage(conn, appCreds, { imageUrl: feedUrl, caption: prepared.captions.instagram }, { fetchImpl }).then((r) => ({
              id: r.mediaId,
              permalink: r.permalink,
            }))
          : t === 'historia'
            ? await publishInstagramImage(conn, appCreds, { imageUrl: storyUrl, story: true }, { fetchImpl }).then((r) => ({
                id: r.mediaId,
                permalink: r.permalink,
              }))
            : await publishFacebookPhotos(conn, appCreds, { imageUrls: [feedUrl], message: prepared.captions.facebook }, { fetchImpl }).then(
                (r) => ({ id: r.postId, permalink: r.permalink })
              );
      await log(t, { estado: 'publicado', id: done.id, permalink: done.permalink, codigos: coupons.map((c) => c.code) });
      return { ok: true, permalink: done.permalink };
    } catch (err) {
      const uncertain = err instanceof PublishError && err.uncertain;
      const error = err instanceof PublishError ? err.message : metaErrorMessage(err, 'guardada');
      const detalle = err instanceof Error ? redactTokens(err.message).slice(0, 500) : null;
      await log(t, { estado: uncertain ? 'incierto' : 'error', error, detalle });
      return uncertain ? { ok: false, error, uncertain: true } : { ok: false, error };
    }
  }

  const settled = await Promise.all(targets.map(async (t) => [t, await publishOn(t)] as const));
  const results: Partial<Record<CouponTarget, TargetResult>> = {};
  for (const [t, result] of settled) results[t] = result;
  return { ok: true, dayLabel: prepared.dayLabel, results };
}

/** Los cupones que ya salieron hoy en alguna red (sus códigos), o [] si ninguno. Nunca lanza. */
export async function couponsPublishedOn(admin: SupabaseClient, day: number): Promise<string[]> {
  try {
    const { data, error } = await admin
      .from('admin_audit_log')
      .select('target, after')
      .eq('action', 'publicar_meta')
      .like('target', `cupones:${day}:%`)
      .order('at', { ascending: false })
      .limit(50);
    if (error || !Array.isArray(data)) return [];
    const codes = new Set<string>();
    for (const row of data as { target: string; after: unknown }[]) {
      const after = (row.after ?? {}) as { estado?: unknown };
      if (after.estado !== 'publicado') continue;
      for (const code of row.target.slice(`cupones:${day}:`.length).split('.')) if (code) codes.add(code);
    }
    return [...codes];
  } catch {
    return [];
  }
}

export type CouponAutoOutcome = 'publicado' | 'parcial' | 'sin_cupones' | 'ya_publicado_hoy' | 'fuera_de_horario' | 'error';

export interface CouponAutoResult {
  outcome: CouponAutoOutcome;
  /** Los códigos que se publicaron o se habrían publicado ('' en un cupón sin código). */
  codigos: string[];
  /** Qué pasó en cada red, cuando se intentó. */
  redes?: Partial<Record<CouponTarget, 'publicado' | 'ya_estaba' | 'error'>>;
  detalle?: string;
}

/** Los cupones completos de un aviso del canal, o [] si no es un aviso de cupones. Puro. */
export function couponsOfNotice(text: string): Coupon[] {
  return isCouponNotice(text) ? parseCouponText(text) : [];
}

/**
 * Publica solos los cupones de un aviso del canal, con las reglas de arriba.
 * Nunca lanza: lo que pase queda en el resultado, para el resumen de la pasada.
 */
export async function autoPublishCoupons(
  admin: SupabaseClient,
  text: string,
  now: Date,
  deps: CouponPublishDeps = {}
): Promise<CouponAutoResult> {
  const coupons = couponsOfNotice(text);
  const codigos = coupons.map((c) => c.code);
  if (coupons.length === 0) return { outcome: 'sin_cupones', codigos };
  if (!withinPublishHours(chileHour(now))) return { outcome: 'fuera_de_horario', codigos };
  const already = await couponsPublishedOn(admin, chileDay(now));
  if (already.length > 0) return { outcome: 'ya_publicado_hoy', codigos, detalle: `Hoy ya salieron ${already.join(', ')}.` };
  try {
    const result = await publishCouponsCore(admin, coupons, [...COUPON_TARGETS], COUPON_AUTO_ACTOR, now, deps);
    if (!result.ok) return { outcome: 'error', codigos, detalle: result.error };
    const redes: CouponAutoResult['redes'] = {};
    let okCount = 0;
    let firstError: string | undefined;
    for (const t of COUPON_TARGETS) {
      const r = result.results[t];
      if (!r) continue;
      if (r.ok) {
        okCount += 1;
        redes[t] = r.already ? 'ya_estaba' : 'publicado';
      } else {
        redes[t] = 'error';
        firstError ??= r.error;
      }
    }
    if (okCount === 0) return { outcome: 'error', codigos, redes, detalle: firstError };
    return { outcome: okCount === COUPON_TARGETS.length ? 'publicado' : 'parcial', codigos, redes, ...(firstError ? { detalle: firstError } : {}) };
  } catch (err) {
    return { outcome: 'error', codigos, detalle: err instanceof Error ? redactTokens(err.message).slice(0, 300) : String(err) };
  }
}

/** Una frase para el admin sobre lo que pasó con los cupones de un aviso. Puro. */
export function couponAutoText(r: CouponAutoResult): string {
  const list = r.codigos.map((c) => c || 'sin código').join(', ');
  switch (r.outcome) {
    case 'publicado':
      return `Cupones publicados solos en Instagram y Facebook: ${list}.`;
    case 'parcial':
      return `Cupones ${list}: salieron en parte${r.detalle ? ` (${r.detalle})` : ''}.`;
    case 'sin_cupones':
      return 'El aviso no trae cupones completos.';
    case 'ya_publicado_hoy':
      return `Cupones ${list}: hoy ya salió una publicación de cupones; si quieres estos también, publícalos desde Historias → Cupones.`;
    case 'fuera_de_horario':
      return `Cupones ${list}: llegaron fuera del horario de publicación (9:00 a 21:00); publícalos a mano si siguen vigentes.`;
    case 'error':
      return `Cupones ${list}: no se pudieron publicar${r.detalle ? ` (${r.detalle})` : ''}.`;
  }
}
