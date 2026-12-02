import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { readCandidateStats, readClickCounts } from '@/lib/admin-stats';
import { countTodayPrices, readLastChannelPass, readReviewersToday, readTodaySocial } from '@/lib/admin-today';
import { chileDay } from '@/lib/social/carousel-url';
import { readMetaConnection } from '@/lib/social/meta';
import { REELS_PER_DAY } from '@/lib/social/meta-daily';
import { readYoutubeConnection, youtubeCredentials } from '@/lib/social/youtube';

export const dynamic = 'force-dynamic';

/**
 * Resumen del admin: lo de hoy y la rutina, en una pantalla de teléfono.
 *
 * Desde el 23-11-2026 Mercado Libre no entrega precios, y lo que mueve el
 * sitio es lo que el dueño hace cada día en 10 minutos: escribir unos precios,
 * decidir los candidatos que trajo el canal y compartir una historia. Todo
 * lo demás sale solo (reel, historia, Short, canal de afiliados). Por eso
 * esta vista muestra tres números y los botones de esa rutina, y avisa solo
 * cuando algo necesita al dueño (dueño, 30-11-2026: "un método claro").
 *
 * Hasta ese día mostraba la salud del refresco de precios, la prospección,
 * los links sin verificar, "Requieren acción" (Problemas) y la cobertura
 * por categoría: todo dependía de que Mercado Libre entregara precios y
 * vendedores, y quedó como ruido.
 *
 * Si una consulta falla se muestra "—", nunca un 0: un 0 por error se lee
 * como "todo al día".
 */

/** Si la última pasada del canal tiene más que esto, se avisa: debería correr cada media hora. */
const CHANNEL_LATE_MS = 2 * 3_600_000;

const NUMBER = new Intl.NumberFormat('es-CL');
const TZ = 'America/Santiago';
const timeFmt = new Intl.DateTimeFormat('es-CL', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dayFmt = new Intl.DateTimeFormat('es-CL', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });

function num(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : NUMBER.format(value);
}

function timeOf(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : timeFmt.format(date);
}

const BUTTON =
  'flex min-h-12 items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm font-semibold text-fg transition hover:border-accent';

export default async function ResumenPage() {
  const admin = getSupabaseAdmin();
  const now = new Date();
  const today = chileDay(now);

  const [prices, candidates, clicks, channel, social, meta, youtube, reviewers] = await Promise.all([
    admin ? countTodayPrices(admin, now) : null,
    readCandidateStats(admin, now),
    readClickCounts(admin, now),
    admin ? readLastChannelPass(admin) : null,
    admin ? readTodaySocial(admin, now, today) : null,
    admin ? readMetaConnection(admin).catch(() => ({ connection: null })) : { connection: null },
    admin ? readYoutubeConnection(admin).catch(() => ({ connection: null })) : { connection: null },
    admin ? readReviewersToday(admin, now) : null,
  ]);

  const pending = candidates.data?.porRevisar ?? null;
  const newToday = candidates.data?.nuevosHoy ?? null;
  const reels = social?.reels ?? [];
  const storyToday = social?.story?.today ?? null;
  const channelLate = channel ? now.getTime() - new Date(channel.at).getTime() > CHANNEL_LATE_MS : true;

  // Avisos: solo lo que necesita al dueño.
  const alerts: { tone: 'warn' | 'bad'; text: string; href?: string; cta?: string }[] = [];
  if (!meta.connection) alerts.push({ tone: 'bad', text: 'Instagram y Facebook no están conectados: el reel y la historia del día no salen.', href: '/admin/configuracion/meta', cta: 'Conectar' });
  if (youtubeCredentials() && !youtube.connection) alerts.push({ tone: 'warn', text: 'YouTube no está conectado: el Short del día no sale.', href: '/admin/configuracion/youtube', cta: 'Conectar' });
  if (social?.failed) alerts.push({ tone: 'bad', text: `El reel de hoy falló: ${social.failed}`, href: '/admin/videos', cta: 'Ver' });
  if (social?.story?.pause && social.story.pause !== 'activa') alerts.push({ tone: 'warn', text: 'La historia automática está en pausa.', href: '/admin/historias', cta: 'Ver' });
  if (channel && !channel.ok) alerts.push({ tone: 'warn', text: `La última lectura del canal de afiliados falló: ${channel.error ?? 'sin detalle'}.` });
  else if (channelLate) alerts.push({ tone: 'warn', text: channel ? `El canal de afiliados no se lee desde las ${timeOf(channel.at)}: debería leerse cada media hora.` : 'El canal de afiliados todavía no se ha leído (migración 0021 y variables de Telegram en Railway).' });
  if (candidates.error || clicks.error || prices === null) alerts.push({ tone: 'bad', text: `No se pudo leer parte de la base: ${[candidates.error, clicks.error, prices === null ? 'precios de hoy' : null].filter(Boolean).join(' · ')}.` });

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:py-10">
      <h1 className="font-heading text-2xl font-bold text-fg">{capitalize(dayFmt.format(now))}</h1>
      <p className="mt-1 text-sm text-muted">
        {channel && channel.ok
          ? `Canal de afiliados leído a las ${timeOf(channel.at)}: ${plural(channel.avisosNuevos, 'aviso nuevo', 'avisos nuevos')}, ${plural(channel.precios, 'precio guardado', 'precios guardados')}, ${plural(channel.publicados, 'producto nuevo publicado solo', 'productos nuevos publicados solos')}${channel.enCola > 0 ? `, ${plural(channel.enCola, 'candidato por revisar', 'candidatos por revisar')}` : ''}.`
          : 'El canal de afiliados se lee solo cada media hora.'}
      </p>

      {alerts.length > 0 && (
        <ul className="mt-5 flex flex-col gap-2">
          {alerts.map((a) => (
            <li
              key={a.text}
              role={a.tone === 'bad' ? 'alert' : undefined}
              className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
                a.tone === 'bad' ? 'border-red-500/40 bg-red-500/10 text-red-400' : 'border-amber-500/40 bg-amber-500/10 text-amber-400'
              }`}
            >
              <span>{a.text}</span>
              {a.href && (
                <Link href={a.href} className="shrink-0 font-semibold underline">
                  {a.cta}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Los tres números del día. */}
      <section className="mt-6 grid grid-cols-3 gap-3">
        <Kpi
          label="Precios de hoy"
          value={num(prices?.total)}
          sub={prices ? `${num(prices.manual)} tuyos · ${num(prices.canal)} del canal` : undefined}
          href="/admin/precios"
        />
        <Kpi label="Candidatos" value={num(pending)} sub={newToday ? `+${num(newToday)} hoy` : undefined} href="/admin/candidatos" />
        <Kpi
          label="Salió a redes"
          value={social ? `${reels.length} de ${REELS_PER_DAY}` : '—'}
          sub={social ? `reels · historia ${storyToday?.status === 'publicado' ? '✓' : 'pendiente'}` : undefined}
          href="/admin/videos"
        />
      </section>

      {/* Los revisores de precios (lib/admin-roles), si los hay: cuánto anotó cada uno hoy. */}
      {reviewers && reviewers.length > 0 && (
        <p className="mt-3 text-sm text-muted">
          Revisores hoy:{' '}
          {reviewers.map((r, i) => (
            <span key={r.name}>
              {i > 0 && ' · '}
              {r.name} <strong className="text-fg">{num(r.count)}</strong>
            </span>
          ))}
        </p>
      )}

      {/* La rutina, en el orden del día. */}
      <section className="mt-6 flex flex-col gap-2" aria-label="Rutina del día">
        <Link href="/admin/precios" className={BUTTON}>
          <span>
            Revisar precios
            <span className="block text-xs font-normal text-muted">Escribe el precio de hoy de 3 a 5 productos: con eso salen los reels y la historia.</span>
          </span>
          <ArrowRight size={16} className="shrink-0 text-accent" aria-hidden />
        </Link>
        {pending !== null && pending > 0 && (
          <Link href="/admin/candidatos" className={BUTTON}>
            <span>
              Revisar {plural(pending, 'candidato', 'candidatos')}
              <span className="block text-xs font-normal text-muted">Lo que no se pudo publicar solo: aprobar o rechazar.</span>
            </span>
            <ArrowRight size={16} className="shrink-0 text-accent" aria-hidden />
          </Link>
        )}
        <Link href="/admin/historias" className={BUTTON}>
          <span>
            Compartir historias
            <span className="block text-xs font-normal text-muted">Una o dos a Instagram y TikTok desde el teléfono: lo único que no sale solo.</span>
          </span>
          <ArrowRight size={16} className="shrink-0 text-accent" aria-hidden />
        </Link>
      </section>

      {/* Lo que salió solo hoy. */}
      <section className="mt-8">
        <h2 className="font-heading text-lg font-semibold text-fg">Hoy en redes</h2>
        {!social ? (
          <p className="mt-2 text-sm text-muted">No se pudo leer qué salió hoy.</p>
        ) : reels.length === 0 && !storyToday && !social.coupons ? (
          <p className="mt-2 text-sm text-muted">
            Nada todavía. El reel y la historia salen solos en la media hora siguiente a un precio de hoy, de 9:00 a 21:00; los
            cupones del canal, en la media hora siguiente al aviso.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-border rounded-xl border border-border bg-surface">
            {reels.map((r, i) => (
              <li key={`${r.name}-${i}`} className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
                <span className="min-w-0">
                  <span className="block font-medium text-fg">Reel: {r.name}</span>
                  <span className="block text-xs text-muted">
                    {[r.instagram ? 'Instagram' : null, r.facebook ? 'Facebook' : null, r.youtube === true ? 'YouTube' : null].filter(Boolean).join(' · ')}
                    {r.youtube === false ? ' · YouTube falló' : ''}
                  </span>
                </span>
                {r.permalink && (
                  <a href={r.permalink} target="_blank" rel="noopener noreferrer" className="shrink-0 text-xs font-medium text-accent hover:underline">
                    Ver
                  </a>
                )}
              </li>
            ))}
            {social.coupons && (
              <li className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
                <span className="min-w-0">
                  <span className="block font-medium text-fg">Cupones: {social.coupons.codes.join(', ')}</span>
                  <span className="block text-xs text-muted">{social.coupons.networks.join(' · ')}</span>
                </span>
                {social.coupons.permalink && (
                  <a href={social.coupons.permalink} target="_blank" rel="noopener noreferrer" className="shrink-0 text-xs font-medium text-accent hover:underline">
                    Ver
                  </a>
                )}
              </li>
            )}
            {storyToday && (
              <li className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
                <span className="min-w-0">
                  <span className="block font-medium text-fg">Historia: {storyToday.name}</span>
                  <span className="block text-xs text-muted">
                    {storyToday.status === 'publicado' ? 'Instagram' : storyToday.status === 'error' ? 'Falló, se reintenta en la próxima media hora' : 'Sin respuesta de Instagram: mira la cuenta'}
                  </span>
                </span>
                {storyToday.permalink && (
                  <a href={storyToday.permalink} target="_blank" rel="noopener noreferrer" className="shrink-0 text-xs font-medium text-accent hover:underline">
                    Ver
                  </a>
                )}
              </li>
            )}
          </ul>
        )}
      </section>

      {/* Plata: los clics son lo único que se ve al tiro; las comisiones tardan semanas. */}
      <p className="mt-8 flex items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm">
        <span className="text-muted">
          Clics a Mercado Libre hoy / 7 días:{' '}
          <strong className="font-heading text-base text-fg">
            {clicks.missing ? '—' : `${num(clicks.data?.hoy)} / ${num(clicks.data?.ultimos7)}`}
          </strong>
        </span>
        <Link href="/admin/metricas" className="shrink-0 text-xs font-medium text-accent hover:underline">
          Ver métricas
        </Link>
      </p>
    </main>
  );
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function plural(n: number, one: string, many: string): string {
  return `${NUMBER.format(n)} ${n === 1 ? one : many}`;
}

function Kpi({ label, value, sub, href }: { label: string; value: string; sub?: string; href: string }) {
  return (
    <Link href={href} className="block rounded-xl border border-border bg-surface p-3 transition hover:border-accent/50 sm:p-4">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-1 font-heading text-2xl font-bold text-fg sm:text-3xl">{value}</p>
      {sub && <p className="mt-1 text-[11px] leading-snug text-muted sm:text-xs">{sub}</p>}
    </Link>
  );
}
