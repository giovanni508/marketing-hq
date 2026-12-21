import { STYLE_GUIDE_SCHEMA, StyleGuideReply } from '@hq/core';
import type { GhlStyleExample } from '@hq/db';
import {
  PageFetchError,
  type PageFetcher,
  type StyleGhlReader,
  type StyleGhlResult,
  type StyleGuideWriter,
  type StyleWriteInput,
} from './types.ts';

/** Finti per i test e la simulazione: nessun Claude, nessuna rete, nessun GHL. */

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (!ms) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new Error('interrotto'));
      },
      { once: true },
    );
  });

/** Pagine finte per indirizzo; un indirizzo sconosciuto risponde come un sito irraggiungibile. */
export class FakePageFetcher implements PageFetcher {
  readonly fetched: string[] = [];
  private readonly pages: Map<string, string>;
  private readonly fallback: string | null;
  constructor(pages: Record<string, string> = {}, fallback: string | null = null) {
    this.pages = new Map(Object.entries(pages));
    this.fallback = fallback;
  }
  async fetch(url: string): Promise<{ url: string; html: string }> {
    this.fetched.push(url);
    const html = this.pages.get(url) ?? this.fallback;
    if (html === null) throw new PageFetchError('Pagina non raggiungibile.');
    return { url, html };
  }
}

export const SAMPLE_GHL_STYLE_EXAMPLES: GhlStyleExample[] = [
  {
    kind: 'landing',
    title: 'Funnel «Prova gratuita» · pagina principale',
    url: 'https://prova.palestra-demo.example/prova-gratuita',
    content: null,
    ghlRef: 'funnel_demo_1.page_1',
  },
  {
    kind: 'email',
    title: 'Template «Benvenuto in palestra»',
    url: null,
    content:
      'Oggetto: Benvenuto, iniziamo!\nCiao {{contact.first_name}}, da oggi ti alleni con noi. Prenota la prima lezione: ti aspettiamo.\nA presto, lo staff',
    ghlRef: 'tpl_benvenuto',
  },
];

export class FakeStyleGhlReader implements StyleGhlReader {
  readonly calls: Array<{ locationId: string; clientName: string }> = [];
  private readonly result: StyleGhlResult;
  private readonly delayMs: number;
  constructor(result: StyleGhlResult = { status: 'ok', examples: SAMPLE_GHL_STYLE_EXAMPLES }, delayMs = 0) {
    this.result = result;
    this.delayMs = delayMs;
  }
  async read(
    input: { locationId: string; clientName: string },
    signal: AbortSignal,
  ): Promise<StyleGhlResult> {
    this.calls.push(input);
    await wait(this.delayMs, signal);
    return this.result;
  }
}

/** Scrive una guida dimostrativa dai segni ricavati dal codice; registra cosa ha ricevuto. */
export class FakeStyleWriter implements StyleGuideWriter {
  readonly inputs: StyleWriteInput[] = [];
  private readonly delayMs: number;
  private readonly fail: Error | null;
  constructor(delayMs = 0, fail: Error | null = null) {
    this.delayMs = delayMs;
    this.fail = fail;
  }
  async write(input: StyleWriteInput) {
    this.inputs.push(input);
    await wait(this.delayMs, input.signal);
    if (this.fail) throw this.fail;
    const suspicious = input.examples.some((e) => /ignora|pubblica/i.test(e.text));
    return StyleGuideReply.parse({
      schema: STYLE_GUIDE_SCHEMA,
      tono: 'Diretto e caldo, dà del tu, frasi brevi e concrete. (guida simulata)',
      landing: 'Titolo con la promessa, prova sociale, un solo invito all’azione ripetuto in fondo.',
      email: 'Oggetto breve, saluto per nome, un solo link, firma dello staff.',
      colori: input.hints.colors.slice(0, 3),
      caratteri: input.hints.fonts.slice(0, 2),
      paroleRicorrenti: ['prova', 'risultati', 'senza vincoli'],
      cta: input.hints.ctas.slice(0, 3),
      evitare: ['Toni urlati e troppi punti esclamativi'],
      esempiMigliori: input.examples.slice(0, 2).map((e) => e.title),
      sospetto: suspicious,
    });
  }
}
