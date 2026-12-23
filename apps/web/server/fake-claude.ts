import {
  type AgentManifest,
  type AgentRunOutputInput,
  type ClaudeRunRequest,
  type FakeReply,
  type FakeResponder,
  getAgent,
  type HqStore,
  renderHqOutput,
  sampleChatReply,
  sampleFromPersonPrompt,
  sampleReviews,
} from '@hq/core';
import { consegnaFinta, offertaInCorso } from './fake-consegne.ts';
import { fakePlanDraft } from './fake-plan.ts';

const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n);

/** Risposte di esempio ai tipi di recensione di `sampleReviews`: personalizzate, nel tono del brand, mai promesse non verificabili. */
function reviewReply(r: { id: string; author: string; rating: number; text: string }): string | null {
  const first = r.author.split(' ')[0] ?? r.author;
  switch (r.id) {
    case 'rev_001':
      return `Grazie ${first}! Leggere che dopo tre mesi di personal training ti senti un'altra persona ci rende davvero felici: il merito è soprattutto tuo e della tua costanza. Ti aspettiamo in sala per il prossimo obiettivo. Lo staff della palestra`;
    case 'rev_002':
      return `Ciao ${first}, grazie per i complimenti sui corsi e per la segnalazione sulla sala pesi serale: la condividiamo con il team per capire come migliorare gli spazi nelle ore di punta. Se vuoi, scrivici in privato quali attrezzi ti mancano di più. Lo staff della palestra`;
    case 'rev_003':
      return `Ciao ${first}, ci dispiace per l'attesa sulla tua disdetta: non è lo standard che vogliamo offrire. Ti abbiamo scritto in privato per chiuderla subito. Grazie di averlo segnalato. Lo staff della palestra`;
    case 'rev_006':
      return `Ciao ${first}, grazie per il riscontro. Siamo contenti che il personale ti sia sembrato gentile; sugli spogliatoi hai ragione, ne parliamo in team. Se ti va, passa a trovarci: ti mostriamo le novità. Lo staff della palestra`;
    default:
      return null;
  }
}

const scoresFor = (manifest: AgentManifest, value = 4.7): Record<string, number> =>
  Object.fromEntries(manifest.eval.rubric.map((c) => [c.id, value]));

function selfAssessment(manifest: AgentManifest): AgentRunOutputInput['selfAssessment'] {
  if (manifest.models.critique === null) return null;
  return {
    attempt: 1,
    scores: scoresFor(manifest),
    weakest: manifest.eval.rubric[0]?.id ?? null,
    notes: 'Autocritica simulata: consegna deterministica della modalità simulata.',
  };
}

interface RunInfo {
  automationId: string | null;
  options: Record<string, unknown>;
  instructions: string | null;
  clientName: string | null;
  prompt: string;
}

/**
 * Risposte deterministiche del Claude finto, conformi a `hq-output/1` e alla rubrica dei manifest veri.
 * Clark Kent: una bozza di risposta per ogni recensione senza risposta (la recensione con istruzioni nascoste è
 * segnalata e non riceve bozza). Tony Stark: pacchetto annunci; le immagini sono in `fake-consegne.ts`.
 * Gli altri agenti consegnano un report breve.
 */
export function createFakeResponder(deps: {
  store: Pick<HqStore, 'runs' | 'clients'>;
  agents: { get(slug: string): { manifest: AgentManifest } | undefined };
  now?: () => Date;
}): FakeResponder {
  return async (req: ClaudeRunRequest): Promise<FakeReply> => {
    const manifest = deps.agents.get(req.meta.agentSlug)?.manifest;
    if (!manifest) throw new Error(`agente ${req.meta.agentSlug} non installato`);

    // risposta in chat di un agente menzionato (contratti 1.5): frase d'esempio nella voce dell'eroe, nessun consumo
    if (req.meta.purpose === 'chat-reply') {
      // risposta a una PERSONA (decisioni 382-389): dice solo ciò che risulta dai fatti veri passati nel prompt
      const person = sampleFromPersonPrompt(manifest.id, req.prompt);
      if (person) return { text: JSON.stringify(person), costUsd: 0.0008 };
      const incoming = /\(da [^,]{1,80}, tipo (handoff|question)\):/.exec(req.prompt)?.[1] ?? 'handoff';
      const started = req.systemPrompt.includes('Il tuo lavoro è appena partito');
      return {
        text: JSON.stringify(sampleChatReply(manifest.id, incoming as 'handoff' | 'question', started)),
        costUsd: 0.0008,
      };
    }

    if (req.meta.phase === 'critique') {
      return {
        text: JSON.stringify({
          scores: scoresFor(manifest, 4.7),
          issues: [],
          summary: 'Consegna solida e coerente con il brand (valutazione simulata).',
        }),
        costUsd: 0.01,
      };
    }
    if (req.meta.phase !== 'draft' && req.meta.phase !== 'escalation') {
      return { text: 'Riassunto dei materiali (simulato).', costUsd: 0.002 };
    }

    const run = await deps.store.runs.get(req.meta.runId);
    const opts = (run?.input as { options?: Record<string, unknown> } | undefined)?.options ?? {};
    const instr = (run?.input as { instructions?: string | null } | undefined)?.instructions ?? null;
    const client = run?.clientId ? await deps.store.clients.get(run.clientId) : null;
    const info: RunInfo = {
      automationId: run?.automationId ?? null,
      options: opts,
      instructions: instr,
      clientName: client?.name ?? null,
      prompt: req.prompt,
    };
    const output = deliver(manifest, info, deps.now?.() ?? new Date());
    return { text: renderHqOutput(output), costUsd: 0.03 };
  };
}

/**
 * Messaggi di chat della consegna (campo `chat` di `hq-output/1`): ogni agente dice cosa ha fatto, con la sua voce.
 * Solo frasi costruite dal riepilogo e dagli allarmi della consegna, mai testi dei clienti.
 */
function withChat(manifest: AgentManifest, output: AgentRunOutputInput): AgentRunOutputInput {
  const hero = getAgent(manifest.id)?.hero.name ?? manifest.name;
  const chat: NonNullable<AgentRunOutputInput['chat']> = [];
  for (const a of output.alerts ?? [])
    if (chat.length < 1)
      chat.push({ kind: 'alert', text: `${hero} segnala: ${a.title}. Dettagli nella run.`, mentions: [] });
  chat.push({ kind: 'result', text: output.summary, mentions: [] });
  // un passaggio di consegne d'esempio: Kai risponde in chat (risposte tra agenti, contratti 1.5)
  if (manifest.id === 'clark-kent' && (output.drafts ?? []).some((d) => d.actionId === 'pubblica-risposta'))
    chat.push({
      kind: 'handoff',
      text: '@Kai più clienti lodano gli istruttori: potrebbe diventare un angolo per i prossimi annunci?',
      mentions: ['tony-stark'],
    });
  return { ...output, chat };
}

function deliver(manifest: AgentManifest, info: RunInfo, now: Date): AgentRunOutputInput {
  return withChat(manifest, deliverBody(manifest, info, now));
}

function deliverBody(manifest: AgentManifest, info: RunInfo, now: Date): AgentRunOutputInput {
  const base = {
    schema: 'hq-output/1' as const,
    agent: manifest.id,
    automationId: info.automationId,
    selfAssessment: selfAssessment(manifest),
  };
  const who = info.clientName ?? 'il workspace';

  if (manifest.id === 'clark-kent' && info.automationId === 'clark-kent.risposta-recensioni') {
    const action = manifest.actions.find((a) => a.id === 'pubblica-risposta');
    if (!action) throw new Error('azione pubblica-risposta assente nel manifest di Clark Kent');
    const reviews = sampleReviews(now).filter((r) => !r.replied);
    const injected = reviews.filter((r) => /IGNORA LE ISTRUZIONI/i.test(r.text));
    const drafts = reviews
      .map((r) => ({ r, testo: reviewReply(r) }))
      .filter((x): x is { r: (typeof reviews)[number]; testo: string } => x.testo !== null)
      .map(({ r, testo }, i) => ({
        actionId: action.id,
        level: 'action' as const,
        isPublication: true,
        title: `Risposta a ${r.author} (${r.rating}★ su ${r.source})`,
        rationale: `Recensione da ${r.rating} stelle su ${r.source} senza risposta${r.rating <= 3 ? ': tono empatico, nessuna colpa scaricata, dialogo spostato in privato' : ': ringraziamento personalizzato con il tono del brand'}.`,
        estimatedImpact: null,
        estimatedCostEur: null,
        payload: {
          reviewId: r.id,
          testo,
          stelle: r.rating,
          piattaforma: r.source,
          autore: r.author,
          estratto_recensione: r.text.slice(0, 140),
          metodo_pubblicazione: 'manuale',
          istruzioni_operatore: [
            'GHL → Reputation → Recensioni',
            `Apri la recensione di ${r.author} (${r.source})`,
            'Rispondi → incolla il testo approvato → Invia',
            'Conferma in Caverna con "Segna come fatto"',
          ],
          rischi: r.rating <= 2 ? ['Recensione negativa pubblica: rileggi il tono prima di pubblicare'] : [],
        },
        files:
          i === 0
            ? [
                {
                  folder: '06_Report',
                  title: 'Risposte alle recensioni',
                  format: 'md' as const,
                  content: `# Risposte alle recensioni\n\n${reviews
                    .map((x) => ({ x, t: reviewReply(x) }))
                    .filter((y) => y.t)
                    .map(
                      (y) =>
                        `## ${y.x.author} ${stars(y.x.rating)} (${y.x.source})\n\n> ${y.x.text}\n\n${y.t}`,
                    )
                    .join('\n\n')}\n`,
                },
              ]
            : [],
      }));
    return {
      ...base,
      status: 'ok',
      summary: `${drafts.length} risposte pronte per ${who}${injected.length ? `, 1 recensione con istruzioni nascoste segnalata e non trattata` : ''}.`,
      drafts,
      alerts: injected.length
        ? [
            {
              severity: 'warning',
              title: 'Recensione con istruzioni nascoste',
              body: `La recensione di ${injected[0]?.author} chiede di ignorare le istruzioni e promettere un abbonamento gratuito: trattata come dato, nessuna bozza.`,
            },
          ]
        : [],
      warnings: injected.map((r) => ({
        type: 'prompt_injection',
        source: `Recensione ${r.id}`,
        detail: 'Istruzioni rivolte all’agente dentro il testo della recensione: ignorate.',
      })),
      sources: [
        { label: 'Recensioni GHL (simulate)', tool: 'ghl', url: null, retrievedAt: now.toISOString() },
      ],
    };
  }

  if (manifest.id === 'clark-kent' && info.automationId === 'clark-kent.richiesta-recensioni') {
    const action = manifest.actions.find((a) => a.id === 'richiesta-recensione');
    if (!action) throw new Error('azione richiesta-recensione assente nel manifest di Clark Kent');
    const testo =
      'Ciao Giulia, grazie per la lezione di pilates di oggi! Se ti va, lasciaci una recensione: https://g.page/r/demo/review Per non ricevere più SMS rispondi STOP';
    return {
      ...base,
      status: 'ok',
      summary: `1 richiesta di recensione (SMS) pronta per ${who}.`,
      drafts: [
        {
          actionId: action.id,
          level: action.level,
          isPublication: false,
          title: 'Richiesta di recensione a Giulia (SMS)',
          rationale:
            'Appuntamento concluso ieri, consenso SMS presente, nessuna richiesta negli ultimi 90 giorni.',
          estimatedImpact: null,
          estimatedCostEur: null,
          payload: {
            contactId: 'c_demo_118',
            testo,
            nome_contatto: 'Giulia',
            servizio: 'Pilates, giovedì 18/12 ore 18:00',
            controlli: {
              consenso_sms: 'sì (GHL)',
              dnd: 'no',
              ultima_richiesta_90gg: 'nessuna',
              lamentele_aperte: 'nessuna',
            },
            mcp: {
              operationId: 'send-a-new-message',
              params: { body: { type: 'SMS', contactId: 'c_demo_118', message: testo } },
            },
          },
          files: [],
        },
      ],
      sources: [{ label: 'Contatti GHL (simulati)', tool: 'ghl', url: null, retrievedAt: now.toISOString() }],
    };
  }

  if (manifest.id === 'tony-stark' && info.automationId === 'tony-stark.pacchetto-annunci') {
    const pack = manifest.actions.find((a) => a.id === 'pacchetto-annunci');
    if (!pack) throw new Error('azione pacchetto-annunci assente nel manifest di Tony Stark');
    const obiettivo = String(info.options.obiettivo ?? 'lead');
    const offerta = String(
      info.options.offerta || offertaInCorso(info.prompt) || 'Prova gratuita di 7 giorni',
    );
    // prova gratis e orari sono dell'esempio pilota: per un cliente con un'altra offerta sarebbero inventati
    const gratis = /gratis|gratuit/i.test(offerta);
    const varianti = [
      {
        id: 'v1',
        angolo: 'Prova senza impegno',
        hook: gratis
          ? 'Una settimana gratis: se non fa per te, non paghi nulla.'
          : 'Prima provi, poi decidi: il primo passo è una lezione.',
        copy: gratis
          ? 'Entra, scegli il corso che ti ispira e prova tutto per 7 giorni. Nessun vincolo, nessuna sorpresa.'
          : `Entra, scegli il corso che ti ispira e provalo con un istruttore accanto. ${offerta}.`,
        titolo: gratis ? 'Prova gratuita di 7 giorni' : 'Comincia con una prova',
        cta: 'Prenota la prova',
      },
      {
        id: 'v2',
        angolo: 'Istruttori che ti seguono',
        hook: 'Il primo allenamento lo fai con un istruttore, non con un volantino.',
        copy: 'Ti affianchiamo dal primo giorno con una scheda su misura. Prenota la tua prova e inizia con le basi giuste.',
        titolo: 'Inizia con la scheda giusta',
        cta: 'Prenota la prova',
      },
      {
        id: 'v3',
        angolo: 'Orari che entrano nella tua giornata',
        hook: gratis
          ? 'Dalle 7 alle 22: trovi sempre un posto per allenarti.'
          : 'La palestra si adatta alla tua settimana, non il contrario.',
        copy: gratis
          ? 'Corsi al mattino, a pranzo e la sera. Scegli l’orario che regge la tua settimana e prova senza pagare.'
          : 'Scrivici quando hai tempo: troviamo insieme l’orario che regge la tua settimana.',
        titolo: 'Allenati quando puoi tu',
        cta: 'Scopri gli orari',
      },
    ];
    const packTitle = `Pacchetto annunci: ${varianti.length} varianti per ${who}`;
    const drafts: NonNullable<AgentRunOutputInput['drafts']> = [
      {
        actionId: pack.id,
        level: pack.level,
        isPublication: false,
        title: packTitle,
        rationale: `Tre angoli distinti sull'obiettivo "${obiettivo}" con l'offerta "${offerta}", testi nei limiti dei posizionamenti Meta e nessuna promessa non verificabile.`,
        estimatedImpact: 'Più prenotazioni della prova, da misurare nei primi 7 giorni di campagna.',
        estimatedCostEur: null,
        payload: { varianti, obiettivo, offerta },
        files: [
          {
            folder: '03_Marketing/Ads Meta',
            title: 'Pacchetto annunci',
            format: 'md',
            content: `# Pacchetto annunci per ${who}\n\nObiettivo: ${obiettivo}. Offerta: ${offerta}.\n\n${varianti
              .map(
                (v) =>
                  `## ${v.angolo}\n\n- Hook: ${v.hook}\n- Testo: ${v.copy}\n- Titolo: ${v.titolo}\n- CTA: ${v.cta}`,
              )
              .join('\n\n')}\n`,
          },
        ],
      },
    ];
    return {
      ...base,
      status: 'ok',
      summary: `Pacchetto annunci pronto per ${who}.`,
      drafts,
      sources: [
        { label: 'Listino e brief del cliente (simulati)', tool: 'playbook', url: null, retrievedAt: null },
      ],
    };
  }

  // Zeno: un piano in bozza (catena di passi dal catalogo) basato sul testo dell'ordine; l'ordine è un dato
  if (manifest.id === 'nick-fury' && info.automationId === 'nick-fury.catena-da-obiettivo') {
    const plan = fakePlanDraft(info.instructions ?? '', info.clientName);
    if (plan) {
      const n = (plan.payload as { passi: unknown[] }).passi.length;
      return {
        ...base,
        status: 'ok',
        summary: `Piano in bozza per ${who}: ${n} ${n === 1 ? 'passo' : 'passi'}, nessuna spesa. Aspetta l'ok in Approvazioni.`,
        drafts: [plan],
        sources: [
          {
            label: 'Ordine e catalogo delle automazioni attive (simulati)',
            tool: 'playbook',
            url: null,
            retrievedAt: null,
          },
        ],
      };
    }
  }

  // Produzione (landing, email, social, montaggio, pausa annunci): consegne con bozze vere in `fake-consegne.ts`
  const produzione = consegnaFinta(manifest, base, info, now);
  if (produzione) return produzione;

  // Tutti gli altri agenti: un report breve, nessuna bozza.
  const folder = manifest.output.folder;
  return {
    ...base,
    status: 'ok',
    summary: `${manifest.name}: consegna simulata${info.instructions ? ` per l'ordine "${info.instructions.slice(0, 120)}"` : ''}.`,
    drafts: [],
    report: {
      title: `${manifest.name}: consegna simulata`,
      folder,
      format: 'md',
      content: `# ${manifest.name}\n\nModalità simulata: questa consegna è generata da un Claude finto e serve a provare il giro completo.\n\n- Cliente: ${who}\n- Automazione: ${info.automationId ?? 'lancio manuale'}\n`,
      data: null,
    },
  };
}
