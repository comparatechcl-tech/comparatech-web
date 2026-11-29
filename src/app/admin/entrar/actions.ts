'use server';

/**
 * Entrar y salir del admin con la cookie de sesión (lib/admin-session).
 *
 * Entrar: la misma lista de claves del admin (ADMIN_USERS). Una clave mala
 * espera un segundo antes de responder, para que probar claves de a montones
 * salga caro, y queda anotada en el registro del admin sin la clave.
 */

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { logAdminEvent } from '@/lib/admin-audit';
import {
  LOGIN_PATH,
  SESSION_COOKIE,
  SESSION_DAYS,
  checkLogin,
  createSession,
  safeReturnPath,
} from '@/lib/admin-session';

export interface LoginState {
  error: string | null;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  const name = String(form.get('nombre') ?? '').trim();
  const password = String(form.get('clave') ?? '');
  const back = safeReturnPath(String(form.get('volver') ?? ''));

  if (!name || !password) return { error: 'Escribe tu nombre y tu clave.' };
  if (name.length > 100 || password.length > 200) return { error: 'Nombre o clave demasiado largos.' };

  const who = checkLogin(name, password);
  if (!who) {
    await wait(1000);
    await logAdminEvent(getSupabaseAdmin(), { actor: 'desconocido', action: 'entrar_fallido', after: { nombre: name } });
    return { error: 'Nombre o clave incorrectos.' };
  }

  const value = await createSession(who);
  if (!value) return { error: 'El admin no está configurado.' };

  (await cookies()).set(SESSION_COOKIE, value, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/admin',
    maxAge: SESSION_DAYS * 86_400,
  });
  await logAdminEvent(getSupabaseAdmin(), { actor: who, action: 'entrar' });
  redirect(back);
}

/** Borra la cookie de este navegador y vuelve a la página de entrada. */
export async function logout(): Promise<void> {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, '', { httpOnly: true, sameSite: 'lax', path: '/admin', maxAge: 0 });
  redirect(LOGIN_PATH);
}
