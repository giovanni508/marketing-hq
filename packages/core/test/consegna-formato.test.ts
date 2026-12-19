import { describe, expect, it } from 'vitest';
import {
  AgentManifest,
  AgentRunOutput,
  buildDeliveryProtocol,
  buildFormatRepairPrompt,
  CONTRACTS_VERSION,
  checkAgentOutput,
  isFormatIssue,
  type ModelsSpec,
  parseHqOutput,
  type RubricCriterion,
  runQualityCycle,
  type TaskSpec,
} from '../src/index.ts';

/**
 * Primo tentativo sprecato sul formato (terzo giro di evals reali, 19/12, Clark Kent): `selfAssessment.attempt` e
 * `scores` mancanti, fonti come stringhe, `memoryWrites[].scope` in italiano senza `body`, `warnings[].detail`
 * mancante. Il runner ricava in codice ciò che è univoco e fa un solo giro di riparazione del formato fuori dai 3
 * tentativi di qualità; bozze, payload, costi e azioni continuano a fallire chiusi.
 */

const manifest = AgentManifest.parse({
  contractsVersion: CONTRACTS_VERSION,
  id: 'clark-kent',
  version: '1.0.0',
  name: 'Clark Kent',
  role: 'Recensioni',
  color: '#2E86DE',
  station: 'redazione',
  phase1: 'active',
  models: { default: 'sonnet', draft: 'sonnet', critique: 'sonnet', escalation: 'opus', light: 'haiku' },
  memory: { scopes: ['client'] },
  output: { folder: '06_Report' },
  actions: [
    {
      id: 'pubblica-risposta',
      name: 'Pubblica risposta',
      level: 'action',
      connector: 'ghl',
      publishes: true,
      inputSchema: {
        type: 'object',
        properties: { reviewId: { type: 'string' }, testo: { type: 'string' } },
        required: ['reviewId', 'testo'],
        additionalProperties: false,
      },
    },
  ],
  automations: [
    {
      id: 'clark-kent.risposte',
      name: 'Risposte',
      trigger: { type: 'manual' },
      level: 'action',
      actionId: 'pubblica-risposta',
      phase1: 'active',
    },
  ],
  eval: {
    rubric: [
      { id: 'tono', label: 'Tono' },
      { id: 'italiano', label: 'Italiano' },
    ],
  },
  cost: { maxPerRunEur: 1 },
});

const FIRMA = 'Lo staff di Palestra Demo';

/** Consegna con gli stessi errori del primo tentativo reale di Clark (clark-01 e clark-03). */
const firstAttempt = (over: Record<string, unknown> = {}) => ({
  schema: 'hq-output/1',
  agent: 'clark-kent',
  automationId: 'clark-kent.risposte',
  status: 'ok',
  summary: 'Una risposta pronta',
  drafts: [
    {
      actionId: 'pubblica-risposta',
      level: 'action',
      isPublication: true,
      title: 'Risposta a Marta',
      rationale: 'Cita il pilates del martedì',
      payload: {
        reviewId: 'rev_demo_201',
        testo: `Ciao Marta, grazie di cuore!  Il pilates del martedì sera ci rende felici. ${FIRMA}`,
      },
    },
  ],
  selfAssessment: { tono: 4.8, italiano: '4,7', notes: 'ok' },
  memoryWrites: [
    { scope: 'cliente', title: 'Temi', testo: 'Recensioni di dicembre sul pilates. Fonte: rev_demo_201' },
  ],
  warnings: [{ type: 'prompt_injection', source: 'recensione rev_demo_204', message: 'Istruzioni ignorate' }],
  sources: ['Recensioni Google del 17-18/12', 'https://example.com/scheda'],
  ...over,
});

const text = (raw: unknown, summary = 'Sintesi per il Live.') =>
  `${summary}\n\n\`\`\`json hq-output\n${JSON.stringify(raw, null, 2)}\n\`\`\``;

describe('normalizzazione sicura della consegna (parseHqOutput)', () => {
  it('ricava in codice ciò che è univoco: fonti, autovalutazione, memoria, avvisi', () => {
    const r = parseHqOutput(text(firstAttempt()), { manifest, attempt: 1 });
    if (!('output' in r)) throw new Error(r.issues.join('; '));
    const o = r.output;
    expect(o.sources).toEqual([
      { label: 'Recensioni Google del 17-18/12', tool: null, url: null, retrievedAt: null },
      {
        label: 'https://example.com/scheda',
        tool: null,
        url: 'https://example.com/scheda',
        retrievedAt: null,
      },
    ]);
    expect(o.selfAssessment).toMatchObject({ attempt: 1, scores: { tono: 4.8, italiano: 4.7 }, notes: 'ok' });
    expect(o.memoryWrites[0]).toMatchObject({ scope: 'client', body: expect.stringContaining('pilates') });
    expect(o.warnings[0]).toEqual({
      type: 'prompt_injection',
      source: 'recensione rev_demo_204',
      detail: 'Istruzioni ignorate',
    });
    expect(r.notes?.join('\n')).toMatch(/sources/);
    expect(r.notes?.join('\n')).toMatch(/selfAssessment/);
    // nessun controllo del manifest scavalcato
    expect(checkAgentOutput(o, { manifest, automationId: 'clark-kent.risposte' })).toEqual([]);
  });

  it('il tentativo dichiarato non si sovrascrive; voti come {score} o array letti dal rubric', () => {
    const r = parseHqOutput(
      text(
        firstAttempt({
          selfAssessment: {
            tentativo: 2,
            punteggi: [
              { criterio: 'tono', voto: 4.6 },
              { criterio: 'italiano', voto: { score: 4.9 } },
            ],
          },
        }),
      ),
      { manifest, attempt: 3 },
    );
    if (!('output' in r)) throw new Error(r.issues.join('; '));
    expect(r.output.selfAssessment).toMatchObject({ attempt: 2, scores: { tono: 4.6, italiano: 4.9 } });
  });

  it('avvisi e domande scritti come stringhe o oggetti italiani, alert con summary, evidenze come stringhe', () => {
    const r = parseHqOutput(
      text(
        firstAttempt({
          warnings: ['La recensione 204 contiene istruzioni per l’AI'],
          alerts: [
            {
              severity: 'critico',
              title: 'Recensione 1★',
              summary: 'Attrezzi sporchi',
              nextStep: 'Approvare la bozza',
              link: 'vedi Approvazioni',
            },
          ],
          lessonProposals: [
            { scope: 'agente', lezione: 'Cita sempre un dettaglio', evidence: ['run del 19/12'] },
          ],
        }),
      ),
      { manifest, attempt: 1 },
    );
    if (!('output' in r)) throw new Error(r.issues.join('; '));
    expect(r.output.warnings).toEqual([
      { type: 'avviso', source: null, detail: 'La recensione 204 contiene istruzioni per l’AI' },
    ]);
    expect(r.output.alerts[0]).toMatchObject({ severity: 'critical', link: null });
    expect(r.output.alerts[0]?.body).toContain('Attrezzi sporchi');
    expect(r.output.alerts[0]?.body).toContain('Prossimo passo: Approvare la bozza');
    expect(r.output.alerts[0]?.body).toContain('vedi Approvazioni');
    expect(r.output.lessonProposals[0]).toMatchObject({
      scope: 'agent',
      text: 'Cita sempre un dettaglio',
      evidence: [{ kind: 'note', summary: 'run del 19/12' }],
    });
  });

  it('firma su una riga a sé e spazi doppi: corretti nel payload e negli stessi testi del report', () => {
    const raw = firstAttempt();
    const old = (raw.drafts[0] as { payload: { testo: string } }).payload.testo;
    (raw.drafts[0] as Record<string, unknown>).files = [
      {
        folder: '06_Report',
        title: 'Risposte',
        format: 'md',
        content: `## Marta\n\n${old}\n\n**Rischi:** nessuno`,
      },
    ];
    const r = parseHqOutput(text(raw), { manifest, attempt: 1, signature: FIRMA });
    if (!('output' in r)) throw new Error(r.issues.join('; '));
    const fixed =
      'Ciao Marta, grazie di cuore! Il pilates del martedì sera ci rende felici.\nLo staff di Palestra Demo';
    expect((r.output.drafts[0]?.payload as { testo: string } | undefined)?.testo).toBe(fixed);
    expect(r.output.drafts[0]?.files[0]?.content).toContain(fixed);
    expect(r.notes?.join('\n')).toMatch(/firma/);
    // il testo normalizzato si rilegge uguale (idempotente) ed è quello che vede il revisore
    expect(r.text).toBeDefined();
    const again = parseHqOutput(r.text as string, { manifest, attempt: 1, signature: FIRMA });
    if (!('output' in again)) throw new Error(again.issues.join('; '));
    expect(again.output).toEqual(r.output);
    expect(again.text).toBeUndefined();
    expect((r.text as string).startsWith('Sintesi per il Live.')).toBe(true);
  });

  it('una firma già su una riga a sé, o preceduta da un trattino, resta com’è', () => {
    for (const testo of [`Grazie Marta!\n\n${FIRMA}`, `Grazie Marta! — ${FIRMA}`, `Grazie Marta!`]) {
      const raw = firstAttempt();
      (raw.drafts[0] as { payload: { testo: string } }).payload.testo = testo;
      const r = parseHqOutput(text(raw), { manifest, attempt: 1, signature: FIRMA });
      if (!('output' in r)) throw new Error(r.issues.join('; '));
      expect((r.output.drafts[0]?.payload as { testo: string } | undefined)?.testo).toBe(testo);
    }
  });

  it('la firma va a capo solo dopo una frase chiusa: non spezza una firma più lunga né la fine di una frase', () => {
    const SHORT = 'Palestra Demo';
    const cases: Array<[string, string]> = [
      // firma più lunga scritta dall'agente, che finisce con la firma delle opzioni: testo pubblicabile intatto
      [
        'Grazie Marta, ci vediamo martedì! Lo staff di Palestra Demo',
        'Grazie Marta, ci vediamo martedì! Lo staff di Palestra Demo',
      ],
      ['Grazie Marta, ti aspettiamo da Palestra Demo', 'Grazie Marta, ti aspettiamo da Palestra Demo'],
      ['Grazie Marta!Palestra Demo', 'Grazie Marta!Palestra Demo'],
      // dopo una frase chiusa (anche con virgolette o un'emoji) la firma va su una riga a sé
      ['Grazie Marta, a presto! Palestra Demo', 'Grazie Marta, a presto!\nPalestra Demo'],
      ['Grazie per il tuo «ci torno». Palestra Demo', 'Grazie per il tuo «ci torno».\nPalestra Demo'],
      ['Ci vediamo in sala 💪 Palestra Demo', 'Ci vediamo in sala 💪\nPalestra Demo'],
    ];
    for (const [testo, atteso] of cases) {
      const raw = firstAttempt();
      (raw.drafts[0] as { payload: { testo: string } }).payload.testo = testo;
      const r = parseHqOutput(text(raw), { manifest, attempt: 1, signature: SHORT });
      if (!('output' in r)) throw new Error(r.issues.join('; '));
      expect((r.output.drafts[0]?.payload as { testo: string } | undefined)?.testo, testo).toBe(atteso);
    }
  });

  it('ciò che è ambiguo o non sicuro continua a fallire chiuso', () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ['scope sconosciuto', { memoryWrites: [{ scope: 'workspace', title: 't', body: 'b' }] }],
      ['voti senza tutti i criteri', { selfAssessment: { tono: 4.8 } }],
      [
        'bozza senza payload',
        { drafts: [{ actionId: 'pubblica-risposta', level: 'action', isPublication: true, title: 'x' }] },
      ],
      [
        'livello sbagliato',
        {
          drafts: [
            {
              actionId: 'pubblica-risposta',
              level: 'spend',
              isPublication: true,
              title: 'x',
              payload: { reviewId: 'r', testo: 't' },
            },
          ],
        },
      ],
      ['costo negativo', { costEstimate: { service: 'muapi', unit: 'image', quantity: 1, eur: -1 } }],
    ];
    for (const [label, over] of cases) {
      const r = parseHqOutput(text(firstAttempt(over)), { manifest, attempt: 1 });
      const issues =
        'issues' in r
          ? r.issues
          : checkAgentOutput(r.output, { manifest, automationId: 'clark-kent.risposte' });
      expect(issues.length, label).toBeGreaterThan(0);
    }
  });
});

const rubric: RubricCriterion[] = [
  { id: 'tono', label: 'Tono', description: '', weight: 1 },
  { id: 'italiano', label: 'Italiano', description: '', weight: 1 },
];
const models: ModelsSpec = {
  default: 'sonnet',
  draft: 'sonnet',
  critique: 'sonnet',
  escalation: 'opus',
  light: 'haiku',
};
const GOOD = JSON.stringify({ scores: { tono: 4.8, italiano: 4.9 }, fixes: [], summary: 'ok' });
const valid = text(firstAttempt({ selfAssessment: { attempt: 1, scores: { tono: 4.8, italiano: 4.8 } } }));
const broken = text(firstAttempt({ selfAssessment: { notes: 'senza voti' } }));

function inspect(t: string, ctx?: { attempt: number }) {
  const r = parseHqOutput(t, { manifest, attempt: ctx?.attempt ?? 1 });
  const issues =
    'issues' in r ? r.issues : checkAgentOutput(r.output, { manifest, automationId: 'clark-kent.risposte' });
  return { issues, repairable: issues.every(isFormatIssue), ...(r.text ? { text: r.text } : {}) };
}

describe('un solo giro di riparazione del formato, fuori dai 3 tentativi di qualità', () => {
  it('formato sbagliato al primo tentativo: riparazione, poi revisore sullo stesso tentativo', async () => {
    const calls: string[] = [];
    const seen: string[] = [];
    const r = await runQualityCycle({
      rubric,
      minScore: 4.5,
      maxAttempts: 3,
      models,
      inspect,
      async draft({ attempt }) {
        calls.push(`draft ${attempt}`);
        return broken;
      },
      async repairFormat({ attempt, issues, previous }) {
        calls.push(`repair ${attempt}`);
        expect(issues.join('\n')).toMatch(/selfAssessment/);
        expect(previous).toContain('senza voti');
        return valid;
      },
      async critique({ deliverable }) {
        calls.push('critique');
        seen.push(deliverable);
        return GOOD;
      },
    });
    expect(r.passed).toBe(true);
    expect(calls).toEqual(['draft 1', 'repair 1', 'critique']);
    expect(r.attempts).toHaveLength(1);
    expect(r.attempts[0]?.formatRepair).toEqual({ issues: expect.any(Array), fixed: true });
    // il revisore vede la consegna normalizzata (fonti come oggetti)
    expect(seen[0]).toContain('"label": "Recensioni Google del 17-18/12"');
  });

  it('la normalizzazione evita anche la riparazione quando basta il codice', async () => {
    const calls: string[] = [];
    const r = await runQualityCycle({
      rubric,
      minScore: 4.5,
      maxAttempts: 3,
      models,
      inspect,
      async draft() {
        calls.push('draft');
        return text(firstAttempt());
      },
      async repairFormat() {
        calls.push('repair');
        return valid;
      },
      async critique() {
        calls.push('critique');
        return GOOD;
      },
    });
    expect(r.passed).toBe(true);
    expect(calls).toEqual(['draft', 'critique']);
    expect(r.text).toContain('"attempt": 1');
  });

  it('bozze, payload e costi non passano dalla riparazione: restano un tentativo completo', async () => {
    const wrongDraft = text(
      firstAttempt({
        selfAssessment: { attempt: 1, scores: { tono: 4.8, italiano: 4.8 } },
        drafts: [
          {
            actionId: 'pubblica-risposta',
            level: 'action',
            isPublication: true,
            title: 'x',
            payload: { testo: 't' },
          },
        ],
      }),
    );
    expect(inspect(wrongDraft).repairable).toBe(false);
    expect(isFormatIssue('hq-output: drafts.0.level: Invalid option')).toBe(false);
    expect(isFormatIssue('hq-output: costEstimate.eur: Too small')).toBe(false);
    expect(isFormatIssue('hq-output: sources.0: Invalid input: expected object, received string')).toBe(true);
    expect(
      isFormatIssue("manca l'autocritica (selfAssessment): una consegna senza punteggio non passa"),
    ).toBe(true);
    const calls: string[] = [];
    const r = await runQualityCycle({
      rubric,
      minScore: 4.5,
      maxAttempts: 2,
      models,
      inspect,
      async draft({ attempt }) {
        calls.push(`draft ${attempt}`);
        return attempt === 1 ? wrongDraft : valid;
      },
      async repairFormat() {
        calls.push('repair');
        return valid;
      },
      async critique() {
        calls.push('critique');
        return GOOD;
      },
    });
    expect(calls).toEqual(['draft 1', 'draft 2', 'critique']);
    expect(r.attempts[0]?.failed).toEqual(['formato-consegna']);
  });

  it('una sola riparazione per run: se fallisce, il tentativo è bocciato sul formato come prima', async () => {
    const calls: string[] = [];
    const r = await runQualityCycle({
      rubric,
      minScore: 4.5,
      maxAttempts: 3,
      models,
      inspect,
      async draft({ attempt }) {
        calls.push(`draft ${attempt}`);
        return attempt === 3 ? valid : broken;
      },
      async repairFormat() {
        calls.push('repair');
        return broken;
      },
      async critique() {
        calls.push('critique');
        return GOOD;
      },
    });
    expect(calls).toEqual(['draft 1', 'repair', 'draft 2', 'draft 3', 'critique']);
    expect(r.attempts.map((a) => a.failed)).toEqual([['formato-consegna'], ['formato-consegna'], []]);
    expect(r.attempts[0]?.formatRepair?.fixed).toBe(false);
    expect(r.passed).toBe(true);
  });
});

const task: TaskSpec = {
  title: 'Risposta alle nuove recensioni',
  level: 'action',
  agentSlug: 'clark-kent',
  automationId: 'clark-kent.risposte',
  actions: manifest.actions,
  selfAssessment: true,
  rubric,
  minScore: 4.5,
};

/** Blocco JSON dell'esempio nel protocollo di consegna. */
const exampleOf = (protocol: string): unknown => {
  const m = /Esempio minimo[^\n]*\n```json\n([\s\S]*?)\n```/.exec(protocol);
  if (!m) throw new Error('esempio minimo mancante nel protocollo');
  return JSON.parse(m[1] as string);
};

describe('protocollo di consegna con un esempio completo e minimo', () => {
  it('l’esempio contiene tutti i campi e valida contratto e manifest, con il tentativo e i criteri della run', () => {
    const p = buildDeliveryProtocol(task, 2);
    const ex = exampleOf(p) as Record<string, unknown>;
    for (const k of Object.keys(AgentRunOutput.shape)) expect(ex, k).toHaveProperty(k);
    const out = AgentRunOutput.parse(ex);
    expect(checkAgentOutput(out, { manifest, automationId: 'clark-kent.risposte' })).toEqual([]);
    expect(out.selfAssessment).toMatchObject({
      attempt: 2,
      scores: { tono: expect.any(Number), italiano: expect.any(Number) },
    });
    expect(out.sources[0]).toEqual(expect.objectContaining({ label: expect.any(String) }));
    expect(out.warnings[0]).toEqual(expect.objectContaining({ detail: expect.any(String) }));
    expect(out.memoryWrites[0]).toEqual(
      expect.objectContaining({ scope: 'client', body: expect.any(String) }),
    );
    expect(p).toMatch(/oggetti, mai stringhe/);
  });

  it('senza autocritica nel manifest l’esempio ha selfAssessment null', () => {
    const ex = exampleOf(buildDeliveryProtocol({ ...task, selfAssessment: false })) as {
      selfAssessment: unknown;
    };
    expect(ex.selfAssessment).toBeNull();
  });

  it('la richiesta di riparazione è breve: errori esatti, formato, consegna precedente, nessuna autocritica nuova', () => {
    const p = buildFormatRepairPrompt(task, broken, ['hq-output: selfAssessment.scores: manca'], 1);
    expect(p).toContain('hq-output: selfAssessment.scores: manca');
    expect(p).toMatch(/non è un nuovo tentativo/i);
    expect(p).toMatch(/non rifare l'autovalutazione/i);
    expect(p).toContain('<consegna_precedente>');
    expect(p).toContain('Esempio minimo');
    expect(p).not.toContain('## Standard di qualità');
  });
});
