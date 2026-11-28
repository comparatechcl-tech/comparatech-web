import type { NoPriceStoryItem } from '@/lib/social/no-price-stories';
import type { StoryNetwork } from '@/lib/social/story-networks';
import type { markNoPriceStoryPublished, undoStoryPublished } from '../actions';
import { COPY_ERROR, RELOAD_HINT, SHARE_ERROR, busyKey, type Note, type StoryEnv } from '../gestures';

/**
 * Lo que pasa al tocar un botón de /admin/historias/sin-precio: compartir la
 * imagen con el link ya copiado, copiar el link y marcar o desmarcar en qué
 * red se subió.
 *
 * Como en Historias (../gestures), recibe de afuera lo que toca del navegador
 * y del servidor, para probarlo con dobles, y Compartir se llama dentro del
 * toque, sin esperar nada. La diferencia: aquí no hay nada que revisar antes
 * de subir. La imagen no dice ningún precio, así que no se le pregunta nada a
 * Mercado Libre y Compartir y Guardar nunca se bloquean.
 */

export interface NoPriceActions {
  mark: typeof markNoPriceStoryPublished;
  undo: typeof undoStoryPublished;
}

/** Lo que las reglas le piden a la pantalla: son los setState del componente. */
export interface NoPriceUi {
  /** El aviso de una tarjeta; null lo borra. */
  note(key: string, note: Note | null): void;
  /** El botón de copiar que muestra su confirmación. */
  copied(key: string, on: boolean): void;
  /** El botón (busyKey: tarjeta y red) cuya marca está viajando al servidor, o null. */
  busy(key: string | null): void;
  /** Una red quedó marcada (con el id de su marca) o desmarcada (null). */
  marked(item: NoPriceStoryItem, network: StoryNetwork, postId: number | null): void;
  /** Corre la llamada al servidor (en la página, dentro de una transición). */
  run(job: () => Promise<void>): void;
}

export interface NoPriceConfig {
  /** La imagen ya bajada a memoria, si está. */
  fileOf(image: string): File | undefined;
}

export interface NoPriceGestures {
  share(key: string, item: NoPriceStoryItem): void;
  copyLink(key: string, item: NoPriceStoryItem): Promise<void>;
  /** Marca la red si `postId` no viene; si viene, la desmarca. */
  toggle(key: string, item: NoPriceStoryItem, network: StoryNetwork, postId: number | undefined): void;
}

/** Dos toques más seguidos que esto son un doble toque, no dos pedidos. */
const SHARE_GAP_MS = 1500;
/** El botón de la red deshace con el mismo toque que marca: un segundo toque seguido no debe deshacer. */
const UNDO_AFTER_MARK_MS = 1000;
const COPIED_MS = 2500;

export function createNoPriceStoryGestures(env: StoryEnv, actions: NoPriceActions, ui: NoPriceUi, config: NoPriceConfig): NoPriceGestures {
  /** El aviso que muestra cada tarjeta ahora. */
  const shown = new Map<string, Note>();
  let lastShare = 0;
  let lastMark = 0;
  /** Hay una marca viajando al servidor: de a una, para toda la lista. */
  let inFlight = false;

  function say(key: string, note: Note) {
    shown.set(key, note);
    ui.note(key, note);
  }
  const fail = (key: string, text: string) => say(key, { tone: 'error', text });
  function clear(key: string) {
    if (!shown.has(key)) return;
    shown.delete(key);
    ui.note(key, null);
  }

  async function copyLink(key: string, item: NoPriceStoryItem) {
    try {
      await env.writeText(item.link);
    } catch {
      fail(key, COPY_ERROR);
      return;
    }
    ui.copied(key, true);
    if (shown.get(key)?.text === COPY_ERROR) clear(key);
    env.later(() => ui.copied(key, false), COPIED_MS);
  }

  function share(key: string, item: NoPriceStoryItem) {
    const file = config.fileOf(item.image);
    if (!file) return;
    // Un doble toque no vuelve a pedir Compartir: el navegador rechaza el segundo y quedaría un error falso.
    if (env.now() - lastShare < SHARE_GAP_MS) return;
    lastShare = env.now();
    // Las dos cosas dentro del mismo toque, sin esperar nada antes: el link se pega después en el sticker.
    void copyLink(key, item);
    let sharing: Promise<void>;
    try {
      sharing = env.share({ files: [file] });
    } catch (err) {
      sharing = Promise.reject(err);
    }
    sharing.catch((err: unknown) => {
      // Cerrar la hoja de compartir no es un error.
      if ((err as { name?: string } | null)?.name === 'AbortError') return;
      fail(key, SHARE_ERROR);
    });
  }

  function mark(key: string, item: NoPriceStoryItem, network: StoryNetwork) {
    if (inFlight) return;
    inFlight = true;
    ui.busy(busyKey(key, network));
    clear(key);
    ui.run(async () => {
      try {
        const result = await actions.mark(item.id, network);
        if (!result.ok) {
          fail(key, result.error);
          return;
        }
        lastMark = env.now();
        ui.marked(item, network, result.postId);
      } catch {
        fail(key, `No se pudo guardar. ${RELOAD_HINT}`);
      } finally {
        inFlight = false;
        ui.busy(null);
      }
    });
  }

  function undo(key: string, item: NoPriceStoryItem, network: StoryNetwork, postId: number) {
    if (inFlight) return;
    inFlight = true;
    ui.busy(busyKey(key, network));
    clear(key);
    ui.run(async () => {
      try {
        const result = await actions.undo(postId);
        if (!result.ok) {
          fail(key, result.error);
          return;
        }
        ui.marked(item, network, null);
      } catch {
        fail(key, `No se pudo deshacer. ${RELOAD_HINT}`);
      } finally {
        inFlight = false;
        ui.busy(null);
      }
    });
  }

  return {
    share,
    copyLink,
    toggle(key, item, network, postId) {
      if (postId === undefined) {
        mark(key, item, network);
        return;
      }
      if (env.now() - lastMark < UNDO_AFTER_MARK_MS) return;
      undo(key, item, network, postId);
    },
  };
}
