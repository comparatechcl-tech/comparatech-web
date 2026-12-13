import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { adminIdentity } from '@/lib/admin-auth';
import { readPendingHolds } from '@/lib/reviewer-holds-db';
import { mlProductUrl } from '@/lib/ml-urls';
import { HoldList, type HoldItem } from './HoldList';

export const dynamic = 'force-dynamic';

/**
 * Lo que mandaron los revisores externos por la API y no se aplicó solo
 * (lib/reviewer-guard, desde el 07-12-2026): un "ya no se vende" de algo que
 * está a la venta, o un precio que cambió 40% o más. El dueño abre la ficha
 * y confirma o descarta. Solo admin.
 */
export default async function RetenidosPage() {
  const who = await adminIdentity();
  if (who?.role !== 'admin') redirect('/admin/precios');
  const admin = getSupabaseAdmin();
  if (!admin) return <main className="mx-auto max-w-4xl px-4 py-8 text-sm text-red-400">Supabase admin no configurado.</main>;

  const { holds, error } = await readPendingHolds(admin, Date.now());
  const items: HoldItem[] = holds.map((h) => ({
    id: h.id,
    productId: h.productId,
    at: h.at,
    actor: h.actor,
    kind: h.kind,
    price: h.price,
    listPrice: h.listPrice,
    reason: h.reason,
    name: h.product.name,
    brand: h.product.brand,
    image: h.product.image_url,
    storedPrice: h.product.price,
    storedList: h.product.original_price,
    checkedAt: h.product.price_checked_at,
    mlUrl: h.product.ml_product_id ? mlProductUrl(h.product.ml_product_id) : null,
  }));
  const pauses = items.filter((i) => i.kind === 'ya_no_se_vende').length;

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:py-10">
      <h1 className="font-heading text-2xl font-bold text-fg">Precios de hoy: retenidos de los revisores</h1>
      <p className="mt-3 text-sm text-muted">
        Esto llegó del sistema de los revisores y no se aplicó solo, porque una persona tiene que mirarlo: un producto
        que dicen que <strong className="text-fg">ya no se vende</strong> (sigue a la venta mientras no lo confirmes), o
        un precio que <strong className="text-fg">cambió 40% o más</strong>. Abre la ficha con{' '}
        <strong className="text-fg">Ver en Mercado Libre</strong> y toca <strong className="text-fg">Confirmar</strong> si
        es así, o <strong className="text-fg">Descartar</strong> si no. Si en la ficha ves otro precio, toca{' '}
        <strong className="text-fg">Corregir</strong> y escribe el tuyo. Lo que no toques se borra solo en 7 días, o
        cuando alguien guarde un precio más nuevo de ese producto.
      </p>
      <p className="mt-2 text-sm text-muted">
        {items.length === 0
          ? 'No hay nada retenido.'
          : `${items.length} por mirar: ${pauses} "ya no se vende" y ${items.length - pauses} precios con un cambio grande.`}
      </p>
      {error && <p className="mt-3 text-sm text-red-400">No se pudo leer todo: {error}</p>}
      <HoldList items={items} />
      <p className="mt-6">
        <Link href="/admin/precios" className="text-sm font-medium text-accent hover:underline">
          Volver a Precios de hoy
        </Link>
      </p>
    </main>
  );
}
