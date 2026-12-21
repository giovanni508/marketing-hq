import { describe, expect, it } from 'vitest';
import { tablesForTopic } from '@/data/realtime-topics';
import {
  bulkBusy,
  bulkDone,
  bulkShown,
  reasonOf,
  saveSwitch,
  startBulk,
  switchFailedText,
} from './interruttori';

/** Interruttori della web (decisioni 441-443). */
describe('saveSwitch: salva, poi rilegge la pagina', () => {
  it('riuscito: conferma, rilegge e solo dopo dice all’interruttore che è fatto', async () => {
    const steps: string[] = [];
    const ok = await saveSwitch({
      save: async () => void steps.push('salva'),
      onSaved: () => steps.push('conferma'),
      refresh: async () => void steps.push('rilegge'),
      onError: () => steps.push('errore'),
    });
    expect(ok).toBe(true);
    expect(steps).toEqual(['salva', 'conferma', 'rilegge']);
  });

  it('fallito: messaggio, niente rilettura, l’interruttore torna indietro', async () => {
    const steps: string[] = [];
    let seen: unknown = null;
    const ok = await saveSwitch({
      save: async () => {
        throw new Error('Non riesco a raggiungere il server');
      },
      onSaved: () => steps.push('conferma'),
      refresh: async () => void steps.push('rilegge'),
      onError: (e) => {
        seen = e;
      },
    });
    expect(ok).toBe(false);
    expect(steps).toEqual([]);
    expect((seen as Error).message).toBe('Non riesco a raggiungere il server');
  });

  it('salvato ma la rilettura cade: resta salvato (arriverà col tempo reale)', async () => {
    const ok = await saveSwitch({
      save: async () => undefined,
      refresh: async () => {
        throw new Error('rete');
      },
      onError: () => undefined,
    });
    expect(ok).toBe(true);
  });
});

describe('messaggi', () => {
  it('dice cosa non è cambiato e perché, in una frase finita', () => {
    expect(
      switchFailedText(
        { name: 'Nilo', wanted: true, forWhom: 'Sales Process' },
        new Error('Non riesco a raggiungere il server. Controlla la connessione e riprova.'),
      ),
    ).toBe(
      'Nilo non si è acceso per Sales Process. Non riesco a raggiungere il server. Controlla la connessione e riprova.',
    );
    expect(
      switchFailedText({ name: 'Report settimanale', wanted: false, feminine: true }, new Error('x')),
    ).toBe('Report settimanale non si è spenta. x.');
    expect(switchFailedText({ name: 'Kai', wanted: false }, 'boh')).toBe(
      'Kai non si è spento. Riprova tra un momento.',
    );
  });

  it('il motivo vuoto diventa un invito a riprovare', () => {
    expect(reasonOf(new Error('  '))).toBe('Riprova tra un momento.');
    expect(reasonOf(new Error('Solo il Capo può farlo!'))).toBe('Solo il Capo può farlo!');
  });
});

describe('«Accendi tutti»: gli interruttori si spostano subito', () => {
  it('quelli da cambiare si spostano e girano finché non finiscono; uno fallito torna indietro', () => {
    let b = startBulk(true, ['nilo', 'kai']);
    expect(bulkShown(b, 'nilo', false)).toBe(true);
    expect(bulkShown(b, 'kai', false)).toBe(true);
    // chi non era da cambiare mostra il suo stato
    expect(bulkShown(b, 'zeno', true)).toBe(true);
    expect(bulkBusy(b, 'nilo')).toBe(true);
    expect(bulkBusy(b, 'zeno')).toBe(false);

    b = bulkDone(b, 'nilo', true);
    expect(bulkBusy(b, 'nilo')).toBe(false);
    expect(bulkShown(b, 'nilo', false)).toBe(true);

    b = bulkDone(b, 'kai', false);
    expect(bulkBusy(b, 'kai')).toBe(false);
    expect(bulkShown(b, 'kai', false)).toBe(false);
  });

  it('senza gruppo in corso vale il dato vero', () => {
    expect(bulkShown(null, 'nilo', false)).toBe(false);
    expect(bulkBusy(null, 'nilo')).toBe(false);
  });
});

describe('tempo reale: se un altro accende o spegne, l’interruttore si sposta da solo', () => {
  // le schermate con interruttori ascoltano questi argomenti: la tabella che cambia deve emetterli in produzione
  it('agenti e automazioni per cliente (scheda cliente, postazione)', () => {
    for (const topic of ['clients', 'agents'] as const) {
      expect(tablesForTopic(topic)).toContain('client_agents');
      expect(tablesForTopic(topic)).toContain('client_automations');
    }
  });
  it('avvisi del gruppo Telegram', () => {
    expect(tablesForTopic('telegram')).toContain('telegram_groups');
  });
});
