import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import { ThemeProvider } from 'next-themes';
import { Analytics } from '@vercel/analytics/next';
import './globals.css';
import { Header } from '@/components/layout/Header';
import { Footer } from '@/components/layout/Footer';
import { HideOnAdmin } from '@/components/layout/HideOnAdmin';
import { SITE_URL } from '@/lib/site';
import { isVercel } from '@/lib/runtime-env';
import { CONTACT_EMAIL } from '@/lib/contact';
import { getSiteCategories } from '@/lib/queries/site-categories';
import { hasStorePages } from '@/lib/queries/store-pages';
import { getDeals } from '@/lib/queries/products';
import { UtmCapture } from '@/components/analytics/UtmCapture';
import { ClarityTag } from '@/components/analytics/ClarityTag';
import { SOCIAL_LINKS } from '@/components/brand/SocialLinks';

/**
 * Le dice a Google que estas cuentas son las oficiales de ComparaTech, para
 * que aparezcan asociadas a la marca en los resultados de búsqueda.
 */
const ORGANIZATION_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'ComparaTech',
  url: SITE_URL,
  logo: `${SITE_URL}/brand/perfil-1080.png`,
  sameAs: SOCIAL_LINKS.map((s) => s.href),
  // Quién responde y por dónde (SEO etapa 2): el mismo correo de /contacto.
  email: CONTACT_EMAIL,
  contactPoint: {
    '@type': 'ContactPoint',
    contactType: 'customer service',
    email: CONTACT_EMAIL,
    url: `${SITE_URL}/contacto`,
    availableLanguage: 'es',
  },
}).replace(/</g, '\\u003c');

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

/** El color de la barra del navegador en el teléfono: el fondo oscuro del sitio. */
export const viewport: Viewport = {
  themeColor: '#070B14',
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  // Sin esto Google muestra "comparatech.cl" en vez del nombre (también va en el WebSite de la portada).
  applicationName: 'ComparaTech',
  // El manifiesto es una ruta (app/manifest.webmanifest) para que el admin pueda usar el suyo.
  manifest: '/manifest.webmanifest',
  title: {
    default: 'ComparaTech — Compara precios de tecnología en Chile',
    template: '%s | ComparaTech',
  },
  description:
    'Compara precios de celulares, notebooks, electrónica, hogar y belleza en Chile antes de comprar en Mercado Libre.',
  openGraph: {
    type: 'website',
    locale: 'es_CL',
    siteName: 'ComparaTech',
    images: [{ url: '/og-image.png', width: 1200, height: 630 }],
  },
  twitter: { card: 'summary_large_image', images: ['/og-image.png'] },
  // Bing Webmaster Tools: comprueba que el sitio es del dueño (30-11-2026). No es un secreto.
  verification: { other: { 'msvalidate.01': '24DA6BCE138B3FF11A6F96322E8F4238' } },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // El contador de ofertas del menú sale del mismo catálogo en caché que las
  // categorías. Si esa lectura falla, el menú se muestra igual, sin número.
  const [categories, dealsCount, showStores] = await Promise.all([
    getSiteCategories(),
    getDeals()
      .then((deals) => deals.length)
      .catch(() => 0),
    hasStorePages(),
  ]);

  return (
    <html lang="es-CL" className={inter.variable} suppressHydrationWarning>
      <body className="flex min-h-screen flex-col font-body">
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ORGANIZATION_JSON_LD }} />
        <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
          <div
            aria-hidden
            className="pointer-events-none fixed inset-0 -z-10 opacity-40 transition-opacity duration-200 dark:opacity-100"
            style={{
              background:
                'radial-gradient(38% 32% at 12% 0%, rgba(8,126,255,0.16) 0%, rgba(8,126,255,0) 60%), ' +
                'radial-gradient(30% 28% at 92% 18%, rgba(0,212,255,0.12) 0%, rgba(0,212,255,0) 60%), ' +
                'radial-gradient(35% 30% at 15% 92%, rgba(8,126,255,0.10) 0%, rgba(8,126,255,0) 60%), ' +
                'radial-gradient(32% 30% at 100% 85%, rgba(0,212,255,0.10) 0%, rgba(0,212,255,0) 60%)',
            }}
          />
          <HideOnAdmin>
            <Header categories={categories} dealsCount={dealsCount} />
          </HideOnAdmin>
          <main className="flex-1">{children}</main>
          <HideOnAdmin>
            <Footer categories={categories} showStores={showStores} />
          </HideOnAdmin>
        </ThemeProvider>
        {/* Visitas agregadas de Vercel (sin cookies) y el origen de la visita
            para los clics a Mercado Libre. Ver /privacidad. Vercel Analytics
            solo existe en Vercel: en Railway su script daría 404. */}
        {isVercel() && <Analytics />}
        <UtmCapture />
        <ClarityTag />
      </body>
    </html>
  );
}
