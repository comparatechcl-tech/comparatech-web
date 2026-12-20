import { describe, expect, it } from 'vitest';
import type { FeedProduct } from './awin-feed';
import { matchFeedProduct, nameFeatures, sameModel, storageFromUrl } from './store-match';

const feed = (name: string, price: number, extra: Partial<FeedProduct> = {}): FeedProduct => ({
  store: 'samsung',
  merchantId: name,
  name,
  price,
  oldPrice: null,
  inStock: true,
  url: 'https://www.samsung.com/cl/x/',
  sku: null,
  ...extra,
});
const same = (a: string, b: string) => sameModel(nameFeatures(a), nameFeatures(b));

describe('sameModel (casos reales del 07-12-2026)', () => {
  it('same phone and capacity', () => {
    expect(same('Galaxy S26 Ultra 256GB Sky Blue', 'Samsung Galaxy S26 Ultra 256GB in Azul Cielo (Unlocked)(SM-S948B)')).toBe(true);
    expect(same('Samsung Galaxy S25 256G Azul Marino', 'Galaxy S25 256GB - azul')).toBe(true);
    expect(same('Xiaomi Poco C85 Negro 128 GB ROM 6 GB RAM', 'POCO C85 Negro 6GB + 128GB')).toBe(true);
  });
  it('S26 is not S26 FE; S25 Ultra is not S25', () => {
    expect(same('Samsung Galaxy S26 256gb Black', 'Galaxy S26 FE - pistachio')).toBe(false);
    expect(same('Samsung Galaxy S25 Ultra 256g Negro', 'Galaxy S25 256GB - azul')).toBe(false);
  });
  it('different capacity, or capacity unknown in the feed, is not the same', () => {
    expect(same('Galaxy S26 Ultra 512 GB Black', 'Samsung Galaxy S26 Ultra 256GB in Azul Cielo')).toBe(false);
    expect(same('Samsung Galaxy A07 Dual SIM Negro 64GB', 'Galaxy A07 - violeta claro')).toBe(false);
  });
  it('Redmi is not Xiaomi; Watch 5 Active is not Watch 5', () => {
    expect(same('Redmi Watch 5 Active Negro', 'Xiaomi Watch 5 Negro')).toBe(false);
    expect(same('Xiaomi Redmi Watch 5 Active', 'REDMI Watch 5 Lite')).toBe(false);
    expect(same('SmartWatch Xiaomi Redmi Watch 6 Lite Amoled Negro', 'REDMI Watch 6 Lite Negro')).toBe(true);
  });
  it('no packs and no accessories for a device', () => {
    expect(same('Galaxy Tab S10 Lite 128gb Gris + Bookcover', 'Galaxy Tab S10 Lite 128GB - gris')).toBe(false);
    expect(same('Samsung Galaxy S26 256gb Black', 'Carcasa Clear Magnet para Galaxy S26 - transparent')).toBe(false);
    expect(same('Samsung Galaxy A36 128GB Negro', 'Galaxy A36 5G Silicone Case - verde claro')).toBe(false);
  });
  it('refurbished or open box is not the new one; a game is not its console', () => {
    expect(same('Samsung Galaxy S25 256G Azul Marino', 'samsung galaxy s25 256 gb azul reacondicionado')).toBe(false);
    expect(same('Samsung 24 Essential Monitor S32gd 120hz Plano Fhd', 'monitor samsung 24 essential monitor s32gd 120hz plano fhd openbox')).toBe(false);
    expect(same('Videojuego Konami Metal Gear Solid Master Collection Ps5', 'juego ps5 silent hill townfall konami')).toBe(false);
  });
  it('weak identifiers do not link (07-12, Paris sitemap)', () => {
    expect(same('The Legend Of Zelda: Triforce Heroes - 3ds', 'fire emblem warriors nintendo 3ds')).toBe(false);
    expect(same('Cable Hdmi 20 Metros', 'pantalla de repuesto compatible con samsung note 20 ultra')).toBe(false);
    expect(same('Memoria Ram Ddr4 8GB 3200MHZ Adata', 'memoria ram notebook adata 16gb ddr4 soddim 3200mhz')).toBe(false);
    expect(same('Monitor Gaming 27 Fhd 240hz Con Panel Ips', 'monitor samsung 27 plano full hd hdmi')).toBe(false);
    expect(same('Tablet Lenovo Idea 11 8gb 128gb Wifi Tab 11', 'tablet lenovo yoga tab 11 128gb 4gb')).toBe(false);
    expect(same('Audífonos Gamer Razer Blackshark V2 X', 'parlante gamer razer leviathan v2 subwoofer')).toBe(false);
    expect(same('Apple iPhone 18 Pro Max (256 GB) - Negro', 'apple iphone 18 pro max 512gb negro liberado')).toBe(false);
    expect(same('Apple iPhone 18 Pro (256 GB) - Negro', 'apple iphone 18 pro 256gb plata liberado')).toBe(true);
    expect(same('Apple iPad 11 Wi-fi 128gb Azul', 'celular apple iphone 11 128gb')).toBe(false);
    expect(same('Apple iPad 11 Wi-fi 256gb Azul', 'apple ipad air 11 256gb space gray')).toBe(false);
    expect(same('VideoJuego Switch Mario Kart 8 Deluxe Nintendo', 'consola nintendo switch oled white mario kart 8')).toBe(false);
    expect(same('Videojuego Fisico Nintendo Switch 2 Zelda', 'camara pirana plant hori para nintendo switch 2')).toBe(false);
    expect(same('The Legend Of Zelda: Ocarina Of Time Nintendo Switch 2 juego', 'juego nintendo switch 2 donkey kong bananza')).toBe(false);
    expect(same('The Legend Of Zelda: Ocarina Of Time Nintendo Switch 2', 'camara pirana plant hori para nintendo switch 2')).toBe(false);
    expect(same('Apple AirPods Pro 3 Color Blanco', 'audifonos inalambricos apple airpods pro 3 con cancelacion')).toBe(true);
  });
  it('Tab A11+ keeps the plus', () => {
    expect(same('Galaxy Tab A11+ 128GB Gris', 'Galaxy Tab A11 128GB - gris')).toBe(false);
    expect(same('Galaxy Tab A11+ 128GB Gris', 'Galaxy Tab A11+ 128GB - gris')).toBe(true);
  });
  it('a name with no model number never matches', () => {
    expect(same('Samsung SmartTag', 'Galaxy SmartTag - black')).toBe(false);
    expect(same('Samsung Cocina a Gas 4 Quemadores Negra', 'Encimera a Gas 4 quemadores Negra - black')).toBe(false);
    expect(same('Samsung Lavadora Secadora 11kg / 7kg Con Eco Bubble Blanca', 'Lavadora Secadora 11Kg / 7Kg con Eco Bubble - gris')).toBe(false);
    expect(same('22 Essential Monitor S30gd 100hz Plano Fhd Negro 22', '22" Essential Monitor S30GD 100Hz Plano FHD - negro')).toBe(true);
  });
});

describe('casos reales del 20-12-2026 (feeds de Samsung y Xiaomi)', () => {
  const galaxy = (name: string, price: number, path: string) => feed(name, price, { url: `https://www.samsung.com/cl/${path}/` });
  const A27 = [
    galaxy('Galaxy A27 5G - awesome blue', 539990, 'smartphones/galaxy-a/galaxy-a27-5g-blue-256gb-sm-a276bzbqltl'),
    galaxy('Galaxy A27 5G - awesome blue', 409990, 'smartphones/galaxy-a/galaxy-a27-5g-blue-128gb-sm-a276bzbkltl'),
    galaxy('Galaxy A27 5G - awesome black', 409990, 'smartphones/galaxy-a/galaxy-a27-5g-black-128gb-sm-a276bzkkltl'),
  ];
  const A07 = galaxy('Galaxy A07 - negro', 239990, 'smartphones/galaxy-a/galaxy-a07-black-128gb-sm-a075mzkgltl');
  const A07_5G = galaxy('Galaxy A07 (5G) - negro', 269990, 'smartphones/galaxy-a/galaxy-a07-5g-black-128gb-sm-a076mzkbltl');

  it('reads the capacity from the page address', () => {
    expect(storageFromUrl(A27[0].url)).toBe(256);
    expect(storageFromUrl('https://www.samsung.com/cl/computers/galaxy-book/galaxy-book6-14-inch-ultra-5-16gb-1tb-np740vjg-ka2cl/')).toBe(1024);
    expect(storageFromUrl('https://www.samsung.com/cl/audio-sound/galaxy-buds/galaxy-buds-core-black-sm-r410nzkacho/')).toBeNull();
    expect(matchFeedProduct({ name: 'Samsung Galaxy A27 5G 128G BLUE', price: 267990 }, A27)).toBe(A27[1]);
    expect(matchFeedProduct({ name: 'Galaxy A27 5G 256 GB Awesome Black', price: 347483 }, A27)).toBe(A27[0]);
    expect(matchFeedProduct({ name: 'Galaxy A27 5G 512 GB', price: 347483 }, A27)).toBeNull();
    expect(matchFeedProduct({ name: 'Samsung Galaxy A27 5G', price: 267990 }, A27)).toBeNull();
  });
  it('a Galaxy A with 5G is another phone', () => {
    expect(matchFeedProduct({ name: 'Samsung Galaxy A07 Lte 128gb Negro', price: 169990 }, [A07_5G, A07])).toBe(A07);
    expect(matchFeedProduct({ name: 'Samsung Galaxy A07 Lte 128gb Negro', price: 169990 }, [A07_5G])).toBeNull();
    expect(matchFeedProduct({ name: 'Samsung Galaxy A07 5G 128gb Negro', price: 169990 }, [A07])).toBeNull();
    expect(same('Samsung Galaxy S26 5G 256gb Black', 'Galaxy S26 256GB - negro')).toBe(true);
  });
  it('a voice remote is not a bundle; a bluetooth version is not a model', () => {
    expect(same('55" Crystal UHD U8500H 4K Samsung Vision AI Smart TV (2026) + Control por Voz', '55" Crystal UHD U8500H 4K Smart TV (2026) - negro')).toBe(true);
    expect(same('50" Crystal UHD U8500H 4K Samsung Vision AI Smart TV (2026) + Control por Voz', '55" Crystal UHD U8500H 4K Smart TV (2026) - negro')).toBe(false);
    expect(same('Audífonos Inalámbricos Redmi Buds 8 Pro de Xiaomi con Bluetooth 5.4', 'REDMI Buds 8 Pro Negro')).toBe(true);
    expect(same('Tablet Xiaomi Redmi Pad 2 9.7 Wifi 64 GB', 'REDMI Pad 2 64GB')).toBe(false);
  });
  it('models known only by name', () => {
    expect(same('Samsung Galaxy Buds Core Negro', 'Galaxy Buds Core - negro')).toBe(true);
    expect(same('Samsung Galaxy Buds Core Negro', 'Carcasa para Galaxy Buds Core - negro')).toBe(false);
    expect(same('Samsung Galaxy Buds FE', 'Galaxy Buds Core - negro')).toBe(false);
    expect(same('Parlante Sound Outdoor Inalámbrico Color Negro Xiaomi 30w', 'Xiaomi Sound Outdoor Negro')).toBe(true);
    expect(same('Bocina Portatil Xiaomi Sound Pocket Essential Green Verde', 'Xiaomi Sound Pocket Rosa')).toBe(false);
    expect(same('Xiaomi Sound Pocket 5w', 'Xiaomi Sound Play Verde')).toBe(false);
  });
});

describe('matchFeedProduct', () => {
  it('prefers the same color, then stock, then the lowest price', () => {
    const rows = [feed('Galaxy S25 256GB - negro', 1069990, { inStock: false }), feed('Galaxy S25 256GB - azul', 1069990), feed('Galaxy S25 256GB - verde', 999990)];
    expect(matchFeedProduct({ name: 'Samsung Galaxy S25 256gb Azul', price: 625990 }, rows)?.name).toBe('Galaxy S25 256GB - azul');
    expect(matchFeedProduct({ name: 'Samsung Galaxy S25 256gb Plata', price: 625990 }, rows)?.name).toBe('Galaxy S25 256GB - verde');
  });
  it('rejects prices too far from the stored one', () => {
    expect(matchFeedProduct({ name: 'Galaxy S25 256GB', price: 300000 }, [feed('Galaxy S25 256GB - azul', 1069990)])).toBeNull();
    expect(matchFeedProduct({ name: 'Galaxy S25 256GB', price: 2500000 }, [feed('Galaxy S25 256GB - azul', 1069990)])).toBeNull();
  });
  it('without capacity on the site, several capacities in the feed is ambiguous', () => {
    const rows = [feed('Galaxy A17 128GB - negro', 259990), feed('Galaxy A17 256GB - negro', 299990)];
    expect(matchFeedProduct({ name: 'Samsung Galaxy A17 Negro', price: 179990 }, rows)).toBeNull();
    expect(matchFeedProduct({ name: 'Samsung Galaxy A17 Negro', price: 179990 }, rows.slice(0, 1))?.name).toBe('Galaxy A17 128GB - negro');
  });
});
