import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OUTPUT_FOLDER,
  draftOutcomeMarkdown,
  draftSheetMarkdown,
  driveMissMessage,
  isQuietFrequentRun,
  outputFolderFor,
  payloadMarkdown,
  runRecapMarkdown,
  runsMoreThanDaily,
} from '../src/index.ts';

/** Tracce su Drive di output e approvazioni (decisioni 447-452). */
describe('cartella e frequenza', () => {
  it('cartella: automazione, poi agente, poi 06_Report', () => {
    expect(outputFolderFor({ output: { folder: '03_Marketing' } }, { outputFolder: '04_Social' })).toBe(
      '04_Social',
    );
    expect(outputFolderFor({ output: { folder: '03_Marketing' } }, null)).toBe('03_Marketing');
    expect(outputFolderFor({ output: { folder: null } }, {})).toBe(DEFAULT_OUTPUT_FOLDER);
  });

  it('più di una volta al giorno: ogni ora, ogni 15 minuti, più ore; una volta al giorno o meno no', () => {
    for (const c of ['0 * * * *', '15 * * * *', '*/15 * * * *', '0 8,18 * * *', '0 9-17 * * 1-5', 'rotto'])
      expect(runsMoreThanDaily(c), c).toBe(true);
    for (const c of ['0 9 * * *', '30 7 * * 1-5', '0 8 1 * *', '0 17 * * 5'])
      expect(runsMoreThanDaily(c), c).toBe(false);
  });

  it('run di controllo senza novità: solo pianificata frequente, senza bozze né avvisi', () => {
    const oraria = { trigger: { type: 'schedule' as const, cron: '0 * * * *', timezone: 'Europe/Rome' } };
    const giornaliera = {
      trigger: { type: 'schedule' as const, cron: '0 9 * * *', timezone: 'Europe/Rome' },
    };
    expect(isQuietFrequentRun({ automation: oraria, drafts: 0, alerts: 0 })).toBe(true);
    expect(isQuietFrequentRun({ automation: oraria, drafts: 1, alerts: 0 })).toBe(false);
    expect(isQuietFrequentRun({ automation: oraria, drafts: 0, alerts: 1 })).toBe(false);
    expect(isQuietFrequentRun({ automation: giornaliera, drafts: 0, alerts: 0 })).toBe(false);
    expect(isQuietFrequentRun({ automation: { trigger: { type: 'manual' } }, drafts: 0, alerts: 0 })).toBe(
      false,
    );
    expect(isQuietFrequentRun({ automation: null, drafts: 0, alerts: 0 })).toBe(false);
  });

  it('avviso rosso: cartella del cliente o dell’agenzia, Drive non collegato, errore', () => {
    expect(driveMissMessage('no_folder', true)).toBe('Non salvato su Drive: collega la cartella del cliente');
    expect(driveMissMessage('no_folder', false)).toContain("cartella dell'agenzia");
    expect(driveMissMessage('no_writer', true)).toContain('non è collegato su questo computer');
    expect(driveMissMessage('error', true)).toContain('non è riuscito');
  });
});

describe('testi su Drive', () => {
  const payload = {
    testo: 'Ciao Chiara,\ngrazie per la recensione!',
    reviewId: 'rev_002',
    canali: ['sms', 'email'],
    pubblica: true,
    budget: { giornaliero: 20 },
    mcp: { operationId: 'reply', params: { id: 'rev_002' } },
  };

  it('contenuto leggibile: testi lunghi come paragrafi, campi brevi in riga, elenchi, JSON, chiamata tecnica in fondo', () => {
    const md = payloadMarkdown(payload);
    expect(md).toContain('**testo**\n\nCiao Chiara,\ngrazie per la recensione!');
    expect(md).toContain('- **reviewId**: rev_002');
    expect(md).toContain('- **pubblica**: sì');
    expect(md).toContain('**canali**\n\n- sms\n- email');
    expect(md).toContain('"giornaliero": 20');
    expect(md.indexOf('Dettagli tecnici (mcp)')).toBeGreaterThan(md.indexOf('budget'));
    expect(payloadMarkdown('solo testo')).toBe('solo testo');
  });

  it('scheda della bozza: stato, chi, cliente, livello, costo, perché, contenuto e file', () => {
    const md = draftSheetMarkdown({
      title: 'Risposta a Chiara',
      agentName: 'Clark Kent',
      clientName: 'Palestra Demo',
      actionName: 'Rispondi a una recensione',
      level: 'spend',
      isPublication: true,
      rationale: 'Recensione a 5 stelle senza risposta da 3 giorni.',
      estimatedImpact: 'Più fiducia',
      estimatedCostEur: 12.5,
      payload,
      files: [
        {
          fileId: 'f1',
          name: 'Allegato.md',
          url: 'https://drive.google.com/f1',
          mimeType: 'text/markdown',
          logicalPath: '06_Report',
        },
      ],
      createdAt: new Date('2026-12-21T16:05:00Z'),
    });
    expect(md).toContain('# Bozza: Risposta a Chiara');
    expect(md).toContain('- Stato: In attesa di approvazione');
    expect(md).toContain('- Cliente: Palestra Demo');
    expect(md).toContain('Spesa (parte solo dopo l’approvazione del Capo) · pubblicazione');
    expect(md).toContain('21 dicembre 2026');
    expect(md).toContain('17:05'); // fuso di Roma
    expect(md).toMatch(/Costo stimato: 12,50\s€/);
    expect(md).toContain('- Impatto stimato: Più fiducia');
    expect(md).toContain('[Allegato.md](https://drive.google.com/f1)');
  });

  it('esito: approvata con le modifiche, rifiutata con il motivo', () => {
    const base = {
      title: 'Risposta a Chiara',
      agentName: 'Clark Kent',
      clientName: null,
      actionName: 'Rispondi a una recensione',
      deciderName: 'Giovanni',
      decidedAt: '2026-12-21T16:30:00.000Z',
      payload,
      originalPayload: null,
      sheet: {
        fileId: 's1',
        name: 'Bozza – Risposta.md',
        url: 'https://drive.google.com/s1',
        mimeType: 'text/markdown',
        logicalPath: '06_Report',
      },
    };
    const ok = draftOutcomeMarkdown({ ...base, status: 'edited', reason: null, diff: '-Ciao\n+Ciao Chiara' });
    expect(ok).toContain('- Decisione: Approvata con modifiche');
    expect(ok).toContain('- Chi ha deciso: Giovanni');
    expect(ok).toContain('17:30');
    expect(ok).toContain('- Cliente: Agenzia (nessun cliente)');
    expect(ok).toContain('## Versione finale approvata');
    expect(ok).toContain('```diff\n-Ciao\n+Ciao Chiara\n```');
    expect(ok).toContain('[Bozza – Risposta.md](https://drive.google.com/s1)');
    const no = draftOutcomeMarkdown({ ...base, status: 'rejected', reason: 'Tono sbagliato', diff: null });
    expect(no).toContain('- Decisione: Rifiutata');
    expect(no).toContain('- Motivo: Tono sbagliato');
    expect(no).toContain('## Proposta rifiutata');
    expect(no).not.toContain('Versione finale');
  });

  it('resoconto di una run senza report', () => {
    const md = runRecapMarkdown({
      agentName: 'Nick Fury',
      clientName: 'Eko srl',
      what: 'Resoconto – Piano della settimana',
      summary: 'Tre attività proposte.',
      alerts: [{ severity: 'critical', title: 'Budget quasi finito', body: '90% speso' }],
      questions: ['Confermi il lancio di lunedì?'],
      sources: ['Meta Ads (https://business.facebook.com)'],
      drafts: [{ title: 'Bozza A', link: null }],
      at: new Date('2026-12-21T08:00:00Z'),
    });
    expect(md).toContain('# Resoconto – Piano della settimana');
    expect(md).toContain('Tre attività proposte.');
    expect(md).toContain('- ⚠️ Budget quasi finito: 90% speso');
    expect(md).toContain('- Confermi il lancio di lunedì?');
    expect(md).toContain('- Bozza A');
  });
});
