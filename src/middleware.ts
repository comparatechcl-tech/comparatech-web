import { NextRequest, NextResponse } from 'next/server';
import { checkBasicAuth, getAdminCredentials } from '@/lib/basic-auth';
import { LOGIN_PAGE_HEADER, LOGIN_PATH, SESSION_COOKIE, verifySession } from '@/lib/admin-session';

/**
 * Protege /admin, una clave por persona (ADMIN_USERS). Se entra de dos formas:
 *
 *  - La página de entrada (/admin/entrar) deja una cookie firmada por 30
 *    días (lib/admin-session). Es la forma del celular: con ella el acceso
 *    directo del admin se instala como app y abre directo en /admin.
 *  - Basic Auth, la de siempre: la siguen usando los scripts y los
 *    navegadores que ya la tienen guardada.
 *
 * Sin ninguna de las dos, una visita normal (pide HTML) va a la página de
 * entrada; cualquier otro pedido recibe 401 con WWW-Authenticate, para que
 * `curl -u` siga funcionando.
 *
 * Las acciones del admin vuelven a verificar por su cuenta (requireAdmin):
 * este middleware solo cubre las páginas.
 */

// Ni en un iframe, ni en Google, ni en el caché de un proxy: la respuesta
// de /admin (aunque sea el 401) no tiene nada que hacer fuera del navegador
// de quien la pidió.
const PRIVATE_HEADERS = {
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow',
  'Cache-Control': 'no-store',
};

export async function middleware(req: NextRequest) {
  // Falla cerrado: sin credenciales configuradas no se entra, en vez de
  // dejar el admin abierto por una variable olvidada.
  if (getAdminCredentials().length === 0) {
    return new NextResponse('Admin no configurado (falta ADMIN_USERS)', {
      status: 500,
      headers: PRIVATE_HEADERS,
    });
  }

  const { pathname, search } = req.nextUrl;

  // La página de entrada es pública (si no, nadie podría llegar a ella).
  if (pathname === LOGIN_PATH) {
    const headers = new Headers(req.headers);
    headers.set(LOGIN_PAGE_HEADER, '1');
    return NextResponse.next({ request: { headers } });
  }

  if (checkBasicAuth(req.headers.get('authorization'))) {
    return NextResponse.next();
  }
  if (await verifySession(req.cookies.get(SESSION_COOKIE)?.value)) {
    return NextResponse.next();
  }

  // Una visita del navegador (pide HTML, no una acción ni un dato) va a la
  // página de entrada y vuelve adonde iba.
  const wantsHtml = (req.headers.get('accept') ?? '').includes('text/html');
  if (req.method === 'GET' && wantsHtml) {
    const url = req.nextUrl.clone();
    url.pathname = LOGIN_PATH;
    url.search = '';
    if (pathname !== '/admin') url.searchParams.set('volver', `${pathname}${search}`);
    return NextResponse.redirect(url, { headers: PRIVATE_HEADERS });
  }

  return new NextResponse('Autenticación requerida', {
    status: 401,
    headers: {
      ...PRIVATE_HEADERS,
      'WWW-Authenticate': 'Basic realm="ComparaTech Admin", charset="UTF-8"',
    },
  });
}

export const config = {
  matcher: '/admin/:path*',
};
