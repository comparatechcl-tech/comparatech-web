import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { isCronAuthorized } from '@/lib/cron-auth';
import { startCronRun } from '@/lib/cron-runs';
import { isProductionRuntime } from '@/lib/runtime-env';
import { pendingStoreVideos } from '@/lib/social/store-videos';
import { MAX_REQUESTS, STORE_VIDEOS_JOB, VIDEOS_JOB, recentBuildRequests, requestVideoBuild } from '@/lib/video-build';
import { dispatchVideoBuild, videoDispatchToken } from '@/lib/video-dispatch';

/**
 * Mira si hay videos por armar y, si los hay, le pide a GitHub que corra la
 * pasada que los arma (lib/video-build). Así un precio recién revisado en el
 * admin tiene su video en un rato, sin esperar el horario de GitHub, que
 * atrasa o se salta casi todas las pasadas programadas.
 *
 * La llama pg_cron de Supabase cada media hora (migración 0023). Sin videos
 * por armar no le pide nada a GitHub.
 *
 * Si no falta ninguno de los del día, mira los de tiendas (Samsung y Xiaomi,
 * lib/social/store-videos) y los pide a lo más una vez cada 3 horas. Cuando
 * sí faltan del día no hace falta: la misma pasada de GitHub arma los dos.
 *
 * Solo pide en el sitio publicado (isProductionRuntime) y con la llave
 * GITHUB_VIDEOS_TOKEN puesta. En cualquier otro lado responde cuántos videos
 * habría por armar, sin pedir nada.
 */

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

/** Pide los videos de tiendas que falten. Nunca lanza: si algo falla, los del día siguen igual. */
async function requestStoreVideos(admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>, now: Date): Promise<void> {
  try {
    if ((await recentBuildRequests(admin, now, STORE_VIDEOS_JOB)) > 0) return;
    const missing = await pendingStoreVideos(admin, now);
    if (missing === 0) return;
    const run = await startCronRun(admin, STORE_VIDEOS_JOB);
    const result = await dispatchVideoBuild();
    await run.finish(result.ok, { pedido: result.ok, intento: true, porArmar: missing }, result.ok ? undefined : result.detail);
  } catch (err) {
    console.warn('[videos de tiendas] no se pudieron pedir:', err instanceof Error ? err.message : String(err));
  }
}

export async function GET(req: NextRequest) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: 'Supabase admin no configurado' }, { status: 500 });

  const now = new Date();
  if (!isProductionRuntime()) {
    const result = await requestVideoBuild(admin, now, { write: false });
    return NextResponse.json({ ...result, prueba: true }, { status: result.ok ? 200 : 500 });
  }

  // Sin la llave no hay a quién pedirle: no se anota una pasada vacía cada media hora.
  if (!videoDispatchToken()) {
    return NextResponse.json({ ok: true, omitida: 'Falta la llave de GitHub (GITHUB_VIDEOS_TOKEN): los videos siguen con el horario de GitHub.' });
  }

  // ?probar=1: le pide a GitHub una pasada en seco (no arma ni sube nada), para
  // saber si la llave funciona sin esperar a que haya un video por armar. No
  // se anota en la bitácora: no es una pasada de verdad.
  if (req.nextUrl.searchParams.get('probar') === '1') {
    const result = await dispatchVideoBuild({ dry: true });
    return NextResponse.json(
      result.ok ? { ok: true, prueba_de_llave: 'GitHub aceptó el pedido de una pasada en seco.' } : { ok: false, motivo: result.reason, detalle: result.detail },
      { status: result.ok ? 200 : 502 }
    );
  }

  // Cada pasada queda anotada: así /admin/videos sabe que la revisión automática está corriendo.
  const run = await startCronRun(admin, VIDEOS_JOB);
  try {
    // Si algo no se puede armar, seguiría "por armar" todo el día: no se insiste cada media hora.
    if ((await recentBuildRequests(admin, now)) >= MAX_REQUESTS) {
      const body = { ok: true, pedido: false, omitida: 'Ya se pidió varias veces en las últimas horas: se espera la próxima pasada programada.' };
      await run.finish(true, body);
      return NextResponse.json(body);
    }
    const result = await requestVideoBuild(admin, now, { write: true });
    await run.finish(result.ok, result, result.ok ? undefined : result.detalle);
    if (result.motivo === 'nada_por_armar') await requestStoreVideos(admin, now);
    return NextResponse.json(result, { status: result.ok ? 200 : 502 });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await run.finish(false, null, message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
