import {
  type AgentRubricFile,
  type ClaudeRunRequest,
  type ClaudeStreamEvent,
  type FakeReply,
  type FakeResponder,
  type HqStore,
  parseHqOutput,
  renderHqOutput,
} from '@hq/core';
import { demoLanding, demoSearch } from '../src/data/officina-demo.ts';

/**
 * La simulazione che si muove (decisione 508): sopra le risposte del Claude finto aggiunge la frase prima di ogni
 * passo, la ricerca con le sue fonti, la landing HTML di Stephen e, al primo giro di Stephen e Tony, una correzione
 * chiesta dal revisore. Solo dati inventati (domini `.example`): nessuna rete.
 */
const WITH_CORRECTION = new Set(['stephen-strange', 'tony-stark']);
const FIX =
  'Il titolo parla di noi: fallo partire dal problema di chi legge e togli la seconda ripetizione del prezzo.';

export function officinaResponder(
  base: FakeResponder,
  deps: {
    store: Pick<HqStore, 'runs' | 'clients'>;
    agents: { get(slug: string): { rubric?: AgentRubricFile } | undefined };
  },
): FakeResponder {
  /** Run già bocciate una volta. */
  const rejected = new Set<string>();

  return async (req: ClaudeRunRequest, index: number): Promise<FakeReply> => {
    const reply = await base(req, index);
    const r = typeof reply === 'string' ? { text: reply } : reply;
    const { agentSlug: slug, runId, phase, purpose } = req.meta;
    if (purpose === 'chat-reply' || phase === 'light') return r;

    if (phase === 'critique') {
      if (!WITH_CORRECTION.has(slug) || rejected.has(runId)) return r;
      rejected.add(runId);
      const verdict = JSON.parse(r.text) as { scores: Record<string, number> };
      const [first] = Object.keys(verdict.scores);
      if (!first) return r;
      // un voto sotto soglia deve citare la rubrica (decisione 123)
      const levels = deps.agents.get(slug)?.rubric?.criteri[first];
      const descriptor = levels ? Object.values(levels)[0] : undefined;
      return {
        ...r,
        text: JSON.stringify({
          scores: {
            ...verdict.scores,
            [first]: { score: 4, evidence: 'Il titolo parla di noi (simulato).', descriptor },
          },
          issues: [FIX],
          summary: 'Quasi pronta: il titolo va riscritto prima che passi.',
        }),
      };
    }

    const run = await deps.store.runs.get(runId);
    const client = run?.clientId ? await deps.store.clients.get(run.clientId) : null;
    const name = client?.name ?? 'il cliente';
    const events: ClaudeStreamEvent[] = [];
    const revising = rejected.has(runId);
    if (!revising) {
      const id = `sim_${index}`;
      if (req.allowedTools.includes('WebSearch')) {
        const found = demoSearch(slug);
        events.push(
          {
            type: 'text',
            text: `Cerco prima come si presentano gli altri, così ${name} non dice le stesse cose.`,
          },
          { type: 'tool_use', id: `${id}_s`, name: 'WebSearch', input: { query: found.query } },
          { type: 'tool_result', toolUseId: `${id}_s`, isError: false, content: found.content },
          { type: 'tool_use', id: `${id}_f`, name: 'WebFetch', input: { url: found.page } },
          {
            type: 'tool_result',
            toolUseId: `${id}_f`,
            isError: false,
            content: 'Pagina di esempio (simulata).',
          },
        );
      } else {
        events.push(
          { type: 'text', text: `Rileggo la scheda di ${name} e il playbook prima di scrivere.` },
          { type: 'tool_use', id: `${id}_r`, name: 'Read', input: { file_path: 'playbook.md' } },
          { type: 'tool_result', toolUseId: `${id}_r`, isError: false, content: 'Playbook (simulato).' },
        );
      }
      events.push({ type: 'text', text: 'Ho quello che mi serve: ora scrivo.' });
    }

    const prose = revising
      ? 'Ho riscritto il titolo come chiesto dal revisore e tolto la ripetizione del prezzo. Il resto non cambia.'
      : `La consegna per ${name} è pronta: ve la lascio qui sotto.`;
    const at = r.text.indexOf('```json hq-output');
    if (at < 0) return r;
    const all = { ...r, events: [...(r.events ?? []), ...events] };
    const parsed = parseHqOutput(r.text);
    if (!('output' in parsed)) return { ...all, text: `${prose}\n\n${r.text.slice(at)}` };
    // chi ha cercato sul web cita le pagine, come chiede il formato delle consegne
    const sources = req.allowedTools.includes('WebSearch')
      ? demoSearch(slug).links.map((l) => ({
          label: l.title,
          tool: 'WebSearch',
          url: l.url,
          retrievedAt: null,
        }))
      : [];
    const output = { ...parsed.output, sources: [...parsed.output.sources, ...sources] };
    if (slug !== 'stephen-strange') return { ...all, text: renderHqOutput(output, prose) };
    return {
      ...all,
      text: renderHqOutput(
        {
          ...output,
          report: null,
          drafts: [
            {
              actionId: 'landing-page',
              level: 'draft',
              isPublication: false,
              title: `Landing per ${name}`,
              rationale: 'Pagina di prenotazione della prova gratuita (simulata).',
              estimatedImpact: null,
              estimatedCostEur: null,
              payload: { obiettivo: 'lead', sezioni: ['apertura', 'come funziona', 'prenota'] },
              files: [
                {
                  folder: '05_Sito e SEO',
                  title: 'Landing',
                  format: 'html',
                  content: demoLanding(name, revising),
                },
              ],
            },
          ],
        },
        prose,
      ),
    };
  };
}
