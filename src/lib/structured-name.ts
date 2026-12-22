/**
 * Google rechaza el `name` de los datos estructurados de producto si pasa de
 * 150 caracteres ("La longitud de cadena del campo name no es válida", Search
 * Console, 22-12-2026). Algunos nombres de Mercado Libre llegan a 200. Solo se
 * acorta lo que va en el JSON-LD; la página muestra el nombre completo.
 */
export const STRUCTURED_NAME_MAX = 150;

export function structuredName(name: string): string {
  const clean = (name ?? '').replace(/\s+/g, ' ').trim();
  if (clean.length <= STRUCTURED_NAME_MAX) return clean;
  const cut = clean.slice(0, STRUCTURED_NAME_MAX + 1);
  const space = cut.lastIndexOf(' ');
  const short = space > STRUCTURED_NAME_MAX / 2 ? cut.slice(0, space) : clean.slice(0, STRUCTURED_NAME_MAX);
  return short.replace(/[\s,;:|\-–]+$/, '');
}
