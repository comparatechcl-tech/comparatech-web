import type { Metadata } from 'next';
import Link from 'next/link';
import { headers } from 'next/headers';
import { LOGIN_PAGE_HEADER } from '@/lib/admin-session';
import { AlertTriangle } from 'lucide-react';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { readAffiliateSettings } from '@/lib/settings';
import { readAttributionStatus } from '@/lib/admin-settings';
import { countPendingModels } from '@/lib/candidate-queue';
import { adminIdentity } from '@/lib/admin-auth';
import { REVIEWER_HOME } from '@/lib/admin-roles';
import { AdminTabs } from './AdminTabs';
import { logout } from './entrar/actions';

export const dynamic = 'force-dynamic';

// Las aprobaciones en bloque leen varias fichas de Mercado Libre: sin esto
// la acción queda sujeta al tope por defecto del servidor.
export const maxDuration = 60;

// El admin pide clave, pero igual se le dice a los buscadores que no lo
// indexen: una URL filtrada no debería terminar en Google.
//
// El manifiesto propio hace que "Agregar a la pantalla de inicio" desde el
// admin instale una app que abre en /admin, y no la portada pública
// (app/app-admin.webmanifest).
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  manifest: '/app-admin.webmanifest',
  title: 'Admin',
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // La página de entrada es pública: sin pestañas ni contadores (que dicen cuánto hay por hacer).
  if ((await headers()).get(LOGIN_PAGE_HEADER) === '1') return <div>{children}</div>;

  // Un revisor (lib/admin-roles) solo ve Precios: una barra con su nombre y Salir, sin pestañas ni contadores.
  const who = await adminIdentity();
  if (who?.role === 'revisor') {
    return (
      <div>
        <div className="sticky top-0 z-50 border-b border-border bg-surface">
          <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4">
            <Link href={REVIEWER_HOME} className="border-b-2 border-accent py-3 text-sm font-medium text-fg">
              Precios
            </Link>
            <form action={logout} className="flex items-center gap-3 text-sm text-muted">
              <span className="truncate">{who.name}</span>
              <button type="submit" className="min-h-11 px-1 font-medium hover:text-fg">
                Salir
              </button>
            </form>
          </div>
        </div>
        {children}
      </div>
    );
  }

  const admin = getSupabaseAdmin();

  // El contador de Candidatos dice de un vistazo si hay algo que decidir,
  // sin esperar al correo de la mañana. Cuenta modelos, igual que la cola
  // (lib/candidate-queue): antes contaba cada color y el número no calzaba.
  // Hasta el 30-11-2026 había también un contador de Problemas: dependía de
  // datos que Mercado Libre ya no entrega y leía todos los productos en cada
  // página del admin.
  const [pending, settings, attribution] = await Promise.all([
    countPendingModels(admin),
    readAffiliateSettings(admin),
    readAttributionStatus(admin),
  ]);

  // Links directos encendidos sin una compra de prueba que confirme que ML
  // los atribuye: cada clic podría estar dejando de pagar comisión. Se
  // muestra en todas las pestañas hasta que se confirme o se apaguen.
  const unverifiedDirect = settings.directLinks && attribution.status !== 'confirmada';

  return (
    <div>
      {/* Sobre la cabecera del sitio (z-40): al bajar, las pestañas quedan
          arriba y tapan la cabecera, que en el admin no hace falta. */}
      <div className="sticky top-0 z-50 border-b border-border bg-surface">
        <AdminTabs pending={pending} />
      </div>
      {unverifiedDirect && (
        <div className="border-b border-red-500/30 bg-red-500/10">
          <div className="mx-auto flex max-w-4xl flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-start gap-2 text-red-400">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
              <span>
                Links directos encendidos sin comprobar. Si Mercado Libre no los atribuye, estos clics no te pagan
                comisión.
              </span>
            </p>
            <Link
              href="/admin/configuracion"
              className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-md border border-red-500/40 bg-surface px-3 py-2 text-sm font-medium text-fg transition hover:border-red-400"
            >
              Ir a Configuración
            </Link>
          </div>
        </div>
      )}
      {children}
    </div>
  );
}
