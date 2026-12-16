/**
 * Marca (product_candidates.source) de un candidato automático que espera el
 * precio de un revisor (lib/auto-candidates). Vive sola para que la cola, los
 * contadores y el correo la importen sin cargar todo lo de aprobar.
 */
export const AUTO_CANDIDATE_SOURCE = 'sin_precio';
