/**
 * Lo más buscado en Mercado Libre (/trends de cada subcategoría que sigue el
 * sitio, leído una vez al día por la corrida de candidatos) y qué productos
 * del catálogo calzan con esas búsquedas.
 *
 * Pedido del dueño (13-12-2026): un lanzamiento como GTA VI quedaba al final
 * de Precios y de las redes porque el orden iba por los clics del sitio, y lo
 * que está en pausa no tiene clics. Con esto, lo que la gente busca hoy en
 * Mercado Libre sube. Puro.
 */

/** Cuántas búsquedas se guardan (las primeras de cada subcategoría, intercaladas). */
export const MAX_TREND_KEYWORDS = 200;
/** Una lista más vieja que esto ya no ordena nada: la corrida dejó de funcionar. */
export const TRENDS_MAX_AGE_MS = 3 * 86_400_000;
/** Cuánto vale estar en lo más buscado al elegir qué sale en redes. */
export const TREND_BOOST = 2;

const STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'para', 'con', 'y', 'en', 'a', 'por']);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((t) => t && !STOP.has(t));
}

/**
 * Las búsquedas que sirven para reconocer un producto: dos palabras o más
 * ("playstation 5", "notebook gamer") o una con número ("s26"). Una palabra
 * sola y común ("notebook", "audifonos") calzaría con media categoría.
 */
export function usefulTrend(keyword: string): string[] | null {
  const t = tokens(keyword);
  if (t.length === 0) return null;
  if (t.length >= 2 || /\d/.test(t[0])) return t;
  return null;
}

/** Junta las listas por subcategoría intercalando (la primera de cada una, después la segunda…), sin repetir. */
export function mergeTrendLists(lists: readonly (readonly string[])[], max = MAX_TREND_KEYWORDS): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest && out.length < max; i++) {
    for (const list of lists) {
      const k = list[i]?.trim().toLowerCase();
      if (!k || seen.has(k) || !usefulTrend(k)) continue;
      seen.add(k);
      out.push(k);
      if (out.length >= max) break;
    }
  }
  return out;
}

/** ¿El nombre del producto tiene todas las palabras de alguna búsqueda de moda? */
export function trendMatcher(keywords: readonly string[]): (name: string) => boolean {
  const wanted = keywords.map(usefulTrend).filter((t): t is string[] => t !== null);
  if (wanted.length === 0) return () => false;
  return (name: string) => {
    const have = new Set(tokens(name));
    return wanted.some((w) => w.every((t) => have.has(t)));
  };
}
