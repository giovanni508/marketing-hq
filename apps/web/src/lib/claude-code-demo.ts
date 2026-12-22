/**
 * La conversazione finta di «Passa a Claude Code», usata dalla simulazione (`server/sim-claude-code.ts`) e dai dati
 * dimostrativi: nessun Claude vero. Ogni passo arriva un «tempo» dopo il precedente.
 */
import type { ClaudeCodeAgent, ClaudeCodeAgentState, ClaudeCodeEventKind } from '@hq/core/browser';

export interface DemoClaudeCodeStep {
  agentSlug: string;
  kind: ClaudeCodeEventKind;
  text: string;
  /** Lo stato dell'agente dopo questo passo. */
  state?: ClaudeCodeAgentState;
}

export const DEMO_CLAUDE_CODE_FOLDER = 'C:\\Users\\demo\\HQ-Lab-Claude\\agenzia-dimostrativa';

export const DEMO_CLAUDE_CODE_SCRIPT: readonly DemoClaudeCodeStep[] = [
  {
    agentSlug: 'nick-fury',
    kind: 'persona',
    text: 'Zeno, prepariamo la campagna di gennaio per la palestra. Da dove partiamo?',
    state: 'al_lavoro',
  },
  { agentSlug: 'nick-fury', kind: 'attivita', text: 'Sta leggendo un file' },
  {
    agentSlug: 'nick-fury',
    kind: 'agente',
    text: 'Partiamo dalla ricerca: passo a Teo i concorrenti della zona, poi scriviamo gli annunci.',
    state: 'pronto',
  },
  {
    agentSlug: 'bruce-wayne',
    kind: 'persona',
    text: 'Cerca le offerte di gennaio dei concorrenti.',
    state: 'al_lavoro',
  },
  { agentSlug: 'bruce-wayne', kind: 'attivita', text: 'Sta cercando sul web' },
  {
    agentSlug: 'bruce-wayne',
    kind: 'agente',
    text: 'Ho trovato tre offerte. La più forte regala l\u2019iscrizione. Ti salvo il riepilogo in bozze.',
    state: 'aspetta_te',
  },
];

export function withAgentState(
  agents: readonly ClaudeCodeAgent[],
  slug: string,
  state: ClaudeCodeAgentState,
): ClaudeCodeAgent[] {
  return agents.map((a) => (a.slug === slug ? { slug, state } : a));
}
