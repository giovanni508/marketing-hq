import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { leggiArgomenti } from './scenario/argomenti.ts';
import { blocchiMcp } from './scenario/esecutori.ts';
import type { Rapporto } from './scenario/report.ts';
import { eseguiScenario } from './scenario/scenario.ts';

/**
 * Lo scenario del cliente immaginario in modo finto (nessun consumo), e l'involucro del modo vero provato con un
 * Claude Code di cartapesta. Il modo vero non parte mai da un test.
 */

const tmp = mkdtempSync(join(tmpdir(), 'hq-scenario-test-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('scenario del cliente immaginario (modo finto)', () => {
  let r: Rapporto;
  beforeAll(async () => {
    r = await eseguiScenario({ modo: 'finto', out: join(tmp, 'finto') });
  }, 240_000);

  it('tutte le fasi P0-P9 passano i controlli meccanici', () => {
    expect(r.controlli.filter((c) => !c.ok)).toEqual([]);
    expect(new Set(r.controlli.map((c) => c.fase))).toEqual(
      new Set(['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8']),
    );
  });

  it('ogni agente della produzione consegna bozze vere', () => {
    for (const automazione of [
      'tony-stark.pacchetto-annunci',
      'stephen-strange.landing-page',
      'stephen-strange.email-e-sequenze',
      'wanda-maximoff.piano-editoriale',
      'kara-danvers.trend-concept-reel',
      'bruce-wayne.analisi-gap-opportunita',
      'bruce-banner.report-mensile-kpi',
      'giovanni.montaggio-email',
      'oliver-queen.pausa-annunci-sotto-soglia',
    ]) {
      const run =
        r.run.find((x) => x.fase === 'P4' && x.automazione === automazione) ??
        r.run.find((x) => x.automazione === automazione);
      expect(run?.bozze.length, automazione).toBeGreaterThan(0);
    }
  });

  it('scrive il rapporto e le pagine da aprire', () => {
    const out = join(tmp, 'finto');
    expect(readFileSync(join(out, 'rapporto.md'), 'utf8')).toContain('## Run');
    const indice = readFileSync(join(out, 'da-aprire', 'index.html'), 'utf8');
    expect(indice).toMatch(/Landing/);
    expect(indice).toMatch(/Email/);
  });
});

describe('argomenti da riga di comando', () => {
  it('il modo reale parte solo con la conferma del consumo', () => {
    expect(() => leggiArgomenti(['--modo', 'reale'])).toThrow(/confermo-consumo/);
    expect(leggiArgomenti(['--modo', 'reale', '--confermo-consumo', '--fasi', 'p1,P0'])).toEqual({
      modo: 'reale',
      fasi: ['P0', 'P1'],
      out: null,
    });
    expect(() => leggiArgomenti(['--fasi', 'P12'])).toThrow(/sconosciute/);
    expect(leggiArgomenti([]).modo).toBe('finto');
  });
});

describe('involucro di Claude Code (modo reale)', () => {
  const involucro = fileURLToPath(new URL('./scenario/claude-sandbox.mjs', import.meta.url));
  const finto = join(tmp, 'claude-finto.mjs');
  beforeAll(() => {
    // stampa gli argomenti ricevuti e la riga di avvio con i server MCP chiesti dall'ambiente
    writeFileSync(
      finto,
      `const servers = (process.env.SERVER_VISTI ?? '').split(',').filter(Boolean);
if (process.argv.includes('--version')) console.log('2.1.355 (Claude Code)');
else {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', mcp_servers: servers.map((name) => ({ name })), tools: ['Read'] }));
  console.log(JSON.stringify({ type: 'result', result: process.argv.slice(2).join(' ') }));
}
`,
    );
  });

  const lancia = (args: string[], servers = '') => {
    const registro = join(tmp, `mcp-${Math.random().toString(36).slice(2)}.jsonl`);
    const r = spawnSync(process.execPath, [involucro, ...args], {
      encoding: 'utf8',
      input: 'prompt',
      env: {
        ...process.env,
        HQ_SCENARIO_CLAUDE_BIN: finto,
        HQ_SCENARIO_MCP_LOG: registro,
        SERVER_VISTI: servers,
      },
    });
    return { ...r, registro };
  };

  it('aggiunge --strict-mcp-config e registra che la CLI non vede server', () => {
    const r = lancia(['-p', '--model', 'haiku']);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('--strict-mcp-config');
    expect(existsSync(r.registro)).toBe(true);
    expect(blocchiMcp(r.registro)).toEqual([]);
  });

  it('con un server vero visibile si ferma prima di inoltrare qualsiasi cosa', () => {
    const r = lancia(['-p'], 'claude.ai Gmail');
    expect(r.status).not.toBe(0);
    expect(r.stdout).toBe('');
    expect(blocchiMcp(r.registro)[0]).toContain('claude.ai Gmail');
  });

  it('`claude mcp list` non arriva al CLI; la versione passa com’è', () => {
    expect(lancia(['mcp', 'list']).stdout).toBe('');
    expect(
      execFileSync(process.execPath, [involucro, '--version'], {
        encoding: 'utf8',
        env: { ...process.env, HQ_SCENARIO_CLAUDE_BIN: finto, HQ_SCENARIO_MCP_LOG: join(tmp, 'v.jsonl') },
      }),
    ).toContain('2.1.355');
  });
});

describe('modo reale provato con il Claude di cartapesta', () => {
  it('se la CLI vede un server MCP vero lo scenario si ferma e lo dice', async () => {
    const bin = join(tmp, 'claude-con-connettori.mjs');
    writeFileSync(
      bin,
      `if (process.argv.includes('--version')) console.log('2.1.355 (Claude Code)');
else if (process.argv.includes('plugin')) console.log('[]');
else console.log(JSON.stringify({ type: 'system', subtype: 'init', mcp_servers: [{ name: 'claude.ai Gmail' }], tools: [] }));
`,
    );
    const r = await eseguiScenario({
      modo: 'reale',
      claudeBin: bin,
      fasi: ['P0', 'P1'],
      out: join(tmp, 'reale'),
    });
    expect(r.versioneCli).toBe('2.1.355');
    const falliti = r.controlli.filter((c) => !c.ok).map((c) => `${c.id}: ${c.dettaglio}`);
    expect(falliti.join('\n')).toContain('claude.ai Gmail');
  }, 120_000);
});
