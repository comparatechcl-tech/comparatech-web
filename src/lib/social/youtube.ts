import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SITE_URL } from '@/lib/site';
import { isMissingSchemaError } from '@/lib/supabase/errors';

/**
 * Conexión con YouTube (YouTube Data API v3) para subir solo, como Short, el
 * mismo reel que sale a Instagram y Facebook.
 *
 * Cómo se conecta (una sola vez, desde /admin/configuracion/youtube):
 * 1. El dueño crea en Google Cloud un proyecto con la "YouTube Data API v3",
 *    una pantalla de consentimiento publicada (en "producción": en "prueba"
 *    Google corta la conexión a los 7 días) y un cliente OAuth de tipo
 *    aplicación web con la URI de vuelta de este sitio (callbackUrl). El ID
 *    y el secreto del cliente van en Railway (YOUTUBE_CLIENT_ID y
 *    YOUTUBE_CLIENT_SECRET).
 * 2. El botón "Conectar" lo manda a Google; Google vuelve a
 *    /api/social/youtube/callback con un código, el servidor lo cambia por un
 *    refresh token y lo guarda en admin_private_settings (tabla sin
 *    policies: solo la lee el servidor; el respaldo diario no la copia).
 * 3. Cada subida pide con el refresh token un token de acceso de 1 hora.
 *
 * Desde el 2-11-2026 Google ya no deja en privado los videos subidos por API
 * desde proyectos sin verificar (historial de cambios de la YouTube Data
 * API): no hace falta auditoría para subir públicos dentro de la cuota (100
 * subidas al día). Un Short es un video vertical de hasta 3 minutos: los
 * reels ya lo son.
 *
 * El token nunca sale del servidor: lo que ve el admin es YoutubeStatus. Los
 * mensajes de error se limpian por si traen uno.
 */

export const YOUTUBE_CONNECTION_KEY = 'youtube_connection';

/** Subir videos y leer el nombre del canal. Los dos son "sensibles" para Google, pero bastan. */
export const YOUTUBE_SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'] as const;

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/youtube/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/youtube/v3/videos';
const TIMEOUT_MS = 20_000;
/** Subir el archivo puede tardar: los reels pesan entre 3 y 15 MB. */
const UPLOAD_TIMEOUT_MS = 120_000;
/** Cuánto vale el estado firmado que viaja a Google y vuelve (contra CSRF). */
const STATE_TTL_MS = 15 * 60_000;
/** Ciencia y tecnología, la categoría de YouTube que más se acerca. */
const CATEGORY_ID = '28';
export const TITLE_MAX = 100;
export const DESCRIPTION_MAX = 5000;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface YoutubeCredentials {
  clientId: string;
  clientSecret: string;
}

/** YOUTUBE_CLIENT_ID y YOUTUBE_CLIENT_SECRET de Railway; null si falta alguno. */
export function youtubeCredentials(env: Record<string, string | undefined> = process.env): YoutubeCredentials | null {
  const clientId = env.YOUTUBE_CLIENT_ID?.trim();
  const clientSecret = env.YOUTUBE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

/** A dónde vuelve Google después de autorizar. Tiene que estar igual en el cliente OAuth. */
export function callbackUrl(siteUrl: string = SITE_URL): string {
  return `${siteUrl.replace(/\/+$/, '')}/api/social/youtube/callback`;
}

/** Lo que se guarda. Lleva el refresh token: nunca se manda al navegador. */
export interface YoutubeConnection {
  channelId: string;
  channelTitle: string;
  refreshToken: string;
  scopes: string[];
  connectedAt: string;
  connectedBy: string;
}

/** Lo que ve el admin: sin token. */
export interface YoutubeStatus {
  channelId: string;
  channelTitle: string;
  scopes: string[];
  connectedAt: string;
  connectedBy: string;
}

export function toStatus(conn: YoutubeConnection): YoutubeStatus {
  return {
    channelId: conn.channelId,
    channelTitle: conn.channelTitle,
    scopes: conn.scopes,
    connectedAt: conn.connectedAt,
    connectedBy: conn.connectedBy,
  };
}

/** Por si un mensaje de Google trae un token (empiezan con ya29. o 1//). */
export function redactTokens(text: string): string {
  return text.replace(/ya29\.[A-Za-z0-9_-]{10,}/g, 'ya29.…').replace(/1\/\/[A-Za-z0-9_-]{10,}/g, '1//…');
}

export class YoutubeApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reason: string | null
  ) {
    super(redactTokens(message));
    this.name = 'YoutubeApiError';
  }
}

/** Un mensaje para el dueño, sin jerga, según lo que respondió Google. */
export function youtubeErrorMessage(err: unknown): string {
  if (err instanceof YoutubeApiError) {
    if (err.reason === 'invalid_grant' || err.status === 401) {
      return 'YouTube ya no acepta la conexión guardada (se quitó el permiso o la pantalla de consentimiento quedó en "prueba"). Vuelve a conectar en Configuración → YouTube.';
    }
    if (err.reason === 'quotaExceeded' || err.reason === 'uploadLimitExceeded') {
      return 'YouTube no dejó subir más videos hoy (cuota diaria). Mañana vuelve a funcionar solo.';
    }
    if (err.reason === 'youtubeSignupRequired') {
      return 'La cuenta de Google conectada no tiene canal de YouTube. Conecta con la cuenta del canal de ComparaTech.';
    }
    return `YouTube respondió ${err.status}: ${err.message}`;
  }
  if (err instanceof Error) return redactTokens(err.message);
  return 'Error desconocido con YouTube';
}

// ---------------------------------------------------------------------------
// Estado firmado (contra CSRF en la vuelta de Google)
// ---------------------------------------------------------------------------

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

/** Un estado que solo este servidor puede haber armado: quién conecta y cuándo. */
export function makeState(actor: string, creds: YoutubeCredentials, now: Date = new Date()): string {
  const payload = Buffer.from(JSON.stringify({ actor, at: now.getTime() })).toString('base64url');
  return `${payload}.${sign(payload, creds.clientSecret)}`;
}

/** Quién pidió conectar, o null si el estado no es nuestro o ya venció. */
export function verifyState(state: string | null | undefined, creds: YoutubeCredentials, now: Date = new Date()): string | null {
  if (!state) return null;
  const dot = state.lastIndexOf('.');
  if (dot <= 0) return null;
  const payload = state.slice(0, dot);
  const given = Buffer.from(state.slice(dot + 1));
  const expected = Buffer.from(sign(payload, creds.clientSecret));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { actor?: unknown; at?: unknown };
    if (typeof parsed.actor !== 'string' || typeof parsed.at !== 'number') return null;
    if (now.getTime() - parsed.at > STATE_TTL_MS || parsed.at > now.getTime() + 60_000) return null;
    return parsed.actor;
  } catch {
    return null;
  }
}

/** A dónde mandar al dueño para que autorice. `prompt=consent` fuerza que Google entregue el refresh token. */
export function authUrl(creds: YoutubeCredentials, state: string, siteUrl: string = SITE_URL): string {
  const params = new URLSearchParams({
    client_id: creds.clientId,
    redirect_uri: callbackUrl(siteUrl),
    response_type: 'code',
    scope: YOUTUBE_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `${AUTH_URL}?${params.toString()}`;
}

// ---------------------------------------------------------------------------
// Google
// ---------------------------------------------------------------------------

async function withTimeout(fetchImpl: FetchLike, input: string, init: RequestInit, ms: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetchImpl(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function readError(res: Response): Promise<{ message: string; reason: string | null }> {
  const text = await res.text().catch(() => '');
  try {
    const body = JSON.parse(text) as {
      error?: string | { message?: string; errors?: Array<{ reason?: string }> };
      error_description?: string;
    };
    if (typeof body.error === 'string') return { message: body.error_description ?? body.error, reason: body.error };
    if (body.error && typeof body.error === 'object') {
      return { message: body.error.message ?? text.slice(0, 200), reason: body.error.errors?.[0]?.reason ?? null };
    }
  } catch {
    // No era JSON.
  }
  return { message: text.slice(0, 200) || `HTTP ${res.status}`, reason: null };
}

async function tokenRequest(params: Record<string, string>, fetchImpl: FetchLike): Promise<Record<string, unknown>> {
  const res = await withTimeout(
    fetchImpl,
    TOKEN_URL,
    { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString() },
    TIMEOUT_MS
  );
  if (!res.ok) {
    const e = await readError(res);
    throw new YoutubeApiError(e.message, res.status, e.reason);
  }
  return (await res.json()) as Record<string, unknown>;
}

/** Cambia el código que trae Google por los tokens. El refresh token solo llega con prompt=consent. */
export async function exchangeCode(
  code: string,
  creds: YoutubeCredentials,
  opts: { siteUrl?: string; fetchImpl?: FetchLike } = {}
): Promise<{ accessToken: string; refreshToken: string; scopes: string[] }> {
  const body = await tokenRequest(
    {
      code,
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      redirect_uri: callbackUrl(opts.siteUrl),
      grant_type: 'authorization_code',
    },
    opts.fetchImpl ?? fetch
  );
  const accessToken = typeof body.access_token === 'string' ? body.access_token : '';
  const refreshToken = typeof body.refresh_token === 'string' ? body.refresh_token : '';
  if (!accessToken) throw new YoutubeApiError('Google no entregó un token de acceso', 502, null);
  if (!refreshToken) {
    throw new YoutubeApiError(
      'Google no entregó el permiso permanente (refresh token). Suele pasar si la app ya estaba autorizada: en https://myaccount.google.com/permissions quita el acceso de ComparaTech y vuelve a conectar.',
      502,
      null
    );
  }
  const scopes = typeof body.scope === 'string' ? body.scope.split(' ').filter(Boolean) : [];
  return { accessToken, refreshToken, scopes };
}

/** Un token de acceso nuevo (dura 1 hora) a partir del refresh token guardado. */
export async function accessTokenFor(conn: YoutubeConnection, creds: YoutubeCredentials, fetchImpl: FetchLike = fetch): Promise<string> {
  const body = await tokenRequest(
    { refresh_token: conn.refreshToken, client_id: creds.clientId, client_secret: creds.clientSecret, grant_type: 'refresh_token' },
    fetchImpl
  );
  const token = typeof body.access_token === 'string' ? body.access_token : '';
  if (!token) throw new YoutubeApiError('Google no entregó un token de acceso', 502, null);
  return token;
}

/** El canal de la cuenta autorizada. */
export async function readOwnChannel(accessToken: string, fetchImpl: FetchLike = fetch): Promise<{ id: string; title: string }> {
  const res = await withTimeout(
    fetchImpl,
    `${API}/channels?part=snippet&mine=true`,
    { headers: { authorization: `Bearer ${accessToken}` } },
    TIMEOUT_MS
  );
  if (!res.ok) {
    const e = await readError(res);
    throw new YoutubeApiError(e.message, res.status, e.reason);
  }
  const body = (await res.json()) as { items?: Array<{ id?: string; snippet?: { title?: string } }> };
  const first = body.items?.[0];
  if (!first?.id) throw new YoutubeApiError('La cuenta no tiene canal de YouTube', 404, 'youtubeSignupRequired');
  return { id: first.id, title: first.snippet?.title ?? first.id };
}

export interface ShortUpload {
  /** Dirección pública del mp4 (el almacén de reels). */
  videoUrl: string;
  title: string;
  description: string;
}

/** Los textos como los acepta YouTube: sin pasarse del largo y sin los caracteres que rechaza (< y >). */
export function shortMetadata(input: Pick<ShortUpload, 'title' | 'description'>): { title: string; description: string } {
  const clean = (s: string) => s.replace(/[<>]/g, '').trim();
  return { title: clean(input.title).slice(0, TITLE_MAX) || 'ComparaTech', description: clean(input.description).slice(0, DESCRIPTION_MAX) };
}

/**
 * Sube el reel como video público (subida reanudable en un solo envío) y
 * devuelve el id del video. Lanza YoutubeApiError si Google dice que no.
 */
export async function uploadShort(
  conn: YoutubeConnection,
  creds: YoutubeCredentials,
  input: ShortUpload,
  opts: { fetchImpl?: FetchLike } = {}
): Promise<{ videoId: string; url: string }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const accessToken = await accessTokenFor(conn, creds, fetchImpl);

  // El archivo, desde el almacén público de reels.
  const file = await withTimeout(fetchImpl, input.videoUrl, {}, UPLOAD_TIMEOUT_MS);
  if (!file.ok) throw new YoutubeApiError(`No se pudo leer el video del almacén (HTTP ${file.status})`, 502, null);
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length === 0) throw new YoutubeApiError('El archivo del video está vacío', 502, null);

  const meta = shortMetadata(input);
  const metadata = {
    snippet: { title: meta.title, description: meta.description, categoryId: CATEGORY_ID, defaultLanguage: 'es', defaultAudioLanguage: 'es' },
    status: { privacyStatus: 'public', selfDeclaredMadeForKids: false },
  };

  // Paso 1: abrir la subida reanudable.
  const open = await withTimeout(
    fetchImpl,
    `${UPLOAD_API}?uploadType=resumable&part=snippet,status`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json; charset=UTF-8',
        'x-upload-content-type': 'video/mp4',
        'x-upload-content-length': String(bytes.length),
      },
      body: JSON.stringify(metadata),
    },
    TIMEOUT_MS
  );
  if (!open.ok) {
    const e = await readError(open);
    throw new YoutubeApiError(e.message, open.status, e.reason);
  }
  const location = open.headers.get('location');
  if (!location) throw new YoutubeApiError('Google no entregó la dirección de subida', 502, null);

  // Paso 2: mandar el archivo entero.
  const put = await withTimeout(
    fetchImpl,
    location,
    { method: 'PUT', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'video/mp4', 'content-length': String(bytes.length) }, body: bytes },
    UPLOAD_TIMEOUT_MS
  );
  if (!put.ok) {
    const e = await readError(put);
    throw new YoutubeApiError(e.message, put.status, e.reason);
  }
  const body = (await put.json().catch(() => ({}))) as { id?: string };
  if (!body.id) throw new YoutubeApiError('Google no devolvió el id del video subido', 502, null);
  return { videoId: body.id, url: `https://www.youtube.com/shorts/${body.id}` };
}

// ---------------------------------------------------------------------------
// Guardar y leer la conexión
// ---------------------------------------------------------------------------

function parseConnection(value: unknown): YoutubeConnection | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === 'string' ? x : null);
  const channelId = str(v.channelId);
  const refreshToken = str(v.refreshToken);
  if (!channelId || !refreshToken) return null;
  return {
    channelId,
    channelTitle: str(v.channelTitle) ?? channelId,
    refreshToken,
    scopes: Array.isArray(v.scopes) ? v.scopes.filter((s): s is string => typeof s === 'string') : [],
    connectedAt: str(v.connectedAt) ?? '',
    connectedBy: str(v.connectedBy) ?? '',
  };
}

/** La conexión guardada (con token: solo para el servidor). available=false si falta la tabla (migración 0013). */
export async function readYoutubeConnection(
  admin: SupabaseClient | null
): Promise<{ available: boolean; connection: YoutubeConnection | null }> {
  if (!admin) return { available: false, connection: null };
  try {
    const { data, error } = await admin.from('admin_private_settings').select('value').eq('key', YOUTUBE_CONNECTION_KEY).maybeSingle();
    if (error) {
      if (!isMissingSchemaError(error)) console.error(`[youtube] ${error.message}`);
      return { available: false, connection: null };
    }
    return { available: true, connection: data ? parseConnection(data.value) : null };
  } catch (err) {
    console.error('[youtube] no se pudo leer la conexión:', err instanceof Error ? redactTokens(err.message) : err);
    return { available: false, connection: null };
  }
}

export async function writeYoutubeConnection(admin: SupabaseClient, conn: YoutubeConnection): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await admin
    .from('admin_private_settings')
    .upsert({ key: YOUTUBE_CONNECTION_KEY, value: conn, updated_at: new Date().toISOString() });
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function deleteYoutubeConnection(admin: SupabaseClient): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await admin.from('admin_private_settings').delete().eq('key', YOUTUBE_CONNECTION_KEY);
  return error ? { ok: false, error: error.message } : { ok: true };
}
