import type { SupabaseClient } from '@supabase/supabase-js';
import { getReviewerNames } from '@/lib/admin-roles';
import { CHANNEL_JOB } from '@/lib/channel-sync';
import { startOfChileDay } from '@/lib/clicks';
import { CHANNEL_PRICE_SOURCE, MANUAL_PRICE_SOURCE, PRICE_TODAY_MS } from '@/lib/price-freshness';
import { META_DAILY_KEY, reelsOfDay, type DailyState } from '@/lib/social/meta-daily';
import { readStoryAutoStatus, type StoryAutoStatus } from '@/lib/social/meta-story';

/**
 * Lo que el Resumen del admin muestra de hoy (dueño, 30-11-2026: "un método
 * claro de qué hacer cada día"): cuántos productos tienen precio de hoy y de
 * dónde salió, cómo va lo que sale solo a redes, y cuándo se leyó el canal
 * de afiliados por última vez. Cada lectura devuelve null si falló: la
 * página muestra "—", nunca un 0 que se lea como "todo al día".
 */

export interface TodayPrices {
  /** Productos a la venta con precio de hoy (dentro de PRICE_TODAY_MS). */
  total: number;
  manual: number;
  canal: number;
}

/** Cuántos productos tienen precio de hoy, y cuántos de cada origen. null si no se pudo contar. */
export async function countTodayPrices(admin: SupabaseClient, now: Date): Promise<TodayPrices | null> {
  const since = new Date(now.getTime() - PRICE_TODAY_MS).toISOString();
  const count = (source: string) =>
    admin
      .from('products')
      .select('id', { count: 'exact', head: true })
      .eq('is_active', true)
      .gte('price_checked_at', since)
      .eq('offer_info->>source', source);
  const [manual, canal] = await Promise.all([count(MANUAL_PRICE_SOURCE), count(CHANNEL_PRICE_SOURCE)]);
  if (manual.error || canal.error) return null;
  const m = manual.count ?? 0;
  const c = canal.count ?? 0;
  return { total: m + c, manual: m, canal: c };
}

export interface ChannelPass {
  at: string;
  ok: boolean;
  /** Avisos nuevos leídos en esa pasada. */
  avisosNuevos: number;
  /** Precios guardados en productos del sitio. */
  precios: number;
  /** Productos nuevos que la pasada publicó sola en el sitio (desde la tarde del 30-11-2026). */
  publicados: number;
  /** Productos que quedaron en Candidatos (no se pudieron publicar solos). */
  enCola: number;
  /** Por qué falló, si falló. */
  error: string | null;
}

/** La última pasada del canal de afiliados (bitácora cron_runs). null si no hay o no se pudo leer. */
export async function readLastChannelPass(admin: SupabaseClient): Promise<ChannelPass | null> {
  const { data, error } = await admin
    .from('cron_runs')
    .select('started_at, ok, summary, error')
    .eq('job', CHANNEL_JOB)
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as { started_at: string; ok: boolean | null; summary: unknown; error: string | null };
  const s = (row.summary && typeof row.summary === 'object' ? row.summary : {}) as {
    avisos_nuevos?: unknown;
    precios?: unknown;
    no_estan?: unknown;
  };
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const outcomes = Array.isArray(s.no_estan) ? s.no_estan.map((p) => (p as { cola?: { outcome?: string } })?.cola?.outcome) : [];
  const publicados = outcomes.filter((o) => o === 'publicado' || o === 'en_pausa').length;
  const enCola = outcomes.filter((o) => o === 'en_cola').length;
  return { at: row.started_at, ok: row.ok === true, avisosNuevos: n(s.avisos_nuevos), precios: n(s.precios), publicados, enCola, error: row.error ?? null };
}

export interface TodaySocial {
  /** Reels que salieron hoy en Instagram o Facebook, del primero al último. */
  reels: { name: string; instagram: boolean; facebook: boolean; youtube: boolean | null; permalink: string | null }[];
  /** Un reel con error en las dos redes hoy, si lo hubo: el texto del error. */
  failed: string | null;
  story: StoryAutoStatus | null;
  /** Los cupones que salieron hoy (códigos) y en qué redes; null si ninguno. */
  coupons: { codes: string[]; networks: string[]; permalink: string | null } | null;
}

/** Los cupones publicados hoy, desde Actividad ('publicar_meta', target cupones:{día}:…). Nunca lanza. */
async function readTodayCoupons(admin: SupabaseClient, today: number): Promise<TodaySocial['coupons']> {
  try {
    const { data, error } = await admin
      .from('admin_audit_log')
      .select('target, after')
      .eq('action', 'publicar_meta')
      .like('target', `cupones:${today}:%`)
      .order('at', { ascending: false })
      .limit(50);
    if (error || !Array.isArray(data) || data.length === 0) return null;
    const codes = new Set<string>();
    const networks = new Set<string>();
    let permalink: string | null = null;
    const label: Record<string, string> = { instagram: 'Instagram', historia: 'historia', facebook: 'Facebook' };
    for (const row of data as { target: string; after: unknown }[]) {
      const after = (row.after ?? {}) as { estado?: unknown; red?: unknown; permalink?: unknown };
      if (after.estado !== 'publicado') continue;
      for (const code of row.target.slice(`cupones:${today}:`.length).split('.')) if (code) codes.add(code === 'SINCODIGO' ? 'sin código' : code);
      if (typeof after.red === 'string') networks.add(label[after.red] ?? after.red);
      if (after.red === 'instagram' && typeof after.permalink === 'string') permalink = after.permalink;
    }
    if (networks.size === 0) return null;
    return { codes: [...codes], networks: ['Instagram', 'historia', 'Facebook'].filter((n) => networks.has(n)), permalink };
  } catch {
    return null;
  }
}

/** Qué salió solo a redes hoy (reels y la historia). null si no se pudo leer nada. */
export async function readTodaySocial(admin: SupabaseClient, at: Date, today: number): Promise<TodaySocial | null> {
  const [daily, story, coupons] = await Promise.all([
    admin.from('admin_private_settings').select('value').eq('key', META_DAILY_KEY).maybeSingle(),
    readStoryAutoStatus(admin, at).catch(() => null),
    readTodayCoupons(admin, today),
  ]);
  if (daily.error && !story) return null;
  const state = (daily.data?.value ?? null) as DailyState | null;
  const reels = state && typeof state.day === 'number' && state.day === today ? reelsOfDay(state) : [];
  const out = reels
    .filter((r) => r.instagram.status === 'publicado' || r.facebook.status === 'publicado')
    .map((r) => ({
      name: r.name,
      instagram: r.instagram.status === 'publicado',
      facebook: r.facebook.status === 'publicado',
      youtube: r.youtube ? r.youtube.status === 'publicado' : null,
      permalink: r.instagram.permalink ?? null,
    }));
  const bad = reels.find((r) => r.instagram.status === 'error' && r.facebook.status === 'error');
  return { reels: out, failed: bad ? (bad.instagram.error ?? bad.facebook.error ?? 'falló') : null, story, coupons };
}

export interface ReviewerToday {
  name: string;
  /** Precios guardados a mano hoy por esa persona (Actividad: 'precio_manual'). */
  count: number;
}

/**
 * Cuántos precios anotó hoy cada revisor de ADMIN_REVISORES (lib/admin-roles),
 * con 0 para quien no anotó nada. [] si no hay revisores configurados; null
 * si no se pudo leer la actividad.
 */
export async function readReviewersToday(admin: SupabaseClient, now: Date): Promise<ReviewerToday[] | null> {
  const reviewers = getReviewerNames();
  if (reviewers.length === 0) return [];
  const { data, error } = await admin
    .from('admin_audit_log')
    .select('actor')
    .eq('action', 'precio_manual')
    .in('actor', reviewers)
    .gte('at', startOfChileDay(now).toISOString())
    .limit(2000);
  if (error || !Array.isArray(data)) return null;
  const counts = new Map(reviewers.map((r) => [r, 0]));
  for (const row of data as { actor: string }[]) counts.set(row.actor, (counts.get(row.actor) ?? 0) + 1);
  return reviewers.map((name) => ({ name, count: counts.get(name) ?? 0 }));
}
