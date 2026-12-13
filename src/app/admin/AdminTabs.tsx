'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

type Tone = 'accent' | 'warn';

interface Tab {
  href: string;
  label: string;
  count?: number;
  tone?: Tone;
  /** Resumen vive en /admin, que es prefijo de todas: solo cuenta la ruta exacta. */
  exact?: boolean;
}

interface Group extends Tab {
  /** Las secciones de adentro; la primera es la que abre el grupo. */
  children?: Tab[];
}

/**
 * Las secciones del admin en una sola fila, en el orden del día: precios,
 * candidatos, historias. Desde el 30-11-2026 sin grupos ni "Problemas"
 * (dependía de datos que Mercado Libre ya no entrega) ni "Catálogo"
 * (Productos, Otras tiendas, Métricas y Actividad viven en Configuración:
 * no son rutina). Pedido del dueño ese día: un admin más cómodo.
 */
export function adminGroups(pending: number): Group[] {
  return [
    { href: '/admin', label: 'Resumen', exact: true },
    { href: '/admin/precios', label: 'Precios' },
    { href: '/admin/candidatos', label: 'Candidatos', count: pending },
    { href: '/admin/historias', label: 'Historias' },
    { href: '/admin/videos', label: 'Videos' },
    { href: '/admin/configuracion', label: 'Configuración' },
  ];
}

function isActive(tab: Tab, pathname: string): boolean {
  return tab.exact ? pathname === tab.href : pathname === tab.href || pathname.startsWith(`${tab.href}/`);
}

/** Lo que vive detrás de Configuración, aunque su ruta no empiece por /admin/configuracion. */
const UNDER_SETTINGS = ['/admin/productos', '/admin/tiendas', '/admin/metricas', '/admin/actividad'];

function groupActive(group: Group, pathname: string): boolean {
  if (group.href === '/admin/configuracion' && UNDER_SETTINGS.some((h) => pathname === h || pathname.startsWith(`${h}/`))) return true;
  return isActive(group, pathname) || (group.children ?? []).some((t) => isActive(t, pathname));
}

function Count({ count, tone }: { count?: number; tone?: Tone }) {
  if (!count || count <= 0) return null;
  return (
    <span
      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
        tone === 'warn' ? 'bg-amber-500/15 text-amber-400' : 'bg-accent/15 text-accent'
      }`}
    >
      {count}
    </span>
  );
}

const ROW =
  'mx-auto flex max-w-4xl gap-1 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

export function AdminTabs({ pending }: { pending: number }) {
  const pathname = usePathname();
  const groups = adminGroups(pending);
  const current = groups.find((g) => groupActive(g, pathname));
  const children = current?.children ?? [];

  return (
    <div>
      <nav aria-label="Secciones del admin" className={ROW}>
        {groups.map((g) => {
          const active = current?.href === g.href;
          return (
            <Link
              key={g.href}
              href={g.href}
              aria-current={active && !g.children ? 'page' : undefined}
              className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium transition ${
                active ? 'border-accent text-fg' : 'border-transparent text-muted hover:text-fg'
              }`}
            >
              {g.label}
              {/* El número del grupo solo cuando no se ve el de adentro. */}
              {!active && <Count count={g.count} tone={g.tone} />}
            </Link>
          );
        })}
        <a
          href="/"
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto flex shrink-0 items-center whitespace-nowrap border-b-2 border-transparent px-3 py-3 text-sm font-medium text-muted transition hover:text-fg"
        >
          Ver el sitio ↗
        </a>
      </nav>
      {children.length > 0 && (
        <nav aria-label={`Secciones de ${current?.label}`} className={`${ROW} border-t border-border/60 bg-surface2/40`}>
          {children.map((t) => {
            const active = isActive(t, pathname);
            return (
              <Link
                key={t.href}
                href={t.href}
                aria-current={active ? 'page' : undefined}
                className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-2 text-xs font-medium transition ${
                  active ? 'bg-accent/15 text-accent' : 'text-muted hover:text-fg'
                }`}
              >
                {t.label}
                <Count count={t.count} tone={t.tone} />
              </Link>
            );
          })}
        </nav>
      )}
    </div>
  );
}
