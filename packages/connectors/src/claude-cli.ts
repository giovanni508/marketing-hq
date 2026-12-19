import { execFile } from 'node:child_process';

export type ExecFn = (
  file: string,
  args: string[],
  options: { timeoutMs: number },
) => Promise<{ stdout: string; stderr: string }>;

/** Esecuzione reale (non usata nei test: lì si inietta una funzione finta). */
export const defaultExec: ExecFn = (file, args, { timeoutMs }) =>
  new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        timeout: timeoutMs,
        windowsHide: true,
        shell: process.platform === 'win32',
        maxBuffer: 4 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error) reject(Object.assign(error, { stdout, stderr }));
        else resolve({ stdout, stderr });
      },
    );
  });

export class ClaudeCliError extends Error {
  readonly kind: 'not_installed' | 'timeout' | 'failed';
  constructor(kind: ClaudeCliError['kind'], message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ClaudeCliError';
    this.kind = kind;
  }
}

/** `claude mcp list` (controlla anche la salute dei server: può durare qualche decina di secondi). */
export async function runClaudeMcpList(exec: ExecFn = defaultExec, timeoutMs = 90_000): Promise<string> {
  try {
    const { stdout } = await exec(claudeBin(), ['mcp', 'list'], { timeoutMs });
    return stdout;
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { killed?: boolean; stdout?: string };
    if (err.code === 'ENOENT')
      throw new ClaudeCliError('not_installed', 'Claude Code non è installato', { cause: e });
    // se il comando ha stampato qualcosa (anche con codice di uscita diverso da 0) usiamo l'output
    if (err.stdout?.trim()) return err.stdout;
    if (err.killed || err.code === 'ETIMEDOUT')
      throw new ClaudeCliError('timeout', '`claude mcp list` non ha risposto in tempo', { cause: e });
    throw new ClaudeCliError('failed', `\`claude mcp list\` non riuscito: ${err.message}`, { cause: e });
  }
}

/** Versione di Claude Code, o null se non è installato. */
/** Eseguibile di Claude Code: `HQ_CLAUDE_BIN` se impostato (stesso criterio di `LocalCliExecutor`), altrimenti `claude` nel PATH. */
export function claudeBin(): string {
  return process.env.HQ_CLAUDE_BIN?.trim() || 'claude';
}

export async function claudeVersion(exec: ExecFn = defaultExec): Promise<string | null> {
  try {
    const { stdout } = await exec(claudeBin(), ['--version'], { timeoutMs: 15_000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}
