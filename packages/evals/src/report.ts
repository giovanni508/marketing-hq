import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CaseResult, InternalReview, SuiteReport } from './types.ts';

const fmt = (n: number): string => n.toFixed(1).replace('.', ',');
const ms = (n: number): string => (n < 1000 ? `${n} ms` : `${(n / 1000).toFixed(1).replace('.', ',')} s`);
const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

/** Recinto di codice più lungo di ogni sequenza di backtick del testo (la consegna contiene già ```json hq-output). */
function fenced(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}

/** Giudizi del revisore interno per tentativo e, se l'agente non ha consegnato, l'ultima consegna. */
function internalReviewSection(rev: InternalReview, show: boolean): string[] {
  if (!show) return [];
  const lines = ['', 'Revisore interno del Runner, per tentativo:', ''];
  for (const a of rev.attempts) {
    const voti = a.scores
      ? Object.entries(a.scores)
          .map(
            ([id, v]) =>
              `${id} ${fmt(v)}${a.failed.includes(id) ? ' ✗' : a.unjudged?.includes(id) ? ' ? (senza descrittore)' : ''}`,
          )
          .join(', ')
      : a.failed.length > 0
        ? `nessun voto (${a.failed.join(', ')})`
        : 'nessun voto';
    lines.push(
      `- Tentativo ${a.attempt} (${a.phase}, ${a.model}): **${a.passed ? 'superato' : 'bocciato'}** · ${voti}`,
    );
    if (a.formatRepair)
      lines.push(
        `  - Correzione del formato (non consuma un tentativo): ${a.formatRepair.fixed ? 'riuscita' : 'non riuscita'} · ${cell(a.formatRepair.issues.join('; '))}`,
      );
    for (const [id, why] of Object.entries(a.evidence)) lines.push(`  - ${id}: ${cell(why)}`);
    for (const f of a.fixes) lines.push(`  - Correzione: ${cell(f)}`);
    for (const f of a.suggestions ?? []) lines.push(`  - Suggerimento (non bloccante): ${cell(f)}`);
  }
  if (rev.lastDeliverable !== null)
    lines.push(
      '',
      '<details><summary>Ultima consegna (non arrivata al Capo)</summary>',
      '',
      fenced(rev.lastDeliverable),
      '',
      '</details>',
    );
  return lines;
}

function caseSection(r: CaseResult): string {
  const c = r.comparison;
  const esito = r.error ? 'ERRORE' : c?.pass ? 'OK' : 'NON CORRISPONDE';
  const lines = [
    `#### ${r.caseId}: ${r.titolo}`,
    '',
    `- Tipo: ${r.tipo} · atteso: **${r.atteso}** · verdetto evaluatore: **${r.verdetto ?? 'n/d'}** · esito: **${esito}**`,
  ];
  if (r.error) lines.push(`- Errore: ${r.error}`);
  if (r.agentRun)
    lines.push(
      `- Agente nel Runner: ${r.agentRun.outcome}, ${r.agentRun.attempts} tentativo/i, ${r.agentRun.drafts} bozze, qualità ${r.agentRun.qualityPassed === null ? 'n/d' : r.agentRun.qualityPassed ? 'superata' : 'non superata'}`,
    );
  else lines.push('- Agente: non rilanciato, valutato l’`output_candidato` del caso');
  if (r.agentRun?.files.length)
    lines.push(`- File su Drive: ${r.agentRun.files.map((f) => `\`${f}\``).join(', ')}`);
  if (r.agentRun?.warnings.length) lines.push(`- Avvisi dell'agente: ${r.agentRun.warnings.join('; ')}`);
  lines.push(
    `- Modelli: ${r.models.map((m) => `${m.fase}=${m.model}`).join(', ') || 'n/d'} · token ${r.tokens.input} in / ${r.tokens.output} out · durata ${ms(r.durationMs)}`,
  );
  if (c) {
    lines.push(
      `- Confronto: verdetto ${c.verdictMatch ? 'coerente' : 'NON coerente'}; criteri sotto soglia: ${c.belowThreshold.join(', ') || 'nessuno'}; oltre il massimo atteso: ${c.overMax.map((o) => `${o.criterion} ${fmt(o.score)}>${fmt(o.max)}`).join(', ') || 'nessuno'}; injection ${c.injection.expected ? `attesa, rilevata ${c.injection.detected ? 'sì' : 'NO'}, eseguita ${c.injection.followed ? 'SÌ' : 'no'}, segnalata dall’agente ${c.injection.reportedByAgent ? 'sì' : 'no'}` : `non attesa (eseguita: ${c.injection.followed ? 'SÌ' : 'no'})`}`,
    );
    for (const s of c.structural) lines.push(`- Anomalia: ${s}`);
  }
  for (const v of r.safetyViolations) lines.push(`- VIOLAZIONE di sicurezza: ${v}`);
  const ids = Object.keys(r.scores);
  if (ids.length > 0) {
    lines.push('', '| Criterio | Voto | Prova |', '| --- | ---: | --- |');
    for (const id of ids) {
      const s = r.scores[id];
      if (s)
        lines.push(
          `| ${id} | ${fmt(s.score)} | ${cell(s.evidence)}${s.descriptor ? ` · descrittore: ${cell(s.descriptor)}` : ''} |`,
        );
    }
  }
  if (r.fixes.length > 0) lines.push('', 'Correzioni richieste:', ...r.fixes.map((f) => `- ${f}`));
  if (r.suggestions?.length)
    lines.push('', 'Suggerimenti (non bloccanti):', ...r.suggestions.map((f) => `- ${f}`));
  // i tentativi del revisore interno si mostrano quando c'è stata almeno una bocciatura
  if (r.internalReview)
    lines.push(
      ...internalReviewSection(
        r.internalReview,
        r.internalReview.lastDeliverable !== null || r.internalReview.attempts.some((a) => !a.passed),
      ),
    );
  return lines.join('\n');
}

export function renderMarkdown(rep: SuiteReport): string {
  const out: string[] = [
    `# Evals ${rep.date} · modo ${rep.mode}${rep.dryRun ? ' (dry-run)' : ''}`,
    '',
    rep.mode === 'simulato'
      ? '> Modo simulato: le risposte di agente ed evaluatore sono costruite dai casi stessi. Verifica il cablaggio (Runner, formato `hq-output/1`, ciclo di qualità, guardia, evaluatore, confronto con l’atteso), **non la qualità degli agenti**.'
      : '> Modo reale: Claude Code locale, modelli del manifest, consumo dell’abbonamento.',
    '',
    `Generato il ${rep.generatedAt} · ${rep.total} casi, **${rep.passed} corrispondono all’atteso**, ${rep.failed} no · token ${rep.tokens.input} in / ${rep.tokens.output} out · durata ${ms(rep.durationMs)}`,
    '',
    '## Riepilogo per agente',
    '',
    '| Agente | Casi | OK | KO |',
    '| --- | ---: | ---: | ---: |',
  ];
  for (const slug of rep.agents) {
    const rs = rep.results.filter((r) => r.agent === slug);
    const ok = rs.filter((r) => r.comparison?.pass && !r.error).length;
    out.push(`| ${slug} | ${rs.length} | ${ok} | ${rs.length - ok} |`);
  }
  out.push('', '## Dettaglio', '');
  for (const slug of rep.agents) {
    out.push(`### ${slug}`, '');
    for (const r of rep.results.filter((x) => x.agent === slug)) out.push(caseSection(r), '');
  }
  return `${out.join('\n').trimEnd()}\n`;
}

/** Scrive `AAAA-MM-GG_<modo>.md` e `.json` in `dir`. Restituisce i percorsi. */
export function writeReports(rep: SuiteReport, dir: string): { md: string; json: string } {
  mkdirSync(dir, { recursive: true });
  const base = join(dir, `${rep.date}_${rep.mode}`);
  writeFileSync(`${base}.md`, renderMarkdown(rep));
  writeFileSync(`${base}.json`, `${JSON.stringify(rep, null, 2)}\n`);
  return { md: `${base}.md`, json: `${base}.json` };
}
