import { describe, expect, it } from 'vitest';
import type { DraftView } from '@/data/types';
import {
  approveOutcomeText,
  bulkBlock,
  confirmApproveText,
  decidedText,
  doneText,
  draftsOf,
  executionText,
  isInTab,
  manualSteps,
  nextAfter,
  socialMonthHref,
  tabOf,
  waitingLabel,
  waitsForMe,
  whatHappens,
} from './logic';

type Over = Partial<Omit<DraftView, 'draft'>> & { draft?: Record<string, unknown> };
const view = (id: string, over: Over = {}) =>
  ({
    canDecide: true,
    cannotDecideReason: null,
    lockedByOther: false,
    lockedByName: null,
    executionMode: 'none',
    ...over,
    draft: {
      id,
      status: 'pending',
      clientId: 'c1',
      agentSlug: 'clark-kent',
      level: 'action',
      estimatedCostEur: null,
      type: 'risposta',
      payload: { testo: 'ciao' },
      ...over.draft,
    },
  }) as unknown as DraftView;

describe('elenco delle bozze', () => {
  const all = [
    view('a'),
    view('b', { draft: { clientId: 'c2' } }),
    view('c', { draft: { status: 'approved' } }),
    view('d', { draft: { clientId: 'c2', status: 'rejected' } }),
  ];
  it('divide per scheda', () => {
    expect(draftsOf(all, 'attesa', null).list.map((v) => v.draft.id)).toEqual(['a', 'b']);
    expect(draftsOf(all, 'decise', null).list.map((v) => v.draft.id)).toEqual(['c', 'd']);
    expect(draftsOf(all, 'tutte', null).list).toHaveLength(4);
  });
  it('con un cliente scelto mostra le sue e conta quelle degli altri: niente resta nascosto senza dirlo', () => {
    const r = draftsOf(all, 'attesa', 'c1');
    expect(r.list.map((v) => v.draft.id)).toEqual(['a']);
    expect(r.elsewhere).toBe(1);
  });
});

describe('approvate ma da fare a mano', () => {
  const hand = view('m', {
    executionMode: 'manual',
    canMarkDone: true,
    draft: { status: 'approved' },
  });
  const others = [
    view('a', { executionMode: 'manual' }), // ancora da decidere
    view('b', { executionMode: 'mcp', canMarkDone: false, draft: { status: 'approved' } }),
    view('c', { executionMode: 'manual', canMarkDone: false, draft: { status: 'executed' } }),
  ];
  it('stanno in «Da fare» finché qualcuno non le segna come fatte, e restano anche tra le decise', () => {
    expect(others.some(waitsForMe)).toBe(false);
    expect(draftsOf([hand, ...others], 'fare', null).list.map((v) => v.draft.id)).toEqual(['m']);
    expect(draftsOf([hand, ...others], 'decise', null).list.map((v) => v.draft.id)).toEqual(['m', 'b', 'c']);
  });
  it('un collegamento apre la scheda giusta e non sposta chi la vede già', () => {
    expect([hand, ...others].map(tabOf)).toEqual(['fare', 'attesa', 'decise', 'decise']);
    expect(isInTab(hand, 'decise')).toBe(true);
    expect(isInTab(hand, 'tutte')).toBe(true);
    expect(isInTab(hand, 'attesa')).toBe(false);
  });
  it('dopo l’ok il messaggio dice che manca un passo e dove trovarlo', () => {
    expect(decidedText('approve', hand)).toBe('Approvata. Ora va fatta a mano: la trovi in «Da fare».');
    expect(decidedText('edit', hand)).toMatch(/^Modifica salvata e approvata\. .*«Da fare»/);
    expect(decidedText('approve', view('x', { executionMode: 'mcp' }))).toBe(
      'Approvata. Alfred ne prende nota.',
    );
    expect(decidedText('reject', hand)).toBe('Rifiutata, con il tuo motivo.');
    expect(approveOutcomeText(3, [], 2)).toBe('3 consegne approvate. A mano: 2, in «Da fare».');
    expect(approveOutcomeText(1, [], 1)).toBe(
      '1 consegna approvata. Ora va fatta a mano: la trovi in «Da fare».',
    );
    expect(approveOutcomeText(3, [])).toBe('3 consegne approvate.');
  });
});

describe('dopo una decisione si passa alla prossima', () => {
  const list = [view('a'), view('b'), view('c')];
  it('quella dopo; dall’ultima si torna alla penultima; da sola non resta niente', () => {
    expect(nextAfter(list, 'a')).toBe('b');
    expect(nextAfter(list, 'c')).toBe('b');
    expect(nextAfter([view('a')], 'a')).toBeNull();
  });
  it('se la bozza non è nell’elenco si riparte dalla prima', () => {
    expect(nextAfter(list, 'x')).toBe('a');
    expect(nextAfter([], 'x')).toBeNull();
  });
});

describe('approvare più bozze insieme', () => {
  it('una risposta normale sì', () => {
    expect(bulkBlock(view('a'))).toBeNull();
  });
  it('mai una spesa, mai un piano, mai ciò che non posso decidere', () => {
    expect(bulkBlock(view('a', { draft: { level: 'spend' } }))).toMatch(/spese/);
    expect(bulkBlock(view('a', { draft: { estimatedCostEur: 3 } }))).toMatch(/spese/);
    expect(
      bulkBlock(
        view('a', {
          draft: {
            agentSlug: 'nick-fury',
            payload: { passi: [{ n: 1, automationId: 'tony-stark.pacchetto-annunci' }] },
          },
        }),
      ),
    ).toMatch(/piani/);
    expect(bulkBlock(view('a', { canDecide: false, cannotDecideReason: 'Solo il Capo.' }))).toBe(
      'Solo il Capo.',
    );
    expect(bulkBlock(view('a', { lockedByOther: true, lockedByName: 'Luca' }))).toMatch(/Luca/);
    expect(bulkBlock(view('a', { draft: { status: 'approved' } }))).toBe('Già decisa.');
  });
  it('la domanda dice quante sono e cosa si muove davvero', () => {
    expect(confirmApproveText([view('a')])).toBe('Approvi 1 consegna?');
    expect(
      confirmApproveText([
        view('a', { executionMode: 'mcp' }),
        view('b', { executionMode: 'browser' }),
        view('c', { executionMode: 'manual' }),
      ]),
    ).toBe('Approvi 3 consegne? 2 partono da sole, 1 va fatta a mano.');
  });
  it('l’esito dice anche chi non è passata e perché', () => {
    expect(approveOutcomeText(3, [])).toBe('3 consegne approvate.');
    expect(approveOutcomeText(2, ['Il computer non risponde.'])).toBe(
      '2 approvate, 1 non è passata: Il computer non risponde.',
    );
    expect(approveOutcomeText(0, ['No.', 'No.'])).toBe('2 non sono passate: No.');
  });
});

describe('cosa succede con l’ok', () => {
  it('lo dice prima di premere, per ogni modo di esecuzione', () => {
    expect(whatHappens(view('a', { executionMode: 'mcp' }))).toMatch(/da sola/);
    expect(whatHappens(view('a', { executionMode: 'browser' }))).toMatch(/browser/);
    expect(whatHappens(view('a', { executionMode: 'manual' }))).toMatch(/a mano/);
    expect(whatHappens(view('a'))).toMatch(/non parte niente/);
  });

  it('a mano: dice dove sono i passi, o che HQ non lo fa ancora', () => {
    const steps = view('a', {
      executionMode: 'manual',
      draft: { payload: { istruzioni_operatore: ['Apri Business Suite', 'Incolla il testo'] } },
    });
    expect(manualSteps(steps.draft)).toEqual(['Apri Business Suite', 'Incolla il testo']);
    expect(whatHappens(steps)).toBe('Dopo l’ok va fatto a mano: i passi sono scritti qui sopra.');

    const images = view('b', {
      executionMode: 'manual',
      draft: { level: 'spend', payload: { formati: [] } },
    });
    expect(manualSteps(images.draft)).toEqual([]);
    expect(whatHappens(images)).toBe('Dopo l’ok va fatto a mano: HQ non lo fa ancora da solo.');
    // una bozza senza dati, o con passi scritti male, non rompe la pagina
    expect(manualSteps({ payload: null } as never)).toEqual([]);
    expect(manualSteps({ payload: { istruzioni_operatore: 'uno' } } as never)).toEqual([]);
  });
});

describe('dopo l’ok può partire un altro agente', () => {
  const kai = {
    agentSlug: 'tony-stark',
    automationId: 'tony-stark.caricamento-campagna-pausa',
    name: 'Caricamento campagna in pausa',
    missing: null,
  };
  const pack = (over: Partial<DraftView> = {}) => view('p', { followUps: [kai], ...over });

  it('lo dice prima di premere, e non scrive più che non parte niente', () => {
    expect(whatHappens(pack())).toBe('Subito dopo parte Kai: caricamento campagna in pausa.');
    expect(whatHappens(pack({ executionMode: 'mcp' }))).toBe(
      'Con il tuo ok parte da sola dal tuo computer, una volta sola. Subito dopo parte Kai: caricamento campagna in pausa.',
    );
  });

  it('lo ripete dopo la decisione, ma non se la bozza è rifiutata', () => {
    expect(decidedText('approve', pack())).toBe(
      'Approvata. Subito dopo parte Kai: caricamento campagna in pausa.',
    );
    expect(decidedText('edit', pack())).toBe(
      'Modifica salvata e approvata. Subito dopo parte Kai: caricamento campagna in pausa.',
    );
    expect(decidedText('approve', pack({ executionMode: 'manual' }))).toBe(
      'Approvata. Ora va fatta a mano: la trovi in «Da fare». Subito dopo parte Kai: caricamento campagna in pausa.',
    );
    expect(decidedText('reject', pack())).toBe('Rifiutata, con il tuo motivo.');
  });

  it('se al cliente manca l’account dice che resta fermo e perché', () => {
    expect(whatHappens(pack({ followUps: [{ ...kai, missing: 'meta-ads' }] }))).toBe(
      'Dopo toccherebbe a Kai (caricamento campagna in pausa), ma al cliente manca l’account Meta.',
    );
  });
});

const spend = (over: Over = {}) =>
  view('s', {
    executionMode: 'generate',
    ...over,
    draft: {
      agentSlug: 'tony-stark',
      actionId: 'creativita-statiche',
      level: 'spend',
      payload: {
        servizio: 'muapi',
        modello: 'nano-banana-2',
        idVarianti: ['V1'],
        formati: ['1080x1350', '1080x1920'],
        generazioni: ['1080x1350', '1080x1920'].map((formato) => ({
          variante: 'V1',
          formato,
          prompt: 'Una sala pesi la sera, persone viste di spalle, luce calda',
        })),
      },
      ...over.draft,
    },
  });
const clip = (over: Over = {}) =>
  view('c', {
    executionMode: 'generate',
    ...over,
    draft: {
      agentSlug: 'tony-stark',
      actionId: 'script-video-ads',
      level: 'spend',
      payload: {
        servizio: 'muapi',
        formato: '1080x1920',
        generazioni: [
          { modello: 'wan2.2-text-to-video', durata_secondi: 5, prompt: 'Una sala pesi la sera, luce calda' },
        ],
      },
      ...over.draft,
    },
  });

describe('una bozza del mese di social', () => {
  const client = { id: 'c1', slug: 'palestra' } as unknown as DraftView['client'];
  const href = (draft: Record<string, unknown>) => socialMonthHref(view('x', { client, draft }));

  it('porta al mese giusto nella scheda del cliente', () => {
    expect(href({ actionId: 'piano-editoriale', payload: { mese: '2027-01' } })).toBe(
      '/clienti/palestra?scheda=social&mese=2027-01',
    );
    // il 31 gennaio alle 23:30 in UTC in Italia è già febbraio
    expect(
      href({
        actionId: 'visual-e-caption',
        payload: { socialPlanId: 'p1', contenuti: [{ data_ora: '2027-01-31T23:30:00Z' }] },
      }),
    ).toBe('/clienti/palestra?scheda=social&mese=2027-02');
    expect(href({ actionId: 'produzione-reel', payload: { socialPlanId: 'p1' } })).toBe(
      '/clienti/palestra?scheda=social',
    );
  });

  it('le altre bozze non ci portano', () => {
    expect(href({ actionId: 'creativita-statiche', payload: { servizio: 'muapi' } })).toBeNull();
  });
});

describe('approvata, e poi serve ancora qualcuno', () => {
  const exec = (state: 'queued' | 'running' | 'not_started' | 'failed' | 'unverified', over: Over = {}) =>
    spend({ execution: { state, note: null }, ...over, draft: { status: 'approved', ...over.draft } });

  it('«Da fare» raccoglie anche ciò che non è riuscito o è incerto; ciò che è in coda no', () => {
    expect(tabOf(exec('failed', { canRetry: true }))).toBe('fare');
    expect(tabOf(exec('unverified', { canConfirmOutcome: true }))).toBe('fare');
    expect(tabOf(exec('queued'))).toBe('decise');
    // chi non può farla ripartire non se la trova tra le cose da fare
    expect(tabOf(exec('failed'))).toBe('decise');
  });

  it('la riga dell’elenco dice cosa si aspetta, e il dubbio viene prima di tutto', () => {
    const label = (v: DraftView) => waitingLabel(v)?.text ?? null;
    expect(label(exec('unverified', { canConfirmOutcome: true, canMarkDone: true }))).toBe('Da controllare');
    expect(label(exec('failed', { canRetry: true, canMarkDone: true }))).toBe('Da riprovare');
    expect(label(exec('failed', { canMarkDone: true }))).toBe('Da fare a mano');
    expect(label(exec('running'))).toBe('Al lavoro');
    expect(label(exec('queued'))).toBe('In coda');
    expect(label(exec('queued', { startsWhen: 'alle 11:00' }))).toBe('Parte alle 11:00');
    expect(label(view('x'))).toBeNull();
  });

  it('un SMS che aspetta la sua ora dice quando parte', () => {
    const v = exec('queued', { executionMode: 'mcp', startsWhen: 'domani alle 09:00' });
    expect(executionText(v, v.execution as never)).toMatchObject({
      title: 'Parte domani alle 09:00',
      body: expect.stringMatching(/tra le 9 e le 20/),
    });
  });

  it('dopo un errore dice cosa succede riprovando, o chi può farlo', () => {
    const body = (v: DraftView) => executionText(v, v.execution as never).body;
    expect(body(exec('failed', { canRetry: true }))).toMatch(/solo i file che mancano/);
    expect(body(exec('failed', { canRetry: true, executionMode: 'mcp' }))).toBe(
      'Con «Riprova» torna in coda.',
    );
    expect(body(exec('failed', { canMarkDone: true }))).toMatch(/tentativi sono finiti/);
    expect(body(exec('failed'))).toBe('La fa ripartire chi può approvarla.');
    expect(body(exec('not_started', { canRetry: true }))).toMatch(/Non è successo niente/);
  });

  it('se l’esito è incerto chiede di guardare prima, con risposte che si capiscono', () => {
    const t = (v: DraftView) => executionText(v, { state: 'unverified', note: null });
    expect(t(exec('unverified', { canConfirmOutcome: true }))).toMatchObject({
      body: 'Guarda nella cronologia di MuAPI se ci sono quelli da controllare, per non pagarli due volte. Il resto riparte da dove era.',
      yes: 'Sono state generate',
      no: 'Non sono state generate',
    });
    expect(t(clip())).toMatchObject({ yes: 'Sono stati generati', no: 'Non sono stati generati' });
    expect(t(view('m', { executionMode: 'browser' }))).toMatchObject({
      body: 'Il Capo controlla sul servizio prima di rifarla, per non farla due volte.',
      yes: 'È andata a buon fine',
      no: 'Non è avvenuta',
    });
  });

  it('una volta fatta dice com’è finita', () => {
    const done = (executionResult: unknown, v = spend) =>
      doneText(v({ draft: { status: 'executed', executionResult } }));
    expect(done(null)).toBe('Su Drive: 2 immagini.');
    expect(done(null, clip)).toBe('Su Drive: 1 video.');
    expect(done({ manuale: true })).toBe('Segnata come fatta a mano.');
    expect(done({ conferma: { esito: 'executed' } })).toMatch(/Capo ha controllato/);
    expect(doneText(view('m', { executionMode: 'mcp' }))).toBe('Fatta, una volta sola.');
  });
});

describe('una spesa che genera file', () => {
  it('prima dell’ok dice quanti file, con cosa e dove finiscono', () => {
    expect(whatHappens(spend())).toBe(
      'Con il tuo ok il tuo computer genera 2 immagini con MuAPI, una volta sola. I file vanno su Drive.',
    );
    expect(whatHappens(spend({ needsMuapi: true }))).toBe(
      'Con il tuo ok le immagini restano in coda: su nessun tuo computer MuAPI è collegato.',
    );
    expect(decidedText('approve', spend())).toBe('Approvata. Ora il tuo computer genera le immagini.');
    expect(decidedText('approve', clip())).toBe('Approvata. Ora il tuo computer genera i video.');
  });

  it('chi viene dopo aspetta i file, e il testo non promette che parte subito', () => {
    const next = {
      agentSlug: 'tony-stark',
      automationId: 'tony-stark.caricamento-campagna-pausa',
      name: 'Caricamento campagna in pausa',
      missing: null,
      afterFiles: true as const,
    };
    expect(whatHappens(spend({ followUps: [next] }))).toMatch(
      /Quando i file sono pronti parte Kai: caricamento campagna in pausa\.$/,
    );
  });
});
