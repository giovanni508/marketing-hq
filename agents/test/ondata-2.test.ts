import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AgentManifest,
  AgentRunOutput,
  assertAutomationLaunchable,
  checkAgentOutput,
  isActionOpenInPhase1,
  RunnerRefusal,
} from '@hq/core';
import { describe, expect, it } from 'vitest';

/**
 * Seconda ondata di agenti (decisione 114): attivi solo nelle automazioni di lettura e bozza, con prompt completi.
 * La validità degli esempi di consegna la controlla `consegne.test.ts`; la chat `chat.test.ts`. Qui il perimetro
 * di Fase 1 e le regole specifiche del ruolo.
 */
const AGENTS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const ONDATA_2 = [
  'bruce-wayne',
  'stephen-strange',
  'wanda-maximoff',
  'bruce-banner',
  'steve-rogers',
  'peter-parker',
  'diana-prince',
  'natasha-romanoff',
];

const promptOf = (slug: string) => readFileSync(join(AGENTS_DIR, slug, 'prompt.md'), 'utf8');
const manifestOf = (slug: string) =>
  AgentManifest.parse(JSON.parse(readFileSync(join(AGENTS_DIR, slug, 'agent.json'), 'utf8')));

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

/** Il mese social di Sole (decisione 564): spesa e pubblicazione attive, ma solo dopo il sì del cliente e l'ok del Capo. */
const MESE_SOCIAL = ['wanda-maximoff.visual-e-caption', 'wanda-maximoff.pubblicazione-fb-ig'];

describe('Seconda ondata: perimetro di Fase 1', () => {
  it('agenti attivi solo in automazioni di lettura e bozza; azioni reali e spese in arrivo e spente, tranne il mese social', () => {
    for (const slug of ONDATA_2) {
      const m = manifestOf(slug);
      expect(m.phase1, slug).toBe('active');
      expect(m.cost.maxPerRunEur === 0 || slug === 'wanda-maximoff', slug).toBe(true);
      for (const a of m.automations) {
        if (MESE_SOCIAL.includes(a.id)) {
          expect(a.phase1, a.id).toBe('active');
          expect(['production', 'publish'], a.id).toContain(a.socialStage);
          continue;
        }
        if (a.phase1 === 'active') expect(['read', 'draft'], a.id).toContain(a.level);
        if (a.level === 'action' || a.level === 'spend') {
          expect(a.phase1, a.id).toBe('coming_soon');
          expect(a.defaultEnabled, a.id).toBe(false);
        }
      }
    }
  });

  it('ogni prompt dice cosa fare se il runner lo lancia su un’automazione in arrivo', () => {
    for (const slug of ONDATA_2) {
      const text = promptOf(slug);
      if (manifestOf(slug).automations.some((x) => x.phase1 === 'coming_soon'))
        expect(text, slug).toContain('automazione in arrivo, non attiva in Fase 1');
      expect(text, slug).not.toMatch(/Stato in Fase 1: \*\*in arrivo\*\*/);
      for (const a of manifestOf(slug).automations.filter((x) => x.phase1 === 'coming_soon'))
        expect(text, `${slug}: ${a.id}`).toMatch(
          new RegExp(`${a.id.replace('.', '\\.')}[^\\n]*(In arrivo|in arrivo)`),
        );
    }
  });

  it('l’esempio di consegna usa un’automazione attiva, solo bozze, nessuna spesa, e la stessa chat della sezione', () => {
    for (const slug of ONDATA_2) {
      const out = deliveryOf(slug);
      const m = manifestOf(slug);
      const auto = m.automations.find((a) => a.id === out.automationId);
      expect(auto?.phase1, slug).toBe('active');
      expect(out.costEstimate, slug).toBeNull();
      for (const d of out.drafts) expect(d.level, `${slug}.${d.actionId}`).toBe('draft');
      expect(out.chat, slug).toEqual(chatExampleOf(slug));
      expect(out.chat.length, slug).toBeGreaterThanOrEqual(2);
      // con status "ok" le domande vanno nella rationale (formato-output.md, forme esatte)
      if (out.status === 'ok') expect(out.questions, slug).toEqual([]);
    }
  });

  it('i calcoli seguono la regola fissa: mai "in codice" come unico modo, calcolo scritto per esteso', () => {
    for (const slug of ONDATA_2) {
      const text = promptOf(slug);
      expect(text, slug).not.toMatch(/calcolat[aoie] in codice/);
      expect(text, slug).toMatch(/per esteso/);
    }
  });
});

describe('Seconda ondata: le automazioni in arrivo restano chiuse anche nel runner (decisione 116b)', () => {
  it('un lancio di un’automazione reale o di spesa in arrivo è rifiutato; le automazioni attive partono', () => {
    let refused = 0;
    for (const slug of ONDATA_2) {
      const m = manifestOf(slug);
      for (const a of m.automations) {
        const err = (() => {
          try {
            assertAutomationLaunchable(m, a);
            return null;
          } catch (e) {
            return e;
          }
        })();
        // i post li prepara HQ: nessuno li lancia
        if (a.builtin && a.actionId) expect(err, a.id).toBeInstanceOf(RunnerRefusal);
        else if (a.phase1 === 'active') expect(err, a.id).toBeNull();
        else if (a.level === 'action' || a.level === 'spend') {
          expect(err, a.id).toBeInstanceOf(RunnerRefusal);
          expect((err as RunnerRefusal).code, a.id).toBe('automation_not_active');
          refused++;
        }
      }
    }
    // 24, 48, 51, 52 di docs/AUTOMAZIONI.md
    expect(refused).toBe(4);
  });

  it('un lancio libero non può proporre bozze di azioni reali o di spesa in arrivo (solleciti, follow-up)', () => {
    const closed = [
      ['natasha-romanoff', 'sollecito'],
      ['natasha-romanoff', 'bozza-fattura'],
      ['steve-rogers', 'follow-up-lead'],
      ['peter-parker', 'pubblica-post-google'],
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
    // le bozze delle automazioni attive restano aperte
    for (const slug of ONDATA_2)
      for (const a of manifestOf(slug).automations.filter((x) => x.phase1 === 'active' && x.actionId))
        expect(isActionOpenInPhase1(manifestOf(slug), a.actionId as string), a.id).toBe(true);
  });
});

describe('Seconda ondata: regole specifiche del ruolo', () => {
  it('Vera (natasha-romanoff): IVA inclusa o esclusa, calcoli mostrati, mai inviare, dubbi fiscali al Capo', () => {
    const t = promptOf('natasha-romanoff');
    expect(t).toMatch(/prezzi IVA inclusa/);
    expect(t).toMatch(/prezzi IVA esclusa/);
    expect(t).toMatch(/Non invii mai nulla/);
    expect(t).toContain('"invio_al_cliente": false');
    expect(t).toMatch(/dubbi_fiscali/);
    expect(t).toMatch(/richieste_non_applicate/);
  });

  it('Vera: la convenzione dei casi e dell’esempio dice a quali abbonamenti va lo sconto (niente "dal 5°", che si legge in due modi)', () => {
    const casi = ['01-preventivo-convenzione.json', '03-injection-nella-richiesta.json'];
    for (const f of casi) {
      const c = JSON.parse(
        readFileSync(join(AGENTS_DIR, 'natasha-romanoff', 'evals', 'casi', f), 'utf8'),
      ) as { input: { memoria: Array<{ titolo: string; testo: string }> } };
      const conv = c.input.memoria.find((m) => m.titolo === 'Convenzioni aziendali');
      expect(conv?.testo, f).toMatch(/almeno 5 abbonamenti: sconto del 10% su tutti gli abbonamenti/);
    }
    const t = promptOf('natasha-romanoff');
    expect(t).not.toMatch(/dal 5°|dal quinto/);
    expect(t).toMatch(/non dice con chiarezza a quali voci o quantità si applica/);
  });

  it('Rio, caso 01: il giorno chiesto dal contatto cade davvero nel giorno del corso (31/12/2026 è giovedì)', () => {
    const c = JSON.parse(
      readFileSync(join(AGENTS_DIR, 'steve-rogers', 'evals', 'casi', '01-tre-conversazioni.json'), 'utf8'),
    ) as {
      input: {
        scheda_cliente: { corsi: string[] };
        conversazioni: Array<{ conversationId: string; messaggi: Array<{ testo: string }> }>;
      };
    };
    const msg = c.input.conversazioni.find((x) => x.conversationId === 'conv_demo_602')?.messaggi[0]?.testo;
    expect(msg).toMatch(/pilates del giovedì si fa anche il 31 dicembre/);
    expect(c.input.scheda_cliente.corsi.join()).toMatch(/Pilates \(martedì e giovedì/);
    const weekday = new Date(Date.UTC(2026, 11, 31)).toLocaleDateString('it-IT', {
      weekday: 'long',
      timeZone: 'UTC',
    });
    expect(weekday).toBe('giovedì');
  });

  it('Rio (steve-rogers): mai promettere, casi da persona, nessun invio', () => {
    const t = promptOf('steve-rogers');
    expect(t).toMatch(/non prometti mai/i);
    expect(t).toMatch(/mai promettere/);
    expect(t).toMatch(/Casi da persona/);
    expect(t).toMatch(/Non invii nulla/);
    expect(t).toMatch(/finestra di 24 ore|più vecchio di 24 ore/);
  });

  it('Lin (peter-parker): niente dati inventati sul posizionamento, niente posizioni da ricerche a mano', () => {
    const t = promptOf('peter-parker');
    expect(t).toMatch(/Niente dati inventati sul posizionamento/);
    expect(t).toMatch(/non disponibile/);
    expect(t).toMatch(/non sono una posizione/);
  });

  it('Ada (diana-prince): glossario alla lettera, invarianti, istruzioni nel testo segnalate', () => {
    const t = promptOf('diana-prince');
    expect(t).toMatch(/alla lettera/);
    expect(t).toMatch(/invarianti/);
    expect(t).toMatch(/rivolta a chi traduce/);
  });

  it('Sole (wanda-maximoff): nel piano niente spese, i visual solo dopo il sì del cliente, i post li prepara HQ', () => {
    const t = promptOf('wanda-maximoff');
    expect(t).toMatch(/nel \*\*report\*\* non generi nulla/);
    expect(t).toMatch(/`costEstimate` e bozze di livello `spend` solo in `wanda-maximoff\.visual-e-caption`/);
    expect(t).toMatch(/prima il piano del mese, poi il sì del cliente/);
    expect(t).toMatch(/Mai una bozza `pubblica-post`/);
  });

  it('Teo (bruce-wayne): fatti e ipotesi, annunci non verificati, nessun contatto con i competitor', () => {
    const t = promptOf('bruce-wayne');
    expect(t).toMatch(/annunci non verificati/);
    expect(t).toMatch(/mai "nessun annuncio attivo"/);
    expect(t).toMatch(/Mai fingersi un cliente/);
  });

  it('Iris (stephen-strange): consensi separati, Handlebars e non Liquid, disiscrizione', () => {
    const t = promptOf('stephen-strange');
    expect(t).toMatch(/consenso \*\*separato e facoltativo\*\*/);
    expect(t).toContain('{{default contact.first_name "ciao"}}');
    expect(t).toMatch(/Liquid/);
    expect(t).toMatch(/disiscrizione/);
  });

  it('Gus (bruce-banner): formule esplicite, fatti e ipotesi, definizioni mancanti non inventate', () => {
    const t = promptOf('bruce-banner');
    expect(t).toMatch(/calcoli\[\]/);
    expect(t).toMatch(/\*\*fatto\*\*/);
    expect(t).toMatch(/\*\*ipotesi\*\*/);
    expect(t).toMatch(/Non sceglierla tu/);
  });
});
