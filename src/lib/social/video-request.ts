/**
 * Marca (en `caption`) de un video pedido por el dueño desde Productos
 * ("Pedir el video de este producto"), con el precio con que se pidió. La
 * tabla social_posts solo admite redes como canal y 'borrador' es el único
 * estado que no es una publicación: va así, y la marca la distingue. No
 * cuenta como video subido (eso es VIDEO_MARK con status 'publicado') ni como
 * publicación del producto (isHandMark en lib/social/networks). El plan de
 * videos (lib/social/videos: readVideoPicks) pone primero lo pedido en las
 * últimas VIDEO_REQUEST_HOURS, sin mirar su puntaje de interés.
 *
 * Módulo chico y sin dependencias a propósito: lo importa una acción del
 * admin que no necesita cargar el plan entero.
 */
export const VIDEO_REQUEST_MARK = 'video-pedido';
export const VIDEO_REQUEST_CHANNEL = 'instagram';
export const VIDEO_REQUEST_STATUS = 'borrador';
export const VIDEO_REQUEST_HOURS = 24;
