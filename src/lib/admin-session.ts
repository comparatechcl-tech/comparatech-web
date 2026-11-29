import { safeEqual } from '@/lib/safe-equal';
import { getAdminCredentials } from '@/lib/basic-auth';

/**
 * La sesión del admin: una cookie firmada que dice quién entró y hasta cuándo.
 *
 * Hasta el 29-11-2026 el admin solo aceptaba Basic Auth (la ventana de clave
 * del navegador). En el celular eso tiene un problema de fondo: el acceso
 * directo del admin no se puede instalar como app, porque /admin responde
 * 401 y el teléfono termina abriendo la portada pública. Con una página de
 * entrada (/admin/entrar) y esta cookie, /admin responde con una redirección
 * normal, la app se instala y la sesión queda guardada 30 días.
 *
 * Basic Auth sigue valiendo (los scripts y el PC que ya la tiene guardada).
 *
 * Sin 'server-only' ni crypto de Node a propósito: la lee el middleware
 * (runtime Edge) y las acciones del servidor. Se firma con HMAC-SHA256 de
 * WebCrypto. La llave sale de las mismas claves del admin (ADMIN_USERS): no
 * hace falta otra variable, y cambiar una clave cierra todas las sesiones.
 */

export const SESSION_COOKIE = 'ct_admin';
export const SESSION_DAYS = 30;
const VERSION = 'v1';

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array | null {
  try {
    const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
    return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** El material secreto: todas las claves del admin juntas. Vacío si el admin no está configurado. */
function secretMaterial(env: NodeJS.ProcessEnv): string {
  const creds = getAdminCredentials(env);
  if (creds.length === 0) return '';
  return `comparatech-admin-session:${creds.map((c) => `${c.name}:${c.password}`).join(',')}`;
}

async function hmacKey(env: NodeJS.ProcessEnv): Promise<CryptoKey | null> {
  const material = secretMaterial(env);
  if (!material) return null;
  // La llave es el hash del material, no el material: el HMAC nunca ve las claves tal cual.
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(material));
  return crypto.subtle.importKey('raw', digest, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

async function sign(payload: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  const key = await hmacKey(env);
  if (!key) return null;
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return toBase64Url(new Uint8Array(sig));
}

/**
 * El valor de la cookie para `name`, válida `days` días desde `now`. null si
 * el admin no está configurado.
 */
export async function createSession(
  name: string,
  now: Date = new Date(),
  days: number = SESSION_DAYS,
  env: NodeJS.ProcessEnv = process.env
): Promise<string | null> {
  const exp = Math.floor(now.getTime() / 1000) + days * 86_400;
  const payload = `${VERSION}.${toBase64Url(encoder.encode(name))}.${exp}`;
  const sig = await sign(payload, env);
  return sig ? `${payload}.${sig}` : null;
}

/**
 * Quién es, si la cookie está bien firmada, no venció y la persona sigue en
 * la lista del admin. null en cualquier otro caso.
 */
export async function verifySession(
  cookie: string | null | undefined,
  now: Date = new Date(),
  env: NodeJS.ProcessEnv = process.env
): Promise<string | null> {
  if (!cookie || cookie.length > 512) return null;
  const parts = cookie.split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) return null;
  const [, nameB64, expText, sig] = parts;
  if (!/^\d{1,12}$/.test(expText)) return null;
  const expected = await sign(`${VERSION}.${nameB64}.${expText}`, env);
  if (!expected || !safeEqual(sig, expected)) return null;
  if (Number(expText) * 1000 <= now.getTime()) return null;
  const nameBytes = fromBase64Url(nameB64);
  if (!nameBytes) return null;
  const name = new TextDecoder().decode(nameBytes);
  // Alguien que salió de ADMIN_USERS no sigue entrando con una cookie vieja.
  return getAdminCredentials(env).some((c) => safeEqual(c.name, name)) ? name : null;
}

/**
 * La clave escrita en la página de entrada. Se recorre la lista completa
 * (como checkBasicAuth) para que el tiempo no delate el nombre.
 */
export function checkLogin(name: string, password: string, env: NodeJS.ProcessEnv = process.env): string | null {
  let found: string | null = null;
  for (const cred of getAdminCredentials(env)) {
    const nameOk = safeEqual(name, cred.name);
    const passwordOk = safeEqual(password, cred.password);
    if (nameOk && passwordOk && found === null) found = cred.name;
  }
  return found;
}

/**
 * Adónde volver después de entrar: solo una ruta del admin de este sitio.
 * Cualquier otra cosa ("//otro.sitio", "https://…", "/") lleva a /admin.
 */
export function safeReturnPath(raw: string | null | undefined): string {
  if (!raw || raw.length > 300) return '/admin';
  if (!/^\/admin(\/[A-Za-z0-9/_\-.%]*)?(\?[A-Za-z0-9=&%_\-.]*)?$/.test(raw)) return '/admin';
  if (raw.startsWith('/admin/entrar')) return '/admin';
  return raw;
}

export const LOGIN_PATH = '/admin/entrar';

/** El middleware lo pone en el pedido de la página de entrada; el layout del admin no muestra las pestañas ahí. */
export const LOGIN_PAGE_HEADER = 'x-ct-admin-login';
