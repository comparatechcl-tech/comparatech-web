import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logAdminEvent } from '@/lib/admin-audit';
import { chileDay, chileHour } from './carousel-url';
import { passesPublishCheck, type LiveCheck, type ShownOffer } from './live-price';
import { metaCredentials, metaErrorMessage, readMetaConnection, redactTokens, type MetaConnection, type MetaCredentials } from './meta';
import {
  PublishError,
  createInstagramReel,
  findRecentReel,
  instagramContainerStatus,
  publishFacebookReel,
  publishInstagramContainer,
  type PublishDeps,
} from './meta-publish';
import { VIDEO_MARK, VIDEO_RULES, VIDEO_WARNING_MARK, type ReadyVideo, type VideoBoard } from './videos';
import { readYoutubeConnection, uploadShort, youtubeCredentials, youtubeErrorMessage } from './youtube';

/**
 * La publicación diaria automática en Instagram y Facebook: reels de oferta
 * con la app propia de Meta. El dueño la autorizó el 25-10-2026 ("automática,
 * dale con todo"), con las mismas reglas que las publicaciones automáticas
 * del feed:
 * - a lo más REELS_PER_DAY por día, uno por pasada (hasta el 29-11-2026 era
 *   uno al día; ese día pidió "más automáticos y en mayor cantidad");
 * - solo un video listo de /admin/videos (con el precio de ahora y revisado
 *   hace poco) que no se haya subido a Instagram ni a Facebook en los últimos
 *   14 días, y sin un "Ojo" que mirar a mano, salvo que el precio lo haya
 *   revisado el dueño (o venga del canal): ahí el aviso es información para
 *   él, no un freno (igual que en el plan, pickByRules);
 * - y con el precio confirmado en Mercado Libre en el momento o, desde el
 *   28-11-2026 (Mercado Libre ya no deja confirmarlo), revisado por el dueño
 *   a mano o informado por el canal de afiliados en las últimas 6 horas
 *   (live-price: passesPublishCheck). Lo pidió él ese día.
 *
 * Corre cada media hora (app/api/cron/meta-diario, pg_cron: migración 0024;
 * hasta el 30-11-2026 eran tres pasadas fijas), solo de 9:00 a 21:00 de Chile
 * y con al menos 90 minutos entre un reel y el siguiente (PUBLISH_HOURS,
 * MIN_GAP_MS): así un precio que acaba de llegar del canal de afiliados sale
 * antes de que cambie. Cada pasada termina el reel anterior si Instagram
 * seguía procesándolo y, si todavía caben, publica otro producto. Lo que se hizo
 * queda en admin_private_settings (clave meta_daily: el último reel del día y,
 * en `earlier`, los anteriores), para no pasarse del tope aunque la tarea
 * corra de más; en la actividad del admin; y como marca de video en
 * social_posts, así /admin/videos lo muestra subido a esas redes y /hoy lo
 * lista.
 *
 * Desde el 30-11-2026, si YouTube está conectado (lib/social/youtube), el
 * mismo reel sube como Short en la misma pasada, apenas salió en Facebook o
 * Instagram. Un error de YouTube no frena el día ni cambia el resultado de
 * la pasada: queda anotado en el estado y en la actividad. Con la marca
 * `youtube` en social_posts, la tarea de Metricool (lib/social/shorts) ya no
 * lo programa de nuevo.
 */

export const META_DAILY_KEY = 'meta_daily';
export const DAILY_ACTOR = 'publicación diaria';
/** Reels que salen solos al día, uno por pasada del cron. */
export const REELS_PER_DAY = 3;
/**
 * Desde el 30-11-2026 la pasada corre cada media hora (migración 0024) para
 * que un precio recién llegado del canal salga antes de que cambie. Para que
 * los tres reels no salgan seguidos ni de madrugada: uno cada MIN_GAP_MS como
 * mínimo, y solo entre PUBLISH_HOURS (hora de Chile).
 */
export const MIN_GAP_MS = 90 * 60_000;
export const PUBLISH_HOURS = { from: 9, to: 21 } as const;

/** Si a esta hora de Chile se puede publicar solo (de 9:00 a 20:59). Pura. */
export function withinPublishHours(hour: number): boolean {
  return hour >= PUBLISH_HOURS.from && hour < PUBLISH_HOURS.to;
}

/** Cuándo salió el último reel del día en alguna red, o null si no salió ninguno. Pura. */
export function lastPublishedAt(reels: DailyState[]): number | null {
  let last: number | null = null;
  for (const reel of reels) {
    for (const n of [reel.facebook, reel.instagram]) {
      if (n.status !== 'publicado') continue;
      const t = Date.parse(n.at);
      if (Number.isFinite(t) && (last === null || t > last)) last = t;
    }
  }
  return last;
}
/** Cuántos videos se revisan en Mercado Libre, en orden, hasta dar con uno igual. */
export const DAILY_CANDIDATES = 3;
/** Un reel de Instagram que no termina de procesarse en este plazo se da por fallido. */
export const IG_PROCESSING_GIVE_UP_MS = 3 * 3600_000;

type NetworkStatus = 'pendiente' | 'procesando' | 'publicado' | 'error' | 'incierto';

export interface DailyNetwork {
  status: NetworkStatus;
  /** Instagram: el contenedor mientras se procesa. */
  containerId?: string;
  /** El id de lo publicado (media de Instagram o video de Facebook). */
  id?: string;
  permalink?: string | null;
  error?: string;
  at: string;
}

export interface DailyState {
  /** El día en Chile (AAAAMMDD). */
  day: number;
  productId: string;
  name: string;
  price: number;
  videoUrl: string;
  instagram: DailyNetwork;
  facebook: DailyNetwork;
  /** El Short en YouTube, si la conexión existe (desde el 30-11-2026). */
  youtube?: DailyNetwork;
  /** Los reels anteriores del mismo día (sin su propio `earlier`), del primero al último. */
  earlier?: DailyState[];
}

/** Todos los reels del día, del primero al último (el último es el estado mismo). */
export function reelsOfDay(state: DailyState | null): DailyState[] {
  if (!state) return [];
  return [...(state.earlier ?? []), { ...state, earlier: undefined }];
}

/** Un reel que salió en al menos una red: cuenta para el tope del día. */
function published(reel: DailyState): boolean {
  return reel.facebook.status === 'publicado' || reel.instagram.status === 'publicado';
}

export interface DailySummary {
  ok: boolean;
  /** Por qué no se hizo nada hoy, si no se hizo. */
  skipped?: string;
  state?: DailyState;
}

export interface DailyDeps extends PublishDeps {
  readBoard(admin: SupabaseClient, now: Date): Promise<VideoBoard>;
  /** El tipo del último reel publicado (readLastReelDomain): sin esto no se mira. */
  lastDomain?(admin: SupabaseClient): Promise<string | null>;
  liveCheck(items: { productId: string; shown: ShownOffer }[]): Promise<Record<string, LiveCheck>>;
  /** Cuánto esperar en esta pasada a que Instagram procese el reel. */
  igWaitMs?: number;
  now?: () => number;
}

/** Lo que el video muestra de la oferta: con esto se compara en Mercado Libre. */
function shownOf(video: ReadyVideo): ShownOffer {
  return { price: video.price, listPrice: video.listPrice, freeShipping: video.freeShipping, full: video.full };
}

/**
 * Los videos que se pueden publicar solos hoy, en el orden de la página (más
 * puntos primero). Los del mismo tipo que el reel anterior (`lastDomain`) van
 * al final: así no salen tres tablets seguidas (27 al 29-10), pero si no hay
 * otra cosa, sale igual. Un "Ojo" en el puntaje frena el video, salvo que el
 * precio lo haya revisado el dueño (o venga del canal): ese aviso es para que
 * él lo sepa, no para no publicar lo que él eligió. `skip`: productos que ya
 * salieron hoy en otra pasada. Puro.
 */
export function dailyCandidates(
  videos: ReadyVideo[],
  lastDomain: string | null = null,
  skip: ReadonlySet<string> = new Set()
): ReadyVideo[] {
  const ok = videos.filter(
    (v) =>
      !skip.has(v.id) &&
      !v.posted.instagram &&
      !v.posted.facebook &&
      // El precio de otra tienda no lo eligió nadie: sale solo sin avisos (lib/social/store-prices).
      ((v.handChecked === true && v.priceSource !== 'tienda') || !v.reason.includes(VIDEO_WARNING_MARK)) &&
      v.price > 0 &&
      v.videoUrl.startsWith('https://')
  );
  if (!lastDomain) return ok;
  return [...ok.filter((v) => v.domain !== lastDomain), ...ok.filter((v) => v.domain === lastDomain)];
}

/** El tipo del último reel subido a Instagram o Facebook, o null si no se sabe. */
export async function readLastReelDomain(admin: SupabaseClient): Promise<string | null> {
  const { data, error } = await admin
    .from('social_posts')
    .select('posted_at, products(ml_domain_id)')
    .eq('caption', VIDEO_MARK)
    .in('channel', ['instagram', 'facebook'])
    .order('posted_at', { ascending: false })
    .limit(1);
  if (error || !data?.[0]) return null;
  const product = (data[0] as { products?: { ml_domain_id?: string | null } | { ml_domain_id?: string | null }[] | null }).products;
  const row = Array.isArray(product) ? product[0] : product;
  return row?.ml_domain_id ?? null;
}

async function readState(admin: SupabaseClient): Promise<{ ok: true; state: DailyState | null } | { ok: false; error: string }> {
  const { data, error } = await admin.from('admin_private_settings').select('value').eq('key', META_DAILY_KEY).maybeSingle();
  if (error) return { ok: false, error: error.message };
  const value = data?.value as DailyState | undefined;
  return { ok: true, state: value && typeof value.day === 'number' ? value : null };
}

async function writeState(admin: SupabaseClient, state: DailyState): Promise<boolean> {
  const { error } = await admin
    .from('admin_private_settings')
    .upsert({ key: META_DAILY_KEY, value: state, updated_at: new Date().toISOString() });
  return !error;
}

/** La marca de video (como "Ya lo subí" en /admin/videos), con el id de lo publicado. */
type DailyNetworkName = 'instagram' | 'facebook' | 'youtube';

async function markPosted(admin: SupabaseClient, state: DailyState, network: DailyNetworkName, externalId: string) {
  const { error } = await admin.from('social_posts').insert({
    product_id: state.productId,
    channel: network,
    posted_price: state.price,
    caption: VIDEO_MARK,
    status: 'publicado',
    external_id: externalId,
  });
  if (error) console.error(`[meta-daily] no se pudo marcar ${network}: ${error.message}`);
}

function failure(err: unknown): { status: NetworkStatus; error: string } {
  const uncertain = err instanceof PublishError && err.uncertain;
  const message = err instanceof PublishError ? err.message : metaErrorMessage(err, 'guardada');
  const detail = err instanceof Error ? redactTokens(err.message).slice(0, 300) : '';
  return { status: uncertain ? 'incierto' : 'error', error: detail && detail !== message ? `${message} (${detail})` : message };
}

/**
 * Instagram: si el reel ya está procesado, lo publica; si no, espera hasta
 * `waitMs` en esta pasada. Devuelve el estado nuevo de la red.
 */
async function advanceInstagram(
  conn: MetaConnection,
  creds: MetaCredentials,
  ig: DailyNetwork,
  deps: DailyDeps,
  waitMs: number
): Promise<DailyNetwork> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const containerId = ig.containerId as string;
  const deadline = now() + waitMs;
  for (;;) {
    const code = await instagramContainerStatus(conn, creds, containerId, deps);
    if (code === 'FINISHED') {
      const done = await publishInstagramContainer(conn, creds, containerId, deps);
      return { status: 'publicado', containerId, id: done.mediaId, permalink: done.permalink, at: new Date(now()).toISOString() };
    }
    if (code === 'PUBLISHED') {
      // Lo publicó una pasada que se cortó antes de anotarlo: se busca su id para anotarlo y enlazarlo.
      const found = await findRecentReel(conn, creds, ig.at, deps).catch(() => null);
      return {
        ...ig,
        status: 'publicado',
        ...(found ? { id: found.mediaId, permalink: found.permalink } : {}),
        at: new Date(now()).toISOString(),
      };
    }
    if (code === 'ERROR' || code === 'EXPIRED') {
      return { ...ig, status: 'error', error: `Instagram no pudo procesar el reel (${code}).`, at: new Date(now()).toISOString() };
    }
    if (now() - new Date(ig.at).getTime() > IG_PROCESSING_GIVE_UP_MS) {
      return { ...ig, status: 'error', error: 'Instagram no terminó de procesar el reel en 3 horas.', at: new Date(now()).toISOString() };
    }
    if (now() >= deadline) return ig;
    await sleep(5_000);
  }
}

export async function runMetaDaily(admin: SupabaseClient, at: Date, deps: DailyDeps): Promise<DailySummary> {
  const now = deps.now ?? Date.now;
  const creds = metaCredentials();
  const { connection } = await readMetaConnection(admin);
  if (!creds || !connection) return { ok: false, skipped: 'Meta no está conectado (Configuración → Instagram y Facebook).' };

  const read = await readState(admin);
  // Sin poder leer lo que ya se hizo hoy, no se publica: podría repetirse.
  if (!read.ok) return { ok: false, skipped: `No se pudo leer el estado de hoy: ${read.error}` };
  const today = chileDay(at);
  let state = read.state && read.state.day === today ? read.state : null;

  // Primero, terminar el reel anterior si Instagram seguía procesándolo.
  if (state && state.instagram.status === 'procesando') {
    try {
      const ig = await advanceInstagram(connection, creds, state.instagram, deps, deps.igWaitMs ?? 40_000);
      state = { ...state, instagram: ig };
    } catch (err) {
      state = { ...state, instagram: { ...state.instagram, ...failure(err), at: new Date(now()).toISOString() } };
    }
    await writeState(admin, state);
    await logResult(admin, state, 'instagram');
    await markInstagram(admin, state);
    // Si sigue procesándose, la pasada siguiente lo termina; no se abre otro encima.
    if (state.instagram.status === 'procesando') return { ok: true, state };
  }

  // Lo hecho hoy. Un reel con una red sin respuesta ('incierto') para el día:
  // puede haber salido y no se sabe; hay que mirarlo a mano antes de seguir.
  // Un reel con las dos redes en error (por ejemplo, la conexión rota) no
  // cuenta: la pasada siguiente lo intenta de nuevo.
  const reels = reelsOfDay(state);
  const uncertain = reels.some((r) => r.facebook.status === 'incierto' || r.instagram.status === 'incierto');
  if (uncertain) {
    return { ok: true, skipped: 'Hoy una red quedó sin respuesta: hay que mirarla a mano antes de publicar otro.', state: state ?? undefined };
  }
  const done = reels.filter(published);
  if (done.length >= REELS_PER_DAY) {
    return { ok: true, skipped: `Ya se publicaron los ${REELS_PER_DAY} reels de hoy.`, state: state ?? undefined };
  }
  const skip = new Set(done.map((r) => r.productId));

  // Cada media hora pasa por aquí: fuera del horario, o muy pegado al anterior, no se abre otro.
  if (!withinPublishHours(chileHour(at))) {
    return { ok: true, skipped: `Fuera del horario de publicación (${PUBLISH_HOURS.from}:00 a ${PUBLISH_HOURS.to}:00 de Chile).`, state: state ?? undefined };
  }
  const last = lastPublishedAt(done);
  if (last !== null && now() - last < MIN_GAP_MS) {
    const minutes = Math.max(0, Math.floor((now() - last) / 60_000));
    return { ok: true, skipped: `El reel anterior salió hace ${minutes} min: el siguiente espera al menos ${MIN_GAP_MS / 60_000} minutos.`, state: state ?? undefined };
  }

  // Elegir el video de esta pasada.
  const board = await deps.readBoard(admin, at);
  const lastDomain = deps.lastDomain ? await deps.lastDomain(admin) : null;
  const candidates = dailyCandidates(board.videos, lastDomain, skip).slice(0, DAILY_CANDIDATES);
  if (candidates.length === 0) {
    return {
      ok: true,
      skipped: done.length > 0 ? `No hay otro video listo que cumpla las reglas hoy (ya salieron ${done.length}).` : 'No hay un video listo que cumpla las reglas hoy.',
      state: state ?? undefined,
    };
  }
  const checks = await deps.liveCheck(candidates.map((v) => ({ productId: v.id, shown: shownOf(v) })));
  // Confirmado en Mercado Libre, o revisado por el dueño (o del canal) hace poco: ver passesPublishCheck.
  const video = candidates.find((v) => passesPublishCheck(v, checks[v.id], now(), VIDEO_RULES.maxPriceAgeMs));
  if (!video) {
    return {
      ok: true,
      skipped: 'Ningún video pasó la revisión del precio (ni confirmado en Mercado Libre ni revisado a mano en las últimas horas).',
      state: state ?? undefined,
    };
  }

  const stamp = new Date(now()).toISOString();
  // Los anteriores del día se guardan tal cual (los que fallaron del todo también: son el registro del día).
  const earlier = reels;
  state = {
    day: today,
    productId: video.id,
    name: video.name,
    price: video.price,
    videoUrl: video.videoUrl,
    instagram: { status: 'pendiente', at: stamp },
    facebook: { status: 'pendiente', at: stamp },
    ...(earlier.length > 0 ? { earlier } : {}),
  };
  // Primero se anota el día: si después algo se corta, la próxima pasada no vuelve a publicar.
  if (!(await writeState(admin, state))) return { ok: false, skipped: 'No se pudo anotar el día: no se publicó nada.' };

  try {
    const fb = await publishFacebookReel(connection, creds, { videoUrl: video.videoUrl, description: video.texts.facebook }, deps);
    state = { ...state, facebook: { status: 'publicado', id: fb.videoId, at: new Date(now()).toISOString() } };
    await markPosted(admin, state, 'facebook', fb.videoId);
  } catch (err) {
    state = { ...state, facebook: { ...failure(err), at: new Date(now()).toISOString() } };
  }
  await writeState(admin, state);
  await logResult(admin, state, 'facebook');

  try {
    const containerId = await createInstagramReel(
      connection,
      creds,
      { videoUrl: video.videoUrl, caption: video.texts.instagram, coverUrl: video.coverUrl },
      deps
    );
    const processing: DailyNetwork = { status: 'procesando', containerId, at: new Date(now()).toISOString() };
    state = { ...state, instagram: processing };
    await writeState(admin, state);
    const ig = await advanceInstagram(connection, creds, processing, deps, deps.igWaitMs ?? 30_000);
    state = { ...state, instagram: ig };
  } catch (err) {
    state = { ...state, instagram: { ...state.instagram, ...failure(err), at: new Date(now()).toISOString() } };
  }
  await writeState(admin, state);
  if (state.instagram.status !== 'procesando') await logResult(admin, state, 'instagram');
  await markInstagram(admin, state);

  // El Short en YouTube, con el mismo video, si el reel salió (o va saliendo) en alguna red de Meta.
  const out = state.facebook.status === 'publicado' || state.instagram.status === 'publicado' || state.instagram.status === 'procesando';
  if (out) {
    const yt = await publishYoutubeShort(admin, state, video, deps);
    if (yt) {
      state = { ...state, youtube: yt };
      await writeState(admin, state);
      await logResult(admin, state, 'youtube');
      if (yt.status === 'publicado' && yt.id) await markPosted(admin, state, 'youtube', yt.id);
    }
  }

  const bad = (s: NetworkStatus) => s === 'error' || s === 'incierto';
  return { ok: !bad(state.facebook.status) || !bad(state.instagram.status), state };
}

/**
 * Sube el reel a YouTube como Short. null si YouTube no está conectado (no
 * es un error: es lo normal hasta que el dueño conecte el canal). Nunca lanza.
 */
async function publishYoutubeShort(admin: SupabaseClient, state: DailyState, video: ReadyVideo, deps: DailyDeps): Promise<DailyNetwork | null> {
  const creds = youtubeCredentials();
  if (!creds) return null;
  const { connection } = await readYoutubeConnection(admin);
  if (!connection) return null;
  const now = deps.now ?? Date.now;
  try {
    const short = await uploadShort(
      connection,
      creds,
      { videoUrl: video.videoUrl, title: video.texts.youtubeTitle, description: video.texts.youtubeDescription },
      { fetchImpl: deps.fetchImpl }
    );
    return { status: 'publicado', id: short.videoId, permalink: short.url, at: new Date(now()).toISOString() };
  } catch (err) {
    // Sin respuesta en la subida misma no se sabe si quedó: se avisa como incierto.
    const uncertain = err instanceof Error && err.name === 'AbortError';
    return { status: uncertain ? 'incierto' : 'error', error: youtubeErrorMessage(err).slice(0, 300), at: new Date(now()).toISOString() };
  }
}

/**
 * Anota el reel de Instagram si salió. Sin el id de la publicación (se cortó
 * una pasada y no se encontró), se anota con el del contenedor: lo que
 * importa es que quede marcado, para que no se pida subirlo de nuevo.
 */
async function markInstagram(admin: SupabaseClient, state: DailyState) {
  const ig = state.instagram;
  if (ig.status !== 'publicado') return;
  const id = ig.id ?? (ig.containerId ? `contenedor:${ig.containerId}` : null);
  if (id) await markPosted(admin, state, 'instagram', id);
}

async function logResult(admin: SupabaseClient, state: DailyState, network: DailyNetworkName) {
  const n = state[network];
  if (!n) return;
  await logAdminEvent(admin, {
    actor: DAILY_ACTOR,
    action: 'publicar_meta',
    target: `video:${state.day}:${state.productId}`,
    after: { red: network, estado: n.status, producto: state.name, precio: state.price, id: n.id ?? null, permalink: n.permalink ?? null, error: n.error ?? null },
  });
}
