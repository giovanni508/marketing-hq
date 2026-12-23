import {
  CHAT_REPLY_DENIED_TOOLS,
  type ClaudeExecutor,
  type DiscoveryHints,
  type RawGhlWork,
  type RawServiceResult,
  type RawWebResearch,
  ResearchField,
} from '@hq/core';
import { runReadOnly } from '../account-discovery/read-only.ts';
import { ClaudeAccountSearcher, discoveryTools } from '../account-discovery/search.ts';
import { socialExecuteTools } from '../account-discovery/social-search.ts';
import type { ConnectorAvailability } from '../account-discovery/types.ts';
import { SafePageFetcher } from '../style-guide/fetch-page.ts';
import type { PageFetcher } from '../style-guide/types.ts';
import { buildGhlWorkPrompt, GHL_WORK_SYSTEM, GhlWorkCollector, ghlWorkGuardPolicy } from './ghl-work.ts';
import type { ClientResearcher, WebQuery } from './types.ts';
import {
  buildWebPrompt,
  pageText,
  parseWebReply,
  WEB_RESEARCH_GUARD_POLICY,
  WEB_RESEARCH_SYSTEM,
  WEB_RESEARCH_TOOLS,
  WebPagesCollector,
} from './web-search.ts';

export interface ClaudeClientResearcherOptions {
  executor: ClaudeExecutor;
  /** Output di `claude mcp list`. */
  mcpList: () => Promise<string>;
  model?: string;
  /** Legge la pagina iniziale del sito trovato, per controllare che parli del cliente. */
  pages?: PageFetcher;
  /** Tempo massimo della ricerca sul web (default 5 minuti) e di quella in GoHighLevel (default 3). */
  webTimeoutMs?: number;
  ghlTimeoutMs?: number;
  tmpDir?: string;
}

const without = (...allowed: string[]) => CHAT_REPLY_DENIED_TOOLS.filter((t) => !allowed.includes(t));

/** La ricerca con il Claude Code della persona: due chiamate separate, ognuna con i soli strumenti che le servono. */
export class ClaudeClientResearcher implements ClientResearcher {
  private readonly o: ClaudeClientResearcherOptions;
  private readonly accounts: ClaudeAccountSearcher;
  private readonly pages: PageFetcher;

  constructor(o: ClaudeClientResearcherOptions) {
    this.o = o;
    this.accounts = new ClaudeAccountSearcher({
      executor: o.executor,
      mcpList: o.mcpList,
      ...(o.model ? { model: o.model } : {}),
      ...(o.tmpDir ? { tmpDir: o.tmpDir } : {}),
    });
    this.pages = o.pages ?? new SafePageFetcher();
  }

  async ghlAvailability(): Promise<ConnectorAvailability> {
    return (await this.accounts.availability()).ghl;
  }

  searchLocations(hints: DiscoveryHints, signal: AbortSignal): Promise<RawServiceResult> {
    return this.accounts.search('ghl', hints, signal);
  }

  async readGhl(input: { locationId: string }, signal: AbortSignal): Promise<RawGhlWork> {
    const avail = await this.ghlAvailability();
    if (avail.state !== 'connected' || !avail.serverName)
      return { status: avail.state === 'connected' ? 'not_connected' : avail.state, calls: [] };
    const execute = socialExecuteTools(avail.serverName);
    const collector = new GhlWorkCollector(execute);
    const denied = discoveryTools('ghl', avail).denied.filter((t) => !execute.includes(t));
    const out = await runReadOnly(
      {
        executor: this.o.executor,
        policy: ghlWorkGuardPolicy(execute, input.locationId),
        request: {
          prompt: buildGhlWorkPrompt(input.locationId, execute),
          systemPrompt: GHL_WORK_SYSTEM,
          systemPromptMode: 'replace',
          model: this.o.model ?? 'sonnet',
          // `execute_operation` NON è tra i permessi: lo concede solo la guardia, chiamata per chiamata
          allowedTools: ['ToolSearch'],
          disallowedTools: [...without('ToolSearch'), ...denied],
          maxTurns: 24,
        },
        timeoutMs: this.o.ghlTimeoutMs ?? 180_000,
        tmpDir: this.o.tmpDir,
        onEvent: (ev) => collector.onEvent(ev),
      },
      signal,
    );
    // un elenco già letto vale anche se poi il tempo è finito
    const read = collector.result(out.error === undefined ? out.text : null, out.blocked);
    return read.status === 'ok' || out.error === undefined ? read : { ...read, detail: out.error };
  }

  async searchWeb(query: WebQuery, signal: AbortSignal): Promise<RawWebResearch> {
    const collector = new WebPagesCollector();
    const failed = (detail: string, blocked?: number): RawWebResearch => ({
      status: 'error',
      detail,
      findings: [],
      companies: [],
      pages: [],
      ...(blocked ? { blocked } : {}),
    });
    const out = await runReadOnly(
      {
        executor: this.o.executor,
        policy: WEB_RESEARCH_GUARD_POLICY,
        request: {
          prompt: buildWebPrompt(query),
          systemPrompt: WEB_RESEARCH_SYSTEM,
          systemPromptMode: 'replace',
          model: this.o.model ?? 'sonnet',
          allowedTools: [...WEB_RESEARCH_TOOLS, 'ToolSearch'],
          disallowedTools: without(...WEB_RESEARCH_TOOLS, 'ToolSearch'),
          maxTurns: 30,
        },
        timeoutMs: this.o.webTimeoutMs ?? 300_000,
        tmpDir: this.o.tmpDir,
        onEvent: (ev) => collector.onEvent(ev),
      },
      signal,
    );
    if (out.error !== undefined) return failed(out.error, out.blocked);
    const parsed = parseWebReply(out.text);
    if (!parsed) return failed('la risposta di Claude non era leggibile', out.blocked);
    const site = query.website
      ? null
      : (parsed.findings.find((f) => f.field === ResearchField.enum.website)?.value ?? null);
    return {
      ...parsed,
      pages: collector.pages(),
      siteText: site ? await this.homeText(site, signal) : null,
      ...(out.blocked ? { blocked: out.blocked } : {}),
    };
  }

  /** La pagina iniziale letta dal codice, con le difese di sempre. Se non si apre il sito resta «da controllare». */
  private async homeText(site: string, signal: AbortSignal): Promise<string | null> {
    try {
      const url = new URL(/^https?:\/\//i.test(site) ? site : `https://${site}`);
      return pageText((await this.pages.fetch(url.href, signal)).html);
    } catch {
      return null;
    }
  }
}
