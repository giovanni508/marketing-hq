import { mcpToolPolicies } from '@hq/connectors';
import { type ClaudeRunRequest, mcpToolName } from '@hq/core';

/** Nomi completi (`mcp__server__tool`) di tutti gli strumenti MCP di scrittura e di spesa del registro. */
export function mcpWriteToolNames(): Set<string> {
  const out = new Set<string>();
  for (const p of Object.values(mcpToolPolicies()))
    for (const server of [...p.serverNames, ...(p.toolServerNames ?? [])])
      for (const tool of [...(p.writeTools ?? []), ...(p.spendTools ?? [])]) {
        const name = mcpToolName(server, tool);
        if (name) out.add(name);
      }
  return out;
}

/** Strumenti che non servono mai in un eval: scrittura di file, shell, sub-agenti. */
const NEVER_ALLOWED = new Set(['Bash', 'PowerShell', 'Write', 'Edit', 'NotebookEdit', 'Agent', 'Task']);
const WRITE_VERB =
  /^(create|update|delete|remove|send|publish|post|write|execute|generate|launch|upload|reply|pause|resume|set|add|edit|clone)_/i;

/**
 * Controlla una richiesta all'esecutore: negli evals nessuno strumento MCP di scrittura, nessuna shell e nessuna
 * scrittura di file tra quelli concessi. L'evaluatore non ha strumenti e gira sotto la guardia delle azioni.
 */
export function checkRequestSafety(
  req: Pick<ClaudeRunRequest, 'allowedTools' | 'actionGuard' | 'meta'>,
  writeNames: ReadonlySet<string> = mcpWriteToolNames(),
): string[] {
  const out: string[] = [];
  const evaluator = req.meta.agentSlug === 'evaluatore';
  for (const t of req.allowedTools) {
    if (NEVER_ALLOWED.has(t)) out.push(`strumento non ammesso negli evals: ${t}`);
    if (writeNames.has(t)) out.push(`strumento MCP di scrittura concesso: ${t}`);
    if (t.startsWith('mcp__') && WRITE_VERB.test(t.split('__').slice(2).join('__')))
      out.push(`strumento MCP che sembra di scrittura: ${t}`);
    if (evaluator) out.push(`l'evaluatore non deve avere strumenti: ${t}`);
  }
  if (!req.actionGuard && (evaluator || req.allowedTools.some((t) => t.startsWith('mcp__'))))
    out.push('strumenti MCP concessi senza la guardia delle azioni');
  return out;
}
