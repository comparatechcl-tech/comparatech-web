import { describe, expect, it } from 'vitest';
import { checkLogin, createSession, safeReturnPath, verifySession } from './admin-session';

const envOf = (users: string) => ({ ADMIN_USERS: users }) as unknown as NodeJS.ProcessEnv;
const env = envOf('dueño:clave-larga-1,ayudante:otra:con:dos-puntos');
const now = new Date('2026-11-29T12:00:00Z');

describe('la cookie de sesión del admin', () => {
  it('se firma y se reconoce, con el nombre de quien entró', async () => {
    const cookie = await createSession('dueño', now, 30, env);
    expect(cookie).toMatch(/^v1\.[A-Za-z0-9_-]+\.\d+\.[A-Za-z0-9_-]+$/);
    expect(await verifySession(cookie, now, env)).toBe('dueño');
    expect(await verifySession(cookie, new Date(now.getTime() + 29 * 86_400_000), env)).toBe('dueño');
  });

  it('vence a los 30 días', async () => {
    const cookie = await createSession('dueño', now, 30, env);
    expect(await verifySession(cookie, new Date(now.getTime() + 31 * 86_400_000), env)).toBeNull();
  });

  it('no vale si se toca cualquier parte, ni con otra lista de claves, ni sin admin configurado', async () => {
    const cookie = (await createSession('dueño', now, 30, env))!;
    const [v, name, exp, sig] = cookie.split('.');
    expect(await verifySession(`${v}.${name}.${Number(exp) + 86_400}.${sig}`, now, env)).toBeNull();
    expect(await verifySession(`${v}.${name}.${exp}.${sig.slice(0, -1)}A`, now, env)).toBeNull();
    expect(await verifySession(`${v}.${btoa('ayudante')}.${exp}.${sig}`, now, env)).toBeNull();
    expect(await verifySession(cookie, now, envOf('dueño:cambiada'))).toBeNull();
    expect(await verifySession(cookie, now, envOf(''))).toBeNull();
    expect(await createSession('dueño', now, 30, envOf(''))).toBeNull();
    expect(await verifySession('', now, env)).toBeNull();
    expect(await verifySession('v1.a.b', now, env)).toBeNull();
    expect(await verifySession(null, now, env)).toBeNull();
  });

  it('quien salió de la lista deja de entrar con su cookie', async () => {
    const cookie = await createSession('ayudante', now, 30, env);
    expect(await verifySession(cookie, now, env)).toBe('ayudante');
    // La llave cambia al sacar a alguien, y aunque no cambiara, el nombre ya no está.
    expect(await verifySession(cookie, now, envOf('dueño:clave-larga-1'))).toBeNull();
  });
});

describe('la clave de la página de entrada', () => {
  it('acepta nombre y clave exactos, también una clave con dos puntos', () => {
    expect(checkLogin('dueño', 'clave-larga-1', env)).toBe('dueño');
    expect(checkLogin('ayudante', 'otra:con:dos-puntos', env)).toBe('ayudante');
  });

  it('rechaza lo demás', () => {
    expect(checkLogin('dueño', 'clave-larga-', env)).toBeNull();
    expect(checkLogin('Dueño', 'clave-larga-1', env)).toBeNull();
    expect(checkLogin('dueño', '', env)).toBeNull();
    expect(checkLogin('', '', envOf(''))).toBeNull();
  });
});

describe('adónde volver después de entrar', () => {
  it('solo a una ruta del admin', () => {
    expect(safeReturnPath('/admin/precios')).toBe('/admin/precios');
    expect(safeReturnPath('/admin/productos?estado=ocultos&pagina=2')).toBe('/admin/productos?estado=ocultos&pagina=2');
    expect(safeReturnPath('/admin')).toBe('/admin');
  });

  it('cualquier otra cosa lleva a /admin', () => {
    for (const raw of [null, '', '/', '/producto/x', '//malo.cl/admin', 'https://malo.cl', '/admin/entrar', '/adminx', '/admin/a b', 'x'.repeat(400)]) {
      expect(safeReturnPath(raw)).toBe('/admin');
    }
  });
});
