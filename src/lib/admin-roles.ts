/**
 * Los dos roles del admin (desde el 02-12-2026).
 *
 * El dueño va a sumar a tres personas de otra empresa para revisar precios
 * a mano en la página Precios: abren la ficha limpia de Mercado Libre,
 * escriben el precio que ven y lo guardan. Para eso no necesitan ver (ni
 * poder tocar) el resto del admin: aprobar candidatos, publicar en redes,
 * pausar o borrar productos.
 *
 *  - `admin`: la gente de ADMIN_USERS, como siempre: todo el admin.
 *  - `revisor`: los nombres de ADMIN_REVISORES (que también tienen que estar
 *    en ADMIN_USERS con su clave). Solo entran a /admin/precios y a sus
 *    acciones (guardar precio, "ya no se vende", deshacer). Cualquier otra
 *    página los manda a Precios y cualquier otra acción responde
 *    "No autorizado" (lib/admin-auth: requireAdmin).
 *
 * El rol va en una variable aparte, y no pegado a la clave en ADMIN_USERS,
 * porque la clave puede llevar ':' y un sufijo sería ambiguo.
 *
 * Reparto: cada producto de la lista de Precios le toca a un revisor según
 * su id (un hash) más el día: estable durante todo el día aunque la lista se
 * reordene con los clics, y rota a medianoche de Chile para que nadie se
 * quede siempre con los mismos. Con 50 productos y 3 personas salen unos 17
 * para cada una. El admin ve la lista completa.
 *
 * Sin 'server-only' a propósito: lo usa el middleware (Edge).
 */

export type AdminRole = 'admin' | 'revisor';

/** Los nombres de ADMIN_REVISORES, separados por coma, sin repetidos ni vacíos, en orden alfabético (el reparto depende del orden). */
export function getReviewerNames(env: NodeJS.ProcessEnv = process.env): string[] {
  const names = new Set<string>();
  for (const raw of (env.ADMIN_REVISORES ?? '').split(',')) {
    const name = raw.trim();
    if (name) names.add(name);
  }
  return [...names].sort((a, b) => a.localeCompare(b, 'es'));
}

/** El rol de una persona que ya entró (su nombre viene de la clave que calzó). */
export function adminRole(name: string, env: NodeJS.ProcessEnv = process.env): AdminRole {
  return getReviewerNames(env).includes(name) ? 'revisor' : 'admin';
}

/** Adonde va un revisor al entrar, y adonde vuelve si intenta abrir otra página. */
export const REVIEWER_HOME = '/admin/precios';

/** Las páginas que un revisor puede abrir: Precios y la entrada/salida. */
export function reviewerMayOpen(pathname: string): boolean {
  return pathname === REVIEWER_HOME || pathname.startsWith(`${REVIEWER_HOME}/`) || pathname === '/admin/entrar';
}

/** El número del día en Chile (días desde 1970) para rotar el reparto: cambia exactamente a medianoche de Chile. */
export function chileDayIndex(now: Date): number {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const [y, m, d] = parts.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Hash FNV-1a de 32 bits: barato, estable y sin dependencias. */
function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * A quién le toca el producto `productId` el día `dayIndex`. Con n revisores,
 * cada día el reparto corre un lugar. Sin revisores no hay a quién asignar.
 */
export function assignedReviewer(productId: string, dayIndex: number, reviewers: readonly string[]): string | null {
  if (reviewers.length === 0) return null;
  const n = reviewers.length;
  return reviewers[(((hash32(productId) + dayIndex) % n) + n) % n];
}

/** Los elementos que le tocan a `reviewer` hoy. */
export function splitForReviewer<T extends { id: string }>(
  items: readonly T[],
  reviewer: string,
  dayIndex: number,
  reviewers: readonly string[]
): T[] {
  return items.filter((item) => assignedReviewer(item.id, dayIndex, reviewers) === reviewer);
}
