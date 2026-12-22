import type { JsonValue } from '../contracts/common.ts';
import type { RunEvent } from '../contracts/run.ts';
import { liveText, readLiveDelivery } from './live-delivery.ts';

/**
 * Avanzamento vero di una run dai suoi eventi (Caverna, decisione 504): la fase in cui è e l'ultima frase dell'agente.
 * Niente calcoli sul tempo, mai input degli strumenti né risultati.
 */
export interface RunStationStatus {
  progress: number;
  message: string;
}

const obj = (v: JsonValue): Record<string, JsonValue> =>
  v && typeof v === 'object' && !Array.isArray(v) ? v : {};

/** Ultima frase della prosa di un blocco di testo (mai il JSON della consegna o del revisore). */
function lastSentence(block: string): string {
  const prose = readLiveDelivery(block).text;
  const sentences = prose.split(/(?<=[.!?…])\s+/).filter(Boolean);
  return liveText(sentences.at(-1) ?? '', 90);
}

export function runStationStatus(
  events: ReadonlyArray<Pick<RunEvent, 'kind' | 'message' | 'data'>>,
): RunStationStatus {
  let progress = 0.05;
  let message = 'Preparo il lavoro…';
  let reviewing = false;
  const reach = (p: number) => {
    progress = Math.max(progress, p);
  };
  for (const e of events) {
    if (e.kind === 'phase') {
      const phase = obj(e.data).phase;
      const done = e.message.endsWith(': completata');
      reviewing = phase === 'critique' && !done;
      if (phase === 'light') {
        reach(done ? 0.15 : 0.1);
        message = 'Sto riassumendo i materiali…';
      } else if (phase === 'critique') {
        reach(done ? 0.85 : 0.65);
        message = 'Rileggo la bozza con la rubrica…';
      } else {
        const again = /^(Revisione|Correzione)/.test(e.message);
        reach(done ? 0.55 : 0.2);
        message = again ? 'Sto correggendo la bozza…' : 'Sto scrivendo la bozza…';
      }
    } else if (e.kind === 'text' && !reviewing) {
      const said = lastSentence(e.message);
      if (said) message = said;
    } else if (e.kind === 'score' && obj(e.data).passed === true) {
      reach(0.9);
      message = 'Preparo la consegna…';
    }
  }
  return { progress, message };
}
