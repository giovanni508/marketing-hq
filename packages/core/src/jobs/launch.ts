import {
  type AgentLaunchRequest,
  type AgentLaunchResult,
  type Id,
  type Job,
  type JsonObject,
  launchStateOf,
} from '../contracts/index.ts';
import type { LoadedAgent } from '../registry/manifests.ts';
import { assertAutomationLaunchable, RunnerRefusal } from '../runner/runner.ts';
import type { HqStore } from '../store/extensions.ts';
import { needsMailboxOwner, requiredCapabilitiesFor } from './scheduler.ts';

/** Slug dell'orchestratore a cui vanno gli ordini scritti nella consolle. */
export const FURY_SLUG = 'nick-fury';
/** Automazione degli ordini della consolle: la catena di agenti da un obiettivo (#69). */
export const FURY_ORDER_AUTOMATION = 'nick-fury.catena-da-obiettivo';

export interface AgentLauncherDeps {
  store: Pick<HqStore, 'clients' | 'jobs' | 'runs' | 'workspaces'>;
  agents: { get(slug: string): LoadedAgent | undefined };
  /** Chat della squadra: "<eroe> è in coda" appena il lancio diventa un job (facoltativo, mai bloccante). */
  narrator?: { jobQueued(job: Job): Promise<unknown> };
}

/**
 * API di lancio per la UI: controlla subito ciò che si può controllare (agente installato, attivo, acceso per il
 * cliente, automazione esistente), poi ACCODA un job e restituisce lo stato "in coda". La run nasce quando un
 * computer con i connettori richiesti prende il job (`claim_job`); `refresh` la segue.
 */
export class AgentLauncher {
  private readonly d: AgentLauncherDeps;

  constructor(deps: AgentLauncherDeps) {
    this.d = deps;
  }

  async launch(req: AgentLaunchRequest, launchedBy: Id): Promise<AgentLaunchResult> {
    const loaded = this.d.agents.get(req.agentSlug);
    if (!loaded) throw new RunnerRefusal('agent_unknown', `agente "${req.agentSlug}" non installato`);
    const manifest = loaded.manifest;
    if (manifest.phase1 !== 'active')
      throw new RunnerRefusal(
        'agent_not_active',
        `${manifest.name} è "in arrivo": non si può ancora lanciare`,
      );
    if (req.clientId) {
      const toggles = await this.d.store.clients.listAgentToggles(req.clientId);
      if (!toggles.find((t) => t.agentSlug === manifest.id)?.enabled)
        throw new RunnerRefusal(
          'agent_off_for_client',
          `${manifest.name} è spento per questo cliente: accendilo dalla scheda cliente per lanciarlo`,
        );
    }
    const automation = req.automationId
      ? manifest.automations.find((a) => a.id === req.automationId)
      : undefined;
    if (req.automationId && !automation)
      throw new RunnerRefusal(
        'automation_unknown',
        `automazione "${req.automationId}" non nel manifest di ${manifest.name}`,
      );
    // Fase 1 (decisioni 119 e 120): un'automazione "in arrivo" non si accoda; il Runner la rifiuta comunque
    if (automation) assertAutomationLaunchable(manifest, automation);

    const requiredCapabilities = requiredCapabilitiesFor(
      automation?.tools ?? manifest.requires.mcp,
      manifest.requires.mcp,
    );
    // Casella personale (Gmail, decisione 130): il job va ai computer della proprietaria, qualunque computer abbia
    // indicato chi lancia (un altro computer leggerebbe un'altra casella, o lascerebbe il job in coda per sempre).
    let targetUserId: Id | null = null;
    if (needsMailboxOwner(requiredCapabilities)) {
      targetUserId = (await this.d.store.workspaces.getSettings(req.workspaceId)).mailboxOwnerUserId ?? null;
      if (!targetUserId)
        throw new RunnerRefusal(
          'mailbox_owner_missing',
          `${manifest.name} legge la casella Gmail di una persona precisa: il Capo deve indicare nelle impostazioni del workspace di chi è la casella, poi si può lanciare`,
        );
      // La run nasce a nome di chi lancia e una run altrui è rifiutata dalle RLS: se la casella è di un'altra persona
      // il job non potrebbe partire mai. Meglio dirlo subito (decisione 187).
      if (targetUserId !== launchedBy)
        throw new RunnerRefusal(
          'mailbox_owner_missing',
          `${manifest.name} legge la casella Gmail di un'altra persona: può lanciarlo solo la proprietaria della casella (o lo scheduler, a orari fissi)`,
        );
    }
    const payload: JsonObject = {};
    if (req.options) payload.options = req.options;
    if (req.instructions) payload.instructions = req.instructions;
    if (req.approvedDraftId) payload.approvedDraftId = req.approvedDraftId;
    if (req.sourceDraftId !== undefined) payload.sourceDraftId = req.sourceDraftId;
    const job = await this.d.store.jobs.enqueue({
      workspaceId: req.workspaceId,
      kind: automation ? 'automation' : 'agent_run',
      source: 'manual',
      clientId: req.clientId,
      agentSlug: manifest.id,
      automationId: automation?.id ?? null,
      payload,
      // un lancio manuale passa davanti ai job programmati
      priority: 10,
      requiredCapabilities,
      targetDeviceId: targetUserId ? null : (req.targetDeviceId ?? null),
      ...(targetUserId ? { targetUserId } : {}),
      dedupeKey: req.dedupeKey ?? null,
    });
    if (!job && req.dedupeKey) {
      // stesso lancio già accodato (es. "Vai" ripetuto da Telegram): si restituisce quello, nessun secondo job
      const existing = await this.d.store.jobs.findByDedupeKey(req.workspaceId, req.dedupeKey);
      if (existing) {
        // si riusa solo il lancio che è davvero lo stesso: stessa persona, agente, automazione e cliente. Una chiave
        // occupata da un altro (es. un job inserito da un membro con la chiave di una proposta altrui) è un errore,
        // mai un ordine "adottato" a nome di chi preme Vai.
        const same =
          existing.createdBy === launchedBy &&
          existing.agentSlug === manifest.id &&
          (existing.automationId ?? null) === (automation?.id ?? null) &&
          (existing.clientId ?? null) === (req.clientId ?? null);
        if (!same)
          throw new RunnerRefusal(
            'launch_key_taken',
            "la chiave di questo lancio è già usata da un altro job: rimanda l'ordine",
          );
        return this.refresh(existing.id);
      }
    }
    if (!job) throw new Error('lancio non accodato');
    await this.d.narrator?.jobQueued(job).catch(() => {
      /* la chat è solo un racconto: il lancio è già in coda */
    });
    // chi lancia lo registra il DB (created_by = auth.uid())
    return { job, run: null, state: 'queued' };
  }

  /**
   * Ordine scritto nella consolle: un lancio di Zeno (Nick Fury) sull'automazione `catena-da-obiettivo` con il testo come
   * istruzioni (decisione 133). Con un cliente è una catena per quel cliente (contesto, accensioni e stato della
   * squadra del cliente); senza è un piano di workspace. Se Zeno è spento per il cliente dell'ordine il lancio è
   * rifiutato con un messaggio che dice come procedere, invece di diventare un piano di workspace all'insaputa di chi
   * ordina.
   */
  async orderToFury(
    order: {
      workspaceId: Id;
      clientId: Id | null;
      text: string;
      dedupeKey?: string | null;
      /** Il computer di chi ordina: la run nasce con le sue RLS (`launched_by`), un altro computer la rifiuterebbe. */
      targetDeviceId?: Id | null;
    },
    launchedBy: Id,
  ): Promise<AgentLaunchResult> {
    const request = {
      workspaceId: order.workspaceId,
      agentSlug: FURY_SLUG,
      clientId: order.clientId,
      automationId: FURY_ORDER_AUTOMATION,
      instructions: order.text,
      // ordine da Telegram: `telegram:order:<proposta>` (decisione 143), un secondo "Vai" non lancia due volte
      dedupeKey: order.dedupeKey ?? null,
      ...(order.targetDeviceId ? { targetDeviceId: order.targetDeviceId } : {}),
    };
    try {
      return await this.launch(request, launchedBy);
    } catch (e) {
      if (!(e instanceof RunnerRefusal) || e.code !== 'agent_off_for_client' || !order.clientId) throw e;
      const client = await this.d.store.clients.get(order.clientId).catch(() => null);
      throw new RunnerRefusal(
        'agent_off_for_client',
        `Zeno (Nick Fury) è spento per ${client?.name ?? 'questo cliente'}: accendilo dalla scheda cliente per una catena su questo cliente, oppure manda l'ordine senza cliente per un piano di workspace`,
      );
    }
  }

  /** Stato aggiornato di un lancio (la UI lo segue anche in Realtime su `job_queue` e `runs`). */
  async refresh(jobId: Id): Promise<AgentLaunchResult> {
    const job = await this.d.store.jobs.get(jobId);
    if (!job) throw new Error(`job ${jobId} non trovato`);
    const run = job.runId ? await this.d.store.runs.get(job.runId) : null;
    return { job, run, state: launchStateOf(job, run) };
  }
}
