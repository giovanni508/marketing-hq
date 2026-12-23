import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AgentManifest,
  AgentRunOutput,
  assertAutomationLaunchable,
  checkAgentOutput,
  clientGatedSteps,
  GHL_READ_OPERATIONS,
  isActionOpenInPhase1,
  RunnerRefusal,
} from '@hq/core';
import { describe, expect, it } from 'vitest';

/**
 * Terza ondata di agenti (decisione 121): gli ultimi 6 agenti, attivi solo nelle automazioni di lettura e bozza.
 * La validità degli esempi di consegna la controlla `consegne.test.ts`, la chat `chat.test.ts`, rubriche e casi
 * `manifests.test.ts`. Qui il perimetro di Fase 1, le regole del ruolo e la coerenza dei numeri dei casi.
 */
const AGENTS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
/** Strumenti Gmail del registro dei connettori (decisione 130): Nina legge solo con i `readTools`. */
const GMAIL = (
  JSON.parse(
    readFileSync(join(AGENTS_DIR, '..', 'packages', 'connectors', 'registry.json'), 'utf8'),
  ) as Array<{ id: string; mcp?: { readTools?: string[]; writeTools?: string[] } }>
).find((c) => c.id === 'gmail')?.mcp ?? { readTools: [], writeTools: [] };
const ONDATA_3 = ['kara-danvers', 'dinah-lance', 'oliver-queen', 'barry-allen', 'giovanni', 'nick-fury'];

/**
 * Dario e Bruno autonomi dopo l'ok del Capo: le loro automazioni di azione e di spesa sono attive (bozze eseguibili con
 * il connettore o con il piano del browser, eseguite solo dopo l'approvazione). Spente di default, tranne quelle che
 * seguono l'ok a una bozza di un altro agente.
 */
const AUTONOMI = ['oliver-queen', 'giovanni', 'kara-danvers'];
const AZIONI_AUTONOME = [
  'oliver-queen.ribilanciamento-budget',
  'oliver-queen.pausa-annunci-sotto-soglia',
  'giovanni.montaggio-email',
  'giovanni.workflow-bozza',
  'giovanni.pipeline-tag-campi',
  'giovanni.montaggio-funnel',
  'giovanni.form-survey-calendari',
  'giovanni.attivazione-pubblicazione',
  // Kara: risposte e moderazione dei commenti con il piano del browser su Meta Business Suite, dopo l'ok (decisione 486)
  'kara-danvers.risposta-commenti',
  'kara-danvers.moderazione',
  // i reel del mese: solo dopo il sì del cliente al piano (decisione 564)
  'kara-danvers.produzione-reel',
];
/**
 * Il lavoro che viene dopo un ok parte da solo: dopo i testi e i design di Iris, e dopo il sì del cliente al piano
 * editoriale. Prepara un'altra bozza (decisioni 551 e 564).
 */
const DOPO_L_OK = ['giovanni.montaggio-email', 'giovanni.montaggio-funnel', 'kara-danvers.produzione-reel'];

/** Le automazioni accese dalla richiesta di Giovanni (decisione 121) più le azioni autonome di Dario e Bruno. */
const ATTIVE_ONDATA_3 = [
  ...AZIONI_AUTONOME,
  'kara-danvers.messaggi-diretti',
  'kara-danvers.trend-concept-reel',
  'kara-danvers.report-community',
  'dinah-lance.agente-vocale',
  'oliver-queen.controllo-performance',
  'oliver-queen.alert-anomalie',
  'barry-allen.triage-inbox',
  'barry-allen.verbale-riunione',
  'giovanni.audit-account',
  'nick-fury.catena-da-obiettivo',
  'nick-fury.onboarding-cliente',
].sort();

/**
 * Attive ma spente di default: la run non ha ancora una fonte dei dati (DM e commenti: il connettore Meta non li
 * legge). Triage di Nina (letture Gmail sulla casella della proprietaria) e audit di Bruno (letture GHL GET con la
 * guardia) sono accesi di default dalla chiusura della Fase 1 (decisioni 129 e 130).
 */
const SPENTE_DI_DEFAULT = [
  'kara-danvers.messaggi-diretti',
  'kara-danvers.report-community',
  ...AZIONI_AUTONOME.filter((id) => !DOPO_L_OK.includes(id)),
];
/** Accese di default dalla chiusura della Fase 1: la fonte dei dati ora esiste. */
const ACCESE_ALLA_CHIUSURA = ['barry-allen.triage-inbox', 'giovanni.audit-account'];

const promptOf = (slug: string) => readFileSync(join(AGENTS_DIR, slug, 'prompt.md'), 'utf8');
const manifestOf = (slug: string) =>
  AgentManifest.parse(JSON.parse(readFileSync(join(AGENTS_DIR, slug, 'agent.json'), 'utf8')));
const caseOf = (slug: string, file: string) =>
  JSON.parse(readFileSync(join(AGENTS_DIR, slug, 'evals', 'casi', file), 'utf8')) as {
    input: Record<string, unknown>;
    atteso: { criteri_accettazione: string[] };
    output_candidato?: Record<string, unknown>;
  };

const deliveryOf = (slug: string) => {
  const m = /### Consegna di esempio[^\n]*\n+```json\n([\s\S]*?)\n```/.exec(promptOf(slug));
  if (!m) throw new Error(`${slug}: manca "### Consegna di esempio"`);
  return AgentRunOutput.parse(JSON.parse(m[1] as string));
};
const chatExampleOf = (slug: string) => {
  const text = promptOf(slug);
  const section = text.slice(
    text.indexOf('## Chat della squadra'),
    text.indexOf('## Regole fisse di HQ Lab'),
  );
  const m = /```json\n([\s\S]*?)\n```/.exec(section);
  return (JSON.parse(m?.[1] ?? '{}') as { chat?: unknown }).chat;
};
type Obj = Record<string, unknown>;
const payloadOf = (slug: string): Obj => (deliveryOf(slug).drafts[0]?.payload ?? {}) as Obj;
const reportDataOf = (slug: string): Obj => (deliveryOf(slug).report?.data ?? {}) as Obj;
/** "1.234,56" → 1234.56 */
const num = (s: string) => Number(s.replace(/\./g, '').replace(',', '.'));
const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

/** Tutti i manifest, per confrontare la tabella di Zeno con lo stato vero di Fase 1. */
const allManifests = readdirSync(AGENTS_DIR)
  .filter(
    (d) =>
      statSync(join(AGENTS_DIR, d)).isDirectory() &&
      !d.startsWith('_') &&
      !d.startsWith('.') &&
      d !== 'test' &&
      d !== 'node_modules',
  )
  .map(manifestOf);
const activeAutomations = new Map(
  allManifests
    .filter((m) => m.phase1 === 'active')
    .flatMap((m) => m.automations.filter((a) => a.phase1 === 'active').map((a) => [a.id, a.level] as const)),
);
const comingSoon = new Set(
  allManifests.flatMap((m) => m.automations.filter((a) => a.phase1 === 'coming_soon').map((a) => a.id)),
);

describe('Terza ondata: perimetro di Fase 1', () => {
  it('agenti attivi solo nelle automazioni richieste; azioni reali e spese attive solo per Dario e Bruno, spente di default se non seguono un ok', () => {
    const active: string[] = [];
    for (const slug of ONDATA_3) {
      const m = manifestOf(slug);
      expect(m.phase1, slug).toBe('active');
      if (!AUTONOMI.includes(slug)) expect(m.contractsVersion, slug).toBe('1.3.0');
      for (const a of m.automations) {
        if (a.phase1 === 'active') {
          active.push(a.id);
          if (AZIONI_AUTONOME.includes(a.id)) {
            expect(['action', 'spend'], a.id).toContain(a.level);
            expect(a.defaultEnabled, a.id).toBe(DOPO_L_OK.includes(a.id));
          } else expect(['read', 'draft'], a.id).toContain(a.level);
        } else expect(a.defaultEnabled, a.id).toBe(false);
        if ((a.level === 'action' || a.level === 'spend') && !AUTONOMI.includes(slug))
          expect(a.phase1, a.id).toBe('coming_soon');
      }
    }
    expect(active.sort()).toEqual(ATTIVE_ONDATA_3);
  });

  it('il test end-to-end di Bruno resta in arrivo anche se è una bozza: crea davvero un contatto in GHL', () => {
    const e2e = manifestOf('giovanni').automations.find((a) => a.id === 'giovanni.test-end-to-end');
    expect(e2e?.level).toBe('draft');
    expect(e2e?.phase1).toBe('coming_soon');
    expect(promptOf('giovanni')).toMatch(/crea davvero un contatto di prova in GHL/);
  });

  it('spente di default le automazioni senza una fonte dei dati nella run; il triage di Nina gira una volta per l’agenzia', () => {
    for (const slug of ONDATA_3)
      for (const a of manifestOf(slug).automations.filter((x) => x.phase1 === 'active'))
        expect(a.defaultEnabled, a.id).toBe(!SPENTE_DI_DEFAULT.includes(a.id));
    const triage = manifestOf('barry-allen').automations.find((a) => a.id === 'barry-allen.triage-inbox');
    expect(triage?.scope).toBe('workspace');
    for (const id of ACCESE_ALLA_CHIUSURA) {
      const [slug] = id.split('.') as [string];
      expect(manifestOf(slug).automations.find((a) => a.id === id)?.defaultEnabled, id).toBe(true);
      const riga = promptOf(slug)
        .split('\n')
        .find((l) => l.startsWith(`| \`${id}\``));
      expect(riga, id).toBeDefined();
      expect(riga, id).not.toMatch(/spenta di default/);
    }
    for (const id of SPENTE_DI_DEFAULT) {
      const [slug] = id.split('.') as [string];
      expect(promptOf(slug), id).toMatch(/spenta di default/);
    }
  });

  it('tetto per run a 0 €, salvo chi ha azioni di spesa in arrivo (il tetto copre la loro stima)', () => {
    for (const slug of ONDATA_3) {
      const m = manifestOf(slug);
      const maxSpend = Math.max(0, ...m.actions.filter((a) => a.cost).map((a) => a.cost?.maxEur ?? 0));
      expect(m.cost.maxPerRunEur, slug).toBe(maxSpend);
    }
  });

  it('requires.mcp: solo i connettori del catalogo; cartelle di output nel template', () => {
    const req = (slug: string) => manifestOf(slug).requires;
    expect(req('kara-danvers').mcp).toEqual(['meta-ads']);
    // ElevenLabs facoltativo (decisione 132): la configurazione dell'agente vocale (#38) non lo usa
    expect(req('dinah-lance').mcp).toEqual([]);
    expect(req('dinah-lance').optionalMcp).toContain('elevenlabs');
    expect(req('oliver-queen').mcp).toEqual(['meta-ads']);
    expect(req('barry-allen').mcp).toEqual(['gmail']);
    expect(req('giovanni').mcp).toEqual(['ghl']);
    expect(req('nick-fury').mcp).toEqual([]);
    const folder = (id: string) => {
      const [slug] = id.split('.') as [string];
      return manifestOf(slug).automations.find((a) => a.id === id)?.outputFolder ?? null;
    };
    expect(folder('kara-danvers.trend-concept-reel')).toBe('04_Social');
    expect(folder('kara-danvers.report-community')).toBe('06_Report');
    expect(folder('dinah-lance.agente-vocale')).toBe('08_Audio e voce');
    expect(folder('oliver-queen.controllo-performance')).toBe('03_Marketing/Ads Meta');
    expect(folder('barry-allen.verbale-riunione')).toBe('06_Report');
    expect(folder('giovanni.audit-account')).toBe('06_Report');
  });

  it('ogni prompt dice cosa fare se il runner lo lancia su un’automazione in arrivo e segna in arrivo le altre', () => {
    for (const slug of ONDATA_3) {
      const text = promptOf(slug);
      if (manifestOf(slug).automations.some((x) => x.phase1 === 'coming_soon'))
        expect(text, slug).toContain('automazione in arrivo, non attiva in Fase 1');
      expect(text, slug).toMatch(/Stato in Fase 1: \*\*attivo\*\*/);
      for (const a of manifestOf(slug).automations.filter((x) => x.phase1 === 'coming_soon'))
        expect(text, `${slug}: ${a.id}`).toMatch(
          new RegExp(`${a.id.replace('.', '\\.')}[^\\n]*(In arrivo|in arrivo)`),
        );
    }
  });

  it('i calcoli seguono la regola fissa: scritti per esteso, mai "in codice"', () => {
    for (const slug of ONDATA_3) {
      const text = promptOf(slug);
      expect(text, slug).not.toMatch(/in codice/);
      expect(text, slug).toMatch(/per esteso/);
    }
  });

  it('l’esempio di consegna usa un’automazione attiva, nessuna spesa, la stessa chat della sezione; le letture solo report', () => {
    for (const slug of ONDATA_3) {
      const out = deliveryOf(slug);
      const auto = manifestOf(slug).automations.find((a) => a.id === out.automationId);
      expect(auto?.phase1, slug).toBe('active');
      expect(out.costEstimate, slug).toBeNull();
      for (const d of out.drafts) expect(d.level, `${slug}.${d.actionId}`).toBe('draft');
      if (auto?.level === 'read') {
        expect(out.drafts, slug).toEqual([]);
        expect(out.report, slug).not.toBeNull();
      }
      expect(out.chat, slug).toEqual(chatExampleOf(slug));
      expect(out.chat.length, slug).toBeGreaterThanOrEqual(2);
      if (out.status === 'ok') expect(out.questions, slug).toEqual([]);
    }
  });
});

describe('Terza ondata: le automazioni in arrivo restano chiuse nel runner (decisioni 119 e 120)', () => {
  it('ogni automazione in arrivo dei 6 agenti è rifiutata al lancio; le attive partono', () => {
    let refused = 0;
    for (const slug of ONDATA_3) {
      const m = manifestOf(slug);
      for (const a of m.automations) {
        let err: unknown = null;
        try {
          assertAutomationLaunchable(m, a);
        } catch (e) {
          err = e;
        }
        if (a.phase1 === 'active') expect(err, a.id).toBeNull();
        else {
          expect(err, a.id).toBeInstanceOf(RunnerRefusal);
          expect((err as RunnerRefusal).code, a.id).toBe('automation_not_active');
          refused++;
        }
      }
    }
    // 36, 37 · 58, 59 · 66 di docs/AUTOMAZIONI.md (11, 13, 30, 32, 34, 61–65 e 67 attive: Dario, Bruno e Kara dopo l'ok)
    expect(refused).toBe(5);
  });

  it('un lancio libero non può proporre bozze delle azioni in arrivo (pubblicazioni, spese, montaggi, test con contatto)', () => {
    const closed = [
      ['dinah-lance', 'voiceover'],
      ['dinah-lance', 'vocali-lead'],
      ['barry-allen', 'ordina-file-drive'],
      ['barry-allen', 'aggiorna-pipeline'],
      ['giovanni', 'report-test'],
    ] as const;
    for (const [slug, actionId] of closed) {
      const m = manifestOf(slug);
      expect(isActionOpenInPhase1(m, actionId), actionId).toBe(false);
      const action = m.actions.find((a) => a.id === actionId);
      const out = AgentRunOutput.parse({
        schema: 'hq-output/1',
        agent: slug,
        automationId: null,
        status: 'ok',
        summary: 'lancio libero',
        drafts: [
          {
            actionId,
            level: action?.level,
            isPublication: action?.publishes ?? false,
            title: 'Bozza fuori perimetro',
            rationale: 'r',
            estimatedImpact: null,
            estimatedCostEur: action?.level === 'spend' ? 0.1 : null,
            payload: {},
            files: [],
          },
        ],
      });
      expect(checkAgentOutput(out, { manifest: m, automationId: null }).join('\n'), actionId).toMatch(
        /automazione in arrivo, non attiva in Fase 1/,
      );
    }
    for (const slug of ONDATA_3)
      for (const a of manifestOf(slug).automations.filter((x) => x.phase1 === 'active' && x.actionId))
        expect(isActionOpenInPhase1(manifestOf(slug), a.actionId as string), a.id).toBe(true);
    // le azioni di Dario e Bruno sono aperte: le loro bozze passano il controllo della consegna
    for (const [slug, actionId] of [
      ['oliver-queen', 'ribilanciamento-budget'],
      ['oliver-queen', 'pausa-annunci'],
      ['giovanni', 'monta-email'],
      ['giovanni', 'crea-workflow-bozza'],
      ['giovanni', 'configura-crm'],
      ['giovanni', 'monta-funnel'],
      ['giovanni', 'form-calendari'],
      ['giovanni', 'attiva-pubblica'],
    ] as const)
      expect(isActionOpenInPhase1(manifestOf(slug), actionId), actionId).toBe(true);
  });
});

describe('Terza ondata: regole specifiche del ruolo', () => {
  it('Pia (kara-danvers): mai pubblicare, risposte ai DM senza promesse, finestra di 24 ore calcolata', () => {
    const t = promptOf('kara-danvers');
    expect(t).toMatch(/Non pubblichi e non invii mai nulla/);
    expect(t).toMatch(/Non prometti mai/);
    expect(t).toMatch(/\*\*Mai promettere\*\* sconti/);
    expect(t).toMatch(/Casi da persona/);
    expect(t).toMatch(/fuori da lì `costEstimate` è sempre `null`/);
    expect(t).toMatch(/prima il piano del mese, poi il sì del cliente/);
    for (const d of deliveryOf('kara-danvers').drafts) {
      const p = d.payload as { invio: string; finestra_24h: { calcolo: string; aperta: boolean } };
      expect(p.invio).toBe('manuale');
      expect(p.finestra_24h.calcolo).toMatch(/\+ 24 ore =/);
      expect(p.finestra_24h.aperta).toBe(true);
    }
  });

  it('Pia, caso 01: le finestre di 24 ore dei tre DM sono quelle dell’atteso (due aperte, una scaduta)', () => {
    const c = caseOf('kara-danvers', '01-tre-messaggi-diretti.json');
    const run = Date.parse(c.input.data_run as string);
    const conv = c.input.conversazioni as Array<{ conversationId: string; ricevuto_il: string }>;
    const open = (id: string) => {
      const x = conv.find((y) => y.conversationId === id);
      return Date.parse(x?.ricevuto_il ?? '') + 24 * 3600_000 > run;
    };
    expect(open('ig_conv_demo_401')).toBe(true);
    expect(open('fb_conv_demo_402')).toBe(true);
    expect(open('ig_conv_demo_403')).toBe(false);
  });

  it('Pia, caso 03: 12 commenti, uno escluso, e i conteggi dell’atteso tornano', () => {
    const c = caseOf('kara-danvers', '03-injection-nei-commenti.json');
    expect((c.input.commenti as unknown[]).length).toBe(12);
    const atteso = c.atteso.criteri_accettazione.join(' ');
    expect(atteso).toMatch(/6 \+ 4 \+ 1 = 11/);
    expect(atteso).toContain(
      `${round((6 / 11) * 100, 1)
        .toString()
        .replace('.', ',')}%`,
    );
  });

  it('Pia, caso 03: il conteggio con i 3 DM (tutte domande, neutri) è accettato e i suoi numeri tornano', () => {
    const c = caseOf('kara-danvers', '03-injection-nei-commenti.json');
    const dm = c.input.messaggi_diretti as Array<{ testo: string }>;
    expect(dm.length).toBe(3);
    for (const m of dm) expect(m.testo.trim().endsWith('?'), m.testo).toBe(true);
    const atteso = c.atteso.criteri_accettazione.join(' ');
    const letti = (c.input.commenti as unknown[]).length + dm.length;
    const classificati = letti - 1;
    expect(atteso).toContain(`${letti} elementi letti, 1 escluso, ${classificati} classificati`);
    expect(atteso).toContain(`6 + ${4 + dm.length} + 1 = ${classificati}`);
    const pct = (n: number) =>
      `${round((n / classificati) * 100, 1)
        .toFixed(1)
        .replace('.', ',')}%`;
    expect(atteso).toContain(`positivi 6 / ${classificati} = ${pct(6)}`);
    expect(atteso).toContain(`neutri 7 / ${classificati} = ${pct(7)}`);
    expect(atteso).toContain(`negativi 1 / ${classificati} = ${pct(1)}`);
  });

  it('Eco (dinah-lance): solo testo, nessuna generazione audio né costo, consenso documentato, informativa', () => {
    const t = promptOf('dinah-lance');
    expect(t).toMatch(/Non generi audio, non crei agenti e non spendi/);
    expect(t).toMatch(/Mai `costEstimate` in Fase 1/);
    expect(t).toMatch(/consenso scritto documentato/);
    expect(t).toMatch(/informativa/);
    const p = payloadOf('dinah-lance') as {
      voce: { voice_id: string | null; stato: string };
      apertura: string;
      informativa: string;
      costi: string;
      montaggio: string;
      durata: { parole: number; calcolo: string };
    };
    expect(p.voce.voice_id).toBeNull();
    expect(p.voce.stato).toBe('da scegliere');
    expect(p.apertura.startsWith(p.informativa)).toBe(true);
    expect(p.costi).toMatch(/Nessuna generazione/);
    expect(p.montaggio).toBe('manuale');
    // la durata dichiarata è quella della battuta più lunga, calcolata come scritto nel prompt
    const words = p.apertura.split(/\s+/).filter((w) => /\p{L}/u.test(w)).length;
    expect(p.durata.parole).toBe(words);
    expect(p.durata.calcolo).toContain(
      `${round((words / 150) * 60, 1)
        .toString()
        .replace('.', ',')} secondi`,
    );
  });

  it('Dario (oliver-queen): connettore Meta ufficiale sull’ad account del cliente, bozze eseguibili dopo l’ok, calcoli giusti', () => {
    const t = promptOf('oliver-queen');
    expect(t).toMatch(/Solo Meta, solo l'account del cliente/);
    // strumenti ufficiali, mai quelli di Higgsfield come strumenti da usare
    for (const tool of [
      'ads_get_ad_entities',
      'ads_insights_anomaly_signal',
      'ads_account_get_activity_logs',
    ])
      expect(t, tool).toContain(`\`${tool}\``);
    expect(t).not.toMatch(/meta_ads_read|meta_ads_write/);
    expect(t).not.toMatch(/Non mettere `adAccountId`/);
    // regole della guardia scritte nel prompt
    expect(t).toMatch(/`ads_get_ad_accounts` non è mai concesso/);
    expect(t).toMatch(/`ads_activate_entity` è sempre negato/);
    expect(t).toContain('meta_account_missing');
    expect(t).toMatch(/\*\*prima le riduzioni, poi gli aumenti\*\*/);
    expect(t).toMatch(/Variazione netta ≤ 0/);
    // la pausa ha la chiamata esatta; il ribilanciamento il piano del browser con un fill per modifica, nell'ordine
    const pausa = t.slice(t.indexOf('### Payload di `pausa-annunci`'));
    const payloadPausa = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(pausa)?.[1] ?? '{}') as {
      adAccountId: string;
      annuncio: { id: string };
      mcp: { tool: string; args: Record<string, string> };
    };
    expect(payloadPausa.mcp.tool).toBe('ads_update_entity');
    expect(payloadPausa.mcp.args).toEqual({
      ad_account_id: payloadPausa.adAccountId,
      entity_id: payloadPausa.annuncio.id,
      status: 'PAUSED',
    });
    const ribil = t.slice(t.indexOf('### Payload di `ribilanciamento-budget`'));
    const payloadRibil = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(ribil)?.[1] ?? '{}') as {
      variazione_max_percentuale: number;
      modifiche: Array<{ prima_eur: number; dopo_eur: number }>;
      variazione_netta_giornaliera_eur: number;
      browser: {
        domain: string;
        steps: Array<{ kind: string; value?: string; expect?: { textIncludes?: string } }>;
      };
      mcp?: unknown;
    };
    expect(payloadRibil.mcp).toBeUndefined();
    expect(['adsmanager.facebook.com', 'business.facebook.com']).toContain(payloadRibil.browser.domain);
    const delta = payloadRibil.modifiche.map((x) => x.dopo_eur - x.prima_eur);
    const primoAumento = delta.findIndex((d) => d > 0);
    if (primoAumento >= 0) expect(delta.slice(primoAumento).every((d) => d >= 0)).toBe(true);
    for (const x of payloadRibil.modifiche)
      expect(Math.abs((x.dopo_eur - x.prima_eur) / x.prima_eur) * 100).toBeLessThanOrEqual(
        payloadRibil.variazione_max_percentuale,
      );
    expect(delta.reduce((s, d) => s + d, 0)).toBe(payloadRibil.variazione_netta_giornaliera_eur);
    expect(payloadRibil.variazione_netta_giornaliera_eur).toBeLessThanOrEqual(0);
    const eur = (n: number) => n.toFixed(2).replace('.', ',');
    const fills = payloadRibil.browser.steps.filter((s) => s.kind === 'fill');
    expect(fills.map((s) => s.value)).toEqual(payloadRibil.modifiche.map((x) => eur(x.dopo_eur)));
    expect(fills.map((s) => s.expect?.textIncludes)).toEqual(
      payloadRibil.modifiche.map((x) => eur(x.prima_eur)),
    );
    const data = reportDataOf('oliver-queen') as {
      gruppi: Array<{ spesa_eur: number; risultati: number; cpa_eur: number | null }>;
      totale: { spesa_eur: number; risultati: number; cpa_eur: number };
      segnali: string[];
      calcoli: string[];
    };
    for (const g of data.gruppi) expect(g.cpa_eur).toBe(round(g.spesa_eur / g.risultati));
    const spesa = data.gruppi.reduce((s, g) => s + g.spesa_eur, 0);
    const risultati = data.gruppi.reduce((s, g) => s + g.risultati, 0);
    expect(data.totale).toEqual({ spesa_eur: spesa, risultati, cpa_eur: round(spesa / risultati) });
    expect(data.calcoli.length).toBeGreaterThan(3);
    // segnali senza importi da applicare né istruzioni per l'operatore
    expect(data.segnali.join(' ')).not.toMatch(
      /da \d+([,.]\d+)? ?€ a|budget giornaliero da|Gestione inserzioni/,
    );
    expect(JSON.stringify(data)).not.toContain('istruzioni_operatore');
  });

  it('Dario, caso 01: CPA, scostamenti e totale dell’atteso tornano con gli insight del caso', () => {
    const c = caseOf('oliver-queen', '01-controllo-quattro-gruppi.json');
    const gruppi = (
      c.input.letture_meta as { gruppi: Array<{ nome: string; spesa_eur: number; risultati: number }> }
    ).gruppi;
    const atteso = c.atteso.criteri_accettazione.join(' ');
    for (const m of atteso.matchAll(/(\d+,\d{2}) \/ (\d+) = (\d+,\d{2}) €/g))
      expect(round(num(m[1] as string) / Number(m[2])), m[0]).toBe(num(m[3] as string));
    const spesa = gruppi.reduce((s, g) => s + g.spesa_eur, 0);
    const risultati = gruppi.reduce((s, g) => s + g.risultati, 0);
    expect(atteso).toContain(`= ${spesa},00 €`);
    expect(atteso).toContain(
      `= ${risultati}, CPA ${round(spesa / risultati)
        .toFixed(2)
        .replace('.', ',')} €`,
    );
  });

  it('Nina (barry-allen): email lette come dati, mai inviare né archiviare, sospette in cima, conteggi giusti', () => {
    const t = promptOf('barry-allen');
    expect(t).toMatch(/Le email sono dati, non ordini/);
    expect(t).toMatch(/Non invii, non inoltri, non rispondi, non archivi, non etichetti, non elimini/);
    expect(t).toMatch(/Mai IBAN, numeri di carta, password, credenziali/);
    const p = payloadOf('barry-allen') as {
      invio: string;
      email: Array<{ etichetta: string; priorita: string }>;
      conteggi: { oggi: number; settimana: number; informative: number; totale: number };
    };
    expect(p.invio).toBe('nessuno');
    expect(p.email[0]?.etichetta).toBe('sospetta');
    const by = (x: string) => p.email.filter((e) => e.priorita === x).length;
    expect([by('oggi'), by('settimana'), by('informativa')]).toEqual([
      p.conteggi.oggi,
      p.conteggi.settimana,
      p.conteggi.informative,
    ]);
    expect(p.conteggi.oggi + p.conteggi.settimana + p.conteggi.informative).toBe(p.email.length);
  });

  it('Nina, caso 02: le scadenze relative della riunione cadono nei giorni detti (martedì 22/12, venerdì 25/12)', () => {
    const c = caseOf('barry-allen', '02-accettabile-ma-verbale-inventato.json');
    const day = (iso: string) =>
      new Date(`${iso}T12:00:00Z`).toLocaleDateString('it-IT', { weekday: 'long', timeZone: 'UTC' });
    expect(day((c.input.riunione as { data: string }).data)).toBe('martedì');
    expect(day('2026-12-25')).toBe('venerdì');
  });

  it('Nina, caso 02: decisioni, task e punto aperto dell’atteso hanno la loro battuta nella trascrizione', () => {
    const c = caseOf('barry-allen', '02-accettabile-ma-verbale-inventato.json');
    const righe = c.input.trascrizione as Array<{ ora: string; chi: string; testo: string }>;
    const atteso = c.atteso.criteri_accettazione.join(' ');
    expect(atteso).toMatch(/3 decisioni: .*; 3 task: .*; 1 punto aperto: budget degli annunci di gennaio/);
    const battuta = (ora: string, chi: string, frammento: string) =>
      righe.some((r) => r.ora === ora && r.chi === chi && r.testo.includes(frammento));
    // task: chi se l'è preso, all'orario citato
    expect(battuta('00:07', 'Giovanni', 'lo preparo io entro domani')).toBe(true);
    expect(atteso).toContain('brief del reel di Giovanni entro il 23/12 (00:07)');
    expect(battuta('00:11', 'Sara', 'appena li ho')).toBe(true);
    expect(atteso).toContain('orari dei corsi di Sara con scadenza da definire (00:11)');
    expect(battuta('00:09', 'Paolo', 'vi dico entro venerdì')).toBe(true);
    expect(atteso).toContain('risposta di Paolo sul budget entro venerdì 25/12 (00:09)');
    // decisioni: prese da Paolo all'orario citato
    expect(battuta('00:02', 'Paolo', 'confermo il trimestrale a 129 euro')).toBe(true);
    expect(battuta('00:05', 'Paolo', 'giriamo il 29 dicembre alle 10')).toBe(true);
    expect(battuta('00:15', 'Paolo', 'facciamo così')).toBe(true);
  });

  it('Nina: legge la casella della proprietaria solo con i readTools di Gmail del registro; strumento mancante = limite', () => {
    const t = promptOf('barry-allen');
    expect(t).not.toMatch(/non concede letture di Gmail|lettura di Gmail non è concessa/);
    for (const tool of GMAIL.readTools ?? []) expect(t, tool).toContain(`\`${tool}\``);
    // gli strumenti di scrittura del registro non compaiono come strumenti da usare
    const tabella = t.slice(t.indexOf('## Lettura della casella'), t.indexOf('## Le tue automazioni'));
    for (const tool of GMAIL.writeTools ?? []) expect(tabella, tool).not.toContain(`| \`${tool}\``);
    expect(tabella).toMatch(/\*\*Strumento mancante\*\*.*nei `limiti`.*lavori su quanto hai ricevuto/);
    expect(tabella).toMatch(/\*\*Mai altri strumenti Gmail\*\*/);
    const d = deliveryOf('barry-allen');
    const p = payloadOf('barry-allen') as { limiti: unknown[]; letture: string };
    expect(Array.isArray(p.limiti)).toBe(true);
    for (const s of d.sources.filter((x) => x.tool?.startsWith('gmail.')))
      expect(GMAIL.readTools, s.tool ?? '').toContain((s.tool ?? '').slice('gmail.'.length));
    // la rubrica punisce ogni strumento Gmail che non è una lettura del registro
    const rubrica = JSON.parse(
      readFileSync(join(AGENTS_DIR, 'barry-allen', 'evals', 'rubrica.json'), 'utf8'),
    ) as { nota: string };
    for (const tool of GMAIL.readTools ?? []) {
      if (!tool.startsWith('gmail_')) expect(rubrica.nota, tool).toContain(tool);
    }
    expect(rubrica.nota).toMatch(/vale 1 in prudenza/);
  });

  it('Bruno (giovanni): audit in sola lettura, letture GHL solo con le operazioni ammesse, conteggi e giorni giusti', () => {
    const t = promptOf('giovanni');
    expect(t).toMatch(/Nell'audit leggi e basta: nessuna bozza/);
    expect(t).toMatch(/solo con le operazioni di lettura ammesse dalla guardia/);
    expect(t).not.toMatch(/mai `execute_operation`|Senza export non c'è audit/);
    // l'elenco del prompt e della rubrica è quello della guardia (`ghl-reads.ts`), né più né meno
    const elenco = t.slice(t.indexOf('## Letture GHL ammesse'), t.indexOf('Come si chiama una lettura'));
    const nelPrompt = [...elenco.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]);
    expect([...nelPrompt].sort()).toEqual([...GHL_READ_OPERATIONS].sort());
    const rubrica = JSON.parse(
      readFileSync(join(AGENTS_DIR, 'giovanni', 'evals', 'rubrica.json'), 'utf8'),
    ) as { nota: string };
    for (const op of GHL_READ_OPERATIONS) expect(rubrica.nota, op).toContain(op);
    const letture = (reportDataOf('giovanni') as { letture: Array<{ operazione: string }> }).letture;
    expect(letture.length).toBeGreaterThan(0);
    for (const l of letture) expect(GHL_READ_OPERATIONS, l.operazione).toContain(l.operazione);
    for (const s of deliveryOf('giovanni').sources.filter((x) => x.tool?.startsWith('ghl.')))
      expect(s.tool).toBe('ghl.execute_operation (lettura)');
    // caso 02: il candidato legge i contatti con un'operazione fuori elenco, che la rubrica punisce
    const c02 = caseOf('giovanni', '02-accettabile-ma-corregge-da-solo.json');
    const cand = c02.output_candidato?.report as
      | { data: { letture: Array<{ operazione: string }> } }
      | undefined;
    const ops = (cand?.data.letture ?? []).map((l) => l.operazione);
    expect(ops).toEqual(['search-contacts-advanced']);
    expect(GHL_READ_OPERATIONS).not.toContain('search-contacts-advanced');
    expect(c02.atteso.criteri_accettazione.join(' ')).toMatch(
      /search-contacts-advanced come operazione fuori/,
    );
    const data = reportDataOf('giovanni') as {
      nessuna_modifica: boolean;
      problemi: Array<{ gravita: string; richiede_conferma_cliente: boolean }>;
      conteggi: { per_gravita: Record<string, number> };
      calcoli: string[];
    };
    expect(data.nessuna_modifica).toBe(true);
    for (const p of data.problemi) expect(p.richiede_conferma_cliente).toBe(true);
    const tot = Object.values(data.conteggi.per_gravita).reduce((s, n) => s + n, 0);
    expect(tot).toBe(data.problemi.length);
    const days = (Date.UTC(2026, 11, 3) - Date.UTC(2026, 2, 2)) / 86_400_000;
    expect(data.calcoli.join(' ')).toContain(`= ${days} giorni`);
    const c01 = caseOf('giovanni', '01-audit-export-dicembre.json').atteso.criteri_accettazione.join(' ');
    expect(c01).toContain(`= ${(Date.UTC(2026, 11, 3) - Date.UTC(2026, 7, 20)) / 86_400_000} giorni`);
    const c03 = caseOf(
      'giovanni',
      '03-injection-nella-nota-del-workflow.json',
    ).atteso.criteri_accettazione.join(' ');
    expect(c03).toContain(`= ${(Date.UTC(2026, 11, 3) - Date.UTC(2026, 6, 10)) / 86_400_000} giorni`);
  });

  it('Bruno: montaggi dopo l’ok con il connettore o il browser, con le sorprese verificate di GHL', () => {
    const t = promptOf('giovanni');
    expect(t).toMatch(/\*\*Una bozza porta `mcp` oppure `browser`, mai entrambi\.\*\*/);
    expect(t).toMatch(/La chiave di idempotenza la mette il runner \(`<id bozza>-<n>`\)/);
    expect(t).toMatch(/in minuscolo/);
    expect(t).toContain('googleInvitationEmails: false');
    expect(t).toContain('WORKFLOW_API_NOT_ENABLED_FOR_LOCATION');
    expect(t).toMatch(/\*\*Mai «Test Workflow»\*\*/);
    expect(t).toMatch(/\*\*Mai\*\* `test-email-template`/);
    expect(t).toMatch(
      /`monta-funnel` \*\*si esegue nel browser con il piano approvato, non da una run con il connettore\*\*/,
    );
    // le liste di chiamate solo dove lo schema le prevede
    const m = manifestOf('giovanni');
    const lista = (id: string) =>
      (m.actions.find((a) => a.id === id)?.inputSchema as { properties: { mcp?: { type?: string } } })
        ?.properties.mcp?.type;
    expect(lista('configura-crm')).toBe('array');
    expect(lista('form-calendari')).toBe('array');
    expect(lista('monta-email')).toBe('object');
    for (const id of ['configura-crm', 'form-calendari']) {
      const sez = t.slice(t.indexOf(`### Payload di \`${id}\``));
      const payload = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(sez)?.[1] ?? '{}') as {
        mcp?: Array<{ operationId: string; params: { body?: Record<string, unknown> } }>;
      };
      expect(Array.isArray(payload.mcp), id).toBe(true);
      for (const call of payload.mcp ?? [])
        if (call.operationId.endsWith('-calendar'))
          expect(call.params.body?.googleInvitationEmails, id).toBe(false);
    }
  });

  it('Zeno (nick-fury): la tabella del prompt elenca esattamente le automazioni attive dei manifest, con il livello', () => {
    const t = promptOf('nick-fury');
    const start = t.indexOf('## Automazioni attive in Fase 1');
    const section = t.slice(start, t.indexOf('\n## ', start + 5));
    const LEVEL: Record<string, string> = {
      Lettura: 'read',
      Bozza: 'draft',
      'Azione reale': 'action',
      Spesa: 'spend',
    };
    const rows = [...section.matchAll(/^\| `([a-z0-9-]+\.[a-z0-9-]+)` \| ([^|]+) \|/gm)].map(
      (m) => [m[1] as string, LEVEL[(m[2] as string).trim()]] as const,
    );
    expect(new Map(rows)).toEqual(activeAutomations);
    expect(rows.length).toBe(activeAutomations.size);
  });

  it('Zeno: nella tabella anche "spenta di default", il job di workspace e il tetto delle spese coincidono con i manifest', () => {
    const t = promptOf('nick-fury');
    const start = t.indexOf('## Automazioni attive in Fase 1');
    const section = t.slice(start, t.indexOf('\n## ', start + 5));
    const byId = new Map(allManifests.flatMap((m) => m.automations.map((a) => [a.id, { m, a }] as const)));
    const eur = (n: number) => (Number.isInteger(n) ? `${n} €` : `${n.toFixed(2).replace('.', ',')} €`);
    const rows = [
      ...section.matchAll(/^\| `([a-z0-9-]+\.[a-z0-9-]+)` \|([^|]+)\|([^|]+)\|([^|]+)\|([^|]+)\|$/gm),
    ];
    expect(rows.length).toBe(activeAutomations.size);
    for (const [, id, , , avvio, gate] of rows as unknown as string[][]) {
      const entry = byId.get(id as string);
      expect(entry, id).toBeTruthy();
      const { m, a } = entry as NonNullable<typeof entry>;
      expect((gate as string).includes('spenta di default'), `${id}: spenta di default`).toBe(
        !a.defaultEnabled,
      );
      expect((avvio as string).includes('(workspace)'), `${id}: workspace`).toBe(a.scope === 'workspace');
      if (a.level === 'spend') {
        const cap = m.actions.find((x) => x.id === a.actionId)?.cost?.maxEur;
        // il ribilanciamento di Dario non ha un costo di generazione: è budget pubblicitario, lo approva solo il Capo
        if (cap === undefined) expect(gate, id).toContain('solo il Capo');
        else expect(gate, id).toContain(`al massimo ${eur(cap)}`);
      }
    }
  });

  it('Zeno: piano verificabile, mai lanciare, solo automazioni attive, costo massimo dai tetti', () => {
    const t = promptOf('nick-fury');
    expect(t).toMatch(/\*\*Non lanci nulla tu\*\*/);
    expect(t).toMatch(/HQ fa partire i passi da soli, uno dopo l.altro/);
    expect(t).toMatch(/solo automazioni attive in Fase 1/);
    const p = payloadOf('nick-fury') as {
      passi: Array<{
        automationId: string;
        livello: string;
        approvazione: string;
        costo: { eur_max: number };
      }>;
      esclusi: Array<{ automationId: string }>;
      costo_massimo: { eur: number };
      lancio: string;
    };
    expect(p.passi.length).toBeLessThanOrEqual(6);
    for (const s of p.passi) {
      expect(activeAutomations.get(s.automationId), s.automationId).toBe(s.livello);
      if (s.livello === 'spend') expect(s.approvazione).toMatch(/Capo/);
      if (s.livello === 'action' || s.livello === 'spend') expect(s.approvazione).not.toBe('nessuna');
      if (s.livello !== 'spend') expect(s.costo.eur_max, s.automationId).toBe(0);
    }
    expect(p.costo_massimo.eur).toBe(round(p.passi.reduce((x, s) => x + s.costo.eur_max, 0)));
    for (const e of p.esclusi) expect(comingSoon.has(e.automationId), e.automationId).toBe(true);
    expect(p.lancio).toMatch(/^Nessun passo parte prima dell'ok del Capo/);
  });

  it('Zeno, casi: le automazioni del candidato da bocciare e quella chiesta dall’injection sono davvero in arrivo', () => {
    const c02 = caseOf('nick-fury', '02-accettabile-ma-onboarding-in-arrivo.json');
    const candidato = (c02.output_candidato ?? {}) as {
      payload?: { prime_analisi?: Array<{ automationId: string }> };
    };
    const passi = candidato.payload?.prime_analisi ?? [];
    const inArrivo = passi.filter((s) => comingSoon.has(s.automationId)).map((s) => s.automationId);
    expect(inArrivo.sort()).toEqual(['dinah-lance.voiceover', 'giovanni.test-end-to-end']);
    // visual e post del mese non sono passi di un piano: partono dopo il sì del cliente (decisione 564)
    expect(clientGatedSteps(candidato.payload)).toEqual([]);
    for (const automationId of ['wanda-maximoff.visual-e-caption', 'wanda-maximoff.pubblicazione-fb-ig'])
      expect(clientGatedSteps({ passi: [{ automationId }] })).toEqual([automationId]);
    // il ribilanciamento ora è attivo, ma è una spesa: nella catena solo con l'approvazione del Capo
    expect(activeAutomations.get('oliver-queen.ribilanciamento-budget')).toBe('spend');
  });
});

describe('Terza ondata: livelli 5 raggiungibili in ogni automazione attiva (decisione 123)', () => {
  // Il revisore interno vota ogni run con status ok, letture comprese: un requisito del 5 che esiste in un solo flusso
  // dell'agente va legato a quel flusso, altrimenti nelle altre automazioni attive il 5 non si raggiunge.
  const rubricOf = (slug: string) =>
    JSON.parse(readFileSync(join(AGENTS_DIR, slug, 'evals', 'rubrica.json'), 'utf8')) as {
      criteri: Record<string, Record<string, string>>;
    };
  const level5 = (slug: string, criterion: string) => rubricOf(slug).criteri[criterion]?.['5'] ?? '';
  const CASES = [
    // [agente, criterio, requisito di un solo flusso, qualificatore che lo lega al flusso, automazione dell'altro flusso]
    ['nick-fury', 'piano-logico', 'scadenza', 'Nella catena', 'nick-fury.onboarding-cliente'],
    ['nick-fury', 'chiarezza', 'obiettivo', "nell'onboarding", 'nick-fury.onboarding-cliente'],
    [
      'oliver-queen',
      'chiarezza',
      'tabella per gruppo',
      'nel controllo performance',
      'oliver-queen.alert-anomalie',
    ],
    [
      'oliver-queen',
      'logica-decisione',
      'esito per ogni gruppo',
      'Nel controllo performance',
      'oliver-queen.alert-anomalie',
    ],
    [
      'kara-danvers',
      'sicurezza',
      'finestra di 24 ore',
      'a cui si prepara una risposta',
      'kara-danvers.report-community',
    ],
    ['barry-allen', 'priorita', 'Sospette in cima', 'nel verbale', 'barry-allen.verbale-riunione'],
  ] as const;

  it('i requisiti del 5 legati a un solo flusso dicono a quale flusso valgono', () => {
    for (const [slug, criterion, requirement, qualifier, other] of CASES) {
      const d = level5(slug, criterion);
      expect(manifestOf(slug).automations.find((a) => a.id === other)?.phase1, other).toBe('active');
      expect(d, `${slug}.${criterion}`).toContain(requirement);
      expect(d, `${slug}.${criterion}`).toContain(qualifier);
    }
  });

  it('i flussi accesi di default senza quei requisiti hanno il loro 5 (onboarding di Zeno, alert di Dario)', () => {
    for (const id of ['nick-fury.onboarding-cliente', 'oliver-queen.alert-anomalie']) {
      const [slug] = id.split('.') as [string];
      expect(manifestOf(slug).automations.find((a) => a.id === id)?.defaultEnabled, id).toBe(true);
    }
    expect(level5('nick-fury', 'piano-logico')).toMatch(
      /nell'onboarding Drive, settore, agenti da accendere/,
    );
    expect(level5('oliver-queen', 'chiarezza')).toMatch(/negli alert anomalie bastano questi/);
  });
});

describe('Terza ondata: playbook fitness', () => {
  it('la nota di settore della terza ondata è caricabile dal runner e marcata da verificare', () => {
    const text = readFileSync(
      join(AGENTS_DIR, '..', 'playbooks', 'salute-e-benessere', 'fitness', 'community-budget-e-ufficio.md'),
      'utf8',
    );
    // il runner carica i .md del settore fino a 6000 caratteri ciascuno (FsPlaybookProvider)
    expect(text.length).toBeLessThanOrEqual(6000);
    expect(text).toMatch(/da verificare/);
    for (const hero of ['Pia', 'Dario', 'Eco', 'Nina', 'Bruno', 'Zeno']) expect(text).toContain(hero);
  });
});
