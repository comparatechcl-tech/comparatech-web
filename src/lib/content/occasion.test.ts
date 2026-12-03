import { describe, expect, it } from 'vitest';
import { hasForbiddenWord } from '@/lib/social/interest';
import { NOTICE_OCCASIONS, OCCASION_LABEL, isNoticeOccasion, noticeOccasion, occasionLabelOf, occasionOf } from './occasion';

// El aviso del canal del 03-12-2026 (recortado), tal como llegó.
const AVISO_NAVIDAD = `Si buscas armar historias enfocadas en *regalos de Navidad o compras de vacaciones*, estas recomendaciones te pueden servir:

🌸 *50% OFF Fragancias Árabes*
https://tinyurl.com/yrtpwthp

*Yara Elixir Lattafa Eau de Parfum 100ml Mujer*
Antes ~$54.990~ → *Ahora $32.990*
https://tinyurl.com/yd9m7fa8`;

describe('noticeOccasion', () => {
  it('reconoce la ocasión que nombra el aviso; con dos, la primera', () => {
    expect(noticeOccasion(AVISO_NAVIDAD)).toBe('navidad');
    expect(noticeOccasion('Ideas para las vacaciones de verano 🏖️')).toBe('vacaciones');
    expect(noticeOccasion('Todo para la vuelta a clases 🎒')).toBe('vuelta_a_clases');
    expect(noticeOccasion('Regalos para el Día de la Madre')).toBe('dia_de_la_madre');
    expect(noticeOccasion('Para el dia del padre 👔')).toBe('dia_del_padre');
    expect(noticeOccasion('Compras de vacaciones y regalos navideños')).toBe('vacaciones');
  });

  it('sin ocasión no inventa una', () => {
    expect(noticeOccasion('Ojo con esta selección de tecnología y gaming 🎮📱 👇')).toBeNull();
    // "Navidad" dentro de otra palabra no cuenta como ocasión; "vacacionesx" tampoco.
    expect(noticeOccasion('Parlante vacacionesx')).toBeNull();
    expect(noticeOccasion('')).toBeNull();
  });

  it('isNoticeOccasion acepta solo las ocasiones conocidas', () => {
    for (const o of NOTICE_OCCASIONS) expect(isNoticeOccasion(o)).toBe(true);
    expect(isNoticeOccasion('cyber')).toBe(false);
    expect(isNoticeOccasion(null)).toBe(false);
    expect(isNoticeOccasion(3)).toBe(false);
  });
});

describe('occasionOf', () => {
  const NOW = new Date('2026-12-03T20:00:00Z');
  const today = { price_checked_at: '2026-12-03T19:05:00Z', offer_info: { source: 'canal', occasion: 'navidad' } };

  it('vale mientras el precio es el de hoy', () => {
    expect(occasionOf(today, NOW)).toBe('navidad');
    expect(occasionLabelOf(today, NOW)).toBe('Regalo de Navidad');
    // 24 horas y un minuto después el precio ya es de referencia: la ocasión se fue con él.
    expect(occasionOf(today, new Date('2026-12-04T19:06:00Z'))).toBeNull();
    expect(occasionLabelOf(today, new Date('2026-12-04T19:06:00Z'))).toBeNull();
  });

  it('sin ocasión guardada, o con una desconocida, no hay ocasión', () => {
    expect(occasionOf({ ...today, offer_info: { source: 'canal' } }, NOW)).toBeNull();
    expect(occasionOf({ ...today, offer_info: { occasion: 'cyber' } }, NOW)).toBeNull();
    expect(occasionOf({ ...today, offer_info: null }, NOW)).toBeNull();
    expect(occasionOf({ price_checked_at: null, offer_info: { occasion: 'navidad' } }, NOW)).toBeNull();
  });

  it('las frases respetan la voz de marca', () => {
    for (const label of Object.values(OCCASION_LABEL)) {
      expect(hasForbiddenWord(label)).toBe(false);
      expect(label).not.toMatch(/hoy|mejor|barato/i);
    }
  });
});
