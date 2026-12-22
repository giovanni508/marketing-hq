import { HQ_OUTPUT_FENCE } from '../contracts/run.ts';
import { RUN_LIVE_LIMITS, type RunLiveArtifact } from '../contracts/run-live.ts';
import { parsePartialJson } from './partial-json.ts';

/**
 * Segue il testo di una fase mentre arriva (decisione 502): separa la prosa dal blocco `json hq-output`, legge il JSON
 * man mano e ricava cosa si sta scrivendo (titolo della bozza o nome del file) e il contenuto parziale del file.
 * Funzione pura sul testo accumulato: i pezzi possono essere spezzati ovunque.
 */
export interface LiveDelivery {
  /** Testo semplice delle ultime parole di prosa. */
  text: string;
  doing: string | null;
  artifact: RunLiveArtifact | null;
}

const FENCE = `\`\`\`${HQ_OUTPUT_FENCE}`;
const FENCE_RE = new RegExp(`\`\`\`[ \\t]*${HQ_OUTPUT_FENCE.replace(' ', '[ \\t]+')}[^\\n]*\\n`);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

/** Ultime parole di una prosa, senza segni di Markdown, su una riga sola. */
export function liveText(prose: string, max: number = RUN_LIVE_LIMITS.text): string {
  const plain = prose
    .slice(-max * 4)
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(^|\n)[ \t]*(#{1,6}|>|[-*+])[ \t]+/g, '$1')
    .replace(/[*_`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= max) return plain;
  const tail = plain.slice(-(max - 1));
  const space = tail.indexOf(' ');
  return `…${space >= 0 && space < 40 ? tail.slice(space + 1) : tail}`;
}

/** Toglie dalla coda un'apertura del blocco ancora a metà (es. "```json hq"). */
function withoutPartialFence(text: string): string {
  const at = text.lastIndexOf('```');
  if (at >= 0 && FENCE.startsWith(text.slice(at))) return text.slice(0, at);
  return text.replace(/(^|\n)`{1,2}$/, '$1');
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const artifactOf = (file: Obj, complete: boolean): RunLiveArtifact | null => {
  const content = str(file.content);
  if (!content) return null;
  const title = str(file.title) || 'file';
  const format = str(file.format);
  return {
    kind: format === 'html' ? 'html' : 'testo',
    name: clip(format ? `${title}.${format}` : title, RUN_LIVE_LIMITS.artifactName),
    content: content.slice(0, RUN_LIVE_LIMITS.artifact),
    complete,
  };
};

/** Il revisore risponde con un JSON: si mostra solo la sua frase (`summary`), mai il JSON. */
function reviewerVoice(json: string): LiveDelivery {
  const v = parsePartialJson(json.slice(json.indexOf('{'))).value;
  return { text: liveText(isObj(v) ? str(v.summary) : ''), doing: null, artifact: null };
}

export function readLiveDelivery(full: string): LiveDelivery {
  const fence = FENCE_RE.exec(full);
  if (!fence) {
    const start = full.trimStart();
    if (start.startsWith('{') || start.startsWith('```json\n')) return reviewerVoice(start);
    return { text: liveText(withoutPartialFence(full)), doing: null, artifact: null };
  }
  const prose = liveText(full.slice(0, fence.index));
  const { value, open, at } = parsePartialJson(full.slice(fence.index + fence[0].length));
  const root = isObj(value) ? value : {};
  const drafts = list(root.drafts);
  const report = isObj(root.report) ? root.report : null;
  const isOpen = (path: Array<string | number>) => open !== null && path.every((p, i) => open[i] === p);

  // l'ultimo file con del contenuto: quello in scrittura, oppure l'ultimo finito
  let artifact: RunLiveArtifact | null = null;
  drafts.forEach((d, i) => {
    list(d.files).forEach((f, j) => {
      artifact = artifactOf(f, !isOpen(['drafts', i, 'files', j, 'content'])) ?? artifact;
    });
  });
  if (report) artifact = artifactOf(report, !isOpen(['report', 'content'])) ?? artifact;

  const where = open ?? at;
  let doing = 'sta preparando la consegna';
  if (where[0] === 'drafts' && typeof where[1] === 'number') {
    const draft = drafts[where[1]];
    const file = where[2] === 'files' && typeof where[3] === 'number' ? list(draft?.files)[where[3]] : null;
    const fileTitle = str(file?.title);
    const title = str(draft?.title);
    if (fileTitle) doing = `sta scrivendo il file «${fileTitle}»`;
    else if (title) doing = `sta scrivendo «${title}»`;
    else doing = 'sta scrivendo una bozza';
  } else if (where[0] === 'report') {
    const title = str(report?.title);
    doing = title ? `sta scrivendo il report «${title}»` : 'sta scrivendo il report';
  }
  return { text: prose, doing: clip(doing, RUN_LIVE_LIMITS.doing), artifact };
}
