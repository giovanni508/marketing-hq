/**
 * Letture di GoHighLevel con dati di persone nella light (decisione 548, come nella web). Chi può farle e con quali
 * parametri lo decide la guardia (`guardia.ts`). Qui c'è l'hook `PostToolUse` `.claude/hooks/letture-ghl.mjs`, che riduce
 * la risposta prima che arrivi a Claude: via telefoni, email, indirizzi e dati delle carte, e i nomi per chi nel manifest
 * non li chiede.
 *
 * Una sola fonte: regole e riduzione sono i file di `packages/core/src/guard`, copiati in `.claude/hooks/` senza i tipi.
 * Restano file separati perché hanno nomi interni uguali.
 */
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';

const FILE_WEB = ['personal-data', 'ghl-reduce', 'ghl-reads'];

/** I file della web in JavaScript: percorso nella light → testo. */
export function copieDellaWeb(repoRoot: string, avviso: string): Map<string, string> {
  return new Map(
    FILE_WEB.map((nome) => {
      const fonte = `packages/core/src/guard/${nome}.ts`;
      const js = stripTypeScriptTypes(readFileSync(join(repoRoot, fonte), 'utf8').replace(/\r\n/g, '\n'))
        .replace(/(from '\.\/[\w-]+)\.ts'/g, "$1.mjs'")
        // al posto dei tipi restano spazi e righe vuote
        .replace(/[^\S\n]+$/gm, '')
        .replace(/\n{3,}/g, '\n\n');
      return [`.claude/hooks/${nome}.mjs`, `// ${avviso}\n// È ${fonte} della web, senza i tipi.\n\n${js}`];
    }),
  );
}

const CODICE = `
import { readFileSync } from 'node:fs';

// se l'hook fallisce Claude legge la risposta intera: si parte dall'avviso e si esce sempre senza errori
let testo =
  "HQ Light: non ho potuto controllare questa risposta e l'ho tolta. Non ripetere la chiamata: dillo alla Regia.";
try {
  const { reduceGhlResponse } = await import('./ghl-reduce.mjs');
  const evento = JSON.parse(readFileSync(0, 'utf8'));
  const agente = String(evento.agent_type ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  testo = reduceGhlResponse(evento.tool_input.operationId, evento.tool_response, { names: CON_NOMI.includes(agente) });
} catch {
  /* resta l'avviso */
}
// null: l'operazione non ha dati di persone, la risposta resta com'è
if (testo !== null)
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PostToolUse', updatedMCPToolOutput: [{ type: 'text', text: testo }] },
    }),
  );
`;

/** Testo di `letture-ghl.mjs`. `conNomi`: i tipi di agente che nel manifest chiedono i nomi delle persone. */
export function renderLettureGhl(avviso: string, conNomi: readonly string[]): string {
  return `// ${avviso}\n// Riduce le risposte di GoHighLevel con dati di persone prima che arrivino a Claude (decisione 548).\n\nconst CON_NOMI = ${JSON.stringify(conNomi)};\n${CODICE}`;
}

/** `execute_operation` di ogni server: su quelli che non sono GoHighLevel la blocca già la guardia. */
export const MATCHER_LETTURE_GHL = 'mcp__.*__execute_operation';

/**
 * Aggiunge a `settings.json` l'hook che riduce le risposte. Il tempo è largo apposta: se scade, Claude legge la risposta
 * intera.
 */
export function conLettureGhl<T extends { hooks: Record<string, unknown[]> }>(settings: T): T {
  const riduce = {
    matcher: MATCHER_LETTURE_GHL,
    hooks: [
      {
        type: 'command',
        command: 'node',
        args: [`${'$'}{CLAUDE_PROJECT_DIR}/.claude/hooks/letture-ghl.mjs`],
        timeout: 60,
      },
    ],
  };
  return {
    ...settings,
    hooks: { ...settings.hooks, PostToolUse: [...(settings.hooks.PostToolUse ?? []), riduce] },
  };
}
