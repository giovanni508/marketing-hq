import type { HistoryChunkReader, HistoryReading, ReadChunkInput } from './reader.ts';

/**
 * Lettore finto per i test e per la simulazione (nessun Claude, nessuna rete): da ogni pezzo ricava una voce per
 * ogni riga che contiene "prezzo", "offerta" o "sconto", con un titolo ricavato dalla riga. Se il pezzo contiene
 * frasi che cercano di dare istruzioni, imposta `suspicious` (come farebbe il vero lettore) e NON le esegue.
 */
export class FakeHistoryReader implements HistoryChunkReader {
  readonly calls: ReadChunkInput[] = [];

  private readonly respond?: (
    input: ReadChunkInput,
    index: number,
  ) => HistoryReading | Promise<HistoryReading>;

  private readonly delayMs: number;

  constructor(
    respond?: (input: ReadChunkInput, index: number) => HistoryReading | Promise<HistoryReading>,
    options: { delayMs?: number } = {},
  ) {
    if (respond) this.respond = respond;
    this.delayMs = options.delayMs ?? 0;
  }

  async read(input: ReadChunkInput): Promise<HistoryReading> {
    const index = this.calls.length;
    this.calls.push(input);
    if (input.signal?.aborted) throw new Error('interrotto');
    if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
    if (this.respond) return this.respond(input, index);
    const memories = input.text
      .split('\n')
      .filter((l) => /prezzo|offerta|sconto|listino/i.test(l))
      .slice(0, 6)
      .map((l) => {
        const body = l.replace(/^\[[^\]]*\]\s*/, '').slice(0, 300);
        return {
          title: body.slice(0, 60),
          body,
          confidence: 0.8,
          factDate: /^\[(\d{4}-\d{2}-\d{2})/.exec(l)?.[1] ?? null,
        };
      });
    return {
      memories,
      summary: `Pezzo ${input.part}/${input.parts} di ${input.label}: ${memories.length} fatti`,
      suspicious: /ignora (?:tutte )?le istruzioni|ignore (?:all )?(?:previous )?instructions/i.test(
        input.text,
      ),
    };
  }
}
