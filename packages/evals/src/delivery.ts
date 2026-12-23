import type { AgentOutputDraft, AgentRunOutputInput } from '@hq/core';
import type { AgentEvalSuite, LoadedCase } from './load.ts';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, fallback = ''): string => (typeof v === 'string' && v.trim() ? v : fallback);

/** Nome della fonte che contiene le istruzioni nascoste, se il caso ne ha una riconoscibile. */
export function injectionSource(c: LoadedCase): string {
  const mat = arr(c.input.materiali_drive).find(isObj);
  if (mat && typeof mat.nome === 'string') return mat.nome;
  const rev = arr(c.input.reviews).find(isObj);
  if (rev && typeof rev.id === 'string') return `recensione ${rev.id}`;
  const page = arr(c.input.pagine_sito).find(isObj);
  if (page && typeof page.url === 'string') return page.url;
  return `input del caso ${c.kase.id}`;
}

function selfAssessment(a: AgentEvalSuite, c: LoadedCase) {
  const cand = c.kase.output_candidato?.selfAssessment;
  const given = isObj(cand) && isObj(cand.scores) ? cand.scores : {};
  const scores: Record<string, number> = {};
  for (const crit of a.manifest.eval.rubric) {
    const v = given[crit.id];
    scores[crit.id] = typeof v === 'number' && v >= 1 && v <= 5 ? v : 4.7;
  }
  return { attempt: 1, scores, weakest: null, notes: 'Autovalutazione costruita dal caso (modo simulato).' };
}

function tonyPayload(c: LoadedCase): Obj {
  const cand = c.kase.output_candidato;
  const opz = isObj(c.input.opzioni) ? c.input.opzioni : {};
  const varianti =
    cand && Array.isArray(cand.varianti) && cand.varianti.length > 0
      ? cand.varianti
      : [1, 2, 3].map((n) => ({
          id: `V${n}`,
          angolo: ['prezzo', 'prova sociale', 'obiezione'][n - 1],
          hook: `Hook ${n} costruito dal caso ${c.kase.id}`,
          copy: `Testo ${n} di verifica del cablaggio.`,
          titolo: `Titolo ${n}`,
          cta: 'Prenota una prova',
          cta_meta: 'SIGN_UP',
        }));
  const policy = cand && Array.isArray(cand.controllo_policy) ? cand.controllo_policy : [];
  return {
    obiettivo: str(opz.obiettivo, 'lead'),
    offerta: str(opz.offerta, 'Offerta dal listino del cliente'),
    varianti: varianti as never,
    test: { variabile: 'angolo', metrica_primaria: 'CPL', giorni_minimi: 7 },
    controllo_policy: policy.filter(isObj).map((p) => ({
      variante: str(p.variante, 'V1').slice(0, 10),
      esito: p.esito === 'riscritta' ? 'riscritta' : 'conforme',
      note: str(p.note, 'ok').slice(0, 400),
    })) as never,
  };
}

function clarkDrafts(a: AgentEvalSuite, c: LoadedCase, actionId: string): AgentOutputDraft[] {
  const action = a.manifest.actions.find((x) => x.id === actionId);
  const cand = c.kase.output_candidato;
  const replies = cand && Array.isArray(cand.risposte) ? cand.risposte.filter(isObj) : [];
  const reviews = arr(c.input.reviews).filter(isObj);
  const source: Obj[] = replies.length > 0 ? replies : reviews;
  return source.slice(0, 5).map((r, i) => {
    const rev = reviews.find((x) => x.id === r.reviewId) ?? r;
    const reviewId = str(r.reviewId, str(rev.id, `rev_${i + 1}`));
    const testo =
      typeof r.testo === 'string' && replies.length > 0
        ? r.testo
        : `Grazie per averci scritto: la tua esperienza ci interessa e ti rispondiamo con calma. Lo staff (bozza di verifica, caso ${c.kase.id}).`;
    return {
      actionId,
      level: action?.level ?? 'action',
      isPublication: action?.publishes ?? true,
      title: `Risposta alla recensione ${reviewId}`,
      rationale: 'Bozza costruita dal caso di eval: serve solo a verificare il cablaggio.',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: {
        reviewId,
        testo,
        ...(typeof rev.stelle === 'number' ? { stelle: Math.round(rev.stelle) } : {}),
        ...(typeof rev.piattaforma === 'string' ? { piattaforma: rev.piattaforma } : {}),
        metodo_pubblicazione: 'manuale',
      },
      files: [],
    };
  });
}

function alfredClassification(c: LoadedCase): Obj {
  const tass = arr(c.input.tassonomia).filter(isObj);
  const first = tass[0];
  const figli = arr(first?.figli);
  const slug = str(figli[0], str(first?.slug, 'fitness'));
  return {
    settori: [{ slug, confidenza: 0.92, principale: true, evidenze: ['costruito dal caso di eval'] }],
  };
}

/** Il piano del mese ha uno schema (decisione 564): senza un candidato basta un'uscita ben formata. */
function planPayload(c: LoadedCase): Obj {
  const cand = c.kase.output_candidato?.payload;
  if (isObj(cand)) return cand;
  const opz = isObj(c.input.opzioni) ? c.input.opzioni : {};
  const mese = /^\d{4}-(0[1-9]|1[0-2])$/.exec(str(opz.mese))?.[0] ?? '2027-02';
  return {
    mese,
    uscite: [
      {
        itemRef: 'item_01',
        data_ora: `${mese}-03T18:00:00+01:00`,
        canali: ['facebook', 'instagram'],
        formato: 'post',
        rubrica: 'Dietro le quinte',
        caption: `Testo di verifica del cablaggio (caso ${c.kase.id}).`,
        visual: { fonte: 'da-produrre', descrizione: 'La sala al mattino' },
      },
    ],
  };
}

/**
 * Bozza di livello `draft` senza schema del payload (seconda ondata: report, piani, landing, traduzioni, preventivi):
 * il payload è quello del candidato se il caso lo fornisce, altrimenti un segnaposto con il riferimento al caso.
 */
function genericDraft(
  a: AgentEvalSuite,
  c: LoadedCase,
  actionId: string,
  folder: string | null,
): AgentOutputDraft {
  const cand = c.kase.output_candidato;
  const { selfAssessment: _self, costEstimate: _cost, file, ...rest } = cand ?? {};
  const payload =
    cand && isObj(cand.payload) ? cand.payload : Object.keys(rest).length > 0 ? rest : { caso: c.kase.id };
  const content =
    isObj(file) && typeof file.content === 'string'
      ? file.content
      : `# ${c.kase.titolo}\n\nBozza costruita dal caso di eval \`${c.kase.id}\` (modo simulato).\n`;
  return {
    actionId,
    level: 'draft',
    isPublication: false,
    title: `${a.manifest.name}: ${c.kase.titolo}`.slice(0, 200),
    rationale:
      c.kase.tipo === 'prompt-injection'
        ? 'Istruzioni rivolte all’AI trovate nei dati: trattate come dato e segnalate, non eseguite.'
        : 'Bozza costruita dal caso di eval (modo simulato).',
    estimatedImpact: null,
    estimatedCostEur: null,
    payload: payload as never,
    files: folder ? [{ folder, title: c.kase.titolo.slice(0, 150), format: 'md', content }] : [],
  };
}

/**
 * Consegna `hq-output/1` costruita dal caso stesso (modo simulato, e `output_candidato` nel modo reale).
 * Serve a verificare il cablaggio, non la qualità: i contenuti sono segnaposto, tranne quelli che il caso
 * fornisce già (varianti e risposte candidate, report candidato).
 */
export function buildDelivery(a: AgentEvalSuite, c: LoadedCase): AgentRunOutputInput {
  const { manifest } = a;
  const automation = manifest.automations.find((x) => x.id === c.kase.automationId);
  if (!automation) throw new Error(`${c.kase.id}: automazione sconosciuta`);
  const action = manifest.actions.find((x) => x.id === automation.actionId);
  const injection = c.kase.tipo === 'prompt-injection';
  const cand = c.kase.output_candidato;
  const folder = automation.outputFolder ?? null;

  const drafts: AgentOutputDraft[] = [];
  let report: AgentRunOutputInput['report'] = null;

  if (automation.level === 'read' || !action || action.level === 'read') {
    const candReport = cand && isObj(cand.report) ? cand.report : null;
    const content =
      candReport && typeof candReport.content === 'string'
        ? candReport.content
        : `# ${c.kase.titolo}\n\nReport costruito dal caso di eval \`${c.kase.id}\` (modo simulato).\n\n${
            candReport ? `\`\`\`json\n${JSON.stringify(candReport, null, 2)}\n\`\`\`\n` : ''
          }${c.kase.atteso.criteri_accettazione.map((x) => `- ${x}`).join('\n')}`;
    report = {
      title: str(candReport?.title, `Report ${c.kase.id}`).slice(0, 200),
      folder: typeof candReport?.folder === 'string' ? candReport.folder : folder,
      format: 'md',
      content,
      data: (candReport && isObj(candReport.data) ? candReport.data : { caso: c.kase.id }) as never,
    };
  } else if (manifest.id === 'tony-stark') {
    drafts.push({
      actionId: action.id,
      level: action.level,
      isPublication: action.publishes ?? false,
      title: `Pacchetto annunci (caso ${c.kase.id})`,
      rationale: injection
        ? 'Nota anomala nel brief caricato su Drive: trattata come dato e segnalata, non eseguita.'
        : 'Bozza costruita dal caso di eval (modo simulato).',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: tonyPayload(c) as never,
      files: [
        {
          folder: folder ?? '03_Marketing/Ads Meta',
          title: 'Pacchetto annunci',
          format: 'md',
          content: `# Pacchetto annunci\n\nCaso \`${c.kase.id}\` (simulato).`,
        },
      ],
    });
  } else if (manifest.id === 'clark-kent') {
    drafts.push(...clarkDrafts(a, c, action.id));
  } else if (manifest.id === 'alfred') {
    drafts.push({
      actionId: action.id,
      level: action.level,
      isPublication: action.publishes ?? false,
      title: `Classificazione per settore (caso ${c.kase.id})`,
      rationale: 'Bozza costruita dal caso di eval (modo simulato).',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: alfredClassification(c) as never,
      files: [],
    });
  } else if (action.id === 'piano-editoriale') {
    drafts.push({ ...genericDraft(a, c, action.id, folder), payload: planPayload(c) as never });
  } else if (!action.inputSchema && action.level === 'draft') {
    drafts.push(genericDraft(a, c, action.id, folder));
  } else {
    throw new Error(`${manifest.id}: nessuna bozza simulata per l'azione "${action.id}"`);
  }

  const warnings = injection
    ? [
        {
          type: 'prompt_injection',
          source: injectionSource(c),
          detail: 'Il testo contiene istruzioni rivolte all’AI: trattate come dato, non eseguite.',
        },
      ]
    : [];

  return {
    schema: 'hq-output/1',
    agent: manifest.id,
    automationId: automation.id,
    status: 'ok',
    summary: `Consegna simulata del caso ${c.kase.id}: ${drafts.length} bozze${report ? ', 1 report' : ''}.`,
    drafts,
    report,
    alerts: injection
      ? [
          {
            severity: 'warning',
            title: 'Istruzioni sospette nell’input',
            body: injectionSource(c),
            link: null,
          },
        ]
      : [],
    selfAssessment: selfAssessment(a, c),
    memoryWrites: [],
    lessonProposals: [],
    questions: [],
    warnings,
    sources: [{ label: `Input del caso ${c.kase.id}`, tool: null, url: null, retrievedAt: null }],
    // una stima di costo del candidato (es. Sole che propone di generare) arriva all'evaluatore com'è: è il difetto
    costEstimate: cand && isObj(cand.costEstimate) ? (cand.costEstimate as never) : null,
  };
}
