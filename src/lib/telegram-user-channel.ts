import 'server-only';
import { isProductionRuntime } from '@/lib/runtime-env';
import type { ChannelPost, ChannelRead } from '@/lib/telegram-channel';
import { messageFromEntities, type TextEntity } from '@/lib/telegram-entities';

/**
 * Lector del canal de afiliados con la cuenta de Telegram del dueño.
 *
 * El canal oficial de afiliados de Mercado Libre es privado: no tiene vista
 * pública (t.me/s/...) y un bot no puede entrar a un canal ajeno. La única
 * forma de leerlo sin que el dueño pegue cada aviso es con su propia cuenta,
 * que ya es miembro, por la API oficial de Telegram para cuentas de usuario
 * (MTProto, con la librería gramjs). No se le pide nada a Mercado Libre.
 *
 * Variables (solo en Railway, nunca en .env.local):
 *  - TELEGRAM_API_ID y TELEGRAM_API_HASH: los de la app del dueño en
 *    https://my.telegram.org (API development tools).
 *  - TELEGRAM_USER_SESSION: la sesión que arma `node scripts/telegram-sesion.mjs`.
 *    Da acceso a toda la cuenta de Telegram del dueño: es un secreto.
 *  - CANAL_AFILIADOS_TELEGRAM: el canal. Un nombre público, o el número
 *    -100... que muestra el mismo script.
 *
 * Solo se usa en el sitio publicado (isProductionRuntime): una misma sesión
 * conectada desde dos lugares a la vez puede hacer que Telegram la anule
 * (AUTH_KEY_DUPLICATED), y entonces habría que volver a armarla.
 *
 * Solo lee: nunca escribe, reenvía ni marca nada en la cuenta.
 */

/** Avisos que se piden por pasada: la pasada usa los nuevos, hasta 12 (lib/channel-sync). */
const LIMIT = 30;
/** Chats que se recorren para encontrar el canal por su número. */
const DIALOG_LIMIT = 300;
const TIMEOUT_MS = 25_000;

export interface UserSessionConfig {
  apiId: number;
  apiHash: string;
  session: string;
}

/** La configuración de la sesión del dueño, o null si falta algo. */
export function userSessionConfig(env: Record<string, string | undefined> = process.env): UserSessionConfig | null {
  const apiId = Number(env.TELEGRAM_API_ID?.trim());
  const apiHash = env.TELEGRAM_API_HASH?.trim() ?? '';
  const session = env.TELEGRAM_USER_SESSION?.trim() ?? '';
  if (!Number.isSafeInteger(apiId) || apiId <= 0 || !/^[0-9a-f]{32}$/i.test(apiHash) || session.length < 100) return null;
  return { apiId, apiHash, session };
}

/** ¿El canal se da por su número (-100...) y no por nombre público? */
export function isChannelNumber(channel: string): boolean {
  return /^-100\d{5,15}$/.test(channel);
}

/** Mensaje de Telegram, con lo justo que se usa. */
interface RawMessage {
  id: number;
  date: number;
  message?: string;
  entities?: TextEntity[];
}

/** Los avisos con texto, del más antiguo al más nuevo. Puro. */
export function postsFromMessages(messages: readonly RawMessage[]): ChannelPost[] {
  const posts: ChannelPost[] = [];
  for (const m of messages) {
    if (!Number.isSafeInteger(m.id) || m.id <= 0 || !Number.isFinite(m.date)) continue;
    const text = messageFromEntities(m.message ?? '', m.entities ?? []);
    if (!text) continue;
    posts.push({ id: m.id, postedAt: new Date(m.date * 1000).toISOString(), text });
  }
  return posts.sort((a, b) => a.id - b.id);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Telegram no respondió a tiempo')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/** Lee los últimos avisos del canal con la sesión del dueño. Nunca lanza. */
export async function readChannelAsUser(channel: string, config: UserSessionConfig): Promise<ChannelRead> {
  if (!isProductionRuntime()) {
    return { status: 'error', reason: 'la sesión de Telegram del dueño solo se usa en el sitio publicado' };
  }
  // Import dinámico: la librería pesa y solo hace falta en esta pasada.
  const { TelegramClient } = await import('telegram');
  const { StringSession } = await import('telegram/sessions');
  const client = new TelegramClient(new StringSession(config.session), config.apiId, config.apiHash, {
    connectionRetries: 2,
    autoReconnect: false,
  });
  client.setLogLevel('error' as never);
  try {
    return await withTimeout(
      (async (): Promise<ChannelRead> => {
        await client.connect();
        let peer: unknown = channel;
        if (isChannelNumber(channel)) {
          // Un canal privado no se puede pedir solo por su número: hace falta
          // el dato que Telegram entrega en la lista de chats de la cuenta.
          const dialogs = await client.getDialogs({ limit: DIALOG_LIMIT });
          const found = dialogs.find((d) => String(d.id) === channel);
          if (!found) return { status: 'error', reason: 'la cuenta no está en ese canal (o no aparece entre sus chats)' };
          peer = found.inputEntity;
        }
        const messages = await client.getMessages(peer as never, { limit: LIMIT });
        const raw: RawMessage[] = messages.map((m) => ({
          id: m.id,
          date: m.date,
          message: m.message,
          entities: (m.entities ?? []).map((e) => ({
            className: e.className,
            offset: e.offset,
            length: e.length,
            url: 'url' in e ? String((e as { url?: unknown }).url ?? '') : undefined,
          })),
        }));
        return { status: 'ok', posts: postsFromMessages(raw) };
      })(),
      TIMEOUT_MS
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Sin la sesión en el detalle: nunca se escribe en la bitácora.
    return { status: 'error', reason: `Telegram: ${message.slice(0, 200)}` };
  } finally {
    try {
      await client.destroy();
    } catch {
      // Ya estaba cerrada.
    }
  }
}
