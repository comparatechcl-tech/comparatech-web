import { describe, expect, it } from 'vitest';
import type { FeedProduct } from '@/lib/awin-feed';
import {
  catalogAffiliateLink,
  catalogKind,
  foldCatalogMarks,
  isCatalogCandidate,
  isStorePhotoUrl,
  parseCatalogTarget,
  selectCatalogStories,
  type CatalogFeed,
} from './store-catalog';

/**
 * Historias de tiendas (/admin/historias/tiendas): qué productos del
 * catálogo de Samsung y Xiaomi se ofrecen y en qué orden, y cómo se leen las
 * marcas de "Subida en".
 */

const SAMSUNG_IMG = 'https://images.samsung.com/is/image/samsung/p6pim/cl/x/gallery/foto?$ORIGIN_PNG$';
const XIAOMI_IMG = 'https://i02.appmifile.com/760_operatorx/foto.png';

let seq = 0;
function samsung(name: string, price: number, extra: Partial<FeedProduct> = {}): FeedProduct {
  seq++;
  return {
    store: 'samsung',
    merchantId: `SM-${seq}/ZS`,
    name,
    price,
    oldPrice: null,
    inStock: true,
    url: `https://www.samsung.com/cl/smartphones/producto-${seq}/`,
    sku: null,
    image: SAMSUNG_IMG,
    category: null,
    ...extra,
  };
}
function xiaomi(name: string, price: number, extra: Partial<FeedProduct> = {}): FeedProduct {
  seq++;
  return {
    store: 'xiaomi',
    merchantId: String(70000 + seq),
    name,
    price,
    oldPrice: null,
    inStock: true,
    url: `https://www.mi.com/cl/product/modelo-${seq}/`,
    sku: String(4223700000 + seq),
    image: XIAOMI_IMG,
    category: 'Mobile Phones',
    ...extra,
  };
}
const feed = (store: 'samsung' | 'xiaomi', products: FeedProduct[]): CatalogFeed => ({ store, products, readAt: 1_000 });

describe('isStorePhotoUrl', () => {
  it('acepta solo https de los servidores de fotos de cada marca', () => {
    expect(isStorePhotoUrl(SAMSUNG_IMG)).toBe(true);
    expect(isStorePhotoUrl(XIAOMI_IMG)).toBe(true);
    expect(isStorePhotoUrl('https://i05.appmifile.com/a.png')).toBe(true);
    expect(isStorePhotoUrl('http://images.samsung.com/a.png')).toBe(false);
    expect(isStorePhotoUrl('https://images.samsung.com.evil.cl/a.png')).toBe(false);
    expect(isStorePhotoUrl('https://user:x@images.samsung.com/a.png')).toBe(false);
    expect(isStorePhotoUrl('https://images.samsung.com:8443/a.png')).toBe(false);
    expect(isStorePhotoUrl('https://169.254.169.254/latest')).toBe(false);
    expect(isStorePhotoUrl(null)).toBe(false);
  });
});

describe('isCatalogCandidate', () => {
  it('deja celulares, teles y electrodomésticos a la venta, con foto y de $10.000 o más', () => {
    expect(isCatalogCandidate(samsung('Galaxy S25 256GB - azul', 1_069_990))).toBe(true);
    expect(isCatalogCandidate(samsung('Refrigerador Side By Side - black', 749_990, { url: 'https://www.samsung.com/cl/refrigerators/side-by-side/x/' }))).toBe(true);
    expect(isCatalogCandidate(xiaomi('Xiaomi TV A 55 2026 55"', 329_990, { category: 'Televisions' }))).toBe(true);
  });
  it('saca lo agotado, lo barato y lo que no tiene foto permitida', () => {
    expect(isCatalogCandidate(samsung('Galaxy A17 - gris', 259_990, { inStock: false }))).toBe(false);
    expect(isCatalogCandidate(xiaomi('REDMI Buds 8 Active Negro', 9_990))).toBe(false);
    expect(isCatalogCandidate(samsung('Galaxy A17 - gris', 259_990, { image: null }))).toBe(false);
    expect(isCatalogCandidate(samsung('Galaxy A17 - gris', 259_990, { image: 'https://otro.cl/a.png' }))).toBe(false);
  });
  it('saca accesorios, repuestos, piezas del aire acondicionado y combos', () => {
    expect(isCatalogCandidate(samsung('Unidad Exterior Inverter, Frio & Calor, para 2 UI, Multisplit - white', 769_990))).toBe(false);
    expect(isCatalogCandidate(samsung('Carcasa Clear para Galaxy Z Flip7 - transparent', 29_990))).toBe(false);
    expect(isCatalogCandidate(samsung('Sport Band para Galaxy Watch9 | Watch8 - black', 49_990))).toBe(false);
    expect(isCatalogCandidate(samsung('Cargador Inalámbrico 3 en 1 - negro', 119_990))).toBe(false);
    expect(isCatalogCandidate(samsung('Algo de accesorios', 49_990, { url: 'https://www.samsung.com/cl/mobile-accessories/algo/' }))).toBe(false);
    expect(isCatalogCandidate(samsung('55" Mini LED M75H Smart TV (2026) + Soundbar HW-B400F 2.0 ch (2025) - negro', 775_980))).toBe(false);
    expect(isCatalogCandidate(xiaomi('Xiaomi Robot Vacuum X20 Max Anti-tangle hair-cutting Brush', 17_990, { category: 'Cleaning' }))).toBe(false);
    expect(isCatalogCandidate(xiaomi('Xiaomi Air Fryer Essential 6L EU Blanco', 69_990, { category: 'Cooking' }))).toBe(false);
    expect(isCatalogCandidate(xiaomi('Mijia Compact Portable Electric Air Compressor', 34_990, { category: 'Car Accessories' }))).toBe(false);
    expect(isCatalogCandidate(xiaomi('Xiaomi Electric Scooter 6 Negro', 429_990, { category: 'Car Accessories' }))).toBe(true);
  });
  it('"12 GB + 512 GB" no es un combo', () => {
    expect(isCatalogCandidate(xiaomi('Xiaomi 17T Pro Negro 12 GB + 512 GB', 829_990))).toBe(true);
    expect(isCatalogCandidate(xiaomi('Xiaomi 17 Ultra Negro 16 GB +1 TB', 1_599_990))).toBe(true);
  });
});

describe('catalogKind', () => {
  it('distingue el tipo aunque el nombre parta con la marca', () => {
    expect(catalogKind('Galaxy S25 256GB - azul')).toBe('celular');
    expect(catalogKind('Xiaomi 17T Pro Negro 12 GB + 512 GB')).toBe('celular');
    expect(catalogKind('Samsung Galaxy Watch9, Crema, 40 mm, Bluetooth')).toBe('reloj');
    expect(catalogKind('Galaxy Buds4 Pro - oro rosa')).toBe('audifonos');
    expect(catalogKind('Galaxy Tab S11 - gris')).toBe('tablet');
    expect(catalogKind('Xiaomi TV Stick 4K (2nd Gen)')).toBe('tv-stick');
    expect(catalogKind('65" Neo QLED QN70H 4K Samsung Vision AI Smart TV (2026) - negro')).toBe('tele');
    expect(catalogKind('27" Odyssey G5 G50F QHD 180Hz Monitor Gamer - negro')).toBe('monitor');
  });
});

describe('selectCatalogStories', () => {
  it('ordena por comisión y alterna las tiendas mientras las dos tengan', () => {
    const picks = selectCatalogStories(
      [
        feed('samsung', [samsung('Galaxy S26 Ultra 256GB - negro', 1_619_990), samsung('65" Neo QLED QN70H Smart TV - negro', 999_990), samsung('Galaxy Tab S11 - gris', 1_299_991)]),
        feed('xiaomi', [xiaomi('Xiaomi 17 Ultra Negro 16 GB+512 GB', 1_399_990), xiaomi('Xiaomi TV A 65 2026 65"', 449_990, { category: 'Televisions' })]),
      ],
      new Set()
    );
    expect(picks.map((p) => [p.item.store, p.item.name])).toEqual([
      ['samsung', 'Galaxy S26 Ultra 256GB - negro'],
      ['xiaomi', 'Xiaomi 17 Ultra Negro 16 GB+512 GB'],
      ['samsung', 'Galaxy Tab S11 - gris'],
      ['xiaomi', 'Xiaomi TV A 65 2026 65"'],
      ['samsung', '65" Neo QLED QN70H Smart TV - negro'],
    ]);
    // Samsung paga 3,3% y Xiaomi 3%.
    expect(picks[0].commission).toBe(Math.round(1_619_990 * 0.033));
    expect(picks[1].commission).toBe(Math.round(1_399_990 * 0.03));
  });

  it('empieza la tienda cuyo primer producto deja más comisión', () => {
    const picks = selectCatalogStories(
      [feed('samsung', [samsung('Galaxy A17 - gris', 259_990)]), feed('xiaomi', [xiaomi('Xiaomi 17 Ultra Negro 16 GB+512 GB', 1_399_990)])],
      new Set()
    );
    expect(picks.map((p) => p.item.store)).toEqual(['xiaomi', 'samsung']);
  });

  it('a lo más dos del mismo tipo, y sigue con la otra tienda cuando una se acaba', () => {
    const picks = selectCatalogStories(
      [
        feed('samsung', [
          samsung('Galaxy S26 Ultra - negro', 1_600_000),
          samsung('Galaxy S26+ - negro', 1_400_000),
          samsung('Galaxy S26 - negro', 1_200_000),
          samsung('Galaxy Tab S11 - gris', 1_000_000),
        ]),
        feed('xiaomi', [xiaomi('Xiaomi 17 Negro 12GB + 256GB', 899_990)]),
      ],
      new Set()
    );
    expect(picks.map((p) => p.item.name)).toEqual(['Galaxy S26 Ultra - negro', 'Xiaomi 17 Negro 12GB + 256GB', 'Galaxy Tab S11 - gris']);
  });

  it('uno por modelo: el más barato de sus colores (Samsung) o de su ficha (Xiaomi)', () => {
    const page = 'https://www.mi.com/cl/product/poco-f9-pro/';
    const picks = selectCatalogStories(
      [
        feed('samsung', [samsung('Galaxy S25 256GB - azul', 1_069_990), samsung('Galaxy S25 256GB - negro', 999_990)]),
        feed('xiaomi', [
          xiaomi('POCO F9 Pro Negro 12GB RAM 512GB ROM', 899_990, { url: page }),
          xiaomi('POCO F9 Pro Blanco 12GB RAM 256GB ROM', 849_990, { url: page }),
        ]),
      ],
      new Set()
    );
    expect(picks.map((p) => p.item.name).sort()).toEqual(['Galaxy S25 256GB - negro', 'POCO F9 Pro Blanco 12GB RAM 256GB ROM']);
  });

  it('no ofrece un modelo que se subió hace poco, aunque se haya subido otro color', () => {
    const azul = samsung('Galaxy S25 256GB - azul', 1_069_990);
    const negro = samsung('Galaxy S25 256GB - negro', 1_069_990, { inStock: false });
    const tab = samsung('Galaxy Tab S11 - gris', 1_299_991);
    const picks = selectCatalogStories([feed('samsung', [azul, negro, tab])], new Set([`samsung:${negro.merchantId}`]));
    expect(picks.map((p) => p.item.name)).toEqual(['Galaxy Tab S11 - gris']);
  });

  it('respeta el máximo y guarda la hora de lectura del catálogo', () => {
    const many = Array.from({ length: 30 }, (_, i) => samsung(`Producto raro ${i} modelo${i}`, 100_000 + i));
    const picks = selectCatalogStories([feed('samsung', many)], new Set(), { perKind: 99 });
    expect(picks).toHaveLength(10);
    expect(picks.every((p) => p.readAt === 1_000)).toBe(true);
  });
});

describe('catalogAffiliateLink', () => {
  it('arma el link de Awin a la ficha exacta (con la versión en Xiaomi)', () => {
    const link = new URL(catalogAffiliateLink({ store: 'xiaomi', url: 'https://www.mi.com/cl/product/redmi-a7-pro/', sku: '4223732848' })!);
    expect(link.hostname).toBe('www.awin1.com');
    expect(link.searchParams.get('awinmid')).toBe('127169');
    expect(link.searchParams.get('ued')).toBe('https://www.mi.com/cl/product/redmi-a7-pro/?skupanel=1&gid=4223732848');
  });
});

describe('marcas', () => {
  it('lee "tienda:código" y rechaza lo que no es', () => {
    expect(parseCatalogTarget('samsung:AJ050TXJ2KH/EA')).toEqual({ store: 'samsung', merchantId: 'AJ050TXJ2KH/EA' });
    expect(parseCatalogTarget('paris:123')).toBeNull();
    expect(parseCatalogTarget('xiaomi:../../x')).toBeNull();
    expect(parseCatalogTarget('00000000-0000-4000-8000-000000000001')).toBeNull();
  });
  it('por red manda la última fila; lo deshecho en todas las redes no queda', () => {
    const marks = foldCatalogMarks([
      { at: '2026-12-17T10:00:00Z', target: 'xiaomi:78524', after: { red: 'instagram', estado: 'subida', precio: 149990, nombre: 'REDMI A7 Pro' } },
      { at: '2026-12-17T11:00:00Z', target: 'xiaomi:78524', after: { red: 'tiktok', estado: 'subida' } },
      { at: '2026-12-17T12:00:00Z', target: 'xiaomi:78524', after: { red: 'tiktok', estado: 'deshecha' } },
      { at: '2026-12-17T09:00:00Z', target: 'samsung:A1/ZS', after: { red: 'instagram', estado: 'subida' } },
      { at: '2026-12-17T09:30:00Z', target: 'samsung:A1/ZS', after: { red: 'instagram', estado: 'deshecha' } },
      { at: '2026-12-17T09:30:00Z', target: 'otra-cosa', after: { red: 'instagram', estado: 'subida' } },
    ]);
    expect([...marks.keys()]).toEqual(['xiaomi:78524']);
    expect(marks.get('xiaomi:78524')).toEqual({
      networks: { instagram: { at: '2026-12-17T10:00:00Z', price: 149990 } },
      name: 'REDMI A7 Pro',
    });
  });
});

describe('tecnología primero (17-12-2026)', () => {
  it('no ofrece aires acondicionados ni lo que pasa de $2.500.000', () => {
    expect(isCatalogCandidate(samsung('Aire Acondicionado WindFree 12.000 BTU', 899_990))).toBe(false);
    expect(isCatalogCandidate(samsung('Neo QLED 8K 85" Smart TV', 6_499_990))).toBe(false);
    expect(isCatalogCandidate(samsung('Galaxy S26 Ultra 512 GB', 2_309_990))).toBe(true);
  });

  it('los electrodomésticos van después de la tecnología aunque dejen más comisión', () => {
    const fridge = samsung('Refrigerador French Door 646 L', 2_199_990);
    const phone = samsung('Galaxy A57 5G 256 GB', 399_990);
    const feeds: CatalogFeed[] = [{ store: 'samsung', readAt: Date.parse('2026-12-17T12:00:00.000Z'), products: [fridge, phone] }];
    expect(selectCatalogStories(feeds, new Set()).map((p) => p.item.name)).toEqual([phone.name, fridge.name]);
  });
});
