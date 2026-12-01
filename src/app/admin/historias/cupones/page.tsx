import Link from 'next/link';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { couponKey } from '@/lib/social/coupons-url';
import { metaCredentials, readMetaConnection } from '@/lib/social/meta';
import { CouponsView } from './CouponsView';

export const dynamic = 'force-dynamic';

/**
 * Cupones del canal de afiliados de Mercado Libre: el dueño pega el aviso,
 * revisa los códigos y los publica en Instagram (feed e historia) y Facebook
 * desde el teléfono, sin pasar por el PC. Los cupones duran poco: mejor que
 * salgan apenas llegan.
 */
export default async function CuponesPage() {
  const admin = getSupabaseAdmin();
  const metaReady = metaCredentials() !== null && (await readMetaConnection(admin)).connection !== null;
  const signing = couponKey() !== null;

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:py-10">
      <Link href="/admin/historias" className="text-sm text-muted hover:text-fg">
        ← Historias
      </Link>
      <h1 className="mt-2 font-heading text-2xl font-bold text-fg">Cupones del canal</h1>
      <p className="mt-1 text-sm text-muted">
        El resumen de cupones del canal de afiliados se publica solo en la media hora siguiente al aviso (de 9:00 a
        21:00), una vez al día: feed de Instagram, historia y Facebook. Lo ves en el Resumen, en &quot;Hoy en redes&quot;.
        Esta página es para el resto: un cupón que llegó después, uno que el sitio no leyó bien o cuando quieras
        publicar otro juego de cupones.
      </p>

      <ol className="mt-5 list-decimal space-y-1.5 rounded-xl border border-border bg-surface py-4 pl-9 pr-4 text-sm text-fg">
        <li>
          En WhatsApp, mantén apretado el <strong>resumen de cupones</strong> del canal (o el aviso de un cupón) y toca{' '}
          <strong>Copiar</strong>. Puedes copiar varios mensajes juntos. Caben 4 cupones por imagen: si el aviso trae
          más, los otros quedan abajo para cambiarlos con un toque. Sirven los generales (un código para muchas compras,
          como &quot;$5.000 en compras sobre $34.990&quot;) y los de tecnología; los de moda, belleza o juguetes se saltan.
        </li>
        <li>
          Los que dicen &quot;con el cupón X <strong>queda en</strong> $…&quot; son un producto con el cupón ya aplicado,
          y no dicen cuánto descuenta el cupón. El producto va en <strong>Recomendaciones del canal</strong> (su historia
          sale con el cupón anotado); el cupón se publica aquí desde el resumen, que trae el monto.
        </li>
        <li>
          Pégalo abajo y toca <strong>Leer cupones</strong>. Revisa que cada código, monto y compra mínima calce con el
          aviso. Si no los leyó bien, corrígelos a mano. Si el cupón no trae código (se aplica solo al pagar), deja el
          código vacío. Si el aviso dice a qué aplica (&quot;en Moda&quot;, &quot;en celulares&quot;), el sitio lo pone
          en <strong>A qué aplica</strong>; si no salió, escríbelo tú. Sale junto al cupón en la imagen y en el texto.
        </li>
        <li>
          Toca <strong>Armar imágenes</strong> y mira cómo quedaron.
        </li>
        <li>
          Toca <strong>Publicar</strong>. No hace falta sticker ni link: el código se ingresa al pagar en Mercado Libre.
          Los links tinyurl del aviso son de Mercado Libre, no tuyos: no los compartas.
        </li>
      </ol>

      {!signing && (
        <div role="alert" className="mt-6 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          Falta CRON_SECRET en Vercel: no se pueden armar las imágenes.
        </div>
      )}

      <CouponsView metaReady={metaReady} />

      <p className="mt-6 text-xs text-muted">
        La imagen y el texto dicen &quot;para hoy&quot; y que los cupones aplican a productos seleccionados por Mercado
        Libre. No publiques cupones de otro día: Mercado Libre los cambia seguido.
      </p>
    </div>
  );
}
