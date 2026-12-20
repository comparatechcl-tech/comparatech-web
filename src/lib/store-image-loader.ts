/**
 * Loader de next/image para las fotos de las fichas de tienda (/tiendas).
 *
 * Como con Mercado Libre (lib/ml-image-loader), el navegador pide la foto
 * directo a la marca en un tamaño chico, y este servidor no procesa nada. El
 * original pesa 400 a 700 KB; así queda en 8 a 30 KB (Samsung, medido el
 * 20-12-2026). Una dirección de otro servidor se deja tal cual (la política de
 * seguridad del sitio la bloquearía).
 *
 * Sin imports: lo usa un componente de cliente.
 */
export default function storeImageLoader({ src, width }: { src: string; width: number }): string {
  const base = src.split('?')[0];
  if (src.startsWith('https://images.samsung.com/')) return `${base}?${width <= 330 ? '$330_264_JPG$' : '$684_547_JPG$'}`;
  if (/^https:\/\/i0[25]\.appmifile\.com\//.test(src)) {
    const side = width <= 330 ? 330 : 640;
    return `${base}?thumb=1&w=${side}&h=${side}`;
  }
  return src;
}
