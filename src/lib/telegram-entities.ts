/**
 * El texto de un mensaje de Telegram como lo copiaría una persona, a partir
 * del texto y sus "entidades" (negritas, links…) que entrega la API.
 *
 * Igual que con la vista pública (lib/telegram-channel, messageText): un link
 * escondido detrás de una palabra queda escrito entero al lado de ella, para
 * que lib/social/deal-notice lo encuentre. Los links a Telegram no.
 *
 * Las posiciones de Telegram cuentan en unidades UTF-16, igual que los
 * strings de JavaScript. Puro.
 */

export interface TextEntity {
  className: string;
  offset: number;
  length: number;
  /** Solo en los links escondidos (MessageEntityTextUrl). */
  url?: string;
}

function isOutbound(href: string): boolean {
  const m = /^https?:\/\/([^/?#\s]+)/i.exec(href);
  if (!m) return false;
  const host = m[1].toLowerCase();
  return host !== 't.me' && host !== 'telegram.me' && !host.endsWith('.t.me');
}

export function messageFromEntities(text: string, entities: readonly TextEntity[]): string {
  const source = String(text ?? '');
  const links = entities
    .filter((e) => e.className === 'MessageEntityTextUrl' && typeof e.url === 'string' && isOutbound(e.url))
    .filter((e) => Number.isInteger(e.offset) && Number.isInteger(e.length) && e.offset >= 0 && e.length >= 0)
    .filter((e) => e.offset + e.length <= source.length)
    .sort((a, b) => b.offset - a.offset);

  let out = source;
  // De atrás hacia adelante: así las posiciones de los anteriores no se corren.
  for (const e of links) {
    const end = e.offset + e.length;
    out = `${out.slice(0, end)} ${e.url} ${out.slice(end)}`;
  }
  return out
    .split('\n')
    .map((line) => line.replace(/[ \t ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
