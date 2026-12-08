import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Términos de uso',
  alternates: { canonical: '/terminos' },
  description: 'Cómo funciona ComparaTech: precios informados por Mercado Libre y links de afiliado.',
};

const CONTACT_EMAIL = 'comparatech.cl@gmail.com';

export default function TerminosPage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="font-heading text-2xl font-bold">Términos de uso</h1>
      <p className="mt-2 text-xs text-muted">Última actualización: diciembre de 2026</p>

      <div className="mt-6 space-y-4 text-sm leading-relaxed text-muted">
        <h2 className="pt-2 font-heading text-lg font-semibold text-fg">Qué es ComparaTech</h2>
        <p>
          ComparaTech es un comparador de precios de tecnología, hogar y belleza en Chile. No vendemos productos, no
          despachamos ni cobramos nada: la compra la haces directamente en Mercado Libre, con el vendedor que
          elijas, y se rige por sus condiciones.
        </p>

        <h2 className="pt-2 font-heading text-lg font-semibold text-fg">Precios y disponibilidad</h2>
        <p className="rounded-xl border border-border bg-surface p-4 text-fg">
          Los precios son informados por Mercado Libre y pueden cambiar en cualquier momento.
        </p>
        <p>
          Cada precio que mostramos es el de su última revisión, y esa fecha va junto a él: desde entonces el vendedor
          puede haber cambiado el precio, el stock o las condiciones de despacho. Lo que vale es lo que ves en Mercado
          Libre al momento de comprar. El precio, la entrega, la garantía y las devoluciones son responsabilidad del
          vendedor y de Mercado Libre.
        </p>
        <p>
          En algunos productos mostramos también el precio que publica otra tienda en su sitio, con el día en que se
          revisó. Lo que vale es lo que ves en esa tienda al momento de comprar.
        </p>

        <h2 className="pt-2 font-heading text-lg font-semibold text-fg">Links de afiliado</h2>
        <p>
          ComparaTech participa en el Programa de Afiliados y Creadores de Mercado Libre y, por medio de Awin, en los
          programas de afiliados de Samsung, Xiaomi y Paris: los botones que llevan a esas tiendas son links de
          afiliado y pueden generar una comisión para el sitio, sin costo adicional para ti.
        </p>

        <h2 className="pt-2 font-heading text-lg font-semibold text-fg">Contenido</h2>
        <p>
          Las especificaciones, fotos y descripciones salen de los datos de las fichas de Mercado Libre, y
          las comparaciones son orientativas: antes de comprar, revisa la ficha del producto. Las marcas y logos
          pertenecen a sus respectivos dueños.
        </p>

        <h2 className="pt-2 font-heading text-lg font-semibold text-fg">Privacidad</h2>
        <p>
          Qué medimos y para qué está explicado en la{' '}
          <Link href="/privacidad" className="text-accent hover:underline">
            política de privacidad
          </Link>
          .
        </p>

        <h2 className="pt-2 font-heading text-lg font-semibold text-fg">Contacto</h2>
        <p>
          Si ves un precio o un dato equivocado, avísanos a{' '}
          <a href={`mailto:${CONTACT_EMAIL}`} className="text-accent hover:underline">
            {CONTACT_EMAIL}
          </a>
          .
        </p>
      </div>
    </div>
  );
}
