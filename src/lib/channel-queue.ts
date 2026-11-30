import type { SupabaseClient } from '@supabase/supabase-js';
import { logAdminEvent } from '@/lib/admin-audit';
import { directLinksUsable } from '@/lib/admin-settings';
import { noticePrice } from '@/lib/channel-price';
import { inspectCatalogProduct, saveManualCandidate } from '@/lib/manual-add';
import { getMlToken, mlTokenError } from '@/lib/ml-enrichment';
import { minCommissionFromEnv } from '@/lib/prospect-filter';
import { readAffiliateSettings } from '@/lib/settings';
import type { NoticeDeal } from '@/lib/social/deal-notice';

/**
 * Un producto del canal de afiliados que no está en el sitio entra solo a la
 * cola de Candidatos, con el precio del aviso (dueño, 30-11-2026: "que entren
 * solos a Candidatos"). Es lo mismo que hace el botón "Agregar" de un aviso
 * pegado a mano (admin/historias/aviso, addFromNotice), sin publicar: la
 * aprobación sigue siendo de una persona.
 *
 * Reglas:
 *  - solo con un precio sin condiciones (lib/channel-price, noticePrice);
 *  - uno que ya está en la cola no se toca; uno que una persona descartó
 *    antes (rechazado o vencido) no vuelve solo: eso lo decide ella desde
 *    "Agregar";
 *  - la ficha se lee de /products/{id} (ruta abierta de ML), una por
 *    producto, nunca en masa: la pasada pone un tope (lib/channel-sync).
 */

export type QueueOutcome = 'en_cola' | 'ya_en_cola' | 'descartado_antes' | 'sin_precio' | 'no_se_puede' | 'sin_ml' | 'error';

export interface QueueItem {
  mlId: string;
  deal: NoticeDeal;
  /** Cuándo salió el aviso: queda como la hora en que se vio el precio. */
  postedAt: string;
}

export interface QueueResult {
  outcome: QueueOutcome;
  /** Por qué, cuando no entró (sin tokens ni datos de cuenta). */
  detail?: string;
}

/** En una frase, para el resumen de la pasada y el admin. Puro. */
export function queueOutcomeText(result: QueueResult): string {
  switch (result.outcome) {
    case 'en_cola':
      return 'Entró a Candidatos con el precio del aviso.';
    case 'ya_en_cola':
      return 'Ya estaba en Candidatos.';
    case 'descartado_antes':
      return 'Una persona lo descartó antes: no vuelve solo.';
    case 'sin_precio':
      return 'El aviso no da un precio sin condiciones.';
    case 'sin_ml':
      return 'Mercado Libre no dejó leer la ficha; se intenta con el próximo aviso.';
    case 'no_se_puede':
      return result.detail ? `No se puede agregar: ${result.detail}` : 'No se puede agregar.';
    default:
      return result.detail ? `Falló: ${result.detail}` : 'Falló.';
  }
}

/** Nunca lanza: lo que pase queda en el resultado. */
export async function queueChannelCandidate(admin: SupabaseClient, item: QueueItem, actor: string): Promise<QueueResult> {
  const price = noticePrice(item.deal);
  if (!price.ok) return { outcome: 'sin_precio' };

  try {
    const { data: existing, error } = await admin
      .from('product_candidates')
      .select('id, status')
      .eq('ml_product_id', item.mlId)
      .maybeSingle();
    if (error) return { outcome: 'error', detail: `no se pudo leer la cola: ${error.message}` };
    const status = (existing as { status?: string } | null)?.status;
    if (status === 'pending_review') return { outcome: 'ya_en_cola' };
    if (status) return { outcome: 'descartado_antes' };

    const token = await getMlToken();
    if (!token) return { outcome: 'sin_ml', detail: mlTokenError() ?? undefined };
    const usable = await directLinksUsable(admin);
    const settings = usable ? await readAffiliateSettings(admin) : null;
    const ctx = {
      admin,
      token,
      affiliate: settings ? { word: settings.word, tool: settings.tool } : null,
      minCommission: minCommissionFromEnv(),
    };

    const seenAt = Number.isFinite(Date.parse(item.postedAt)) ? new Date(item.postedAt).toISOString() : new Date().toISOString();
    const inspected = await inspectCatalogProduct(item.mlId, item.mlId, ctx, { ...price.value, seenAt });
    if ('notFound' in inspected) return { outcome: 'no_se_puede', detail: 'Mercado Libre no tiene una ficha con ese código.' };
    const { preview, candidate } = inspected;
    if (preview.state === 'en_sitio') return { outcome: 'no_se_puede', detail: 'ya está en el sitio.' };
    if (!candidate) return { outcome: 'no_se_puede', detail: preview.reason ?? 'no pasa los filtros del sitio.' };

    const saved = await saveManualCandidate(admin, candidate);
    if (!saved.ok) return { outcome: 'error', detail: saved.error };

    await logAdminEvent(admin, {
      actor,
      action: 'agregar_desde_ml',
      target: saved.id,
      after: { ml_product_id: item.mlId, name: preview.name, price: preview.price, origen: 'canal automático', publish: false },
    });
    return { outcome: 'en_cola' };
  } catch (err) {
    return { outcome: 'error', detail: err instanceof Error ? err.message.slice(0, 200) : 'error desconocido' };
  }
}
