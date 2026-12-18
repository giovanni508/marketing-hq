import { describe, expect, it } from 'vitest';
import { runDemo } from '../src/demo/run-demo.ts';

describe('demo da riga di comando', () => {
  it('Clark Kent produce una bozza, il Capo la approva e il gate autorizza la pubblicazione simulata', async () => {
    const lines: string[] = [];
    const r = await runDemo({ log: (l) => lines.push(l) });
    expect(r.runStatus).toBe('awaiting_approval');
    expect(r.attempts).toBe(2); // bocciata una volta, poi superata
    expect(r.draftStatusBeforeApproval).toBe('pending');
    expect(r.draftStatusAfter).toBe('executed');
    expect(r.blockedBeforeApproval).toContain("serve l'approvazione");
    expect(r.managerBlocked).toMatch(/solo il Capo/);
    expect(r.publishedCalls).toBe(1);
    expect(r.secondExecutionBlocked).toContain('già stata eseguita');
    expect(r.unlinkedAccountBlocked).toContain('non è agganciato a questo cliente');
    expect(lines.join('\n')).toContain('Demo completata.');
  });
});
