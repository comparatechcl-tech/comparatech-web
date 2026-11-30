'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { requireAdmin } from '@/lib/admin-auth';
import { logAdminEvent } from '@/lib/admin-audit';
import {
  accessTokenFor,
  authUrl,
  deleteYoutubeConnection,
  makeState,
  readOwnChannel,
  readYoutubeConnection,
  youtubeCredentials,
  youtubeErrorMessage,
} from '@/lib/social/youtube';

/**
 * Conectar YouTube (ver lib/social/youtube). "Conectar" manda al dueño a
 * Google; la vuelta la atiende /api/social/youtube/callback. Nada de esto
 * publica: conecta, prueba la conexión leyendo el canal, o la borra.
 */

export async function startYoutubeConnect(): Promise<void> {
  const actor = await requireAdmin();
  const creds = youtubeCredentials();
  if (!creds) redirect('/admin/configuracion/youtube?error=' + encodeURIComponent('Faltan YOUTUBE_CLIENT_ID y YOUTUBE_CLIENT_SECRET en Railway.'));
  redirect(authUrl(creds, makeState(actor, creds)));
}

export type TestResult = { ok: true; channelTitle: string } | { ok: false; error: string };

/** Solo lectura: pide un token nuevo y lee el canal, para saber si la conexión sigue viva. */
export async function testYoutube(): Promise<TestResult> {
  await requireAdmin();
  const creds = youtubeCredentials();
  if (!creds) return { ok: false, error: 'Faltan YOUTUBE_CLIENT_ID y YOUTUBE_CLIENT_SECRET en Railway.' };
  const { connection } = await readYoutubeConnection(getSupabaseAdmin());
  if (!connection) return { ok: false, error: 'No hay una conexión guardada.' };
  try {
    const token = await accessTokenFor(connection, creds);
    const channel = await readOwnChannel(token);
    return { ok: true, channelTitle: channel.title };
  } catch (err) {
    return { ok: false, error: youtubeErrorMessage(err) };
  }
}

export async function disconnectYoutube(): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await requireAdmin();
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: 'Supabase admin no configurado' };
  const current = await readYoutubeConnection(admin);
  const deleted = await deleteYoutubeConnection(admin);
  if (!deleted.ok) return { ok: false, error: deleted.error };
  await logAdminEvent(admin, {
    actor,
    action: 'desconectar_youtube',
    target: 'youtube_connection',
    before: current.connection ? { canal: current.connection.channelTitle } : null,
    after: null,
  });
  revalidatePath('/admin/configuracion/youtube');
  return { ok: true };
}
