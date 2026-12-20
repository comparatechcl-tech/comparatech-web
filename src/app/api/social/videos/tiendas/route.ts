import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { isCronAuthorized } from '@/lib/cron-auth';
import { isProductionRuntime } from '@/lib/runtime-env';
import { SITE_URL } from '@/lib/site';
import { chooseTrack, listMusic, readMusicLog, signMusic, tracksForTemplate, writeMusicLog } from '@/lib/social/music';
import { STORE_VIDEO_RULES, readStoreVideos } from '@/lib/social/store-videos';
import { ensureVideoBucket, signVideoUploads } from '@/lib/social/videos';

/**
 * Qué videos de tiendas armar ahora (lib/social/store-videos): lo mismo que
 * /api/social/videos/plan, con los mismos campos, para productos del catálogo
 * de Samsung y Xiaomi. Lo llama el generador con --tiendas y el secreto de
 * los crons. ?n= pide menos (1 a 6).
 *
 * No publica ni marca nada. `subir` y `musica` son direcciones firmadas: quien
 * llama no las imprime ni las guarda.
 */

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: 'Supabase admin no configurado' }, { status: 500 });

  const asked = Number(req.nextUrl.searchParams.get('n'));
  const count = Number.isInteger(asked) && asked >= 1 ? Math.min(asked, STORE_VIDEO_RULES.max) : STORE_VIDEO_RULES.max;
  const now = new Date();

  try {
    await ensureVideoBucket(admin);
    const plan = await readStoreVideos(admin, now, count);
    if (plan.marksError) throw new Error(`No se pudo leer lo ya subido: ${plan.marksError}`);
    if (plan.failed.length > 0 && plan.picks.length === 0) {
      throw new Error(`No se pudo leer el catálogo de ${plan.failed.join(' ni el de ')}.`);
    }

    const tracks = await listMusic(admin);
    // La misma cuenta de canciones de los demás videos: así no se repiten entre unos y otros.
    const log = tracks.length > 0 ? await readMusicLog(admin) : [];
    let logged = false;
    const seleccion = [];
    for (const pick of plan.picks) {
      let subir = null;
      let musica = null;
      if (!pick.exists) {
        const track = chooseTrack(tracksForTemplate(tracks, pick.template), log, plan.date, pick.id);
        if (track && !log.some((u) => u.date === plan.date && u.productId === pick.id && u.track === track)) {
          log.push({ date: plan.date, productId: pick.id, track });
          logged = true;
        }
        const [uploads, url] = await Promise.all([signVideoUploads(admin, pick.file), track ? signMusic(admin, track) : null]);
        subir = { video: uploads.video, portada: uploads.cover, sinMusica: uploads.silent };
        musica = track && url ? { nombre: track, url } : null;
      }
      seleccion.push({
        id: pick.id,
        nombre: pick.item.name,
        ...pick.claims,
        precio: pick.item.price,
        precio_revisado: new Date(pick.readAt).toISOString(),
        foto: pick.item.image ?? null,
        // El cierre dice "Búscalo en comparatech.cl": todos estos tienen ficha en el sitio.
        en_sitio: true,
        plantilla: pick.template,
        archivo: pick.file,
        ya_existe: pick.exists,
        subir,
        musica,
      });
    }
    if (logged && isProductionRuntime()) await writeMusicLog(admin, log);

    return NextResponse.json(
      { ok: true, generado: now.toISOString(), fecha: plan.date, sitio: SITE_URL, seleccion },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
