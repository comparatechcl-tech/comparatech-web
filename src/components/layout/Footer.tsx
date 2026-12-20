import Link from 'next/link';
// prefetch={false} en todos: cada página precargaba las 12 rutas del menú y del pie (auditoría del 30-11-2026).
import { Send } from 'lucide-react';
import { CategoryInfo } from '@/lib/types';
import { GUIDES, guidePath } from '@/lib/guides';
import { SocialLinks } from '@/components/brand/SocialLinks';
import { Logo } from '@/components/brand/Logo';

/**
 * Canal de Telegram, si está configurado. Solo se acepta un https:// para
 * que una variable mal cargada no termine como link roto o raro en todas
 * las páginas.
 */
function telegramUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_TELEGRAM_URL?.trim();
  if (!raw) return null;
  try {
    return new URL(raw).protocol === 'https:' ? raw : null;
  } catch {
    return null;
  }
}

export function Footer({ categories, showStores = false }: { categories: CategoryInfo[]; showStores?: boolean }) {
  const telegram = telegramUrl();

  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto max-w-6xl px-4 py-10 text-sm text-muted">
        <div className="grid gap-8 md:grid-cols-4">
          <div>
            <p className="flex items-center gap-2 font-heading text-lg font-extrabold text-fg">
              <Logo size={26} className="text-fg" />
              <span>
                Compara<span className="text-accent">Tech</span>
              </span>
            </p>
            <p className="mt-1 text-xs font-medium uppercase tracking-wide text-accent">
              Compara · Elige · Ahorra
            </p>
            <p className="mt-3 max-w-xs">
              {/* Belleza se nombra cuando ya está en el menú (3 productos o más), igual que la lista de abajo. */}
              Comparamos precios de{' '}
              {categories.some((c) => c.slug === 'belleza') ? 'tecnología, hogar y belleza' : 'tecnología y hogar'} en
              Chile para que elijas mejor, sin vueltas.
            </p>
            <SocialLinks className="mt-4" />
            {telegram && (
              <a
                href={telegram}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-4 inline-flex items-center gap-2 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-xs font-medium text-accent transition hover:bg-accent/15"
              >
                <Send size={14} /> Recibe ofertas en Telegram
              </a>
            )}
          </div>

          <div>
            <p className="mb-2 font-medium text-fg">Categorías</p>
            <ul className="space-y-1">
              {categories.map((c) => (
                <li key={c.slug}>
                  <Link prefetch={false} href={`/categoria/${c.slug}`} className="transition hover:text-accent">
                    {c.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <p className="mb-2 font-medium text-fg">Guías</p>
            <ul className="space-y-1">
              {GUIDES.map((g) => (
                <li key={g.slug}>
                  <Link prefetch={false} href={guidePath(g.slug)} className="transition hover:text-accent">
                    {g.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <p className="mb-2 font-medium text-fg">Sitio</p>
            <ul className="space-y-1">
              <li>
                <Link prefetch={false} href="/black-friday" className="transition hover:text-accent">
                  Black Friday
                </Link>
              </li>
              <li>
                <Link prefetch={false} href="/historial-de-precios" className="transition hover:text-accent">
                  Historial de precios
                </Link>
              </li>
              {showStores && (
                <li>
                  <Link prefetch={false} href="/tiendas" className="transition hover:text-accent">
                    Tiendas oficiales
                  </Link>
                </li>
              )}
              <li>
                <Link prefetch={false} href="/comparador" className="transition hover:text-accent">
                  Comparador
                </Link>
              </li>
              <li>
                <Link prefetch={false} href="/buscar" className="transition hover:text-accent">
                  Buscar
                </Link>
              </li>
              <li>
                <Link prefetch={false} href="/nosotros" className="transition hover:text-accent">
                  Nosotros
                </Link>
              </li>
              <li>
                <Link prefetch={false} href="/como-funciona" className="transition hover:text-accent">
                  Cómo funciona
                </Link>
              </li>
              <li>
                <Link prefetch={false} href="/contacto" className="transition hover:text-accent">
                  Contacto
                </Link>
              </li>
              <li>
                <Link prefetch={false} href="/privacidad" className="transition hover:text-accent">
                  Privacidad
                </Link>
              </li>
              <li>
                <Link prefetch={false} href="/terminos" className="transition hover:text-accent">
                  Términos
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <p className="mt-8 border-t border-border pt-6 text-xs leading-relaxed text-muted">
          Los precios y la disponibilidad son responsabilidad de cada vendedor
          {showStores ? ' o tienda' : ' en Mercado Libre'} y pueden cambiar en cualquier momento.
        </p>
        <div className="mt-4 flex flex-col gap-1 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} ComparaTech. Todos los derechos reservados.</p>
          <p>Datos de Mercado Libre{showStores ? ' y de cada tienda' : ''} · Los precios pueden variar</p>
        </div>
      </div>
    </footer>
  );
}
