'use client';

import Script from 'next/script';
import { usePathname } from 'next/navigation';
import { clarityAllowedPath, clarityInlineScript, clarityProjectId } from '@/lib/clarity';

/** Carga Microsoft Clarity en las páginas públicas, si hay código de proyecto (ver lib/clarity). */
export function ClarityTag() {
  const pathname = usePathname();
  const id = clarityProjectId();
  if (!id || !clarityAllowedPath(pathname)) return null;
  // El id no puede ser "clarity": el navegador lo publicaría como window.clarity y taparía la función.
  return (
    <Script id="ms-clarity-tag" strategy="afterInteractive">
      {clarityInlineScript(id)}
    </Script>
  );
}
