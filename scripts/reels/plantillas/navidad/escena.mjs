// La escena de la plantilla "navidad": una copia de "impacto" (la del reel diario) con adornos de Navidad. Mismos
// momentos, mismos tiempos y mismo reparto de la pantalla; cambian tres textos y se suman los adornos:
//   - el gancho dice "Regalo por menos de $X mil" (la misma cuenta de "impacto": el precio redondeado hacia
//     arriba, así siempre es cierto);
//   - el cierre llama a "Guárdalo para tus compras de Navidad" y lleva un moño rojo donde "impacto" lleva la
//     línea cian (el 12-11-2026 el dueño descartó "Mándaselo a quien le quieras regalar": quien mira no
//     necesariamente le va a regalar a otro);
//   - una guirnalda de luces que titilan cuelga arriba (en la franja que tapan las apps), cae nieve sobre la hoja
//     azul noche (nunca sobre la foto), cuando pega el precio saltan chispas doradas y, al subir la hoja para el
//     cierre, la nieve se apura un momento;
//   - el logo lleva el gorro del Viejito Pascuero (en la pastilla de arriba y en el cierre) y, en el cierre, el
//     Viejito Pascuero se asoma abajo a la izquierda con su saco de regalos y aparece un arbolito con un bastón
//     de dulce (el dueño, 09-11-2026: "más navideño aún con algún gorro de navidad, algún Santa Claus").
// Nada de esto tapa el producto ni dice algo que no venga en los datos.
//
// La foto real del producto va grande sobre un fondo claro de estudio. El video tiene cuatro momentos, y todos
// cuelgan de una "hoja" azul noche que sube desde abajo:
//   A. gancho   "Regalo por menos de $X mil", la foto y, enorme, el dato del descuento ("45% / de descuento")
//   B. nombre   la marca y el nombre del producto; la foto en su tamaño más grande
//   C. precio   el precio cae y pega; descuento, "sin descuento" con la cifra tachada y "Precio revisado"
//   Z. cierre   la hoja sube del todo: logo, ComparaTech, el moño, la llamada y "Precio revisado"
import * as capas from '../../capas.mjs';
import { COLOR, MENOS, arribaDeLetra, lineaBase, ALTO_MAYUSCULA } from '../../capas.mjs';
import { precio as formatoPrecio } from '../../datos.mjs';
import { leerFoto, prepararFoto, achicar } from '../../foto.mjs';
import { W, H, fase, mezcla, suave, rgb, limitar, poner, ponerConBrillo, ponerEscalada, rectangulo, ponerFoto, sombraDeApoyo, resplandor } from '../../pintar.mjs';
import { fondoEstudio, hojaOscura, destelloHoja } from '../impacto/fondos.mjs';
import { fraseDePrecio } from '../impacto/escena.mjs';
import { capasDeAdornos, pintarCable, ampolletas, pintarAmpolletas, copos, pintarNieve, GORRO_EN_LOGO, nieveDelBorde, pintarNieveDelBorde } from './adornos.mjs';
import { gorroParaLogo, ponerGirada, APOYO_EN_LOGO } from './gorro.mjs';
import { pintarCinta, chispasDeCinta } from './cinta.mjs';
import { pintarPapel, bordesRotos, chispasDelPapel, monoDorado } from './papel.mjs';

export const FPS = 30;
export const CTA_POR_DEFECTO = 'Guárdalo para tus compras de Navidad';

// --- Variantes (muestras del 11-11-2026 para el dueño, en _local/redes/navidad/v3) ------------------------------
// El dueño: "pondría un gorro navideño real más gigante en vez de eso loguito pequeño, o haría un cambio o corte de
// imagen algo más producido".
//   'hoy'        lo que sale desde el 09-11: el gorrito chico (dibujos.mjs) sobre el logo.
//   'gorro'      (A) un gorro grande y con volumen (terciopelo rojo y piel blanca, gorro.mjs) que cae y rebota
//                sobre el logo del cierre, que crece de 200 a 210 px; uno igual, chico, sobre el logo de la pastilla
//                de arriba, y nieve acumulada en el borde de la hoja azul noche desde el primer cuadro.
//   'producida'  (B) lo de A y, al pasar del precio al cierre, una cinta roja con filete dorado que barre la
//                pantalla en 0,45 s (cinta.mjs).
//   'regalo'     (C, 12-11-2026: "prueba otro efecto de barrido de pantalla navideño") lo de A y, en vez de la
//                cinta, la pantalla se envuelve en papel de regalo, salta un moño y el papel se rasga por el medio
//                para mostrar el cierre, en 0,62 s (papel.mjs).
// El guion (tiempos) es el mismo en las tres: el cierre se lee unos 2 s con todo puesto (en "producida", 0,1 s más).
// Para encender una variante se cambia esta línea y se publica. `hacer.mjs --variante` arma las otras para comparar.
// El dueño eligió la C el 12-11-2026 ("me gustó el barrido nuevo del papel de regalo rasgado").
export const VARIANTE = 'regalo';
export const VARIANTES = ['hoy', 'gorro', 'producida', 'regalo'];

// --- Zonas seguras (Reels, TikTok, Shorts) ----------------------------------------------------------------
// Las apps tapan los 220 px de arriba, los 420 de abajo y, de la mitad hacia abajo, lo que queda a la derecha
// de x=924 (la columna de botones). Nada importante va ahí.
export const SEGURO = { arriba: 220, abajo: H - 420, derecha: 924, mitad: H / 2 };
const MARGEN = 72;
const ANCHO_TEXTO = SEGURO.derecha - MARGEN; // 852: todo el texto de la hoja vive entre x=72 y x=924
const PIE = 1476; // el último texto de la hoja termina aquí (el encargo pide 1480 o antes)

// --- Reparto de la pantalla -------------------------------------------------------------------------------
const MARCA_Y = SEGURO.arriba + 6; // la pastilla con el logo: de y=226 a y=294
const MARCA_ALTO = 68;
const FOTO_ARRIBA = MARCA_Y + MARCA_ALTO + 30; // 324: la foto empieza 30 px bajo la pastilla
const FOTO_AIRE = 30; // de la foto a la hoja (ahí cae la sombra del producto)
const FOTO_ANCHO_ALTA = 2 * (SEGURO.derecha - W / 2); // 768: una foto alta baja de la mitad, así que no pasa de x=924
const FOTO_ANCHO_APAISADA = 1000; // una apaisada usa casi todo el ancho...
const FOTO_BAJO_APAISADA = SEGURO.mitad; // ...pero vive entera arriba de la mitad, donde no hay botones
const PROPORCION_APAISADA = 1.2; // desde esta proporción (ancho/alto) le conviene ir arriba
const ESTIRAR_MAX = 1.6; // una foto chica no se agranda más que esto: se vería borrosa
const RADIO = 64; // esquinas de la hoja
const MONO_ALTO = 120; // el moño del cierre se muestra a 160x120 (la capa es del doble)
// El logo dentro de la pastilla de la marca (capas.pastillaMarca): 44 px, a 14 del borde y centrado en el alto.
const LOGO_PASTILLA = { x: 14, lado: 44 };
const LOGO_GRANDE = 400; // la capa del logo del cierre (se muestra a la mitad)
// El Viejito Pascuero y el arbolito del cierre: abajo, a la izquierda (los botones están a la derecha) y bien
// separados de lo escrito (el dueño, 12-11-2026: "salen muy acoplados al texto, bájalos más"). Se apoyan 60 px
// bajo el borde de lo que dejan libre las apps: son adorno, no dicen nada, y la letra de las apps cae más abajo.
// Lo escrito del cierre se centra más arriba, entre y=220 y CIERRE_ABAJO.
const ADORNOS_PISO = SEGURO.abajo + 60; // 1560
const CIERRE_ABAJO = 1180;
const VIEJITO = { x: 30 }; // 280x308: de x=30 a 310 (la letra chica del cierre empieza más a la derecha)
const RINCON = { x: 700 }; // 200x170: de x=700 a 900 (los botones de las apps empiezan en x=924)
// Variantes con el gorro grande: el logo del cierre se muestra a 210 px (no 200) y el bloque del cierre, con el gorro
// encima, no cabe centrado: sube hasta terminar en CIERRE_ABAJO, y la punta del gorro puede entrar 40 px en la
// franja de arriba que tapan las apps (es adorno). Así lo escrito queda lejos del Viejito Pascuero (el dueño,
// 12-11-2026: "salen muy acoplados al texto").
const LOGO_GRANDE_GORRO = 420;
const GORRO_TOPE = SEGURO.arriba - 40; // 180
// El gorro de la pastilla de arriba (con la punta a la izquierda: a la derecha está "ComparaTech"), corrido unos px
// a la izquierda para que el ala no toque la "C".
const GORRO_PASTILLA = { corrX: -5, f: 4 };

/** Cuándo pasa cada cosa propia de las variantes, a partir del guion (los tiempos son los mismos en todas). */
export function tiemposDeVariante(T) {
  return {
    gorro: [T.cierre + 0.5, T.cierre + 0.82], // el gorro grande cae (desde arriba de la pantalla) y aquí se posa
    cinta: [T.cierre - 0.2, T.cierre + 0.25], // la cinta de "producida" barre la pantalla (0,45 s)...
    papel: [T.cierre - 0.38, T.cierre + 0.24], // el papel de "regalo" entra, lleva su moño y se rasga (0,62 s; empieza después de la portada)...
    adelanto: 0.1, // ...y detrás el cierre entra 0,1 s antes que en las otras (gorro incluido)
  };
}

function revisarVariante(variante) {
  if (!VARIANTES.includes(variante)) throw new Error(`No existe la variante "${variante}" de la plantilla navidad. Las que hay: ${VARIANTES.join(', ')}.`);
}

/** Texto de la consola: 0,5 */
const coma = (n, d = 1) => n.toFixed(d).replace('.', ',');

// --- A. El gancho -------------------------------------------------------------------------------------------
// El dato del descuento, tal cual: "45%" y, debajo, "de descuento". Sin descuento vale la baja medida por el
// sitio ("Bajó 12%" / "según nuestro historial": una baja del historial no es un descuento); sin ninguna de las
// dos no hay gancho y el video parte con el nombre. No hay preguntas del tipo "¿Buscas...?": adivinarían el
// producto.
/**
 * La frase de arriba del gancho, que se lee en el primer segundo: "Regalo por menos de $300 mil". Es la de
 * "impacto" (fraseDePrecio: el precio redondeado hacia arriba a dos cifras, así que siempre es cierta) con
 * "Regalo" adelante.
 */
export function fraseDeRegalo(precio) {
  const frase = fraseDePrecio(precio);
  return frase ? frase.replace(/^Por menos de /, 'Regalo por menos de ') : null;
}

async function armarGancho(producto, apaisada, dicho) {
  let trozos;
  let frases;
  let numeros;
  let letra;
  if (producto.descuento) {
    // "de descuento" cabe en un renglón: el número y la frase van más grandes que la baja del historial, y aun
    // así la hoja queda más baja (la foto se ve más grande). Con una foto apaisada la hoja tiene más sitio.
    trozos = [{ t: `${producto.descuento}%`, color: COLOR.cian }];
    frases = ['de descuento'];
    numeros = apaisada ? [320, 300, 280, 248, 216] : [236, 216, 200, 184, 168];
    letra = apaisada ? { tam: 132, alto: 164, espaciado: -3.2 } : { tam: 112, alto: 140, espaciado: -2.6 };
  } else if (producto.bajaHistorial) {
    trozos = [{ t: 'Bajó ' }, { t: `${producto.bajaHistorial}%`, color: COLOR.cian }];
    frases = ['según nuestro', 'historial'];
    numeros = apaisada ? [200, 184, 168, 152] : [168, 160, 152];
    letra = { tam: 80, alto: 100, espaciado: -2 };
  } else return null;
  let numero = null;
  for (const tam of numeros) {
    numero = await capas.renglon(trozos, { tam, alto: Math.round(tam * 1.3), peso: 800, espaciado: -0.03 * tam, anchoMax: ANCHO_TEXTO });
    if (numero) break;
  }
  if (!numero) throw new Error('No cabe el gancho del descuento');
  const PASO = 88; // de un renglón de la frase al siguiente (solo la baja del historial lleva dos)
  const filas = [];
  for (const f of frases) filas.push(await capas.renglon(f, { ...letra, peso: 800, anchoMax: ANCHO_TEXTO }));
  if (!filas.every(Boolean)) throw new Error('No cabe la frase del gancho');
  // La frase de arriba, en blanco: dice cuánto cuesta antes de que nadie alcance a deslizar. "Regalo por menos
  // de $300 mil" es más larga que la de "impacto": casi siempre queda en 60 o 64 px, y un precio de millones
  // ("Regalo por menos de $1,3 millones") puede bajar hasta 48.
  const textoTitulo = fraseDeRegalo(producto.precio);
  const titulo = textoTitulo
    ? await capas.renglonQueQuepa(textoTitulo, { peso: 800, color: COLOR.blanco, anchoMax: ANCHO_TEXTO }, [
        { tam: 84, alto: 102, espaciado: -1.8 },
        { tam: 76, alto: 92, espaciado: -1.6 },
        { tam: 68, alto: 84, espaciado: -1.4 },
        { tam: 64, alto: 80, espaciado: -1.2 },
        { tam: 60, alto: 76, espaciado: -1.1 },
        { tam: 56, alto: 70, espaciado: -1 },
        { tam: 52, alto: 66, espaciado: -0.9 },
        { tam: 48, alto: 62, espaciado: -0.8 },
      ])
    : null;
  if (titulo) dicho.push(titulo.texto);
  dicho.push(trozos.map((p) => p.t).join(''), frases.join(' '));
  const bajaTitulo = titulo ? titulo.h + 18 : 0;
  // Medidas desde el borde de arriba de las cifras del número. Entre el número y la frase, 36 px o algo más si
  // el número es muy grande (en 216 px, 41).
  const cuelga = numero.tinta.y1 - lineaBase(numero.tam, numero.h); // la "j" de "Bajó" baja de la línea
  const aire = Math.max(36, Math.round(0.19 * numero.tam), cuelga + 16);
  const y1 = Math.round(ALTO_MAYUSCULA * numero.tam + aire - arribaDeLetra(letra.tam, letra.alto));
  const ultima = filas[filas.length - 1];
  return {
    titulo: titulo ? { capa: titulo, y: 0 } : null,
    numero: { capa: numero, y: bajaTitulo + Math.round(-arribaDeLetra(numero.tam, numero.h)) },
    frases: filas.map((capa, i) => ({ capa, y: bajaTitulo + y1 + i * PASO })),
    alto: bajaTitulo + y1 + (filas.length - 1) * PASO + ultima.tinta.y1 + 2,
    relleno: 42,
  };
}

// --- B. Marca y nombre --------------------------------------------------------------------------------------
async function armarNombre(producto, apaisada, dicho) {
  const B = { kicker: null, nombre: [] };
  let y = 0;
  if (producto.marca) {
    const capa = await capas.renglonQueQuepa(producto.marca.toLocaleUpperCase('es'), { peso: 800, color: COLOR.cian, anchoMax: ANCHO_TEXTO, alto: 44 }, [
      { tam: 34, espaciado: 5 },
      { tam: 30, espaciado: 3.5 },
      { tam: 26, espaciado: 2.5 },
      { tam: 22, espaciado: 1.5 },
    ]);
    B.kicker = { capa, y: 0 };
    dicho.push(capa.texto);
    y = 52;
  }
  // El nombre, en dos renglones como máximo. Con una foto apaisada la hoja tiene más sitio: letra más grande.
  const pasos = (apaisada ? [76, 68, 60, 54, 48, 42, 38] : [64, 58, 52, 46, 42, 38]).map((tam) => ({ tam, alto: Math.round(tam * 1.16), espaciado: -0.018 * tam }));
  const nombre = await capas.bloque(producto.nombre, { anchoMax: ANCHO_TEXTO, peso: 600, pasos });
  B.nombre = nombre.capas.map((capa, i) => ({ capa, y: y + i * nombre.alto }));
  dicho.push(nombre.filas.join(' '));
  const ultima = B.nombre[B.nombre.length - 1];
  B.alto = Math.round(ultima.y + lineaBase(nombre.tam, nombre.alto) + 0.22 * nombre.tam);
  // impacto: "Envío gratis" y "Full" van aquí, bajo el nombre, y no en la escena del precio (el dueño, 04-11-2026:
  // "se ve muy junto"). Cada momento dice poco y se lee de un vistazo.
  B.etiquetas = [];
  const lista = [];
  if (producto.envioGratis) lista.push(await capas.etiquetaEnvio(false));
  if (producto.full) lista.push(await capas.etiquetaFull(false));
  if (lista.length) {
    let xe = 0;
    const ye = B.alto + 40;
    for (const capa of lista) {
      B.etiquetas.push({ capa, x: xe, y: ye });
      dicho.push(capa.texto);
      xe += capa.w + 18;
    }
    B.alto = ye + lista[0].h;
  }
  B.relleno = Math.round(40 - (B.kicker ? arribaDeLetra(B.kicker.capa.tam, 44) : arribaDeLetra(nombre.tam, nombre.alto)));
  return B;
}

// --- C. El precio -------------------------------------------------------------------------------------------
async function armarPrecio(producto, dicho) {
  const C = { nombre: [], pastilla: null, lista: [], tachado: null, etiquetas: [], pie: [] };
  // impacto: aquí van solo el precio, el descuento y una línea de letra chica, con harto aire (el dueño,
  // 04-11-2026: "se ve todo muy saturado y junto"). El nombre y las etiquetas ya salieron en B.
  let y = 0;

  // El precio, en unos 170 px. Cae desde más grande: el tamaño más grande con que cabe sin pasar de x=924.
  const precio = await capas.capaPrecio(producto.precio, { anchoMax: ANCHO_TEXTO, tamMax: 196 });
  C.precio = { capa: precio, y, desde: limitar((ANCHO_TEXTO - 2) / (precio.tinta.x1 + 1), 1, 1.36) };
  dicho.push(precio.texto);
  y += precio.h + 44;

  // La fila del descuento: pastilla grande ("−45%"), al lado "sin descuento" sobre "$399.990" (la cifra tachada
  // que pone el vendedor, que se tacha). Las etiquetas van en su propio renglón, debajo: apiladas al lado se veía
  // todo pegado. Todo pegado a la izquierda, lejos de los botones.
  const etiquetas = async (chicas) => {
    const lista = [];
    if (producto.envioGratis) lista.push(await capas.etiquetaEnvio(chicas));
    if (producto.full) lista.push(await capas.etiquetaFull(chicas));
    return lista;
  };
  const hayEtiquetas = false; // impacto: las etiquetas van en B
  const conLista = Boolean(producto.descuento);
  const textoPastilla = conLista ? `${MENOS}${producto.descuento}%` : producto.bajaHistorial ? `Bajó ${producto.bajaHistorial}%` : null;
  let etiquetasAbajo = hayEtiquetas;
  if (textoPastilla) {
    // De la mejor forma a la más apretada: primero con las etiquetas al lado, después con las etiquetas abajo.
    // El "−N%" nunca baja de 90 px; "Bajó N%" es más largo y puede bajar hasta 72.
    const tamanos = conLista
      ? [{ p: 96, a: 34, b: 50 }, { p: 90, a: 30, b: 46 }, { p: 90, a: 28, b: 40 }, { p: 90, a: 26, b: 35 }]
      : [{ p: 90, a: 32, b: 32 }, { p: 80, a: 30, b: 30 }, { p: 72, a: 28, b: 28 }];
    const renglones = conLista ? ['sin descuento', formatoPrecio(producto.precioLista)] : ['según nuestro', 'historial'];
    let armado = null;
    for (const alLado of [false]) {
      for (const m of tamanos) {
        const pastilla = await capas.pastillaDescuento(textoPastilla, m.p);
        const a = await capas.renglon(renglones[0], { tam: m.a, alto: m.a + 8, peso: 600, anchoMax: ANCHO_TEXTO });
        const b = await capas.renglon(renglones[1], { tam: m.b, alto: m.b + 10, peso: 600, anchoMax: ANCHO_TEXTO });
        if (!a || !b) continue;
        const lado = alLado ? await etiquetas(true) : [];
        const anchoBloque = Math.max(a.w, b.w);
        const total = pastilla.w + 22 + anchoBloque + (alLado ? 28 + Math.max(...lado.map((e) => e.w)) : 0);
        if (total > ANCHO_TEXTO) continue;
        armado = { pastilla, a, b, lado, anchoBloque };
        break;
      }
      if (armado) break;
    }
    if (!armado) throw new Error('No cabe la fila del descuento');
    const { pastilla, a, b, lado } = armado;
    const altoFila = Math.max(pastilla.h, lado.length * 46 + (lado.length - 1) * 8);
    C.pastilla = { capa: pastilla, x: 0, y: y + Math.round((altoFila - pastilla.h) / 2) };
    const xb = pastilla.w + 28;
    const yb = y + Math.round((altoFila - (a.h + b.h)) / 2);
    C.lista = [
      { capa: a, x: xb, y: yb },
      { capa: b, x: xb, y: yb + a.h },
    ];
    // El tachado cruza las cifras del precio sin descuento, de izquierda a derecha.
    if (conLista) C.tachado = { x: xb + b.tinta.x0 - 6, y: yb + a.h + Math.round((b.tinta.y0 + b.tinta.y1) / 2) - 1, w: b.tinta.x1 - b.tinta.x0 + 13 };
    dicho.push(textoPastilla);
    if (conLista) dicho.push(renglones[0], { texto: renglones[1], nota: 'tachado' });
    else dicho.push(renglones.join(' '));
    etiquetasAbajo = hayEtiquetas && lado.length === 0;
    if (lado.length) {
      const xe = xb + armado.anchoBloque + 28;
      let ye = y + Math.round((altoFila - (lado.length * 46 + (lado.length - 1) * 8)) / 2);
      for (const capa of lado) {
        C.etiquetas.push({ capa, x: xe, y: ye });
        ye += 54;
      }
    }
    y += altoFila + 60;
  }
  if (etiquetasAbajo) {
    // Sin fila de descuento (o si al lado no cabían): las etiquetas van en su propio renglón.
    let xe = 0;
    for (const capa of await etiquetas(false)) {
      C.etiquetas.push({ capa, x: xe, y: y + 2 });
      xe += capa.w + 18;
    }
    y += 58 + 44;
  }
  for (const e of C.etiquetas) dicho.push(e.capa.texto);

  // La letra chica: de dónde sale el precio y cuándo se revisó. En 34 px no cabe en un renglón entre el margen
  // y la columna de botones (mide 888 px y hay 852), así que va en dos.
  // impacto: en un solo renglón si cabe, así la foto no se achica tanto. Si no cabe, en dos como en estudio.
  // Con el precio de otra tienda (Paris, Samsung, Xiaomi), la letra chica dice cuál.
  const fuente = producto.tienda ?? 'Mercado Libre';
  const junta = producto.revisado ? `Precio revisado en ${fuente} ${producto.revisado.fecha} ${producto.revisado.hora}` : `Precio en ${fuente}`;
  const unaSola = await capas.renglon(junta, { tam: 32, alto: 42, peso: 400, color: COLOR.nota, anchoMax: ANCHO_TEXTO });
  const notas = unaSola
    ? [junta]
    : [`Precio revisado ${producto.revisado.fecha} ${producto.revisado.hora}`, producto.tienda ? `Precio en ${producto.tienda}` : 'Precios en Mercado Libre'];
  for (const [i, nota] of notas.entries()) {
    const capa = i === 0 && unaSola ? unaSola : await capas.renglon(nota, { tam: 34, alto: 42, peso: 400, color: COLOR.nota, anchoMax: ANCHO_TEXTO });
    if (!capa) throw new Error(`No cabe la nota: ${nota}`);
    C.pie.push({ capa, y: y + i * 48 });
    dicho.push(nota);
  }
  C.alto = Math.round(y + (notas.length - 1) * 48 + lineaBase(34, 42) + 2);
  C.relleno = Math.round(64 - precio.tinta.y0);
  return C;
}

// --- Z. El cierre -------------------------------------------------------------------------------------------
async function armarCierre(producto, cta, dicho, gorro = null) {
  const Z = {};
  // Con el gorro grande (variantes "gorro" y "producida") el logo va a 210 px y el gorro sube sobre él.
  const ladoCapa = gorro ? LOGO_GRANDE_GORRO : LOGO_GRANDE;
  Z.lado = ladoCapa / 2; // como se muestra
  Z.logo = await capas.logoGrande(ladoCapa); // se muestra a la mitad
  Z.luz = resplandor(960, 960, 0.2);
  Z.marca = await capas.nombreMarca(96);
  // La llamada: en negrita, de 76 px o más si cabe en dos renglones; si es larga baja hasta 40 px y, si ni así,
  // se corta con puntos suspensivos. Va centrada y nunca pasa de x=924 (768 px de ancho).
  const ancho = 2 * (SEGURO.derecha - W / 2);
  const llamada = await capas.bloque(cta, { anchoMax: ancho, peso: 800, pasos: [88, 82, 76, 68, 60, 52, 46, 40].map((tam) => ({ tam, alto: Math.round(tam * 1.14), espaciado: -0.022 * tam })) });
  Z.llamada = llamada.capas;
  Z.llamadaAlto = llamada.alto;
  Z.llamadaTam = llamada.tam;
  dicho.push(llamada.filas.join(' '));
  Z.llamadaCortada = llamada.filas.join(' ') !== cta ? llamada.filas.join(' ') : null;
  Z.pie = [];
  // Los videos de tiendas: el link del perfil no lleva a esos productos, pero el buscador del sitio sí los encuentra.
  const notas = [producto.enSitio ? 'Búscalo en comparatech.cl' : 'Link de compra en el perfil'];
  if (producto.revisado) notas.push(`Precio revisado ${producto.revisado.fecha} ${producto.revisado.hora}`);
  for (const nota of notas) Z.pie.push(await capas.renglon(nota, { tam: 34, alto: 44, peso: 400, color: COLOR.nota, anchoMax: ancho }));
  // El bloque entero va centrado en la zona que las apps dejan libre. navidad: entre ComparaTech y la llamada va
  // el moño (160x120) en vez de la línea cian de "impacto".
  const altoLlamada = Z.llamada.length * Z.llamadaAlto;
  // Con el gorro grande: lo que el gorro sube sobre el borde de arriba del logo (su capa empieza ahí).
  const sobreLogo = gorro ? Math.max(0, Math.round(-gorro.dy)) : 0;
  const total = sobreLogo + Z.lado + 20 + Z.marca.h + 18 + MONO_ALTO + 22 + altoLlamada + 30 + Z.pie.length * 44;
  let y = Math.round((SEGURO.arriba + CIERRE_ABAJO) / 2 - total / 2);
  // Con el gorro grande no cabe centrado: sube hasta terminar en CIERRE_ABAJO, sin que el gorro pase de y=180.
  if (gorro) y = Math.max(GORRO_TOPE, Math.min(y, CIERRE_ABAJO - total));
  y += sobreLogo;
  Z.logoY = y + Z.lado / 2; // centro del logo
  y += Z.lado + 20;
  Z.marcaY = y;
  y += Z.marca.h + 18;
  Z.monoY = y + MONO_ALTO / 2; // centro del moño
  y += MONO_ALTO + 22;
  Z.llamadaY = y;
  y += altoLlamada + 30;
  Z.pieY = y;
  return Z;
}

/** El sitio para la foto entre `arriba` y `abajo`, sin pasar de `anchoMax` ni estirar la foto más de la cuenta. */
function caja(foto, arriba, abajo, anchoMax) {
  const w = Math.min(anchoMax, foto.original.w * ESTIRAR_MAX);
  const h = Math.min(abajo - arriba, foto.original.h * ESTIRAR_MAX, w / foto.proporcion);
  return { w: h * foto.proporcion, h, cx: W / 2, cy: (arriba + abajo) / 2 };
}

/**
 * Dibuja todas las capas del producto y resuelve las medidas. Se hace una sola vez por video.
 * Devuelve la escena (lo que necesita el pintor) con `dicho`: todo el texto que va a salir escrito (cada
 * entrada es un texto o { texto, nota }), en el orden en que aparece.
 */
export async function preparar(producto, cta, { zonas = false, variante = VARIANTE } = {}) {
  revisarVariante(variante);
  const dicho = ['ComparaTech'];
  const leida = await leerFoto(producto.foto); // primero la foto: si no se puede leer, no se arma nada
  const apaisada = leida.proporcion >= PROPORCION_APAISADA;
  const L = { marca: await capas.pastillaMarca(MARCA_ALTO), luzBaja: resplandor(1500, 800, 0.17) };
  // Variantes "gorro" y "producida": el gorro grande para el logo del cierre (210 px) y para el de la pastilla.
  const conGorro = variante !== 'hoy';
  const gorroGrande = conGorro ? gorroParaLogo(LOGO_GRANDE_GORRO / 2) : null;
  const A = await armarGancho(producto, apaisada, dicho);
  const B = await armarNombre(producto, apaisada, dicho);
  const C = await armarPrecio(producto, dicho);
  const Z = await armarCierre(producto, cta, dicho, gorroGrande);
  // Los adornos (moño, chispas, gorros, Viejito Pascuero, arbolito): no son texto, no van en `dicho`.
  const N = await capasDeAdornos({ logoChico: LOGO_PASTILLA.lado, logoGrande: LOGO_GRANDE });
  if (conGorro) {
    N.gorroReal = gorroGrande;
    N.gorroPastilla = gorroParaLogo(LOGO_PASTILLA.lado, { espejo: true, f: GORRO_PASTILLA.f });
    N.nieveBorde = nieveDelBorde();
  }
  const escenas = { A, B, C };
  const claves = A ? ['A', 'B', 'C'] : ['B', 'C'];

  // Dónde queda el borde de arriba de la hoja en cada momento y dónde va la foto.
  const tope = {};
  const cajas = {};
  if (apaisada) {
    // Foto apaisada: vive entera arriba de la mitad de la pantalla y la hoja sube hasta ella (sin hueco entre
    // las dos). La hoja no se mueve; cada momento va centrado en el alto que le queda.
    // En impacto la escena del precio va aparte: lleva más aire, así que ahí la hoja sube y la foto se achica.
    const antes = claves.filter((k) => k !== 'C');
    const topeContenido = Math.min(...antes.map((k) => PIE - escenas[k].relleno - escenas[k].alto)); // más abajo, algo no cabría
    const libre = Math.min(FOTO_BAJO_APAISADA, topeContenido - FOTO_AIRE);
    const c = caja(leida, FOTO_ARRIBA, libre, FOTO_ANCHO_APAISADA);
    const fijo = Math.min(topeContenido, Math.max(Math.round(FOTO_ARRIBA + c.h + FOTO_AIRE), topeContenido - 70));
    const fin = Math.min(FOTO_BAJO_APAISADA, fijo - FOTO_AIRE);
    for (const k of antes) {
      tope[k] = fijo;
      cajas[k] = { ...c, cy: (FOTO_ARRIBA + fin) / 2 };
    }
    tope.C = Math.min(fijo, PIE - C.relleno - C.alto);
    const cC = caja(leida, FOTO_ARRIBA, Math.min(FOTO_BAJO_APAISADA, tope.C - FOTO_AIRE), FOTO_ANCHO_APAISADA);
    cajas.C = { ...cC, cy: (FOTO_ARRIBA + Math.min(FOTO_BAJO_APAISADA, tope.C - FOTO_AIRE)) / 2 };
  } else {
    // Foto alta o cuadrada: la hoja mide lo que mide lo que dice, así la foto ocupa todo el resto.
    for (const k of claves) {
      tope[k] = PIE - escenas[k].relleno - escenas[k].alto;
      cajas[k] = caja(leida, FOTO_ARRIBA, tope[k] - FOTO_AIRE, FOTO_ANCHO_ALTA);
    }
  }
  if (!A) {
    tope.A = tope.B;
    cajas.A = cajas.B;
  }
  // Desde el borde de la hoja hasta donde empieza lo escrito, en cada momento. Si sobra alto (foto apaisada),
  // lo escrito baja un poco para quedar centrado, pero sin despegarse de la foto.
  const des = {};
  // En impacto lo escrito se centra en todo el alto que queda: con foto apaisada sobraba media pantalla vacía.
  for (const k of claves) des[k] = escenas[k].relleno + limitar(Math.floor((PIE - tope[k] - escenas[k].relleno - escenas[k].alto) / 2), 0, 420);

  // La foto, al tamaño más grande que se va a mostrar. Si en la escena del precio se muestra bastante más
  // chica que su archivo, ahí se usa una copia achicada (se ve más fina que achicarla cuadro a cuadro).
  const anchoMax = Math.max(cajas.A.w, cajas.B.w, cajas.C.w);
  const foto = await prepararFoto(leida, anchoMax);
  const k = cajas.C.w / foto.caja.w;
  const fotoC = k < 0.9 ? await achicar(foto, k) : foto;

  const avisos = [];
  const estirada = anchoMax / leida.original.w;
  if (estirada > 1.25) avisos.push(`la foto es chica (el producto mide ${leida.original.w}x${leida.original.h} px): se muestra a ${Math.round(anchoMax)} px de ancho, ${coma(estirada)} veces su tamaño${estirada >= ESTIRAR_MAX - 0.01 ? ' (el tope, para que no se vea borrosa)' : ''}.`);
  if (Z.llamadaCortada) avisos.push(`la llamada del cierre es muy larga: ni en 40 px cabe en dos renglones, así que sale cortada ("${Z.llamadaCortada}").`);
  if (leida.modo === 'lamina') avisos.push('la foto no viene sobre fondo blanco: se muestra entera, como una lámina con sombra.');

  return {
    L, A, B, C, Z, N, tope, des, cajas, foto, fotoC, apaisada, zonas, dicho, avisos,
    variante,
    medidas: {
      foto: leida.modo,
      original: leida.original,
      gancho: A ? `${Math.round(cajas.A.w)}x${Math.round(cajas.A.h)}` : null,
      nombre: `${Math.round(cajas.B.w)}x${Math.round(cajas.B.h)}`,
      precio: `${Math.round(cajas.C.w)}x${Math.round(cajas.C.h)}`,
      precioTam: C.precio.capa.tam,
      llamadaTam: Z.llamadaTam,
    },
  };
}

/**
 * El guion: en qué segundo pasa cada cosa. Sin gancho (producto sin descuento ni baja) el video parte con el
 * nombre y el precio llega antes.
 */
export function tiempos(conGancho) {
  const T = {};
  // El primer cuadro es la portada del video en las grillas: nace completo, con su texto ya puesto.
  T.ganchoSale = conGancho ? 1.4 : null; // el gancho se va (termina de irse a los 1,68)
  T.cambio = conGancho ? [1.5, 2.0] : null; // la hoja y la foto se acomodan para el nombre
  T.nombre = conGancho ? 1.78 : -1; // entran la marca y el nombre
  T.sube = conGancho ? 3.2 : 2.5; // la hoja sube para el precio (impacto: el nombre lleva también las etiquetas)
  T.nombreSale = T.sube - 0.08;
  T.subida = [T.sube, T.sube + 0.32]; // rápido: cuando el precio empieza a caer la hoja ya casi llegó
  T.precio = T.sube + 0.22; // el precio empieza a caer...
  T.golpe = T.sube + 0.4; // ...y aquí pega (3,3 s con gancho)
  T.descuento = T.golpe + 0.3;
  T.lista = T.golpe + 0.46;
  T.tachado = [T.golpe + 0.74, T.golpe + 1.04];
  T.etiquetas = T.golpe + 1.2;
  T.pie = T.golpe + 1.6;
  T.brillo = [T.golpe + 3.0, T.golpe + 3.7]; // un brillo pasa por el descuento y el precio, con todo ya quieto
  T.cierre = conGancho ? 7.3 : 6.9; // la hoja sube del todo (antes que en estudio: el cierre largo hacía deslizar)
  T.portada = T.cierre - 0.4; // el cuadro que se guarda con --portada: la escena del precio completa
  // El texto del cierre termina de entrar a los 1,1 s: con 3,3 se lee unos 2 s (antes, 1,7 dejaba medio segundo;
  // el dueño lo notó el 11-11-2026).
  T.fin = T.cierre + 3.3;
  return T;
}

/** Ocho momentos para la hoja de contactos, con su rótulo. */
export function momentos(T) {
  const g = T.ganchoSale != null;
  return [
    { t: 0, rotulo: 'cuadro 0 (portada)' },
    g ? { t: 0.9, rotulo: 'gancho' } : { t: 1.2, rotulo: 'nombre y marca' },
    g ? { t: 2.8, rotulo: 'nombre y etiquetas' } : { t: T.precio + 0.1, rotulo: 'el precio cae' },
    { t: T.golpe + 0.04, rotulo: 'golpe del precio' },
    { t: T.golpe + 0.62, rotulo: 'después del golpe' },
    { t: T.portada, rotulo: 'precio completo' },
    { t: T.cierre + 0.3, rotulo: 'entra el cierre' },
    { t: T.fin - 0.3, rotulo: 'cierre' },
  ];
}

/**
 * Devuelve pintar(lienzo, segundo): dibuja el cuadro completo de ese instante. No recuerda nada de un cuadro
 * a otro, así que los cuadros se pueden pintar en cualquier orden y en varios hilos a la vez.
 */
export function pintor(escena, T) {
  const { L, A, B, C, Z, N, tope, des, cajas, foto, fotoC, apaisada, zonas, variante = 'hoy' } = escena;
  const conGorro = variante !== 'hoy';
  const conCinta = variante === 'producida';
  const V = tiemposDeVariante(T);
  const fondo = fondoEstudio();
  pintarCable(fondo); // navidad: el cable de la guirnalda va pintado en el fondo; las ampolletas, cuadro a cuadro
  poner(fondo, L.marca, MARGEN, MARCA_Y);
  // navidad: el gorro sobre el logo de la pastilla (asoma unos px por arriba de ella). El gorro grande de las
  // variantes se pinta cuadro a cuadro, después de las ampolletas (así su luz no lo tiñe).
  const logoY = MARCA_Y + (MARCA_ALTO - LOGO_PASTILLA.lado) / 2;
  if (!conGorro) poner(fondo, N.gorroChico, MARGEN + LOGO_PASTILLA.x + GORRO_EN_LOGO.x * LOGO_PASTILLA.lado, logoY + GORRO_EN_LOGO.y * LOGO_PASTILLA.lado);
  const gorroPastilla = conGorro ? { capa: N.gorroPastilla, ...lugarGorroPastilla(N.gorroPastilla) } : null;
  const chispasCinta = conCinta ? chispasDeCinta() : null;
  const conPapel = variante === 'regalo';
  const papel = conPapel ? { bordes: bordesRotos(), chispas: chispasDelPapel(), mono: monoDorado(N.mono) } : null;
  // El cruce del precio al cierre: la cinta, el papel de regalo o ninguno (la hoja sube, como hoy).
  const cruce = conCinta ? V.cinta : conPapel ? V.papel : null;
  let otro = null; // el cuadro del cierre mientras pasa la cinta (uno por hilo: cada hilo tiene su pintor)
  const hoja = hojaOscura({ radio: RADIO });
  const luces = ampolletas();
  const nieve = copos();
  // Cuánto ha caído la nieve hasta el segundo t. Corre pareja y se apura un momento cuando la hoja sube (para el
  // precio, apenas; para el cierre, más): sumar en vez de cambiar la velocidad evita que los copos salten.
  const avanceNieve = (tt) =>
    tt + 0.22 * suave.entraSale(fase(tt, T.subida[0] - 0.05, T.subida[1] + 0.35)) + 0.85 * suave.entraSale(fase(tt, T.cierre - 0.1, T.cierre + 1.0));
  // Las chispas doradas que saltan cuando pega el precio: dónde (respecto del precio), cuándo y de qué tamaño.
  // Nunca a la derecha de x=924 (la columna de botones de las apps).
  const precioW = C.precio.capa.tinta.x1;
  const precioH = C.precio.capa.h;
  const chispas = [
    { dx: precioW + 26, dy: -18, cuando: 0.02, tam: 0.62, oro: true },
    { dx: precioW * 0.62, dy: -44, cuando: 0.1, tam: 0.42, oro: false },
    { dx: precioW - 24, dy: precioH + 6, cuando: 0.16, tam: 0.48, oro: true },
    { dx: precioW * 0.18, dy: -30, cuando: 0.22, tam: 0.36, oro: true },
    { dx: precioW + 6, dy: precioH * 0.42, cuando: 0.3, tam: 0.3, oro: false },
  ].map((c) => ({ ...c, dx: Math.min(c.dx, SEGURO.derecha - MARGEN - 20) }));
  const BLANCO = [255, 255, 255];
  const CIAN = rgb(COLOR.cian);
  const DESTELLO = [150, 232, 255]; // cian claro: el golpe de luz cuando pega el precio
  const x = MARGEN;

  // El acercamiento: la foto crece despacio todo el tiempo y llega con un pequeño impulso en el primer segundo.
  // La caja de cada momento es su tamaño máximo: nunca la pasa.
  const impulso = (t) => 0.01 * (1 - suave.sale(fase(t, 0, 0.8)));
  const zoomCorrido = (t) => 0.985 + 0.015 * fase(t, 0, T.cierre + 0.5) - impulso(t);
  const zoomAntes = (t) => 0.985 + 0.015 * fase(t, 0, T.sube) - impulso(t);
  const zoomPrecio = (t) => 0.995 + 0.005 * fase(t, T.sube, T.cierre + 0.5);
  // El número del gancho late una vez al empezar, sin pasarse nunca de x=924.
  const latidoMax = A ? Math.min(0.05, (ANCHO_TEXTO - 2) / (A.numero.capa.tinta.x1 + 1) - 1) : 0;

  /** Aparece con una subida corta. */
  const asomar = (dst, capa, xx, yy, p, desde = 14, opacidad = 1) => {
    if (p <= 0) return;
    const e = suave.sale(p);
    poner(dst, capa, xx, yy + (1 - e) * desde, e * opacidad);
  };
  /** Un brillo que cruza la capa una vez mientras `p` va de 0 a 1; fuera de eso, la capa tal cual. */
  const conBrillo = (dst, capa, xx, yy, opacidad, p, color, ancho = 210, fuerza = 0.85) => {
    if (p > 0 && p < 1) ponerConBrillo(dst, capa, xx, yy, opacidad, xx + mezcla(-ancho - 50, capa.w + ancho + 50, suave.entraSale(p)), ancho, color, fuerza);
    else poner(dst, capa, xx, yy, opacidad);
  };

  /**
   * Pinta el cuadro del segundo `t`. `modo` es 'todo' (lo normal), 'precio' (la escena del precio sin irse: lo que
   * queda delante de la cinta) o 'cierre' (el cierre ya puesto, sin la hoja subiendo: lo que queda detrás).
   */
  function cuadro(dst, t, modo) {
    const pAB = T.cambio ? suave.entraSale(fase(t, T.cambio[0], T.cambio[1])) : 1;
    const pBC = suave.entraSale(fase(t, T.subida[0], T.subida[1]));
    const pZ = modo === 'precio' ? 0 : modo === 'cierre' ? 1 : suave.entraSale(fase(t, T.cierre, T.cierre + 0.55));
    const g = t - T.golpe; // segundos desde que pegó el precio
    const sacudida = g >= 0 && g < 0.6 ? 7 * Math.exp(-9 * g) * Math.cos(26 * g) : 0;
    const borde = Math.round(mezcla(mezcla(mezcla(tope.A, tope.B, pAB), tope.C, pBC) + sacudida, -120, pZ));

    // 1. Fondo de estudio con la pastilla de la marca (solo lo que no tapa la hoja).
    const filas = Math.max(0, Math.min(H, borde + RADIO));
    dst.set(fondo.subarray(0, filas * W * 3));
    // navidad: las ampolletas de la guirnalda, que titilan. La hoja las tapa cuando sube del todo.
    if (filas > 0) pintarAmpolletas(dst, t, luces, filas);
    // Variantes: el gorro grande de la pastilla (la hoja lo tapa cuando sube).
    if (gorroPastilla && filas > gorroPastilla.y) poner(dst, gorroPastilla.capa, gorroPastilla.x, gorroPastilla.y, 1, [0, 0, W, filas]);

    // 2. La foto: se acerca despacio todo el tiempo y se acomoda cuando la hoja cambia de alto.
    if (filas > FOTO_ARRIBA - 40) {
      const zoom = apaisada ? zoomCorrido(t) : mezcla(zoomAntes(t), zoomPrecio(t), pBC);
      const w = mezcla(mezcla(cajas.A.w, cajas.B.w, pAB), cajas.C.w, pBC) * zoom;
      const cy = mezcla(mezcla(cajas.A.cy, cajas.B.cy, pAB), cajas.C.cy, pBC);
      const f = pBC > 0.5 ? fotoC : foto; // el cambio de copia cae en pleno movimiento: no se ve
      const escala = w / f.caja.w;
      const h = f.caja.h * escala;
      const xx = W / 2 - w / 2;
      const yy = cy - h / 2;
      if (f.modo === 'fundida') sombraDeApoyo(dst, W / 2, yy + h + Math.max(10, w * 0.012), w * 0.47, Math.max(12, w * 0.026), 0.2, filas);
      ponerFoto(dst, f.img, xx - f.caja.x * escala, yy - f.caja.y * escala, escala, filas);
    }

    // 3. La hoja, con una luz cian muy leve al fondo (ahí las apps ponen su texto: no lleva nada nuestro) y,
    //    cuando pega el precio, un golpe de luz que se apaga en menos de medio segundo.
    hoja(dst, borde);
    poner(dst, L.luzBaja, W / 2 - L.luzBaja.w / 2, H + 60 - L.luzBaja.h / 2, 1, [0, Math.max(0, borde + RADIO), W, H]);
    if (g >= 0 && g < 0.45) destelloHoja(dst, borde, RADIO, DESTELLO, 0.24 * (1 - g / 0.45) ** 2);
    // navidad: la nieve cae sobre la hoja (nunca sobre la foto ni el fondo claro), detrás de lo escrito.
    pintarNieve(dst, t, nieve, borde + 8, avanceNieve);
    // Variantes: la nieve acumulada sobre el borde de la hoja (sube con ella).
    if (conGorro) pintarNieveDelBorde(dst, borde, RADIO, N.nieveBorde);

    // 4. Lo que dice la hoja. Todo cuelga de su borde de arriba. En el modo 'cierre' no hay nada de esto.
    // A. El gancho: está completo desde el cuadro 0. El número late una vez y lo cruza un brillo; después se va.
    if (A && t < T.ganchoSale + 0.4 && modo !== 'cierre') {
      const o = borde + des.A;
      const sale = suave.entra(fase(t, T.ganchoSale, T.ganchoSale + 0.2));
      if (sale < 1) {
        const c = A.numero.capa;
        const yy = o + A.numero.y - sale * 36;
        const latido = 1 + latidoMax * Math.sin(Math.PI * fase(t, 0.1, 0.5));
        if (latido > 1.0005) ponerEscalada(dst, c, x, yy + c.h / 2, latido, 1, [0, 0.5]);
        else conBrillo(dst, c, x, yy, 1 - sale, sale > 0 ? 0 : fase(t, 0.55, 1.2), [235, 250, 255], 220, 0.9);
      }
      if (A.titulo) {
        const s = suave.entra(fase(t, T.ganchoSale, T.ganchoSale + 0.2));
        if (s < 1) poner(dst, A.titulo.capa, x, o + A.titulo.y - s * 30, 1 - s);
      }
      A.frases.forEach(({ capa, y }, i) => {
        const s = suave.entra(fase(t, T.ganchoSale + 0.04 * (i + 1), T.ganchoSale + 0.04 * (i + 1) + 0.2));
        if (s < 1) poner(dst, capa, x, o + y - s * 30, 1 - s);
      });
    }

    // B. La marca y el nombre: suben desde detrás de su línea. Se van justo antes de que suba el precio.
    const saleB = suave.entra(fase(t, T.nombreSale, T.nombreSale + 0.16));
    if (t >= T.nombre && saleB < 1 && modo !== 'cierre') {
      const o = borde + des.B - saleB * 24;
      if (B.kicker) {
        const p = suave.sale(fase(t, T.nombre, T.nombre + 0.32));
        poner(dst, B.kicker.capa, x - (1 - p) * 24, o + B.kicker.y, p * (1 - saleB));
      }
      B.nombre.forEach(({ capa, y }, i) => {
        const entra = fase(t, T.nombre + 0.06 + 0.08 * i, T.nombre + 0.06 + 0.08 * i + 0.45);
        if (entra <= 0) return;
        const e = suave.saleFuerte(entra);
        const yy = o + y;
        poner(dst, capa, x, yy + (1 - e) * capa.h * 0.85, Math.min(1, entra * 3.5) * (1 - saleB), [x, yy, x + capa.w, yy + capa.h]);
      });
      B.etiquetas.forEach((e, i) => asomar(dst, e.capa, x + e.x, o + e.y, fase(t, T.nombre + 0.4 + 0.1 * i, T.nombre + 0.7 + 0.1 * i), 14, 1 - saleB));
    }

    // C. El precio. Se apaga cuando la hoja sube al cierre.
    const dentro = modo === 'precio' ? 1 : 1 - fase(t, T.cierre - 0.04, T.cierre + 0.2);
    if (t >= T.sube && dentro > 0 && modo !== 'cierre') {
      const o = borde + des.C;
      C.nombre.forEach(({ capa, y }, i) => asomar(dst, capa, x, o + y, fase(t, T.sube + 0.12 + 0.05 * i, T.sube + 0.4 + 0.05 * i), 14, dentro));

      // El precio cae desde más grande, pega y rebota apenas. Siempre es el precio real: no hay conteo.
      const tp = t - T.precio;
      if (tp >= 0) {
        const c = C.precio.capa;
        const yy = o + C.precio.y;
        const caida = T.golpe - T.precio;
        let escala;
        if (tp < caida) escala = mezcla(C.precio.desde, 0.965, suave.entra(tp / caida));
        else {
          const r = tp - caida;
          escala = Math.min(C.precio.desde, 1 - 0.035 * Math.exp(-10 * r) * Math.cos(26 * r)); // el rebote tampoco pasa de x=924
        }
        if (Math.abs(escala - 1) < 0.0015) escala = 1;
        // Se achica hacia su esquina de arriba a la izquierda: mientras cae crece hacia abajo, donde todavía no
        // hay nada, y así no pisa el nombre.
        if (escala !== 1) ponerEscalada(dst, c, x, yy + c.h * 0.08, escala, Math.min(1, tp / 0.07) * dentro, [0, 0.08]);
        else {
          const p1 = fase(t, T.golpe + 0.25, T.golpe + 0.95);
          conBrillo(dst, c, x, yy, dentro, p1 > 0 && p1 < 1 ? p1 : fase(t, T.brillo[0] + 0.15, T.brillo[1] + 0.25), CIAN);
        }
      }

      // El descuento salta a su lugar; después aparece el precio sin descuento y se tacha solo.
      if (C.pastilla) {
        const pd = fase(t, T.descuento, T.descuento + 0.36);
        if (pd > 0) {
          const c = C.pastilla.capa;
          const xx = x + C.pastilla.x;
          const yy = o + C.pastilla.y;
          if (pd < 1) ponerEscalada(dst, c, xx + c.w / 2, yy + c.h / 2, 0.5 + 0.5 * suave.rebote(pd), Math.min(1, pd * 4) * dentro);
          else conBrillo(dst, c, xx, yy, dentro, fase(t, T.brillo[0], T.brillo[1]), BLANCO, 110, 0.75);
        }
        const pl = suave.sale(fase(t, T.lista, T.lista + 0.3));
        if (pl > 0) for (const pieza of C.lista) poner(dst, pieza.capa, x + pieza.x + (1 - pl) * 26, o + pieza.y, pl * dentro);
        if (C.tachado) {
          const pt = suave.entraSale(fase(t, T.tachado[0], T.tachado[1]));
          if (pt > 0) rectangulo(dst, x + C.tachado.x, o + C.tachado.y, C.tachado.w * pt, 4, BLANCO, dentro);
        }
      }
      C.etiquetas.forEach((e, i) => asomar(dst, e.capa, x + e.x, o + e.y, fase(t, T.etiquetas + 0.12 * i, T.etiquetas + 0.12 * i + 0.3), 14, dentro));
      C.pie.forEach((p, i) => {
        const pp = fase(t, T.pie + 0.08 * i, T.pie + 0.08 * i + 0.4);
        if (pp > 0) poner(dst, p.capa, x, o + p.y, suave.sale(pp) * dentro);
      });

      // navidad: cuando pega el precio saltan chispas a su alrededor (crecen y se apagan en 0,7 s), y dos vuelven
      // a brillar cuando pasa el brillo por el precio.
      const yPrecio = o + C.precio.y;
      chispas.forEach((c, i) => {
        const veces = [fase(t, T.golpe + c.cuando, T.golpe + c.cuando + 0.7)];
        if (i < 2) veces.push(fase(t, T.brillo[0] + 0.1 * i, T.brillo[0] + 0.1 * i + 0.6));
        for (const p of veces) {
          if (p <= 0 || p >= 1) continue;
          const capa = c.oro ? N.chispaOro : N.chispaBlanca;
          ponerEscalada(dst, capa, x + c.dx, yPrecio + c.dy, c.tam * (0.35 + 0.65 * suave.sale(p)), Math.sin(Math.PI * p) * dentro);
        }
      });
    }

    // Z. El cierre. En "producida" (modo 'cierre') entra un poco antes: la cinta ya lo destapó y así no queda un
    // momento vacío (lo escrito queda a la vista más tiempo, no menos).
    const tz = modo === 'cierre' ? t + V.adelanto : t;
    if (tz > T.cierre + 0.15 && modo !== 'precio') pintarCierre(dst, tz);
  }

  /** Z. El cierre en el segundo `t`: logo, ComparaTech, el moño, la llamada y la letra chica. Todo centrado. */
  function pintarCierre(dst, t) {
    const c0 = T.cierre;
    const pLogo = fase(t, c0 + 0.25, c0 + 0.75);
    if (pLogo > 0) {
      poner(dst, Z.luz, W / 2 - Z.luz.w / 2, Z.logoY - Z.luz.h / 2, suave.sale(pLogo));
      const deriva = 1 + 0.03 * fase(t, c0 + 0.25, T.fin); // sigue acercándose apenas: el cierre no queda congelado
      const k = 0.5 * (0.6 + 0.4 * suave.rebote(pLogo)) * deriva;
      ponerEscalada(dst, Z.logo, W / 2, Z.logoY, k, Math.min(1, pLogo * 3.5));
      if (conGorro) pintarGorroGrande(dst, t, k / 0.5);
      else {
        // navidad: el gorro va pegado al logo, con su misma escala (su centro, en fracciones del lado del logo).
        const g = N.gorroGrande;
        const cx = (GORRO_EN_LOGO.x - 0.5) * LOGO_GRANDE + g.w / 2;
        const cy = (GORRO_EN_LOGO.y - 0.5) * LOGO_GRANDE + g.h / 2;
        ponerEscalada(dst, g, W / 2 + cx * k, Z.logoY + cy * k, k, Math.min(1, pLogo * 3.5));
      }
    }
    // navidad: el Viejito Pascuero sube saludando desde abajo a la izquierda y el arbolito aparece a su lado.
    const pViejito = fase(t, c0 + 0.62, c0 + 1.12);
    if (pViejito > 0) {
      const v = N.viejito;
      const vaiven = 3 * Math.sin(2 * Math.PI * 0.9 * (t - c0 - 1.12)) * fase(t, c0 + 1.12, c0 + 1.4);
      poner(dst, v, VIEJITO.x, ADORNOS_PISO - v.h + (1 - suave.sale(pViejito)) * 70 + vaiven, Math.min(1, pViejito * 2.5));
    }
    const pRincon = fase(t, c0 + 0.78, c0 + 1.16);
    if (pRincon > 0) {
      const r = N.rincon;
      ponerEscalada(dst, r, RINCON.x + r.w / 2, ADORNOS_PISO, 0.7 + 0.3 * suave.rebote(pRincon), Math.min(1, pRincon * 3), [0.5, 1]);
    }
    const pMarca = fase(t, c0 + 0.36, c0 + 0.86);
    if (pMarca > 0) {
      const m = Z.marca;
      const e = suave.saleFuerte(pMarca);
      const xx = Math.round(W / 2 - m.w / 2);
      poner(dst, m, xx, Z.marcaY + (1 - e) * m.h * 0.8, Math.min(1, pMarca * 3), [xx, Z.marcaY, xx + m.w, Z.marcaY + m.h]);
    }
    // navidad: el moño salta a su lugar (donde "impacto" lleva la línea cian) y a sus lados brillan dos chispas.
    const pMono = fase(t, c0 + 0.45, c0 + 0.9);
    if (pMono > 0) ponerEscalada(dst, N.mono, W / 2, Z.monoY, 0.5 * (0.55 + 0.45 * suave.rebote(pMono)), Math.min(1, pMono * 3.5));
    for (const [lado, desde, capa] of [[-1, c0 + 0.85, N.chispaOro], [1, c0 + 1.0, N.chispaBlanca], [-1, c0 + 1.35, N.chispaBlanca], [1, c0 + 1.45, N.chispaOro]]) {
      const p = fase(t, desde, desde + 0.6);
      if (p > 0 && p < 1) ponerEscalada(dst, capa, W / 2 + lado * 112, Z.monoY - 30 + (desde > c0 + 1.2 ? 40 : 0), 0.42 * (0.35 + 0.65 * suave.sale(p)), Math.sin(Math.PI * p));
    }
    Z.llamada.forEach((capa, i) => {
      const p = fase(t, c0 + 0.52 + 0.08 * i, c0 + 0.52 + 0.08 * i + 0.45);
      if (p <= 0) return;
      const e = suave.saleFuerte(p);
      const xx = Math.round(W / 2 - capa.w / 2);
      const yy = Z.llamadaY + i * Z.llamadaAlto;
      poner(dst, capa, xx, yy + (1 - e) * capa.h * 0.8, Math.min(1, p * 3.5), [xx, yy, xx + capa.w, yy + capa.h]);
    });
    Z.pie.forEach((capa, i) => asomar(dst, capa, Math.round(W / 2 - capa.w / 2), Z.pieY + i * 44, fase(t, c0 + 0.7 + 0.06 * i, c0 + 1.05 + 0.06 * i), 12));
  }

  /**
   * Variantes: el gorro grande sobre el logo del cierre. Cae desde arriba de la pantalla (algo ladeado, se endereza
   * al caer), se posa con un aplastón y dos saltitos, se balancea y queda con un vaivén apenas visible. `s` es la
   * escala del logo respecto de su tamaño quieto (el logo sigue acercándose apenas: el gorro va con él).
   */
  function pintarGorroGrande(dst, t, s) {
    const [cae, posa] = V.gorro;
    if (t < cae) return;
    const g = N.gorroReal;
    const lado = Z.lado;
    // El punto de apoyo: el medio del ala, en la pantalla y en la capa.
    const ax = W / 2 + (APOYO_EN_LOGO.x - 0.5) * lado * s;
    const ay = Z.logoY + (APOYO_EN_LOGO.y - 0.5) * lado * s;
    const ancla = [(APOYO_EN_LOGO.x * lado - g.dx) / g.w, (APOYO_EN_LOGO.y * lado - g.dy) / g.h];
    let sx = s;
    let sy = s;
    let y = ay;
    let angulo = 0;
    if (t < posa) {
      const p = fase(t, cae, posa);
      y = ay - (ay + 140) * (1 - p) ** 2; // cae acelerando: al empezar está entero sobre la pantalla
      angulo = 0.24 * (1 - p) ** 1.5;
    } else {
      const r = t - posa;
      const golpe = Math.exp(-6.5 * r) * Math.cos(16 * r);
      sy *= 1 - 0.12 * golpe; // se aplasta al posarse y se estira de vuelta
      sx *= 1 + 0.07 * golpe;
      y = ay - 18 * Math.exp(-5 * r) * Math.abs(Math.sin(10 * r));
      angulo = 0.07 * Math.exp(-3.2 * r) * Math.sin(9 * r) + 0.012 * Math.sin(2 * Math.PI * 0.55 * (r - 1)) * fase(r, 1, 1.6);
    }
    ponerGirada(dst, g, ax, y, { sx, sy, angulo, ancla });
  }

  return function pintar(dst, t) {
    // "producida" y "regalo": mientras pasa la cinta (o el papel), delante queda el precio y detrás el cierre;
    // después, el cierre ya puesto (sin la hoja subiendo: el cruce la reemplaza).
    if (cruce && t >= cruce[0]) {
      if (t < cruce[1]) {
        cuadro(dst, t, 'precio');
        otro ??= new Uint8Array(W * H * 3);
        cuadro(otro, t, 'cierre');
        const p = fase(t, cruce[0], cruce[1]);
        if (conCinta) pintarCinta(dst, otro, p, chispasCinta, N);
        else pintarPapel(dst, otro, p, papel.bordes, papel.chispas, N, papel.mono);
      } else cuadro(dst, t, 'cierre');
    } else cuadro(dst, t, 'todo');

    // Para revisar (--zonas): en rojo, lo que tapan las apps.
    if (zonas) {
      const ROJO = [255, 40, 60];
      rectangulo(dst, 0, 0, W, SEGURO.arriba, ROJO, 0.38);
      rectangulo(dst, 0, SEGURO.abajo, W, H - SEGURO.abajo, ROJO, 0.38);
      rectangulo(dst, SEGURO.derecha, SEGURO.mitad, W - SEGURO.derecha, SEGURO.abajo - SEGURO.mitad, ROJO, 0.38);
    }
  };
}

/** Variantes: dónde va el gorro grande de la pastilla de arriba (la esquina de arriba a la izquierda de su capa). */
export function lugarGorroPastilla(capa) {
  const lx = MARGEN + LOGO_PASTILLA.x;
  const ly = MARCA_Y + (MARCA_ALTO - LOGO_PASTILLA.lado) / 2;
  return { x: Math.round(lx + capa.dx + GORRO_PASTILLA.corrX), y: Math.round(ly + capa.dy) };
}

/** Variantes: dónde queda, quieto, el gorro grande del cierre (la esquina de arriba a la izquierda de su capa). */
export function lugarGorroCierre(escena) {
  const { Z, N } = escena;
  return { x: W / 2 - Z.lado / 2 + N.gorroReal.dx, y: Z.logoY - Z.lado / 2 + N.gorroReal.dy };
}
