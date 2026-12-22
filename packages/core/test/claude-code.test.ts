import { describe, expect, it } from 'vitest';
import {
  CLAUDE_CODE_TEXT_MAX,
  ClaudeCodeEventInput,
  ClaudeCodeReport,
  CONTRACTS_VERSION,
  isClaudeCodeOpen,
  isContractsVersionSupported,
  JobKind,
} from '../src/contracts/index.ts';

const event = { seq: 0, agentSlug: 'fury', kind: 'persona', text: 'ciao', at: '2026-12-22T10:00:00.000Z' };

describe('contratti 1.12: «Passa a Claude Code»', () => {
  it('versione MINOR e nuovo tipo di job', () => {
    expect(CONTRACTS_VERSION).toMatch(/^1\.(1[2-9]|[2-9][0-9])\./);
    expect(isContractsVersionSupported('1.11', CONTRACTS_VERSION)).toBe(true);
    expect(JobKind.options).toContain('claude_code_session');
  });
  it('gli eventi hanno limiti di testo, tipo e nome dell’agente', () => {
    expect(ClaudeCodeEventInput.safeParse(event).success).toBe(true);
    expect(ClaudeCodeEventInput.safeParse({ ...event, agentSlug: null }).success).toBe(true);
    for (const bad of [
      { ...event, text: '' },
      { ...event, text: 'x'.repeat(CLAUDE_CODE_TEXT_MAX + 1) },
      { ...event, seq: -1 },
      { ...event, kind: 'tool_input' },
      { ...event, agentSlug: '../x' },
    ])
      expect(ClaudeCodeEventInput.safeParse(bad).success).toBe(false);
  });
  it('il computer non può riportare le fasi che decide il server', () => {
    for (const phase of ['in_coda', 'annullata'])
      expect(ClaudeCodeReport.safeParse({ phase }).success).toBe(false);
    expect(isClaudeCodeOpen('aperta')).toBe(true);
    expect(isClaudeCodeOpen('annullata')).toBe(false);
  });
});
