import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Controllo } from './controlli.ts';

export interface RunDelRapporto {
  fase: string;
  agente: string;
  automazione: string;
  esito: string;
  stato: string;
  tentativi: number;
  secondi: number | null;
  tokenInput: number;
  tokenOutput: number;
  fonti: string[];
  bozze: string[];
  file: string[];
  errore: string | null;
  /** Il giudizio di ogni tentativo: criteri bocciati e voti. */
  giudizi: string[];
  /** Cosa ha chiesto alla persona: una run che chiede si è fermata lì. */
  domande: string[];
  avvisi: string[];
}

export interface Rapporto {
  modo: 'finto' | 'reale';
  data: string;
  fasi: string[];
  versioneCli: string | null;
  run: RunDelRapporto[];
  controlli: Array<Controllo & { fase: string }>;
  /** Cose che il modo scelto non prova davvero. */
  limiti: string[];
}

export interface DaAprire {
  nome: string;
  contenuto: string;
}

const cella = (s: string) => s.replaceAll('|', '/').replace(/\s+/g, ' ');

export function rapportoInMarkdown(r: Rapporto): string {
  const falliti = r.controlli.filter((c) => !c.ok);
  return [
    `# Scenario del cliente immaginario (${r.modo}, ${r.data})`,
    `Fasi: ${r.fasi.join(', ')}. Claude Code: ${r.versioneCli ?? 'finto'}. Controlli: ${r.controlli.length - falliti.length} superati, ${falliti.length} falliti.`,
    '## Controlli falliti',
    falliti.length ? falliti.map((c) => `- [${c.fase}] ${c.id}: ${c.dettaglio}`).join('\n') : 'Nessuno.',
    '## Run',
    [
      '| Fase | Agente | Automazione | Esito | Tentativi | Secondi | Token in/out | Fonti | Bozze | File |',
      '|---|---|---|---|---|---|---|---|---|---|',
      ...r.run.map(
        (x) =>
          `| ${x.fase} | ${x.agente} | ${x.automazione} | ${cella(x.errore ? `${x.esito}: ${x.errore.slice(0, 120)}` : x.esito)} | ${x.tentativi} | ${x.secondi ?? '-'} | ${x.tokenInput}/${x.tokenOutput} | ${x.fonti.length} | ${x.bozze.length} | ${x.file.length} |`,
      ),
    ].join('\n'),
    '## Giudizi per tentativo',
    r.run
      .flatMap((x) => x.giudizi.map((g) => `- [${x.fase}] ${x.agente} ${x.automazione}: ${g}`))
      .join('\n') || 'Nessuno.',
    '## Domande e avvisi',
    r.run
      .flatMap((x) =>
        [...x.domande.map((d) => `chiede: ${d}`), ...x.avvisi.map((d) => `avvisa: ${d}`)].map(
          (d) => `- [${x.fase}] ${x.agente} ${x.automazione} ${cella(d)}`,
        ),
      )
      .join('\n') || 'Nessuno.',
    '## Tutti i controlli',
    r.controlli.map((c) => `- ${c.ok ? 'ok' : 'NO'} [${c.fase}] ${c.id}: ${c.dettaglio}`).join('\n'),
    '## Cosa questo giro non prova',
    r.limiti.map((l) => `- ${l}`).join('\n'),
  ].join('\n\n');
}

/** `rapporto.json`, `rapporto.md` e `da-aprire/` (pagine ed email in HTML, con un indice). */
export function scriviRapporto(out: string, r: Rapporto, pagine: readonly DaAprire[]): void {
  const cartella = join(out, 'da-aprire');
  mkdirSync(cartella, { recursive: true });
  const nomi = pagine.map((p, i) => {
    const nome = `${String(i + 1).padStart(2, '0')}-${p.nome.replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 80)}`;
    const file = nome.endsWith('.html') ? nome : `${nome}.html`;
    writeFileSync(join(cartella, file), p.contenuto, 'utf8');
    return file;
  });
  writeFileSync(
    join(cartella, 'index.html'),
    `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Pagine ed email</title></head><body><ul>${nomi.map((n) => `<li><a href="${encodeURIComponent(n)}">${n}</a></li>`).join('')}</ul></body></html>`,
    'utf8',
  );
  writeFileSync(join(out, 'rapporto.json'), JSON.stringify(r, null, 2), 'utf8');
  writeFileSync(join(out, 'rapporto.md'), rapportoInMarkdown(r), 'utf8');
}
