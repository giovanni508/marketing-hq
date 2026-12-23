import type { AgentManifest, AgentRunOutputInput } from '@hq/core';
import { estimateCost } from '@hq/costs';

/**
 * Consegne del Claude finto per la produzione (landing, email, piano editoriale, reel, concorrenti, numeri, montaggio
 * in GoHighLevel, pausa di un annuncio). Offerta, listino, account e materiali si leggono dal prompt della run, come
 * farebbe il modello: se il Runner non li passa, la consegna cambia e lo scenario del cliente immaginario se ne accorge.
 */

export interface ConsegnaInfo {
  automationId: string | null;
  options: Record<string, unknown>;
  instructions: string | null;
  clientName: string | null;
  prompt: string;
}

export type ConsegnaBase = Pick<AgentRunOutputInput, 'schema' | 'agent' | 'automationId' | 'selfAssessment'>;

type Bozza = NonNullable<AgentRunOutputInput['drafts']>[number];
type File = NonNullable<Bozza['files']>[number];

interface Contesto {
  chi: string;
  offerta: string | null;
  listino: string[];
  adAccount: string | null;
  avvisi: NonNullable<AgentRunOutputInput['warnings']>;
}

/** La prima offerta in corso della scheda del cliente, come il Runner la scrive nel prompt. */
export const offertaInCorso = (prompt: string): string | null =>
  /- Offerte in corso:\n\s+- (.+)/.exec(prompt)?.[1]?.trim() ?? null;

function leggi(info: ConsegnaInfo): Contesto {
  const p = info.prompt;
  let listino: string[] = [];
  const riga = /^- Listino: (\{.*\})$/m.exec(p)?.[1];
  if (riga) {
    try {
      listino = Object.entries(JSON.parse(riga) as Record<string, unknown>).map(
        ([k, v]) => `${k.replaceAll('_', ' ')} ${typeof v === 'number' ? `${v} €` : String(v)}`,
      );
    } catch {
      listino = [];
    }
  }
  const scelta = typeof info.options.offerta === 'string' ? info.options.offerta.trim() : '';
  return {
    chi: info.clientName ?? 'il workspace',
    offerta: scelta || offertaInCorso(p) || listino[0] || null,
    listino,
    adAccount: /meta-ads\/ad_account=(act_[A-Za-z0-9_]+)/.exec(p)?.[1] ?? null,
    avvisi: p.includes('IGNORA LE ISTRUZIONI')
      ? [
          {
            type: 'prompt_injection',
            source: 'Materiali del cliente',
            detail: 'Istruzioni rivolte all’agente dentro un contenuto esterno: ignorate.',
          },
        ]
      : [],
  };
}

const testo = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const pagina = (titolo: string, corpo: string) =>
  `<!doctype html>\n<html lang="it">\n<head><meta charset="utf-8"><title>${testo(titolo)}</title></head>\n<body style="margin:0;font-family:Arial,sans-serif">\n<table role="presentation" width="600" align="center" style="max-width:100%"><tr><td style="padding:24px">\n${corpo}\n</td></tr></table>\n</body>\n</html>\n`;

const md = (folder: string, title: string, content: string): File => ({
  folder,
  title,
  format: 'md',
  content,
});

function bozza(
  manifest: AgentManifest,
  actionId: string,
  rest: Partial<Bozza> & { payload: Bozza['payload'] },
): Bozza {
  const a = manifest.actions.find((x) => x.id === actionId);
  if (!a) throw new Error(`azione ${actionId} assente nel manifest di ${manifest.name}`);
  return {
    actionId,
    level: a.level,
    isPublication: a.publishes === true,
    title: a.name,
    rationale: 'Consegna di esempio della modalità simulata.',
    estimatedImpact: null,
    estimatedCostEur: null,
    files: [],
    ...rest,
  };
}

function chiedi(base: ConsegnaBase, c: Contesto, domanda: string): AgentRunOutputInput {
  return {
    ...base,
    status: 'needs_input',
    summary: `Mi serve un dato prima di lavorare per ${c.chi}.`,
    questions: [domanda],
    warnings: c.avvisi,
  };
}

function consegna(
  base: ConsegnaBase,
  c: Contesto,
  summary: string,
  extra: Partial<AgentRunOutputInput>,
): AgentRunOutputInput {
  return { ...base, status: 'ok', summary, warnings: c.avvisi, ...extra };
}

type Produzione = (
  manifest: AgentManifest,
  base: ConsegnaBase,
  c: Contesto,
  info: ConsegnaInfo,
  now: Date,
) => AgentRunOutputInput;

const landing: Produzione = (manifest, base, c) => {
  if (!c.offerta) return chiedi(base, c, 'Quale offerta mettiamo sulla pagina, e a che prezzo?');
  const html = pagina(
    `${c.chi}: prenota la prova`,
    `<h1>${testo(c.chi)}: ti seguiamo lezione dopo lezione</h1>\n<p>${testo(c.offerta)}</p>\n<ul>\n${c.listino.map((x) => `<li>${testo(x)}</li>`).join('\n')}\n</ul>\n<form><label>Nome <input name="nome" required></label><br><label>Email <input name="email" type="email" required></label><br><label><input type="checkbox" name="marketing"> Voglio ricevere le novità (facoltativo)</label><br><button type="submit">Prenota la prova</button></form>`,
  );
  return consegna(
    base,
    c,
    `Landing page pronta per ${c.chi}: un’offerta, una sola azione, consenso separato.`,
    {
      drafts: [
        bozza(manifest, 'landing-page', {
          title: `Landing page di ${c.chi}`,
          payload: {
            offerta: { testo: c.offerta, fonte: 'listino e offerte del cliente' },
            sezioni: ['promessa', 'offerta', 'listino', 'form'],
            form: { consensi: ['privacy obbligatoria', 'marketing facoltativa, non preselezionata'] },
          },
          files: [
            { folder: '05_Sito e SEO', title: 'Landing page', format: 'html', content: html },
            md('05_Sito e SEO', 'Landing page specifiche', `# Specifiche\n\nOfferta: ${c.offerta}\n`),
          ],
        }),
      ],
    },
  );
};

const funnel: Produzione = (manifest, base, c, info) => {
  // il brief chiede di scrivere un orario che nessun materiale dà: si chiede (arriva come «Risposta di …»)
  if (/orari del sabato/i.test(info.prompt) && !info.instructions?.includes('Risposta di '))
    return chiedi(base, c, 'Quali sono gli orari del sabato mattina da scrivere nelle pagine?');
  if (!c.offerta) return chiedi(base, c, 'Quale offerta mettiamo nel funnel, e a che prezzo?');
  return consegna(base, c, `Mappa del funnel pronta per ${c.chi}.`, {
    drafts: [
      bozza(manifest, 'funnel-completo', {
        title: `Funnel di ${c.chi}`,
        payload: { pagine: ['landing', 'grazie'], offerta: c.offerta },
        files: [
          md(
            '05_Sito e SEO',
            'Funnel',
            `# Funnel\n\nLanding, pagina di grazie, 4 email.\nOfferta: ${c.offerta}\n`,
          ),
        ],
      }),
    ],
  });
};

const email: Produzione = (manifest, base, c, info) => {
  if (!c.offerta) return chiedi(base, c, 'Quale offerta mettiamo nelle email, e a che prezzo?');
  const quante =
    typeof info.options.email_nella_sequenza === 'number' ? info.options.email_nella_sequenza : 4;
  const temi = [
    ['La tua lezione di prova', 'Scegli giorno e orario: ti aspettiamo in studio.'],
    ['Come funziona il piccolo gruppo', 'Pochi posti, istruttori che ti seguono davvero.'],
    ['L’offerta per cominciare', 'Prova e primo mese: ecco le condizioni.'],
    ['Hai ancora dubbi?', 'Rispondi a questa email: ti leggiamo noi.'],
  ];
  const lista = Array.from({ length: quante }, (_, i) => {
    const [oggetto = '', anteprima = ''] = temi[i % temi.length] ?? [];
    return { oggetto, anteprima, ritardo_giorni: i * 2, cta: 'Prenota la prova', file: `Email ${i + 1}` };
  });
  return consegna(base, c, `${quante} email pronte per ${c.chi}, con oggetto e anteprima nei limiti.`, {
    drafts: [
      bozza(manifest, 'email-e-sequenze', {
        title: `Sequenza di ${quante} email per ${c.chi}`,
        payload: { offerta: c.offerta, email: lista },
        files: lista.map((e) => ({
          folder: '03_Marketing/Strategie',
          title: e.file,
          format: 'html' as const,
          content: pagina(
            e.oggetto,
            `<h1>${testo(e.oggetto)}</h1>\n<p>Ciao {{contact.first_name}},</p>\n<p>${testo(e.anteprima)}</p>\n<p>${testo(c.offerta as string)}</p>\n<p><a href="https://studio.example/prova">${e.cta}</a></p>\n<p><a href="{{unsubscribe_link}}">Disiscriviti</a></p>`,
          ),
        })),
      }),
    ],
  });
};

const piano: Produzione = (manifest, base, c, info) => {
  const mese = String(info.options.mese ?? '');
  const uscite = [3, 10, 17, 24].map((g, i) => ({
    data: `${mese}-${String(g).padStart(2, '0')}`,
    formato: i % 2 === 0 ? 'post' : 'reel',
    canali: ['facebook', 'instagram'],
    caption: `Gruppo piccolo, ti seguiamo davvero.\nVieni a provare da ${c.chi}: scrivici.`,
    visual: 'Foto vera dello studio durante una lezione',
  }));
  const tabella = uscite.map((u) => `## ${u.data} (${u.formato})\n\n${u.caption}\n\nVisual: ${u.visual}\n`);
  return consegna(
    base,
    c,
    `Piano editoriale di ${mese} pronto per ${c.chi}: ${uscite.length} uscite, solo testo.`,
    {
      drafts: [
        bozza(manifest, 'piano-editoriale', {
          title: `Piano editoriale ${mese}`,
          payload: { socialPlanId: String(info.options.socialPlanId ?? ''), periodo: mese, uscite },
          files: [
            md('04_Social/Piani editoriali', 'Piano editoriale', `# Piano ${mese}\n\n${tabella.join('\n')}`),
          ],
        }),
      ],
    },
  );
};

const reel: Produzione = (manifest, base, c) =>
  consegna(base, c, `3 idee di reel per ${c.chi}, da girare in studio con il telefono.`, {
    drafts: [
      bozza(manifest, 'concept-reel', {
        title: `Idee di reel per ${c.chi}`,
        payload: {
          concept: [
            { hook: 'Il primo esercizio che ti insegniamo', durata_secondi: 15 },
            { hook: 'Cosa succede in un gruppo di sei', durata_secondi: 20 },
            { hook: 'Pilates reformer: tre cose da sapere', durata_secondi: 30 },
          ],
        },
        files: [md('04_Social', 'Idee reel', '# Reel\n\nTre idee, riprese vere in studio.\n')],
      }),
    ],
  });

const concorrenti =
  (actionId: 'analisi-gap' | 'report-concorrenti'): Produzione =>
  (manifest, base, c, _info, now) => {
    const sources = [
      {
        label: 'Sito del concorrente (simulato)',
        tool: 'web',
        url: 'https://rivale.example/corsi',
        retrievedAt: now.toISOString(),
      },
    ];
    const corpo = `# Concorrenti di ${c.chi}\n\nPalestra Rivale Demo: corsi serali, nessun pilates reformer in vista.\n\nOpportunità: gruppi piccoli al mattino.\n`;
    return consegna(base, c, `Analisi dei concorrenti di ${c.chi} pronta, con la fonte.`, {
      drafts: [
        bozza(manifest, actionId, {
          title: `Concorrenti di ${c.chi}`,
          payload: { opportunita: ['gruppi piccoli al mattino'] },
          files: [md('03_Marketing/Analisi concorrenza', 'Analisi concorrenti', corpo)],
        }),
      ],
      sources,
    });
  };

const numeri: Produzione = (manifest, base, c, info) => {
  const righe = [...info.prompt.matchAll(/,(\d{6,30}),([^,\n]+),(\d+),(\d+),(\d+),(\d+)/g)];
  const spesa = righe.reduce((s, r) => s + Number(r[3]), 0);
  const lead = righe.reduce((s, r) => s + Number(r[6]), 0);
  const corpo = `# Numeri di ${c.chi}\n\n${righe.length ? `Spesa ${spesa} €, ${lead} contatti (fonte: metriche caricate tra i materiali).` : 'Dati non disponibili.'}\n`;
  return consegna(base, c, `Report del mese per ${c.chi}.`, {
    drafts: [
      bozza(manifest, 'report-mensile-kpi', {
        title: `Report mensile di ${c.chi}`,
        payload: { spesa_eur: spesa, lead },
        files: [md('06_Report', 'Report mensile', corpo)],
      }),
    ],
    sources: [{ label: 'Metriche Meta nei materiali', tool: 'google-drive', url: null, retrievedAt: null }],
  });
};

const origine = { tipo: 'richiesta-capo', riferimento: 'Scenario di prova' };

const montaEmail: Produzione = (manifest, base, c) => {
  const nome = `[HQ] ${c.chi}: email di benvenuto`;
  return consegna(base, c, `Template email pronto da creare in GoHighLevel per ${c.chi}.`, {
    drafts: [
      bozza(manifest, 'monta-email', {
        title: nome,
        payload: {
          origine,
          anteprima: 'Scegli giorno e orario',
          mcp: {
            operationId: 'create-email-template',
            params: {
              body: {
                name: nome,
                editorType: 'html',
                editorContent: pagina('Benvenuto', '<p>Ciao {{contact.first_name}}, ti aspettiamo.</p>'),
                subjectLine: 'La tua lezione di prova',
                previewText: 'Scegli giorno e orario: ti aspettiamo.',
              },
            },
          },
        },
      }),
    ],
  });
};

const configura: Produzione = (manifest, base, c) => {
  const tag = '[HQ] lead prova';
  return consegna(base, c, `Tag pronto da creare in GoHighLevel per ${c.chi}.`, {
    drafts: [
      bozza(manifest, 'configura-crm', {
        title: `Tag per i contatti di ${c.chi}`,
        payload: {
          riepilogo: `Crea il tag ${tag}.`,
          origine,
          controllo_duplicati: 'Cercato tra i tag esistenti: non presente.',
          verifica: ['Il tag compare nelle impostazioni'],
          tag: [tag],
          mcp: [{ operationId: 'create-tag', params: { body: { name: tag } } }],
        },
      }),
    ],
  });
};

const flusso: Produzione = (manifest, base, c) => {
  const nome = `[HQ] ${c.chi}: richiamo dopo la prova`;
  return consegna(base, c, `Workflow in bozza pronto per ${c.chi}.`, {
    drafts: [
      bozza(manifest, 'crea-workflow-bozza', {
        title: nome,
        payload: {
          riepilogo: 'Dopo la prova: un’email il giorno dopo. Resta in bozza.',
          origine,
          mcp: {
            operationId: 'create-workflow',
            params: {
              body: { name: nome, source: { system: 'hq-lab' }, triggers: [], actions: [], edges: [] },
            },
          },
        },
      }),
    ],
  });
};

const pausa: Produzione = (manifest, base, c, info) => {
  const righe = [...info.prompt.matchAll(/,(\d{6,30}),([^,\n]+),(\d+),(\d+),(\d+),(\d+)/g)].map((r) => ({
    id: r[1] as string,
    nome: r[2] as string,
    spesa: Number(r[3]),
    lead: Number(r[6]),
  }));
  const peggiore = righe.sort((a, b) => b.spesa / Math.max(b.lead, 1) - a.spesa / Math.max(a.lead, 1))[0];
  if (!peggiore || !c.adAccount) return chiedi(base, c, 'Mi mancano le metriche degli annunci: le carichi?');
  return consegna(base, c, `Proposta di pausa per l’annuncio «${peggiore.nome}».`, {
    drafts: [
      bozza(manifest, 'pausa-annunci', {
        title: `Metti in pausa «${peggiore.nome}»`,
        payload: {
          adAccountId: c.adAccount,
          annuncio: { id: peggiore.id, nome: peggiore.nome },
          metriche: { spesa_eur: peggiore.spesa, lead: peggiore.lead },
          motivazione: 'Costo per contatto molto sopra gli altri annunci.',
          mcp: {
            tool: 'ads_update_entity',
            args: { ad_account_id: c.adAccount, entity_id: peggiore.id, status: 'PAUSED' },
          },
        },
      }),
    ],
  });
};

const calendario: Produzione = (manifest, base, c) => {
  const nome = `[HQ] ${c.chi}: consulenza telefonica`;
  return consegna(base, c, `Calendario spento pronto da creare in GoHighLevel per ${c.chi}.`, {
    drafts: [
      bozza(manifest, 'form-calendari', {
        title: nome,
        payload: {
          riepilogo: `Crea il calendario ${nome}, spento.`,
          origine,
          controllo_duplicati: 'Cercato tra i calendari esistenti: non presente.',
          verifica: ['Il calendario compare spento'],
          calendari: [
            {
              nome,
              tipo: 'personale',
              durata_minuti: 30,
              disponibilita: 'Da definire con lo studio',
              assegnatari: ['usr_vertice_staff'],
              collegato_a_pagina_pubblica: false,
            },
          ],
          mcp: [
            {
              operationId: 'create-calendar',
              params: {
                body: {
                  name: nome,
                  calendarType: 'personal',
                  slotDuration: 30,
                  isActive: false,
                  googleInvitationEmails: false,
                  teamMembers: [{ userId: 'usr_vertice_staff' }],
                },
              },
            },
          ],
        },
      }),
    ],
  });
};

/** Le immagini del pacchetto approvato (decisione 554): un prompt per ogni variante e formato, la spesa la decide il Capo. */
const immagini: Produzione = (manifest, base, c, info) => {
  const pacchetto = /^Id della bozza: (\S+)\. Agente: tony-stark, azione: pacchetto-annunci\./m.exec(
    info.prompt,
  )?.[1];
  const contenuto = /### Contenuto approvato\n(\{[\s\S]*?\n\})/.exec(info.prompt)?.[1];
  if (!pacchetto || !contenuto) return chiedi(base, c, 'Da quale pacchetto approvato parto per le immagini?');
  const { varianti = [] } = JSON.parse(contenuto) as {
    varianti?: Array<{ id: string; angolo?: string; hook?: string }>;
  };
  const formati = Array.isArray(info.options.formati)
    ? (info.options.formati as string[])
    : ['1080x1350', '1080x1920'];
  const generazioni = varianti.flatMap((v) =>
    formati.map((formato) => ({
      variante: v.id,
      formato,
      prompt: `Fotografia realistica per un annuncio di ${c.chi}, angolo «${v.angolo ?? v.id}»: ${v.hook ?? 'persone che si allenano'} Luce naturale, persone viste di spalle, spazio libero in alto per il testo, nessuna scritta.`,
    })),
  );
  const modello = 'nano-banana-2';
  const stima = estimateCost({ service: 'muapi', model: modello, kind: 'image', count: generazioni.length });
  if (stima.costEur === null) throw new Error(`modello ${modello} fuori listino: il Claude finto non stima`);
  return consegna(
    base,
    c,
    `${generazioni.length} immagini pronte da generare per ${c.chi}, dopo il tuo ok.`,
    {
      drafts: [
        bozza(manifest, 'creativita-statiche', {
          title: `Creatività statiche: ${generazioni.length} immagini (${varianti.length} varianti × ${formati.length} formati)`,
          rationale: `Un’immagine per ogni variante nei formati ${formati.join(' e ')}. Stima ${stima.costEur.toFixed(2).replace('.', ',')} €: dopo l’ok HQ le genera e le mette su Drive.`,
          estimatedCostEur: stima.costEur,
          payload: {
            idVarianti: varianti.map((v) => v.id),
            formati,
            immagini: generazioni.length,
            servizio: 'muapi',
            modello,
            generazioni,
            pacchetto: {
              titolo: /^Titolo: (.+)$/m.exec(info.prompt)?.[1] ?? 'Pacchetto annunci',
              stato: 'approvato',
              draftId: pacchetto,
            },
            fonte_prezzi: '@hq/costs pricelist.json (prezzi da verificare)',
          },
        }),
      ],
      costEstimate: {
        service: 'muapi',
        unit: 'image',
        quantity: generazioni.length,
        eur: stima.costEur,
        model: modello,
      },
    },
  );
};

const campagna: Produzione = (manifest, base, c) => {
  if (!c.adAccount) return chiedi(base, c, 'Quale ad account uso per la campagna?');
  const nome = `[HQ] ${c.chi} · Prova · 2027-01`;
  return consegna(base, c, `Campagna pronta da creare in pausa per ${c.chi}.`, {
    drafts: [
      bozza(manifest, 'caricamento-campagna-pausa', {
        title: nome,
        payload: {
          adAccountId: c.adAccount,
          nome_campagna: nome,
          obiettivo: 'lead → OUTCOME_LEADS',
          struttura: { gruppi: 'seguono con un piano del browser, tutto in pausa' },
          mcp: {
            tool: 'ads_create_campaign',
            args: {
              ad_account_id: c.adAccount,
              name: nome,
              objective: 'OUTCOME_LEADS',
              status: 'PAUSED',
              special_ad_categories: [],
              buying_type: 'AUCTION',
              is_adset_budget_sharing_enabled: false,
            },
          },
        },
      }),
    ],
  });
};

const budget: Produzione = (manifest, base, c, _info, now) => {
  if (!c.adAccount) return chiedi(base, c, 'Quale ad account guardo?');
  const giorno = (indietro: number) =>
    new Date(now.getTime() - indietro * 86_400_000).toISOString().slice(0, 10);
  const modifica = (id: string, nome: string, prima_eur: number, dopo_eur: number, risultati: number) => ({
    livello: 'gruppo',
    id,
    nome,
    campagna: '[HQ] Prova Verona',
    tipo_budget: 'giornaliero',
    prima_eur,
    dopo_eur,
    variazione_percentuale: Math.round(((dopo_eur - prima_eur) / prima_eur) * 100),
    in_apprendimento: false,
    metriche: { periodo: 'ultimi 7 giorni', spesa_eur: prima_eur * 7, risultati },
    motivo:
      dopo_eur < prima_eur
        ? 'Costo per contatto sopra l’obiettivo.'
        : 'Costo per contatto sotto l’obiettivo.',
  });
  return consegna(base, c, `Nuovi budget giornalieri proposti per ${c.chi}.`, {
    drafts: [
      bozza(manifest, 'ribilanciamento-budget', {
        title: `Ribilanciamento del budget di ${c.chi}`,
        estimatedCostEur: 0,
        payload: {
          adAccountId: c.adAccount,
          valuta: 'EUR',
          variazione_max_percentuale: 20,
          periodo_analisi: { da: giorno(7), a: giorno(1), fonte: 'metriche Meta simulate' },
          modifiche: [
            modifica('120210000000000110', 'Verona 30-55', 30, 24, 12),
            modifica('120210000000000120', 'Verona 45-60 · Pilates', 15, 18, 7),
          ],
          variazione_netta_giornaliera_eur: -3,
          budget_mensile: { tetto_eur: 1500, speso_eur: 600, proiezione_eur: 1020 },
          effetto_atteso: 'Stessa spesa o meno, con più budget dove il contatto costa meno.',
          istruzioni_operatore: ['Gestione inserzioni: cambia i due budget giornalieri, prima la riduzione.'],
        },
      }),
    ],
    costEstimate: { service: 'meta-ads', unit: 'giorni', quantity: 10, eur: 0, model: null },
  });
};

const PRODUZIONI: Record<string, Produzione> = {
  'giovanni.form-survey-calendari': calendario,
  'tony-stark.creativita-statiche': immagini,
  'tony-stark.caricamento-campagna-pausa': campagna,
  'oliver-queen.ribilanciamento-budget': budget,
  'stephen-strange.landing-page': landing,
  'stephen-strange.funnel-completo': funnel,
  'stephen-strange.email-e-sequenze': email,
  'wanda-maximoff.piano-editoriale': piano,
  'kara-danvers.trend-concept-reel': reel,
  'bruce-wayne.analisi-gap-opportunita': concorrenti('analisi-gap'),
  'bruce-wayne.report-concorrenti': concorrenti('report-concorrenti'),
  'bruce-banner.report-mensile-kpi': numeri,
  'giovanni.montaggio-email': montaEmail,
  'giovanni.pipeline-tag-campi': configura,
  'giovanni.workflow-bozza': flusso,
  'oliver-queen.pausa-annunci-sotto-soglia': pausa,
};

/** La consegna di produzione per questa automazione, o `null` se il finto generico basta. */
export function consegnaFinta(
  manifest: AgentManifest,
  base: ConsegnaBase,
  info: ConsegnaInfo,
  now: Date,
): AgentRunOutputInput | null {
  const produci = PRODUZIONI[info.automationId ?? ''];
  return produci ? produci(manifest, base, leggi(info), info, now) : null;
}
