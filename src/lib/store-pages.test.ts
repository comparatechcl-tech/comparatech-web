import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { FeedProduct } from './awin-feed';
import { STORE_PHOTO_HOSTS } from './social/store-catalog';
import storeImageLoader from './store-image-loader';
import { parseStoreClickBody, storeClickPayload } from './store-clicks';
import {
  buildStorePages,
  isPageCandidate,
  isPageOnSale,
  listedPages,
  pagesForCategory,
  samsungName,
  searchStorePages,
  storePageLink,
  storePagesSignature,
  storePageSlug,
  xiaomiLabel,
  xiaomiModel,
  type StorePage,
} from './store-pages';

const NOW = new Date('2026-12-20T15:00:00Z');
const later = (days: number) => new Date(NOW.getTime() + days * 86_400_000);

const samsung = (name: string, price: number, path: string, extra: Partial<FeedProduct> = {}): FeedProduct => ({
  store: 'samsung',
  merchantId: `SM-${name}-${path}`.slice(0, 60),
  name,
  price,
  oldPrice: null,
  inStock: true,
  url: `https://www.samsung.com/cl/${path}/`,
  sku: null,
  image: `https://images.samsung.com/is/image/${encodeURIComponent(path)}?$ORIGIN_PNG$`,
  category: null,
  ...extra,
});
const xiaomi = (name: string, price: number, slug: string, sku: string, extra: Partial<FeedProduct> = {}): FeedProduct => ({
  store: 'xiaomi',
  merchantId: sku,
  name,
  price,
  oldPrice: null,
  inStock: true,
  url: `https://www.mi.com/cl/product/${slug}/`,
  sku,
  image: `https://i02.appmifile.com/${sku}.png`,
  category: 'Mobile Phones',
  ...extra,
});
const build = (feed: FeedProduct[], previous: StorePage[] = [], now = NOW, linked = new Map<string, string>()) =>
  buildStorePages({ store: feed[0]?.store === 'xiaomi' ? 'xiaomi' : 'samsung', feed, previous, linked, now });

describe('nombres reales de los catálogos (20-12-2026)', () => {
  const name = (n: string, path = 'x') => samsungName({ name: n, url: `https://www.samsung.com/cl/${path}/` });
  it('Samsung: las cuatro maneras de escribirlos', () => {
    expect(name('Galaxy A27 5G - awesome blue', 'smartphones/galaxy-a/galaxy-a27-5g-blue-256gb-sm-a276bzbqltl')).toEqual({ model: 'Samsung Galaxy A27 5G', label: '256 GB · Azul' });
    expect(name('Samsung Galaxy S26 Ultra 1TB in Azul Cielo (Unlocked)(SM-S948BLBULTL)')).toEqual({ model: 'Samsung Galaxy S26 Ultra', label: '1 TB · Azul Cielo' });
    expect(name('Samsung Galaxy Watch9, Crema, 40 mm, Bluetooth')).toEqual({ model: 'Samsung Galaxy Watch9', label: '40 mm · Bluetooth · Crema' });
    expect(name('Galaxy Watch8 (Bluetooth, 40 mm) - grafito')).toEqual({ model: 'Samsung Galaxy Watch8', label: 'Bluetooth · 40 mm · Grafito' });
    expect(name('Galaxy S25 (Exclusivo en Samsung.com) 256GB - negro azulado')).toEqual({ model: 'Samsung Galaxy S25', label: '256 GB · Negro azulado' });
    expect(name('Samsung Galaxy Tab S12+, Gris, 256 GB')).toEqual({ model: 'Samsung Galaxy Tab S12+', label: '256 GB · Gris' });
  });
  it('Samsung: el 5G, el año y el "+" son del modelo', () => {
    expect(name('Galaxy A07 (5G) - negro').model).toBe('Samsung Galaxy A07 5G');
    expect(name('Galaxy A07 - negro').model).toBe('Samsung Galaxy A07');
    expect(name('Galaxy Tab A11+ - gris').model).toBe('Samsung Galaxy Tab A11+');
    expect(name('55" Mini LED M80H 4K Samsung Vision AI Smart TV (2026) - negro').model).toBe('Samsung 55" Mini LED M80H 4K Vision AI Smart TV (2026)');
    expect(name("Galaxy Book 6 (14'', Ultra 5, 16GB), Copilot+ PC - gris")).toEqual({ model: 'Samsung Galaxy Book6', label: '14" · Ultra 5 · 16 GB · Gris' });
  });
  it('Xiaomi: lo que comparten las versiones, sin color ni capacidad', () => {
    expect(xiaomiModel(['REDMI A7 Pro Negro 4G RAM 128G ROM', 'REDMI A7 Pro Azul Bruma 4G RAM 128G ROM'])).toBe('REDMI A7 Pro');
    expect(xiaomiModel(['REDMI 17 5G Negro Negro 4GB + 128GB', 'REDMI 17 5G Negro Azul 4GB + 128GB'])).toBe('REDMI 17 5G');
    expect(xiaomiModel(['POCO C81 Pro Negro 4G RAM 64G ROM'])).toBe('POCO C81 Pro');
    expect(xiaomiModel(['Xiaomi Electric Scooter 6 Lite Negro'])).toBe('Xiaomi Electric Scooter 6 Lite');
    expect(xiaomiModel(['REDMI Pad 2 9.7 Gris Grafito 4GB + 64GB'])).toBe('REDMI Pad 2 9.7');
    expect(xiaomiModel(['Xiaomi TV A 65 2026 65"'])).toBe('Xiaomi TV A 65 2026');
    expect(xiaomiModel(['Xiaomi TV Stick 4K (2nd Gen)'])).toBe('Xiaomi TV Stick 4K (2nd Gen)');
    expect(xiaomiLabel('REDMI A7 Pro Azul Bruma 4G RAM 128G ROM', 'REDMI A7 Pro')).toBe('4 GB + 128 GB · Azul Bruma');
    expect(xiaomiLabel('Xiaomi 17 Ultra Negro 16 GB +1 TB', 'Xiaomi 17 Ultra')).toBe('16 GB + 1 TB · Negro');
    expect(xiaomiLabel('Xiaomi TV A 65 2026 65"', 'Xiaomi TV A 65 2026')).toBe('');
  });
  it('la dirección distingue el "+"', () => {
    expect(storePageSlug('Samsung Galaxy Tab A11+')).toBe('samsung-galaxy-tab-a11-plus');
    expect(storePageSlug('Samsung 55" Crystal UHD U8500H 4K Smart TV (2026)')).toBe('samsung-55-crystal-uhd-u8500h-4k-smart-tv-2026');
  });
});

describe('qué tiene ficha', () => {
  it('tecnología sí; accesorios, packs, línea blanca y termómetros no', () => {
    const ok = (n: string, path = 'smartphones/x') => isPageCandidate(samsung(n, 300_000, path));
    expect(ok('Galaxy A27 5G - awesome blue')).toBe(true);
    expect(isPageCandidate(samsung('85" Neo QLED 8K QN990F Vision AI Smart TV (2025) - graphite', 6_000_000, 'tvs/x'))).toBe(true);
    expect(ok('Galaxy A36 5G Silicone Case - negro')).toBe(false);
    expect(ok('55" Mini LED M75H Smart TV (2026) + Soundbar HW-B400F 2.0 ch (2025) - negro', 'tvs/x')).toBe(false);
    expect(ok('Refrigerador French Door 836 L - negro', 'refrigerators/x')).toBe(false);
    expect(isPageCandidate(xiaomi('REDMI Smart Pen (Blanco)', 39_990, 'redmi-smart-pen', '1'))).toBe(false);
    expect(isPageCandidate(xiaomi('Xiaomi Smart Temperature and Humidity Monitor 3', 14_990, 'x', '1'))).toBe(false);
    expect(isPageCandidate(samsung('Galaxy A27 5G - awesome blue', 300_000, 'x', { inStock: false }))).toBe(false);
  });
});

describe('buildStorePages', () => {
  const A27 = [
    samsung('Galaxy A27 5G - awesome blue', 539_990, 'smartphones/galaxy-a27-5g-blue-256gb-sm-1'),
    samsung('Galaxy A27 5G - awesome blue', 409_990, 'smartphones/galaxy-a27-5g-blue-128gb-sm-2'),
    samsung('Galaxy A27 5G - awesome black', 409_990, 'smartphones/galaxy-a27-5g-black-128gb-sm-3'),
  ];
  it('una ficha por modelo, con sus versiones de menor a mayor precio', () => {
    const [page, ...rest] = build(A27);
    expect(rest).toHaveLength(0);
    expect(page.slug).toBe('samsung-galaxy-a27-5g');
    expect(page.price).toBe(409_990);
    expect(page.versions.map((v) => v.label)).toEqual(['128 GB · Azul', '128 GB · Negro', '256 GB · Azul']);
    expect(page.history).toEqual([{ day: '2026-12-20', price: 409_990 }]);
    expect(isPageOnSale(page, NOW.getTime())).toBe(true);
  });
  it('anota los cambios de precio, uno por día, y conserva la dirección y la foto', () => {
    const first = build(A27);
    const same = build(A27, first, later(1));
    expect(same[0].history).toHaveLength(1);
    const cheaper = build(A27.map((i) => ({ ...i, price: i.price - 20_000 })), same, later(2));
    const again = build(A27.map((i) => ({ ...i, price: i.price - 30_000 })), cheaper, later(2));
    expect(again[0].history).toEqual([{ day: '2026-12-20', price: 409_990 }, { day: '2026-12-22', price: 379_990 }]);
    expect(again[0].slug).toBe(first[0].slug);
    expect(again[0].image).toBe(first[0].image);
    expect(again[0].firstSeen).toBe(first[0].firstSeen);
  });
  it('lo agotado queda sin versiones, no se lista, y a los 60 días desaparece', () => {
    const first = build(A27);
    const gone = build([samsung('Galaxy A57 5G - awesome gray', 659_989, 'y')], first, later(3));
    const old = gone.find((p) => p.slug === 'samsung-galaxy-a27-5g')!;
    expect(old.inStock).toBe(false);
    expect(old.versions).toEqual([]);
    expect(old.checkedAt).toBe(first[0].checkedAt);
    expect(listedPages(gone, later(3).getTime()).map((p) => p.slug)).toEqual(['samsung-galaxy-a57-5g']);
    expect(build([samsung('Galaxy A57 5G - awesome gray', 659_989, 'y')], gone, later(61)).some((p) => p.slug === old.slug)).toBe(false);
    // Si vuelve a venderse, es la misma ficha con su historial.
    expect(build(A27, gone, later(5)).find((p) => p.slug === old.slug)).toMatchObject({ inStock: true, firstSeen: first[0].firstSeen });
  });
  it('un modelo que ya tiene producto en el sitio lleva a él y no se lista', () => {
    const linked = new Map([[A27[0].merchantId, 'galaxy-a27-256']]);
    const pages = build(A27, [], NOW, linked);
    expect(pages[0].productSlug).toBe('galaxy-a27-256');
    expect(listedPages(pages, NOW.getTime())).toEqual([]);
    expect(build(A27, pages, later(1))[0].productSlug).toBeNull();
  });
  it('un precio sin revisar hace más de 90 días no está a la venta', () => {
    expect(isPageOnSale(build(A27)[0], later(91).getTime())).toBe(false);
  });
  it('la firma cambia con el precio y con el día, no con la hora', () => {
    const first = build(A27);
    const hourLater = build(A27, first, new Date(NOW.getTime() + 3_600_000));
    expect(storePagesSignature(hourLater)).toBe(storePagesSignature(first));
    expect(storePagesSignature(build(A27, first, later(1)))).not.toBe(storePagesSignature(first));
    expect(storePagesSignature(build(A27.slice(0, 1), first))).not.toBe(storePagesSignature(first));
  });
  it('Xiaomi: una ficha por dirección, con el link a la versión exacta', () => {
    const [page] = build([
      xiaomi('POCO C85 Verde 8GB + 256GB', 229_990, 'poco-c85', '11'),
      xiaomi('POCO C85 Negro 6GB + 128GB', 199_990, 'poco-c85', '22'),
      xiaomi('POCO C85 Morado 6GB + 128GB', 189_990, 'poco-c85', '33', { inStock: false }),
    ]);
    expect(page).toMatchObject({ name: 'POCO C85', slug: 'poco-c85', price: 199_990 });
    expect(page.versions.map((v) => v.label)).toEqual(['6 GB + 128 GB · Negro', '8 GB + 256 GB · Verde']);
    expect(page.versions[0].url).toContain('gid=22');
  });
});

describe('listas y links', () => {
  const pages = [
    ...build([samsung('Galaxy A27 5G - awesome blue', 409_990, 'a'), samsung('Galaxy Tab A11+ - gris', 329_991, 'b'), samsung('Galaxy Buds Core - negro', 59_990, 'c')]),
    ...build([xiaomi('REDMI Buds 8 Pro Negro', 77_990, 'redmi-buds-8-pro', '9')]),
  ];
  it('la búsqueda pide todas las palabras y entiende el tipo', () => {
    const find = (q: string) => searchStorePages(pages, q).map((p) => p.slug);
    expect(find('celular samsung')).toEqual(['samsung-galaxy-a27-5g']);
    expect(find('audífonos')).toEqual(['samsung-galaxy-buds-core', 'redmi-buds-8-pro']);
    expect(find('tab a11+')).toEqual(['samsung-galaxy-tab-a11-plus']);
    expect(find('notebook')).toEqual([]);
    expect(find('de la')).toEqual([]);
  });
  it('en una categoría alterna las tiendas', () => {
    expect(pagesForCategory(pages, 'audio', 4).map((p) => p.store)).toEqual(['samsung', 'xiaomi']);
    expect(pagesForCategory(pages, 'hogar', 4)).toEqual([]);
  });
  it('el link de Awin lleva la ficha en clickref', () => {
    const url = new URL(storePageLink(pages[0], pages[0].versions[0].url));
    expect(url.hostname).toBe('www.awin1.com');
    expect(url.searchParams.get('clickref')).toBe(`web-${pages[0].slug}`);
    expect(url.searchParams.get('ued')).toBe(pages[0].versions[0].url);
  });
  it('el clic de una ficha de tienda se anota sin producto', () => {
    expect(parseStoreClickBody(storeClickPayload(null, 'samsung', null, true))).toEqual({ productId: null, store: 'samsung', src: null, mobile: true });
    expect(parseStoreClickBody(JSON.stringify({ t: 'samsung' }))).toBeNull();
  });
  it('las fotos van chicas y la política de seguridad deja pasar sus servidores', () => {
    expect(storeImageLoader({ src: 'https://images.samsung.com/is/image/a?$ORIGIN_PNG$', width: 256 })).toBe('https://images.samsung.com/is/image/a?$330_264_JPG$');
    expect(storeImageLoader({ src: 'https://i02.appmifile.com/a.png', width: 640 })).toBe('https://i02.appmifile.com/a.png?thumb=1&w=640&h=640');
    const config = readFileSync('next.config.js', 'utf8');
    for (const host of STORE_PHOTO_HOSTS) expect(config).toContain(`https://${host}`);
  });
});
