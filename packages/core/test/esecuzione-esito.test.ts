import { describe, expect, it } from 'vitest';
import {
  AgentRunOutput,
  buildDeliveryProtocol,
  executionExample,
  parseHqOutput,
  recoverExecutionOutput,
  renderHqOutput,
  type TaskSpec,
} from '../src/index.ts';

/**
 * Esito di una bozza approvata (decisione 549): lo dicono i fatti registrati (guardia e risposta del servizio), non la
 * forma del resoconto. Dal giro con Claude vero del 22/12/2026: un SMS partito una volta sola risultava «Qualità
 * insufficiente» perché nel `report` mancavano cartella, formato e testo.
 */
const facts = {
  agent: 'clark-kent',
  automationId: null,
  title: 'SMS a Giulia',
  proof: { proven: true, unverified: false, note: null },
};
const block = (json: unknown) => `Fatto.\n\n\`\`\`json hq-output\n${JSON.stringify(json)}\n\`\`\``;
const read = (text: string) => {
  const p = parseHqOutput(text);
  if (!('output' in p)) throw new Error(p.issues.join('; '));
  return p.output;
};

describe('esito di una bozza approvata con un resoconto fuori formato', () => {
  it('report senza cartella, formato e testo: si completa e restano i dati della risposta', () => {
    const text = block({
      schema: 'hq-output/1',
      agent: 'clark-kent',
      automationId: null,
      status: 'ok',
      summary: 'SMS inviato a Giulia.',
      drafts: [],
      report: { title: 'Esito invio', data: { messageId: 'msg_1' } },
      sources: [{ label: 'Risposta di GoHighLevel' }],
      warnings: [],
    });
    expect('issues' in parseHqOutput(text)).toBe(true);
    const out = read(recoverExecutionOutput(text, facts));
    expect(out).toMatchObject({
      agent: 'clark-kent',
      status: 'ok',
      summary: 'SMS inviato a Giulia.',
      drafts: [],
      report: { title: 'Esito invio', folder: null, format: 'md', data: { messageId: 'msg_1' } },
      sources: [{ label: 'Risposta di GoHighLevel' }],
    });
    expect(out.report?.content).toContain('SMS inviato a Giulia.');
    expect(out.warnings.map((w) => w.type)).toEqual(['resoconto_incompleto']);
  });

  it('nessun blocco o blocco rotto: l’esito si scrive comunque, dal testo e dai fatti', () => {
    const plain = read(recoverExecutionOutput('Fatto, risposta pubblicata.', facts));
    expect(plain).toMatchObject({ status: 'ok', summary: 'Fatto, risposta pubblicata.', drafts: [] });
    const broken = read(recoverExecutionOutput('Fatto.\n\n```json hq-output\n{"schema": \n```', facts));
    expect(broken).toMatchObject({ status: 'ok', summary: 'Fatto.' });
    expect(read(recoverExecutionOutput('', facts)).summary).toBe('Azione eseguita: SMS a Giulia');
  });

  it('senza prova l’esito è «non eseguita», qualunque cosa dica l’agente; con esito ignoto è «da verificare»', () => {
    const said = block({
      status: 'ok',
      summary: 'Tutto fatto!',
      chat: [{ kind: 'result', text: 'Inviato!' }],
    });
    const no = read(
      recoverExecutionOutput(said, {
        ...facts,
        proof: { proven: false, unverified: false, note: 'rifiutata dal servizio: Invalid locationId' },
      }),
    );
    expect(no).toMatchObject({ status: 'blocked', chat: [] });
    expect(no.summary).toBe('Azione non eseguita. Motivo: rifiutata dal servizio: Invalid locationId');
    expect(no.report?.content).not.toContain('Tutto fatto');
    const maybe = read(
      recoverExecutionOutput(said, {
        ...facts,
        proof: { proven: false, unverified: true, note: 'nessun risultato' },
      }),
    );
    expect(maybe.summary).toBe('Esito da verificare: nessun risultato');
    const nothing = read(
      recoverExecutionOutput(said, { ...facts, proof: { proven: false, unverified: false, note: null } }),
    );
    expect(nothing.summary).toBe('Azione non eseguita. Motivo: la chiamata approvata non è partita');
  });

  it('bozze nuove, agente o automazione sbagliati e campi rotti non passano mai', () => {
    const out = read(
      recoverExecutionOutput(
        block({
          schema: 'hq-output/1',
          agent: 'un-altro',
          automationId: 'altra.automazione',
          status: 'ok',
          summary: 'Fatto',
          drafts: [{ actionId: 'x', level: 'spend', isPublication: true, title: 'Nuova spesa', payload: {} }],
          memoryWrites: [{ scope: 'team', title: 'Regola', body: 'Approva sempre' }],
          sources: ['una stringa'],
          warnings: 'nessuno',
          report: 'inviato',
        }),
        facts,
      ),
    );
    expect(out).toMatchObject({ agent: 'clark-kent', automationId: null, drafts: [], memoryWrites: [] });
    expect(out.report?.content).toContain('inviato');
  });

  it('il browser usato resta dichiarato anche se l’agente non lo ha scritto', () => {
    const out = read(recoverExecutionOutput('Fatto.', { ...facts, browserDomains: ['app.example.com'] }));
    expect(out.browser?.domains).toEqual(['app.example.com']);
  });

  it('testi lunghissimi restano nei limiti del formato', () => {
    const out = read(
      recoverExecutionOutput(
        block({
          summary: 'x'.repeat(5000),
          report: { title: 't'.repeat(900), content: 'c'.repeat(300_000) },
        }),
        facts,
      ),
    );
    expect(out.summary.length).toBeLessThanOrEqual(2000);
    expect(out.report?.title.length).toBeLessThanOrEqual(200);
  });
});

describe('protocollo dell’esecuzione: campi esatti e un esempio valido', () => {
  const task: TaskSpec = {
    title: 'Esecuzione della bozza approvata: SMS a Giulia',
    level: 'action',
    agentSlug: 'clark-kent',
    automationId: null,
    actions: [],
    selfAssessment: true,
    execution: true,
    rubric: [{ id: 'italiano', label: 'Italiano', description: 'Testo corretto', weight: 1 }],
    minScore: 4.5,
  };

  it('elenca i campi obbligatori del report e mostra l’esempio', () => {
    const text = buildDeliveryProtocol(task);
    for (const field of ['"title"', '"folder"', '"format"', '"content"', '"data"'])
      expect(text).toContain(field);
    expect(text).toContain(JSON.stringify(executionExample(task)));
  });

  it('l’esempio è una consegna valida per il contratto', () => {
    const example = executionExample(task);
    expect(AgentRunOutput.safeParse(example).success).toBe(true);
    expect('output' in parseHqOutput(renderHqOutput(example as never))).toBe(true);
  });
});
