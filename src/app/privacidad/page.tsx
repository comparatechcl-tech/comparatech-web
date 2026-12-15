import type { Metadata } from 'next';
import { clarityProjectId } from '@/lib/clarity';

export const metadata: Metadata = {
  title: 'Política de privacidad',
  alternates: { canonical: '/privacidad' },
  description: 'Qué datos registra ComparaTech, para qué los usa y con quién se comparten. En simple.',
};

const CONTACT_EMAIL = 'comparatech.cl@gmail.com';

/**
 * Escrita en lenguaje simple a propósito: tiene que poder leerla cualquier
 * persona, no solo un abogado. Si cambia lo que mide el sitio (/api/e,
 * UtmCapture) o dónde está alojado, esta página se actualiza junto con el
 * código. Desde el 22-11-2026 el sitio está en Railway y ya no cuenta
 * visitas: el contador de Vercel solo se carga en Vercel (ver app/layout).
 */
export default function PrivacidadPage() {
  // Microsoft Clarity solo se menciona si está encendido (lib/clarity).
  const clarity = clarityProjectId() !== null;
  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="font-heading text-2xl font-bold">Política de privacidad</h1>
      <p className="mt-2 text-xs text-muted">
        Última actualización: {clarity ? 'diciembre' : 'noviembre'} de 2026
      </p>

      <div className="mt-6 space-y-4 text-sm leading-relaxed text-muted">
        <p className="rounded-xl border border-border bg-surface p-4 text-fg">
          En corto: no te pedimos cuenta, no guardamos tu IP y no usamos cookies propias. Solo contamos, de forma
          anónima, cuántas veces se abre un producto en Mercado Libre
          {clarity
            ? ' y usamos Microsoft Clarity, sin cookies, para ver de forma anónima cómo se usan las páginas.'
            : '.'}
        </p>

        <h2 className="pt-2 font-heading text-lg font-semibold text-fg">Qué registramos</h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong className="text-fg">Clics hacia Mercado Libre y otras tiendas.</strong> Cuando tocas un botón que lleva a
            Mercado Libre o a otra tienda guardamos qué producto fue, desde qué parte del sitio (portada, ofertas, la ficha, etc.), el
            tipo de link, si llegaste desde alguna red social o campaña (por ejemplo, Telegram) y si la pantalla era
            de celular. No guardamos tu IP ni tu navegador. Para frenar a quien infle los clics con un programa,
            guardamos además un código que se calcula a partir de esos datos, cambia cada día y no permite volver a
            ellos. Los clics se borran a los 180 días.
          </li>
          <li>
            <strong className="text-fg">En tu propio navegador.</strong> Mientras tengas la pestaña abierta,
            recordamos de dónde llegaste y qué productos ya abriste, para no contar dos veces el mismo clic. También
            recordamos si prefieres el modo claro u oscuro. Eso queda en tu navegador (no es una cookie) y puedes
            borrarlo cuando quieras desde su configuración.
          </li>
          {clarity && (
            <li>
              <strong className="text-fg">Cómo se usan las páginas.</strong> Con Microsoft Clarity vemos, sin saber
              quién eres, por dónde se mueve la gente en una página: dónde toca, hasta dónde baja y qué partes cuestan.
              Lo que escribes en los buscadores se oculta antes de enviarse. En este sitio Clarity funciona sin
              cookies.
            </li>
          )}
        </ul>
        <p>
          No tenemos cuentas de usuario ni listas de correo: no te pedimos nombre, correo ni teléfono.
        </p>

        <h2 className="pt-2 font-heading text-lg font-semibold text-fg">Para qué</h2>
        <p>
          Para saber qué productos y secciones se usan más, mostrar en la portada cuáles se abren más (solo el
          total de cada producto) y comprobar que los links a Mercado Libre funcionen. No vendemos ni arrendamos datos a
          nadie, y no los usamos para mostrarte publicidad.
        </p>

        <h2 className="pt-2 font-heading text-lg font-semibold text-fg">Terceros</h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong className="text-fg">Railway</strong> aloja el sitio. Como cualquier servidor web, recibe tu IP
            para poder mostrarte la página.
          </li>
          <li>
            <strong className="text-fg">Supabase</strong> es la base de datos donde quedan los productos y los clics
            anónimos.
          </li>
          <li>
            <strong className="text-fg">Mercado Libre</strong>: al seguir un link, entras a su sitio y desde ese
            momento rigen su política de privacidad y sus cookies. Mercado Libre sabe que llegaste desde ComparaTech.
          </li>
          <li>
            <strong className="text-fg">Meta (Instagram y Facebook)</strong>: ComparaTech tiene una app de Meta que
            usa solo para publicar en sus propias cuentas (@comparatech.cl y su página de Facebook). La app no te pide
            iniciar sesión y no guarda nada de quien ve, comenta o reacciona a esas publicaciones.
          </li>
          {clarity && (
            <li>
              <strong className="text-fg">Microsoft Clarity</strong> recibe tu IP y los datos de uso descritos arriba
              para mostrarnos los resúmenes, y los trata según la{' '}
              <a
                href="https://privacy.microsoft.com/es-es/privacystatement"
                className="text-accent hover:underline"
                rel="noopener noreferrer"
                target="_blank"
              >
                declaración de privacidad de Microsoft
              </a>
              .
            </li>
          )}
        </ul>

        <h2 id="borrar-datos" className="scroll-mt-24 pt-2 font-heading text-lg font-semibold text-fg">
          Borrar tus datos
        </h2>
        <p>
          No tenemos cuentas ni datos que te identifiquen, tampoco desde la app de Meta. Si igual quieres que borremos
          algo, escríbenos a{' '}
          <a href={`mailto:${CONTACT_EMAIL}?subject=Borrar%20mis%20datos`} className="text-accent hover:underline">
            {CONTACT_EMAIL}
          </a>{' '}
          con el asunto &quot;Borrar mis datos&quot;. Te respondemos qué hay y lo borramos en un plazo de 30 días.
        </p>

        <h2 className="pt-2 font-heading text-lg font-semibold text-fg">Tus derechos</h2>
        <p>
          Tratamos los datos según la legislación chilena de protección de datos personales, incluida la Ley 21.719,
          que moderniza la Ley 19.628. Puedes pedirnos acceso, rectificación, supresión u oposición, y cualquier
          consulta sobre esta política. Como los clics que registramos son anónimos, en general no hay
          forma de asociarlos a ti; si nos escribes, te contamos exactamente qué hay.
        </p>

        <h2 className="pt-2 font-heading text-lg font-semibold text-fg">Contacto</h2>
        <p>
          Escríbenos a{' '}
          <a href={`mailto:${CONTACT_EMAIL}`} className="text-accent hover:underline">
            {CONTACT_EMAIL}
          </a>
          . Si cambiamos algo importante de esta política, lo publicamos en esta misma página con la fecha de
          actualización.
        </p>
      </div>
    </div>
  );
}
