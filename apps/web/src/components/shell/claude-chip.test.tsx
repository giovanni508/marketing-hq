import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ConnectorView } from '@/data/types';
import { myClaudeChip } from '@/lib/account-claude';
import { ClaudeChip } from './claude-chip';

const claude = (over: Partial<ConnectorView> = {}): ConnectorView => ({
  id: 'claude',
  name: 'Claude',
  service: 'Anthropic',
  ownership: 'personal',
  statusBar: true,
  light: 'green',
  accountLabel: 'ada@studio.example · Team · Studio',
  latencyMs: 120,
  detail: null,
  lastCheckedAt: null,
  expectedAccount: null,
  accountMismatch: false,
  people: [],
  reach: [],
  ...over,
});

describe('account Claude sempre visibile nella barra in alto', () => {
  it("mostra l'e-mail dell'account collegato, con il resto nel suggerimento, e porta a Collega Claude", () => {
    const chip = myClaudeChip([claude()]);
    expect(chip.email).toBe('ada@studio.example');
    const html = renderToStaticMarkup(<ClaudeChip claude={chip} />);
    expect(html).toContain('ada@studio.example');
    expect(html).toContain('href="/collega-claude"');
    expect(html).toContain('ada@studio.example · Team · Studio');
  });
  it('senza account, senza computer o in caricamento lo dice in chiaro', () => {
    expect(myClaudeChip([claude({ accountLabel: null, light: 'red' })]).text).toMatch(/non è collegato/);
    expect(myClaudeChip([claude({ accountLabel: null, light: 'grey' })]).text).toBe(
      'Claude: nessun computer collegato',
    );
    expect(myClaudeChip(undefined).text).toBe('Claude: controllo…');
    expect(myClaudeChip([claude({ accountLabel: null, light: 'green' })]).text).toBe(
      'Claude: account non ancora riportato',
    );
  });
});
