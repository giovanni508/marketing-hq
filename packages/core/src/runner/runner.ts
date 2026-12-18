import { makeEvent } from '../bus/event-bus.ts';
import {
  type ActionLevel,
  type ActionSpec,
  type AutomationSpec,
  type ClaudeExecutor,
  type ClaudeRunRequest,
  type Draft,
  type DriveClient,
  type DriveLink,
  type EventBus,
  type HqEventOf,
  type HqEventType,
  type Id,
  type JsonObject,
  type JsonValue,
  type ModelPhase,
  type ModelTier,
  type ModelUsage,
  outputFileName,
  type Run,
  type RunContext,
  type RunEvent,
} from '../contracts/index.ts';
import { ActionGate } from '../gate/gate.ts';
import { allowedToolsFor, type McpReadTools, type McpServerNames } from '../registry/claude-agent-file.ts';
import type { LoadedAgent } from '../registry/manifests.ts';
import { assertSocialStage, type SocialStage } from '../social/flow.ts';
import type { HqStore } from '../store/extensions.ts';
import { composeRunContext, type PlaybookProvider } from './context.ts';
import {
  buildCritiquePrompt,
  buildDraftPrompt,
  buildMaterialsPrompt,
  buildSystemPrompt,
  CRITIQUE_SYSTEM,
  MATERIALS_SUMMARY_SYSTEM,
  type MaterialText,
  renderContext,
  type TaskSpec,
} from './prompt.ts';
import { effectiveQualityRules, extractJsonObject, type QualityResult, runQualityCycle } from './quality.ts';

export interface RunnerDeps {
  store: HqStore;
  executor: ClaudeExecutor;
  /** File: tutto ciò che il runner salva passa da qui (mai da Supabase). */
  drive: DriveClient;
  bus: EventBus;
  /** Dove trovare manifest e prompt di base (di solito l'`AgentRegistry`). */
  agents: { get(slug: string): LoadedAgent | undefined };
  playbooks?: PlaybookProvider;
  gate?: ActionGate;
  mcpServerNames?: McpServerNames;
  /**
   * Strumenti MCP di sola lettura per connettore. Le run producono solo bozze: nessuno strumento che
   * scrive, invia, pubblica o spende. Un connettore senza elenco non è disponibile nella run.
   */
  mcpReadTools?: McpReadTools;
  /** Cartella di lavoro dei processi Claude Code (default: cwd). */
  cwd?: string;
  /** Cambio USD → EUR per il costo (virtuale) riportato da Claude Code. */
  usdToEur?: number;
  now?: () => Date;
}

export interface LaunchRequest {
  workspaceId: Id;
  agentSlug: string;
  clientId: Id | null;
  /** Id dell'automazione del manifest che si sta eseguendo. */
  automationId?: string | null;
  /** Azione del manifest che dà forma alla bozza (di default quella dell'automazione). */
  actionId?: string | null;
  options?: JsonObject;
  /** Istruzioni libere di chi preme Lancia. */
  instructions?: string;
  /** Chi ha premuto Lancia (null per lo scheduler) e da quale computer. */
  launchedBy: Id | null;
  deviceId: Id | null;
  jobId?: Id | null;
  signal?: AbortSignal;
  /** Chiamata appena la run esiste (serve alla UI per mostrare "Live" e per lo Stop). */
  onStart?: (run: Run) => void;
}

export type LaunchOutcome = 'delivered' | 'quality_failed' | 'failed' | 'cancelled';

export interface LaunchResult {
  outcome: LaunchOutcome;
  run: Run;
  draft: Draft | null;
  quality: QualityResult | null;
  /** File salvati su Drive. */
  files: DriveLink[];
}

export class RunnerRefusal extends Error {
  readonly code:
    | 'agent_unknown'
    | 'agent_not_active'
    | 'agent_off_for_client'
    | 'automation_unknown'
    | 'no_client';
  constructor(code: RunnerRefusal['code'], message: string) {
    super(message);
    this.name = 'RunnerRefusal';
    this.code = code;
  }
}

interface UsageAcc {
  phase: ModelPhase;
  model: string;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}…` : s);

/** Estrae titolo, motivazione e payload dalla consegna. */
export function extractDeliverable(
  text: string,
  fallbackTitle: string,
): { title: string; rationale: string; payload: JsonValue; markdown: string } {
  const json = extractJsonObject(text);
  if (json && typeof json === 'object' && 'payload' in json) {
    const o = json as { title?: unknown; rationale?: unknown; payload: JsonValue };
    return {
      title: typeof o.title === 'string' && o.title.trim() ? o.title.trim() : fallbackTitle,
      rationale: typeof o.rationale === 'string' ? o.rationale : '',
      payload: o.payload,
      markdown: text,
    };
  }
  const heading = /^#{1,3}\s+(.+)$/m.exec(text)?.[1]?.trim();
  return { title: heading ?? fallbackTitle, rationale: '', payload: { markdown: text }, markdown: text };
}

/**
 * Runner: compone il contesto, sceglie il modello per fase, esegue il ciclo di qualità,
 * salva run, eventi, bozze e file (su Drive). Non esegue mai azioni reali: produce bozze da approvare.
 */
export class Runner {
  private readonly d: RunnerDeps;
  private readonly active = new Map<Id, AbortController>();
  private readonly gate: ActionGate;

  constructor(deps: RunnerDeps) {
    this.d = deps;
    this.gate = deps.gate ?? new ActionGate(deps.store);
  }

  /** Run in corso su questo computer. */
  running(): Id[] {
    return [...this.active.keys()];
  }

  /** Stop: interrompe il processo Claude Code della run. */
  stop(runId: Id): boolean {
    const c = this.active.get(runId);
    if (!c) return false;
    c.abort();
    return true;
  }

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  async launch(req: LaunchRequest): Promise<LaunchResult> {
    const { store } = this.d;
    const loaded = this.d.agents.get(req.agentSlug);
    if (!loaded) throw new RunnerRefusal('agent_unknown', `agente "${req.agentSlug}" non installato`);
    const manifest = loaded.manifest;
    if (manifest.phase1 !== 'active')
      throw new RunnerRefusal(
        'agent_not_active',
        `${manifest.name} è "in arrivo": non si può ancora lanciare`,
      );

    if (req.clientId) {
      const toggles = await store.clients.listAgentToggles(req.clientId);
      const t = toggles.find((x) => x.agentSlug === manifest.id);
      if (!t?.enabled)
        throw new RunnerRefusal(
          'agent_off_for_client',
          `${manifest.name} è spento per questo cliente: accendilo dalla scheda cliente per lanciarlo`,
        );
    }

    let automation: AutomationSpec | null = null;
    if (req.automationId) {
      automation = manifest.automations.find((a) => a.id === req.automationId) ?? null;
      if (!automation)
        throw new RunnerRefusal(
          'automation_unknown',
          `automazione "${req.automationId}" non nel manifest di ${manifest.name}`,
        );
    }
    const actionId = req.actionId ?? automation?.actionId ?? null;
    const action: ActionSpec | null = actionId
      ? (manifest.actions.find((a) => a.id === actionId) ?? null)
      : null;
    const level: ActionLevel = automation?.level ?? action?.level ?? 'draft';

    // Social: nessun passaggio saltato (piano → cliente → produzione → pubblicazione).
    const opts: JsonObject = req.options ?? {};
    if (typeof opts.socialPlanId === 'string' && typeof opts.socialStage === 'string') {
      await assertSocialStage(store, opts.socialPlanId, opts.socialStage as SocialStage, {
        workspaceId: req.workspaceId,
        clientId: req.clientId,
      });
    }

    // Prompt attivo (può essere una versione promossa da Alfred) o prompt di base del file.
    const active = await store.agents.getActivePrompt(req.workspaceId, manifest.id);
    const prompt = active?.body ?? loaded.prompt;

    const startedAt = this.now();
    const run = await store.runs.create({
      workspaceId: req.workspaceId,
      agentSlug: manifest.id,
      clientId: req.clientId,
      automationId: automation?.id ?? null,
      chainRunId: null,
      jobId: req.jobId ?? null,
      status: 'running',
      input: { options: opts, instructions: req.instructions ?? null, actionId },
      launchedBy: req.launchedBy,
      deviceId: req.deviceId,
      promptVersionId: active?.id ?? null,
      modelUsage: [],
      costEstimatedEur: 0,
      costActualEur: null,
      score: null,
      attempts: 1,
      error: null,
      startedAt: startedAt.toISOString(),
      finishedAt: null,
      durationMs: null,
    });
    const controller = new AbortController();
    this.active.set(run.id, controller);
    const signal = req.signal ? AbortSignal.any([req.signal, controller.signal]) : controller.signal;
    req.onStart?.(run);

    const actor = req.launchedBy
      ? ({ type: 'person', userId: req.launchedBy } as const)
      : ({ type: 'agent', agentSlug: manifest.id } as const);
    const baseRef = { runId: run.id, agentSlug: manifest.id, clientId: req.clientId };
    await this.publish('run.started', req.workspaceId, actor, {
      ...baseRef,
      automationId: automation?.id ?? null,
      deviceId: req.deviceId,
    });
    await this.activity(req, run.id, 'run.started', await this.startSummary(req, manifest.name), actor);

    let seq = 0;
    const emit = async (kind: RunEvent['kind'], message: string, data: JsonValue | null = null) => {
      try {
        await store.runs.appendEvent({
          workspaceId: req.workspaceId,
          runId: run.id,
          seq: seq++,
          kind,
          message: clip(message, 4000),
          data,
        });
      } catch {
        /* lo streaming Live è solo osservabilità: non deve far fallire la run */
      }
    };

    const usage: UsageAcc[] = [];
    let costUsd = 0;
    let quality: QualityResult | null = null;

    try {
      const ctx = await composeRunContext(
        { store, playbooks: this.d.playbooks },
        {
          runId: run.id,
          workspaceId: req.workspaceId,
          agent: { manifest, prompt, promptVersionId: active?.id ?? null },
          automation,
          clientId: req.clientId,
          options: opts,
          launchedBy: req.launchedBy,
          deviceId: req.deviceId,
          now: startedAt,
        },
      );
      await emit(
        'log',
        `Contesto composto: ${ctx.memory.length} voci di memoria, ${ctx.lessons.length} lezioni, ${ctx.driveMaterials.length} materiali, ${ctx.playbooks.length} playbook`,
      );

      const tools = allowedToolsFor(manifest, this.d.mcpServerNames, this.d.mcpReadTools);
      const system = buildSystemPrompt(ctx);

      const runPhase = async (input: {
        phase: ModelPhase;
        model: ModelTier;
        system: string;
        prompt: string;
        tools: string[];
        label: string;
      }): Promise<string> => {
        if (signal.aborted) throw new Error('run interrotta (Stop)');
        await emit('phase', `${input.label} (${input.model})`, { phase: input.phase, model: input.model });
        await this.publish('run.progress', req.workspaceId, actor, {
          ...baseRef,
          phase: input.phase,
          message: input.label,
          percent: null,
        });
        const request: ClaudeRunRequest = {
          prompt: input.prompt,
          systemPrompt: input.system,
          model: input.model,
          allowedTools: input.tools,
          cwd: this.d.cwd ?? process.cwd(),
          meta: { runId: run.id, agentSlug: manifest.id, phase: input.phase },
        };
        let final = '';
        const collected: string[] = [];
        let phaseCost = 0;
        let phaseDuration = 0;
        const phaseUsage: UsageAcc[] = [];
        for await (const ev of this.d.executor.run(request, signal)) {
          switch (ev.type) {
            case 'text':
              collected.push(ev.text);
              await emit('text', ev.text);
              break;
            case 'tool_use':
              await emit('tool_use', `${ev.name}`, ev.input);
              break;
            case 'tool_result':
              await emit('tool_result', ev.isError ? `errore: ${ev.content}` : ev.content, {
                toolUseId: ev.toolUseId,
              });
              break;
            case 'usage':
              phaseUsage.push({
                phase: input.phase,
                model: ev.model,
                inputTokens: ev.inputTokens,
                outputTokens: ev.outputTokens,
                durationMs: 0,
              });
              break;
            case 'result':
              final = ev.text;
              phaseCost = ev.costUsd ?? 0;
              phaseDuration = ev.durationMs;
              if (ev.isError) throw new Error(ev.text || 'Claude Code ha restituito un errore');
              break;
          }
        }
        if (!final) final = collected.join('\n');
        // La durata si attribuisce al primo modello usato nella fase.
        const first = phaseUsage[0];
        if (first) first.durationMs = phaseDuration;
        usage.push(...phaseUsage);
        costUsd += phaseCost;
        await emit('phase', `${input.label}: completata`, {
          phase: input.phase,
          model: input.model,
          tokens: phaseUsage.reduce((s, u) => s + u.inputTokens + u.outputTokens, 0),
          durationMs: phaseDuration,
          costUsd: phaseCost,
          costEur: Math.round(phaseCost * (this.d.usdToEur ?? 0.92) * 10000) / 10000,
        });
        return final;
      };

      // Materiali del cliente: letti da Drive e dati al modello come DATO. Se sono tanti, li riassume il modello leggero.
      const { materials, summary } = await this.prepareMaterials(ctx, runPhase);

      const contextMarkdown = renderContext(ctx, materials, summary);
      const rules = effectiveQualityRules(manifest.eval);
      const task: TaskSpec = {
        title: automation?.name ?? action?.name ?? `Lancio manuale di ${manifest.name}`,
        instructions: req.instructions,
        level,
        payloadSchema: action?.inputSchema,
        rubric: manifest.eval.rubric,
        minScore: rules.minScore,
      };

      quality = await runQualityCycle({
        rubric: manifest.eval.rubric,
        minScore: rules.minScore,
        maxAttempts: rules.maxAttempts,
        models: manifest.models,
        draft: ({ attempt, phase, model, revision }) =>
          runPhase({
            phase,
            model,
            system,
            prompt: buildDraftPrompt(contextMarkdown, task, revision),
            tools,
            label: attempt === 1 ? 'Bozza' : `Revisione (tentativo ${attempt})`,
          }),
        critique: ({ attempt, model, deliverable }) =>
          runPhase({
            phase: 'critique',
            model,
            system: CRITIQUE_SYSTEM,
            prompt: buildCritiquePrompt(task, deliverable),
            tools: [],
            label: `Autocritica con la rubrica (tentativo ${attempt})`,
          }),
        onAttempt: async (rec) => {
          await emit(
            'score',
            rec.scores
              ? `Tentativo ${rec.attempt}: ${rec.passed ? 'superato' : `bocciato (${rec.failed.join(', ')})`}`
              : `Tentativo ${rec.attempt}: nessuna autocritica prevista dal manifest`,
            {
              attempt: rec.attempt,
              scores: rec.scores,
              issues: rec.issues,
              model: rec.model,
              passed: rec.passed,
            },
          );
        },
      });

      const attempts = quality.attempts.length;
      const usageList = this.mergeUsage(usage);
      const costEur = Math.round(costUsd * (this.d.usdToEur ?? 0.92) * 10000) / 10000;

      if (!quality.passed) {
        const msg = `Qualità insufficiente dopo ${attempts} tentativi (criteri sotto ${rules.minScore}: ${quality.failedCriteria.join(', ')}). Nessuna consegna al Capo: serve un intervento sul prompt o sui materiali.`;
        await emit('error', msg, {
          attempts: quality.attempts.map((a) => ({ attempt: a.attempt, scores: a.scores, issues: a.issues })),
        });
        const failedRun = await this.finish(run, startedAt, {
          status: 'failed',
          error: msg,
          attempts,
          usage: usageList,
          costEur,
        });
        await this.publish('run.failed', req.workspaceId, actor, { ...baseRef, error: msg });
        await this.activity(
          req,
          run.id,
          'run.quality_failed',
          `${manifest.name} non ha superato il controllo qualità: ${quality.failedCriteria.join(', ')}`,
          actor,
        );
        return { outcome: 'quality_failed', run: failedRun, draft: null, quality, files: [] };
      }

      // Consegna: file su Drive + bozza da approvare.
      const deliverable = extractDeliverable(quality.text, task.title);
      const files: DriveLink[] = [];
      const folder = automation?.outputFolder ?? manifest.output.folder;
      if (req.clientId && folder) {
        try {
          const link = await this.saveToDrive(
            req,
            ctx,
            folder,
            manifest.id,
            deliverable.title,
            deliverable.markdown,
          );
          if (link) files.push(link);
        } catch (e) {
          await emit('error', `Salvataggio su Drive non riuscito: ${(e as Error).message}`);
        }
      }

      let draft: Draft | null = null;
      if (level !== 'read') {
        draft = await store.drafts.create({
          workspaceId: req.workspaceId,
          runId: run.id,
          clientId: req.clientId,
          agentSlug: manifest.id,
          actionId: actionId ?? (automation ? automation.id.slice(manifest.id.length + 1) : 'consegna'),
          level,
          isPublication: action?.publishes ?? false,
          title: clip(deliverable.title, 200),
          rationale: deliverable.rationale,
          estimatedImpact: null,
          estimatedCostEur: action?.cost?.maxEur ?? null,
          payload: deliverable.payload,
          originalPayload: null,
          diff: null,
          status: 'pending',
          decisionReason: null,
          createdBy: req.launchedBy,
          executedAt: null,
          executionResult: null,
          driveLinks: files,
          lockedBy: null,
          lockedUntil: null,
        });
        await this.publish('draft.created', req.workspaceId, actor, {
          draftId: draft.id,
          runId: run.id,
          agentSlug: manifest.id,
          clientId: req.clientId,
          title: draft.title,
          requiresCapo: draft.requiresCapo,
        });
        await this.activity(
          req,
          draft.id,
          'draft.created',
          `${manifest.name} ha preparato una bozza: ${draft.title}`,
          actor,
          'draft',
        );
      }

      const finalRun = await this.finish(run, startedAt, {
        status: draft ? 'awaiting_approval' : 'succeeded',
        error: null,
        attempts,
        usage: usageList,
        costEur,
      });
      const durationMs = finalRun.durationMs ?? 0;
      await this.publish('run.finished', req.workspaceId, actor, {
        ...baseRef,
        status: finalRun.status,
        durationMs,
        costEur,
      });
      await emit('log', draft ? 'Bozza pronta in Approvazioni.' : 'Consegna completata.');
      return { outcome: 'delivered', run: finalRun, draft, quality, files };
    } catch (e) {
      const cancelled = signal.aborted;
      const message = cancelled ? 'Run interrotta con Stop' : (e as Error).message;
      await emit('error', message);
      const failedRun = await this.finish(run, startedAt, {
        status: cancelled ? 'cancelled' : 'failed',
        error: message,
        attempts: quality?.attempts.length ?? 1,
        usage: this.mergeUsage(usage),
        costEur: Math.round(costUsd * (this.d.usdToEur ?? 0.92) * 10000) / 10000,
      });
      if (cancelled)
        await this.publish('run.cancelled', req.workspaceId, actor, {
          ...baseRef,
          cancelledBy: req.launchedBy,
        });
      else await this.publish('run.failed', req.workspaceId, actor, { ...baseRef, error: message });
      return { outcome: cancelled ? 'cancelled' : 'failed', run: failedRun, draft: null, quality, files: [] };
    } finally {
      this.active.delete(run.id);
    }
  }

  // ---------------------------------------------------------------------------

  private mergeUsage(list: UsageAcc[]): ModelUsage[] {
    const merged = new Map<string, ModelUsage>();
    for (const u of list) {
      const key = `${u.phase}|${u.model}`;
      const cur = merged.get(key);
      if (cur) {
        cur.inputTokens += u.inputTokens;
        cur.outputTokens += u.outputTokens;
        cur.durationMs += u.durationMs;
      } else {
        merged.set(key, {
          phase: u.phase,
          model: u.model,
          inputTokens: u.inputTokens,
          outputTokens: u.outputTokens,
          durationMs: u.durationMs,
        });
      }
    }
    return [...merged.values()];
  }

  private async finish(
    run: Run,
    startedAt: Date,
    f: {
      status: Run['status'];
      error: string | null;
      attempts: number;
      usage: ModelUsage[];
      costEur: number;
    },
  ): Promise<Run> {
    const finishedAt = this.now();
    return this.d.store.runs.update(run.id, {
      status: f.status,
      error: f.error,
      attempts: f.attempts,
      modelUsage: f.usage,
      costEstimatedEur: f.costEur,
      costActualEur: f.costEur,
      finishedAt: finishedAt.toISOString(),
      durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
    });
  }

  private async publish<T extends HqEventType>(
    type: T,
    workspaceId: Id,
    actor: HqEventOf<T>['actor'],
    payload: HqEventOf<T>['payload'],
  ): Promise<void> {
    try {
      await this.d.bus.publish(makeEvent(type, workspaceId, actor, payload, this.now()));
    } catch {
      /* un sottoscrittore difettoso non deve fermare la run */
    }
  }

  private async startSummary(req: LaunchRequest, agentName: string): Promise<string> {
    if (!req.launchedBy) return `${agentName} è partito in automatico`;
    try {
      const members = await this.d.store.workspaces.listMembers(req.workspaceId);
      const who = members.find((m) => m.userId === req.launchedBy)?.displayName ?? 'Qualcuno';
      return `${who} ha lanciato ${agentName}`;
    } catch {
      return `Qualcuno ha lanciato ${agentName}`;
    }
  }

  private async activity(
    req: LaunchRequest,
    subjectId: string,
    type: string,
    summary: string,
    actor: { type: 'person'; userId: string } | { type: 'agent'; agentSlug: string },
    subjectType = 'run',
  ): Promise<void> {
    try {
      await this.d.store.collaboration.logActivity({
        workspaceId: req.workspaceId,
        clientId: req.clientId,
        actor,
        type,
        summary,
        subject: { type: subjectType, id: subjectId },
        payload: {},
      });
    } catch {
      /* il feed è best effort */
    }
  }

  /** Legge i materiali da Drive. Oltre la soglia li riassume il modello leggero (fase `light`). */
  private async prepareMaterials(
    ctx: RunContext,
    runPhase: (i: {
      phase: ModelPhase;
      model: ModelTier;
      system: string;
      prompt: string;
      tools: string[];
      label: string;
    }) => Promise<string>,
  ): Promise<{ materials: MaterialText[]; summary: string | null }> {
    const materials: MaterialText[] = [];
    for (const m of ctx.driveMaterials) {
      try {
        const text = await this.d.drive.readText(m.driveFileId);
        if (text?.trim()) materials.push({ name: m.name, logicalPath: m.logicalPath, url: m.url, text });
      } catch {
        /* file non leggibile: resta nell'elenco dei materiali */
      }
    }
    const total = materials.reduce((s, m) => s + m.text.length, 0);
    if (materials.length > 0 && total > 8000) {
      const summary = await runPhase({
        phase: 'light',
        model: ctx.agent.models.light,
        system: MATERIALS_SUMMARY_SYSTEM,
        prompt: buildMaterialsPrompt(materials),
        tools: [],
        label: 'Riassunto dei materiali di Drive',
      });
      return { materials, summary };
    }
    return { materials, summary: null };
  }

  /** Salva la consegna come file Markdown nella cartella di output del cliente (creandola se manca). */
  private async saveToDrive(
    req: LaunchRequest,
    ctx: RunContext,
    folderPath: string,
    agentSlug: string,
    title: string,
    markdown: string,
  ): Promise<DriveLink | null> {
    const { store, drive } = this.d;
    const clientId = req.clientId as Id;
    const folders = await store.clients.listDriveFolders(clientId);
    let target = folders.find((f) => f.logicalPath === folderPath);
    if (!target) {
      const root = folders.find((f) => f.isRoot);
      if (!root) return null; // cartella Drive del cliente non ancora collegata
      let parentId = root.driveFolderId;
      let path = '';
      for (const segment of folderPath.split('/')) {
        path = path ? `${path}/${segment}` : segment;
        const existing = folders.find((f) => f.logicalPath === path);
        if (existing) {
          parentId = existing.driveFolderId;
          continue;
        }
        const { folder } = await drive.ensureFolder(parentId, segment);
        const [saved] = await store.clients.upsertDriveFolders([
          {
            workspaceId: req.workspaceId,
            clientId,
            driveFolderId: folder.id,
            logicalPath: path,
            url: folder.url,
            isRoot: false,
          },
        ]);
        if (saved) folders.push(saved);
        parentId = folder.id;
      }
      target = folders.find((f) => f.logicalPath === folderPath);
    }
    if (!target) return null;
    const name = `${outputFileName(this.now(), agentSlug, title)}.md`;
    const link = await drive.upload({
      parentId: target.driveFolderId,
      name,
      mimeType: 'text/markdown',
      content: markdown,
      logicalPath: folderPath,
    });
    await store.clients.upsertDriveFiles([
      {
        workspaceId: req.workspaceId,
        clientId,
        driveFileId: link.fileId,
        name: link.name,
        mimeType: link.mimeType,
        logicalPath: link.logicalPath,
        url: link.url,
        sizeBytes: Buffer.byteLength(markdown, 'utf8'),
        modifiedAt: this.now().toISOString(),
        uploadedByName: ctx.agent.slug,
        runId: ctx.runId,
        draftId: null,
      },
    ]);
    return link;
  }
}
