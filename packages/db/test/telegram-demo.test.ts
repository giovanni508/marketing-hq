import { describe, expect, it } from 'vitest';
import { runTelegramDemo } from '../src/demo/telegram-demo.ts';

describe('demo da terminale del bot Telegram', () => {
  it('vocale finto → trascrizione → Vai → diretta → bozza → Approva, tutto come Giovanni', async () => {
    const lines: string[] = [];
    const r = await runTelegramDemo({ log: (l) => lines.push(l) });
    expect(r.draftStatus).toBe('approved');
    expect(r.launchedBy).toBe(r.decidedBy);
    expect(r.group.some((t) => t.startsWith('Partito: Zeno è al lavoro'))).toBe(true);
    expect(lines.join('\n')).toContain('Demo completata.');
    // nessun token né indirizzo della Bot API nell'uscita
    expect(lines.join('\n')).not.toMatch(/api\.telegram\.org|bot\d+:/);
  });
});
