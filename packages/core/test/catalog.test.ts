import { describe, expect, it } from 'vitest';
import {
  AGENT_CATALOG,
  AUTOMATION_CATALOG,
  AutomationSpec,
  CAVE_BACKGROUND,
  ModelsSpec,
  PHASE1_ACTIVE_AGENTS,
  stableId,
} from '../src/index.ts';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

describe('Catalogo agenti', () => {
  it('contiene i 19 agenti con slug, colori e postazioni unici', () => {
    expect(AGENT_CATALOG).toHaveLength(19);
    expect(new Set(AGENT_CATALOG.map((a) => a.slug)).size).toBe(19);
    expect(new Set(AGENT_CATALOG.map((a) => a.color.toUpperCase())).size).toBe(19);
    expect(new Set(AGENT_CATALOG.map((a) => a.station.slug)).size).toBe(19);
  });

  it('ogni colore è leggibile sul fondo della Caverna (contrasto ≥ 4.5)', () => {
    for (const a of AGENT_CATALOG)
      expect(contrast(a.color, CAVE_BACKGROUND), a.slug).toBeGreaterThanOrEqual(4.5);
  });

  it('Tony Stark ha il colore scelto all’inizio (#E63946, ARCHITETTURA e model sheet di Kai)', () => {
    expect(AGENT_CATALOG.find((a) => a.slug === 'tony-stark')?.color).toBe('#E63946');
  });

  it('modelli di partenza dalla tabella "Modelli per agente"', () => {
    const get = (s: string) => AGENT_CATALOG.find((a) => a.slug === s)!.models;
    for (const a of AGENT_CATALOG) expect(ModelsSpec.safeParse(a.models).success).toBe(true);
    expect(get('tony-stark')).toMatchObject({ draft: 'opus', critique: 'opus' });
    expect(get('stephen-strange')).toMatchObject({ draft: 'opus', critique: 'opus' });
    expect(get('alfred')).toMatchObject({ draft: 'opus', critique: 'opus' });
    expect(get('barry-allen')).toMatchObject({ draft: 'haiku', critique: 'sonnet' });
    expect(get('victor-stone')).toMatchObject({ draft: 'haiku', critique: null });
    expect(get('clark-kent')).toMatchObject({ draft: 'sonnet', critique: 'sonnet' });
    expect(get('oliver-queen')).toMatchObject({ draft: 'sonnet', critique: 'opus' });
  });

  it('in Fase 1 sono attivi almeno i 3 pilota più Victor Stone e Alfred (lo stato viene dai manifest)', () => {
    expect(PHASE1_ACTIVE_AGENTS).toEqual(
      expect.arrayContaining(['alfred', 'charles-xavier', 'clark-kent', 'tony-stark', 'victor-stone']),
    );
  });
});

describe('Catalogo automazioni', () => {
  it('76 automazioni numerate 1..76 con id unici e agente esistente', () => {
    expect(AUTOMATION_CATALOG).toHaveLength(76);
    expect(AUTOMATION_CATALOG.map((a) => a.number)).toEqual(Array.from({ length: 76 }, (_, i) => i + 1));
    expect(new Set(AUTOMATION_CATALOG.map((a) => a.id)).size).toBe(76);
    const slugs = new Set(AGENT_CATALOG.map((a) => a.slug));
    for (const a of AUTOMATION_CATALOG) {
      expect(slugs.has(a.agentSlug), a.id).toBe(true);
      expect(AutomationSpec.safeParse({ ...a, phase1: a.phase1 }).success, a.id).toBe(true);
    }
  });

  it("ogni agente ha almeno un'automazione", () => {
    for (const a of AGENT_CATALOG)
      expect(
        AUTOMATION_CATALOG.some((x) => x.agentSlug === a.slug),
        a.slug,
      ).toBe(true);
  });

  it('attive in Fase 1: almeno le ★ più 73 e 75 di Alfred (lo stato viene dai manifest)', () => {
    const active = AUTOMATION_CATALOG.filter((a) => a.phase1 === 'active').map((a) => a.number);
    expect(active).toEqual(expect.arrayContaining([5, 6, 7, 8, 9, 42, 43, 44, 45, 54, 55, 56, 71, 73, 75]));
  });

  it('i trigger after_approval puntano ad automazioni esistenti', () => {
    const ids = new Set(AUTOMATION_CATALOG.map((a) => a.id));
    for (const a of AUTOMATION_CATALOG)
      if (a.trigger.type === 'after_approval')
        for (const of of [a.trigger.of].flat()) expect(ids.has(of), a.id).toBe(true);
  });
});

describe('stableId', () => {
  it('è deterministico e ha il formato UUID v4', () => {
    expect(stableId('x')).toBe(stableId('x'));
    expect(stableId('x')).not.toBe(stableId('y'));
    for (let i = 0; i < 500; i++)
      expect(stableId(`chiave:${i}`)).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
  });
});
