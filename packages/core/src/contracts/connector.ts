import { z } from 'zod';
import { ConnectorLight, Id, IsoDateTime, Slug } from './common.ts';

/**
 * Chi collega il servizio:
 * - personal: ognuno il proprio account e i propri crediti (Claude, Meta Ads, GHL, Google Drive, e dalla decisione 410
 *   anche Higgsfield, MuAPI ed ElevenLabs);
 * - agency: un unico account dell'agenzia per workspace, con l'account atteso impostato dal Capo (oggi nessuno);
 * - app: infrastruttura dell'app (Supabase, hq-memory).
 */
export const ConnectorOwnership = z.enum(['personal', 'agency', 'app']);
export type ConnectorOwnership = z.infer<typeof ConnectorOwnership>;

/** Voce di `packages/connectors/registry.json`. */
export const ConnectorSpec = z.object({
  id: Slug,
  name: z.string().min(1),
  /** Servizio esterno, es. "Meta", "GoHighLevel", "Google". */
  service: z.string().min(1),
  ownership: ConnectorOwnership,
  /** Server MCP in Claude Code (null per connettori dell'app). */
  mcp: z
    .object({
      /** Nomi con cui il server può comparire in `claude mcp list`. */
      serverNames: z.array(z.string().min(1)).min(1),
      /**
       * Altri server MCP che servono gli strumenti di questo connettore senza essere il connettore (es. gli
       * strumenti `meta_ads_*` sono serviti dal server "claude.ai Higgsfield"). Contano solo per i nomi degli
       * strumenti (letture concesse, scritture negate, scrittura della bozza approvata): non entrano nelle spie e
       * nel controllo dei collegamenti, che guardano solo `serverNames`.
       */
      toolServerNames: z.array(z.string().min(1)).optional(),
      /** Comando suggerito per `claude mcp add` (senza credenziali). */
      addCommand: z.string().optional(),
      /**
       * Strumenti di SOLA lettura (nomi senza prefisso), concessi nelle run che producono bozze. Solo nomi certi
       * (docs/CONNETTORI.md, skill ghl-builder): un connettore senza elenco non concede strumenti.
       */
      readTools: z.array(z.string().regex(/^[A-Za-z0-9_-]+$/)).optional(),
      /** Strumenti che scrivono, inviano o pubblicano: negati nelle run, salvo quello della bozza approvata. */
      writeTools: z.array(z.string().regex(/^[A-Za-z0-9_-]+$/)).optional(),
      /**
       * Strumenti che spendono crediti (generazioni a consumo): sempre negati nelle run, anche con una bozza
       * approvata (le spese passano dal gate di spesa, non da una run). Solo nomi certi (docs/CONNETTORI.md).
       */
      spendTools: z.array(z.string().regex(/^[A-Za-z0-9_-]+$/)).optional(),
      /**
       * Unità del budget nelle scritture del connettore (contratti 1.11, decisione 482): `minor` = centesimi della valuta
       * dell'account, `major` = euro. Finché `verified` è falso la guardia nega ogni scrittura di budget via connettore
       * (il budget si cambia con il piano del browser). Si accende solo dopo la prova dal vivo.
       */
      budgetUnit: z.object({ unit: z.enum(['minor', 'major']), verified: z.boolean() }).optional(),
    })
    .nullable(),
  /** Chiamata innocua usata per il test (Victor Stone). */
  test: z.object({ tool: z.string().min(1), args: z.record(z.string(), z.unknown()).default({}) }).nullable(),
  /** Mostrato nella barra di stato sempre visibile. */
  statusBar: z.boolean().default(false),
  icon: z.string().optional(),
  docsUrl: z.url().optional(),
});
export type ConnectorSpec = z.infer<typeof ConnectorSpec>;

/** Stato di un connettore per persona e computer (tabella `connector_status`, in Realtime). */
export const ConnectorStatus = z.object({
  workspaceId: Id,
  userId: Id,
  deviceId: Id.nullable(),
  connectorId: Slug,
  light: ConnectorLight,
  /** Account collegato (nome o email), se noto. */
  accountLabel: z.string().nullable(),
  latencyMs: z.number().int().nonnegative().nullable(),
  detail: z.string().nullable(),
  lastCheckedAt: IsoDateTime,
});
export type ConnectorStatus = z.infer<typeof ConnectorStatus>;

/** Intervallo dell'health-check di Victor Stone. */
export const HEALTH_CHECK_INTERVAL_MINUTES = 15;

/** Strumenti MCP di un connettore (da `packages/connectors/registry.json`, vedi `mcpToolPolicies`). */
export interface McpToolPolicy {
  serverNames: readonly string[];
  /** Server che servono gli strumenti del connettore senza essere il connettore (vedi `ConnectorSpec.mcp`). */
  toolServerNames?: readonly string[];
  /** Strumenti di sola lettura concessi nelle run. */
  readTools: readonly string[];
  /** Strumenti che scrivono: negati, salvo quello della bozza approvata in esecuzione. */
  writeTools: readonly string[];
  /** Strumenti che spendono: sempre negati nelle run. */
  spendTools?: readonly string[];
  /** Unità del budget verificata dal vivo (`ConnectorSpec.mcp.budgetUnit`): senza, nessun budget via connettore. */
  budgetUnitVerified?: boolean;
}
export type McpToolPolicies = Readonly<Record<string, McpToolPolicy>>;
