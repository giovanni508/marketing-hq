import { describe, expect, it } from 'vitest';
import { runTelegramDemo } from '../src/demo/telegram-demo.ts';

describe('demo da terminale del bot Telegram', () => {
  it('vocale finto → trascrizione → Vai → Zeno spento → Accendi Zeno → Sì → Vai → diretta → bozza → Approva, tutto come Giovanni', async () => {
    const lines: string[] = [];
    const r = await runTelegramDemo({ log: (l) => lines.push(l) });
    expect(r.draftStatus).toBe('approved');
    expect(r.launchedBy).toBe(r.decidedBy);
    expect(r.zenoEnabledBy).toBe(r.launchedBy);
    expect(r.group.some((t) => t.startsWith('Non partito: Zeno era spento'))).toBe(true);
    expect(r.group.some((t) => /^Zeno acceso per .+ da Giovanni\.$/.test(t))).toBe(true);
    expect(r.group.some((t) => t.startsWith('Partito: Zeno è al lavoro'))).toBe(true);
    expect(lines.join('\n')).toContain('Demo completata.');
    // nessun token né indirizzo della Bot API nell'uscita
    expect(lines.join('\n')).not.toMatch(/api\.telegram\.org|bot\d+:/);
  });
});
