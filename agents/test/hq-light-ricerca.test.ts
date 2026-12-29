import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RESEARCH_FIELDS } from '../../packages/core/src/contracts/client-research.ts';
import { ghlResearchCalls } from '../../packages/core/src/research/ghl.ts';
import { RESEARCH_FIELD_LABEL } from '../../packages/core/src/research/review.ts';
import { type MonthSavings, SENIOR_SALARIES, salaryOf } from '../../packages/core/src/team/salaries.ts';
import { CAMPI_POST } from '../../scripts/hq-light/genera.ts';
import type { DatiGuardia } from '../../scripts/hq-light/guardia.ts';

/** Cronologia, ricerca attiva di un cliente e risparmio del mese nella light (decisioni 581-583), sui file generati. */
const LIGHT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'hq-light');
const HOOK = join(LIGHT, '.claude', 'hooks');
const LOCATION = 'LocDemoPalestra00001';
const leggi = (f: string) => readFileSync(join(LIGHT, f), 'utf8');

let guardia: {
  decidi(
    evento: unknown,
    dati?: unknown,
    ambiente?: object,
  ): { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } } | null;
  AMBIENTE: object;
  DATI: DatiGuardia;
};
let conto: {
  risparmio(cartella: string, mese: string, oggi: string): MonthSavings;
  racconta(r: MonthSavings, oggi: string): string;
  consegna(testo: string): boolean;
};
let cartella = '';
const temporanee: string[] = [];
const scrivi = (f: string, testo: string) => {
  mkdirSync(dirname(join(cartella, f)), { recursive: true });
  writeFileSync(join(cartella, f), testo);
};

beforeAll(async () => {
  guardia = await import(pathToFileURL(join(HOOK, 'guardia.mjs')).href);
  conto = await import(pathToFileURL(join(LIGHT, 'risparmio.mjs')).href);
});
beforeEach(() => {
  cartella = mkdtempSync(join(tmpdir(), 'hq-ricerca-'));
  temporanee.push(cartella);
  scrivi('clienti/palestra/scheda.md', `- ${guardia.DATI.ghl.campoScheda}: Palestra Demo (${LOCATION})\n`);
});
afterAll(() => {
  for (const d of temporanee) rmSync(d, { recursive: true, force: true });
});

const ghl = (input: object, agente?: string, riduce = true) =>
  guardia.decidi(
    {
      tool_name: 'mcp__claude_ai_GHL__execute_operation',
      tool_input: input,
      agent_type: agente,
      cwd: cartella,
    },
    guardia.DATI,
    { ...guardia.AMBIENTE, riduce: () => riduce },
  )?.hookSpecificOutput;

/** Le chiamate come le legge la Regia nel file delle regole. */
const chiamate = (location: string) =>
  [...leggi('squadra/ricerca-cliente.md').matchAll(/^\{"operationId".*$/gm)].map(
    (m) => JSON.parse(m[0].replaceAll('<Location>', location)) as { operationId: string },
  );

describe('ricerca di un cliente', () => {
  it('cerca le stesse voci della web, e chiede se è giusto prima di scrivere', () => {
    const regole = leggi('squadra/ricerca-cliente.md');
    for (const f of RESEARCH_FIELDS) expect(regole, f).toContain(`- ${RESEARCH_FIELD_LABEL[f]}`);
    expect(regole).toMatch(/nella scheda va solo dopo che il Capo ha detto che è giusto/);
    expect(regole).toMatch(/Più aziende con lo stesso nome:\*\* non scegliere tu/);
    const claude = leggi('CLAUDE.md');
    expect(claude).toMatch(/\*\*Prima cerca tu\*\*, con le regole di `squadra\/ricerca-cliente\.md`/);
    expect(claude).toMatch(/un solo messaggio/);
  });

  it('le letture di GoHighLevel sono quelle della web e la guardia le lascia fare alla Regia', () => {
    const scritte = chiamate(LOCATION);
    expect(scritte).toEqual(ghlResearchCalls(LOCATION).filter((c) => c.operationId !== 'get-location'));
    for (const c of scritte) expect(ghl(c)?.permissionDecision, c.operationId).toBe('allow');
  });

  it('contatti e trattative si contano solo per un cliente della light, e mai senza il pezzo che riduce', () => {
    const conteggi = (loc: string) =>
      chiamate(loc).filter((c) => guardia.DATI.ghl.conteggi.includes(c.operationId));
    expect(conteggi(LOCATION).map((c) => c.operationId)).toEqual([
      'count-contacts',
      'search-opportunity',
      'search-opportunity',
    ]);
    for (const c of conteggi('AltraLocation0000001')) expect(ghl(c)?.permissionDecision).toBe('deny');
    for (const c of conteggi(LOCATION)) {
      expect(ghl(c, undefined, false)?.permissionDecisionReason).toMatch(/chiudere e riaprire Claude Code/);
      expect(ghl(c, 'bruno')?.permissionDecision).toBe('deny');
    }
    // il resto dei dati di persone alla Regia resta chiuso
    const persone = { operationId: 'search-contacts-advanced', locationId: LOCATION };
    expect(ghl(persone)?.permissionDecision).toBe('deny');
  });

  it('alla Regia arrivano nomi, stato e totali; a un agente la risposta di sempre', () => {
    const riduci = (operationId: string, dati: object, agent_type?: string) => {
      const r = spawnSync(process.execPath, [join(HOOK, 'letture-ghl.mjs')], {
        encoding: 'utf8',
        input: JSON.stringify({
          agent_type,
          tool_input: { operationId, locationId: LOCATION },
          tool_response: [{ type: 'text', text: JSON.stringify(dati) }],
        }),
      });
      return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.updatedMCPToolOutput[0].text : null;
    };
    const trattative = {
      opportunities: [{ id: 'o1', name: 'Anna Prova', status: 'open', monetaryValue: 900 }],
      meta: { total: 35 },
    };
    expect(JSON.parse(riduci('search-opportunity', trattative)).data).toEqual({ meta: { total: 35 } });
    expect(JSON.parse(riduci('search-opportunity', trattative, 'gus')).data.opportunities).toHaveLength(1);
    const funnel = { funnels: [{ name: 'Open day', steps: [{ pages: ['x'] }] }], count: 1 };
    expect(JSON.parse(riduci('getFunnels', funnel)).data).toEqual({
      funnels: [{ name: 'Open day' }],
      count: 1,
    });
    expect(riduci('getFunnels', funnel, 'bruno')).toBeNull();
    // serve intera per cercare gli utenti dell'azienda
    const luogo = { location: { id: LOCATION, companyId: 'azienda1', name: 'Palestra' } };
    expect(JSON.parse(riduci('get-location', luogo)).data.location.companyId).toBe('azienda1');
  });
});

describe('piano editoriale', () => {
  it('la Regia lo mostra con date e stato, dai file veri', () => {
    const claude = leggi('CLAUDE.md');
    expect(claude).toMatch(/\*\*«piano di <cliente>»\*\*/);
    expect(claude).toMatch(/`registro\/post-social\.md`\. Mostra una tabella/);
    expect(claude).toMatch(/Non inventare date\./);
    expect(leggi('squadra/tutorial.md')).toMatch(/«piano di <cliente>»/);
  });

  // decisione 588: come la pagina «Piani» della web
  it('senza cliente mostra il mese di tutti insieme, con in alto chi aspetta il Capo', () => {
    const claude = leggi('CLAUDE.md').replace(/\s+/g, ' ');
    expect(claude).toMatch(/\*\*«piani»\*\* \(o «PED», «piano» senza cliente/);
    expect(claude).toMatch(/in alto chi aspetta lui, in fondo chi non ha un piano/);
    expect(claude).toMatch(
      /una tabella sola con le uscite di tutti in ordine di data: giorno e ora, cliente/,
    );
    expect(leggi('squadra/tutorial.md')).toMatch(/per tutti i clienti insieme, «piani»/);
  });

  // decisione 589: come la riga degli account e «Collega Instagram» della web
  it('dice su quale Instagram escono i post, e se manca lo collega la Regia', () => {
    const claude = leggi('CLAUDE.md').replace(/\s+/g, ' ');
    expect(claude).toContain(`su quale Instagram escono (riga «${CAMPI_POST.instagram}» della scheda;`);
    expect(claude).toMatch(/se è vuota «Instagram da collegare»\)/);
    expect(claude).toMatch(/\*\*«collega Instagram di <cliente>»\*\*/);
    expect(claude).toMatch(/«Add Socials», «Instagram», «Direct Instagram Integration»/);
    expect(claude).toMatch(/Non chiedere mai password o codici\./);
    // la riga che si legge è davvero nella scheda
    expect(leggi('clienti/_esempio/scheda.md')).toContain(`- ${CAMPI_POST.instagram}:`);
  });

  // decisione 585: nella light non c'è un orologio, chi è senza piano lo cerca la Regia
  it('ogni cliente ha il suo, senza chiederlo: la Regia cerca chi ne è senza e lo passa a Sole', () => {
    const claude = leggi('CLAUDE.md');
    const da = claude.indexOf('\n## Un piano per ogni cliente\n');
    const regola = claude.slice(da, claude.indexOf('\n## ', da + 5)).replace(/\s+/g, ' ');
    expect(da).toBeGreaterThan(0);
    expect(regola).toMatch(/Dal giorno 20 in poi, il prossimo\./);
    expect(regola).toMatch(/passa subito il compito a Sole, un cliente alla volta/);
    expect(regola).toMatch(/Non chiedere il permesso: è una bozza, e la approva lui\./);
    expect(regola).toMatch(/L'account Meta per scrivere il piano non serve\./);
    // del solo nome non si inventa niente, e un piano rifiutato non torna da solo
    expect(regola).toMatch(/c'è solo il nome: niente piano inventato/);
    expect(regola).toMatch(/rifiutato, annullato, non riuscito o eliminato dal Capo/);
    expect(regola).toMatch(/«Piani automatici: no»/);
    // la richiamano l'avvio, l'onboarding e «piano di <cliente>»
    expect(claude.match(/"Un piano per ogni cliente"/g)?.length).toBe(3);
  });

  it('le voci che bastano per scriverlo sono nella scheda del cliente', () => {
    const scheda = leggi('clienti/_esempio/scheda.md');
    for (const voce of [
      'Settore',
      'Cosa vende',
      'Servizi',
      'Listino',
      'Tono di voce',
      'Offerte in corso',
      'Sito web',
    ])
      expect(scheda).toMatch(new RegExp(`^- ${voce}`, 'm'));
  });

  it('Sole non aspetta più una data fissa', () => {
    for (const file of ['.claude/agents/sole.md', 'squadra/chi-fa-cosa.md'])
      expect(leggi(file)).not.toMatch(/Il 24 del mese|Ultima settimana del mese/);
  });
});

describe('cronologia', () => {
  it('la Regia la racconta dal registro, senza inventare', () => {
    const claude = leggi('CLAUDE.md');
    expect(claude).toMatch(/\*\*«cronologia»\*\*/);
    expect(claude).toMatch(/`registro\/AAAA-MM-GG\.md` degli ultimi 7/);
    expect(leggi('registro/LEGGIMI.md')).toMatch(/ora, nome dell'agente, cliente, cosa/);
    expect(leggi('squadra/tutorial.md')).toMatch(/«cronologia»/);
  });
});

describe('ogni lavoro a chi lo sa fare (586)', () => {
  it('la Regia dà il piano editoriale sempre a Sole, anche se il Capo nomina un altro', () => {
    const claude = leggi('CLAUDE.md');
    expect(claude).toMatch(/\*\*Un lavoro va a chi lo sa fare\.\*\*/);
    expect(claude).toMatch(/\*\*Il piano editoriale lo scrive sempre Sole\*\*/);
    // la vecchia regola mandava un ordine a chi aveva lavorato per ultimo sul cliente
    expect(claude).not.toMatch(/Un ordine su un cliente senza menzioni/);
  });

  it('lo sa anche ogni agente, per quando il Capo gli scrive nella sua sessione', () => {
    for (const eroe of ['kai', 'pia', 'zeno', 'iris', 'sole'])
      expect(leggi(`.claude/agents/${eroe}.md`), eroe).toContain(
        'Il piano editoriale di un cliente lo scrive solo Sole.',
      );
  });
});

describe('risparmio del mese', () => {
  const bozza = (campi: Record<string, string>) =>
    `---\n${Object.entries(campi)
      .map(([k, v]) => `${k}: ${v}`)
      .join('\n')}\n---\n\n# Prova\n`;

  it('le cifre sono quelle della web, con la fonte', () => {
    const testo = leggi('squadra/stipendi.md');
    expect(testo.match(/^\| (?!Eroe|\*\*)\S+ \|/gm)).toHaveLength(SENIOR_SALARIES.length);
    expect(testo).toContain('| Kai | Performance manager senior | 5.400 € |');
    expect(testo).toContain('**77.300 €**');
    expect(testo.match(/nostra stima/g)).toHaveLength(2);
    expect(testo).toMatch(/Michael Page/);
  });

  it('conta chi ha consegnato, non chi è partito, saltato o fallito', () => {
    for (const t of [
      'palestra · pacchetto annunci pronto · bozza bozze/x.md',
      'palestra · report di novembre',
      'palestra · passo 2 finito, aspetta il tuo ok',
      'palestra · post eseguito',
    ])
      expect(conto.consegna(t), t).toBe(true);
    for (const t of [
      'palestra · passo 2 partito',
      'palestra · passo 3 saltato: manca Meta',
      'palestra · fallito dopo la prima parte finita',
      'palestra · bozza non-riuscita',
      'palestra · eliminate 3 bozze',
      'palestra · fermo, ha una domanda',
    ])
      expect(conto.consegna(t), t).toBe(false);
  });

  it('legge registro, bozze e memoria, e fa il conto della web', () => {
    scrivi(
      'registro/2026-11-04.md',
      [
        '- 10:32 · Kai · palestra · pacchetto annunci pronto · bozza bozze/2026-11-04-kai-palestra-annunci.md',
        '- 11:00 · @kai · palestra · tre titoli nuovi pronti',
        '- 11:05 · Teo · palestra · ricerca partita',
        '- 11:10 · Capo · palestra · bozza approvata',
        'una riga scritta male',
      ].join('\n'),
    );
    scrivi('registro/2026-12-01.md', '- 09:00 · Iris · palestra · landing pronta\n');
    scrivi('registro/ricerche-2026-11-04.md', '- 09:00 · Lin · WebFetch · https://sito.example\n');
    // Sole ha lasciato una bozza e si è dimenticata la riga
    scrivi(
      'bozze/2026-11-10-sole-palestra-post.md',
      bozza({ stato: 'eseguita', eseguita_il: '2026-11-11 10:00', costo_stimato_eur: '1,20' }),
    );
    scrivi(
      'bozze/2026-11-12-sole-palestra-reel.md',
      bozza({ stato: 'da-approvare', eseguita_il: '', costo_stimato_eur: '9' }),
    );
    scrivi(
      'memoria/squadra.md',
      [
        '- 2026-10-01 · Zeno · Abbonamenti Claude: 100 € al mese (fonte: il Capo)',
        '- 2026-11-01 · Zeno · Abbonamenti Claude: 200 € al mese.',
        '- 2026-11-01 · Zeno · Stipendio di Kai: 6.000 € al mese',
        '- 2026-11-01 · Zeno · Stipendio di Nessuno: 9.000 € al mese',
      ].join('\n'),
    );
    const r = conto.risparmio(cartella, '2026-11', '2026-12-23');
    expect(r.people.map((p) => [p.slug, p.runs, p.monthlyEur])).toEqual([
      ['tony-stark', 2, 6000],
      ['wanda-maximoff', 2, salaryOf('wanda-maximoff')],
    ]);
    expect(r).toMatchObject({ running: false, spentEur: 1.2, claudeEur: 200, salariesEur: 9500 });
    expect(r.savedEur).toBe(9298.8);
    const testo = conto.racconta(r, '2026-12-23');
    expect(testo).toMatch(/^Risparmio di novembre 2026: 9\.298,80 €/);
    expect(testo).toContain('- Kai, Performance manager senior: 6.000 € (2 lavori)');
    // il mese in corso matura a giorni
    const ora = conto.risparmio(cartella, '2026-12', '2026-12-23');
    expect(ora.people).toMatchObject([{ slug: 'stephen-strange', earnedEur: Math.round((3800 * 23) / 31) }]);
    expect(conto.racconta(ora, '2026-12-23')).toMatch(/^Risparmio di dicembre 2026, fino al 23/);
    expect(conto.racconta(conto.risparmio(cartella, '2026-10', '2026-12-23'), '2026-12-23')).toMatch(
      /nessun lavoro consegnato/,
    );
  });

  it('dal terminale lo lancia solo la Regia, in una forma sola', () => {
    const lancia = (command: string, agent_type?: string) =>
      guardia.decidi({ tool_name: 'Bash', tool_input: { command }, agent_type, cwd: cartella })
        ?.hookSpecificOutput.permissionDecision;
    for (const c of ['node risparmio.mjs', 'node risparmio.mjs 2026-11']) {
      expect(lancia(c), c).toBe('allow');
      expect(lancia(c, 'kai'), c).toBe('deny');
    }
    for (const c of ['node risparmio.mjs 2026-13', 'node risparmio.mjs; dir', 'node risparmio.mjs ../x'])
      expect(lancia(c), c).toBe('deny');
    expect(JSON.parse(leggi('.claude/settings.json')).permissions.deny).toContain('Edit(./risparmio.mjs)');
  });

  it('gira da solo, con il solo Node', () => {
    cpSync(join(LIGHT, 'risparmio.mjs'), join(cartella, 'risparmio.mjs'));
    cpSync(join(HOOK, 'salaries.mjs'), join(cartella, '.claude/hooks/salaries.mjs'), { recursive: true });
    const lancia = (...a: string[]) =>
      spawnSync(process.execPath, ['risparmio.mjs', ...a], { cwd: cartella, encoding: 'utf8' });
    expect(lancia('2026-01').stdout).toMatch(/gennaio 2026: nel registro non c'è nessun lavoro/);
    expect(lancia('2099-01').status).toBe(1);
  });
});
