import { type ActionSpec, BROWSER_CAPABILITY } from '../contracts/index.ts';
import { MEDIA_CAPABILITY } from '../media/generator.ts';
import { mediaPlanOf, needsMediaService } from '../media/plan.ts';

/**
 * Come si esegue una bozza dopo l'ok (decisione 477):
 * - `mcp`: la bozza porta la chiamata esatta (`payload.mcp`) e l'azione dichiara le sue operazioni: la esegue una run;
 * - `browser`: la bozza porta il piano del browser (`payload.browser`) e l'azione dichiara i domini: la esegue una run;
 * - `generate`: una spesa con le generazioni esatte: immagini e video li genera il computer, senza Claude (decisione 554);
 * - `manual`: l'azione è eseguibile ma la bozza non porta né chiamata né piano: passi guidati, "Segna come fatto";
 * - `simulated`: azione senza vie dichiarate (demo, esecutori simulati);
 * - `none`: bozza senza azione (testi, report).
 */
export type DraftExecutionMode = 'none' | 'manual' | 'mcp' | 'browser' | 'generate' | 'simulated';

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function draftExecutionMode(
  action: Pick<ActionSpec, 'id' | 'mcpOperations' | 'browser'> | null | undefined,
  draft: { level: string; payload: unknown },
): DraftExecutionMode {
  if (draft.level === 'draft' || draft.level === 'read') return 'none';
  const p = isObj(draft.payload) ? draft.payload : {};
  const ops = action?.mcpOperations;
  if (p.browser !== undefined && p.mcp === undefined && action?.browser) return 'browser';
  if (p.mcp !== undefined && p.browser === undefined && Array.isArray(ops) && ops.length > 0) return 'mcp';
  if (draft.level === 'spend' && action && mediaPlanOf(action.id, draft.payload)) return 'generate';
  if (Array.isArray(ops) || action?.browser) return 'manual';
  return 'simulated';
}

/** La spesa approvata manda davvero qualcosa a MuAPI: con le sole foto del cliente non serve l'account e non si paga. */
export const draftNeedsMedia = (
  action: Pick<ActionSpec, 'id'> | null | undefined,
  draft: { payload: unknown },
): boolean => {
  const plan = action ? mediaPlanOf(action.id, draft.payload) : null;
  return !plan || needsMediaService(plan);
};

/** Capacità del computer che esegue la bozza: il connettore, il browser o chi genera immagini (Claude lo aggiunge il DB). */
export function executionCapabilities(
  action: Pick<ActionSpec, 'id' | 'connector'> | null | undefined,
  mode: DraftExecutionMode,
  draft: { payload: unknown },
): string[] {
  if (mode === 'browser') return [BROWSER_CAPABILITY];
  if (mode === 'generate') return draftNeedsMedia(action, draft) ? [MEDIA_CAPABILITY] : [];
  if (mode === 'mcp' && action?.connector) return [action.connector];
  return [];
}
