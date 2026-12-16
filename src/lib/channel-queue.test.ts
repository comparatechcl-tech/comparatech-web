import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Un producto del canal que no está en el sitio entra solo a Candidatos
 * (lib/channel-queue), con Mercado Libre y la base de mentira. Lo que
 * importa: entra con el precio y la hora del aviso, no pisa lo que una
 * persona ya decidió, y nunca lanza.
 */

const fakes = vi.hoisted(() => ({
  token: 'token-ml' as string | null,
  inspect: vi.fn(),
  save: vi.fn(),
  approve: vi.fn(),
  events: [] as unknown[],
}));

vi.mock('@/lib/ml-enrichment', () => ({ getMlToken: vi.fn(async () => fakes.token), mlTokenError: () => 'ML respondió 429' }));
vi.mock('@/lib/manual-add', () => ({
  inspectCatalogProduct: (...args: unknown[]) => fakes.inspect(...args),
  saveManualCandidate: (...args: unknown[]) => fakes.save(...args),
}));
vi.mock('@/lib/admin-settings', () => ({ directLinksUsable: vi.fn(async () => true) }));
vi.mock('@/lib/settings', () => ({ readAffiliateSettings: vi.fn(async () => ({ word: 'comparatech', tool: '123' })) }));
vi.mock('@/lib/prospect-filter', () => ({ minCommissionFromEnv: () => 1000 }));
vi.mock('@/lib/admin-audit', () => ({ logAdminEvent: vi.fn(async (_a: unknown, e: unknown) => void fakes.events.push(e)) }));
vi.mock('@/lib/candidate-approve', () => ({ approveCandidateCore: (...args: unknown[]) => fakes.approve(...args) }));

import { queueChannelCandidate, queueOutcomeText } from '@/lib/channel-queue';

function admin(existing: { id: string; status: string; source?: string } | null, error: { message: string } | null = null) {
  return {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: existing, error }) }) }),
    }),
  } as unknown as SupabaseClient;
}

const deal = { name: 'Sérum Medicube', price: 29_990, coupon: null, mlId: 'MLC65345243', discountPct: null, conditional: false };
const item = { mlId: 'MLC65345243', deal, postedAt: '2026-11-30T14:05:00.000Z' };

describe('queueChannelCandidate', () => {
  beforeEach(() => {
    fakes.token = 'token-ml';
    fakes.inspect.mockReset();
    fakes.save.mockReset();
    fakes.events = [];
    fakes.inspect.mockResolvedValue({
      preview: { state: 'listo', name: 'Medicube PDRN Serum', price: 29_990, reason: null },
      candidate: { ml_product_id: 'MLC65345243', name: 'Medicube PDRN Serum', price: 29_990 },
    });
    fakes.save.mockResolvedValue({ ok: true, id: 'cand-1' });
    fakes.approve.mockReset();
    fakes.approve.mockResolvedValue({ ok: true, outcome: 'publicado', slug: 'medicube-pdrn' });
  });

  it('lee la ficha con el precio y la hora del aviso, guarda el candidato, lo publica solo y lo anota en la actividad (30-11-2026)', async () => {
    const result = await queueChannelCandidate(admin(null), item, 'canal de afiliados');
    expect(result).toEqual({ outcome: 'publicado' });
    // Se aprueba con el actor del canal y sin link pegado (el directo se arma desde la ficha).
    expect(fakes.approve).toHaveBeenCalledWith(expect.anything(), 'cand-1', '', 'canal de afiliados');
    const [id, raw, ctx, known] = fakes.inspect.mock.calls[0] as [string, string, { token: string; affiliate: unknown; minCommission: number }, unknown];
    expect([id, raw]).toEqual(['MLC65345243', 'MLC65345243']);
    expect(ctx).toMatchObject({ token: 'token-ml', affiliate: { word: 'comparatech', tool: '123' }, minCommission: 1000 });
    expect(known).toEqual({ price: 29_990, listPrice: null, seenAt: '2026-11-30T14:05:00.000Z' });
    expect(fakes.save).toHaveBeenCalledTimes(1);
    expect(fakes.events[0]).toMatchObject({ actor: 'canal de afiliados', action: 'agregar_desde_ml', target: 'cand-1', after: { origen: 'canal automático', publish: true } });
  });

  it('si publicar falla, queda en Candidatos con el motivo; en pausa lo dice', async () => {
    fakes.approve.mockResolvedValueOnce({ ok: false, error: 'Falta el link de afiliado' });
    expect(await queueChannelCandidate(admin(null), item, 'x')).toEqual({ outcome: 'en_cola', detail: 'Falta el link de afiliado' });
    fakes.approve.mockResolvedValueOnce({ ok: true, outcome: 'en_pausa', reason: 'sin_ganador', slug: 's' });
    expect(await queueChannelCandidate(admin(null), item, 'x')).toEqual({ outcome: 'en_pausa' });
  });

  it('un candidato automático que espera precio se publica con el del aviso (16-12-2026)', async () => {
    const waiting = admin({ id: 'c', status: 'pending_review', source: 'sin_precio' });
    expect(await queueChannelCandidate(waiting, item, 'x')).toEqual({ outcome: 'publicado' });
    expect(fakes.save).toHaveBeenCalledTimes(1);
  });

  it('no toca lo que ya está en la cola ni lo que una persona descartó', async () => {
    expect(await queueChannelCandidate(admin({ id: 'c', status: 'pending_review' }), item, 'x')).toEqual({ outcome: 'ya_en_cola' });
    expect(await queueChannelCandidate(admin({ id: 'c', status: 'rejected' }), item, 'x')).toEqual({ outcome: 'descartado_antes' });
    expect(fakes.inspect).not.toHaveBeenCalled();
  });

  it('sin precio sin condiciones, o sin ficha, no entra', async () => {
    expect(await queueChannelCandidate(admin(null), { ...item, deal: { ...deal, coupon: 'ABC' } }, 'x')).toEqual({ outcome: 'sin_precio' });
    fakes.inspect.mockResolvedValueOnce({ notFound: true });
    expect((await queueChannelCandidate(admin(null), item, 'x')).outcome).toBe('no_se_puede');
    fakes.inspect.mockResolvedValueOnce({ preview: { state: 'no_se_puede', reason: 'es un medicamento' }, candidate: null });
    expect(await queueChannelCandidate(admin(null), item, 'x')).toEqual({ outcome: 'no_se_puede', detail: 'es un medicamento' });
    expect(fakes.save).not.toHaveBeenCalled();
  });

  it('sin token de Mercado Libre o con una falla, lo dice y no lanza', async () => {
    fakes.token = null;
    expect(await queueChannelCandidate(admin(null), item, 'x')).toEqual({ outcome: 'sin_ml', detail: 'ML respondió 429' });
    fakes.token = 'token-ml';
    fakes.inspect.mockRejectedValueOnce(new Error('se cayó'));
    expect(await queueChannelCandidate(admin(null), item, 'x')).toEqual({ outcome: 'error', detail: 'se cayó' });
    expect((await queueChannelCandidate(admin(null, { message: 'sin base' }), item, 'x')).outcome).toBe('error');
  });

  it('queueOutcomeText explica cada caso', () => {
    expect(queueOutcomeText({ outcome: 'publicado' })).toMatch(/Se publicó solo/);
    expect(queueOutcomeText({ outcome: 'en_cola' })).toMatch(/Entró a Candidatos/);
    expect(queueOutcomeText({ outcome: 'en_cola', detail: 'x' })).toBe('Entró a Candidatos (no se pudo publicar solo: x).');
    expect(queueOutcomeText({ outcome: 'descartado_antes' })).toMatch(/no vuelve solo/);
    expect(queueOutcomeText({ outcome: 'no_se_puede', detail: 'x' })).toBe('No se puede agregar: x');
  });
});
