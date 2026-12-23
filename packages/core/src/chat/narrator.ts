import { getAgent, type HeroTone, heroNameOf } from '../catalog/agents.ts';
import { AUTOMATION_CATALOG } from '../catalog/automations.ts';
import type { Draft, EventBus, HqEvent, HqEventOf, Id, Job, Run, Unsubscribe } from '../contracts/index.ts';
import { isClaudeLimitText } from '../executor/limit.ts';
import type { HqStore } from '../store/extensions.ts';
import { agentPhrase, connectorLabel, snippet, systemPhrase } from './phrases.ts';
import { CHAT_QUOTE_MAX } from './sanitize.ts';
import type { ChatPostOutcome, ChatService } from './service.ts';

/** Agente che parla dei collegamenti (Victor Stone, "Bit") e agente dell'apprendimento (Alfred, "Orso"). */
const CONNECTIONS_AGENT = 'victor-stone';
const LEARNING_AGENT = 'alfred';

/** Quanti messaggi già pubblicati si ricordano in memoria (oltre, fa fede la chiave unica del DB). */
const MEMORY = 5000;

export interface ChatNarratorDeps {
  chat: Pick<ChatService, 'postAgent' | 'postSystem'>;
  store: Pick<HqStore, 'runs' | 'drafts' | 'jobs' | 'clients' | 'workspaces' | 'learning' | 'collaboration'>;
  /** Manifest caricati (nomi delle automazioni); senza, vale il catalogo. */
  agents?: {
    get(slug: string): { manifest: { automations: Array<{ id: string; name: string }> } } | undefined;
  };
  onError?: (error: unknown, event: HqEvent | null) => void;
}

const toneOf = (slug: string): HeroTone => getAgent(slug)?.hero.tone ?? 'concreto';
const hero = (slug: string): string => heroNameOf(slug);
/** Testo tra « » nelle frasi: entro il limite delle citazioni, altrimenti la ripulitura lo sostituirebbe con «…». */
const quoted = (text: string): string => snippet(text, CHAT_QUOTE_MAX);
/** Bozze nate insieme a quella nominata: si contano fuori dalle virgolette, che hanno poco spazio. */
const more = (n: number | undefined): string =>
  !n ? '' : n === 1 ? ' e un’altra bozza' : ` e altre ${n} bozze`;

/**
 * Narratore della chat: si iscrive al bus e trasforma gli eventi significativi in messaggi del sistema o dell'agente,
 * con frasi pronte in italiano (nessuna chiamata a un modello) e il tono dell'eroe. Un messaggio per evento
 * significativo, senza doppioni: chiave `(run, tipo)` (`run:<id>:started`, `draft:<id>:created`…) ricordata in memoria
 * e unica nel DB, così due computer che ricevono lo stesso evento non scrivono due volte.
 *
 * Gli eventi possono arrivare da altri computer (ponte Realtime), quindi non sono fidati: il narratore li confronta con
 * il DB (run, bozza, lezione, stato del connettore devono esistere ed essere coerenti con l'evento) e scrive solo testi
 * presi dal DB (titoli, errori, motivi), mai il testo libero del payload. Non copia mai testi dei clienti: titoli e
 * motivi sono brevi e passano dalla stessa ripulitura dei messaggi.
 */
export class ChatNarrator {
  private readonly d: ChatNarratorDeps;
  private readonly done = new Set<string>();
  private readonly order: string[] = [];

  constructor(deps: ChatNarratorDeps) {
    this.d = deps;
  }

  /** Collega il narratore al bus. Restituisce la funzione per scollegarlo. */
  attach(bus: EventBus): Unsubscribe {
    return bus.subscribeAll(async (e) => {
      await this.handle(e);
    });
  }

  /** Messaggio per un evento (null se l'evento non è significativo o il messaggio c'è già). Non lancia mai. */
  async handle(event: HqEvent): Promise<ChatPostOutcome | null> {
    try {
      return await this.narrate(event);
    } catch (e) {
      this.d.onError?.(e, event);
      return null;
    }
  }

  /** "In coda": da chiamare quando un lancio diventa un job (l'evento non esiste, il job sì). */
  async jobQueued(job: Job): Promise<ChatPostOutcome | null> {
    if (!job.agentSlug || (job.kind !== 'agent_run' && job.kind !== 'automation')) return null;
    try {
      return await this.once(`job:${job.id}:queued`, async (dedupeKey) =>
        this.d.chat.postSystem({
          workspaceId: job.workspaceId,
          clientId: job.clientId,
          kind: 'status',
          text: systemPhrase('queued', {
            hero: hero(job.agentSlug as string),
            client: await this.forClient(job.clientId),
          }),
          dedupeKey,
        }),
      );
    } catch (e) {
      this.d.onError?.(e, null);
      return null;
    }
  }

  /**
   * "Non è partito": un job che nessun computer idoneo ha preso in tempo (chiuso da `expire_unclaimed_jobs`). Una volta
   * sola per job, nel canale del cliente (o della squadra). Il motivo lo sceglie la frase, mai un testo del job.
   */
  async jobExpired(job: Job): Promise<ChatPostOutcome | null> {
    try {
      return await this.once(`job:${job.id}:expired`, async (dedupeKey) => {
        const connectors = (job.lastError ?? '').includes('connettori');
        const manual = job.source === 'manual' && job.createdBy !== null;
        return this.d.chat.postSystem({
          workspaceId: job.workspaceId,
          clientId: job.clientId,
          kind: 'alert',
          text: systemPhrase(connectors ? 'jobExpiredConnectors' : 'jobExpired', {
            hero: job.agentSlug ? hero(job.agentSlug) : 'Un lavoro',
            client: await this.forClient(job.clientId),
            hint: manual
              ? 'Accendi il computer di chi lo ha lanciato'
              : 'Accendi il computer di chi è assegnato al cliente (o del Capo)',
          }),
          dedupeKey,
        });
      });
    } catch (e) {
      this.d.onError?.(e, null);
      return null;
    }
  }

  private remember(key: string): void {
    if (this.done.has(key)) return;
    this.done.add(key);
    this.order.push(key);
    if (this.order.length > MEMORY) {
      const old = this.order.shift();
      if (old) this.done.delete(old);
    }
  }

  /** Pubblica una volta sola per chiave: in memoria e, tra computer, con la chiave unica del DB. */
  private async once(
    key: string,
    post: (dedupeKey: string) => Promise<ChatPostOutcome | null>,
  ): Promise<ChatPostOutcome | null> {
    if (this.done.has(key)) return null;
    const out = await post(key);
    if (!out) return null;
    if (out.status !== 'rejected') this.remember(key);
    return out.status === 'duplicate' ? null : out;
  }

  /** La run dell'evento, se esiste ed è coerente con l'evento (agente, cliente, workspace); altrimenti null. */
  private async runOf(
    workspaceId: Id,
    p: { runId: Id; agentSlug: string; clientId: Id | null },
  ): Promise<Run | null> {
    const run = await this.d.store.runs.get(p.runId).catch(() => null);
    if (
      !run ||
      run.workspaceId !== workspaceId ||
      run.agentSlug !== p.agentSlug ||
      run.clientId !== p.clientId
    )
      return null;
    return run;
  }

  /** La bozza dell'evento, se esiste ed è coerente con l'evento; altrimenti null. */
  private async draftOf(
    workspaceId: Id,
    p: { draftId: Id; agentSlug: string; clientId: Id | null },
  ): Promise<Draft | null> {
    const draft = await this.d.store.drafts.get(p.draftId).catch(() => null);
    if (
      !draft ||
      draft.workspaceId !== workspaceId ||
      draft.agentSlug !== p.agentSlug ||
      draft.clientId !== p.clientId
    )
      return null;
    return draft;
  }

  private async narrate(e: HqEvent): Promise<ChatPostOutcome | null> {
    switch (e.type) {
      case 'run.started':
        return this.runStarted(e);
      case 'run.progress':
        return this.runProgress(e);
      case 'run.finished':
        return this.runFinished(e);
      case 'run.failed':
        return this.once(`run:${e.payload.runId}:failed`, async (dedupeKey) => {
          const run = await this.runOf(e.workspaceId, e.payload);
          if (run?.status !== 'failed') return null;
          // l'errore dal DB, non dal payload dell'evento
          // prima frase, senza il punto finale (lo mette la frase pronta)
          const first = ((run.error ?? '').split(/(?<=[.!?])\s/)[0] ?? '').replace(/[.!?…]+$/, '');
          const limit = isClaudeLimitText(run.error);
          return this.d.chat.postSystem({
            workspaceId: e.workspaceId,
            clientId: run.clientId,
            kind: limit ? 'status' : 'alert',
            text: systemPhrase(limit ? 'limit' : 'failed', {
              hero: hero(run.agentSlug),
              error: limit
                ? `${first.charAt(0).toLowerCase()}${first.slice(1)}`.replace(': ', ', ')
                : first
                  ? `: ${snippet(first, 120)}`
                  : '',
            }),
            runId: run.id,
            dedupeKey,
          });
        });
      case 'run.cancelled':
        return this.once(`run:${e.payload.runId}:cancelled`, async (dedupeKey) => {
          const run = await this.runOf(e.workspaceId, e.payload);
          if (run?.status !== 'cancelled') return null;
          return this.d.chat.postSystem({
            workspaceId: e.workspaceId,
            clientId: run.clientId,
            kind: 'status',
            text: systemPhrase('cancelled', {
              hero: hero(run.agentSlug),
              who: await this.personName(e.workspaceId, e.payload.cancelledBy),
            }),
            runId: run.id,
            dedupeKey,
          });
        });
      case 'draft.created':
        return this.once(`draft:${e.payload.draftId}:created`, async (dedupeKey) => {
          const draft = await this.draftOf(e.workspaceId, e.payload);
          if (!draft) return null;
          return this.d.chat.postAgent({
            workspaceId: e.workspaceId,
            clientId: draft.clientId,
            agentSlug: draft.agentSlug,
            kind: 'result',
            text: agentPhrase(toneOf(draft.agentSlug), 'draftReady', {
              title: quoted(draft.title),
              approver: draft.requiresCapo ? 'del Capo' : 'di chi approva',
            }).replace('»', () => `»${more(e.payload.more)}`),
            runId: draft.runId,
            draftId: draft.id,
            dedupeKey,
          });
        });
      case 'draft.approved':
      case 'draft.rejected':
        return this.draftDecided(e);
      case 'draft.executed':
        return this.once(
          `draft:${e.payload.draftId}:executed:${e.payload.ok ? 'ok' : 'failed'}`,
          async (dedupeKey) => {
            const draft = await this.draftOf(e.workspaceId, e.payload);
            if (!draft || draft.status !== (e.payload.ok ? 'executed' : 'failed')) return null;
            return this.d.chat.postSystem({
              workspaceId: e.workspaceId,
              clientId: draft.clientId,
              kind: e.payload.ok ? 'result' : 'alert',
              text: systemPhrase(e.payload.ok ? 'executed' : 'executionFailed', {
                title: quoted(draft.title),
                hero: hero(draft.agentSlug),
              }),
              draftId: draft.id,
              dedupeKey,
            });
          },
        );
      case 'job.claimed':
        return this.jobClaimed(e);
      case 'connector.status_changed':
        return this.connectorChanged(e);
      case 'lesson.proposed':
        return this.lessonProposed(e);
      case 'client.classified':
        return this.clientClassified(e);
      default:
        // chat.message_posted e gli altri eventi non generano messaggi (niente cicli)
        return null;
    }
  }

  private async runStarted(e: HqEventOf<'run.started'>): Promise<ChatPostOutcome | null> {
    const p = e.payload;
    const run = await this.runOf(e.workspaceId, p);
    if (!run) return null;
    // passaggio di consegne: la run nasce dall'approvazione di una bozza di un altro agente, o è il passo di un piano
    if (run.jobId) {
      const job = await this.d.store.jobs.get(run.jobId).catch(() => null);
      // un passaggio che non si riesce a scrivere non toglie il messaggio di chi parte
      if (job)
        await this.handoff(e.workspaceId, run, job).catch((error: unknown) => this.d.onError?.(error, e));
    }
    const approvedDraftId = typeof run.input.approvedDraftId === 'string' ? run.input.approvedDraftId : null;
    return this.once(`run:${run.id}:started`, async (dedupeKey) =>
      this.d.chat.postAgent({
        workspaceId: e.workspaceId,
        clientId: run.clientId,
        agentSlug: run.agentSlug,
        kind: 'status',
        text: approvedDraftId
          ? `Eseguo «${await this.draftTitle(approvedDraftId)}», appena approvata: una sola chiamata, quella approvata.`
          : agentPhrase(toneOf(run.agentSlug), 'started', {
              task: this.taskName(run.agentSlug, run.automationId),
              client: await this.forClient(run.clientId),
            }),
        runId: run.id,
        dedupeKey,
      }),
    );
  }

  /** Chi viene prima passa la palla a chi parte: passo di un piano, oppure catena nata dall'ok a una bozza. */
  private async handoff(workspaceId: Id, run: Run, job: Job): Promise<void> {
    await this.planHandoff(workspaceId, run, job);
    const fromDraftId = typeof job.payload.draftId === 'string' ? job.payload.draftId : null;
    if (job.source !== 'after_approval' || !fromDraftId) return;
    const prev = await this.d.store.drafts.get(fromDraftId).catch(() => null);
    if (!prev || prev.workspaceId !== workspaceId || prev.clientId !== run.clientId) return;
    // continua lo stesso agente: lo dice già il suo «mi metto su…», e una menzione a sé stesso gli farebbe rispondere
    if (prev.agentSlug === run.agentSlug) return;
    await this.once(`run:${run.id}:handoff`, (dedupeKey) =>
      this.d.chat.postAgent({
        workspaceId,
        clientId: run.clientId,
        agentSlug: prev.agentSlug,
        kind: 'handoff',
        text: agentPhrase(toneOf(prev.agentSlug), 'handoff', {
          next: `@${hero(run.agentSlug)}`,
          task: this.taskName(run.agentSlug, run.automationId),
        }),
        mentions: [run.agentSlug],
        runId: run.id,
        // la bozza da cui nasce il passaggio: il DB verifica che sia dell'agente che scrive
        draftId: prev.id,
        dedupeKey,
      }),
    );
  }

  /**
   * Parte il passo di un piano (decisione 504): l'agente del passo prima passa la palla in chat, menzionando il
   * successivo, che risponde (una chiamata leggera, dentro i tetti delle risposte). Il messaggio porta la run di chi
   * scrive (il DB lo pretende); run e agente precedenti si rileggono dal DB, mai dal payload.
   */
  private async planHandoff(workspaceId: Id, run: Run, job: Job): Promise<void> {
    const chain = job.payload.chain as { previous?: { runId?: unknown } | null } | undefined;
    const prevRunId = chain?.previous?.runId;
    if (typeof prevRunId !== 'string' || !run.chainRunId) return;
    const prev = await this.d.store.runs.get(prevRunId).catch(() => null);
    if (
      !prev ||
      prev.workspaceId !== workspaceId ||
      prev.clientId !== run.clientId ||
      prev.chainRunId !== run.chainRunId ||
      prev.agentSlug === run.agentSlug
    )
      return;
    // chiave per coppia di passi: un nuovo tentativo dello stesso passo non ripassa la palla
    await this.once(`run:${prev.id}:handoff:${run.agentSlug}`, (dedupeKey) =>
      this.d.chat.postAgent({
        workspaceId,
        clientId: run.clientId,
        agentSlug: prev.agentSlug,
        kind: 'handoff',
        text: agentPhrase(toneOf(prev.agentSlug), 'handoff', {
          next: `@${hero(run.agentSlug)}`,
          task: this.taskName(run.agentSlug, run.automationId),
        }),
        mentions: [run.agentSlug],
        runId: prev.id,
        dedupeKey,
      }),
    );
  }

  private runProgress(e: HqEventOf<'run.progress'>): Promise<ChatPostOutcome | null> {
    const p = e.payload;
    const attempt = /tentativo (\d{1,2})\b/i.exec(p.message)?.[1];
    let step: 'critique' | 'revision' | 'escalation' | null = null;
    if (p.phase === 'critique') step = 'critique';
    else if (p.phase === 'escalation') step = 'escalation';
    else if (/^revisione/i.test(p.message)) step = 'revision';
    if (!step) return Promise.resolve(null);
    const s = step;
    return this.once(`run:${p.runId}:progress:${s}`, async (dedupeKey) => {
      const run = await this.runOf(e.workspaceId, p);
      if (run?.status !== 'running') return null;
      return this.d.chat.postAgent({
        workspaceId: e.workspaceId,
        clientId: run.clientId,
        agentSlug: run.agentSlug,
        kind: 'status',
        text: agentPhrase(toneOf(run.agentSlug), s, { attempt: attempt ?? '2' }),
        runId: run.id,
        dedupeKey,
      });
    });
  }

  private runFinished(e: HqEventOf<'run.finished'>): Promise<ChatPostOutcome | null> {
    const p = e.payload;
    // con bozze parlano già i messaggi "bozza pronta"; annullata: ci pensa run.cancelled
    if (p.status !== 'succeeded' && p.status !== 'failed') return Promise.resolve(null);
    const ok = p.status === 'succeeded';
    return this.once(`run:${p.runId}:finished`, async (dedupeKey) => {
      const run = await this.runOf(e.workspaceId, p);
      if (run?.status !== p.status) return null;
      return this.d.chat.postAgent({
        workspaceId: e.workspaceId,
        clientId: run.clientId,
        agentSlug: run.agentSlug,
        kind: ok ? 'result' : 'alert',
        text: agentPhrase(toneOf(run.agentSlug), ok ? 'done' : 'blocked'),
        runId: run.id,
        dedupeKey,
      });
    });
  }

  private draftDecided(
    e: HqEventOf<'draft.approved'> | HqEventOf<'draft.rejected'>,
  ): Promise<ChatPostOutcome | null> {
    const p = e.payload;
    const approved = e.type === 'draft.approved';
    return this.once(`draft:${p.draftId}:${approved ? 'approved' : 'rejected'}`, async (dedupeKey) => {
      const draft = await this.draftOf(e.workspaceId, p);
      // la decisione dal DB: stato, chi ha deciso, motivo (mai il testo del payload)
      if (!draft?.decidedBy) return null;
      const isApproved = draft.status !== 'pending' && draft.status !== 'rejected';
      if (approved !== isApproved) return null;
      const vars = {
        who: await this.personName(e.workspaceId, draft.decidedBy),
        title: quoted(draft.title),
        hero: hero(draft.agentSlug),
        reason: !approved && draft.decisionReason ? `: ${snippet(draft.decisionReason, 100)}` : '',
      };
      return this.d.chat.postSystem({
        workspaceId: e.workspaceId,
        clientId: draft.clientId,
        kind: 'status',
        text: systemPhrase(
          approved
            ? (e as HqEventOf<'draft.approved'>).payload.edited || draft.status === 'edited'
              ? 'approvedEdited'
              : 'approved'
            : 'rejected',
          vars,
        ),
        draftId: draft.id,
        dedupeKey,
      });
    });
  }

  private async jobClaimed(e: HqEventOf<'job.claimed'>): Promise<ChatPostOutcome | null> {
    const p = e.payload;
    if (p.kind !== 'agent_run' && p.kind !== 'automation') return null;
    const job = await this.d.store.jobs.get(p.jobId).catch(() => null);
    if (!job?.agentSlug || job.workspaceId !== e.workspaceId) return null;
    const slug = job.agentSlug;
    return this.once(`job:${p.jobId}:claimed:${p.attempt}`, (dedupeKey) =>
      this.d.chat.postSystem({
        workspaceId: e.workspaceId,
        clientId: job.clientId,
        kind: 'status',
        text: systemPhrase('claimed', { hero: hero(slug) }),
        dedupeKey,
      }),
    );
  }

  private async connectorChanged(e: HqEventOf<'connector.status_changed'>): Promise<ChatPostOutcome | null> {
    const p = e.payload;
    if (p.from === p.to || p.to === 'grey') return null;
    if (p.to === 'green' && (p.from === null || p.from === 'grey')) return null;
    // lo stato dal DB: la spia dell'evento deve essere quella salvata; il dettaglio è quello salvato
    const statuses = await this.d.store.collaboration
      .listConnectorStatus(e.workspaceId, { userId: p.userId })
      .catch(() => []);
    const saved = statuses.find(
      (s) => s.connectorId === p.connectorId && s.userId === p.userId && s.deviceId === p.deviceId,
    );
    if (!saved || saved.light !== p.to) return null;
    const who = await this.personName(e.workspaceId, p.userId);
    const name = connectorLabel(p.connectorId);
    const detail = saved.detail ? ` (${snippet(saved.detail, 80)})` : '';
    const text =
      p.to === 'red'
        ? `${name} è rosso per ${who}${detail}: va ricollegato prima delle prossime run.`
        : p.to === 'yellow'
          ? `${name} è giallo per ${who}${detail}: da ricontrollare.`
          : `${name} è tornato verde per ${who}.`;
    return this.once(`event:${e.id}`, async (dedupeKey) => {
      const input = {
        workspaceId: e.workspaceId,
        clientId: null,
        kind: p.to === 'green' ? ('status' as const) : ('alert' as const),
        text,
        dedupeKey,
      };
      try {
        return await this.d.chat.postAgent({ ...input, agentSlug: CONNECTIONS_AGENT });
      } catch {
        // Victor Stone non installato nel workspace: scrive il sistema
        return this.d.chat.postSystem(input);
      }
    });
  }

  private lessonProposed(e: HqEventOf<'lesson.proposed'>): Promise<ChatPostOutcome | null> {
    const p = e.payload;
    return this.once(`lesson:${p.lessonId}:proposed`, async (dedupeKey) => {
      // la lezione dal DB (testo, ambito, agente, cliente), mai il testo del payload
      const lessons = await this.d.store.learning
        .listLessons(e.workspaceId, { status: 'proposed' })
        .catch(() => []);
      const lesson = lessons.find((l) => l.id === p.lessonId);
      if (!lesson) return null;
      const target = lesson.agentSlug
        ? `per @${hero(lesson.agentSlug)}`
        : lesson.scope === 'client'
          ? 'per questo cliente'
          : lesson.scope === 'sector'
            ? 'per il settore'
            : 'per tutta la squadra';
      return this.d.chat.postAgent({
        workspaceId: e.workspaceId,
        clientId: lesson.clientId ?? null,
        agentSlug: LEARNING_AGENT,
        kind: 'question',
        text: `Propongo una lezione ${target}: «${quoted(lesson.text)}». Da confermare in Apprendimento.`,
        dedupeKey,
      });
    });
  }

  private async clientClassified(e: HqEventOf<'client.classified'>): Promise<ChatPostOutcome | null> {
    const p = e.payload;
    const primary = p.sectors.find((s) => s.isPrimary) ?? p.sectors[0];
    if (!primary) return null;
    const c = await this.d.store.clients.get(p.clientId).catch(() => null);
    if (!c || c.workspaceId !== e.workspaceId) return null;
    const client = c.name;
    const sector = primary.slug.replace(/-/g, ' ');
    return this.once(`event:${e.id}`, (dedupeKey) =>
      this.d.chat.postAgent({
        workspaceId: e.workspaceId,
        clientId: p.clientId,
        agentSlug: LEARNING_AGENT,
        kind: p.autoApplied ? 'status' : 'question',
        text: p.autoApplied
          ? `Ho classificato ${client}: settore ${sector}.`
          : `Per ${client} propongo il settore ${sector} (confidenza ${Math.round(primary.confidence * 100)}%): serve una conferma in Approvazioni.`,
        dedupeKey,
      }),
    );
  }

  private taskName(agentSlug: string, automationId: string | null): string {
    if (!automationId) return 'un lavoro su richiesta';
    const name =
      this.d.agents?.get(agentSlug)?.manifest.automations.find((a) => a.id === automationId)?.name ??
      AUTOMATION_CATALOG.find((a) => a.id === automationId)?.name;
    return name ? `«${quoted(name)}»` : 'un lavoro programmato';
  }

  private async forClient(clientId: Id | null): Promise<string> {
    if (!clientId) return '';
    const c = await this.d.store.clients.get(clientId).catch(() => null);
    return c ? ` per ${snippet(c.name, 60)}` : '';
  }

  private async draftTitle(draftId: Id): Promise<string> {
    const d = await this.d.store.drafts.get(draftId).catch(() => null);
    return d ? quoted(d.title) : 'una bozza';
  }

  private async personName(workspaceId: Id, userId: Id | null): Promise<string> {
    if (!userId) return 'Qualcuno';
    try {
      const members = await this.d.store.workspaces.listMembers(workspaceId);
      return members.find((m) => m.userId === userId)?.displayName ?? 'Qualcuno';
    } catch {
      return 'Qualcuno';
    }
  }
}
