import { getAgent, type HeroTone, heroNameOf } from '../catalog/agents.ts';
import { AUTOMATION_CATALOG } from '../catalog/automations.ts';
import type { EventBus, HqEvent, HqEventOf, Id, Job, Unsubscribe } from '../contracts/index.ts';
import type { HqStore } from '../store/extensions.ts';
import { agentPhrase, connectorLabel, snippet, systemPhrase } from './phrases.ts';
import type { ChatPostOutcome, ChatService } from './service.ts';

/** Agente che parla dei collegamenti (Victor Stone, "Bit") e agente dell'apprendimento (Alfred, "Orso"). */
const CONNECTIONS_AGENT = 'victor-stone';
const LEARNING_AGENT = 'alfred';

/** Quanti messaggi già pubblicati si ricordano in memoria (oltre, fa fede la chiave unica del DB). */
const MEMORY = 5000;

export interface ChatNarratorDeps {
  chat: Pick<ChatService, 'postAgent' | 'postSystem'>;
  store: Pick<HqStore, 'runs' | 'drafts' | 'jobs' | 'clients' | 'workspaces'>;
  /** Manifest caricati (nomi delle automazioni); senza, vale il catalogo. */
  agents?: {
    get(slug: string): { manifest: { automations: Array<{ id: string; name: string }> } } | undefined;
  };
  onError?: (error: unknown, event: HqEvent | null) => void;
}

const toneOf = (slug: string): HeroTone => getAgent(slug)?.hero.tone ?? 'concreto';
const hero = (slug: string): string => heroNameOf(slug);

/**
 * Narratore della chat: si iscrive al bus e trasforma gli eventi significativi in messaggi del sistema o dell'agente,
 * con frasi pronte in italiano (nessuna chiamata a un modello) e il tono dell'eroe. Un messaggio per evento
 * significativo, senza doppioni: chiave `(run, tipo)` (`run:<id>:started`, `draft:<id>:created`…) ricordata in memoria
 * e unica nel DB, così due computer che ricevono lo stesso evento non scrivono due volte.
 * Non copia mai testi dei clienti: titoli e motivi sono brevi e passano dalla stessa ripulitura dei messaggi.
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
    post: (dedupeKey: string) => Promise<ChatPostOutcome>,
  ): Promise<ChatPostOutcome | null> {
    if (this.done.has(key)) return null;
    const out = await post(key);
    if (out.status !== 'rejected') this.remember(key);
    return out.status === 'duplicate' ? null : out;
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
        return this.once(`run:${e.payload.runId}:failed`, (dedupeKey) => {
          const first = e.payload.error.split(/(?<=[.!?])\s/)[0] ?? '';
          return this.d.chat.postSystem({
            workspaceId: e.workspaceId,
            clientId: e.payload.clientId,
            kind: 'alert',
            text: systemPhrase('failed', {
              hero: hero(e.payload.agentSlug),
              error: first ? `: ${snippet(first, 120)}` : '',
            }),
            runId: e.payload.runId,
            dedupeKey,
          });
        });
      case 'run.cancelled':
        return this.once(`run:${e.payload.runId}:cancelled`, async (dedupeKey) =>
          this.d.chat.postSystem({
            workspaceId: e.workspaceId,
            clientId: e.payload.clientId,
            kind: 'status',
            text: systemPhrase('cancelled', {
              hero: hero(e.payload.agentSlug),
              who: await this.personName(e.workspaceId, e.payload.cancelledBy),
            }),
            runId: e.payload.runId,
            dedupeKey,
          }),
        );
      case 'draft.created':
        return this.once(`draft:${e.payload.draftId}:created`, (dedupeKey) =>
          this.d.chat.postAgent({
            workspaceId: e.workspaceId,
            clientId: e.payload.clientId,
            agentSlug: e.payload.agentSlug,
            kind: 'result',
            text: agentPhrase(toneOf(e.payload.agentSlug), 'draftReady', {
              title: snippet(e.payload.title, 90),
              approver: e.payload.requiresCapo ? 'del Capo' : 'di chi approva',
            }),
            runId: e.payload.runId,
            draftId: e.payload.draftId,
            dedupeKey,
          }),
        );
      case 'draft.approved':
      case 'draft.rejected':
        return this.draftDecided(e);
      case 'draft.executed':
        return this.once(
          `draft:${e.payload.draftId}:executed:${e.payload.ok ? 'ok' : 'failed'}`,
          async (dedupeKey) =>
            this.d.chat.postSystem({
              workspaceId: e.workspaceId,
              clientId: e.payload.clientId,
              kind: e.payload.ok ? 'result' : 'alert',
              text: systemPhrase(e.payload.ok ? 'executed' : 'executionFailed', {
                title: await this.draftTitle(e.payload.draftId),
                hero: hero(e.payload.agentSlug),
              }),
              draftId: e.payload.draftId,
              dedupeKey,
            }),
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
    const run = await this.d.store.runs.get(p.runId).catch(() => null);
    // passaggio di consegne: la run nasce dall'approvazione di una bozza di un altro agente
    if (run?.jobId) {
      const job = await this.d.store.jobs.get(run.jobId).catch(() => null);
      const fromDraftId = typeof job?.payload.draftId === 'string' ? job.payload.draftId : null;
      if (job?.source === 'after_approval' && fromDraftId) {
        const prev = await this.d.store.drafts.get(fromDraftId).catch(() => null);
        if (prev && prev.clientId === p.clientId)
          await this.once(`run:${p.runId}:handoff`, (dedupeKey) =>
            this.d.chat.postAgent({
              workspaceId: e.workspaceId,
              clientId: p.clientId,
              agentSlug: prev.agentSlug,
              kind: 'handoff',
              text: agentPhrase(toneOf(prev.agentSlug), 'handoff', {
                next: `@${hero(p.agentSlug)}`,
                task: this.taskName(p.agentSlug, p.automationId),
              }),
              mentions: [p.agentSlug],
              runId: p.runId,
              dedupeKey,
            }),
          );
      }
    }
    const approvedDraftId = typeof run?.input.approvedDraftId === 'string' ? run.input.approvedDraftId : null;
    return this.once(`run:${p.runId}:started`, async (dedupeKey) =>
      this.d.chat.postAgent({
        workspaceId: e.workspaceId,
        clientId: p.clientId,
        agentSlug: p.agentSlug,
        kind: 'status',
        text: approvedDraftId
          ? `Eseguo «${await this.draftTitle(approvedDraftId)}», appena approvata: una sola chiamata, quella approvata.`
          : agentPhrase(toneOf(p.agentSlug), 'started', {
              task: this.taskName(p.agentSlug, p.automationId),
              client: await this.forClient(p.clientId),
            }),
        runId: p.runId,
        dedupeKey,
      }),
    );
  }

  private runProgress(e: HqEventOf<'run.progress'>): Promise<ChatPostOutcome | null> {
    const p = e.payload;
    const attempt = /tentativo (\d+)/i.exec(p.message)?.[1];
    let step: 'critique' | 'revision' | 'escalation' | null = null;
    if (p.phase === 'critique') step = 'critique';
    else if (p.phase === 'escalation') step = 'escalation';
    else if (/^revisione/i.test(p.message)) step = 'revision';
    if (!step) return Promise.resolve(null);
    const s = step;
    return this.once(`run:${p.runId}:progress:${s}`, (dedupeKey) =>
      this.d.chat.postAgent({
        workspaceId: e.workspaceId,
        clientId: p.clientId,
        agentSlug: p.agentSlug,
        kind: 'status',
        text: agentPhrase(toneOf(p.agentSlug), s, { attempt: attempt ?? '2' }),
        runId: p.runId,
        dedupeKey,
      }),
    );
  }

  private runFinished(e: HqEventOf<'run.finished'>): Promise<ChatPostOutcome | null> {
    const p = e.payload;
    // con bozze parlano già i messaggi "bozza pronta"; annullata: ci pensa run.cancelled
    if (p.status !== 'succeeded' && p.status !== 'failed') return Promise.resolve(null);
    const ok = p.status === 'succeeded';
    return this.once(`run:${p.runId}:finished`, (dedupeKey) =>
      this.d.chat.postAgent({
        workspaceId: e.workspaceId,
        clientId: p.clientId,
        agentSlug: p.agentSlug,
        kind: ok ? 'result' : 'alert',
        text: agentPhrase(toneOf(p.agentSlug), ok ? 'done' : 'blocked'),
        runId: p.runId,
        dedupeKey,
      }),
    );
  }

  private draftDecided(
    e: HqEventOf<'draft.approved'> | HqEventOf<'draft.rejected'>,
  ): Promise<ChatPostOutcome | null> {
    const p = e.payload;
    const approved = e.type === 'draft.approved';
    return this.once(`draft:${p.draftId}:${approved ? 'approved' : 'rejected'}`, async (dedupeKey) => {
      const vars = {
        who: await this.personName(e.workspaceId, p.decidedBy),
        title: await this.draftTitle(p.draftId),
        hero: hero(p.agentSlug),
        reason: e.type === 'draft.rejected' && e.payload.reason ? `: ${snippet(e.payload.reason, 100)}` : '',
      };
      return this.d.chat.postSystem({
        workspaceId: e.workspaceId,
        clientId: p.clientId,
        kind: 'status',
        text: systemPhrase(
          approved
            ? (e as HqEventOf<'draft.approved'>).payload.edited
              ? 'approvedEdited'
              : 'approved'
            : 'rejected',
          vars,
        ),
        draftId: p.draftId,
        dedupeKey,
      });
    });
  }

  private async jobClaimed(e: HqEventOf<'job.claimed'>): Promise<ChatPostOutcome | null> {
    const p = e.payload;
    if (p.kind !== 'agent_run' && p.kind !== 'automation') return null;
    const job = await this.d.store.jobs.get(p.jobId).catch(() => null);
    if (!job?.agentSlug) return null;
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
    const who = await this.personName(e.workspaceId, p.userId);
    const name = connectorLabel(p.connectorId);
    const detail = p.detail ? ` (${snippet(p.detail, 80)})` : '';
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
    const target = p.agentSlug
      ? `per @${hero(p.agentSlug)}`
      : p.scope === 'client'
        ? 'per questo cliente'
        : p.scope === 'sector'
          ? 'per il settore'
          : 'per tutta la squadra';
    return this.once(`lesson:${p.lessonId}:proposed`, (dedupeKey) =>
      this.d.chat.postAgent({
        workspaceId: e.workspaceId,
        clientId: p.clientId,
        agentSlug: LEARNING_AGENT,
        kind: 'question',
        text: `Propongo una lezione ${target}: «${snippet(p.text, 110)}». Da confermare in Apprendimento.`,
        dedupeKey,
      }),
    );
  }

  private async clientClassified(e: HqEventOf<'client.classified'>): Promise<ChatPostOutcome | null> {
    const p = e.payload;
    const primary = p.sectors.find((s) => s.isPrimary) ?? p.sectors[0];
    if (!primary) return null;
    const client = (await this.d.store.clients.get(p.clientId).catch(() => null))?.name ?? 'il cliente';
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
    return name ? `«${snippet(name, 60)}»` : 'un lavoro programmato';
  }

  private async forClient(clientId: Id | null): Promise<string> {
    if (!clientId) return '';
    const c = await this.d.store.clients.get(clientId).catch(() => null);
    return c ? ` per ${snippet(c.name, 60)}` : '';
  }

  private async draftTitle(draftId: Id): Promise<string> {
    const d = await this.d.store.drafts.get(draftId).catch(() => null);
    return d ? snippet(d.title, 90) : 'una bozza';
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
