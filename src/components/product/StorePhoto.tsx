'use client';

// De cliente porque <Image loader={...}> recibe una función (ver ProductCard).
import Image from 'next/image';
import storeImageLoader from '@/lib/store-image-loader';

/** La foto de una ficha de tienda (/tiendas), pedida directo a la marca. */
export function StorePhoto({ src, alt, sizes, priority = false }: { src: string; alt: string; sizes: string; priority?: boolean }) {
  return <Image loader={storeImageLoader} src={src} alt={alt} fill sizes={sizes} priority={priority} className="object-contain p-2" />;
}
