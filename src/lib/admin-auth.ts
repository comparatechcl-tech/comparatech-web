import 'server-only';
import { cookies, headers } from 'next/headers';
import { checkBasicAuth } from '@/lib/basic-auth';
import { SESSION_COOKIE, verifySession } from '@/lib/admin-session';
import { adminRole, type AdminRole } from '@/lib/admin-roles';

/**
 * Verificación dentro de cada acción del admin.
 *
 * El middleware protege las páginas de /admin, pero una server action se
 * puede invocar con un POST directo a cualquier ruta del sitio: el
 * middleware no la cubre si el POST llega fuera de /admin. Por eso cada
 * acción que escribe en la base llama a esto primero.
 *
 * Acepta lo mismo que el middleware: Basic Auth o la cookie de sesión de la
 * página de entrada (lib/admin-session).
 *
 * Devuelve el nombre de la persona, para dejar registro de quién hizo qué.
 *
 * Roles (lib/admin-roles, desde el 02-12-2026): `requireAdmin` exige el rol
 * admin, así que todas las acciones del admin quedan cerradas para los
 * revisores sin tocarlas una por una; las tres acciones de Precios usan
 * `requirePriceReviewer`, que acepta a los dos.
 */
export async function requireAdmin(): Promise<string> {
  const who = await adminIdentity();
  if (!who || who.role !== 'admin') throw new Error('No autorizado');
  return who.name;
}

/** Como requireAdmin, pero deja pasar también a los revisores: solo para las acciones de la página Precios. */
export async function requirePriceReviewer(): Promise<string> {
  const who = await adminIdentity();
  if (!who) throw new Error('No autorizado');
  return who.name;
}

/** Quién está entrando, o null. Para páginas que cambian según la persona sin cortar. */
export async function adminName(): Promise<string | null> {
  const basic = checkBasicAuth((await headers()).get('authorization'));
  if (basic) return basic;
  return verifySession((await cookies()).get(SESSION_COOKIE)?.value);
}

/** Quién está entrando y con qué rol, o null. */
export async function adminIdentity(): Promise<{ name: string; role: AdminRole } | null> {
  const name = await adminName();
  return name ? { name, role: adminRole(name) } : null;
}
