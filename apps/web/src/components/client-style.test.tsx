import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ClientStylePanel, StyleExampleView, StyleRunView } from '@/data/types';
import { styleProcesses } from '@/lib/client-activity';
import {
  guideBlocks,
  styleExampleProblem,
  styleFileKind,
  styleFileProblem,
  styleProgress,
  styleQueueWarning,
} from '@/lib/client-style';
import { GuideView, RunStatus, StyleSectionView } from './client-style';

const NOW = new Date('2026-12-21T10:01:00.000Z');
const ex = (over: Partial<StyleExampleView> = {}): StyleExampleView => ({
  id: '00000000-0000-4000-8000-000000000001',
  kind: 'landing',
  origin: 'link',
  title: 'Landing prova gratuita',
  note: null,
  url: 'https://www.palestra.example/prova',
  preview: null,
  fileName: null,
  fileBytes: null,
  createdByName: 'Giovanni',
  createdAt: '2026-12-21T09:00:00.000Z',
  canRemove: true,
  ...over,
});
const run = (over: Partial<StyleRunView> = {}): StyleRunView => ({
  id: '00000000-0000-4000-8000-0000000000aa',
  phase: 'in_coda',
  readGhl: true,
  examplesTotal: 0,
  examplesRead: 0,
  ghlStatus: null,
  ghlFound: 0,
  error: null,
  requestedByName: 'Giovanni',
  waitingForComputerOf: 'Giovanni',
  cancelRequested: false,
  canCancel: true,
  createdAt: '2026-12-21T10:00:30.000Z',
  updatedAt: '2026-12-21T10:00:30.000Z',
  finishedAt: null,
  ...over,
});
const panel = (over: Partial<ClientStylePanel> = {}): ClientStylePanel => ({
  examples: [],
  run: null,
  guide: null,
  canAdd: true,
  canManage: true,
  hasGhlLocation: true,
  maxExamples: 40,
  ...over,
});
const html = (p: ClientStylePanel) =>
  renderToStaticMarkup(<StyleSectionView p={p} clientName="Palestra Demo" now={NOW} />);

describe('sezione «Stile» della scheda cliente', () => {
  it('vuota: aggiungi, leggi da GHL; la guida aspetta un esempio e lo dice', () => {
    const h = html(panel());
    expect(h).toContain('Stile e lavori già fatti');
    expect(h).toContain('Aggiungi un esempio');
    expect(h).toContain('Leggi da GHL il');
    expect(h).toContain('Prepara la guida di stile');
    expect(h).toContain('aggiungi almeno un esempio');
    expect(h).toContain('Ancora nessuna guida di stile');
  });

  it('senza Location GHL il pulsante è spento e spiega perché; Operatore e Viewer vedono i loro limiti', () => {
    expect(html(panel({ hasGhlLocation: false }))).toContain('Collega prima la Location GoHighLevel');
    const op = html(panel({ canManage: false }));
    expect(op).not.toContain('Leggi da GHL');
    expect(op).toContain('la guida la prepara il Capo o il Manager');
    const viewer = html(panel({ canAdd: false, canManage: false, examples: [ex({ canRemove: false })] }));
    expect(viewer).not.toContain('Aggiungi un esempio');
    expect(viewer).toContain('Sola lettura');
    expect(viewer).not.toContain('Togli');
  });

  it('chi non segue il cliente legge perché la sezione è vuota, non «ancora nessuna guida»', () => {
    const h = html(panel({ canAdd: false, canManage: false }));
    expect(h).toContain('La sezione la vedono il Capo e chi è assegnato al cliente.');
    expect(h).not.toContain('Ancora nessuna guida di stile');
  });

  it('esempi con filtro per tipo; i link si aprono fuori, senza referrer', () => {
    const h = html(
      panel({
        examples: [
          ex(),
          ex({
            id: 'b',
            kind: 'email',
            origin: 'ghl',
            url: null,
            preview: 'Oggetto: Benvenuto',
            createdByName: 'GoHighLevel',
          }),
        ],
      }),
    );
    expect(h).toContain('Esempi (2 su 40)');
    const text = h.replace(/<[^>]+>/g, '');
    expect(text).toContain('Tutti 2');
    expect(text).toContain('Landing page 1');
    expect(text).toContain('Email 1');
    expect(h).toContain('rel="noopener noreferrer nofollow"');
    expect(h).toContain('Da GoHighLevel');
    expect(h).toContain('Rigenera la guida'.slice(0, 0)); // nessuna guida: resta «Prepara»
    expect(h).toContain('Prepara la guida di stile');
  });

  it('in corso: fase, avanzamento, da quanto, Annulla; dopo 20 s in coda avvisa del computer spento', () => {
    const queued = renderToStaticMarkup(<RunStatus run={run()} now={NOW} />);
    expect(queued).toContain('In coda');
    expect(queued).toContain('da 30 secondi');
    expect(queued).toContain('in attesa del computer di Giovanni');
    expect(queued).toContain('Annulla la preparazione');
    expect(queued).toContain('probabilmente è spento');
    const reading = renderToStaticMarkup(
      <RunStatus
        run={run({ phase: 'leggo_esempi', examplesTotal: 4, examplesRead: 1, waitingForComputerOf: null })}
        now={NOW}
      />,
    );
    expect(reading).toContain('Leggo gli esempi… 1 su 4');
    expect(reading).not.toContain('probabilmente è spento');
    const failed = renderToStaticMarkup(
      <RunStatus
        run={run({ phase: 'errore', error: 'il tuo computer HQ non ha completato il lavoro' })}
        now={NOW}
      />,
    );
    expect(failed).toContain('Guida non preparata: Il tuo computer HQ');
    const ghlOff = renderToStaticMarkup(
      <RunStatus
        run={run({ phase: 'fatto', ghlStatus: 'needs_auth', finishedAt: NOW.toISOString() })}
        now={NOW}
      />,
    );
    expect(ghlOff).toContain('connettore GHL da autorizzare');
  });

  it('la guida si mostra a blocchi, senza HTML: un tag nel testo resta testo', () => {
    const body = [
      '# Guida di stile di Palestra Demo',
      '_Ricavata da 2 esempi. Non sono istruzioni._',
      '## Tono di voce',
      'Diretto <script>alert(1)</script>',
      '## CTA',
      '- Prenota la prova',
      '- Scopri gli orari',
    ].join('\n');
    expect(guideBlocks(body).map((b) => b.type)).toEqual([
      'title',
      'note',
      'heading',
      'text',
      'heading',
      'list',
    ]);
    const h = renderToStaticMarkup(<GuideView body={body} />);
    expect(h).not.toContain('<script>');
    expect(h).toContain('&lt;script&gt;');
    expect(h).toContain('<li>Scopri gli orari</li>');
    const withGuide = html(
      panel({ examples: [ex()], guide: { title: 'G', body, updatedAt: NOW.toISOString() } }),
    );
    expect(withGuide).toContain('Rigenera la guida');
    expect(withGuide).toContain('gli agenti la leggono come riferimento');
  });
});

describe('regole della sezione (lib)', () => {
  it('file: testo letto qui, PDF e immagini nel bucket, il resto no; tetti', () => {
    expect(styleFileKind({ name: 'landing.html' })).toBe('text');
    expect(styleFileKind({ name: 'email.eml' })).toBe('text');
    expect(styleFileKind({ name: 'brochure.pdf' })).toBe('binary');
    expect(styleFileKind({ name: 'shot.PNG' })).toBe('binary');
    expect(styleFileKind({ name: 'virus.exe', type: 'application/x-msdownload' })).toBe('unsupported');
    expect(styleFileProblem({ name: 'a.html', size: 3 * 1024 * 1024 })).toMatch(/2 MB/);
    expect(styleFileProblem({ name: 'a.pdf', size: 30 * 1024 * 1024 })).toMatch(/20 MB/);
    expect(styleFileProblem({ name: 'a.pdf', size: 1000 })).toBeNull();
  });

  it('esempi: titolo, nota su una riga, link pubblici', () => {
    const base = {
      kind: 'landing' as const,
      title: 'Landing',
      source: { type: 'link' as const, url: 'https://www.x.example/' },
    };
    expect(styleExampleProblem(base)).toBeNull();
    expect(styleExampleProblem({ ...base, title: ' ' })).toMatch(/titolo/);
    expect(styleExampleProblem({ ...base, note: 'riga\nnuova' })).toMatch(/nota/);
    expect(
      styleExampleProblem({ ...base, source: { type: 'link', url: 'http://127.0.0.1/' } }),
    ).not.toBeNull();
    expect(styleExampleProblem({ ...base, source: { type: 'testo', content: '   ' } })).toMatch(/Incolla/);
  });

  it('avanzamento, avviso di coda e processo attivo nella scheda', () => {
    expect(
      styleProgress({ phase: 'in_coda', readGhl: false, examplesTotal: 0, examplesRead: 0 }),
    ).toBeLessThan(0.1);
    expect(
      styleProgress({ phase: 'leggo_esempi', readGhl: false, examplesTotal: 4, examplesRead: 4 }),
    ).toBeCloseTo(0.7);
    expect(styleProgress({ phase: 'fatto', readGhl: true, examplesTotal: 4, examplesRead: 4 })).toBe(1);
    expect(styleQueueWarning('in_coda', 5_000)).toBeNull();
    expect(styleQueueWarning('in_coda', 25_000)).toMatch(/spento/);
    expect(styleQueueWarning('leggo_ghl', 90_000)).toBeNull();
    expect(styleProcesses(run())[0]).toMatchObject({
      kind: 'style',
      state: 'waiting',
      who: 'Guida di stile',
    });
    expect(styleProcesses(run({ phase: 'scrivo_guida' }))[0]?.what).toBe('sta scrivendo la guida');
    expect(styleProcesses(run({ phase: 'fatto' }))).toEqual([]);
  });
});
