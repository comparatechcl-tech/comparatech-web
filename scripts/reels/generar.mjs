#!/usr/bin/env node
/**
 * Arma los videos del día (los reels de oferta) y los deja en el almacén del sitio, listos para subirlos a
 * las redes desde el admin.
 *
 *   node scripts/reels/generar.mjs          → los sugeridos de ahora (4)
 *   node scripts/reels/generar.mjs --n 2    → otra cantidad (1 a 6)
 *   node scripts/reels/generar.mjs --seco   → pide el plan y dice qué haría, sin armar ni subir
 *   node scripts/reels/generar.mjs --tiendas → los de productos de Samsung y Xiaomi (/admin/videos/tiendas)
 *
 * El sitio decide qué productos van (GET /api/social/videos/plan) y entrega, por cada uno, sus datos, la
 * foto y las direcciones firmadas para subir el video, su portada y su copia sin música. Este proceso baja la
 * foto, arma el video con la plantilla pedida y sube los archivos. Lo que ya existe no se rehace. Si un
 * producto falla, sigue con los demás y termina con código 1.
 *
 * El video lleva música: es el que publican solas las publicaciones automáticas (Instagram y Facebook,
 * TikTok y YouTube por Metricool). La copia sin música es para /admin/videos, donde el dueño baja el video
 * para subirlo a mano y le pone su propia canción en la app (lo pidió el 07-11-2026). Si la copia no se puede
 * hacer o subir, el video sale igual y queda un aviso: el admin ofrece entonces el video con música.
 *
 * El nombre de cada archivo también lo decide el sitio ("AAAA-MM-DD/<id>-<precio>-<plantilla>-<huella>") y
 * aquí se usa tal como llega: la huella resume lo que el video dice además del precio, y solo el sitio la
 * calcula. Si el sitio manda el nombre sin huella es que no es de la misma versión que este proceso, y no se
 * arma nada con ese nombre.
 *
 * Corre tres veces al día en GitHub Actions (.github/workflows/reels.yml) y también a mano en el PC.
 * Lee CRON_SECRET de las variables de entorno (así llega en GitHub Actions) y, si no está, de .env.local
 * (así corre en el PC). Nunca lo imprime, y solo lo manda al sitio en producción o a un servidor local
 * (--sitio http://localhost:3000). La dirección de producción está escrita acá y no se toma de una variable
 * a propósito, igual que en scripts/redes.mjs: una variable puede apuntar a un dominio que todavía no es
 * nuestro, y el secreto terminaría en manos de otro.
 *
 * Todo lo que imprime queda en un registro PÚBLICO (el repositorio lo es, y sus registros de Actions
 * también): por cada video, el nombre, el precio, la plantilla, cuánto demoró y cuánto pesa. Jamás una
 * dirección firmada, el secreto ni la respuesta del plan.
 */

import { readFileSync, realpathSync, rmSync, writeSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { precio as formatPrice, resolverProducto } from './datos.mjs';
import { existePlantilla } from './plantillas/index.mjs';
import {
  SILENT_SUFFIX,
  isLocalHost,
  noCommands,
  oneLine,
  photoUrlProblem,
  planItemProblem,
  readPlan,
  reelInput,
  uploadUrlProblem,
  musicUrlProblem,
} from './plan.mjs';

/**
 * El sitio publicado, en el dominio propio: sirve igual desde Vercel o desde Railway (mudanza de noviembre
 * de 2026). Con www: comparatech.cl sin www redirige, y el secreto no sigue redirecciones. Si cambia, cambia
 * también en scripts/redes.mjs (un test los compara).
 */
export const PRODUCTION = 'https://www.comparatech.cl';
const PLAN_PATH = '/api/social/videos/plan';
/** Los videos de tiendas: mismo formato de plan, con productos del catálogo de cada tienda. */
const STORES_PLAN_PATH = '/api/social/videos/tiendas';
/** Volumen de la canción de fondo (0 a 1): el video no tiene voz, pero tampoco tiene que reventar los oídos. */
const MUSIC_VOLUME = 0.9;
/** Una canción de más de esto no es una pista de fondo de 10 segundos. */
const MUSIC_MAX_BYTES = 15 * 1024 * 1024;
const ENV_FILE = fileURLToPath(new URL('../../.env.local', import.meta.url));
const DEFAULT_COUNT = 4;
const MAX_COUNT = 6;
const PHOTO_MAX_BYTES = 8 * 1024 * 1024;
const PLAN_ATTEMPTS = 3;
/** Las respuestas con que un servidor manda a otra dirección. */
const REDIRECTS = [301, 302, 303, 307, 308];
const HIDDEN = '[oculto]';
const USAGE = 'Uso: node scripts/reels/generar.mjs [--n 4] [--seco] [--tiendas] [--sitio http://localhost:3000]';

const comma = (n, digits = 1) => n.toFixed(digits).replace('.', ',');
const megabytes = (bytes) => `${comma(bytes / 1048576)} MB`;
const reason = (err) => (err instanceof Error ? err.message : String(err));
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Lee la línea de comando. Una opción que no se conoce es un error: mejor avisar que ignorarla. */
export function parseArgs(argv) {
  const options = { count: DEFAULT_COUNT, dry: false, site: null, stores: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.indexOf('=');
    const key = eq > 0 ? arg.slice(0, eq) : arg;
    const value = () => {
      const given = eq > 0 ? arg.slice(eq + 1) : argv[++i];
      // Un valor vacío también es un valor que falta: pasa con --sitio "$VARIABLE" cuando la variable no
      // existe, y sin este aviso la corrida se iría callada al sitio publicado.
      if (given === undefined || given.trim() === '' || (eq < 0 && given.startsWith('--'))) {
        throw new Error(`Falta el valor de ${key}.\n${USAGE}`);
      }
      return given;
    };
    if (key === '--seco' && eq < 0) {
      options.dry = true;
    } else if (key === '--tiendas' && eq < 0) {
      options.stores = true;
    } else if (key === '--n') {
      const raw = value();
      const count = Number(raw);
      if (!Number.isInteger(count) || count < 1 || count > MAX_COUNT) {
        throw new Error(`--n va de 1 a ${MAX_COUNT} (llegó "${oneLine(raw, 20)}").`);
      }
      options.count = count;
    } else if (key === '--sitio') {
      options.site = value();
    } else {
      throw new Error(`No conozco la opción ${oneLine(arg, 40)}.\n${USAGE}`);
    }
  }
  return options;
}

/**
 * El secreto de los crons: primero el de las variables de entorno y, si no está, el de .env.local (mismo
 * formato que lee scripts/redes.mjs). Nunca se imprime.
 *
 * @param {{ env?: Record<string, string | undefined>, envFile?: string }} [options]
 */
export function readSecret({ env = process.env, envFile = ENV_FILE } = {}) {
  const fromEnv = String(env.CRON_SECRET ?? '').trim();
  if (fromEnv) return fromEnv;
  let text;
  try {
    text = readFileSync(envFile, 'utf8');
  } catch {
    throw new Error('Falta CRON_SECRET: no está en las variables de entorno y no encuentro .env.local en la raíz del proyecto.');
  }
  let secret = '';
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (match && match[1] === 'CRON_SECRET') secret = match[2].replace(/^(['"])(.*)\1$/, '$2').trim();
  }
  if (!secret) throw new Error('Falta CRON_SECRET en .env.local.');
  return secret;
}

/**
 * A qué sitio se le habla (y se le manda el secreto): producción, o un servidor local si se pide con --sitio.
 * Producción es solo cuando no se pidió ninguno; un --sitio vacío es un error y no un "entonces producción".
 */
export function resolveSite(override) {
  if (override === null || override === undefined) return PRODUCTION;
  if (typeof override !== 'string' || override.trim() === '') throw new Error('--sitio llegó vacío: falta la dirección del servidor local.');
  let url;
  try {
    url = new URL(override);
  } catch {
    throw new Error('--sitio no es una dirección válida.');
  }
  const local = isLocalHost(url.hostname) && (url.protocol === 'http:' || url.protocol === 'https:');
  if (!local && url.origin !== PRODUCTION) {
    throw new Error(`--sitio solo acepta un servidor local o ${PRODUCTION}.`);
  }
  return url.origin;
}

/**
 * Deja un texto apto para el registro público: tapa los secretos conocidos (el de los crons, las direcciones
 * firmadas y sus tokens), lo que venga después del "?" en cualquier dirección y cualquier cosa con forma de
 * token. Todo lo que se imprime pasa por aquí, también los mensajes de error que vienen de otra parte.
 */
function publicText(secrets) {
  return (value) => {
    let text = String(value);
    // Los más largos primero: una dirección firmada contiene a su propio token.
    for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
      if (secret) text = text.split(secret).join(HIDDEN);
    }
    return text
      .replace(/(https?:\/\/[^\s"'<>?#]+)[?#][^\s"'<>]*/g, `$1?${HIDDEN}`)
      .replace(/eyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]{6,}/g, HIDDEN);
  };
}

/**
 * Qué decir cuando el sitio responde al pedido del plan con una redirección. Pasa el día en que el dominio
 * propio queda de principal y el anterior manda para allá: desde ahí todas las corridas fallan hasta que se
 * cambie la dirección escrita acá, así que el mensaje dice eso mismo. Del destino se muestra solo el dominio.
 */
function redirectProblem(origin, res) {
  let target = null;
  try {
    const location = res.headers.get('location');
    if (location) target = new URL(location, `${origin}${PLAN_PATH}`).origin;
  } catch {
    // un destino que no se puede leer se trata como que no vino
  }
  const fix =
    origin === PRODUCTION
      ? 'hay que actualizar la dirección de producción (PRODUCTION) en scripts/reels/generar.mjs'
      : 'hay que revisar la dirección que se pasó en --sitio';
  const notFollowed = 'No se siguió la redirección: el secreto solo se manda a la dirección pedida';
  if (target && target !== 'null' && target !== origin) {
    return `el sitio redirige a otro dominio (${oneLine(target, 120)}): ${fix}. ${notFollowed}`;
  }
  return `el sitio respondió con una redirección (${res.status}) en vez del plan: si cambió de dominio, ${fix}. ${notFollowed}`;
}

/**
 * Pide el plan al sitio. Reintenta solo ante caídas de red o de pasarela; un 500 es el sitio diciendo que algo
 * salió mal, y una redirección no se arregla insistiendo.
 */
async function requestPlan({ origin, secret, count, stores, fetchFn, retryDelayMs }) {
  for (let attempt = 1; ; attempt++) {
    const last = attempt >= PLAN_ATTEMPTS;
    let res;
    try {
      res = await fetchFn(`${origin}${stores ? STORES_PLAN_PATH : PLAN_PATH}?n=${count}`, {
        headers: { Authorization: `Bearer ${secret}` },
        // Las redirecciones no se siguen (el secreto va solo a la dirección pedida), pero tampoco se tratan
        // como una caída: con 'manual' llega la respuesta y se puede decir a dónde manda el sitio.
        redirect: 'manual',
        signal: AbortSignal.timeout(70_000),
      });
    } catch (err) {
      if (last) throw new Error(`no se pudo hablar con el sitio (${reason(err)})`);
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      continue;
    }
    if (REDIRECTS.includes(res.status) || res.type === 'opaqueredirect') {
      // Lo que no se va a leer se suelta, para no dejar la conexión esperando.
      await res.body?.cancel().catch(() => {});
      throw new Error(redirectProblem(origin, res));
    }
    const text = await res.text();
    if ([502, 503, 504].includes(res.status) && !last) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      continue;
    }
    if (res.status === 401) throw new Error('el sitio rechazó el secreto (401): el CRON_SECRET no es el de ese sitio');
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      // se trata abajo: sin JSON no hay plan ni mensaje de error que mostrar
    }
    if (!res.ok) {
      const detail = data && typeof data.error === 'string' ? `: ${oneLine(data.error, 2000)}` : '';
      throw new Error(`el sitio respondió ${res.status}${detail}`);
    }
    return data;
  }
}

/** ¿Qué imagen es? Se mira el contenido, no lo que dice el servidor. */
function imageKind(bytes) {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (bytes.length > 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/** Baja la foto del producto a `dir`. Solo de Mercado Libre (o de las tiendas, con `stores`), hasta 8 MB, y tiene que ser una imagen. */
async function downloadPhoto(fetchFn, url, dir, stores) {
  const urlProblem = photoUrlProblem(url, { stores });
  if (urlProblem) throw new Error(`la foto ${urlProblem}`);
  let res;
  try {
    // Sin seguir redirecciones: la foto se baja de la dirección revisada o no se baja.
    res = await fetchFn(url, { headers: { accept: 'image/*' }, redirect: 'error', signal: AbortSignal.timeout(40_000) });
  } catch (err) {
    throw new Error(`no se pudo bajar la foto (${reason(err)})`);
  }
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const tooBig = `la foto pesa más de ${megabytes(PHOTO_MAX_BYTES)}`;
  let problem = null;
  if (res.status !== 200) problem = `no se pudo bajar la foto (respondió ${res.status})`;
  else if (!type.startsWith('image/')) problem = `la foto no es una imagen (${oneLine(type, 40) || 'sin tipo'})`;
  else if (Number(res.headers.get('content-length')) > PHOTO_MAX_BYTES) problem = tooBig;
  else if (!res.body) problem = 'la foto llegó vacía';
  if (problem) {
    // Lo que no se va a leer se suelta, para no dejar la conexión esperando.
    await res.body?.cancel().catch(() => {});
    throw new Error(problem);
  }
  // El tope se cuenta mientras llega: el peso que anuncia el servidor puede faltar o no ser cierto.
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > PHOTO_MAX_BYTES) throw new Error(tooBig);
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  const kind = imageKind(bytes);
  if (!kind) throw new Error('la foto no es una imagen (el contenido no es JPG, PNG ni WebP)');
  const file = path.join(dir, `foto.${kind}`);
  await writeFile(file, bytes);
  return file;
}

/**
 * Sube un archivo a una dirección firmada de Supabase Storage. Hace lo mismo que uploadToSignedUrl de
 * @supabase/storage-js (node_modules/@supabase/storage-js/src/packages/StorageFileApi.ts) cuando el cuerpo no
 * es un Blob: un PUT a la dirección firmada (el token ya va en ella), con el archivo tal cual como cuerpo y
 * las cabeceras cache-control, content-type y x-upsert; cualquier respuesta que no sea 2xx es un error. Se
 * copió de ahí en vez de usar la librería porque así no hacen falta las llaves del proyecto: la dirección
 * firmada es todo el permiso que este proceso recibe.
 *
 * Devuelve false si el archivo ya estaba arriba (el almacén responde "Duplicate"): es el mismo producto, al
 * mismo precio y con la misma plantilla, así que sirve el que hay.
 */
async function uploadSigned(fetchFn, url, file, contentType) {
  let res;
  try {
    res = await fetchFn(url, {
      method: 'PUT',
      headers: { 'cache-control': 'max-age=3600', 'content-type': contentType, 'x-upsert': 'false' },
      body: await readFile(file),
      redirect: 'error',
      signal: AbortSignal.timeout(120_000),
    });
  } catch (err) {
    throw new Error(`no se pudo subir (${reason(err)})`);
  }
  const text = await res.text().catch(() => '');
  if (res.ok) return true;
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    // el almacén no siempre responde JSON
  }
  if (res.status === 409 || String(body?.statusCode) === '409' || body?.error === 'Duplicate') return false;
  const detail = body && typeof body.message === 'string' ? `: ${oneLine(body.message, 2000)}` : '';
  throw new Error(`el almacén respondió ${res.status} al subir${detail}`);
}

/**
 * Arma el video y su portada con la plantilla pedida. El armador se carga recién aquí: trae el dibujante y
 * los hilos, que --seco no necesita.
 */
async function renderReel({ product, template, video, cover, music = null }) {
  const [{ prepararReel }, { cortarVideos }] = await Promise.all([import('./armar.mjs'), import('./video.mjs')]);
  stopEncoders = cortarVideos;
  const reel = await prepararReel(product, { plantilla: template, musica: music });
  const result = await reel.armar({ salida: video, portada: cover, ...(music ? { volumen: MUSIC_VOLUME } : {}) });
  return { bytes: result.peso, lowered: result.calidadBajada, notes: reel.avisos };
}

/**
 * Deja en `output` la copia sin música de `video` (quitarMusica en video.mjs: la misma imagen, sin comprimirla
 * de nuevo). ffmpeg se carga recién aquí, igual que en renderReel.
 */
async function muteReel({ video, output }) {
  const { buscarFfmpeg, cortarVideos, quitarMusica } = await import('./video.mjs');
  stopEncoders = cortarVideos;
  await quitarMusica(buscarFfmpeg(), video, output);
}

/**
 * Las carpetas temporales de los videos que se están armando en este momento. Cada una se borra al terminar
 * su video (el `finally` de makeOne); esta lista es para cuando cortan el proceso a la mitad y ese `finally`
 * no alcanza a correr.
 */
const openDirs = new Set();
/** Corta a los ffmpeg en curso. Queda puesto cuando se carga el armador de verdad (ver renderReel). */
let stopEncoders = null;

/**
 * Suelta de inmediato lo que haya a medias: corta a ffmpeg (mientras tenga abierto el video, Windows no deja
 * borrar la carpeta) y borra las carpetas temporales en curso. Es para cuando cortan el proceso (Ctrl+C, la
 * consola que se cierra, Actions cancelando la corrida). No espera a nadie, así que después de llamarla hay
 * que salir. Devuelve cuántas carpetas no se pudieron borrar.
 */
export function discardOpenWork() {
  try {
    stopEncoders?.();
  } catch {
    // si no se pudo cortar a ffmpeg, igual se intenta borrar
  }
  let left = 0;
  for (const dir of [...openDirs]) {
    try {
      // Con reintentos cortos: en Windows, ffmpeg demora un instante en soltar el video después de morir.
      rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
      openDirs.delete(dir);
    } catch {
      left++;
    }
  }
  return left;
}

/**
 * Baja la canción de fondo a la carpeta del video. Si falla, el video se arma igual en silencio (un aviso en
 * el registro): es peor quedarse sin video del día que sin música. Devuelve la ruta o null.
 */
async function downloadMusic(ctx, item, dir) {
  const music = item.musica;
  if (!music || typeof music !== 'object' || typeof music.url !== 'string') return { file: null, note: null };
  const name = oneLine(String(music.nombre ?? 'canción'), 80);
  const problem = musicUrlProblem(music.url, { allowLocal: ctx.allowLocal });
  if (problem) return { file: null, note: `la canción "${name}" no se usó: ${problem}. Sale en silencio.` };
  try {
    const res = await ctx.fetchFn(music.url, { redirect: 'error', signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`el almacén respondió ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length < 1024 || bytes.length > MUSIC_MAX_BYTES) throw new Error(`pesa ${bytes.length} bytes`);
    const ext = (/\.(mp3|m4a|aac|wav|ogg)$/i.exec(new URL(music.url).pathname) ?? ['', 'mp3'])[1].toLowerCase();
    const file = path.join(dir, `musica.${ext}`);
    await writeFile(file, bytes);
    return { file, note: null, name };
  } catch (err) {
    return { file: null, note: `la canción "${name}" no se pudo bajar (${oneLine(reason(err), 200)}). Sale en silencio.` };
  }
}

/**
 * La copia sin música del video, para /admin/videos. Nunca lanza: si no se puede hacer o subir, el video del
 * día sale igual (las publicaciones automáticas usan el que tiene música) y queda un aviso. Devuelve
 * { ok, note }.
 *
 * El motivo va completo y al final: el error del almacén puede repetir la dirección firmada, y el aviso se
 * tapa antes de acortarse (ver `say` en generate). Cortado aquí, quedaría media dirección sin tapar.
 */
async function makeSilent(ctx, url, video, output) {
  try {
    await ctx.mute({ video, output });
  } catch (err) {
    return { ok: false, note: `la copia sin música no se pudo hacer: en el admin queda el video con música (${reason(err)})` };
  }
  try {
    // Si ya estaba arriba (otra corrida la subió antes de cortarse), sirve la que hay: es la misma imagen.
    await uploadSigned(ctx.fetchFn, url, output, 'video/mp4');
  } catch (err) {
    return { ok: false, note: `la copia sin música no se pudo subir: en el admin queda el video con música (${reason(err)})` };
  }
  return { ok: true, note: null };
}

/**
 * Un producto: baja la foto (y la canción), arma el video y su portada en una carpeta temporal, hace la copia
 * sin música si el plan trae dónde subirla (`silentUrl`) y sube los archivos.
 */
async function makeOne(ctx, item, silentUrl) {
  const dir = await mkdtemp(path.join(ctx.tmpRoot, 'comparatech-reel-'));
  openDirs.add(dir);
  try {
    const photo = await downloadPhoto(ctx.fetchFn, item.foto, dir, ctx.stores);
    const music = await downloadMusic(ctx, item, dir);
    const product = resolverProducto(reelInput(item), { foto: photo, quien: 'producto' });
    const video = path.join(dir, 'reel.mp4');
    const cover = path.join(dir, 'portada.jpg');
    const rendered = await ctx.render({ product, template: item.plantilla, video, cover, music: music.file });
    const notes = [...(rendered.notes ?? [])];
    if (music.note) notes.push(music.note);
    if (music.file) rendered.music = music.name;
    // La portada primero y el video al final: el sitio da un video por hecho cuando existe su .mp4, y para
    // entonces la portada (y la copia sin música, si se pudo) ya tienen que estar arriba.
    await uploadSigned(ctx.fetchFn, item.subir.portada, cover, 'image/jpeg');
    let silent = false;
    if (silentUrl) {
      const copy = await makeSilent(ctx, silentUrl, video, path.join(dir, `reel${SILENT_SUFFIX}.mp4`));
      silent = copy.ok;
      if (copy.note) notes.push(copy.note);
    }
    const fresh = await uploadSigned(ctx.fetchFn, item.subir.video, video, 'video/mp4');
    return { ...rendered, notes, silent, fresh };
  } finally {
    // Si la carpeta temporal no se deja borrar (en Windows pasa cuando algo la tiene tomada), no es motivo
    // para dar por fallado un video que ya quedó subido.
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
    openDirs.delete(dir);
  }
}

/**
 * El proceso completo. Devuelve { ok, made, existing, failed, pending }: `ok` es false si no se pudo pedir el
 * plan o si algún producto falló (una copia sin música que no salió no cuenta como falla). `fetch`, `log`,
 * `render` y `mute` se pueden reemplazar (así se prueba sin red y sin ffmpeg); `site` pasa siempre por
 * resolveSite, así que el secreto no sale a otra parte ni por error de quien llame.
 *
 * @param {{
 *   site?: string | null,
 *   secret?: string,
 *   count?: number,
 *   dry?: boolean,
 *   stores?: boolean,
 *   fetch?: typeof globalThis.fetch,
 *   log?: (line: string) => void,
 *   render?: (job: { product: any, template: string, video: string, cover: string }) => Promise<{ bytes: number, lowered?: boolean, notes?: string[] }>,
 *   mute?: (job: { video: string, output: string }) => Promise<void>,
 *   retryDelayMs?: number,
 *   tmpRoot?: string,
 * }} [options]
 */
export async function generate({
  site = null,
  secret,
  count = DEFAULT_COUNT,
  dry = false,
  stores = false,
  fetch: fetchFn = globalThis.fetch,
  log = console.log,
  render = renderReel,
  mute = muteReel,
  retryDelayMs = 20_000,
  tmpRoot = os.tmpdir(),
} = {}) {
  const origin = resolveSite(site);
  if (!secret) throw new Error('Falta CRON_SECRET.');
  if (!Number.isInteger(count) || count < 1 || count > MAX_COUNT) throw new Error(`La cantidad de videos va de 1 a ${MAX_COUNT}.`);
  const secrets = new Set([secret]);
  const show = publicText(secrets);
  // Primero se tapa y después se acorta: al revés, un token cortado a la mitad ya no se reconocería. Y al
  // final, con el renglón ya armado, se revisa de nuevo que no lleve una orden para el registro de Actions.
  const say = (line) => log(noCommands(clip(show(line), 600)));
  const totals = { ok: false, made: 0, existing: 0, failed: 0, pending: 0 };

  let plan;
  try {
    plan = readPlan(await requestPlan({ origin, secret, count, stores, fetchFn, retryDelayMs }));
  } catch (err) {
    say(`No se pudo pedir el plan de videos: ${oneLine(reason(err), 2000)}`);
    return totals;
  }
  // Las direcciones firmadas y sus tokens también son secretos: si un mensaje de error los trajera, salen tapados.
  for (const item of plan.items) {
    const musicUrl = item && typeof item.musica === 'object' && item.musica ? [item.musica.url] : [];
    for (const url of [...Object.values(item && typeof item.subir === 'object' && item.subir ? item.subir : {}), ...musicUrl]) {
      if (typeof url !== 'string' || !url) continue;
      secrets.add(url);
      try {
        const token = new URL(url).searchParams.get('token');
        // Uno muy corto no se anota: taparía letras sueltas de cualquier renglón.
        if (token && token.length >= 8) secrets.add(token);
      } catch {
        // una dirección que no se puede leer se rechaza más abajo
      }
    }
  }

  // Nunca más de los que se pueden pedir, mande lo que mande el sitio: armar cada uno ocupa el equipo un buen rato.
  const items = plan.items.slice(0, MAX_COUNT);
  const total = items.length;
  say(`${stores ? 'Videos de tiendas' : 'Videos del día'}${plan.date ? ` ${plan.date}` : ''}: el sitio sugiere ${total}.${dry ? ' En seco: no se arma ni se sube nada.' : ''}`);
  if (origin !== PRODUCTION) say(`Aviso: el plan se pidió a un servidor local (${origin}), no al sitio publicado.`);
  if (plan.deleted) say(`El sitio borró ${plan.deleted} ${plan.deleted === 1 ? 'archivo' : 'archivos'} de días anteriores.`);
  if (plan.unreadHistory) say(`Aviso: ${plan.unreadHistory} ${plan.unreadHistory === 1 ? 'producto quedó' : 'productos quedaron'} fuera porque no se pudo leer su historial de precios.`);

  const ctx = { fetchFn, render, mute, tmpRoot, stores, allowLocal: origin !== PRODUCTION };
  for (let i = 0; i < total; i++) {
    const item = items[i];
    const name = oneLine(item?.nombre_corto || item?.nombre || 'producto sin nombre', 70);
    const price = Number.isInteger(item?.precio) ? formatPrice(item.precio) : 'sin precio';
    const label = `${i + 1}/${total} ${name} · ${price} · plantilla ${oneLine(item?.plantilla ?? '?', 20)}`;
    const fail = (why) => {
      totals.failed++;
      say(`${label} · NO SE PUDO: ${oneLine(why, 2000)}`);
    };

    const problem = planItemProblem(item);
    if (problem) {
      fail(problem);
      continue;
    }
    if (item.ya_existe) {
      totals.existing++;
      say(`${label} · ya estaba, no se rehace`);
      continue;
    }
    if (!existePlantilla(item.plantilla)) {
      fail(`este proceso no tiene la plantilla "${item.plantilla}"`);
      continue;
    }
    const photoProblem = photoUrlProblem(item.foto, { stores });
    const uploadProblem =
      uploadUrlProblem(item.subir?.portada, `${item.archivo}.jpg`, { allowLocal: origin !== PRODUCTION }) ??
      uploadUrlProblem(item.subir?.video, `${item.archivo}.mp4`, { allowLocal: origin !== PRODUCTION });
    if (photoProblem || uploadProblem) {
      fail(photoProblem ? `la foto ${photoProblem}` : uploadProblem);
      continue;
    }
    // La copia sin música va aparte: si su dirección no sirve, el video se arma igual, sin ella, y se avisa.
    // Un plan sin `sinMusica` es de un sitio anterior a la copia: ahí no hay nada que avisar.
    const silentAsked = item.subir?.sinMusica !== undefined && item.subir?.sinMusica !== null;
    const silentProblem = silentAsked
      ? uploadUrlProblem(item.subir.sinMusica, `${item.archivo}${SILENT_SUFFIX}.mp4`, { allowLocal: origin !== PRODUCTION })
      : null;
    const silentUrl = silentAsked && !silentProblem ? item.subir.sinMusica : null;
    const silentNote = silentProblem ? `la copia sin música no se hace: en el admin queda el video con música (${silentProblem})` : null;
    // Los avisos van sin acortar: `say` tapa los secretos y recién después acorta el renglón.
    const notice = (note) => say(`    Aviso: ${oneLine(note, 2000)}`);
    if (dry) {
      totals.pending++;
      say(`${label} · falta: se armaría y se subiría`);
      if (silentNote) notice(silentNote);
      continue;
    }

    const started = Date.now();
    try {
      const done = await makeOne(ctx, item, silentUrl);
      totals.made++;
      const how = done.fresh ? 'armado y subido' : 'armado; ya había uno igual arriba';
      const quality = done.lowered ? ' (con un poco menos de calidad, para no pasar de 4 MB)' : '';
      const withMusic = done.music ? ` · con música "${oneLine(done.music, 60)}"` : '';
      const withSilent = done.silent ? ' · y su copia sin música' : '';
      say(`${label} · ${how} en ${comma((Date.now() - started) / 1000)} s · ${megabytes(done.bytes)}${quality}${withMusic}${withSilent}`);
      for (const note of [...(done.notes ?? []), ...(silentNote ? [silentNote] : [])]) notice(note);
    } catch (err) {
      fail(reason(err));
    }
  }

  totals.ok = totals.failed === 0;
  const parts = [];
  if (dry) parts.push(`${totals.pending} por armar`);
  else parts.push(`${totals.made} ${totals.made === 1 ? 'video nuevo' : 'videos nuevos'}`);
  parts.push(`${totals.existing} que ya ${totals.existing === 1 ? 'estaba' : 'estaban'}`);
  if (totals.failed) parts.push(`${totals.failed} que no se ${totals.failed === 1 ? 'pudo' : 'pudieron'}`);
  say(`${total === 0 ? 'Ahora no hay productos que cumplan para un video. ' : ''}Resumen: ${parts.join(', ')}.`);
  return totals;
}

/**
 * ¿Este archivo es el comando que se lanzó, y no un módulo que otro importó? Se comparan las rutas reales:
 * Node carga el archivo por su ruta real, así que cuando el comando se lanza a través de un enlace de carpeta
 * la ruta escrita y la cargada no son la misma. Comparando lo escrito, el proceso no hacía nada y terminaba
 * con código 0, como si hubiera salido todo bien.
 */
function isMainModule() {
  if (!process.argv[1]) return false;
  const real = (file) => {
    try {
      return realpathSync(file);
    } catch {
      return path.resolve(file);
    }
  };
  const asked = real(process.argv[1]);
  const self = real(fileURLToPath(import.meta.url));
  return process.platform === 'win32' ? asked.toLowerCase() === self.toLowerCase() : asked === self;
}

/**
 * Si cortan el proceso a la mitad (Ctrl+C, la consola que se cierra, Actions cancelando la corrida), el
 * `finally` que borra la carpeta temporal no alcanza a correr: aquí se borra antes de salir. El código de
 * salida es el de costumbre para un proceso cortado por una señal: 128 más el número de la señal.
 */
function cleanUpWhenCut() {
  const signals = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15, SIGBREAK: 21 };
  for (const [signal, number] of Object.entries(signals)) {
    process.on(signal, () => {
      const left = discardOpenWork();
      const note = left ? 'Quedó una carpeta temporal que no se pudo borrar.' : 'No quedaron archivos temporales.';
      try {
        // Directo y sin esperar: con process.exit, lo que va por console puede no alcanzar a salir.
        writeSync(2, `Corrida cortada antes de terminar (${signal}). ${note}\n`);
      } catch {
        // sin dónde escribir, se sale igual
      }
      process.exit(128 + number);
    });
  }
}

if (isMainModule()) {
  let show = (text) => text;
  cleanUpWhenCut();
  try {
    const options = parseArgs(process.argv.slice(2));
    const secret = readSecret();
    show = publicText(new Set([secret]));
    const result = await generate({ ...options, secret });
    // Sin process.exit: así lo último que se imprimió alcanza a salir completo.
    process.exitCode = result.ok ? 0 : 1;
  } catch (err) {
    console.error(noCommands(show(reason(err))));
    process.exitCode = 1;
  }
}
