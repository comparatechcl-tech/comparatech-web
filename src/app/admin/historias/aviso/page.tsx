import Link from 'next/link';
import { STORY_RULES } from '@/lib/social/stories';
import { NoticeView } from './NoticeView';

export const dynamic = 'force-dynamic';
/** Revisar un aviso son hasta ~50 consultas a Mercado Libre, de a tres productos a la vez. */
export const maxDuration = 60;

/**
 * Recomendaciones del canal de afiliados de Mercado Libre: el dueño pega el
 * aviso y el sitio ubica cada producto por su link (lib/short-links: se le
 * pregunta al acortador, sin llegar a Mercado Libre) o, si no se puede, por
 * su nombre (lib/social/deal-notice y deal-notice-review). Lo que está en el
 * sitio sale con su historia lista; lo que falta se agrega con un toque; lo
 * que no es de un tipo que el sitio publica se salta. Con un toque más, los precios del aviso
 * quedan en el sitio (lib/channel-sync).
 * Los links del aviso no se abren: cuentan como clic de afiliado.
 */
export default function AvisoPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:py-10">
      <Link href="/admin/historias" className="text-sm text-muted hover:text-fg">
        ← Historias
      </Link>
      <h1 className="mt-2 font-heading text-2xl font-bold text-fg">Recomendaciones del canal</h1>
      <p className="mt-1 text-sm text-muted">
        Pega el aviso de recomendaciones del canal de afiliados. Busco cada producto: si está en el sitio, te dejo su
        historia lista; si falta, lo agregas con un toque; si el sitio no publica ese tipo de producto, lo salto.
      </p>

      <ol className="mt-5 list-decimal space-y-1.5 rounded-xl border border-border bg-surface py-4 pl-9 pr-4 text-sm text-fg">
        <li>
          En WhatsApp o en Telegram, mantén apretado el aviso y toca <strong>Copiar</strong>. Puedes copiar varios
          mensajes juntos.
        </li>
        <li>
          Pégalo abajo y toca <strong>Revisar aviso</strong>. Los links no los abro: le pregunto al acortador a qué
          producto apunta cada uno, sin entrar a Mercado Libre. Si no responde, busco el producto por su nombre.
        </li>
        <li>
          Si el aviso es de hoy, toca <strong>Guardar los precios en el sitio</strong>: los productos que ya están
          publicados quedan con el precio del aviso y la fecha de hoy.
        </li>
        <li>
          Si alguno falta en el sitio, toca <strong>Publicar ahora</strong> y su historia aparece en la lista.
        </li>
        <li>
          Para cada historia: si dice <strong>✓ Mismo precio que en Mercado Libre</strong>, toca{' '}
          <strong>Compartir</strong> y elige Instagram, Historia. Si dice que no pudo revisar, mira antes el precio
          con el botón <strong>Ver en Mercado Libre</strong>. El link queda copiado: ponlo con el sticker{' '}
          <strong>Enlace</strong> bajo el precio. Después marca <strong>Ya la publiqué</strong>.
        </li>
      </ol>

      <NoticeView maxPriceAgeMs={STORY_RULES.maxPriceAgeMs} />

      <p className="mt-6 text-xs text-muted">
        Si el sitio revisó el precio hace poco, la historia lleva ese precio, que puede no ser el del aviso. Si no
        (Mercado Libre no entrega precios al sitio desde el 23-11-2026), lleva el precio del aviso, sin descuento ni
        envío: míralo en Mercado Libre antes de subirla. Hasta 8 productos por aviso.
      </p>
    </div>
  );
}
