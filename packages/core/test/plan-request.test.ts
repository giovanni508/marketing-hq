import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildPersonReplyPrompt, samplePersonReply } from '../src/chat/person-replies.ts';
import type { ChatMessage } from '../src/contracts/index.ts';
import { FINISH_WORK_RULES } from '../src/runner/finish-work.ts';
import { PLAN_AUTOMATION } from '../src/social/month-view.ts';
import {
  asksForPlan,
  monthFromText,
  PLAN_AGENT,
  PLAN_AGENT_HERO,
  planGoesElsewhere,
} from '../src/social/plan-request.ts';

const AGENTS = new URL('../../../agents/', import.meta.url);

describe('il piano editoriale lo scrive solo Sole (586)', () => {
  it('nei manifest l’azione è di un agente solo, ed è quello', () => {
    const owners = readdirSync(AGENTS, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .flatMap((d) => {
        try {
          const m = JSON.parse(readFileSync(new URL(`${d.name}/agent.json`, AGENTS), 'utf8'));
          return m.actions.some((a: { id: string }) => a.id === 'piano-editoriale') ? [m.slug ?? d.name] : [];
        } catch {
          return [];
        }
      });
    expect(owners).toEqual([PLAN_AGENT]);
    expect(PLAN_AUTOMATION.startsWith(`${PLAN_AGENT}.`)).toBe(true);
    expect(PLAN_AGENT_HERO).toBe('Sole');
  });

  it.each([
    'fammi il piano editoriale di gennaio',
    'Prepara un nuovo piano editoriale per la palestra',
    '@Kai mi prepari il piano editoriale?',
    'Ci serve il calendario editoriale di febbraio',
    'crea anche il piano social',
    'Potresti scrivermi un piano editoriale?',
    'Piano editoriale di gennaio',
    'Ciao Pia! Genera il piano editoriale.',
    'vorrei un piano editoriale, grazie',
  ])('lo riconosce: %s', (t) => expect(asksForPlan(t)).toBe(true));

  it.each([
    'prepara i post del piano editoriale',
    'segui il piano editoriale approvato',
    'fai gli annunci partendo dal piano editoriale',
    'non fare il piano editoriale, solo gli annunci',
    'prepara il piano media di gennaio',
    'il piano editoriale che ha scritto Sole va bene?',
    'come va?',
    '',
    null,
  ])('non lo confonde: %s', (t) => expect(asksForPlan(t)).toBe(false));

  it.each([
    ['fammi il piano editoriale di marzo', '2027-03'],
    ['piano editoriale di dicembre', '2026-12'],
    ['Piano di Gennaio 2028', '2028-01'],
    ['il piano del mese prossimo', '2027-01'],
    ['il piano di questo mese', '2026-12'],
    ['il piano di gennaio e febbraio', null],
    ['il piano di novembre 2026', null],
    ['fammi il piano editoriale', null],
  ])('capisce il mese: %s', (t, month) =>
    expect(monthFromText(t, new Date('2026-12-29T15:00:00Z'))).toBe(month),
  );

  it('cambia agente solo se quello scelto non è Sole', () => {
    expect(planGoesElsewhere('tony-stark', 'fammi il piano editoriale')).toBe(true);
    expect(planGoesElsewhere(PLAN_AGENT, 'fammi il piano editoriale')).toBe(false);
    expect(planGoesElsewhere('tony-stark', 'fammi tre annunci')).toBe(false);
  });

  it('lo sanno tutti: regola di fine lavoro e risposte in chat', () => {
    expect(FINISH_WORK_RULES).toContain('Il piano editoriale di un cliente lo scrive solo Sole');
    const system = (agentSlug: string) =>
      buildPersonReplyPrompt({
        agentSlug,
        message: { id: 'm', authorName: 'Giovanni', text: 'fammi il piano editoriale' } as ChatMessage,
        context: [],
        facts: [],
        channelLabel: '#squadra',
      }).system;
    expect(system('tony-stark')).toContain('Sole (Social e piano editoriale)');
    expect(system('tony-stark')).toContain('Il piano editoriale lo scrive sempre e solo Sole.');
    expect(samplePersonReply('tony-stark', [], { text: 'fammi il piano editoriale' }).text).toContain(
      'lancia Sole',
    );
    expect(system(PLAN_AGENT)).toContain('Il piano editoriale lo scrivi sempre e solo tu.');
  });
});
