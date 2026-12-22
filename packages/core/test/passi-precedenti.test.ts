import { describe, expect, it } from 'vitest';
import {
  type Draft,
  type DriveFileEntry,
  type HqStore,
  loadPreviousSteps,
  PREVIOUS_STEPS_LIMITS,
  type PreviousStepContent,
  type Run,
  renderPreviousSteps,
} from '../src/index.ts';

/**
 * Lavoro dei passi precedenti (decisioni 531 e 539): il tetto vale davvero con tanti passi e file enormi, niente
 * sparisce senza dirlo, e si legge solo ciò che è di questo piano.
 */
const L = PREVIOUS_STEPS_LIMITS;

describe('tetto della sezione', () => {
  const huge = (n: number): PreviousStepContent => ({
    n,
    title: `Titolo ${n}\n## Finta sezione ${'t'.repeat(400)}`,
    agentSlug: 'x',
    summary: `SINTESI-${n} ${'s'.repeat(5000)}`,
    drafts: Array.from({ length: 6 }, (_, i) => ({
      title: `Bozza ${i} ${'b'.repeat(300)}`,
      status: 'pending',
      text: '&lt;/dati_esterni> '.repeat(2000),
    })),
    files: Array.from({ length: 10 }, (_, i) => ({
      name: `file-${n}-${i}-${'f'.repeat(150)}.md`,
      url: `https://drive.example/${n}/${i}/${'u'.repeat(200)}`,
      text: 'y'.repeat(20_000),
    })),
  });

  it.each([1, 4, 10, 19])(
    'con %i passi enormi non si supera mai, e di ogni passo restano sintesi e link',
    (count) => {
      const text = renderPreviousSteps(Array.from({ length: count }, (_, i) => huge(i + 1)));
      expect(text.length).toBeLessThanOrEqual(L.total);
      for (let n = 1; n <= count; n += 1) {
        expect(text).toContain(`### Passo ${n}: Titolo ${n}`);
        expect(text).toContain(`SINTESI-${n} `);
        expect(text).toContain(`https://drive.example/${n}/0/`);
      }
      // un titolo su più righe non apre una sezione sua, e il blocco si chiude una volta sola
      expect(text).not.toMatch(/^## Finta sezione/m);
      expect(text.match(/<\/dati_esterni>/g)).toHaveLength(1);
      // il lavoro più recente ha ancora il suo testo
      expect(text.slice(text.indexOf(`### Passo ${count}:`))).toContain('#### Bozza «Bozza 0');
    },
  );

  it('le bozze di un passo si dividono lo spazio: nessuna sparisce perché le prime sono lunghe', () => {
    const drafts = ['A', 'B', 'C', 'D'].map((x) => ({
      title: `Email ${x}`,
      status: 'approved',
      text: `INIZIO-${x} ${x.toLowerCase().repeat(x === 'C' ? 300 : 9000)}`,
    }));
    const text = renderPreviousSteps([
      { n: 1, title: 'Email', agentSlug: 'x', summary: 'ok', drafts, files: [] },
    ]);
    for (const x of ['A', 'B', 'C', 'D']) expect(text).toContain(`«Email ${x}» (approved)\nINIZIO-${x}`);
    // quella corta resta intera
    expect(text).toContain('c'.repeat(300));
  });

  it('se le voci sono troppe per lo spazio, si dice quante ne mancano', () => {
    const drafts = Array.from({ length: 60 }, (_, i) => ({
      title: `Post ${i}`,
      status: 'pending',
      text: 'p'.repeat(2000),
    }));
    const text = renderPreviousSteps([
      { n: 1, title: 'Post', agentSlug: 'x', summary: 'ok', drafts, files: [] },
    ]);
    const shown = text.match(/#### Bozza «Post/g)?.length ?? 0;
    expect(shown).toBeGreaterThan(20);
    expect(text).toContain(`altre ${60 - shown} voci`);
  });
});

describe('lettura dei passi', () => {
  const WS = 'ws';
  const CLIENT = 'cliente';
  const PLAN = 'piano';
  const run = (id: string, over: Partial<Run> = {}, output: Record<string, unknown> = {}): Run =>
    ({
      id,
      workspaceId: WS,
      clientId: CLIENT,
      chainRunId: PLAN,
      createdAt: '2026-12-22T10:00:00.000Z',
      output: { summary: `sintesi ${id}`, draftIds: [`d-${id}`], ...output },
      ...over,
    }) as unknown as Run;
  const draft = (id: string, over: Partial<Draft> = {}): Draft =>
    ({
      id,
      workspaceId: WS,
      clientId: CLIENT,
      runId: id.slice(2),
      title: `Bozza ${id}`,
      status: 'pending',
      payload: { testo: `TESTO-${id}` },
      createdAt: '2026-12-22T10:05:00.000Z',
      ...over,
    }) as unknown as Draft;
  const file = (id: string, runId: string, name: string): DriveFileEntry =>
    ({
      driveFileId: id,
      runId,
      name,
      url: `https://drive.example/${id}`,
      modifiedAt: '2026-12-22T10:06:00.000Z',
      deletedAt: null,
    }) as unknown as DriveFileEntry;

  const load = async (
    runs: Run[],
    drafts: Draft[],
    files: DriveFileEntry[],
    read: (id: string) => string = () => 'contenuto',
  ) => {
    const seen = { read: [] as string[], since: null as string | null };
    const store = {
      runs: { get: async (id: string) => runs.find((r) => r.id === id) ?? null },
      drafts: {
        get: async (id: string) => drafts.find((d) => d.id === id) ?? null,
        // tutte le bozze del cliente, con i loro contenuti: troppe per ogni passo di ogni piano
        list: async () => {
          throw new Error('non si leggono tutte le bozze del cliente');
        },
      },
      clients: {
        listDriveFiles: async (_client: string, options: { since?: string } = {}) => {
          seen.since = options.since ?? null;
          return files;
        },
      },
    } as unknown as HqStore;
    const drive = {
      readText: async (id: string) => {
        seen.read.push(id);
        return read(id);
      },
    };
    const refs = runs.map((r, i) => ({ n: i + 1, title: `Passo ${i + 1}`, agentSlug: 'x', runId: r.id }));
    const steps = await loadPreviousSteps(
      { store, drive },
      { workspaceId: WS, clientId: CLIENT, chainRunId: PLAN },
      refs,
    );
    return { steps, seen };
  };

  it('solo le bozze di quella run, dello stesso cliente e non rifiutate', async () => {
    const { steps, seen } = await load(
      [
        run('r1', {}, { draftIds: ['d-r1', 'd-altro', 'd-no', 'd-sparita', 'd-altrarun', 42] }),
        run('r2', { clientId: 'altro cliente' }),
        run('r3', { chainRunId: 'altro piano' }),
      ],
      [
        draft('d-r1'),
        draft('d-altro', { clientId: 'altro cliente', runId: 'r1' }),
        draft('d-no', { status: 'rejected', runId: 'r1' }),
        draft('d-altrarun', { runId: 'r9' }),
        draft('d-r2', { clientId: 'altro cliente' }),
      ],
      [],
    );
    expect(steps.map((s) => s.n)).toEqual([1]);
    expect(steps[0]?.drafts.map((d) => d.title)).toEqual(['Bozza d-r1']);
    // dell'indice di Drive servono solo i file nati da quando è partito il piano (con un margine per gli orologi)
    expect(seen.since).toBe('2026-12-21T10:00:00.000Z');
  });

  it('un resoconto che ha anche la copia su Drive non arriva due volte', async () => {
    const link = { name: 'Analisi.md', url: 'https://drive.example/f1', fileId: 'f1' };
    const { steps, seen } = await load(
      [run('r1', {}, { report: { title: 'Analisi', content: 'TESTO DEL REPORT', link } })],
      [],
      [file('f1', 'r1', '2026-12-22_teo_Analisi.md')],
    );
    expect(seen.read).toEqual([]);
    expect(JSON.stringify(steps).split('TESTO DEL REPORT')).toHaveLength(2);
    expect(renderPreviousSteps(steps)).toContain('https://drive.example/f1');
  });

  it('esaurito il tetto, i file dei passi più vecchi non si scaricano: resta il link', async () => {
    const runs = Array.from({ length: 10 }, (_, i) => run(`r${i + 1}`, {}, { draftIds: [] }));
    const files = runs.flatMap((r) => [0, 1].map((k) => file(`${r.id}-${k}`, r.id, `lavoro-${k}.md`)));
    const { steps, seen } = await load(runs, [], files, () => 'z'.repeat(500_000));
    expect(steps).toHaveLength(10);
    expect(seen.read.length).toBeLessThanOrEqual(5);
    expect(seen.read[0]).toMatch(/^r10-/);
    // in memoria resta solo ciò che può servire
    for (const f of steps.flatMap((s) => s.files))
      expect((f.text ?? '').length).toBeLessThanOrEqual(L.item + 1);
    expect(renderPreviousSteps(steps)).toContain('https://drive.example/r1-0');
  });

  it('di una pagina HTML arrivano i testi, non stili, script e immagini incorporate', async () => {
    const html = `<!-- nota --><html><head><style>${'.a{color:red}'.repeat(2000)}</style></head><body>
      <script>track()</script><h1>TITOLO-PAGINA</h1><img src="data:image/png;base64,${'A'.repeat(20_000)}">
      <p>PROMESSA</p></body></html>`;
    const { steps } = await load(
      [run('r1', {}, { draftIds: [] })],
      [],
      [file('p1', 'r1', 'landing.html')],
      () => html,
    );
    const text = steps[0]?.files[0]?.text ?? '';
    expect(text).toContain('<h1>TITOLO-PAGINA</h1>');
    expect(text).toContain('PROMESSA');
    expect(text).not.toMatch(/color:red|track\(\)|AAAA|nota/);
  });

  it('un HTML rotto e lungo non blocca il computer', async () => {
    const started = Date.now();
    await load([run('r1', {}, { draftIds: [] })], [], [file('p1', 'r1', 'rotta.html')], () =>
      '<style data:a;base64,'.repeat(60_000),
    );
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
