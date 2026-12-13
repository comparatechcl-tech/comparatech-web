'use client';

import { usePathname } from 'next/navigation';

/**
 * La cabecera y el pie del sitio no se muestran en el admin: un toque en una
 * categoría o en el logo sacaba al dueño del admin y tenía que volver a
 * escribir la dirección (pedido del 13-12-2026). El admin tiene su propia
 * barra (app/admin/AdminTabs) con un link al sitio que abre en otra pestaña.
 */
export function HideOnAdmin({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname === '/admin' || pathname?.startsWith('/admin/')) return null;
  return <>{children}</>;
}
