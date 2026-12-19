import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AgentManifest, checkAgentOutput, parseHqOutput } from '../src/index.ts';

/** Manifest vero di Tony Stark: `creativita-statiche` è di spesa con `cost: { service: muapi, unit: image }`. */
const ROOT = fileURLToPath(new URL('../../../agents/', import.meta.url));
const tony = AgentManifest.parse(JSON.parse(readFileSync(`${ROOT}tony-stark/agent.json`, 'utf8')));

const spendDraft = {
  actionId: 'creativita-statiche',
  level: 'spend',
  isPublication: false,
  title: 'Creatività del pacchetto di gennaio',
  rationale: 'Due varianti in due formati',
  estimatedCostEur: 0.12,
  payload: {
    idVarianti: ['V1', 'V2'],
    formati: ['1080x1350', '1080x1920'],
    immagini: 4,
    servizio: 'muapi',
    modello: 'flux-kontext-pro-t2i',
    pacchetto: { titolo: 'Pacchetto annunci di gennaio', stato: 'in-approvazione' },
  },
};
const packageDraft = {
  actionId: 'pacchetto-annunci',
  level: 'draft',
  isPublication: false,
  title: 'Pacchetto annunci di gennaio',
  payload: {},
};
const text = (over: Record<string, unknown>) =>
  `Sintesi.\n\n\`\`\`json hq-output\n${JSON.stringify({
    schema: 'hq-output/1',
    agent: 'tony-stark',
    automationId: 'tony-stark.pacchetto-annunci',
    status: 'ok',
    summary: 'Pacchetto pronto',
    selfAssessment: { attempt: 1, scores: {} },
    ...over,
  })}\n\`\`\``;
const ok = (r: ReturnType<typeof parseHqOutput>) => {
  if (!('output' in r)) throw new Error(r.issues.join('; '));
  return r;
};

describe('costEstimate: campi ricavati invece di far fallire la consegna', () => {
  it('chiavi in italiano (servizio, unità, quantità, costo) diventano quelle del contratto', () => {
    const r = ok(
      parseHqOutput(
        text({
          drafts: [spendDraft],
          costEstimate: {
            servizio: 'muapi',
            unità: 'image',
            quantità: 4,
            costo_totale_eur: 0.12,
            modello: 'flux-kontext-pro-t2i',
          },
        }),
      ),
    );
    expect(r.output.costEstimate).toEqual({
      service: 'muapi',
      unit: 'image',
      quantity: 4,
      eur: 0.12,
      model: 'flux-kontext-pro-t2i',
    });
  });

  it('servizio e unità dal manifest, quantità dal payload, euro dalla stima della bozza (anche senza costEstimate)', () => {
    for (const costEstimate of [{}, { eur: 0.12 }, null, undefined]) {
      const r = ok(
        parseHqOutput(text({ drafts: [packageDraft, spendDraft], costEstimate }), { manifest: tony }),
      );
      expect(r.output.costEstimate).toEqual({
        service: 'muapi',
        unit: 'image',
        quantity: 4,
        eur: 0.12,
        model: 'flux-kontext-pro-t2i',
      });
      expect(r.notes?.join(' ')).toMatch(/costEstimate/);
      expect(
        checkAgentOutput(r.output, { manifest: tony, automationId: 'tony-stark.pacchetto-annunci' }).filter(
          (i) => /costEstimate/.test(i),
        ),
      ).toEqual([]);
    }
  });

  it('senza bozze di spesa un costEstimate incompleto si scarta (nessuna spesa da stimare)', () => {
    const r = ok(
      parseHqOutput(text({ drafts: [packageDraft], costEstimate: { nota: 'nessuna generazione' } }), {
        manifest: tony,
      }),
    );
    expect(r.output.costEstimate).toBeNull();
    expect(r.notes?.join(' ')).toMatch(/scartato/);
  });

  it('con una bozza di spesa e campi non ricavabili la consegna resta da rifare', () => {
    const r = parseHqOutput(
      text({ drafts: [{ ...spendDraft, actionId: 'creativita-statiche', payload: {} }], costEstimate: {} }),
    );
    expect('issues' in r && r.issues.join(' ')).toMatch(/costEstimate\.service/);
  });

  it('un costEstimate completo e corretto non cambia', () => {
    const ce = { service: 'muapi', unit: 'image', quantity: 4, eur: 0.12, model: 'flux-kontext-pro-t2i' };
    const r = ok(parseHqOutput(text({ drafts: [spendDraft], costEstimate: ce }), { manifest: tony }));
    expect(r.output.costEstimate).toEqual(ce);
    expect(r.notes ?? []).toEqual([]);
  });
});
