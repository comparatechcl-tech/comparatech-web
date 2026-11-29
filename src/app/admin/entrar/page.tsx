import type { Metadata } from 'next';
import { adminName } from '@/lib/admin-auth';
import { safeReturnPath } from '@/lib/admin-session';
import { redirect } from 'next/navigation';
import { LoginForm } from './LoginForm';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Entrar al admin' };

/**
 * La puerta del admin. Es la única página de /admin que no pide clave (ver
 * middleware): con nombre y clave deja una cookie por 30 días. Desde el
 * celular, esto es lo que permite instalar el admin como app: la primera vez
 * se escribe la clave y después el ícono abre directo.
 */
export default async function EntrarPage({ searchParams }: { searchParams: Promise<{ volver?: string }> }) {
  const { volver } = await searchParams;
  const back = safeReturnPath(volver ?? null);
  // Quien ya entró (cookie o Basic Auth) no tiene nada que hacer acá.
  if (await adminName()) redirect(back);

  return (
    <div className="mx-auto flex min-h-[70vh] max-w-sm flex-col justify-center px-4 py-10">
      <h1 className="font-heading text-2xl font-bold text-fg">Entrar al admin</h1>
      <p className="mt-2 text-sm text-muted">
        Con tu nombre y tu clave de administración. Este aparato queda con la sesión abierta 30 días.
      </p>
      <LoginForm back={back} />
    </div>
  );
}
