import { describe, expect, it } from 'vitest';
import { AWIN_FEED_COLUMNS, feedProducts } from './awin-feed';

/** Las columnas nuevas del catálogo de Awin: la foto y la categoría (historias de tiendas). */

describe('feedProducts: foto y categoría', () => {
  it('se piden en la descarga', () => {
    expect(AWIN_FEED_COLUMNS).toContain('merchant_image_url');
    expect(AWIN_FEED_COLUMNS).toContain('category_name');
  });

  it('lee la foto y la categoría cuando vienen', () => {
    const csv = [
      'merchant_product_id,product_name,merchant_deep_link,search_price,in_stock,is_for_sale,product_price_old,merchant_image_url,category_name',
      '78524,REDMI A7 Pro Negro,https://www.mi.com/cl/product/redmi-a7-pro/?skupanel=1&gid=4223732848,149990,1,1,,https://i02.appmifile.com/a/foto.png,Mobile Phones',
      'AJ1/EA,"Galaxy S25 256GB - azul",https://www.samsung.com/cl/smartphones/galaxy-s25/buy/,899990,1,,,"https://images.samsung.com/is/image/samsung/x?$ORIGIN_PNG$",',
    ].join('\n');
    const [xiaomi] = feedProducts('xiaomi', csv);
    const [samsung] = feedProducts('samsung', csv);
    expect(xiaomi).toMatchObject({ image: 'https://i02.appmifile.com/a/foto.png', category: 'Mobile Phones', sku: '4223732848' });
    expect(samsung).toMatchObject({ merchantId: 'AJ1/EA', image: 'https://images.samsung.com/is/image/samsung/x?$ORIGIN_PNG$', category: null });
  });

  it('sin esas columnas sigue funcionando, con null', () => {
    const csv = [
      'merchant_product_id,product_name,merchant_deep_link,search_price,in_stock,is_for_sale,product_price_old',
      'A1,"Galaxy S25 256GB - azul",https://www.samsung.com/cl/smartphones/galaxy-s25/buy/,899990.00,1,1,',
    ].join('\n');
    const [row] = feedProducts('samsung', csv);
    expect(row).toMatchObject({ merchantId: 'A1', price: 899990, inStock: true, image: null, category: null });
  });
});
