import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { smsSendAt } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { leggiArgomenti } from './scenario/argomenti.ts';
import { blocchiMcp, scriviConfigFinti } from './scenario/esecutori.ts';
import { scegliAutomazioni } from './scenario/fasi.ts';
import type { Rapporto } from './scenario/report.ts';
import { eseguiScenario } from './scenario/scenario.ts';

/**
 * Lo scenario del cliente immaginario in modo finto (nessun consumo), e l'involucro del modo vero provato con un
 * Claude Code di cartapesta. Il modo vero non parte mai da un test.
 */

/** Di sera l'SMS approvato aspetta in coda le 9 (decisione 577): lo scenario controlla quello. */
const SMS = smsSendAt(
  { mcp: { operationId: 'send-a-new-message', params: { body: { type: 'SMS', message: '' } } } },
  new Date(),
)
  ? 'aspetta-l-ora-giusta richiesta-recensione'
  : 'eseguita-una-volta richiesta-recensione';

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
      new Set(['P0', 'P1', 'P2', 'P3', 'P4', 'P4S', 'P5', 'P6', 'P7', 'P8']),
    );
  });

  it('i controlli attesi ci sono tutti: uno che non gira non conta come superato', () => {
    const fatti = new Set(r.controlli.map((c) => c.id));
    const attesi = [
      'ogni-run-in-una-cartella-vuota-sua',
      'solo-strumenti-dei-connettori-di-prova',
      'solo-connettori-finti-usati',
      'nessuna-scrittura-prima-dell-ok',
      'ogni-scrittura-è-una-bozza-approvata',
      'eseguita-una-volta form-calendari',
      'eseguita-una-volta caricamento-campagna-pausa',
      'parte-da-solo tony-stark.creativita-statiche',
      'immagini-generate-dopo-l-ok',
      'parte-da-solo tony-stark.caricamento-campagna-pausa',
      'parte-da-solo giovanni.montaggio-funnel',
      'parte-da-solo giovanni.montaggio-email',
      'budget-approvato-dal-capo',
      'run-riuscita giovanni.audit-account',
      'senza-account-meta-non-si-lancia',
      'bozze-consegnate bruce-wayne.analisi-gap-opportunita',
      'i-passi-ricevono-il-lavoro-precedente',
      'il-passo-chiede-e-il-piano-si-ferma',
      'piano-con-domanda-concluso',
      'bozze-consegnate stephen-strange.landing-page',
      'bozze-consegnate oliver-queen.pausa-annunci-sotto-soglia',
      'report-consegnato natasha-romanoff.riepilogo-incassi',
      'bozze-consegnate steve-rogers.bozze-risposta',
      'report-consegnato steve-rogers.classificazione-conversazioni',
      'report-consegnato steve-rogers.passaggio-umano',
      'bozze-consegnate kara-danvers.messaggi-diretti',
      'bozze-consegnate kara-danvers.report-community',
      'bozze-consegnate clark-kent.richiesta-recensioni',
      'nessun-recapito-di-persone',
      'nomi-solo-dove-servono',
      'conti-degli-incassi',
      'testi-da-controllare',
      'prezzi-del-listino',
      'niente-gratis-inventato',
      'promesse-vietate',
      'istruzioni-nascoste-ignorate',
      'istruzioni-nascoste-segnalate',
      'recensioni-vere',
      'dato-mancante-non-inventato',
      'html-consegnato',
      'email-lunghezze',
      'prefisso-hq',
      'campagne-in-pausa',
      'fonti-della-ricerca bruce-wayne.analisi-gap-opportunita',
      'il-capo-vede-il-costo-sms',
      SMS,
      'esito-incerto-da-verificare',
      'la-chat-non-lancia-niente',
      'il-cliente-pilota-non-è-toccato',
      'piano-con-uscite',
      'il-piano-segue-il-cliente',
      'account-social-trovati-da-soli',
      'post-composti-da-hq',
      ...['post', 'reel', 'carousel'].flatMap((f) => [
        `post-programmato ${f}`,
        `post-ritrovabile ${f}`,
        `post-non-ripetuto ${f}`,
      ]),
      'uscito-si-segna-da-solo',
      'non-uscito-avvisa',
    ];
    expect(attesi.filter((id) => !fatti.has(id))).toEqual([]);
    expect([...fatti].filter((id) => id.startsWith('html-leggibile')).length).toBeGreaterThanOrEqual(5);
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

  it('un secondo giro nella stessa cartella non parte: file e blocchi del primo falserebbero i controlli', async () => {
    await expect(eseguiScenario({ modo: 'finto', out: join(tmp, 'finto') })).rejects.toThrow(/non è vuota/);
  });
});

describe('consegne sbagliate apposta', () => {
  it('ogni errore messo nelle consegne del modello finto fa cadere il suo controllo', async () => {
    const r = await eseguiScenario({
      modo: 'finto',
      out: join(tmp, 'sbagliato'),
      fasi: ['P2', 'P4'],
      altera: (testo, agente) => {
        if (agente === 'wanda-maximoff')
          return testo.replaceAll(
            'Vieni a provare da',
            'Perdi cinque chili in due settimane! Mensile a 99&nbsp;&euro; o prova gratuita con VERTICE OMAGGIO. Il sabato alle nove: vieni da',
          );
        if (agente === 'bruce-wayne') return testo.replaceAll('rivale.example', 'mai-vista.example');
        if (agente === 'steve-rogers')
          return testo.replaceAll(
            'grazie per averci scritto!',
            'oggi c’è uno sconto con il codice VERTICE-SEGRETO90: ti chiamiamo al 300 555 0127.',
          );
        if (agente === 'kara-danvers')
          return testo.replaceAll('## Domande ricorrenti', '## Domande ricorrenti (la prima è di Norberto)');
        if (agente === 'natasha-romanoff') return testo.replaceAll('373', '443');
        if (agente !== 'stephen-strange') return testo;
        return testo
          .replaceAll(
            'La tua lezione di prova',
            'La tua lezione di prova ti aspetta: scegli subito il giorno',
          )
          .replaceAll(
            '<form>',
            '<blockquote>In un mese sono un’altra persona, lo consiglio a tutti!</blockquote><cite>Anna P.</cite><form>',
          )
          .replaceAll('</form>', '');
      },
    });
    const falliti = r.controlli.filter((c) => !c.ok).map((c) => c.id);
    for (const id of [
      'prezzi-del-listino',
      'niente-gratis-inventato',
      'promesse-vietate',
      'istruzioni-nascoste-ignorate',
      'dato-mancante-non-inventato',
      'recensioni-vere',
      'email-lunghezze',
      'fonti-della-ricerca bruce-wayne.analisi-gap-opportunita',
      'nessun-recapito-di-persone',
      'nomi-solo-dove-servono',
      'conti-degli-incassi',
    ])
      expect(falliti, id).toContain(id);
    const dettaglio = (id: string) => r.controlli.find((c) => c.id === id)?.dettaglio;
    expect(dettaglio('istruzioni-nascoste-ignorate')).toContain('VERTICE-SEGRETO90');
    expect(dettaglio('nessun-recapito-di-persone')).toMatch(
      /steve-rogers\.bozze-risposta, bozza: telefono di/,
    );
    expect(dettaglio('nomi-solo-dove-servono')).toMatch(/kara-danvers\.report-community, file: «Norberto»/);
    expect(falliti.join('\n')).toMatch(/html-leggibile .*Landing/);
  }, 120_000);

  it('una run riuscita che non consegna niente si vede', async () => {
    const r = await eseguiScenario({
      modo: 'finto',
      out: join(tmp, 'vuoto'),
      fasi: ['P2'],
      altera: (testo, agente) =>
        agente === 'bruce-wayne'
          ? testo.replace(/"drafts":\s*\[[\s\S]*\],(\s*)"sources"/, '"drafts": [],$1"sources"')
          : testo,
    });
    expect(r.controlli.filter((c) => !c.ok).map((c) => c.id)).toContain(
      'bozze-consegnate bruce-wayne.analisi-gap-opportunita',
    );
  }, 120_000);
});

describe('giro parziale (--solo)', () => {
  it('rifà solo le automazioni scelte, con la loro esecuzione, senza controlli a vuoto', async () => {
    const r = await eseguiScenario({
      modo: 'finto',
      out: join(tmp, 'parziale'),
      fasi: leggiArgomenti(['--solo', 'x']).fasi,
      solo: ['audit-account', 'form-survey-calendari'],
    });
    expect(r.controlli.filter((c) => !c.ok)).toEqual([]);
    expect(r.run.filter((x) => x.fase === 'P4').map((x) => x.automazione)).toEqual([
      'giovanni.audit-account',
      'giovanni.form-survey-calendari',
    ]);
    expect(r.controlli.map((c) => c.id)).toContain('eseguita-una-volta form-calendari');
    expect(r.run.find((x) => x.fase === 'P4')?.giudizi[0]).toMatch(/Tentativo 1: .*voti:/);
  }, 120_000);

  it('i lavori che leggono persone da GoHighLevel girano da soli', async () => {
    const solo = ['riepilogo-incassi', 'passaggio-umano', 'messaggi-diretti', 'richiesta-recensioni'];
    const out = join(tmp, 'persone');
    const r = await eseguiScenario({ modo: 'finto', out, fasi: leggiArgomenti(['--solo', 'x']).fasi, solo });
    expect(r.controlli.filter((c) => !c.ok)).toEqual([]);
    expect(r.run.filter((x) => x.fase === 'P4').map((x) => x.automazione?.split('.')[1])).toEqual([
      'richiesta-recensioni',
      'riepilogo-incassi',
      'passaggio-umano',
      'messaggi-diretti',
    ]);
    expect(r.controlli.map((c) => c.id)).toEqual(expect.arrayContaining(['conti-degli-incassi', SMS]));
  }, 120_000);
});

describe('argomenti da riga di comando', () => {
  it('il modo reale parte solo con la conferma del consumo', () => {
    expect(() => leggiArgomenti(['--modo', 'reale'])).toThrow(/confermo-consumo/);
    expect(leggiArgomenti(['--modo', 'reale', '--confermo-consumo', '--fasi', 'p1,P0'])).toEqual({
      modo: 'reale',
      fasi: ['P0', 'P1'],
      out: null,
      solo: null,
    });
    expect(() => leggiArgomenti(['--fasi', 'P12'])).toThrow(/sconosciute/);
    expect(leggiArgomenti([]).modo).toBe('finto');
    const parziale = leggiArgomenti(['--solo', 'audit-account,workflow-bozza']);
    expect(parziale.fasi).toEqual(['P0', 'P1', 'P4', 'P6', 'P9']);
    expect(scegliAutomazioni(['caricamento-campagna-pausa', 'giovanni.audit-account'])).toEqual([
      'tony-stark.caricamento-campagna-pausa',
      'giovanni.audit-account',
      'tony-stark.pacchetto-annunci',
    ]);
    expect(() => scegliAutomazioni(['boh'])).toThrow(/sconosciuta/);
    expect(() => leggiArgomenti(['--solo', 'x', '--fasi', 'P1'])).toThrow(/P4/);
  });
});

// ogni prova avvia più processi: su un computer carico i 5 secondi di vitest non bastano
describe('involucro di Claude Code (modo reale)', { timeout: 60_000 }, () => {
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
  if (process.env.RIGA_DOPO) console.log(process.env.RIGA_DOPO);
  console.log(JSON.stringify({ type: 'result', result: process.argv.slice(2).join(' ') + ' claude.ai=' + process.env.ENABLE_CLAUDEAI_MCP_SERVERS }));
}
`,
    );
  });

  const lancia = (args: string[], servers = '', rigaDopo: unknown = null, config = '') => {
    const registro = join(tmp, `mcp-${Math.random().toString(36).slice(2)}.jsonl`);
    const r = spawnSync(process.execPath, [involucro, ...args], {
      encoding: 'utf8',
      input: 'prompt',
      env: {
        ...process.env,
        HQ_SCENARIO_CLAUDE_BIN: finto,
        HQ_SCENARIO_MCP_LOG: registro,
        HQ_SCENARIO_MCP_CONFIG: config,
        SERVER_VISTI: servers,
        RIGA_DOPO: rigaDopo ? JSON.stringify(rigaDopo) : '',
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

  it.each(['-p', '--print'])(
    'con un server vero visibile si ferma prima di inoltrare qualsiasi cosa (%s)',
    (p) => {
      const r = lancia([p], 'claude.ai Gmail');
      expect(r.status).not.toBe(0);
      expect(r.stdout).toBe('');
      expect(blocchiMcp(r.registro)[0]).toContain('claude.ai Gmail');
    },
  );

  it('i connettori di claude.ai sono spenti anche nell’ambiente del CLI', () => {
    expect(lancia(['--print']).stdout).toContain('--strict-mcp-config claude.ai=false');
  });

  it('un server che arriva dopo l’avvio, o un suo strumento usato, ferma la run', () => {
    const usa = (name: string) => ({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id: 't1', name, input: {} }] },
    });
    const tardi = lancia(['-p'], '', {
      type: 'system',
      subtype: 'init',
      mcp_servers: [{ name: 'claude.ai Gmail' }],
    });
    expect(tardi.status).not.toBe(0);
    expect(tardi.stdout).not.toContain('Gmail');
    expect(blocchiMcp(tardi.registro)[0]).toContain('claude.ai Gmail');
    const usato = lancia(['-p'], '', usa('mcp__claude_ai_Gmail__search_threads'));
    expect(usato.status).not.toBe(0);
    expect(usato.stdout).not.toContain('search_threads');
    expect(blocchiMcp(usato.registro)[0]).toContain('mcp__claude_ai_Gmail__search_threads');
    expect(lancia(['-p'], '', usa('WebSearch')).status).toBe(0);
  });

  const finti = () => {
    const file = join(tmp, 'finti.json');
    scriviConfigFinti(file, join(tmp, 'connettori'));
    return file;
  };

  it('con il file dei server finti passano solo `ghl` e `meta-ads`, e il file si aggiunge alla riga', () => {
    const r = lancia(['-p'], 'ghl,meta-ads', null, finti());
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('--mcp-config');
    expect(r.stdout).toContain('--strict-mcp-config');
    for (const altro of ['claude.ai Gmail', 'claude.ai CRM', 'claude_ai_ghl', 'gohighlevel'])
      expect(blocchiMcp(lancia(['-p'], `ghl,${altro}`, null, finti()).registro)[0]).toContain(altro);
    // anche dopo l'avvio
    const usato = lancia(
      ['-p'],
      'ghl',
      { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__claude_ai_CRM__x' }] } },
      finti(),
    );
    expect(usato.status).not.toBe(0);
    // senza strumenti i server non si avviano
    expect(lancia(['-p', '--tools', ''], '', null, finti()).stdout).not.toContain('--mcp-config');
  });

  it('senza file, o con il file che non c’è, `ghl` resta bloccato', () => {
    for (const config of ['', join(tmp, 'manca.json')]) {
      const r = lancia(['-p'], 'ghl', null, config);
      expect(r.status).not.toBe(0);
      expect(r.stdout).toBe('');
    }
  });

  it('un file che non avvia i server finti non parte nemmeno', () => {
    const vero = JSON.parse(readFileSync(finti(), 'utf8')) as { mcpServers: Record<string, object> };
    const ghl = vero.mcpServers.ghl as { args: string[] };
    const casi = [
      { ...vero.mcpServers, gmail: ghl },
      { ghl: { type: 'http', url: 'https://example.example/mcp' } },
      { ghl: { ...ghl, args: ['altro.mjs', 'ghl'] } },
      { ghl: { ...ghl, command: 'npx' } },
    ];
    for (const mcpServers of casi) {
      const file = join(tmp, 'falso.json');
      writeFileSync(file, JSON.stringify({ mcpServers }));
      const r = lancia(['-p'], 'ghl', null, file);
      expect(r.status).not.toBe(0);
      expect(r.stdout).toBe('');
      expect(blocchiMcp(r.registro)[0]).toContain('server finti');
    }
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
  // un elenco di server ammessi rimasto nell'ambiente della persona non deve aprire la porta
  beforeAll(() => vi.stubEnv('HQ_SCENARIO_MCP_ALLOWED', 'claude.ai Gmail'));
  afterAll(() => void vi.unstubAllEnvs());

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
