'use client';

// Componente de cliente porque <Image loader={...}> recibe una función, y
// una función no puede pasar de un componente de servidor a uno de cliente
// (next/image lo es). Todo lo que importa es código puro.
import Link from 'next/link';
import Image from 'next/image';
import { Product } from '@/lib/types';
import { formatCLP } from '@/lib/format';
import mlImageLoader from '@/lib/ml-image-loader';

/** Lo único que lee el bloque: lo que llega al navegador queda en el HTML. */
export type VariantLink = Pick<Product, 'id' | 'slug' | 'name' | 'price' | 'image_url' | 'specs'>;

/**
 * Otras variantes (colores) del mismo producto.
 *
 * Los listados muestran una sola tarjeta por familia, quedándose con la más
 * barata. Sin este bloque, las demás quedarían inalcanzables desde el sitio:
 * que los Redmi Buds rosados cuesten $300 menos no significa que nadie quiera
 * los negros.
 */
export function VariantLinks({ variants }: { variants: VariantLink[] }) {
  if (variants.length === 0) return null;

  return (
    <section className="mt-10">
      <h2 className="mb-3 font-heading text-lg font-semibold">
        Otras versiones de este producto
      </h2>
      <div className="flex flex-wrap gap-3">
        {variants.map((v) => (
          <Link
            key={v.id}
            href={`/producto/${v.slug}`}
            className="flex min-w-0 max-w-full items-center gap-3 rounded-xl border border-border bg-surface p-3 transition hover:border-accent/40"
          >
            <span className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-white">
              <Image loader={mlImageLoader} src={v.image_url} alt="" fill sizes="48px" className="object-contain" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-fg">
                {variantLabel(v)}
              </span>
              <span className="block text-sm font-semibold text-accent">
                {formatCLP(v.price)}
              </span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}

/**
 * Entre variantes lo único que cambia suele ser el color, así que ese es el
 * mejor rótulo. Los nombres completos de ML miden 76-90 caracteres y son casi
 * idénticos entre sí, así que no distinguen nada.
 */
function variantLabel(product: VariantLink): string {
  const color = product.specs?.Color;
  if (typeof color === 'string' && color.trim()) return color;
  // En belleza las versiones suelen ser tamaños, y el tamaño va al final del nombre, donde el rótulo se corta:
  // va adelante. Solo ml (no "g"): "5G" en un celular no es un tamaño.
  const ml = product.name.match(/\b\d+(?:[.,]\d+)?\s?ml\b/i)?.[0];
  return ml ? `${ml} · ${product.name}` : product.name;
}
