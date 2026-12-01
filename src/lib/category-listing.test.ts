import { describe, expect, it, vi } from 'vitest';
import type { Product } from '@/lib/types';
import { getAcceptedDomains } from '@/lib/categories';
import {
  CATEGORY_PAGE,
  categoryIntro,
  categoryMetaDescription,
  domainLabel,
  filterByType,
  itemListJsonLd,
  parsePageCount,
  parseSortOrder,
  sortProducts,
  summarizeCategory,
  typeChips,
  typeSlug,
  MIN_TYPE_PAGE,
  indexableTypes,
  isTypeSlug,
  productsOfType,
  typeIsCategory,
  typeMetaDescription,
  typePath,
} from '@/lib/category-listing';

// lib/queries/products usa cache() de React 19 (el que trae Next). El React
// de node_modules que ven los tests no lo tiene: acá no hace falta memoizar.
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  cache: <T,>(fn: T) => fn,
}));

function product(over: Partial<Product>): Product {
  return {
    id: over.slug ?? 'x',
    slug: 'x',
    name: 'Producto',
    brand: 'Marca',
    category: 'audio',
    price: 10000,
    original_price: null,
    image_url: '',
    affiliate_url: '',
    description: '',
    specs: {},
    seller_reputation: 'verde',
    seller_sales_count: 0,
    is_featured: false,
    is_active: true,
    is_hidden: false,
    ml_product_id: null,
    ml_domain_id: 'MLC-HEADPHONES',
    ml_family_id: null,
    seller_id: null,
    rrss_status: 'sin_usar',
    created_at: '2026-01-01T00:00:00Z',
    inactive_reason: null,
    inactive_since: null,
    // Revisado recién: los textos de "hoy" valen solo con precios de hoy (lib/price-freshness).
    price_checked_at: new Date().toISOString(),
    winner_item_id: null,
    link_target_product_id: null,
    link_checked_at: null,
    ...over,
  };
}

const catalog = [
  product({ slug: 'a', brand: 'Xiaomi', price: 20000, original_price: 40000, seller_sales_count: 10 }),
  product({ slug: 'b', brand: 'Sony', price: 5000, original_price: 5500, seller_sales_count: 500 }),
  product({ slug: 'c', brand: 'Xiaomi', price: 90000, original_price: 100000, ml_domain_id: 'MLC-SPEAKERS', seller_sales_count: 50 }),
  product({ slug: 'd', brand: 'JBL', price: 30000, ml_domain_id: 'MLC-RARO', seller_sales_count: 50 }),
  product({ slug: 'e', brand: 'Sony', price: 15000, original_price: 30000, ml_domain_id: null }),
];

describe('parseSortOrder', () => {
  it('acepta los valores conocidos y cae a relevancia', () => {
    expect(parseSortOrder('descuento')).toBe('descuento');
    expect(parseSortOrder(['precio', 'descuento'])).toBe('precio');
    // Un link viejo con el orden por vendedor (sacado el 30-11-2026) cae a relevancia.
    expect(parseSortOrder('vendidos')).toBe('relevancia');
    expect(parseSortOrder('cualquiera')).toBe('relevancia');
    expect(parseSortOrder(undefined)).toBe('relevancia');
  });
});

describe('parsePageCount', () => {
  // 100 productos son tres tandas: 48 + 48 + 4.
  const total = CATEGORY_PAGE * 2 + 4;

  it('sin ?pagina= o con un valor raro es la primera tanda', () => {
    for (const value of [undefined, '', '0', '-1', 'dos', '1.5', '2e1', '99999']) {
      expect(parsePageCount(value, total), String(value)).toBe(1);
    }
  });

  it('acepta las tandas que existen y recorta las que no', () => {
    expect(parsePageCount('2', total)).toBe(2);
    expect(parsePageCount('3', total)).toBe(3);
    expect(parsePageCount('4', total)).toBe(3);
    expect(parsePageCount('9999', total)).toBe(3);
    expect(parsePageCount(['2', '3'], total)).toBe(2);
  });

  it('una categoría chica o vacía tiene una sola tanda', () => {
    expect(parsePageCount('5', CATEGORY_PAGE)).toBe(1);
    expect(parsePageCount('5', 0)).toBe(1);
  });
});

describe('sortProducts', () => {
  it('relevancia conserva el orden del catálogo cuando todos tienen precio de hoy', () => {
    expect(sortProducts(catalog, 'relevancia').map((p) => p.slug)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('relevancia: precio de hoy primero, después referencia, al final sin precio; estable dentro de cada grupo (30-11-2026)', () => {
    const now = Date.parse('2026-11-30T15:00:00Z');
    const mixed = catalog.map((p, i) => ({
      ...p,
      // a: de hace 20 días (referencia); b: hoy; c: nunca; d: de hace 2 horas (hoy); e: de hace 3 días.
      price_checked_at: [new Date(now - 20 * 86_400_000), new Date(now - 3_600_000), null, new Date(now - 2 * 3_600_000), new Date(now - 3 * 86_400_000)][i]?.toISOString() ?? null,
    }));
    expect(sortProducts(mixed, 'relevancia', now).map((p) => p.slug)).toEqual(['b', 'd', 'a', 'e', 'c']);
  });

  it('descuento: mayor primero, sin descuento al final, empates por precio', () => {
    // a y e tienen 50%; e es más barato.
    expect(sortProducts(catalog, 'descuento').map((p) => p.slug)).toEqual(['e', 'a', 'c', 'b', 'd']);
  });

  it('precio: menor primero', () => {
    expect(sortProducts(catalog, 'precio').map((p) => p.slug)).toEqual(['b', 'e', 'a', 'd', 'c']);
  });

  it('no muta la lista original', () => {
    sortProducts(catalog, 'precio');
    expect(catalog[0].slug).toBe('a');
  });
});

describe('tipos', () => {
  it('etiqueta los dominios conocidos y el resto como Otros', () => {
    expect(domainLabel('MLC-HEADPHONES')).toBe('Audífonos');
    expect(domainLabel('MLC-SPEAKERS')).toBe('Parlantes');
    expect(domainLabel('MLC-SMARTWATCHES')).toBe('Smartwatch');
    expect(domainLabel('MLC-RARO')).toBe('Otros');
    expect(domainLabel(null)).toBe('Otros');
    expect(typeSlug('Audífonos')).toBe('audifonos');
  });

  it('todos los dominios que el sitio acepta tienen nombre en castellano', () => {
    // Si falla: al sumar un dominio en lib/categories faltó su nombre en
    // DOMAIN_LABELS (lib/product-types), y sus productos saldrían como 'Otros'.
    const unnamed = getAcceptedDomains().filter((d) => domainLabel(d) === 'Otros');
    expect(unnamed).toEqual([]);
  });

  it('los nombres sirven de filtro: cada uno da un ?tipo= distinto y legible', () => {
    const labels = new Set(getAcceptedDomains().map(domainLabel));
    const slugs = new Set([...labels].map(typeSlug));
    expect(slugs.size).toBe(labels.size);
    for (const slug of slugs) expect(slug, slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(domainLabel('MLC-OVENS')).toBe('Hornos');
    expect(typeSlug(domainLabel('MLC-STABILIZERS_AND_UPS'))).toBe('ups-y-estabilizadores');
  });

  it('arma chips por cantidad, con Otros al final', () => {
    expect(typeChips(catalog)).toEqual([
      { slug: 'audifonos', label: 'Audífonos', count: 2 },
      { slug: 'parlantes', label: 'Parlantes', count: 1 },
      { slug: 'otros', label: 'Otros', count: 2 },
    ]);
  });

  it('no arma chips si hay un solo tipo', () => {
    expect(typeChips(catalog.slice(0, 2))).toEqual([]);
  });

  it('filtra por tipo y un tipo desconocido no filtra', () => {
    expect(filterByType(catalog, 'parlantes').map((p) => p.slug)).toEqual(['c']);
    expect(filterByType(catalog, 'otros').map((p) => p.slug)).toEqual(['d', 'e']);
    expect(filterByType(catalog, 'nada')).toHaveLength(5);
    expect(filterByType(catalog, undefined)).toHaveLength(5);
  });
});

describe('textos', () => {
  it('resume la categoría', () => {
    expect(summarizeCategory(catalog)).toEqual({
      count: 5,
      minPrice: 5000,
      maxPrice: 90000,
      brands: ['Sony', 'Xiaomi', 'JBL'],
      dealCount: 2,
      priceDate: null,
    });
  });

  it('escribe la intro con conteo, marcas, rango y ofertas', () => {
    expect(categoryIntro(summarizeCategory(catalog))).toBe(
      'Comparamos 5 productos de Sony, Xiaomi y JBL; desde $5.000 hasta $90.000. Hoy 2 tienen 20% o más de descuento informado por Mercado Libre.'
    );
  });

  it('maneja singular y sin ofertas', () => {
    const intro = categoryIntro(summarizeCategory([catalog[3]]));
    expect(intro).toBe(
      'Comparamos 1 producto de JBL; a $30.000. Hoy ninguno tiene 20% o más de descuento informado por Mercado Libre.'
    );
    expect(categoryIntro(summarizeCategory([]))).toBe('');
  });

  it('meta description con conteo y rango', () => {
    expect(categoryMetaDescription('Audio', summarizeCategory(catalog))).toBe(
      'Compara 5 productos de audio en Chile, desde $5.000 hasta $90.000. Precios de Mercado Libre, cada uno con la fecha de su revisión.'
    );
  });

  /*
   * Desde el 23-11-2026 Mercado Libre no entrega precios. Con los precios sin
   * revisar hoy, los textos dicen de qué día son y no hablan de "hoy" ni de
   * descuentos; con precios de hace más de 90 días (o sin fecha), no dan cifras.
   */
  describe('con precios que no son de hoy', () => {
    // Revisados el 23-11 a las 13:33 de Chile; se leen el 25-11.
    const NOW = Date.parse('2026-11-25T15:00:00Z');
    const dated = catalog.map((p) => ({ ...p, price_checked_at: '2026-11-23T16:33:00Z' }));

    it('el resumen trae la fecha de la última revisión', () => {
      expect(summarizeCategory(dated, NOW)).toMatchObject({ minPrice: 5000, maxPrice: 90000, priceDate: '23-11-2026' });
      expect(summarizeCategory(catalog.map((p) => ({ ...p, price_checked_at: '2026-11-25T14:00:00Z' })), NOW).priceDate).toBeNull();
    });

    it('la intro dice de cuándo son los precios y dónde está el de hoy', () => {
      const intro = categoryIntro(summarizeCategory(dated, NOW));
      expect(intro).toBe(
        'Comparamos 5 productos de Sony, Xiaomi y JBL; desde $5.000 hasta $90.000 en nuestra última revisión de precios, el 23-11-2026. El precio de hoy de cada uno está en Mercado Libre.'
      );
      expect(intro).not.toMatch(/descuento|Hoy /);
    });

    it('las descripciones para Google llevan la fecha', () => {
      expect(categoryMetaDescription('Audio', summarizeCategory(dated, NOW))).toBe(
        'Compara 5 productos de audio en Chile, desde $5.000 hasta $90.000 el 23-11-2026. Precios de Mercado Libre, cada uno con la fecha de su revisión.'
      );
      expect(typeMetaDescription('Audífonos', summarizeCategory(dated, NOW))).toBe(
        'Audífonos en Chile: 5 productos de Mercado Libre, desde $5.000 hasta $90.000 el 23-11-2026. Cada precio con la fecha de su revisión y su historial.'
      );
    });

    it('sin ningún precio que mostrar (más de 90 días, o sin fecha), no dan cifras', () => {
      const old = catalog.map((p) => ({ ...p, price_checked_at: '2026-08-01T12:00:00Z' }));
      const none = catalog.map((p) => ({ ...p, price_checked_at: null }));
      for (const list of [old, none]) {
        const summary = summarizeCategory(list, NOW);
        expect(summary).toMatchObject({ minPrice: 0, maxPrice: 0 });
        expect(categoryIntro(summary)).toBe(
          'Comparamos 5 productos de Sony, Xiaomi y JBL. El precio de hoy de cada uno está en Mercado Libre.'
        );
        expect(categoryMetaDescription('Audio', summary)).toBe(
          'Compara 5 productos de audio en Chile, con sus especificaciones y su historial de precios en Mercado Libre.'
        );
        expect(typeMetaDescription('Audífonos', summary)).toBe(
          'Audífonos en Chile: 5 productos de Mercado Libre, con sus especificaciones y su historial de precios.'
        );
      }
    });
  });

  it('ItemList JSON-LD válido y sin "<"', () => {
    const json = itemListJsonLd(
      [product({ slug: 'malo', name: 'Audífono </script><script>alert(1)</script>' })],
      'https://ejemplo.cl',
      'Audio'
    );
    expect(json).not.toContain('<');
    const data = JSON.parse(json);
    expect(data['@type']).toBe('ItemList');
    expect(data.itemListElement[0]).toMatchObject({
      '@type': 'ListItem',
      position: 1,
      url: 'https://ejemplo.cl/producto/malo',
      name: 'Audífono </script><script>alert(1)</script>',
    });
  });

  it('ItemList lleva la primera tanda y el total de la categoría', () => {
    const many = Array.from({ length: CATEGORY_PAGE + 20 }, (_, i) => product({ slug: `p${i}` }));
    const data = JSON.parse(itemListJsonLd(many, 'https://ejemplo.cl', 'Audio'));
    expect(data.numberOfItems).toBe(CATEGORY_PAGE + 20);
    expect(data.itemListElement).toHaveLength(CATEGORY_PAGE);
    expect(data.itemListElement[0]).toMatchObject({ position: 1, url: 'https://ejemplo.cl/producto/p0' });
    expect(data.itemListElement[CATEGORY_PAGE - 1].position).toBe(CATEGORY_PAGE);
  });
});

describe('páginas por tipo', () => {
  const many = (n: number, domain: string, prefix: string) =>
    Array.from({ length: n }, (_, i) => product({ slug: `${prefix}${i}`, ml_domain_id: domain, price: 10000 + i * 1000 }));
  const audio = { slug: 'audio', name: 'Audio' };
  // 6 audífonos, 5 parlantes y 7 sin tipo conocido.
  const products = [...many(6, 'MLC-HEADPHONES', 'h'), ...many(5, 'MLC-SPEAKERS', 's'), ...many(7, 'MLC-RARO', 'o')];

  it('la dirección de un tipo cuelga de su categoría', () => {
    expect(typePath('audio', 'audifonos')).toBe('/categoria/audio/audifonos');
  });

  it('se indexan los tipos con 6 productos o más, nunca "Otros"', () => {
    expect(MIN_TYPE_PAGE).toBe(6);
    expect(indexableTypes(products, audio)).toEqual([{ slug: 'audifonos', label: 'Audífonos', count: 6 }]);
  });

  it('no se indexa el tipo que se llama como su categoría, ni los de una categoría de un solo tipo', () => {
    const celulares = { slug: 'celulares', name: 'Celulares' };
    const phones = [...many(8, 'MLC-CELLPHONES', 'c'), ...many(6, 'MLC-TELEPHONES', 't')];
    expect(typeIsCategory({ slug: 'celulares', label: 'Celulares' }, celulares)).toBe(true);
    expect(indexableTypes(phones, celulares).map((t) => t.slug)).toEqual(['telefonos-fijos']);
    expect(indexableTypes(many(9, 'MLC-HEADPHONES', 'h'), audio)).toEqual([]);
  });

  it('los productos de un tipo, sin caer a todos si no hay', () => {
    expect(productsOfType(products, 'parlantes')).toHaveLength(5);
    expect(productsOfType(products, 'televisores')).toEqual([]);
  });

  it('reconoce las direcciones de tipos conocidos aunque hoy no tengan productos', () => {
    expect(isTypeSlug('televisores')).toBe(true);
    expect(isTypeSlug('otros')).toBe(true);
    expect(isTypeSlug('inventado')).toBe(false);
  });

  it('meta description con el nombre del tipo, conteo y rango', () => {
    expect(typeMetaDescription('Audífonos', summarizeCategory(productsOfType(products, 'audifonos')))).toBe(
      'Audífonos en Chile: 6 productos de Mercado Libre, desde $10.000 hasta $15.000. Cada precio con la fecha de su revisión y su historial.',
    );
  });
});
