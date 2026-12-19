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
    // chat della run: narratore (al lavoro, rilettura, bozza pronta, approvata, eseguita) e messaggi della consegna
    expect(r.chat[0]).toMatch(/^Nilo \[status\]: Eccomi: mi prendo cura di/);
    expect(r.chat).toContain(
      'Nilo [handoff]: @Kai un cliente trova la sala pesi affollata la sera: un annuncio sui corsi del mattino?',
    );
    // Kai risponde al passaggio di consegne di Nilo, nella sua voce, senza strumenti (contratti 1.4)
    expect(r.chat).toContain(
      'Kai [status] (risposta): Ricevuto, mi piace! Quando qualcuno lancia il mio lavoro parto da qui con qualche idea nuova.',
    );
    expect(r.chat.some((l) => l.startsWith('HQ [status]: Giovanni ha approvato'))).toBe(true);
    expect(r.chat.some((l) => l.startsWith('HQ [result]: Eseguita:'))).toBe(true);
    expect(r.chat.join('\n')).not.toMatch(/due settimane per avere una risposta/);
  });
});
