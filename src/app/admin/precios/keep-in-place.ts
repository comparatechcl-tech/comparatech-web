/**
 * Lo que llega del servidor reemplaza los datos de lo que ya está en
 * pantalla, sin agregar ni sacar nada: en "Precios de hoy" las tarjetas no
 * se mueven mientras se usan (ver PriceList). Devuelve el mismo mapa si nada
 * cambió, para no volver a dibujar. Puro.
 */
export function refreshKnown<T extends { id: string }>(known: ReadonlyMap<string, T>, fresh: readonly T[]): ReadonlyMap<string, T> {
  let next: Map<string, T> | null = null;
  for (const item of fresh) {
    if (!known.has(item.id) || known.get(item.id) === item) continue;
    next ??= new Map(known);
    next.set(item.id, item);
  }
  return next ?? known;
}
