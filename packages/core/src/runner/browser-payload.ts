import { type ActionSpec, BrowserPlan, hostAllowed, type JsonValue } from '../contracts/index.ts';
import { type BrowserGuardRule, browserPlanIssues } from '../guard/browser-rules.ts';

const asObj = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** Piano del browser di una bozza (`payload.browser`) letto con lo schema dei contratti, o i motivi per cui non va. */
export function parseBrowserPlan(payload: JsonValue | unknown): { plan: BrowserPlan } | { issues: string[] } {
  const raw = asObj(payload)?.browser;
  if (raw === undefined) return { issues: ['manca il piano del browser (payload.browser)'] };
  const parsed = BrowserPlan.safeParse(raw);
  if (!parsed.success)
    return {
      issues: parsed.error.issues
        .slice(0, 5)
        .map((i) => `piano del browser: ${i.path.join('.')} ${i.message}`),
    };
  const issues = browserPlanIssues(parsed.data);
  return issues.length > 0 ? { issues } : { plan: parsed.data };
}

/**
 * Controlli sul piano del browser di una bozza (decisioni 256, 261, 262), alla creazione, all'approvazione e
 * all'esecuzione: un'azione `browser` vuole un piano conforme e con dominio tra quelli dichiarati dall'azione; un
 * piano su un'azione che non è del browser non è ammesso. Vuoto = conforme.
 */
export function browserPayloadIssues(
  action: Pick<ActionSpec, 'id' | 'browser'>,
  payload: JsonValue,
): string[] {
  const has = asObj(payload)?.browser !== undefined;
  // una bozza eseguibile porta la chiamata del connettore oppure il piano del browser, mai entrambi (decisione 477)
  if (has && asObj(payload)?.mcp !== undefined)
    return ['la bozza porta sia la chiamata mcp sia il piano del browser: scegline uno'];
  if (!action.browser)
    return has ? [`l'azione "${action.id}" non è eseguibile nel browser: niente payload.browser`] : [];
  // senza piano la bozza va dal connettore (mcp) o resta manuale guidata: il browser è una delle vie (decisione 484)
  if (!has) return [];
  const parsed = parseBrowserPlan(payload);
  if ('issues' in parsed) return parsed.issues;
  const { domain } = parsed.plan;
  if (domain.startsWith('*.')) return ['il piano del browser indica un sito preciso, non un dominio con *.'];
  if (!hostAllowed(domain, action.browser.domains))
    return [
      `il dominio del piano (${domain}) non è tra quelli dell'azione (${action.browser.domains.join(', ')})`,
    ];
  return [];
}

/**
 * Cosa il runner mette a disposizione del browser (decisione 257): il computer lo dichiara solo se trova Playwright MCP
 * e un browser. `shots` salva gli screenshot della run nella cartella Drive del cliente (`99_Archivio/Browser/AAAA-MM`,
 * decisione 264); senza, restano solo i passi nel Live.
 */
export interface BrowserRunSupport {
  available: boolean;
  /** Cosa installare se `available` è falso (frase per la persona). */
  missing?: string;
  shots?: {
    /** Screenshot prodotti dalla run, consegnati una volta sola (il file sul computer si cancella). */
    collect(runId: string): Promise<Array<{ name: string; data: Uint8Array }>>;
    /** Salva uno screenshot in `99_Archivio/Browser/AAAA-MM` del cliente (file binario: non passa da Supabase). */
    save(input: {
      workspaceId: string;
      clientId: string;
      rootFolderId: string;
      agentSlug: string;
      runId: string;
      name: string;
      data: Uint8Array;
      date: Date;
    }): Promise<{ name: string; url: string }>;
  };
  /**
   * File del cliente da caricare in una pagina (passo `upload`, decisione 559): il browser legge solo da una cartella della
   * run. `put` li mette lì e restituisce il percorso; `clear` li toglie alla fine.
   */
  files?: {
    put(runId: string, name: string, data: Uint8Array): Promise<string>;
    clear(runId: string): Promise<void>;
  };
}

export interface BrowserRuleInput {
  approved: { payload: JsonValue } | null;
  approvedAction: Pick<ActionSpec, 'id' | 'browser'> | null;
  automation: {
    browser?: { domains: string[]; clientDomains: boolean; readClicks: boolean } | undefined;
  } | null;
  /** Domini `web/domain` agganciati al cliente. */
  clientDomains: readonly string[];
  support: BrowserRunSupport | undefined;
}

export type BrowserRuleResult =
  | { rule: null; wanted: false }
  | { rule: null; wanted: true; unavailable: string }
  | { rule: BrowserGuardRule; wanted: true };

/** Regola del browser per la run: piano approvato (esecuzione) o domini dell'automazione (bozze). */
export function browserRuleFor(i: BrowserRuleInput): BrowserRuleResult {
  const missing =
    i.support?.missing ??
    'Playwright MCP e un browser (Edge o Chrome) non sono disponibili su questo computer';
  if (i.approved) {
    if (!i.approvedAction?.browser) return { rule: null, wanted: false };
    // la modalità la sceglie il payload: con la chiamata `mcp` e senza piano si va sul connettore
    const p = asObj(i.approved.payload);
    if (p?.browser === undefined && p?.mcp !== undefined) return { rule: null, wanted: false };
    if (!i.support?.available) return { rule: null, wanted: true, unavailable: missing };
    const parsed = parseBrowserPlan(i.approved.payload);
    if ('issues' in parsed) return { rule: null, wanted: true, unavailable: parsed.issues.join('; ') };
    return {
      rule: { domains: [parsed.plan.domain], readClicks: false, plan: parsed.plan.steps },
      wanted: true,
    };
  }
  const scope = i.automation?.browser;
  if (!scope) return { rule: null, wanted: false };
  if (!i.support?.available) return { rule: null, wanted: true, unavailable: missing };
  const domains = [...new Set([...scope.domains, ...(scope.clientDomains ? i.clientDomains : [])])];
  if (domains.length === 0)
    return {
      rule: null,
      wanted: true,
      unavailable: 'nessun dominio web agganciato al cliente per il browser',
    };
  return { rule: { domains, readClicks: scope.readClicks, plan: null }, wanted: true };
}
