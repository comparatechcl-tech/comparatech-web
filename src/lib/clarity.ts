import project from './clarity-project.json';

/**
 * Microsoft Clarity: mapas de calor y grabaciones anónimas de cómo se usa el
 * sitio (aprobado por el dueño el 15-12-2026). El código del proyecto vive en
 * clarity-project.json porque next.config.js también lo lee para abrir la CSP.
 * Vacío = apagado: no se carga el script, la CSP no cambia y /privacidad no lo
 * menciona. El código no es un secreto: queda a la vista en la página.
 *
 * Solo se aceptan letras minúsculas y números, porque el código va dentro de
 * un script en línea.
 */
export const CLARITY_ID_PATTERN = /^[a-z0-9]{6,20}$/;

export function clarityProjectId(raw: string = project.projectId): string | null {
  const id = (raw ?? '').trim();
  return CLARITY_ID_PATTERN.test(id) ? id : null;
}

/** Las páginas donde no se carga: el admin (precios, tokens, botones de publicar). */
export function clarityAllowedPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return !(pathname === '/admin' || pathname.startsWith('/admin/'));
}

/**
 * El código que pide Clarity, más el aviso de consentimiento "denegado": así
 * Clarity no guarda cookies (cada página cuenta como una visita aparte), que es
 * lo que promete /privacidad. Solo corre en www.comparatech.cl.
 */
export const CLARITY_HOST = 'www.comparatech.cl';

export function clarityInlineScript(id: string): string {
  // Solo en el sitio real: las pruebas en localhost no deben aparecer en Clarity.
  return (
    `if(location.hostname==="${CLARITY_HOST}"){` +
    '(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};' +
    't=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;' +
    'y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})' +
    `(window,document,"clarity","script","${id}");` +
    'window.clarity("consentv2",{ad_Storage:"denied",analytics_Storage:"denied"});' +
    '}'
  );
}
