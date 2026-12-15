import type { PopularCarousel } from '@/lib/social/carousel-popular';
import type { StoresCarousel } from '@/lib/social/carousel-stores';
import type { CarouselMarkResult, CarouselUndoResult } from '../actions';
import { COPY_ERROR, RELOAD_HINT, type Note } from '../../gestures';
import { MISSING_FILES, SHARE_ERROR_ALL, slidesOf, type CaptionNetwork, type CarouselEnv, type CarouselMark } from '../gestures';

/**
 * Lo que pasa al tocar un botón de /admin/historias/carrusel/populares (y de
 * /admin/historias/carrusel/tiendas, que usa la misma pantalla):
 * compartir las láminas de una vez con el texto copiado, copiar el texto,
 * guardarlas, marcar el carrusel como publicado y deshacer.
 *
 * Como el carrusel de bajas (../gestures), recibe de afuera lo que toca del
 * navegador y del servidor, para probarlo con dobles, y Compartir se llama
 * dentro del toque. La diferencia: no hay revisión en vivo. Las láminas no
 * dicen ningún precio, así que nada se le pregunta a Mercado Libre y nada se
 * bloquea.
 */

/** Las acciones del servidor, ya atadas a su tipo (la página las arma). */
export interface PopularCarouselActions {
  mark(items: { productId: string; price?: number }[]): Promise<CarouselMarkResult>;
  undo(postIds: number[]): Promise<CarouselUndoResult>;
}

export interface PopularCarouselUi {
  /** El aviso bajo los botones; null lo borra. */
  note(note: Note | null): void;
  /** El botón de copiar que muestra su confirmación, o null. */
  copied(network: CaptionNetwork | null): void;
  busy(on: boolean): void;
  /** Quedó marcado (con su marca) o desmarcado (null). */
  published(mark: CarouselMark | null): void;
  run(job: () => Promise<void>): void;
}

export interface PopularCarouselGestures {
  share(): void;
  copy(network: CaptionNetwork): Promise<void>;
  saveAll(): void;
  mark(): void;
  undo(mark: CarouselMark): void;
}

const SHARE_GAP_MS = 1500;
const UNDO_AFTER_MARK_MS = 1000;
const COPIED_MS = 2500;

export function createPopularCarouselGestures(
  env: CarouselEnv,
  actions: PopularCarouselActions,
  ui: PopularCarouselUi,
  config: { fileOf(image: string): File | undefined },
  parts: Pick<PopularCarousel | StoresCarousel, 'cover' | 'entries' | 'closing' | 'captions'>
): PopularCarouselGestures {
  let shown: Note | null = null;
  let lastShare = 0;
  let lastMark = 0;
  let inFlight = false;

  function say(note: Note) {
    shown = note;
    ui.note(note);
  }
  const fail = (text: string) => say({ tone: 'error', text });
  function clear() {
    if (!shown) return;
    shown = null;
    ui.note(null);
  }

  async function copy(network: CaptionNetwork) {
    try {
      await env.writeText(parts.captions[network]);
    } catch {
      fail(COPY_ERROR);
      return;
    }
    ui.copied(network);
    if (shown?.text === COPY_ERROR) clear();
    env.later(() => ui.copied(null), COPIED_MS);
  }

  function share() {
    const files = slidesOf(parts).map((slide) => config.fileOf(slide.image));
    if (files.some((file) => !file)) {
      fail(MISSING_FILES);
      return;
    }
    if (env.now() - lastShare < SHARE_GAP_MS) return;
    lastShare = env.now();
    // Las dos cosas dentro del mismo toque: el texto de Instagram queda copiado para pegarlo.
    void copy('instagram');
    let sharing: Promise<void>;
    try {
      sharing = env.share({ files: files as File[] });
    } catch (err) {
      sharing = Promise.reject(err);
    }
    sharing.catch((err: unknown) => {
      if ((err as { name?: string } | null)?.name === 'AbortError') return;
      fail(SHARE_ERROR_ALL);
    });
  }

  function mark() {
    if (inFlight) return;
    inFlight = true;
    ui.busy(true);
    clear();
    ui.run(async () => {
      try {
        // Sin precio: solo los productos, en orden. En el de tiendas, con el precio de cada lámina.
        const entries: { id: string; price?: number }[] = parts.entries;
        const result = await actions.mark(
          entries.map((e) => (typeof e.price === 'number' ? { productId: e.id, price: e.price } : { productId: e.id }))
        );
        if (!result.ok) {
          fail(result.error);
          return;
        }
        lastMark = env.now();
        ui.published({ postIds: result.postIds, postedAt: result.postedAt });
        if (result.warning) say({ tone: 'warn', text: result.warning });
      } catch {
        fail(`No se pudo guardar. ${RELOAD_HINT}`);
      } finally {
        inFlight = false;
        ui.busy(false);
      }
    });
  }

  function undo(done: CarouselMark) {
    // "Deshacer" queda donde estaba "Ya lo publiqué": un segundo toque seguido no debe deshacer.
    if (inFlight || env.now() - lastMark < UNDO_AFTER_MARK_MS) return;
    inFlight = true;
    ui.busy(true);
    clear();
    ui.run(async () => {
      try {
        const result = await actions.undo(done.postIds);
        if (!result.ok) {
          fail(result.error);
          return;
        }
        ui.published(null);
      } catch {
        fail(`No se pudo deshacer. ${RELOAD_HINT}`);
      } finally {
        inFlight = false;
        ui.busy(false);
      }
    });
  }

  return {
    share,
    copy,
    saveAll() {
      // En orden y en el mismo toque: el teléfono puede preguntar una vez si deja bajar varios archivos.
      for (const slide of slidesOf(parts)) env.download(slide.image, slide.fileName);
    },
    mark,
    undo,
  };
}
