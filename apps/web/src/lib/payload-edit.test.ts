import { describe, expect, it } from 'vitest';
import { alignEdit, editableTexts, editProblem, nameList } from './payload-edit.ts';
import { draftFields, type Path, textAt, withText } from './payload-view.ts';

/** Come fa l'editor: cambia i testi e poi riporta la modifica in ciò che parte. */
const edit = (base: unknown, ...changes: Array<[Path, string]>) =>
  alignEdit(
    base,
    changes.reduce<unknown>((p, [path, value]) => withText(p, path, value), base),
  );
/** I campi che l'editor lascia correggere. */
const open = (payload: unknown) => {
  const can = editableTexts(payload);
  return draftFields(payload)
    .filter((f) => !can || can(textAt(payload, f.path)))
    .map((f) => f.path.join('.'));
};

const EMAIL = {
  origine: { tipo: 'sequenza', email: 1 },
  anteprima: 'Oggetto: La tua prova ti aspetta. Ciao Giulia, ti scriviamo per la prova di sabato.',
  mcp: {
    operationId: 'create-email-template',
    params: {
      body: {
        name: '[HQ] Benvenuto 1',
        editorType: 'html',
        subjectLine: 'La tua prova ti aspetta',
        editorContent: '<!doctype html><h1>La tua prova ti aspetta</h1>',
      },
    },
    locationId: 'loc1',
  },
};
const CRM = {
  riepilogo: 'Una pipeline con tre stage e un tag.',
  controllo_duplicati: 'Nessuna pipeline con questo nome.',
  pipeline: [{ nome: '[HQ] Prove gratuite', stage: ['Nuovo', 'Prenotato', 'Iscritto'] }],
  tag: ['[HQ] lead-prova'],
  mcp: [
    {
      operationId: 'create-pipeline',
      params: {
        body: {
          name: '[HQ] Prove gratuite',
          stages: [
            { name: 'Nuovo', position: 0 },
            { name: 'Prenotato', position: 1 },
            { name: 'Iscritto', position: 2 },
          ],
        },
      },
      locationId: 'loc1',
    },
    { operationId: 'create-tag', params: { body: { name: '[hq] lead-prova' } }, locationId: 'loc1' },
  ],
};
const STAGE = {
  opportunita: { id: 'opp1', nome: 'Marco' },
  da_stage: 'Nuovo contatto',
  a_stage: 'Prova prenotata',
  evidenza: 'Ha prenotato dal calendario.',
  mcp: {
    operationId: 'update-opportunity',
    params: { path: { id: 'opp1' }, body: { pipelineId: 'p1', pipelineStageId: 's2' } },
    locationId: 'loc1',
  },
};
const CAMPAGNA = {
  nome_campagna: '[HQ] Prova gratuita gennaio',
  obiettivo: 'OUTCOME_LEADS',
  struttura: {
    inserzioni: [
      { nome: 'A1', titolo: 'Prova gratis una settimana', testo: 'Vieni a conoscerci, senza impegno.' },
      {
        nome: 'A2',
        titolo: 'Prova gratis una settimana',
        testo: 'Tre istruttori ti seguono dal primo giorno.',
      },
    ],
  },
  browser: {
    domain: 'adsmanager.facebook.com',
    steps: [
      { kind: 'open', url: 'https://adsmanager.facebook.com/' },
      { kind: 'fill', target: 'Nome campagna', value: '[HQ] Prova gratuita gennaio' },
      { kind: 'fill', target: 'Titolo', value: 'Prova gratis una settimana' },
      { kind: 'fill', target: 'Testo principale', value: 'Vieni a conoscerci, senza impegno.' },
      { kind: 'fill', target: 'Titolo', value: 'Prova gratis una settimana' },
      { kind: 'fill', target: 'Testo principale', value: 'Tre istruttori ti seguono dal primo giorno.' },
      { kind: 'submit', target: 'Salva bozza' },
    ],
    effect: 'Crea la campagna «[HQ] Prova gratuita gennaio» in pausa',
  },
};
const COMMENTO = {
  commento: { id: 'c1', autore: 'Marco', estratto: 'Quanto costa?' },
  risposta: 'Ciao Marco, il trimestrale costa 129 euro.',
  browser: {
    domain: 'business.facebook.com',
    steps: [
      { kind: 'click', target: 'Marco' },
      { kind: 'fill', target: 'Rispondi', value: 'Ciao Marco, il trimestrale costa 129 euro.' },
      { kind: 'submit', target: 'Invia' },
    ],
    effect: 'Risponde al commento di Marco: Ciao Marco, il trimestrale costa 129 euro.',
  },
};
const POST = {
  didascalia: 'Sabato porte aperte: vieni a provare la sala nuova.',
  hashtag: ['#palestra', '#verona'],
  browser: {
    domain: 'business.facebook.com',
    steps: [
      {
        kind: 'fill',
        target: 'Testo',
        value: 'Sabato porte aperte: vieni a provare la sala nuova.\n\n#palestra #verona',
      },
    ],
    effect: 'Pubblica il post',
  },
};

describe('quali testi si possono correggere', () => {
  it('senza niente che parte da solo si corregge tutto', () => {
    expect(editableTexts({ titolo: 'Piano', note: 'Bozza' })).toBeNull();
    expect(editableTexts('solo testo')).toBeNull();
    expect(editableTexts({ titolo: 'Piano', mcp: null })).toBeNull();
  });

  it('con una chiamata o un piano del browser, solo i testi ritrovati senza dubbi in ciò che parte', () => {
    expect(open(EMAIL)).toEqual([]);
    expect(open(CRM)).toEqual([
      'pipeline.0.nome',
      'pipeline.0.stage.0',
      'pipeline.0.stage.1',
      'pipeline.0.stage.2',
    ]);
    expect(open(STAGE)).toEqual([]);
    expect(open(CAMPAGNA)).toEqual([
      'nome_campagna',
      'struttura.inserzioni.0.testo',
      'struttura.inserzioni.1.testo',
    ]);
    expect(open(COMMENTO)).toEqual(['risposta']);
    expect(open(POST)).toEqual(['didascalia']);
  });
});

describe('la modifica arriva in ciò che parte', () => {
  it('nella chiamata e nei passi del browser, anche dentro a una frase più lunga', () => {
    const r = edit(COMMENTO, [['risposta'], 'Ciao Marco, ti scriviamo in privato.']);
    expect(editProblem(r)).toBeNull();
    const p = r.payload as typeof COMMENTO;
    expect(p.risposta).toBe('Ciao Marco, ti scriviamo in privato.');
    expect(p.browser.steps[1]?.value).toBe('Ciao Marco, ti scriviamo in privato.');
    expect(p.browser.effect).toBe('Risponde al commento di Marco: Ciao Marco, ti scriviamo in privato.');
    // il nome cliccato nella pagina non è la risposta
    expect(p.browser.steps[0]?.target).toBe('Marco');
    const post = edit(POST, [['didascalia'], 'Domenica porte aperte.']).payload as typeof POST;
    expect(post.browser.steps[0]?.value).toBe('Domenica porte aperte.\n\n#palestra #verona');
  });

  it('due campi insieme, e la bozza di partenza non cambia', () => {
    const r = edit(
      CAMPAGNA,
      [['nome_campagna'], '[HQ] Prova di febbraio'],
      [['struttura', 'inserzioni', 1, 'testo'], 'Quattro istruttori ti seguono.'],
    );
    expect(editProblem(r)).toBeNull();
    const { browser } = r.payload as typeof CAMPAGNA;
    expect(browser.steps.map((s) => s.value).filter(Boolean)).toEqual([
      '[HQ] Prova di febbraio',
      'Prova gratis una settimana',
      'Vieni a conoscerci, senza impegno.',
      'Prova gratis una settimana',
      'Quattro istruttori ti seguono.',
    ]);
    expect(browser.effect).toBe('Crea la campagna «[HQ] Prova di febbraio» in pausa');
    expect(CAMPAGNA.browser.steps[1]?.value).toBe('[HQ] Prova gratuita gennaio');
  });

  it('non cambia mai un testo gemello, uno più lungo di un altro campo o il nome dello strumento', () => {
    const base = {
      titolo: 'Prova gratuita',
      testo: 'La tua Prova gratuita dura una settimana',
      azione: 'fill',
      browser: {
        steps: [
          { kind: 'fill', target: 'Titolo', value: 'Prova gratuita' },
          { kind: 'fill', target: 'Testo', value: 'La tua Prova gratuita dura una settimana' },
        ],
      },
    };
    const p = edit(base, [['titolo'], 'Prova di un mese']).payload as typeof base;
    expect(p.browser.steps.map((s) => s.value)).toEqual([
      'Prova di un mese',
      'La tua Prova gratuita dura una settimana',
    ]);
    expect(editableTexts(base)?.('fill')).toBe(false);
  });

  it('il controllo sulla pagina cita l’inizio del testo nuovo, su una riga e senza parole a metà', () => {
    const base = {
      risposta: 'Grazie! Lo diciamo subito a Sara, sarà contenta di leggerlo.',
      browser: {
        steps: [
          {
            kind: 'fill',
            target: 'Rispondi',
            value: 'Grazie! Lo diciamo subito a Sara, sarà contenta di leggerlo.',
            expect: { textIncludes: 'Che bella lezione ieri' },
          },
          { kind: 'submit', target: 'Invia', expect: { textIncludes: 'Grazie! Lo diciamo subito a Sara' } },
        ],
      },
    };
    const checks = (value: string) =>
      (edit(base, [['risposta'], value]).payload as typeof base).browser.steps.map(
        (s) => s.expect.textIncludes,
      );
    expect(checks('Che gioia leggerti, riferiamo tutto a Sara già domani.')).toEqual([
      'Che bella lezione ieri',
      'Che gioia leggerti, riferiamo',
    ]);
    expect(checks('Ciao Anna!\nA presto.')[1]).toBe('Ciao Anna!');
    // l'inizio è rimasto uguale: il controllo va bene com'è
    expect(checks('Grazie! Lo diciamo subito a Sara.')[1]).toBe('Grazie! Lo diciamo subito a Sara');
  });

  it('rifarlo su un contenuto già riportato non cambia niente', () => {
    const once = edit(COMMENTO, [['risposta'], 'Ciao Marco, a presto.']).payload;
    const twice = alignEdit(COMMENTO, once);
    expect(editProblem(twice)).toBeNull();
    expect(twice.payload).toEqual(once);
  });
});

describe('dove non si è certi la modifica si ferma', () => {
  it('un testo che in ciò che parte non c’è, o è scritto in un altro modo', () => {
    for (const [base, path, name] of [
      [EMAIL, ['anteprima'], 'Anteprima'],
      [CRM, ['tag', 0], 'Tag'],
      [STAGE, ['a_stage'], 'A stage'],
    ] as Array<[unknown, Path, string]>) {
      const r = edit(base, [path, 'Un testo nuovo']);
      expect(r.onlyShown).toEqual([name]);
      expect(editProblem(r)).toContain(`«${name}» cambia solo in ciò che leggi`);
    }
  });

  it('due annunci con lo stesso titolo: non si sa quale dei due cambiare', () => {
    const r = edit(CAMPAGNA, [['struttura', 'inserzioni', 0, 'titolo'], 'Una settimana per provarci']);
    expect(r.onlyShown).toEqual(['Struttura, Titolo']);
    expect((r.payload as typeof CAMPAGNA).browser).toEqual(CAMPAGNA.browser);
  });

  it('un numero o una data cambiati nei dati completi', () => {
    const base = { budget_eur: 15, mcp: { params: { daily_budget: 1500 } } };
    expect(alignEdit(base, { ...base, budget_eur: 20 }).onlyShown).toEqual(['Budget']);
    // chi cambia tutti e due i punti sa cosa sta facendo
    const both = alignEdit(base, { budget_eur: 20, mcp: { params: { daily_budget: 2000 } } });
    expect(editProblem(both)).toBeNull();
    expect(both.payload).toEqual({ budget_eur: 20, mcp: { params: { daily_budget: 2000 } } });
  });

  it('un campo svuotato, anche se poi si riscrive', () => {
    const gone = edit(COMMENTO, [['risposta'], ' ']);
    expect(editProblem(gone)).toBe(
      'Il campo «Risposta» è vuoto: scrivi il testo nuovo o rimetti quello di prima.',
    );
    const back = edit(COMMENTO, [['risposta'], ''], [['risposta'], 'Ciao Marco, eccoci.']);
    expect(editProblem(back)).toBeNull();
    expect((back.payload as typeof COMMENTO).browser.steps[1]?.value).toBe('Ciao Marco, eccoci.');
  });

  it('chi riscrive a mano ciò che parte deve scrivere lo stesso testo nei due punti', () => {
    const sms = (testo: string, message: string) => ({ testo, mcp: { params: { body: { message } } } });
    const base = sms('Ciao Sara, com’è andata?', 'Ciao Sara, com’è andata?');
    expect(alignEdit(base, sms('Ciao Sara, grazie!', 'Ciao Sara')).different).toEqual(['Testo']);
    expect(alignEdit(base, sms('Ciao Sara, com’è andata?', 'Ciao Sara')).different).toEqual(['Testo']);
    expect(alignEdit(base, { testo: 'Ciao Sara, grazie!' }).different).toEqual(['Testo']);
    expect(editProblem(alignEdit(base, sms('Ciao Sara, grazie!', 'Ciao Sara, grazie!')))).toBeNull();
    // un passo tolto a mano non confonde gli altri: la modifica arriva lo stesso al suo posto
    const fewer = { ...COMMENTO, browser: { ...COMMENTO.browser, steps: COMMENTO.browser.steps.slice(1) } };
    const r = alignEdit(COMMENTO, { ...fewer, risposta: 'Ciao Marco, a presto.' });
    expect((r.payload as typeof COMMENTO).browser.steps[0]?.value).toBe('Ciao Marco, a presto.');
    expect(r.different).toEqual([]);
  });

  it('le fonti e i conti non partono: correggerli non ferma niente', () => {
    const base = { ...COMMENTO, fonti: [{ titolo: 'Listino' }] };
    expect(editProblem(alignEdit(base, { ...base, fonti: [{ titolo: 'Listino 2026' }] }))).toBeNull();
  });
});

it('elenca i nomi in una frase', () => {
  expect(nameList(['A'])).toBe('«A»');
  expect(nameList(['A', 'B', 'C'])).toBe('«A», «B» e «C»');
  expect(nameList(['A', 'B', 'C'], 2)).toBe('«A», «B» e un altro');
  expect(nameList(['A', 'B', 'C', 'D'], 2)).toBe('«A», «B» e altri 2');
});
