import { NextRequest, NextResponse } from 'next/server';
import { adminName } from '@/lib/admin-auth';
import { logAdminEvent } from '@/lib/admin-audit';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { SITE_URL } from '@/lib/site';
import {
  exchangeCode,
  readOwnChannel,
  readYoutubeConnection,
  verifyState,
  writeYoutubeConnection,
  youtubeCredentials,
  youtubeErrorMessage,
} from '@/lib/social/youtube';

export const dynamic = 'force-dynamic';

const PAGE = '/admin/configuracion/youtube';

function back(params: Record<string, string>): NextResponse {
  const url = new URL(PAGE, SITE_URL);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return NextResponse.redirect(url);
}

/**
 * La vuelta de Google después de que el dueño autoriza (lib/social/youtube).
 * Solo sirve con la sesión del admin y con un estado firmado por este
 * servidor: así un link ajeno no puede conectar otro canal. El código se
 * cambia por el refresh token y se guarda; el token nunca viaja en la URL
 * de vuelta ni queda en la actividad.
 */
export async function GET(req: NextRequest) {
  const who = await adminName();
  if (!who) return NextResponse.redirect(new URL(`/admin/entrar?volver=${encodeURIComponent(PAGE)}`, SITE_URL));

  const creds = youtubeCredentials();
  if (!creds) return back({ error: 'Faltan YOUTUBE_CLIENT_ID y YOUTUBE_CLIENT_SECRET en Railway.' });

  const params = req.nextUrl.searchParams;
  const denied = params.get('error');
  if (denied) {
    return back({ error: denied === 'access_denied' ? 'No se dio el permiso en Google: no se conectó nada.' : `Google respondió: ${denied}` });
  }
  const actor = verifyState(params.get('state'), creds);
  if (!actor) return back({ error: 'La vuelta de Google no coincide con un intento de conectar reciente. Toca "Conectar" otra vez.' });
  const code = params.get('code');
  if (!code) return back({ error: 'Google no entregó el código de autorización.' });

  const admin = getSupabaseAdmin();
  if (!admin) return back({ error: 'Supabase admin no configurado.' });
  const current = await readYoutubeConnection(admin);
  if (!current.available) return back({ error: 'No se pudo leer la configuración privada (migración 0013).' });

  try {
    const tokens = await exchangeCode(code, creds);
    const channel = await readOwnChannel(tokens.accessToken);
    const now = new Date().toISOString();
    const saved = await writeYoutubeConnection(admin, {
      channelId: channel.id,
      channelTitle: channel.title,
      refreshToken: tokens.refreshToken,
      scopes: tokens.scopes,
      connectedAt: now,
      connectedBy: who,
    });
    if (!saved.ok) return back({ error: `No se pudo guardar la conexión: ${saved.error}` });
    await logAdminEvent(admin, {
      actor: who,
      action: 'conectar_youtube',
      target: 'youtube_connection',
      before: current.connection ? { canal: current.connection.channelTitle } : null,
      after: { canal: channel.title, permisos: tokens.scopes },
    });
    return back({ ok: '1' });
  } catch (err) {
    return back({ error: youtubeErrorMessage(err) });
  }
}
