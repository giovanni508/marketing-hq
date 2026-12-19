import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AgentManifest,
  AgentRunOutput,
  checkAgentOutput,
  deliveryExample,
  isActionActive,
  parseHqOutput,
  renderHqOutput,
  type TaskSpec,
} from '@hq/core';
import { describe, expect, it } from 'vitest';

/**
 * Esempi di consegna `hq-output/1` nei prompt: devono essere validi per il contratto `AgentRunOutput` e per il
 * manifest dell'agente (`checkAgentOutput`), senza campi che lo schema scarterebbe in silenzio. Un esempio
 * sbagliato insegna all'agente una forma che il runner rifiuta (evals reali del 19/12: alfred-03 bocciato tre
 * volte per `lessonProposals[].text` mancante, evidenze come stringhe e `questions` come oggetti).
 *
 * - `### Consegna di esempio …` seguito da un blocco ```json: consegna completa.
 * - `### Estratto di consegna …` seguito da un blocco ```json: alcuni campi, validati dentro una consegna minima.
 */

const AGENTS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

const agentDirs = readdirSync(AGENTS_DIR).filter(
  (d) =>
    statSync(join(AGENTS_DIR, d)).isDirectory() &&
    !d.startsWith('_') &&
    !d.startsWith('.') &&
    d !== 'test' &&
    d !== 'node_modules',
);

const promptOf = (slug: string): string => readFileSync(join(AGENTS_DIR, slug, 'prompt.md'), 'utf8');
const manifestOf = (slug: string) =>
  AgentManifest.parse(JSON.parse(readFileSync(join(AGENTS_DIR, slug, 'agent.json'), 'utf8')));

const blocksOf = (text: string, heading: 'Consegna di esempio' | 'Estratto di consegna'): unknown[] =>
  [
    ...text.matchAll(
      new RegExp(`### ${heading}[^\\n]*\\n+(?:[^\\n#\`][^\\n]*\\n+)?\`\`\`json\\n([\\s\\S]*?)\\n\`\`\``, 'g'),
    ),
  ].map((m) => JSON.parse(m[1] as string) as unknown);

/** Definizione interna di uno schema Zod 4 (solo i campi che servono per percorrerlo). */
interface SchemaDef {
  type: string;
  shape?: Record<string, { _zod: { def: SchemaDef } }>;
  element?: { _zod: { def: SchemaDef } };
  innerType?: { _zod: { def: SchemaDef } };
  catchall?: unknown;
}
const defOf = (s: unknown): SchemaDef => (s as { _zod: { def: SchemaDef } })._zod.def;

/**
 * Campi che lo schema non conosce: Zod li toglie senza errore, quindi un esempio con `"lezione"` accanto a
 * `"text"` passerebbe la validazione insegnando un campo inutile. Non scende nei valori JSON liberi
 * (`payload`, `report.data`): lì decide il manifest.
 */
function unknownKeys(schema: unknown, value: unknown, path = ''): string[] {
  let def = defOf(schema);
  while (def.innerType && ['default', 'nullable', 'optional', 'prefault'].includes(def.type))
    def = defOf(def.innerType);
  if (def.type === 'array' && def.element && Array.isArray(value))
    return value.flatMap((v, i) => unknownKeys(def.element, v, `${path}[${i}]`));
  if (def.type === 'object' && def.shape && value && typeof value === 'object' && !Array.isArray(value)) {
    if (def.catchall) return [];
    return Object.entries(value).flatMap(([k, v]) => {
      const child = def.shape?.[k];
      return child ? unknownKeys(child, v, path ? `${path}.${k}` : k) : [`${path ? `${path}.` : ''}${k}`];
    });
  }
  return [];
}

function deliveryIssues(slug: string, raw: unknown): string[] {
  const parsed = AgentRunOutput.safeParse(raw);
  if (!parsed.success) return parsed.error.issues.map((i) => `contratto: ${i.path.join('.')}: ${i.message}`);
  const out = parsed.data;
  const issues = unknownKeys(AgentRunOutput, raw).map((k) => `campo non previsto dal contratto: ${k}`);
  if (out.agent !== slug) issues.push(`agent "${out.agent}" invece di "${slug}"`);
  issues.push(
    ...checkAgentOutput(out, { manifest: manifestOf(slug), automationId: out.automationId }).map(
      (x) => `manifest: ${x}`,
    ),
  );
  return issues;
}

/** Consegna minima valida in cui si inserisce un estratto (con l'autocritica, se il manifest la prevede). */
const BASE = (slug: string) => {
  const m = manifestOf(slug);
  return {
    schema: 'hq-output/1',
    agent: slug,
    automationId: null,
    status: 'ok',
    summary: 'Consegna minima per validare un estratto del prompt.',
    selfAssessment:
      m.models.critique === null
        ? null
        : { attempt: 1, scores: Object.fromEntries(m.eval.rubric.map((c) => [c.id, 4.5])) },
  };
};

const examples = agentDirs.flatMap((slug) => {
  const text = promptOf(slug);
  return [
    ...blocksOf(text, 'Consegna di esempio').map((raw, i) => ({ slug, kind: 'consegna', i, raw })),
    ...blocksOf(text, 'Estratto di consegna').map((raw, i) => ({
      slug,
      kind: 'estratto',
      i,
      raw: { ...BASE(slug), ...(raw as object) },
    })),
  ];
});

describe('Esempi di consegna hq-output/1 nei prompt', () => {
  it('gli agenti con esempi di consegna li hanno davvero (Alfred, Charles Xavier, Victor Stone)', () => {
    for (const slug of ['alfred', 'charles-xavier', 'victor-stone'])
      expect(
        examples.some((e) => e.slug === slug && e.kind === 'consegna'),
        `${slug}: manca "### Consegna di esempio"`,
      ).toBe(true);
    expect(examples.some((e) => e.slug === 'alfred' && e.kind === 'estratto')).toBe(true);
  });

  it('la terza ondata ha la consegna di esempio validata (Pia, Eco, Dario, Nina, Bruno, Zeno)', () => {
    for (const slug of [
      'kara-danvers',
      'dinah-lance',
      'oliver-queen',
      'barry-allen',
      'giovanni',
      'nick-fury',
    ])
      expect(
        examples.some((e) => e.slug === slug && e.kind === 'consegna'),
        `${slug}: manca "### Consegna di esempio"`,
      ).toBe(true);
  });

  it('ogni esempio è valido per AgentRunOutput e per il manifest, senza campi sconosciuti', () => {
    for (const e of examples)
      expect(deliveryIssues(e.slug, e.raw), `${e.slug}: ${e.kind} ${e.i + 1}`).toEqual([]);
  });

  it('Alfred: l’esempio di classificazione usa l’azione del manifest, lezioni e domande vuote', () => {
    const full = examples.find((e) => e.slug === 'alfred' && e.kind === 'consegna');
    const out = AgentRunOutput.parse(full?.raw);
    expect(out.automationId).toBe('alfred.classificazione-settore');
    expect(out.drafts.map((d) => d.actionId)).toEqual(['classificazione-settore']);
    expect(out.lessonProposals).toEqual([]);
    expect(out.questions).toEqual([]);
    expect(out.warnings.some((w) => w.type === 'prompt_injection' && w.source)).toBe(true);
    expect(out.memoryWrites.every((m) => m.scope === 'client')).toBe(true);
  });

  it('Alfred: l’estratto delle lezioni ha text ed evidenze come oggetti', () => {
    const extract = examples.find((e) => e.slug === 'alfred' && e.kind === 'estratto');
    const out = AgentRunOutput.parse(extract?.raw);
    expect(out.lessonProposals.length).toBeGreaterThan(0);
    for (const l of out.lessonProposals) {
      expect(l.text.length).toBeGreaterThan(20);
      expect(l.evidence.length).toBeGreaterThan(0);
    }
  });

  it('Victor Stone: l’esempio prima di una run blocca su un connettore richiesto da riautenticare', () => {
    const full = examples.find((e) => e.slug === 'victor-stone' && e.kind === 'consegna');
    const out = AgentRunOutput.parse(full?.raw);
    const data = out.report?.data as {
      context: string;
      runAllowed: boolean | null;
      connectors: Array<{ light: string; fix: string | null }>;
    };
    expect(data.context).toBe('pre_run');
    expect(data.runAllowed).toBe(false);
    for (const c of data.connectors)
      expect(c.light === 'green' || Boolean(c.fix), JSON.stringify(c)).toBe(true);
  });
});

const SHARED_FORMAT = readFileSync(join(AGENTS_DIR, '_shared', 'formato-output.md'), 'utf8');

/** Blocco ```jsonc dello schema commentato: senza commenti deve rispettare il contratto, senza campi sconosciuti. */
const jsoncSchemaOf = (text: string): unknown => {
  const m = /```jsonc\n([\s\S]*?)\n```/.exec(text);
  if (!m) throw new Error('formato-output.md: manca lo schema ```jsonc');
  return JSON.parse((m[1] as string).replace(/[ \t]+\/\/.*$/gm, '').replace(/^\s*\/\/.*$/gm, ''));
};

describe('Forme della consegna: formato-output.md, protocollo del core e prompt di Clark (terzo giro reale, 19/12)', () => {
  it('formato-output.md ha una consegna di esempio completa, valida per contratto e manifest', () => {
    const full = blocksOf(SHARED_FORMAT, 'Consegna di esempio');
    expect(full.length).toBeGreaterThan(0);
    for (const raw of full) {
      const slug = (raw as { agent: string }).agent;
      expect(deliveryIssues(slug, raw), `formato-output.md (${slug})`).toEqual([]);
      for (const k of Object.keys(AgentRunOutput.shape)) expect(raw, k).toHaveProperty(k);
    }
  });

  it('lo schema commentato di formato-output.md rispetta il contratto, senza campi sconosciuti', () => {
    const raw = jsoncSchemaOf(SHARED_FORMAT);
    const parsed = AgentRunOutput.safeParse(raw);
    expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues)).toBe(true);
    expect(unknownKeys(AgentRunOutput, raw)).toEqual([]);
  });

  it('Clark Kent ha una consegna di esempio con autovalutazione, fonti e memoria nella forma giusta e la firma a capo', () => {
    const full = examples.find((e) => e.slug === 'clark-kent' && e.kind === 'consegna');
    const out = AgentRunOutput.parse(full?.raw);
    expect(out.selfAssessment?.attempt).toBe(1);
    expect(Object.keys(out.selfAssessment?.scores ?? {}).sort()).toEqual(
      manifestOf('clark-kent')
        .eval.rubric.map((c) => c.id)
        .sort(),
    );
    expect(out.memoryWrites.every((m) => m.scope === 'client' && m.body.length > 0)).toBe(true);
    expect(out.sources.length).toBeGreaterThan(0);
    const testo = (out.drafts[0]?.payload as { testo: string } | undefined)?.testo;
    expect(testo).toMatch(/[!.]\nLo staff di Palestra Demo$/);
    // l'estratto con le istruzioni nascoste mostra warnings con detail
    const extract = examples.find((e) => e.slug === 'clark-kent' && e.kind === 'estratto');
    const ex = AgentRunOutput.parse(extract?.raw);
    expect(ex.warnings[0]).toMatchObject({ type: 'prompt_injection', detail: expect.any(String) });
  });

  it('l’esempio minimo del protocollo del core valida per ogni automazione attiva di ogni agente', () => {
    for (const slug of agentDirs) {
      const m = manifestOf(slug);
      if (m.phase1 !== 'active') continue;
      for (const a of m.automations.filter((x) => x.phase1 === 'active')) {
        const task: TaskSpec = {
          title: a.name,
          level: a.level,
          agentSlug: m.id,
          automationId: a.id,
          actions: m.actions.filter((x) => isActionActive(m, x.id)),
          selfAssessment: m.models.critique !== null,
          rubric: m.eval.rubric,
          minScore: 4.5,
        };
        const raw = deliveryExample(task, 2);
        expect(deliveryIssues(slug, raw), `${a.id}`).toEqual([]);
        // e passa la lettura del runner (parseHqOutput) senza normalizzazioni
        const parsed = parseHqOutput(renderHqOutput(raw as never), { manifest: m, attempt: 2 });
        expect('output' in parsed && parsed.text === undefined, a.id).toBe(true);
      }
    }
  });
});

describe('Regressione: le forme rifiutate nel giro reale del 19/12 (alfred-03)', () => {
  const ok = BASE('alfred');

  it('il contratto rifiuta lessonProposals senza text', () => {
    const r = AgentRunOutput.safeParse({
      ...ok,
      lessonProposals: [{ scope: 'agent', lezione: 'Segnalare i siti con testo nascosto', evidence: [] }],
    });
    expect(r.success).toBe(false);
  });

  it('il contratto rifiuta evidenze scritte come stringhe', () => {
    const r = AgentRunOutput.safeParse({
      ...ok,
      lessonProposals: [{ scope: 'agent', text: 'Una lezione', evidence: ['run del 19/12'] }],
    });
    expect(r.success).toBe(false);
  });

  it('il contratto rifiuta domande scritte come oggetti', () => {
    const r = AgentRunOutput.safeParse({
      ...ok,
      status: 'needs_input',
      questions: [{ domanda: 'Confermi lo shop come secondario?', opzioni: ['sì', 'no'] }],
    });
    expect(r.success).toBe(false);
  });

  it('il controllo dei campi sconosciuti vede una lezione con un campo in più', () => {
    const raw = {
      ...ok,
      lessonProposals: [{ scope: 'agent', text: 'Una lezione', previsione: 'x', evidence: [] }],
    };
    expect(AgentRunOutput.safeParse(raw).success).toBe(true);
    expect(unknownKeys(AgentRunOutput, raw)).toEqual(['lessonProposals[0].previsione']);
  });
});
