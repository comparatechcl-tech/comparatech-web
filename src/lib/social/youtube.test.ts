import { describe, expect, it } from 'vitest';
import {
  TITLE_MAX,
  YOUTUBE_SCOPES,
  YoutubeApiError,
  authUrl,
  callbackUrl,
  exchangeCode,
  makeState,
  redactTokens,
  shortMetadata,
  uploadShort,
  verifyState,
  youtubeCredentials,
  youtubeErrorMessage,
  type YoutubeConnection,
} from '@/lib/social/youtube';

/**
 * La conexión con YouTube (lib/social/youtube), con Google de mentira. Lo que
 * importa: el estado firmado no se puede falsificar ni reusar tarde, la
 * subida manda el archivo a la dirección que entrega Google con el token en
 * la cabecera, y ningún token queda en los mensajes.
 */

const creds = { clientId: 'id-123.apps.googleusercontent.com', clientSecret: 'secreto-de-prueba' };
const conn: YoutubeConnection = {
  channelId: 'UC1',
  channelTitle: 'ComparaTech',
  refreshToken: '1//refresh-' + 'r'.repeat(40),
  scopes: [...YOUTUBE_SCOPES],
  connectedAt: '2026-11-30T15:00:00.000Z',
  connectedBy: 'dueño',
};
const SITE = 'https://www.comparatech.cl';

describe('credenciales y direcciones', () => {
  it('pide las dos variables', () => {
    expect(youtubeCredentials({ YOUTUBE_CLIENT_ID: ' a ', YOUTUBE_CLIENT_SECRET: 'b' })).toEqual({ clientId: 'a', clientSecret: 'b' });
    expect(youtubeCredentials({ YOUTUBE_CLIENT_ID: 'a' })).toBeNull();
  });

  it('la vuelta es siempre la misma ruta del sitio, sin barra doble', () => {
    expect(callbackUrl('https://www.comparatech.cl/')).toBe('https://www.comparatech.cl/api/social/youtube/callback');
  });

  it('manda a Google pidiendo el permiso permanente y los dos alcances', () => {
    const url = new URL(authUrl(creds, 'estado', SITE));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('prompt')).toBe('consent');
    expect(url.searchParams.get('redirect_uri')).toBe(callbackUrl(SITE));
    expect(url.searchParams.get('scope')?.split(' ')).toEqual([...YOUTUBE_SCOPES]);
    expect(url.searchParams.get('state')).toBe('estado');
  });
});

describe('estado firmado', () => {
  const at = new Date('2026-11-30T15:00:00Z');

  it('vuelve con quién conectó, y solo con la misma clave', () => {
    const state = makeState('dueño', creds, at);
    expect(verifyState(state, creds, new Date(at.getTime() + 60_000))).toBe('dueño');
    expect(verifyState(state, { ...creds, clientSecret: 'otra' }, at)).toBeNull();
    expect(verifyState(state.slice(0, -2) + 'xx', creds, at)).toBeNull();
    expect(verifyState('', creds, at)).toBeNull();
    expect(verifyState('sin-punto', creds, at)).toBeNull();
  });

  it('vence a los 15 minutos', () => {
    const state = makeState('dueño', creds, at);
    expect(verifyState(state, creds, new Date(at.getTime() + 14 * 60_000))).toBe('dueño');
    expect(verifyState(state, creds, new Date(at.getTime() + 16 * 60_000))).toBeNull();
  });
});

describe('textos del Short', () => {
  it('recorta al largo de YouTube y saca < y >', () => {
    const meta = shortMetadata({ title: 'x'.repeat(150) + '<b>', description: '  Hola <script>  ' });
    expect(meta.title).toHaveLength(TITLE_MAX);
    expect(meta.title).not.toContain('<');
    expect(meta.description).toBe('Hola script');
    expect(shortMetadata({ title: '', description: '' }).title).toBe('ComparaTech');
  });
});

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function google(opts: { refreshStatus?: number; openStatus?: number; putStatus?: number } = {}) {
  const calls: Call[] = [];
  const fetchImpl = async (input: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url: input, method: init?.method ?? 'GET', headers, body: init?.body });
    const json = (b: unknown, status = 200, extra: Record<string, string> = {}) =>
      new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json', ...extra } });
    if (input === 'https://oauth2.googleapis.com/token') {
      const params = new URLSearchParams(String(init?.body));
      if (params.get('grant_type') === 'refresh_token') {
        return opts.refreshStatus
          ? json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, opts.refreshStatus)
          : json({ access_token: 'ya29.acceso-' + 'a'.repeat(40), expires_in: 3599 });
      }
      return json({ access_token: 'ya29.acceso-' + 'a'.repeat(40), refresh_token: '1//nuevo-' + 'n'.repeat(40), scope: YOUTUBE_SCOPES.join(' ') });
    }
    if (input.startsWith('https://x.supabase.co/')) return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    if (input.startsWith('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable')) {
      return opts.openStatus
        ? json({ error: { message: 'The user has exceeded the number of videos they may upload.', errors: [{ reason: 'uploadLimitExceeded' }] } }, opts.openStatus)
        : json({}, 200, { location: 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc' });
    }
    if (input === 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc') {
      return opts.putStatus ? json({ error: { message: 'falló' } }, opts.putStatus) : json({ id: 'vid123' });
    }
    if (input.startsWith('https://www.googleapis.com/youtube/v3/channels')) return json({ items: [{ id: 'UC1', snippet: { title: 'ComparaTech' } }] });
    return json({ error: { message: `inesperado ${input}` } }, 400);
  };
  return { fetchImpl, calls };
}

describe('exchangeCode', () => {
  it('cambia el código con la misma dirección de vuelta y devuelve el refresh token', async () => {
    const g = google();
    const tokens = await exchangeCode('codigo', creds, { siteUrl: SITE, fetchImpl: g.fetchImpl });
    expect(tokens.refreshToken.startsWith('1//nuevo-')).toBe(true);
    expect(tokens.scopes).toEqual([...YOUTUBE_SCOPES]);
    const params = new URLSearchParams(String(g.calls[0].body));
    expect(params.get('redirect_uri')).toBe(callbackUrl(SITE));
    expect(params.get('grant_type')).toBe('authorization_code');
    expect(params.get('client_secret')).toBe(creds.clientSecret);
  });

  it('sin refresh token explica cómo arreglarlo', async () => {
    const fetchImpl = async () => new Response(JSON.stringify({ access_token: 'ya29.x' }), { status: 200 });
    await expect(exchangeCode('c', creds, { siteUrl: SITE, fetchImpl })).rejects.toThrow(/myaccount.google.com\/permissions/);
  });
});

describe('uploadShort', () => {
  it('pide un token nuevo, abre la subida y manda el archivo a la dirección que dio Google', async () => {
    const g = google();
    const video = { videoUrl: 'https://x.supabase.co/storage/v1/object/public/reels/2026-11-30/a.mp4', title: 'Nintendo Switch 2', description: 'Precio de hoy' };
    const result = await uploadShort(conn, creds, video, { fetchImpl: g.fetchImpl });
    expect(result).toEqual({ videoId: 'vid123', url: 'https://www.youtube.com/shorts/vid123' });

    const urls = g.calls.map((c) => c.url);
    expect(urls[0]).toBe('https://oauth2.googleapis.com/token');
    expect(urls[1]).toBe(video.videoUrl);
    expect(urls[2]).toBe('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status');
    expect(urls[3]).toBe('https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc');

    // El archivo no lleva token; Google sí, en la cabecera; la metadata va pública y no para niños.
    expect(g.calls[1].headers.authorization).toBeUndefined();
    expect(g.calls[2].headers.authorization).toMatch(/^Bearer ya29\./);
    expect(g.calls[3].headers.authorization).toMatch(/^Bearer ya29\./);
    expect(g.calls[3].method).toBe('PUT');
    expect(g.calls[3].headers['content-length']).toBe('4');
    const metadata = JSON.parse(String(g.calls[2].body)) as { snippet: { title: string }; status: { privacyStatus: string; selfDeclaredMadeForKids: boolean } };
    expect(metadata.snippet.title).toBe('Nintendo Switch 2');
    expect(metadata.status).toEqual({ privacyStatus: 'public', selfDeclaredMadeForKids: false });
  });

  it('si Google ya no acepta el refresh token, lo dice en simple y no sube nada', async () => {
    const g = google({ refreshStatus: 400 });
    await expect(uploadShort(conn, creds, { videoUrl: 'https://x.supabase.co/a.mp4', title: 't', description: 'd' }, { fetchImpl: g.fetchImpl })).rejects.toThrow(
      YoutubeApiError
    );
    expect(g.calls).toHaveLength(1);
  });

  it('la cuota agotada se explica como algo que vuelve mañana', async () => {
    const g = google({ openStatus: 403 });
    let caught: unknown;
    try {
      await uploadShort(conn, creds, { videoUrl: 'https://x.supabase.co/a.mp4', title: 't', description: 'd' }, { fetchImpl: g.fetchImpl });
    } catch (err) {
      caught = err;
    }
    expect(youtubeErrorMessage(caught)).toMatch(/cuota diaria/);
    expect(youtubeErrorMessage(new YoutubeApiError('x', 401, null))).toMatch(/Vuelve a conectar/);
  });
});

describe('redactTokens', () => {
  it('tapa los tokens de Google en cualquier texto', () => {
    expect(redactTokens('token ya29.' + 'a'.repeat(30) + ' y 1//' + 'b'.repeat(30))).toBe('token ya29.… y 1//…');
  });
});
