import { HQ_OUTPUT_FENCE } from '../contracts/run.ts';
import { RUN_LIVE_LIMITS, type RunLiveArtifact } from '../contracts/run-live.ts';
import { draftFileName } from '../store/draft-files.ts';
import { cutText, plainLine, publicText, wellFormed } from '../text.ts';
import { parsePartialJson } from './partial-json.ts';

/**
 * Segue il testo di una fase mentre arriva (decisione 502): separa la prosa dal blocco `json hq-output`, legge il JSON
 * man mano e ricava cosa si sta scrivendo (titolo della bozza o nome del file) e il contenuto parziale del file.
 * Funzione pura sul testo accumulato: i pezzi possono essere spezzati ovunque.
 */
export interface LiveDelivery {
  /** Testo semplice delle ultime parole di prosa, senza percorsi, indirizzi né contatti. */
  text: string;
  /** Il testo finisce nella prosa: l'ultima parola può essere a metà. */
  open: boolean;
  doing: string | null;
  artifact: RunLiveArtifact | null;
}

/** Riga che apre una consegna, come la legge `parseHqOutput` a fine fase. */
const DELIVERY_OPEN = new RegExp(`^\`\`\`[ \\t]*${HQ_OUTPUT_FENCE.replace(' ', '[ \\t]+')}$`, 'i');
/** Riga che apre un blocco qualsiasi: dopo i tre apici non ce ne sono altri. */
const BLOCK_OPEN = /^```[^`]*$/;
/** Un oggetto JSON scritto senza blocco, a inizio riga (la risposta del revisore). */
const BARE_JSON = /^[ \t]*\{\s*(?:"|$(?![\s\S]))/m;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

/**
 * Ultime parole di una prosa (già senza blocchi di codice), su una riga sola: senza segni di Markdown né ciò che non
 * deve uscire dal computer (`publicText`).
 */
export function liveText(prose: string, max: number = RUN_LIVE_LIMITS.text): string {
  const cut = prose.length > max * 4;
  // la finestra può cominciare in mezzo a un indirizzo: la prima parola, tagliata, non si tiene
  const plain = plainLine(publicText(wellFormed(cut ? prose.slice(-max * 4).replace(/^\S+/, '') : prose)));
  if (plain.length <= max) return plain;
  const tail = plain.slice(-(max - 1));
  const space = tail.indexOf(' ');
  return `…${wellFormed(space >= 0 && space < 40 ? tail.slice(space + 1) : tail)}`;
}

/**
 * Divide il testo, una riga alla volta, in prosa e blocchi recintati. Un blocco ancora aperto (o la riga che lo sta
 * aprendo) arriva fino in fondo: non è mai prosa. Una riga di consegna ne apre sempre una nuova, anche dentro un
 * blocco rimasto aperto, perché è così che la cerca `parseHqOutput`.
 */
function splitBlocks(full: string): {
  prose: string;
  deliveries: string[];
  json: string | null;
  /** Il testo finisce fuori da ogni blocco, oppure dentro il JSON del revisore (di cui si mostra la frase). */
  open: boolean;
} {
  const prose: string[] = [];
  const deliveries: string[] = [];
  let json: string | null = null;
  let from = 0;
  let open: { kind: 'consegna' | 'json' | 'altro'; body: number } | null = null;
  const close = (end: number) => {
    const body = full.slice(open?.body ?? end, end);
    if (open?.kind === 'consegna') deliveries.push(body);
    else if (open?.kind === 'json') json = body;
    open = null;
  };
  for (let at = 0; at < full.length; ) {
    const nl = full.indexOf('\n', at);
    const end = nl < 0 ? full.length : nl;
    if (full.startsWith('```', at)) {
      const line = full.slice(at, end).trimEnd();
      const delivery = DELIVERY_OPEN.test(line);
      if (open && line === '```') {
        close(at);
        from = end + 1;
      } else if (delivery || (!open && BLOCK_OPEN.test(line))) {
        if (open) close(at);
        else prose.push(full.slice(from, at));
        open = {
          kind: delivery ? 'consegna' : /^```[ \t]*json$/i.test(line) ? 'json' : 'altro',
          body: Math.min(end + 1, full.length),
        };
      }
    }
    at = end + 1;
  }
  const speaking = !open || (open as { kind: string }).kind === 'json';
  if (open) close(full.length);
  else prose.push(full.slice(from));
  return { prose: prose.join('\n'), deliveries, json, open: speaking };
}

/** Solo le parole di una risposta: senza blocchi recintati, consegne né JSON scritto senza recinto. */
export function replyProse(full: string): string {
  const { prose } = splitBlocks(full);
  const at = prose.search(BARE_JSON);
  return (at < 0 ? prose : prose.slice(0, at)).split(/```\s*json/i, 1)[0] as string;
}

const clip = (s: string, n: number): string => (s.length > n ? `${cutText(s, n - 1)}…` : s);
/** Un titolo tra virgolette dentro la frase del momento (che sta sempre nel tetto del contratto). */
const named = (title: unknown): string => {
  const t = publicText(wellFormed(str(title))).trim();
  return t ? `«${clip(t, RUN_LIVE_LIMITS.doing - 40)}»` : '';
};

const artifactOf = (file: Obj, complete: boolean): RunLiveArtifact | null => {
  const content = str(file.content);
  if (!content) return null;
  const title = wellFormed(str(file.title)) || 'file';
  const format = wellFormed(str(file.format));
  return {
    kind: format === 'html' ? 'html' : 'testo',
    name: clip(format ? draftFileName(title, format) : title, RUN_LIVE_LIMITS.artifactName),
    content: wellFormed(cutText(content, RUN_LIVE_LIMITS.artifact)),
    complete,
  };
};

/** Il revisore risponde con un JSON: si mostra solo la sua frase (`summary`), mai il JSON. */
function reviewerVoice(json: string): string {
  const v = parsePartialJson(json.slice(json.indexOf('{'))).value;
  return liveText(isObj(v) ? str(v.summary) : '');
}

/** Una consegna, anche a metà: cosa si sta scrivendo e l'ultimo file con del contenuto. */
function readDelivery(body: string): { doing: string; artifact: RunLiveArtifact | null } {
  const { value, open, at, broken } = parsePartialJson(body);
  const root = isObj(value) ? value : {};
  const drafts = list(root.drafts);
  const report = isObj(root.report) ? root.report : null;
  const inside = (where: Array<string | number>, path: Array<string | number>) =>
    path.every((p, i) => where[i] === p);
  // finito = chiuso dalla sua virgoletta, e non perché il JSON si è rotto proprio lì (virgolette non protette)
  const finished = (file: Array<string | number>) =>
    !(open && inside(open, [...file, 'content'])) && !(broken && inside(at, file));

  // l'ultimo file con del contenuto: quello in scrittura, oppure l'ultimo finito
  let artifact: RunLiveArtifact | null = null;
  drafts.forEach((d, i) => {
    list(d.files).forEach((f, j) => {
      artifact = artifactOf(f, finished(['drafts', i, 'files', j])) ?? artifact;
    });
  });
  if (report) artifact = artifactOf(report, finished(['report'])) ?? artifact;

  const where = open ?? at;
  let doing = 'sta preparando la consegna';
  if (where[0] === 'drafts' && typeof where[1] === 'number') {
    const draft = drafts[where[1]];
    const file = where[2] === 'files' && typeof where[3] === 'number' ? list(draft?.files)[where[3]] : null;
    const fileTitle = named(file?.title);
    const title = named(draft?.title);
    if (fileTitle) doing = `sta scrivendo il file ${fileTitle}`;
    else if (title) doing = `sta scrivendo ${title}`;
    else doing = 'sta scrivendo una bozza';
  } else if (where[0] === 'report') doing = `sta scrivendo il report ${named(report?.title)}`.trimEnd();
  return { doing, artifact };
}

export function readLiveDelivery(full: string): LiveDelivery {
  const { prose, deliveries, json, open } = splitBlocks(full);
  const last = deliveries.at(-1);
  if (last === undefined) {
    const bare = json === null ? prose.search(BARE_JSON) : -1;
    const voice = json !== null ? reviewerVoice(json) : bare >= 0 ? reviewerVoice(prose.slice(bare)) : '';
    const text = voice || liveText(bare >= 0 ? prose.slice(0, bare) : prose);
    return { text, open, doing: null, artifact: null };
  }
  // con più consegne vale l'ultima; finché non ha un file, resta quello di prima
  const read = readDelivery(last);
  let artifact = read.artifact;
  for (let i = deliveries.length - 2; i >= 0 && !artifact; i--)
    artifact = readDelivery(deliveries[i] as string).artifact;
  return { text: liveText(prose), open, doing: read.doing, artifact };
}
