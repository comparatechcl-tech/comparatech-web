import { describe, expect, it } from 'vitest';
import { NAME_MATCH_MIN, NOTICE_MAX_DEALS, nameMatch, nameTokens, noticeNote, parseDealNotice } from './deal-notice';

// Avisos reales del canal de afiliados (10-11 y 11-11-2026), tal como se copian de WhatsApp.
const AVISO_10_11 = `¡Sube estas recomendaciones a tus historias antes de que se agoten! Hay productos con descuentos impresionantes ideales para diferentes perfiles: 🚀

💻 *Notebook Gamer OMEN HyperX HP 15-ga0017la Intel Core i7 16GB RAM RTX 5070 1TB SSD 15.3" 2K Windows 11 Home*

Precio: *$2.699.990 a $2.479.990 (8% OFF)*

https://tinyurl.com/4pbjkf7s

📱 *Tab A1 Plus 128 GB / 6 GB Octa Core 12.2" 2.4K 120 Hz + Lápiz + Teclado (Negro)*

Precio: *$499.990 a $248.990 (50% OFF)*

https://tinyurl.com/2xajku2b

🔋 *Batería Externa Power Bank 30000 mAh 22.5W PD Master-G (Azul)*

Precio: *$54.990 a $28.490 (48% OFF)*

https://tinyurl.com/2xa5vt97

🚗 *Gooloo A3 Arrancador de Baterías Portátil Compresor Inflador*

Precio: *$219 a $84.875 (61% OFF)*

https://tinyurl.com/4exhxd4t`;

const AVISO_11_11 = `[11/11, 11:58] null: *🔥 DOREL 11/11: descuentos de hasta 67% OFF 🛒*
Silla De Auto Convertible Poplar Stone Onyx Britax
Con el cupón *🎟️ PICK11* queda en $279.990
🔗https://www.mercadolibre.cl/up/MLCU379728559
[11/11, 11:58] null: ¡Lo más vendido en electro! ⚡
Ventilador Tower Fan Mouvair Freeze Silencioso 6 Velocidades Con Ionizador De Aire y Wifi
Con el cupón 🎟️ LOCURASDD queda en $84.990
🔗https://www.mercadolibre.cl/p/MLC63071662
[11/11, 12:34] null: *¡HABEMUS CUPÓN DE FECHA DOBLE!*
🎟️FECHADOBLE: $5.000 off en compras sobre $34.990
[11/11, 14:09] null: 📺 *Tecnología y Hogar*

🖥️ *Smart TV Samsung 55" Mini LED M70H 4K Vision AI (2026)*
🔥 *48% OFF*
💰 De ~$629.990~ a *$369.474*
👉 https://tinyurl.com/5947na3n

🍟 *Freidora de aire Kitchen-it Max Edition 12 L (Negro)*
🔥 *50% OFF*
💰 De ~$159.990~ a *$79.990*
👉 https://tinyurl.com/ytjadv5k

🧹 *Aspiradora vertical Rowenta X-Force 8.8 Animal Digital (Rojo)*
🔥 *47% OFF*
💰 De ~$229.990~ a *$129.990*
👉 https://tinyurl.com/2z3hsub2

💡 Tip para afiliados: Destaquen el impresionante 78% de descuento en la Berberina Qin Supplements y el 60% de descuento en la Bicicleta de Spinning SB Pink. Promocionar los descuentos más altos del 11.11 es la táctica perfecta para capturar la atención inmediata de los usuarios y disparar las conversiones.`;

/** Lo que la página del aviso usa de cada producto (lo demás es para lib/channel-price). */
const basic = ({ name, price, coupon, mlId }: { name: string; price: number | null; coupon: string | null; mlId: string | null }) => ({
  name,
  price,
  coupon,
  mlId,
});

describe('parseDealNotice', () => {
  it('lee los productos de un aviso con "Precio: $A a $B" y links tinyurl', () => {
    const parsed = parseDealNotice(AVISO_10_11);
    expect(parsed.deals.map(basic)).toEqual([
      {
        name: 'Notebook Gamer OMEN HyperX HP 15-ga0017la Intel Core i7 16GB RAM RTX 5070 1TB SSD 15.3" 2K Windows 11 Home',
        price: 2_479_990,
        coupon: null,
        mlId: null,
      },
      {
        name: 'Tab A1 Plus 128 GB / 6 GB Octa Core 12.2" 2.4K 120 Hz + Lápiz + Teclado (Negro)',
        price: 248_990,
        coupon: null,
        mlId: null,
      },
      { name: 'Batería Externa Power Bank 30000 mAh 22.5W PD Master-G (Azul)', price: 28_490, coupon: null, mlId: null },
      { name: 'Gooloo A3 Arrancador de Baterías Portátil Compresor Inflador', price: 84_875, coupon: null, mlId: null },
    ]);
    expect(parsed.coupons).toEqual([]);
    expect(parsed.omitted).toBe(0);
  });

  it('lee varios mensajes juntos: cupones por producto, cupones sueltos y links limpios', () => {
    const parsed = parseDealNotice(AVISO_11_11);
    expect(parsed.deals.map(basic)).toEqual([
      { name: 'Silla De Auto Convertible Poplar Stone Onyx Britax', price: 279_990, coupon: 'PICK11', mlId: null },
      {
        name: 'Ventilador Tower Fan Mouvair Freeze Silencioso 6 Velocidades Con Ionizador De Aire y Wifi',
        price: 84_990,
        coupon: 'LOCURASDD',
        mlId: 'MLC63071662',
      },
      { name: 'Smart TV Samsung 55" Mini LED M70H 4K Vision AI (2026)', price: 369_474, coupon: null, mlId: null },
      { name: 'Freidora de aire Kitchen-it Max Edition 12 L (Negro)', price: 79_990, coupon: null, mlId: null },
      { name: 'Aspiradora vertical Rowenta X-Force 8.8 Animal Digital (Rojo)', price: 129_990, coupon: null, mlId: null },
    ]);
    // El de fecha doble viene solo, sin producto; el consejo final no trae nada.
    expect(parsed.coupons).toEqual(['FECHADOBLE']);
  });

  it('sin links no hay productos, y lo vacío no falla', () => {
    expect(parseDealNotice('Hola, mañana hay ofertas de tecnología').deals).toEqual([]);
    expect(parseDealNotice('')).toEqual({ deals: [], omitted: 0, coupons: [] });
    expect(parseDealNotice(undefined as unknown as string).deals).toEqual([]);
  });

  it('no repite un producto y corta en el tope', () => {
    const one = (n: number) => `*Audífonos Bluetooth Modelo Número ${n}*\nPrecio: $10.990\nhttps://tinyurl.com/x${n}\n`;
    const text = Array.from({ length: NOTICE_MAX_DEALS + 3 }, (_, i) => one(i)).join('\n') + one(0);
    const parsed = parseDealNotice(text);
    expect(parsed.deals).toHaveLength(NOTICE_MAX_DEALS);
    expect(parsed.omitted).toBe(3);
  });

  it('una línea "CUPÓN PARA TODOS" no es un código', () => {
    expect(parseDealNotice('CUPÓN PARA TODOS los compradores').coupons).toEqual([]);
  });

  it('guarda el link, todos los montos y el descuento que dice el aviso', () => {
    const [omen, , , gooloo] = parseDealNotice(AVISO_10_11).deals;
    expect(omen).toMatchObject({
      link: 'https://tinyurl.com/4pbjkf7s',
      amounts: [2_699_990, 2_479_990],
      discountPct: 8,
      conditional: false,
    });
    // "$219 a $84.875": el aviso trae el primer monto cortado. Queda tal cual; quien lo use decide.
    expect(gooloo).toMatchObject({ amounts: [219, 84_875], discountPct: 61, conditional: false });

    const [silla, ventilador, tv] = parseDealNotice(AVISO_11_11).deals;
    expect(silla).toMatchObject({ coupon: 'PICK11', conditional: true, amounts: [279_990] });
    expect(ventilador).toMatchObject({ link: 'https://www.mercadolibre.cl/p/MLC63071662', conditional: true });
    expect(tv).toMatchObject({ amounts: [629_990, 369_474], discountPct: 48, conditional: false });
  });

  it('lee un aviso de Telegram con "Precio: $X" y un solo monto por producto', () => {
    const text = [
      'Ojo con esta selección de tecnología y gaming que la gente busca todo el año 🎮📱 👇',
      '',
      '🎧 Auriculares inalámbricos Pulse Elite Sony',
      '💰 Precio: $109.990',
      '👉 https://tinyurl.com/3vvdnnpn',
      '',
      '🎮 Consola PlayStation 5 Digital Slim',
      '💰 Precio: $709.990',
      '👉 https://tinyurl.com/yc8hrkdp',
      '',
      '💡 TIP DE AFILIADO: destaca la seguridad de comprar en distribuidores autorizados.',
    ].join('\n');
    const parsed = parseDealNotice(text);
    expect(parsed.deals).toEqual([
      {
        name: 'Auriculares inalámbricos Pulse Elite Sony',
        price: 109_990,
        coupon: null,
        mlId: null,
        link: 'https://tinyurl.com/3vvdnnpn',
        amounts: [109_990],
        discountPct: null,
        conditional: false,
      },
      {
        name: 'Consola PlayStation 5 Digital Slim',
        price: 709_990,
        coupon: null,
        mlId: null,
        link: 'https://tinyurl.com/yc8hrkdp',
        amounts: [709_990],
        discountPct: null,
        conditional: false,
      },
    ]);
    expect(parsed.coupons).toEqual([]);
  });

  // Avisos reales del 28-11-2026.
  const AVISO_50_OFF = [
    '[28/11, 13:46] null: *💸PRODUCTOS CON +50% OFF💸*',
    '',
    '*Secador Multistyler 6 En 1 Blanco Mint - 67% OFF*',
    'Antes $129.990 - Ahora $42.491 con el cupón 💄 *PIELBF15*',
    'Con MACHBANK Credito queda en $25.495',
    '🔗https://www.mercadolibre.cl/p/MLC47145927',
    '',
    '*Cepillo modelador/secador Gama Styler Gold negro - 71% OFF*',
    'Antes $64.990 - Ahora $18.847',
    '🔗https://tinyurl.com/4jtdz274',
    '',
    '*Aspiradora Vertical Rowenta X-pert 7.60 Allergy Azul - 52% OFF*',
    'Antes $189.990 - Ahora $89.990',
    'Con Itaú queda en $79.990',
    '🔗https://www.mercadolibre.cl/p/MLC57806274',
    '',
    '*Gama Pack Secador Bora + Alisador Elegance Coconut & Almond - 70% OFF*',
    'Antes $49.980 - Ahora $14.994 ',
    '🔗https://www.mercadolibre.cl/up/MLCU3381548361',
  ].join('\n');

  const AVISO_TECNOLOGIA = [
    '🖥️ ¡OFERTAS IMPERDIBLES! ⚫🔥',
    '',
    '🔥 Wanbo Proyector X7 Pro Max 1500 Ansi Google Tv Negro (19% OFF)',
    'Con cupón 🎟️ ACELERA25 queda en $362.990',
    '🔗 https://www.mercadolibre.cl/p/MLC80355772',
    '',
    '🔥 Control Inalámbrico Sony DualSense para PlayStation 5 Color Blanco',
    'Antes: $82.490 | Ahora: $55.124 (33% OFF) ',
    '🔗 https://www.mercadolibre.cl/p/MLC33997846',
    '',
    '🔥 Monitor Portátil Bitbyte 15.6 Full Hd Ips Con Parlante Color Negro',
    'Antes: $149.990 | Ahora: $64.990 (56% OFF) ⭐',
    '🔗 https://www.mercadolibre.cl/p/MLC53155059',
  ].join('\n');

  it('el descuento pegado al nombre ("- 67% OFF", "(19% OFF)") no deja al producto sin nombre', () => {
    expect(parseDealNotice(AVISO_50_OFF).deals.map((d) => d.name)).toEqual([
      'Secador Multistyler 6 En 1 Blanco Mint',
      'Cepillo modelador/secador Gama Styler Gold negro',
      'Aspiradora Vertical Rowenta X-pert 7.60 Allergy Azul',
      'Gama Pack Secador Bora + Alisador Elegance Coconut & Almond',
    ]);
    const [wanbo, dualsense, bitbyte] = parseDealNotice(AVISO_TECNOLOGIA).deals;
    expect(wanbo).toMatchObject({
      name: 'Wanbo Proyector X7 Pro Max 1500 Ansi Google Tv Negro',
      coupon: 'ACELERA25',
      conditional: true,
      mlId: 'MLC80355772',
    });
    expect(dualsense).toMatchObject({
      name: 'Control Inalámbrico Sony DualSense para PlayStation 5 Color Blanco',
      amounts: [82_490, 55_124],
      price: 55_124,
      discountPct: 33,
      conditional: false,
      mlId: 'MLC33997846',
    });
    expect(bitbyte).toMatchObject({ amounts: [149_990, 64_990], discountPct: 56, conditional: false });
  });

  it('un precio extra pagando con un banco, en su propia línea, no tapa el precio para cualquiera', () => {
    const [secador, cepillo, rowenta, gama] = parseDealNotice(AVISO_50_OFF).deals;
    // El precio con cupón y el de MACHBANK: no hay uno sin condiciones.
    expect(secador).toMatchObject({ coupon: 'PIELBF15', conditional: true });
    expect(cepillo).toMatchObject({ amounts: [64_990, 18_847], discountPct: 71, conditional: false });
    expect(rowenta).toMatchObject({ amounts: [189_990, 89_990], price: 89_990, coupon: null, conditional: false });
    expect(gama).toMatchObject({ amounts: [49_980, 14_994], conditional: false, mlId: null });
  });

  it('un precio solo con banco tiene condiciones, aunque no diga "tarjeta"', () => {
    const one = (extra: string) => `Aspiradora Vertical Rowenta X-pert 7.60\n${extra}\nhttps://tinyurl.com/abc123\n`;
    expect(parseDealNotice(one('Con Itaú queda en $79.990')).deals[0]).toMatchObject({ amounts: [79_990], conditional: true });
    expect(parseDealNotice(one('Pagando con Banco Itaú queda en $79.990')).deals[0].conditional).toBe(true);
    // Una condición sin monto puede ser de cualquier precio del bloque.
    expect(parseDealNotice(one('Ahora $89.990\nPagando con tarjeta de crédito')).deals[0].conditional).toBe(true);
  });

  it('un precio con tarjeta o en cuotas queda marcado; "Tarjeta de video" en el nombre no', () => {
    const one = (name: string, extra: string) => `${name}\nPrecio: $99.990\n${extra}\nhttps://tinyurl.com/abc123\n`;
    expect(parseDealNotice(one('Audífonos Sony WH-1000XM5 Negro', 'Pagando con tarjeta de crédito')).deals[0].conditional).toBe(true);
    expect(parseDealNotice(one('Audífonos Sony WH-1000XM5 Negro', 'Hasta 12 cuotas sin interés')).deals[0].conditional).toBe(true);
    expect(parseDealNotice(one('Tarjeta de video Asus RTX 5070 12GB', 'Envío gratis')).deals[0].conditional).toBe(false);
  });
});

describe('nameMatch', () => {
  it('reconoce la misma ficha aunque cambien el orden, las tildes y "128 GB" / "128GB"', () => {
    expect(
      nameMatch(
        'Tab A1 Plus 128 GB / 6 GB Octa Core 12.2" 2.4K 120 Hz + Lápiz + Teclado (Negro)',
        'TAB A1 Plus 128GB / 6GB Octa Core 12.2" 2.4k 120Hz + Lapiz + Teclado'
      )
    ).toBeGreaterThanOrEqual(NAME_MATCH_MIN);
    expect(
      nameMatch('Smart TV Samsung 55" Mini LED M70H 4K Vision AI (2026)', '55" Mini LED M70H 4K Samsung Vision AI Smart TV (2026)')
    ).toBe(1);
  });

  it('prefiere el color que pide el aviso', () => {
    const notice = 'Freidora de aire Kitchen-it Max Edition 12 L (Negro)';
    const black = nameMatch(notice, 'Freidora de aire Kitchen-it Electrodomésticos Max Edition de 12L color negro');
    const grey = nameMatch(notice, 'Freidora De Aire Max Edition 12l Kitchen-it Gris');
    expect(black).toBe(1);
    expect(grey).toBeLessThan(black);
    expect(grey).toBeGreaterThanOrEqual(NAME_MATCH_MIN);
  });

  it('no confunde productos distintos', () => {
    expect(nameMatch('Freidora de aire Kitchen-it Max Edition 12 L (Negro)', 'Molde Silicon Freidora Aire Almohadilla Rojo')).toBeLessThan(
      NAME_MATCH_MIN
    );
    expect(nameMatch('', 'algo')).toBe(0);
  });

  it('nameTokens junta número y unidad y quita palabras vacías', () => {
    expect(nameTokens('Batería de 30000 mAh con 22.5 W')).toEqual(['bateria', '30000mah', '22.5w']);
  });
});

describe('noticeNote', () => {
  it('dice si el precio cambió desde el aviso', () => {
    expect(noticeNote({ price: 248_990, coupon: null }, 289_994, null)).toBe('El aviso dice $248.990; hoy está a $289.994');
    expect(noticeNote({ price: 28_490, coupon: null }, 28_490, null)).toBe('Mismo precio que el aviso');
    expect(noticeNote({ price: null, coupon: null }, 28_490, null)).toBe('');
  });

  it('con cupón, el precio del aviso es con el cupón: no se compara', () => {
    expect(noticeNote({ price: 84_990, coupon: 'LOCURASDD' }, 89_990, null)).toBe(
      'El aviso trae el cupón LOCURASDD: con él queda en $84.990. Si quieres, escríbelo en la historia'
    );
  });

  it('avisa si ya se subió como historia', () => {
    expect(noticeNote({ price: 289_994, coupon: null }, 289_994, { price: 271_990, at: '2026-10-30T11:46:05Z' })).toBe(
      'Mismo precio que el aviso. Ya la subiste como historia el 30/10 a $271.990'
    );
  });

  it('cuando la historia lleva el precio del aviso no dice "mismo precio": nadie lo comparó', () => {
    expect(noticeNote({ price: 248_990, coupon: null }, 248_990, null, true)).toBe(
      'La historia lleva el precio del aviso: el sitio no tiene el de hoy. Míralo en Mercado Libre antes de subirla'
    );
    expect(noticeNote({ price: 84_990, coupon: 'LOCURASDD' }, 84_990, null, true)).toBe(
      'La historia lleva el precio del aviso, que es con el cupón LOCURASDD: escríbelo en la historia. Mira el precio en Mercado Libre antes de subirla'
    );
    expect(noticeNote({ price: 248_990, coupon: null }, 248_990, { price: 271_990, at: '2026-10-30T11:46:05Z' }, true)).toContain(
      'Ya la subiste como historia el 30/10 a $271.990'
    );
  });
});
